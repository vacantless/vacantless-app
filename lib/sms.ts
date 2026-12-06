// Server-only SMS helper.
//
// Sends best-effort transactional texts to RENTERS for the two no-show-reducing
// moments: a booking confirmation and the 24h / 2h showing reminders. It mirrors
// lib/email.ts (Brevo): it reads its credentials from server-only env vars and
// DEGRADES GRACEFULLY - if the provider credentials are not set (or the renter
// left no usable phone, or they opted out) it simply returns { sent: false } and
// the lead/showing is unaffected. This lets the feature ship now and activate the
// moment the credentials are added to Vercel - no code change needed.
//
// Credentials (set in Vercel, server-only, NO NEXT_PUBLIC_):
//   TWILIO_ACCOUNT_SID            (AC...)
//   TWILIO_AUTH_TOKEN             (also used to validate the inbound webhook)
//   TWILIO_MESSAGING_SERVICE_SID  (MG...; preferred sender) - OR - TWILIO_FROM (+1...)
//   TWILIO_STATUS_CALLBACK_URL    (optional delivery-status webhook)
//   SMS_PROVIDER                  (optional: twilio | quo)
//   QUO_API_KEY                   (raw API key for Authorization header)
//   QUO_FROM                      (+1...; preferred sender) - OR - QUO_PHONE_NUMBER_ID
//   QUO_API_BASE                  (optional; defaults to OpenPhone messages endpoint)
//
// Compliance: every renter-facing message carries an opt-out line ("Reply STOP
// to opt out"); inbound STOP is honored in-app for Twilio by app/api/sms/inbound
// (sets leads.sms_opt_out) and callers must skip opted-out leads before sending.
// These are TRANSACTIONAL messages tied to an appointment the renter created, so
// they are exempt from quiet-hours throttling; the quiet-hours helper below is
// kept pure + tested for any future promotional path.

import { arrivalNoteForSms } from "@/lib/arrival-note";
import { builtInSwitchOn, orgHasSwitch } from "./platform-switches";
import { orgOwnSmsNumber, routeSms } from "./org-sms-numbers";
import { createHmac, timingSafeEqual } from "crypto";

const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01/Accounts";
const QUO_MESSAGES_ENDPOINT = "https://api.openphone.com/v1/messages";

export type SmsResult = { sent: boolean; reason?: string; sid?: string };

// ---------------------------------------------------------------------------
// Pure helpers (no I/O) — unit-tested in scripts/test-sms.ts.
// ---------------------------------------------------------------------------

/**
 * Normalize a free-text phone number to E.164 (e.g. "+15195551234"), or null if
 * it can't be made into a plausible number. Conservative on purpose: we'd rather
 * not send than send to a wrong number.
 *
 * The default region is North America (NANP, +1) since Vacantless is Canada/US:
 *   - already-"+"-prefixed   -> kept (digits only), if 8..15 digits
 *   - 10 digits              -> assume NANP -> +1XXXXXXXXXX
 *   - 11 digits leading "1"  -> +1XXXXXXXXXX
 *   - anything else          -> null (ambiguous; don't guess a country)
 */
export function normalizePhoneE164(
  raw: string | null | undefined,
  defaultCountryCode = "1",
): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  if (hasPlus) {
    // Trust an explicit country code; just sanity-check the length.
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }

  if (digits.length === 10) return `+${defaultCountryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith(defaultCountryCode)) {
    return `+${digits}`;
  }
  return null; // ambiguous without a country code — don't guess
}

export type QuoPayload = { content: string; from: string; to: string[] };

/** Build the QUO/OpenPhone messages POST body, or null if unusable. */
export function buildQuoPayload(
  to: string | null | undefined,
  body: string,
  from: string,
): QuoPayload | null {
  const e164 = normalizePhoneE164(to);
  if (!e164) return null;
  if (!body || !body.trim()) return null;
  return { content: body, from, to: [e164] };
}

/** True if two free-text numbers resolve to the same E.164 number. */
export function samePhone(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const na = normalizePhoneE164(a);
  const nb = normalizePhoneE164(b);
  return na != null && nb != null && na === nb;
}

const STOP_KEYWORDS = new Set([
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "UNSUB",
  "CANCEL",
  "END",
  "QUIT",
  "OPTOUT",
]);
const START_KEYWORDS = new Set(["START", "YES", "UNSTOP", "OPTIN"]);

/**
 * Classify an inbound SMS body as an opt-out (STOP family), opt-in (START
 * family), or neither. Matches Twilio's standard keyword handling: the first
 * word, case-insensitive, punctuation stripped.
 */
export function classifyInbound(body: string | null | undefined): "stop" | "start" | null {
  if (!body) return null;
  const first = body
    .trim()
    .toUpperCase()
    .split(/\s+/)[0]
    ?.replace(/[^A-Z]/g, "");
  if (!first) return null;
  if (STOP_KEYWORDS.has(first)) return "stop";
  if (START_KEYWORDS.has(first)) return "start";
  return null;
}

/**
 * True if the given instant falls within "quiet hours" in the org's timezone
 * (before startHour or at/after endHour, local). Reserved for any future
 * PROMOTIONAL SMS; transactional reminders/confirmations are exempt (the renter
 * created the appointment), so the senders below do not call this.
 */
export function isWithinQuietHours(
  date: Date,
  timeZone: string,
  startHour = 8,
  endHour = 21,
): boolean {
  let hour: number;
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hour12: false,
    });
    hour = parseInt(fmt.format(date), 10);
    if (Number.isNaN(hour)) return false;
    if (hour === 24) hour = 0; // some runtimes render midnight as "24"
  } catch {
    return false; // bad tz -> don't block a send on a formatting error
  }
  return hour < startHour || hour >= endHour;
}

// Strip em/en dashes -> hyphen (house style: hyphens, never em dashes, in any
// customer-facing copy — applied as a net over the built message text).
function noEmDash(s: string): string {
  return s.replace(/[‒–—―]/g, "-");
}

export const OPT_OUT_LINE = "Reply STOP to opt out.";

export type SmsCopyInput = {
  org_name: string | null;
  property_address: string | null;
  when_label: string; // already formatted in the org timezone
  booking_requires_confirmation?: boolean | null;
  confirm_url?: string | null;
  reschedule_url?: string | null;
  cancel_url?: string | null;
  /** S728: false when the renter has not confirmed yet (null or undefined: unknown). */
  confirmed?: boolean | null;
  /**
   * S754c: the number to call on arrival (lib/showing-contact resolveArrivalPhone:
   * the rental's, else the account's arrival phone, else its public phone).
   * Before this the texts never carried it: a renter on site (Rehab, Pillette
   * 36, 2026-11-05) replied "We are here" to the reminder and no one saw it.
   */
  arrival_phone?: string | null;
  /** S824f: the rental's renter arrival note; the text carries its first part. */
  arrival_note?: string | null;
};

/** S754c: "When you arrive, call 226-778-0014." or "" when no number is set. */
export function arrivalLine(phone: string | null | undefined): string {
  const s = (phone ?? "").trim();
  return s ? `When you arrive, call ${s}. ` : "";
}

/** S824f: the arrival note, then who to call. "" when neither is set. */
export function arrivalLines(p: { arrival_phone?: string | null; arrival_note?: string | null }): string {
  const note = arrivalNoteForSms(p.arrival_note);
  return `${note ? `${note} ` : ""}${arrivalLine(p.arrival_phone)}`;
}

/** Booking-confirmation text. The renter just self-booked; first SMS touch. */
export function bookingConfirmationSms(p: SmsCopyInput): string {
  const org = (p.org_name || "Our leasing team").trim();
  const addr = p.property_address ? p.property_address.trim() : "the property";
  if (p.booking_requires_confirmation === true) {
    return noEmDash(
      `${org}: your viewing request at ${addr} for ${p.when_label} is in. ` +
        `Someone from our team will reach out to confirm before your viewing. ` +
        `${arrivalLines(p)}Reply here if you need to reschedule. ${OPT_OUT_LINE}`,
    );
  }
  return noEmDash(
    `${org}: your viewing at ${addr} is confirmed for ${p.when_label}. ` +
      `${arrivalLines(p)}Reply here if you need to reschedule. ${OPT_OUT_LINE}`,
  );
}

/** Showing-reminder text (24h, same-day, or optional 2h before). */
export function showingReminderSms(p: SmsCopyInput, kind: "24h" | "sameday" | "2h"): string {
  const org = (p.org_name || "Our leasing team").trim();
  const addr = p.property_address ? p.property_address.trim() : "the property";
  // S728: an unconfirmed renter is told plainly that the time may go to
  // someone else, instead of a reminder that reads as settled and then a
  // release an hour before (4 of 5 Agile cancellations in 30 days).
  const unconfirmed = p.confirmed === false;
  const confirm = p.confirm_url?.trim() || p.reschedule_url?.trim() || p.cancel_url?.trim();
  if (unconfirmed && kind !== "2h") {
    const day = kind === "sameday" ? "today" : "tomorrow";
    const keep = confirm ? `Keep it: ${confirm}` : "Reply here to keep it.";
    return noEmDash(
      `${org}: your viewing at ${addr} is ${day}, ${p.when_label}. Not confirmed yet, so the time may go to someone else. ${keep} ${OPT_OUT_LINE}`,
    );
  }
  const lead =
    kind === "2h"
      ? "your viewing is coming up soon"
      : kind === "sameday"
        ? "you're booked for a viewing today"
        : "a reminder of your upcoming viewing";
  // One link. The confirm page offers reschedule and cancel too, so three
  // links only cost two extra segments per text (434 chars) against the
  // account's monthly allowance.
  const actionLine = confirm ? `Confirm, change or cancel: ${confirm}` : "Reply here to reschedule.";
  // S754c: the day-of texts say who to call on arrival.
  const arrive = kind === "24h" ? "" : arrivalLines(p);
  return noEmDash(
    `${org}: ${lead} at ${addr} for ${p.when_label}. ${arrive}${actionLine} ${OPT_OUT_LINE}`,
  );
}

/** Repair-appointment-reminder text (the day before, or the same day). */
export function repairReminderSms(p: SmsCopyInput, kind: "1d" | "sameday"): string {
  const org = (p.org_name || "Your property team").trim();
  const addr = p.property_address ? p.property_address.trim() : "your unit";
  const lead =
    kind === "sameday"
      ? "your repair visit is today"
      : "a reminder of your repair visit tomorrow";
  return noEmDash(
    `${org}: ${lead} at ${addr}, arriving ${p.when_label}. ` +
      `Please be available, or reply here to reschedule. ${OPT_OUT_LINE}`,
  );
}

/**
 * S865: building-visit heads-up. The landlord (or the trade on its job link)
 * pressed "on the way"; units that asked for a heads-up get this text. Not a
 * notice of entry: the written notice went out when the visit was booked.
 */
export function visitHeadsUpSms(p: {
  org_name: string | null;
  property_address: string | null;
  minutes: number;
  position: number | null;
  total: number;
  expected_label: string | null;
}): string {
  const org = (p.org_name || "Your property team").trim();
  const addr = p.property_address ? p.property_address.trim() : "your unit";
  const order =
    p.position != null && p.total > 1
      ? ` Your unit is ${p.position} of ${p.total}${p.expected_label ? `, expected around ${p.expected_label}` : ""}.`
      : p.expected_label
        ? ` Expected at your unit around ${p.expected_label}.`
        : "";
  return noEmDash(
    `${org}: the technician is about ${p.minutes} minutes from the building for the visit at ${addr}.${order} ` +
      `Reply here if anything has changed. ${OPT_OUT_LINE}`,
  );
}

/** Waiting-list vacancy alert - a unit the renter asked about is available. */
export function waitlistVacancySms(p: {
  org_name: string | null;
  property_address: string | null;
  rent_label: string | null;
}): string {
  const org = (p.org_name || "Our leasing team").trim();
  const rent = p.rent_label ? ` (${p.rent_label.trim()})` : "";
  const what = p.property_address
    ? `${p.property_address.trim()}${rent}`
    : "a rental you asked about";
  return noEmDash(
    `${org}: ${what} is available again - you asked to be notified. ` +
      `Reply here to book a viewing. ${OPT_OUT_LINE}`,
  );
}

/**
 * S709: new viewing times opened for a rental the renter asked about (they
 * told us no time worked). Same rule as the email: only sent when their own
 * building has an open time.
 */
export function viewingTimesOpenedSms(p: {
  org_name: string | null;
  property_address: string | null;
  booking_url: string;
}): string {
  const org = (p.org_name || "Our leasing team").trim();
  const what = p.property_address ? p.property_address.trim() : "the rental you asked about";
  return noEmDash(
    `${org}: new viewing times just opened for ${what}. Book one here: ${p.booking_url.trim()} ${OPT_OUT_LINE}`,
  );
}

/**
 * S702: the one text a renter gets after they called or left a voicemail and
 * the landlord forwarded it. It carries the booking link, and an answer to
 * their question when the rental's facts answer it.
 */
export function callBackSms(p: {
  org_name: string | null;
  property_address: string | null;
  booking_url: string | null;
  answer?: string | null;
}): string {
  const org = (p.org_name || "Our leasing team").trim();
  const what = p.property_address ? p.property_address.trim() : "our rental";
  const answer = p.answer ? ` ${p.answer.trim()}` : "";
  const action = p.booking_url
    ? ` Book a viewing here: ${p.booking_url.trim()}`
    : " Reply here and we will get back to you.";
  return noEmDash(`${org}: thanks for calling about ${what}.${answer}${action} ${OPT_OUT_LINE}`);
}

export type OpenPhoneInboundCall = {
  kind: "call_completed";
  from: string;
  to: string;
  status: string | null;
  answered: boolean;
  voicemail: boolean;
};

/**
 * S702: an incoming call to our texting number (a renter calling back the
 * number our reminders come from). Nobody answers that number, so the route
 * logs the call on the renter's record and tells the landlord.
 */
export function parseOpenPhoneCall(payload: unknown): OpenPhoneInboundCall | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as any;
  if (root.type !== "call.completed") return null;
  const object = root.data?.object;
  if (!object || typeof object !== "object") return null;
  if (object.direction !== "incoming") return null;
  const from = stringValue(object.from);
  const rawTo = object.to;
  const to = Array.isArray(rawTo) ? stringValue(rawTo[0]) : stringValue(rawTo);
  if (!from || !to) return null;
  const status = stringValue(object.status);
  const answered = Boolean(object.answeredAt) || status === "completed";
  const voicemail = Boolean(object.voicemail && (object.voicemail.url || object.voicemail.duration));
  return { kind: "call_completed", from, to, status, answered, voicemail };
}

/**
 * Rough SMS segment count. GSM-7 packs 160 chars (153 per part when concatenated);
 * any non-GSM char forces UCS-2 at 70 (67 per part). Used in tests to keep our
 * transactional copy within a sane (<=2) segment budget.
 */
export function smsSegments(body: string): number {
  if (!body) return 0;
  // Treat printable ASCII (+ CR/LF) as GSM-7-safe; anything else (accents,
  // emoji, smart punctuation) forces the UCS-2 budget. Good enough for our
  // English transactional copy.
  const isGsm = /^[\x20-\x7E\r\n]*$/.test(body);
  const len = body.length;
  if (isGsm) {
    if (len <= 160) return 1;
    return Math.ceil(len / 153);
  }
  if (len <= 70) return 1;
  return Math.ceil(len / 67);
}

// ---------------------------------------------------------------------------
// Inbound webhook signature (Twilio X-Twilio-Signature). Pure + testable.
// ---------------------------------------------------------------------------

/**
 * Compute Twilio's request signature: base64( HMAC-SHA1( authToken,
 * fullUrl + each POST param sorted-by-key and concatenated as key+value ) ).
 * See https://www.twilio.com/docs/usage/security#validating-requests
 */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

/** Constant-time compare of the expected vs the received signature. */
export function verifyTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  received: string | null | undefined,
): boolean {
  if (!authToken || !received) return false;
  const expected = computeTwilioSignature(authToken, url, params);
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export type OpenPhoneInboundMessage = {
  kind: "message_received";
  from: string;
  to: string;
  body: string;
};

function decodeBase64(value: string | null | undefined): Buffer | null {
  const trimmed = (value || "").trim();
  if (!trimmed || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
  try {
    const decoded = Buffer.from(trimmed, "base64");
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Verify OpenPhone/QUO's inbound webhook signature:
 *   openphone-signature: hmac;1;<unixMillisTimestamp>;<base64Sig>
 *
 * The signature is base64( HMAC-SHA256( base64decode(secret),
 * timestamp + "." + rawBody ) ). Multiple comma-separated signatures are
 * accepted so future key rotation can work without changing the route.
 */
export function verifyOpenPhoneSignature(
  signingSecretBase64: string,
  signatureHeader: string | null | undefined,
  rawBody: string,
  opts: { toleranceSec?: number; nowMs?: number } = {},
): boolean {
  const key = decodeBase64(signingSecretBase64);
  if (!key || !signatureHeader) return false;

  const toleranceMs = (opts.toleranceSec ?? 300) * 1000;
  const nowMs = opts.nowMs ?? Date.now();

  for (const part of signatureHeader.split(",")) {
    const pieces = part.trim().split(";");
    if (pieces.length !== 4) continue;
    const [scheme, version, timestampRaw, signatureRaw] = pieces;
    if (scheme !== "hmac" || version !== "1") continue;

    const timestamp = Number(timestampRaw);
    if (!Number.isFinite(timestamp) || !Number.isInteger(timestamp)) continue;
    if (Math.abs(nowMs - timestamp) > toleranceMs) continue;

    const received = decodeBase64(signatureRaw);
    if (!received) continue;

    const computed = createHmac("sha256", key)
      .update(`${timestampRaw}.${rawBody}`, "utf-8")
      .digest();
    if (computed.length !== received.length) continue;

    try {
      if (timingSafeEqual(computed, received)) return true;
    } catch {
      // Length is checked above; keep this defensive for malformed buffers.
    }
  }
  return false;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Extract the only QUO/OpenPhone webhook event this route acts on. All delivery,
 * call, contact, and outbound events return null and are acknowledged by the
 * route without side effects.
 */
export function parseOpenPhoneInbound(payload: unknown): OpenPhoneInboundMessage | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as any;
  if (root.type !== "message.received") return null;

  const object = root.data?.object;
  if (!object || typeof object !== "object") return null;
  if (object.direction !== "incoming") return null;

  const from = stringValue(object.from);
  const body =
    stringValue(object.body) ??
    stringValue(object.text) ??
    stringValue(object.content);
  const rawTo = object.to;
  const to = Array.isArray(rawTo) ? stringValue(rawTo[0]) : stringValue(rawTo);
  if (!from || !to || !body) return null;

  return { kind: "message_received", from, to, body };
}

// ---------------------------------------------------------------------------
// Sender (I/O). Best-effort; never throws.
// ---------------------------------------------------------------------------

export type SendSmsInput = { to: string | null | undefined; body: string };
/** S717: every send names the org it is for, so the shared-number gate holds. */
export type SendOrgSmsInput = SendSmsInput & { organizationId: string | null | undefined };

// S717: every renter text goes out from ONE QUO number registered to
// Vacantless as a sole proprietor. That registration covers Agile (the
// founder's own leasing) and nobody else, and replies to it cannot be routed
// per landlord. An account with its own number (lib/org-sms-numbers.ts)
// texts from it instead; otherwise texting is on only for accounts with the
// staff-only shared_sms_number switch (lib/platform-switches.ts; Agile is
// built in).

/** Built-in accounts only (no database). Pure. The send gate also reads staff switches. */
export function orgCanUseSharedSmsNumber(orgId: string | null | undefined): boolean {
  return builtInSwitchOn("shared_sms_number", orgId);
}

/**
 * S728: will this account's renters actually get texts today? True only when
 * texting is live, the account turned it on, the plan includes renter texts
 * and the account has a number to send from. The renter page shows its
 * "We'll text you" line only when this is true, so no renter is promised a
 * text that never comes. Never throws.
 */
export async function orgTextsRenters(orgId: string | null | undefined): Promise<boolean> {
  if (!orgId || !smsLive()) return false;
  try {
    const { createAdminClient } = await import("./supabase/admin");
    const { canUseRenterSms } = await import("./billing");
    const admin = createAdminClient();
    if (!admin) return false;
    const { data: org } = await admin
      .from("organizations")
      .select("sms_enabled, plan")
      .eq("id", orgId)
      .maybeSingle();
    const o = org as { sms_enabled?: boolean | null; plan?: string | null } | null;
    if (!o || o.sms_enabled !== true || !canUseRenterSms(o.plan)) return false;
    const standing = await orgSmsStanding(orgId);
    return !!standing.ownNumber || standing.onSharedNumber;
  } catch {
    return false;
  }
}

// S717: an account with its own number (lib/org-sms-numbers.ts, 0248) texts
// from it through Twilio; otherwise the shared-number switch decides.
async function orgSmsStanding(
  orgId: string | null | undefined,
): Promise<{ ownNumber: string | null; onSharedNumber: boolean }> {
  if (!orgId) return { ownNumber: null, onSharedNumber: false };
  try {
    const { createAdminClient } = await import("./supabase/admin");
    const admin = createAdminClient();
    const ownNumber = await orgOwnSmsNumber(admin, orgId);
    if (ownNumber) return { ownNumber, onSharedNumber: false };
    const onSharedNumber =
      orgCanUseSharedSmsNumber(orgId) || (await orgHasSwitch(admin, "shared_sms_number", orgId));
    return { ownNumber: null, onSharedNumber };
  } catch {
    return { ownNumber: null, onSharedNumber: orgCanUseSharedSmsNumber(orgId) };
  }
}
export type SmsProvider = "twilio" | "quo" | "none";

type ActiveSmsProvider = Exclude<SmsProvider, "none">;
type SmsBackend = {
  ready: (env: NodeJS.ProcessEnv) => boolean;
  send: (input: SendSmsInput) => Promise<SmsResult>;
};
/** S717: a send from a landlord's own Twilio number names that number. */
type TwilioSendInput = SendSmsInput & { from?: string | null };

function twilioReady(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_AUTH_TOKEN &&
      (env.TWILIO_MESSAGING_SERVICE_SID || env.TWILIO_FROM),
  );
}

function quoReady(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.QUO_API_KEY && (env.QUO_FROM || env.QUO_PHONE_NUMBER_ID));
}

/**
 * Send one SMS via the Twilio REST API (no SDK — raw fetch, mirrors the Brevo
 * helper). Never throws; returns { sent:false, reason } when unconfigured, the
 * number is unusable, or Twilio rejects it.
 */
async function sendViaTwilio({ to, body, from: ownFrom }: TwilioSendInput): Promise<SmsResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  // An own number always sends as itself, never through the shared service.
  const messagingServiceSid = ownFrom ? undefined : process.env.TWILIO_MESSAGING_SERVICE_SID;
  const from = ownFrom || process.env.TWILIO_FROM;

  if (!sid || !token || (!messagingServiceSid && !from)) {
    return { sent: false, reason: "no_credentials" };
  }
  const e164 = normalizePhoneE164(to);
  if (!e164) return { sent: false, reason: "invalid_number" };
  if (!body || !body.trim()) return { sent: false, reason: "no_body" };

  const form = new URLSearchParams();
  form.set("To", e164);
  form.set("Body", body);
  if (messagingServiceSid) form.set("MessagingServiceSid", messagingServiceSid);
  else form.set("From", from as string);
  if (process.env.TWILIO_STATUS_CALLBACK_URL) {
    form.set("StatusCallback", process.env.TWILIO_STATUS_CALLBACK_URL);
  }

  const auth = Buffer.from(`${sid}:${token}`).toString("base64");

  try {
    const res = await fetch(
      `${TWILIO_API_BASE}/${encodeURIComponent(sid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          authorization: `Basic ${auth}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: form.toString(),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `twilio_${res.status}:${detail.slice(0, 200)}` };
    }
    const json = (await res.json().catch(() => ({}))) as { sid?: string };
    return { sent: true, sid: json.sid };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

/**
 * Send one SMS via the QUO/OpenPhone REST API. Never throws; returns the same
 * caller-facing no_credentials / invalid_number / no_body reasons as Twilio.
 */
async function sendViaQuo({ to, body }: SendSmsInput): Promise<SmsResult> {
  const apiKey = process.env.QUO_API_KEY;
  const from = process.env.QUO_FROM || process.env.QUO_PHONE_NUMBER_ID;

  if (!apiKey || !from) {
    return { sent: false, reason: "no_credentials" };
  }
  const e164 = normalizePhoneE164(to);
  if (!e164) return { sent: false, reason: "invalid_number" };
  if (!body || !body.trim()) return { sent: false, reason: "no_body" };

  const payload = buildQuoPayload(e164, body, from);
  if (!payload) return { sent: false, reason: "invalid_number" };

  try {
    const res = await fetch(process.env.QUO_API_BASE || QUO_MESSAGES_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `quo_${res.status}:${detail.slice(0, 200)}` };
    }
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      data?: { id?: string };
    };
    return { sent: true, sid: json.data?.id || json.id };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

const SMS_BACKENDS: Record<ActiveSmsProvider, SmsBackend> = {
  twilio: { ready: twilioReady, send: sendViaTwilio },
  quo: { ready: quoReady, send: sendViaQuo },
};
const SMS_PROVIDER_ORDER: ActiveSmsProvider[] = ["twilio", "quo"];

function isSmsBackendName(value: string): value is ActiveSmsProvider {
  return Object.prototype.hasOwnProperty.call(SMS_BACKENDS, value);
}

/** Which backend sendSms will use, given current env. Pure; no I/O. */
export function selectSmsProvider(env = process.env): SmsProvider {
  const pref = (env.SMS_PROVIDER || "").trim().toLowerCase();
  if (pref) {
    if (!isSmsBackendName(pref)) return "none";
    return SMS_BACKENDS[pref].ready(env) ? pref : "none";
  }
  for (const provider of SMS_PROVIDER_ORDER) {
    if (SMS_BACKENDS[provider].ready(env)) return provider;
  }
  return "none";
}

/** Default-closed master go-live switch. Only SMS_LIVE=true opens outbound SMS. */
export function smsLive(env = process.env): boolean {
  return env.SMS_LIVE === "true";
}

/** Whether enough provider config exists to actually send. */
export function isSmsConfigured(): boolean {
  return smsLive() && selectSmsProvider() !== "none";
}

/** S717: own-number texts need only the live switch and the Twilio account keys. */
export function isOwnNumberSmsConfigured(env = process.env): boolean {
  return smsLive(env) && Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN);
}

/**
 * Send one SMS through the selected provider. Never throws; returns
 * { sent:false, reason } when unconfigured, the number is unusable, or the
 * provider rejects it.
 */
export async function sendSms({ to, body, organizationId }: SendOrgSmsInput): Promise<SmsResult> {
  if (!smsLive()) return { sent: false, reason: "sms_not_live" };
  const route = routeSms({ ...(await orgSmsStanding(organizationId)), to });
  if (route.kind === "none") return { sent: false, reason: route.reason };
  if (route.kind === "own") {
    // S726f: monthly limit per landlord number (lib/sms-limit.ts). Over it, the
    // text is skipped and the renter still gets the email.
    try {
      const { createAdminClient } = await import("./supabase/admin");
      const { overMonthlyTextLimit, textsSentThisMonth, textLimitForOrg } = await import("./sms-limit");
      const smsAdmin = createAdminClient();
      // S779: the limit follows the plan's door band.
      const [sentThisMonth, monthlyLimit] = await Promise.all([
        textsSentThisMonth(smsAdmin, organizationId),
        textLimitForOrg(smsAdmin, organizationId),
      ]);
      if (overMonthlyTextLimit(sentThisMonth, monthlyLimit)) {
        return { sent: false, reason: "monthly_text_limit" };
      }
    } catch {
      // Never block a text because the count could not be read.
    }
    const result = await sendViaTwilio({ to, body, from: route.from });
    // S777 (KI1549): every own-number text counts toward the month, alerts too.
    if (result.sent) {
      try {
        const { createAdminClient } = await import("./supabase/admin");
        const { logTextSent } = await import("./sms-limit");
        await logTextSent(createAdminClient(), organizationId);
      } catch {
        // Counting must never fail a text that was sent.
      }
    }
    return result;
  }
  const provider = selectSmsProvider();
  return provider === "none"
    ? { sent: false, reason: "no_credentials" }
    : SMS_BACKENDS[provider].send({ to, body });
}
