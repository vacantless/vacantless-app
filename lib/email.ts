// Server-only Brevo (transactional) email helper.
//
// Sends the instant branded auto-reply when a public inquiry lands. Reads its
// credentials from server-only env vars and DEGRADES GRACEFULLY: if
// BREVO_API_KEY is not set (or the renter left no email), it simply returns
// { sent: false } and the lead is unaffected. This lets the feature ship now
// and activate the moment the key is added to Vercel — no code change needed.
//
// Brevo account: Vacantless (ad3f79001), domain-authenticated for vacantless.com.
// Generate a v3 API key under SMTP & API → API Keys (NOT the SMTP login used by
// Zapier) and set it in Vercel as BREVO_API_KEY (server-only, no NEXT_PUBLIC_).

import { cleanArrivalNote } from "@/lib/arrival-note";
import { emergencyEmailSubject, emergencyLabel, parseEmergencyKind } from "./tenant-emergency";
import { nurtureCopy, type NurtureCopy } from "@/lib/nurture";
import { TEST_SAMPLE, TEST_SUBJECT_PREFIX } from "@/lib/test-email";
import { DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import { telDialString } from "@/lib/showing-contact";
import { isValidMailAlias } from "@/lib/email-ingest";
import { createAdminClient } from "@/lib/supabase/admin";
import { gateRenterEmail, kindFromTags } from "@/lib/renter-email-block";
import { renterUnsubscribeUrl } from "@/lib/renter-unsubscribe-server";
import { demoEmail, isDemoEmail } from "@/lib/demo-account";
import { MARKETPLACE_HELPER_INSTALL_URL } from "@/lib/marketplace-helper";
import { pastRenterInviteLines, senderFooterLine } from "@/lib/past-renters-fit";

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/** S715: no em dashes in any email (Noam's standing copy rule). Pure. */
export function scrubEmDashes(s: string): string {
  return s.replace(/\s*(?:\u2014|&mdash;|&#8212;)\s*/g, " - ");
}

/**
 * S715: every Brevo send goes through here, so the copy rules hold for every
 * email, including templates an operator edited in Settings.
 */
async function brevoFetch(init: RequestInit): Promise<Response> {
  let body = init.body;
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      for (const k of ["subject", "htmlContent", "textContent"]) {
        if (typeof parsed[k] === "string") parsed[k] = scrubEmDashes(parsed[k] as string);
      }
      // S728: one gate for every renter email. A renter who unsubscribed gets
      // no marketing email again; their own booking confirmation and
      // reminders still go (Brevo's unsubscribe block is lifted for those).
      // A bounced or spam-reported address gets nothing and the caller sees
      // why in the reason (brevo_422:...).
      const kind = kindFromTags(parsed.tags);
      const to = Array.isArray(parsed.to) ? (parsed.to[0] as { email?: string } | undefined) : undefined;
      // S809: the demo login (demo@vacantless.com) is a member of Lakeview with
      // no mailbox behind it; every alert to it bounced (550 5.1.1) and bounces
      // hurt sending for everyone. Never send to it; report it as skipped.
      if (isDemoEmail(to?.email ?? null, demoEmail(process.env))) {
        return new Response(JSON.stringify({ message: "skipped: demo login has no mailbox" }), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      }
      const apiKey = (init.headers as Record<string, string> | undefined)?.["api-key"] ?? process.env.BREVO_API_KEY ?? "";
      const verdict = await gateRenterEmail(createAdminClient(), to?.email ?? null, kind, apiKey);
      if (!verdict.allow) {
        return new Response(JSON.stringify({ message: verdict.reason }), {
          status: 422,
          headers: { "content-type": "application/json" },
        });
      }
      body = JSON.stringify(parsed);
    } catch {
      // Not JSON: send as is.
    }
  }
  return fetch(BREVO_ENDPOINT, { ...init, body });
}

/** S728: the unsubscribe line at the foot of every marketing email to a renter. Pure. */
export function unsubscribeFooterHtml(url: string | null | undefined, brand: string): string {
  const u = (url ?? "").trim();
  if (!u) return "";
  return ` <a href="${escapeHtml(u)}" style="color:${escapeHtml(brand)};">Unsubscribe from these emails</a>.`;
}

/** S715: Vacantless's own emails said "Sent by Vacantless via Vacantless." Pure. */
export function sentByLine(orgEscaped: string): string {
  return orgEscaped === "Vacantless" ? "Sent by Vacantless." : `Sent by ${orgEscaped} via Vacantless.`;
}

/**
 * S715: an alert with a button also printed the same link as a body line
 * ("Open the inquiry: <url>"), then the button, then the copy-and-paste box:
 * three copies. Drop body lines that only carry the button's link. Pure.
 */
export function stripActionUrlLines(body: string, url: string | null | undefined): string {
  const u = (url ?? "").trim();
  if (!u) return body;
  return body
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      return !(t === u || t.endsWith(" " + u) || t.endsWith(":" + u));
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// All vacantless.com mail goes out under the one domain-authed sender; the
// per-org identity rides in the display name + reply-to so each customer's
// renters see the customer's brand.
const DEFAULT_SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL || "leads@vacantless.com";

// Public base URL for links we put in emails (e.g. the feedback page). Override
// with NEXT_PUBLIC_APP_URL in Vercel; defaults to the production deployment.
const APP_BASE_URL = (
  process.env.NEXT_PUBLIC_APP_URL || "https://vacantless-app.vercel.app"
).replace(/\/+$/, "");

// The reply-to a renter's reply lands on. Uses the org's configured
// reply_to_email when set; otherwise the shared default sender. Centralized so
// all three senders (auto-reply, booking confirmation, reminder) stay in sync.
function replyToOf(replyToEmail: string | null | undefined, orgName: string | null) {
  return {
    email: replyToEmail || DEFAULT_SENDER_EMAIL,
    name: orgName || "Vacantless",
  };
}

export function senderOf(mailAlias: string | null | undefined, orgName: string | null) {
  if (process.env.RENTER_FROM_ORG_ALIAS === "1" && isValidMailAlias(mailAlias)) {
    return {
      name: orgName || "Vacantless",
      email: `${mailAlias}@vacantless.com`,
    };
  }
  return {
    name: orgName || "Vacantless",
    email: DEFAULT_SENDER_EMAIL,
  };
}

export type AutoReplyPayload = {
  lead_id: string;
  lead_reused?: boolean | null;
  lead_has_showing?: boolean | null;
  /** S728: the renter's answers qualified out (income, move-in or pets). */
  qualified_out?: boolean | null;
  /** S728: the account gates self-booking on pre-screening. */
  gate_booking?: boolean | null;
  org_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  rent_cents: number | null;
  template_subject: string | null;
  template_body: string | null;
  // S702: the public booking page, set only when the listing has open viewing
  // times right now. The default auto-reply then invites the renter to pick a
  // time instead of promising a callback; operator templates get {{booking_url}}.
  booking_url?: string | null;
  // S702: a one or two sentence answer to the renter's own question, written
  // from the rental's facts only (lib/ai-enquiry). Null when the facts do not
  // answer it. Templates get {{answer}}.
  answer_text?: string | null;
  // S702: set when the enquiry came from another website (forwarded email),
  // so the footer does not claim they used our listing page.
  via_site?: string | null;
};

export type SendResult = { sent: boolean; reason?: string; subject?: string };

function firstName(name: string | null): string {
  if (!name) return "there";
  return name.trim().split(/\s+/)[0] || "there";
}

function formatRent(cents: number | null): string | null {
  if (cents == null) return null;
  return "$" + Math.round(cents / 100).toLocaleString("en-CA") + "/month";
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// {{token}} substitution for operator-authored template overrides.
function applyTokens(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k) =>
    Object.prototype.hasOwnProperty.call(vars, k.toLowerCase())
      ? vars[k.toLowerCase()]
      : m
  );
}

function defaultSubject(p: AutoReplyPayload): string {
  const org = p.org_name || "the leasing team";
  return p.property_address
    ? `Thanks for your interest in ${p.property_address}`
    : `Thanks for reaching out to ${org}`;
}

function defaultHtml(p: AutoReplyPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const rent = formatRent(p.rent_cents);
  const directEmail = p.reply_to_email?.trim();
  const directReplyCopy = directEmail
    ? `, or write to us directly at <a href="mailto:${escapeHtml(directEmail)}" style="color:${escapeHtml(
        brand,
      )};font-weight:600;">${escapeHtml(directEmail)}</a>`
    : "";

  const bookingUrl = p.booking_url?.trim() || null;
  const answer = p.answer_text?.trim() || null;
  const answerLine = answer
    ? `<p style="margin:0 0 16px;">${escapeHtml(answer)}</p>`
    : "";
  const about = addr
    ? `We received your inquiry about <strong>${addr}</strong>${
        rent ? ` (${escapeHtml(rent)})` : ""
      }`
    : "We received your inquiry";
  const propLine = bookingUrl
    ? `<p style="margin:0 0 16px;">${about}. You can book a viewing yourself right now:</p>
      <p style="margin:0 0 16px;"><a href="${escapeHtml(bookingUrl)}" style="display:inline-block;background:${escapeHtml(
        brand,
      )};color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;">Pick a viewing time</a></p>
      <p style="margin:0 0 16px;">If none of the times work for you, reply to this email and we will find one.</p>`
    : `<p style="margin:0 0 16px;">${about} and someone from our team will be in touch shortly to arrange a viewing.</p>`;

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      ${answerLine}
      ${propLine}
      <p style="margin:0 0 16px;">In the meantime, feel free to reply to this email with any questions${directReplyCopy}. We look forward to helping you find your next home.</p>
      <p style="margin:24px 0 0;color:#52525b;">Warm regards,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      ${
        p.via_site
          ? `You are receiving this because you asked about our listing on ${escapeHtml(p.via_site)}.`
          : "You are receiving this because you submitted an inquiry on our listing page."
      }
    </div>
  </div>
</body></html>`;
}

// ---------------------------------------------------------------------------
// Booking confirmation (M3). Sent when a renter self-books a showing slot.
// ---------------------------------------------------------------------------

export type BookingPayload = {
  lead_id: string;
  showing_id?: string | null;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  when_label: string; // already formatted in the org timezone
  // Self-serve "Cancel this viewing" link (S418). When present, the email offers
  // a one-tap cancel that fires a structured leasing.showing_cancelled event to
  // the operator, instead of relying on a free-text reply that dead-ends at
  // reply_to_email. Optional/back-compat: absent => the reply-only wording.
  cancel_url?: string | null;
  // The org call/text-on-arrival phone, threaded so the confirmation shows who
  // to call/text if late (S448). Optional; the line renders only when present.
  // (showing_instructions dropped S473/S474 — it's an agent-only lockbox note.)
  leasing_phone?: string | null;
  // S824f: the rental's renter arrival note ("Buzz 20..."); renders only when set.
  arrival_note?: string | null;
  // S490: copy-only gate. The slot is still reserved, but the renter is told an
  // agent will confirm before the viewing. Default false preserves old copy.
  booking_requires_confirmation?: boolean | null;
  // S721: the viewing's "Add to calendar" page (lib/viewing-calendar-server.ts).
  // Optional: absent => no calendar line.
  calendar_url?: string | null;
};

// S721: one "Add to calendar" line for the renter's viewing emails. When the
// time moved, say plainly that an earlier calendar entry does not update itself.
export function calendarLineHtml(
  url: string | null | undefined,
  brand: string,
  moved = false,
): string {
  const u = url?.trim();
  if (!u) return "";
  const link = `<a href="${escapeHtml(u)}" style="color:${escapeHtml(brand)};font-weight:600;">Add to your calendar</a>`;
  return moved
    ? `<p style="margin:0 0 16px;">${link}. If you added the old time to your calendar, delete that one.</p>`
    : `<p style="margin:0 0 16px;">${link} (Google, Apple or Outlook).</p>`;
}

// Shared renter-facing viewing logistics (S448): a tap-to-navigate map link
// (always, when there's an address), a call/text-if-late number (when the org
// has an arrival phone), and the photo-ID / duration / "your agent will meet you"
// line. Each row renders only when its data is present, so it degrades cleanly to
// just the map. (Agent-only showing_instructions are NOT rendered here — S473/S474.)
function mapsUrl(address: string | null | undefined): string | null {
  const a = address?.trim();
  return a
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`
    : null;
}

function viewingLogisticsHtml(p: {
  property_address: string | null;
  leasing_phone?: string | null;
  arrival_note?: string | null;
  brand: string;
}): string {
  const brand = escapeHtml(p.brand);
  const url = mapsUrl(p.property_address);
  const phone = p.leasing_phone?.trim();
  const note = cleanArrivalNote(p.arrival_note);
  const rows: string[] = [];
  // S824f: how to get in, before the map and the call line.
  if (note) {
    // S824i: the number sits right after the note, so "text or call" has it.
    const call = phone
      ? ` Call or text <a href="tel:${escapeHtml(telDialString(phone))}" style="color:${brand};font-weight:600;">${escapeHtml(phone)}</a>.`
      : "";
    rows.push(`<p style="margin:0 0 12px;"><strong>When you arrive:</strong> ${escapeHtml(note)}${call}</p>`);
  }
  if (url) {
    rows.push(
      `<p style="margin:0 0 12px;"><strong>Map + directions:</strong> <a href="${escapeHtml(url)}" style="color:${brand};font-weight:600;">Open in Google Maps</a></p>`,
    );
  }
  if (phone) {
    rows.push(
      `<p style="margin:0 0 12px;"><strong>Running late or can't find the entrance?</strong> Call or text <a href="tel:${escapeHtml(telDialString(phone))}" style="color:${brand};font-weight:600;">${escapeHtml(phone)}</a> and we'll help you get in.</p>`,
    );
  }
  rows.push(
    `<p style="margin:0 0 16px;color:#52525b;">Please bring a piece of photo ID. The walk-through takes about 10-15 minutes, and your leasing agent will meet you there.</p>`,
  );
  return rows.join("\n      ");
}

function bookingHtml(p: BookingPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const when = escapeHtml(p.when_label);
  const requiresConfirmation = p.booking_requires_confirmation === true;
  const intro = requiresConfirmation
    ? "Your viewing request is in. We'll confirm your viewing before it happens. Here are the details:"
    : "Your viewing is confirmed. Here are the details:";
  const visitNote = requiresConfirmation
    ? `This is an in-person walk-through at the property. Someone from ${org} will reach out to confirm before your viewing.`
    : "This is an in-person walk-through at the property, not a phone or video call. Please arrive at the address above at your scheduled time.";
  const signoff = requiresConfirmation ? "Thank you" : "See you then";

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">${intro}</p>
      <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        <p style="margin:0 0 6px;color:#3f3f46;">${when}</p>
        <p style="margin:0;color:#3f3f46;">${visitNote}</p>
      </div>
      ${viewingLogisticsHtml({ property_address: p.property_address, leasing_phone: p.leasing_phone, arrival_note: p.arrival_note, brand })}
      ${calendarLineHtml(p.calendar_url, brand)}
      ${
        p.cancel_url
          ? `<p style="margin:0 0 16px;">Need to change your plans? <a href="${escapeHtml(
              p.cancel_url
            )}" style="color:${escapeHtml(
              brand
            )};font-weight:600;">Cancel this viewing</a>. To reschedule, cancel and pick a new time, or just reply to this email.</p>`
          : `<p style="margin:0 0 16px;">If you need to change or cancel, just reply to this email and we'll sort it out.</p>`
      }
      <p style="margin:24px 0 0;color:#52525b;">${signoff},<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you booked a viewing on our listing page.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded booking confirmation. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the renter left no email.
 */
export async function sendBookingConfirmation(
  p: BookingPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject =
    p.booking_requires_confirmation === true
      ? p.property_address
        ? `Your viewing request at ${p.property_address} is in`
        : "Your viewing request is in"
      : p.property_address
        ? `Your viewing at ${p.property_address} is confirmed`
        : "Your viewing is confirmed";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: bookingHtml(p),
    tags: [
      "kind:booking_confirmation",
      `lead:${p.lead_id}`,
      ...(p.showing_id ? [`showing:${p.showing_id}`] : []),
    ],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Rental application invite (S454, Slice 1). Sent to a lead when the operator
// requests a rental application: a branded email carrying the tokenized /apply
// link. Best-effort, never throws — mirrors sendBookingConfirmation (direct
// transactional Brevo send). The link opens the public Form-410-equivalent
// capture; no sensitive identifiers are collected here (Model B).
// ---------------------------------------------------------------------------

// S820b: a plain-text copy for the application, credit check and offer
// emails. Without one the mail service writes its own, which showed "$1500"
// for "$1,500" in inbox previews. Links keep their address.
export function plainTextOfEmail(html: string): string {
  const body = html.replace(/^[\s\S]*?<body[^>]*>/i, "").replace(/<\/body>[\s\S]*$/i, "");
  return body
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
      const t = text.replace(/<[^>]+>/g, "").trim();
      return t && t !== href ? `${t}: ${href}` : href;
    })
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|ul|div)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((l) => l.trim())
    .filter((l, i, a) => l || (i > 0 && a[i - 1]))
    .join("\n")
    .trim();
}

export type RentalApplicationInvitePayload = {
  applicant_name: string | null;
  applicant_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  apply_url: string; // absolute /apply/<token> link
  // S820b: set for a co-applicant: the renter who asked, so the email says who added them.
  added_by_name?: string | null;
  // S826a: the link is the account's own form (Buildium and the like), not ours.
  own_form?: boolean;
};

export function rentalApplicationInviteHtml(p: RentalApplicationInvitePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.applicant_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const url = escapeHtml(p.apply_url);
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const addedBy = p.added_by_name?.trim() ? escapeHtml(p.added_by_name.trim()) : null;
  const propLine = addedBy
    ? `<p style="margin:0 0 16px;">${addedBy} added you to their application${addr ? ` for <strong>${addr}</strong>` : ""}. Each adult fills in and signs their own, so please complete yours.</p>`
    : addr
      ? `<p style="margin:0 0 16px;">To move forward with <strong>${addr}</strong>, please complete your rental application.</p>`
      : `<p style="margin:0 0 16px;">To move forward, please complete your rental application.</p>`;
  const why = addedBy
    ? `You are receiving this because ${addedBy} added you to their rental application with ${org}.`
    : `You are receiving this because you inquired about a rental with ${org}.`;
  // S826a: their own form does not know which home this is: say what to enter.
  const whichHome =
    p.own_form && addr
      ? `<p style="margin:0 0 20px;">When the form asks which home you want, enter: <strong>${addr}</strong>.</p>`
      : "";
  // Their own form may ask for a SIN on its secure page, so only promise the email part.
  const never = p.own_form
    ? "We will never ask for your banking details by email."
    : "We will never ask for your SIN or banking details by email.";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      ${propLine}
      <p style="margin:0 0 20px;">It only takes a few minutes. You can save time by having your current address, employment, and reference details handy.</p>
      ${whichHome}
      <p style="margin:0 0 24px;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(brand)};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">Start your application</a>
      </p>
      <p style="margin:0 0 8px;color:#52525b;font-size:13px;">Or paste this link into your browser:</p>
      <p style="margin:0 0 16px;word-break:break-all;font-size:13px;"><a href="${url}" style="color:${escapeHtml(brand)};">${url}</a></p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      ${why} ${never}
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded rental-application invite. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the applicant left no email.
 */
export async function sendRentalApplicationInvite(
  p: RentalApplicationInvitePayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.applicant_email) return { sent: false, reason: "no_applicant_email" };

  const subject = p.property_address
    ? `Complete your rental application for ${p.property_address}`
    : "Complete your rental application";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.applicant_email,
        ...(p.applicant_name ? { name: p.applicant_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: rentalApplicationInviteHtml(p),
    textContent: plainTextOfEmail(rentalApplicationInviteHtml(p)),
    tags: ["kind:rental_application_invite"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S818: credit check ask. Sent when the landlord presses "Ask for credit check"
// on the applicant they picked. The link opens the applicant's own /apply page,
// which now shows the account's credit check step. Best-effort, never throws.
// ---------------------------------------------------------------------------

export type CreditCheckInvitePayload = {
  applicant_name: string | null;
  applicant_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  screening_name: string | null;
  apply_url: string; // absolute /apply/<token> link
};

export function creditCheckInviteHtml(p: CreditCheckInvitePayload): string {
  const brand = escapeHtml(p.brand_color || DEFAULT_BRAND_COLOR);
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.applicant_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const company = escapeHtml(p.screening_name || "their screening company");
  const url = escapeHtml(p.apply_url);
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const lead = addr
    ? `<p style="margin:0 0 16px;">Thanks for your application for <strong>${addr}</strong>. The next step is a credit check.</p>`
    : `<p style="margin:0 0 16px;">Thanks for your application. The next step is a credit check.</p>`;
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${brand};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      ${lead}
      <p style="margin:0 0 20px;">${org} uses ${company}. It takes a few minutes on their secure site. Your SIN and banking details go only to them.</p>
      <p style="margin:0 0 24px;">
        <a href="${url}" style="display:inline-block;background:${brand};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">Start my credit check</a>
      </p>
      <p style="margin:0 0 8px;color:#52525b;font-size:13px;">Or paste this link into your browser:</p>
      <p style="margin:0 0 16px;word-break:break-all;font-size:13px;"><a href="${url}" style="color:${brand};">${url}</a></p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you applied for a rental with ${org}. We will never ask for your SIN or banking details by email.
    </div>
  </div>
</body></html>`;
}

/** Best-effort credit check ask. Never throws. */
export async function sendCreditCheckInvite(p: CreditCheckInvitePayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.applicant_email) return { sent: false, reason: "no_applicant_email" };
  const subject = p.property_address
    ? `Next step for ${p.property_address}: your credit check`
    : "Next step: your credit check";
  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [{ email: p.applicant_email, ...(p.applicant_name ? { name: p.applicant_name } : {}) }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: creditCheckInviteHtml(p),
    textContent: plainTextOfEmail(creditCheckInviteHtml(p)),
    tags: ["kind:credit_check_invite"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S816: offer to rent. Each applicant gets their own link to read and sign.
// ---------------------------------------------------------------------------

export type ApplicationOfferInvitePayload = {
  applicant_name: string | null;
  applicant_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  term_lines: string[];
  offer_url: string; // absolute /offer/<token> link
  // S820b: what happens next. The other people signing, and the conditions.
  other_signers?: string[];
  conditions?: string | null;
};

export function applicationOfferInviteHtml(p: ApplicationOfferInvitePayload): string {
  const brand = escapeHtml(p.brand_color || DEFAULT_BRAND_COLOR);
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.applicant_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const url = escapeHtml(p.offer_url);
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const terms = p.term_lines.map((l) => `<li style="margin:0 0 4px;">${escapeHtml(l)}</li>`).join("");
  const names = (p.other_signers ?? []).map((n) => n.trim()).filter(Boolean).map(escapeHtml);
  const others = names.length
    ? `<li style="margin:0 0 4px;">${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`} ${names.length === 1 ? "gets their own link and signs too" : "get their own links and sign too"}.</li>`
    : "";
  const conditions = p.conditions?.trim()
    ? `<p style="margin:0 0 16px;"><strong>Conditions:</strong> ${escapeHtml(p.conditions.trim())}</p>`
    : "";
  const directEmail = p.reply_to_email?.trim();
  const direct = directEmail ? `, or write to ${escapeHtml(directEmail)}` : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${brand};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 12px;">Good news: ${org} is offering you ${addr ? `<strong>${addr}</strong>` : "the rental"}.</p>
      <ul style="margin:0 0 16px;padding-left:18px;">${terms}</ul>
      ${conditions}
      <p style="margin:0 0 24px;">
        <a href="${url}" style="display:inline-block;background:${brand};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px;">Read and sign the offer</a>
      </p>
      <p style="margin:0 0 8px;color:#52525b;font-size:13px;">Or paste this link into your browser:</p>
      <p style="margin:0 0 16px;word-break:break-all;font-size:13px;"><a href="${url}" style="color:${brand};">${url}</a></p>
      <p style="margin:0 0 8px;font-weight:600;">What happens next</p>
      <ul style="margin:0 0 16px;padding-left:18px;">
        <li style="margin:0 0 4px;">Read the offer and sign it by typing your name. If you would rather not go ahead, you can decline on the same page.</li>
        ${others}
        <li style="margin:0 0 4px;">Once everyone has signed, ${org} will be in touch about the lease and your move-in.</li>
      </ul>
      <p style="margin:0 0 16px;">Questions? Reply to this email${direct}.</p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you applied for a rental with ${org}. We will never ask for your SIN or banking details by email.
    </div>
  </div>
</body></html>`;
}

/** Best-effort branded offer email. Never throws. */
export async function sendApplicationOfferInvite(p: ApplicationOfferInvitePayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.applicant_email) return { sent: false, reason: "no_applicant_email" };
  const subject = p.property_address ? `Your offer for ${p.property_address}` : "Your rental offer";
  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [{ email: p.applicant_email, ...(p.applicant_name ? { name: p.applicant_name } : {}) }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: applicationOfferInviteHtml(p),
    textContent: plainTextOfEmail(applicationOfferInviteHtml(p)),
    tags: ["kind:application_offer"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Showing reschedule proposal (S497). Renter-facing: operator suggests 1-3
// currently open slots, but the viewing is not moved until the renter accepts
// through the POST-only magic link.
// ---------------------------------------------------------------------------

export type RescheduleProposalPayload = {
  lead_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  current_when_label: string | null;
  proposed_when_labels: string[];
  proposal_url: string;
  renter_url: string;
};

function timeChangeBlock(
  label: string,
  value: string,
  tone: "original" | "suggested",
  href?: string,
): string {
  const isSuggested = tone === "suggested";
  const border = isSuggested ? "#bbf7d0" : "#e4e4e7";
  const bg = isSuggested ? "#f0fdf4" : "#f4f4f5";
  const labelColor = isSuggested ? "#047857" : "#52525b";
  const valueColor = isSuggested ? "#064e3b" : "#18181b";
  const content = `<div style="padding:14px 16px;border-radius:10px;border:1px solid ${border};background:${bg};">
    <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:${labelColor};">${label}</p>
    <p style="margin:0;font-size:16px;font-weight:700;color:${valueColor};">${value}</p>
  </div>`;
  if (!href) return content;
  return `<a href="${href}" style="display:block;margin:0 0 10px;text-decoration:none;">${content}</a>`;
}

function rescheduleProposalHtml(p: RescheduleProposalPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const current = p.current_when_label
    ? escapeHtml(p.current_when_label)
    : "Your current viewing time";
  const proposalUrl = escapeHtml(p.proposal_url);
  const renterUrl = escapeHtml(p.renter_url);
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const proposed = p.proposed_when_labels
    .map((label) => timeChangeBlock("Suggested time", escapeHtml(label), "suggested", proposalUrl))
    .join("");

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 8px;">Would it be possible to adjust your viewing on this property to the following?</p>
      <p style="margin:0 0 18px;color:#52525b;"><strong>${addr}</strong></p>
      <div style="margin:0 0 12px;">${timeChangeBlock("Original Showing", current, "original")}</div>
      <div style="margin:0 0 18px;">${proposed}</div>
      <p style="margin:0 0 12px;color:#52525b;font-size:13px;">Tap a green suggested time to review and accept it. Your original viewing stays booked unless you accept a new time or rebook.</p>
      <p style="margin:0 0 16px;"><a href="${renterUrl}" style="color:${escapeHtml(brand)};font-weight:600;text-decoration:none;">None of these work - see all available times</a></p>
      <p style="margin:0 0 8px;color:#52525b;font-size:13px;">Or paste this link into your browser:</p>
      <p style="margin:0 0 16px;word-break:break-all;font-size:13px;"><a href="${proposalUrl}" style="color:${escapeHtml(brand)};">${proposalUrl}</a></p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you booked a viewing on our listing page.
    </div>
  </div>
</body></html>`;
}

export async function sendRescheduleProposal(
  p: RescheduleProposalPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Time change suggestion - ${p.property_address}`
    : "Time change suggestion";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: rescheduleProposalHtml(p),
    tags: ["kind:reschedule_proposal"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

export type RescheduleAcceptedConfirmationPayload = BookingPayload & {
  old_when_label?: string | null;
};

function rescheduleAcceptedConfirmationHtml(
  p: RescheduleAcceptedConfirmationPayload,
): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const address = p.property_address ? escapeHtml(p.property_address) : "the property";
  const oldTime = p.old_when_label ? escapeHtml(p.old_when_label) : null;
  const newTime = escapeHtml(p.when_label || "the selected time");
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const logistics = viewingLogisticsHtml({
    property_address: p.property_address,
    leasing_phone: p.leasing_phone,
    arrival_note: p.arrival_note,
    brand,
  });
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 18px;">The following viewing has been successfully modified and is now confirmed.</p>
      <p style="margin:0 0 18px;color:#52525b;"><strong>${address}</strong></p>
      ${oldTime ? `<div style="margin:0 0 12px;">${timeChangeBlock("Original Showing", oldTime, "original")}</div>` : ""}
      <div style="margin:0 0 18px;">${timeChangeBlock("Your new viewing time", newTime, "suggested")}</div>
      ${logistics}
      ${calendarLineHtml(p.calendar_url, brand, true)}
      ${p.cancel_url ? `<p style="margin:18px 0 0;font-size:13px;color:#52525b;">Need to cancel instead? <a href="${escapeHtml(p.cancel_url)}" style="color:${escapeHtml(brand)};">Use your cancellation link</a>.</p>` : ""}
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
  </div>
</body></html>`;
}

export async function sendRescheduleAcceptedConfirmation(
  p: RescheduleAcceptedConfirmationPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Showing confirmed - ${p.property_address}`
    : "Showing confirmed";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: rescheduleAcceptedConfirmationHtml(p),
    tags: ["kind:reschedule_accepted_confirmation"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Showing RESCHEDULED (S442, operator reschedule). Renter-facing: when the
// operator moves a booked viewing, the renter gets a branded "your time has
// changed" notice with the NEW time and the same one-tap cancel link (the
// cancel_token survives a reschedule). Mirrors sendBookingConfirmation exactly —
// direct transactional email, best-effort, never throws.
// ---------------------------------------------------------------------------

export type ReschedulePayload = BookingPayload & {
  old_when_label: string | null; // previous time, formatted in the org timezone
};

function rescheduleHtml(p: ReschedulePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const when = escapeHtml(p.when_label);
  const old = p.old_when_label ? escapeHtml(p.old_when_label) : "";

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Your viewing time has changed. Here are the updated details:</p>
      <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        <p style="margin:0 0 6px;color:#3f3f46;"><strong>New time:</strong> ${when}</p>
        ${old ? `<p style="margin:0 0 6px;color:#a1a1aa;text-decoration:line-through;">Previous time: ${old}</p>` : ""}
        <p style="margin:0;color:#3f3f46;">This is an in-person walk-through at the property, not a phone or video call. Please arrive at the address above at your scheduled time.</p>
      </div>
      ${viewingLogisticsHtml({ property_address: p.property_address, leasing_phone: p.leasing_phone, arrival_note: p.arrival_note, brand })}
      ${calendarLineHtml(p.calendar_url, brand, true)}
      ${
        p.cancel_url
          ? `<p style="margin:0 0 16px;">Can't make the new time? <a href="${escapeHtml(
              p.cancel_url
            )}" style="color:${escapeHtml(
              brand
            )};font-weight:600;">Cancel this viewing</a>, or just reply to this email.</p>`
          : `<p style="margin:0 0 16px;">If the new time doesn't work, just reply to this email and we'll sort it out.</p>`
      }
      <p style="margin:24px 0 0;color:#52525b;">See you then,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you booked a viewing on our listing page.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded "viewing rescheduled" notice to the renter. Never throws;
 * returns { sent:false } if BREVO_API_KEY is unset or the renter left no email.
 */
export async function sendShowingRescheduled(
  p: ReschedulePayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Your viewing at ${p.property_address} has a new time`
    : "Your viewing has a new time";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: rescheduleHtml(p),
    tags: ["kind:showing_rescheduled"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Showing reminder (M3 follow-on). Sent ~24h and ~2h before a booked showing.
// ---------------------------------------------------------------------------

export type ReminderPayload = {
  lead_id: string;
  showing_id?: string | null;
  kind: "24h" | "sameday" | "2h";
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  // S471: arrival logistics threaded into the reminder (previously confirmation-
  // only). leasing_phone = resolved arrival phone (property override -> org
  // default -> public contact). (showing_instructions dropped S473/S474 = agent-only.)
  leasing_phone?: string | null;
  // S824f: the rental's renter arrival note ("Buzz 20..."); renders only when set.
  arrival_note?: string | null;
  // Public per-showing token. When present, reminder email renders scanner-safe
  // action links: GET opens the confirm/reschedule pages; only POST confirms.
  cancel_token?: string | null;
  when_label: string; // already formatted in the org timezone
  /** S728: false when the renter has not confirmed yet. */
  confirmed?: boolean | null;
};

function reminderHtml(p: ReminderPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const when = escapeHtml(p.when_label);
  const cancelToken = p.cancel_token?.trim();
  const confirmUrl = cancelToken
    ? `${APP_BASE_URL}/showing/confirm/${encodeURIComponent(cancelToken)}`
    : null;
  const rescheduleUrl = cancelToken
    ? `${APP_BASE_URL}/showing/reschedule/${encodeURIComponent(cancelToken)}`
    : null;
  const cancelUrl = cancelToken
    ? `${APP_BASE_URL}/showing/cancel/${encodeURIComponent(cancelToken)}`
    : null;

  const unconfirmed = p.confirmed === false;
  const lead =
    p.kind === "2h"
      ? "Just a quick reminder - your viewing is coming up soon:"
      : p.kind === "sameday"
        ? unconfirmed
          ? "Your viewing is today and you have not confirmed yet, so the time may go to someone else. Tap below to keep it:"
          : "Your viewing is today. Tap below to confirm you'll be there:"
        : unconfirmed
          ? "Your viewing is tomorrow. Please confirm below; an unconfirmed time may be offered to someone else:"
          : "This is a friendly reminder of your upcoming viewing:";

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">${lead}</p>
      <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        <p style="margin:0 0 6px;color:#3f3f46;">${when}</p>
        <p style="margin:0;color:#3f3f46;">This is an in-person walk-through at the property, not a phone or video call. Please arrive at the address above at your scheduled time.</p>
      </div>
      ${viewingLogisticsHtml({ property_address: p.property_address, leasing_phone: p.leasing_phone, arrival_note: p.arrival_note, brand })}
      ${
        confirmUrl && rescheduleUrl && cancelUrl
          ? `<p style="margin:0 0 14px;text-align:center;">
        <a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:${escapeHtml(brand)};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:9px;font-weight:700;">✓ Confirm you're coming</a>
      </p>
      <p style="margin:0 0 16px;text-align:center;font-size:13px;">
        <a href="${escapeHtml(rescheduleUrl)}" style="color:${escapeHtml(brand)};font-weight:600;text-decoration:none;">Can't make it? Reschedule</a>
        <span style="color:#d4d4d8;padding:0 8px;">|</span>
        <a href="${escapeHtml(cancelUrl)}" style="color:${escapeHtml(brand)};font-weight:600;text-decoration:none;">Cancel this viewing</a>
      </p>`
          : ""
      }
      <p style="margin:0 0 16px;">If anything has changed, use the links above or reply to this email and we'll sort it out.</p>
      <p style="margin:24px 0 0;color:#52525b;">See you then,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this reminder because you booked a viewing on our listing page.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded showing reminder. Never throws; returns { sent:false }
 * if BREVO_API_KEY is unset or the renter left no email.
 */
export async function sendShowingReminder(p: ReminderPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Reminder: your viewing at ${p.property_address}`
    : "Reminder: your upcoming viewing";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: reminderHtml(p),
    tags: [
      `kind:reminder_${p.kind}`,
      `lead:${p.lead_id}`,
      ...(p.showing_id ? [`showing:${p.showing_id}`] : []),
    ],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

export type ShowingAutoReleasedPayload = {
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  when_label: string;
  renter_url?: string | null;
};

function autoReleasedHtml(p: ShowingAutoReleasedPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const when = escapeHtml(p.when_label);
  const renterUrl = p.renter_url?.trim() || null;
  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">We released your viewing time because it had not been confirmed.</p>
      <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        <p style="margin:0;color:#3f3f46;">${when}</p>
      </div>
      <p style="margin:0 0 16px;">If you still want to see the home, reply to this email or book another available time.</p>
      ${
        renterUrl
          ? `<p style="margin:0 0 16px;text-align:center;">
        <a href="${escapeHtml(renterUrl)}" style="display:inline-block;background:${escapeHtml(brand)};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:9px;font-weight:700;">Book another time</a>
      </p>`
          : ""
      }
      <p style="margin:24px 0 0;color:#52525b;">Thanks,<br/><strong>${org}</strong></p>
    </div>
  </div>
</body></html>`;
}

export async function sendShowingAutoReleased(
  p: ShowingAutoReleasedPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Viewing time released at ${p.property_address}`
    : "Viewing time released";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: autoReleasedHtml(p),
    tags: ["kind:showing_auto_released"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// S846 (KI1823): the team cancelled a booked viewing, confirmed or not. Its
// own wording, so a renter who confirmed is never told it was "unconfirmed".
export type ShowingCancelledByTeamPayload = ShowingAutoReleasedPayload & {
  reason: "unit_rented" | "other";
  /** S846b: open units to offer when the unit rented (empty or absent: none listed). */
  others?: { address: string; rentDollars: number | null; url: string }[];
};

export function cancelledByTeamSubject(p: Pick<ShowingCancelledByTeamPayload, "property_address">): string {
  return p.property_address ? `Your viewing at ${p.property_address} is cancelled` : "Your viewing is cancelled";
}

export function cancelledByTeamHtml(p: ShowingCancelledByTeamPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const when = escapeHtml(p.when_label);
  const rented = p.reason === "unit_rented";
  const renterUrl = !rented ? p.renter_url?.trim() || null : null;
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const lead = rented
    ? `This home has been rented, so your viewing is cancelled. We are sorry for the change.`
    : `We had to cancel your viewing. We are sorry for the change.`;
  const others = rented ? (p.others ?? []).slice(0, 3) : [];
  const next = rented
    ? others.length > 0
      ? `If you are still looking, ${others.length === 1 ? "this one is" : "these are"} open now. Or reply to this email.`
      : `If you are still looking, reply to this email and we will tell you what else is available.`
    : `If you still want to see the home, reply to this email or book another available time.`;
  const othersHtml = others.length
    ? `<ul style="margin:0 0 16px;padding:0;list-style:none;">${others
        .map(
          (o) =>
            `<li style="margin:0 0 8px;padding:12px 14px;border-radius:10px;border:1px solid #e4e4e7;"><a href="${escapeHtml(o.url)}" style="color:${escapeHtml(brand)};font-weight:700;text-decoration:none;">${escapeHtml(o.address)}</a>${
              o.rentDollars ? `<br/><span style="color:#3f3f46;">$${escapeHtml(o.rentDollars.toLocaleString("en-CA"))} a month</span>` : ""
            }</li>`,
        )
        .join("")}</ul>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">${lead}</p>
      <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        <p style="margin:0;color:#3f3f46;">${when}</p>
      </div>
      <p style="margin:0 0 16px;">${next}</p>
      ${othersHtml}
      ${
        renterUrl
          ? `<p style="margin:0 0 16px;text-align:center;">
        <a href="${escapeHtml(renterUrl)}" style="display:inline-block;background:${escapeHtml(brand)};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:9px;font-weight:700;">Book another time</a>
      </p>`
          : ""
      }
      <p style="margin:24px 0 0;color:#52525b;">Thanks,<br/><strong>${org}</strong></p>
    </div>
  </div>
</body></html>`;
}

export async function sendShowingCancelledByTeam(p: ShowingCancelledByTeamPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };
  const subject = cancelledByTeamSubject(p);
  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [{ email: p.renter_email, ...(p.renter_name ? { name: p.renter_name } : {}) }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: cancelledByTeamHtml(p),
    tags: ["kind:showing_cancelled_by_team"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Post-showing feedback request (M5). Sent a few hours after an attended
// showing, inviting the renter to rate the visit on the public /f page.
// ---------------------------------------------------------------------------

export type FeedbackPayload = {
  lead_id: string;
  showing_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
};

function feedbackUrl(showingId: string): string {
  return `${APP_BASE_URL}/f/${encodeURIComponent(showingId)}`;
}

function feedbackHtml(p: FeedbackPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const url = escapeHtml(feedbackUrl(p.showing_id));

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Thanks for visiting <strong>${addr}</strong>. How was your viewing? It only takes a few seconds and helps us serve you better.</p>
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">Leave quick feedback</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or paste this link into your browser:<br/><span style="color:#52525b;">${url}</span></p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you attended a viewing with us.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded post-showing feedback request. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the renter left no email.
 */
export async function sendFeedbackRequest(p: FeedbackPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `How was your viewing at ${p.property_address}?`
    : "How was your viewing?";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: feedbackHtml(p),
    tags: ["kind:feedback_request"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Price-drop blast (M5). Sent to still-open leads on a property after the
// operator lowers its rent: "the price just dropped — still interested?".
// ---------------------------------------------------------------------------

export type PriceDropPayload = {
  lead_id: string;
  property_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  new_rent_cents: number | null;
  old_rent_cents: number | null;
};

export function listingUrl(propertyId: string): string {
  return `${APP_BASE_URL}/r/${encodeURIComponent(propertyId)}`;
}

function priceDropHtml(p: PriceDropPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the property";
  const url = escapeHtml(listingUrl(p.property_id));
  const newRent = formatRent(p.new_rent_cents);
  const oldRent = formatRent(p.old_rent_cents);

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  // Show "was → now" when we have a credible prior price above the new one.
  const showWas =
    p.old_rent_cents != null &&
    p.new_rent_cents != null &&
    p.old_rent_cents > p.new_rent_cents;

  const priceBlock = newRent
    ? `<div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;text-align:center;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        ${
          showWas && oldRent
            ? `<p style="margin:0;font-size:18px;"><span style="color:#a1a1aa;text-decoration:line-through;">${escapeHtml(
                oldRent,
              )}</span> &nbsp;<strong style="color:${escapeHtml(
                brand,
              )};">${escapeHtml(newRent)}</strong></p>`
            : `<p style="margin:0;font-size:18px;"><strong style="color:${escapeHtml(
                brand,
              )};">${escapeHtml(newRent)}</strong></p>`
        }
      </div>`
    : `<div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;text-align:center;">
        <p style="margin:0;"><strong>${addr}</strong></p>
      </div>`;

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Good news - the price just dropped on a home you were interested in. It may still be available:</p>
      ${priceBlock}
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">See it & book a viewing</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or paste this link into your browser:<br/><span style="color:#52525b;">${url}</span></p>
      <p style="margin:24px 0 0;color:#52525b;">Talk soon,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you inquired about this listing with us.${unsubscribeFooterHtml(renterUnsubscribeUrl(p.lead_id), brand)}
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded price-drop alert. Never throws; returns { sent:false }
 * if BREVO_API_KEY is unset or the lead left no email.
 */
export async function sendPriceDropAlert(p: PriceDropPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const newRent = formatRent(p.new_rent_cents);
  const subject = p.property_address
    ? `Price drop at ${p.property_address}${newRent ? ` - now ${newRent}` : ""}`
    : "A home you were interested in just dropped in price";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: priceDropHtml(p),
    tags: ["kind:price_drop_alert"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Waiting-list vacancy alert (S457). Sent to a renter on the waiting list when
// the unit they were waiting for becomes available again. Branded card + a CTA
// back to the /r listing to book a viewing. Best-effort, like every sender here.
// ---------------------------------------------------------------------------

export type WaitlistAlertPayload = {
  entry_id: string;
  property_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  rent_cents: number | null;
};

function waitlistAlertHtml(p: WaitlistAlertPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const rent = formatRent(p.rent_cents);

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  const propBlock = addr
    ? `<div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;text-align:center;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        ${
          rent
            ? `<p style="margin:0;font-size:16px;color:${escapeHtml(
                brand,
              )};"><strong>${escapeHtml(rent)}</strong></p>`
            : ""
        }
      </div>`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Good news &mdash; a rental you asked us to keep you posted about is available again.</p>
      ${propBlock}
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${escapeHtml(listingUrl(p.property_id))}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">See it &amp; book a viewing</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or paste this link into your browser:<br/><span style="color:#52525b;">${escapeHtml(
        listingUrl(p.property_id),
      )}</span></p>
      <p style="margin:24px 0 0;color:#52525b;">Talk soon,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you joined the waiting list for this rental.${unsubscribeFooterHtml(renterUnsubscribeUrl(p.entry_id, "waitlist"), brand)}
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded waiting-list vacancy alert. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the entry left no email.
 */
export async function sendWaitlistVacancyAlert(
  p: WaitlistAlertPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Now available: ${p.property_address}`
    : "A rental you were waiting for is now available";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: waitlistAlertHtml(p),
    tags: ["kind:waitlist_vacancy_alert"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Viewing-times reopened email (S513c). Sent to renters who already told us
// they wanted to book but could not find a workable viewing time.
// ---------------------------------------------------------------------------

export type ViewingTimesOpenedPayload = {
  lead_id: string;
  property_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  rent_cents: number | null;
};

function viewingTimesOpenedHtml(p: ViewingTimesOpenedPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const rent = formatRent(p.rent_cents);
  const url = escapeHtml(listingUrl(p.property_id));

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  const propBlock = addr
    ? `<div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;text-align:center;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        ${
          rent
            ? `<p style="margin:0;font-size:16px;color:${escapeHtml(
                brand,
              )};"><strong>${escapeHtml(rent)}</strong></p>`
            : ""
        }
      </div>`
    : "";

  const addressLine = addr
    ? ` for <strong>${addr}</strong>`
    : " for the rental you asked about";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Good news: new viewing times just opened${addressLine}. Grab one that works for you:</p>
      ${propBlock}
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">Book a viewing</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or paste this link into your browser:<br/><span style="color:#52525b;">${url}</span></p>
      <p style="margin:24px 0 0;color:#52525b;">Talk soon,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you asked us to keep you posted when new viewing times opened.${unsubscribeFooterHtml(renterUnsubscribeUrl(p.lead_id), brand)}
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded viewing-times-opened email. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the lead left no email.
 */
export async function sendViewingTimesOpenedEmail(
  p: ViewingTimesOpenedPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `New viewing times just opened: ${p.property_address}`
    : "New viewing times just opened";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: viewingTimesOpenedHtml(p),
    tags: ["kind:viewing_times_opened"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Nurture drip (M5). A short, paced sequence of branded follow-ups to a renter
// who inquired but hasn't booked a showing yet. The per-step copy lives in
// lib/nurture (pure + tested); this composer wraps it in the branded card and
// links back to the listing to book.
// ---------------------------------------------------------------------------

export type NurturePayload = {
  lead_id: string;
  property_id: string | null;
  step: number;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  rent_cents: number | null;
  no_suitable_time?: boolean | null;
};

function nurtureHtml(p: NurturePayload, copy: NurtureCopy): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : null;
  const rent = formatRent(p.rent_cents);
  const lead = escapeHtml(copy.lead);
  const ctaLabel = escapeHtml(copy.cta);

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  // Property card (address + rent) when we know which listing.
  const propBlock = addr
    ? `<div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;text-align:center;">
        <p style="margin:0 0 6px;"><strong>${addr}</strong></p>
        ${
          rent
            ? `<p style="margin:0;font-size:16px;color:${escapeHtml(
                brand,
              )};"><strong>${escapeHtml(rent)}</strong></p>`
            : ""
        }
      </div>`
    : "";

  // CTA only when we have a listing to point at; otherwise invite a reply.
  const cta = p.property_id
    ? `<p style="margin:0 0 24px;text-align:center;">
        <a href="${escapeHtml(listingUrl(p.property_id))}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">${ctaLabel}</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or paste this link into your browser:<br/><span style="color:#52525b;">${escapeHtml(
        listingUrl(p.property_id),
      )}</span></p>`
    : `<p style="margin:0 0 16px;">Just reply to this email and we'll help you set up a time.</p>`;

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">${lead}</p>
      ${propBlock}
      ${cta}
      <p style="margin:24px 0 0;color:#52525b;">Talk soon,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you inquired about a listing with us.${unsubscribeFooterHtml(renterUnsubscribeUrl(p.lead_id), brand)}
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded nurture email. Never throws; returns { sent:false } if
 * BREVO_API_KEY is unset or the lead left no email.
 */
export async function sendNurtureEmail(p: NurturePayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const copy = nurtureCopy(p.step, p.no_suitable_time === true);
  const subject = p.property_address
    ? `${copy.subject} - ${p.property_address}`
    : copy.subject;

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: nurtureHtml(p, copy),
    tags: ["kind:nurture_email"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S742e: "this one rented, here are the others". When a rental is marked
// leased, every renter still waiting on it (New, Replied, Contacted) is told,
// and shown the landlord's other open homes with a link to book. Marketing
// kind: a renter who unsubscribed is skipped (lib/renter-email-block).
// ---------------------------------------------------------------------------

export type RentedNoticeOtherUnit = {
  property_id: string;
  address: string | null;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
};

export type RentedNoticePayload = {
  lead_id: string;
  /** The rented one; its page lists the org's open units when nothing else is passed. */
  property_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  others: RentedNoticeOtherUnit[];
};

/** Subject line. Pure. */
export function rentedNoticeSubject(address: string | null): string {
  return address ? `${address} has been rented` : "That rental has been rented";
}

function bedsBaths(beds: number | null, baths: number | null): string {
  const parts: string[] = [];
  if (beds != null) parts.push(`${beds} bed`);
  if (baths != null) parts.push(`${baths} bath`);
  return parts.join(" / ");
}

export function rentedNoticeHtml(p: RentedNoticePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the rental you asked about";
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const others = p.others.slice(0, 3);
  const cards = others
    .map((u) => {
      const rent = formatRent(u.rent_cents);
      const facts = [bedsBaths(u.beds, u.baths), rent ? `${rent}/month` : null].filter(Boolean).join(" · ");
      return `<div style="margin:0 0 12px;padding:14px 16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 4px;"><strong>${escapeHtml(u.address || "Another home")}</strong></p>
        ${facts ? `<p style="margin:0 0 10px;color:#52525b;font-size:14px;">${escapeHtml(facts)}</p>` : ""}
        <a href="${escapeHtml(listingUrl(u.property_id))}" style="display:inline-block;background:${escapeHtml(brand)};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px;">See it and book a viewing</a>
      </div>`;
    })
    .join("");
  const othersBlock = others.length > 0
    ? `<p style="margin:0 0 12px;">We have ${others.length === 1 ? "another home" : "other homes"} open right now:</p>${cards}`
    : `<p style="margin:0 0 16px;">Nothing else is open with us today. Reply to this email if you would like us to keep you in mind, and we will write when something opens.</p>`;
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Thank you for your interest in ${addr}. It has been rented, so we are closing your request for it.</p>
      ${othersBlock}
      <p style="margin:24px 0 0;color:#52525b;">All the best,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you inquired about this listing with us.${unsubscribeFooterHtml(renterUnsubscribeUrl(p.lead_id), brand)}
    </div>
  </div>
</body></html>`;
}

/** Best-effort. Never throws. */
export async function sendRentedNoticeEmail(p: RentedNoticePayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };
  const subject = rentedNoticeSubject(p.property_address);
  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [{ email: p.renter_email, ...(p.renter_name ? { name: p.renter_name } : {}) }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: rentedNoticeHtml(p),
    tags: ["kind:rented_notice"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S868c: "Past renters who may fit". Sent only when the landlord taps Send on
// the rental page, to a renter who asked about another of their rentals in the
// last six months. Plain and short, from the landlord's name, with the
// unsubscribe link. Marketing kind: an unsubscribed renter never gets it.
// ---------------------------------------------------------------------------

export type PastRenterInvitePayload = {
  lead_id: string;
  property_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  /** The rental they asked about before. */
  asked_address: string | null;
  asked_at: string;
  /** The rental that is available now. */
  property_address: string | null;
  beds: number | null;
  rent_cents: number | null;
  time_zone?: string | null;
  /** CASL sender identification (S868g). The send is refused without an address. */
  mailing_address: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
};

export function pastRenterInviteContent(p: PastRenterInvitePayload): { subject: string; html: string } {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const url = listingUrl(p.property_id);
  const { subject, lines } = pastRenterInviteLines({
    askedAddress: p.asked_address,
    askedAt: p.asked_at,
    address: p.property_address,
    beds: p.beds,
    rentCents: p.rent_cents,
    bookingUrl: url,
    timeZone: p.time_zone ?? undefined,
  });
  const [askedLine, availLine] = lines;
  const closingLine = lines[3] ?? "";
  const sender =
    senderFooterLine({
      orgName: p.org_name,
      mailingAddress: p.mailing_address,
      phone: p.contact_phone,
      email: p.contact_email || p.reply_to_email,
    }) ?? "";
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">${escapeHtml(askedLine)}</p>
      <p style="margin:0 0 16px;">${escapeHtml(availLine)}</p>
      <p style="margin:0 0 16px;">Book a viewing: <a href="${escapeHtml(url)}" style="color:${escapeHtml(brand)};font-weight:600;">${escapeHtml(url)}</a></p>
      <p style="margin:0 0 16px;">${escapeHtml(closingLine)}</p>
      <p style="margin:24px 0 0;color:#52525b;">${org}</p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:13px;line-height:1.5;color:#52525b;">
      <p style="margin:0 0 8px;">${escapeHtml(sender)}</p>
      You are receiving this because you asked about one of our rentals in the last six months.${unsubscribeFooterHtml(renterUnsubscribeUrl(p.lead_id), brand)}
    </div>
  </div>
</body></html>`;
  return { subject, html };
}

/** Best-effort. Never throws. */
export async function sendPastRenterInvite(p: PastRenterInvitePayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };
  // CASL: no mailing address, no send.
  if (!(p.mailing_address ?? "").trim()) return { sent: false, reason: "no_mailing_address" };
  const { subject, html } = pastRenterInviteContent(p);
  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [{ email: p.renter_email, ...(p.renter_name ? { name: p.renter_name } : {}) }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: html,
    tags: ["kind:past_renter_invite"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Settings "Send a test email". Emails the operator a copy of the branded
// renter auto-reply (using their own saved branding + realistic sample data) so
// they can confirm deliverability and how their brand looks before sharing the
// intake link. Reuses the same Brevo plumbing — no new credentials.
// ---------------------------------------------------------------------------

export type TestEmailPayload = {
  to_email: string;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
};

/**
 * Best-effort branded test email. Never throws; returns { sent:false } with a
 * reason ("no_api_key" / "no_recipient" / "brevo_*" / "fetch_error") so the
 * caller can show the operator an accurate message.
 */
export async function sendTestEmail(p: TestEmailPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };

  // Build the exact default auto-reply a real renter would get, with sample
  // renter/listing data, so the operator sees a faithful preview.
  const sample: AutoReplyPayload = {
    lead_id: "test",
    org_id: "test",
    renter_name: TEST_SAMPLE.renter_name,
    renter_email: p.to_email,
    org_name: p.org_name,
    brand_color: p.brand_color,
    logo_url: p.logo_url,
    reply_to_email: p.reply_to_email,
    property_address: TEST_SAMPLE.property_address,
    rent_cents: TEST_SAMPLE.rent_cents,
    template_subject: null,
    template_body: null,
  };

  const subject = `${TEST_SUBJECT_PREFIX}${defaultSubject(sample)}`;

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [{ email: p.to_email }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: defaultHtml(sample),
    tags: ["kind:test_email"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Tenant message (platform pivot step 3). A landlord-authored one-off / template
// message to a tenant on a tenancy (rent reminder, maintenance notice, general
// update). The token substitution + validation live in lib/tenant-comms (pure +
// tested); this composer wraps the already-rendered plain-text body in the same
// branded card as the renter mail and sends it under the org's identity (display
// name + reply-to over the one domain-authed sender — the DMARC-safe pattern).
// ---------------------------------------------------------------------------

export type TenantMessagePayload = {
  tenant_email: string; // already validated non-empty by the caller
  tenant_name: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
  subject: string; // already token-rendered
  body: string; // already token-rendered PLAIN TEXT (we escape + <br> it)
  /** S759: optional button under the body (e.g. the tenant's pick-your-times link). */
  cta_url?: string | null;
  cta_label?: string | null;
};

// Render the operator's plain-text body safely into the branded card: escape
// HTML, then turn newlines into paragraph breaks so their formatting survives.
function tenantMessageBodyHtml(body: string): string {
  const paragraphs = body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) =>
      escapeHtml(block.trim()).replace(/\n/g, "<br/>"),
    )
    .filter((b) => b.length > 0);
  return paragraphs
    .map((p) => `<p style="margin:0 0 16px;">${p}</p>`)
    .join("");
}

function tenantMessageHtml(p: TenantMessagePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Your property manager");
  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      ${tenantMessageBodyHtml(p.body)}
      ${p.cta_url && p.cta_label
        ? `<p style="margin:8px 0 16px;"><a href="${escapeHtml(p.cta_url)}" style="display:inline-block;background:${escapeHtml(brand)};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px;">${escapeHtml(p.cta_label)}</a></p>`
        : ""}
      <p style="margin:24px 0 0;color:#52525b;">- <strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you are a tenant of ${org}. Reply to this
      email to reach us.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded tenant message. Never throws; returns { sent:false } if
 * BREVO_API_KEY is unset or the tenant has no email.
 */
export async function sendTenantMessageEmail(
  p: TenantMessagePayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.tenant_email) return { sent: false, reason: "no_tenant_email" };

  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [
      {
        email: p.tenant_email,
        ...(p.tenant_name ? { name: p.tenant_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject: p.subject,
    htmlContent: tenantMessageHtml(p),
    tags: ["kind:tenant_message"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject: p.subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Lease signature request (lease vault #11, slice 4). Sent to a signer (tenant
// or landlord) when the operator sends a generated lease out for signature.
// Links to the public /sign/{token} magic-link page (no account needed — the
// Tenon10/SkySlope pattern). Best-effort + degrades gracefully like the rest.
// ---------------------------------------------------------------------------

export type LeaseSignaturePayload = {
  signer_email: string; // already validated non-empty by the caller
  signer_name: string | null;
  token: string;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
};

function signUrl(token: string): string {
  return `${APP_BASE_URL}/sign/${encodeURIComponent(token)}`;
}

function leaseSignatureHtml(p: LeaseSignaturePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Your property manager");
  const hi = escapeHtml(firstName(p.signer_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "your new home";
  const url = escapeHtml(signUrl(p.token));

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">Your lease for <strong>${addr}</strong> is ready for your signature. Please review the full document and sign electronically - it only takes a minute, and no account is needed.</p>
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">Review &amp; sign your lease</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or paste this link into your browser:<br/><span style="color:#52525b;">${url}</span></p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because ${org} prepared a lease for you to sign. This link is unique to you - please don't forward it.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded lease-signature request. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the signer has no email.
 */
export async function sendLeaseSignatureRequest(
  p: LeaseSignaturePayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.signer_email) return { sent: false, reason: "no_signer_email" };

  const subject = p.property_address
    ? `Please sign your lease for ${p.property_address}`
    : "Please sign your lease";

  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [
      {
        email: p.signer_email,
        ...(p.signer_name ? { name: p.signer_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: leaseSignatureHtml(p),
    tags: ["kind:lease_signature_request"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Operator notification — a new tenant incident report landed (Option B Slice 4).
// Unlike every other sender here (renter / tenant facing), this goes to the
// OPERATOR TEAM: a report otherwise only surfaces when someone opens the
// dashboard, so we proactively tell whoever can triage it. Recipients are
// resolved upstream from org membership + manage_work_orders
// (resolveIncidentNotifyEmails). Best-effort + degrades like the rest. We never
// auto-send anything tenant-facing from here — this is an internal heads-up only.
// ---------------------------------------------------------------------------

export type IncidentReportNotificationPayload = {
  to_email: string; // a single operator recipient (caller fans out)
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  property_address: string | null;
  category_label: string; // already humanized (incidentCategoryLabel)
  description: string;
  reporter_name: string | null;
  /** S776: set when the tenant marked it an emergency (lib/tenant-emergency.ts). */
  emergency_kind?: string | null;
  /** S776c: noise or "not a repair": a message, never a work order. */
  is_message?: boolean;
};

function maintenanceInboxUrl(): string {
  return `${APP_BASE_URL}/dashboard/maintenance#reports`;
}

function incidentNotificationHtml(p: IncidentReportNotificationPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Vacantless");
  const addr = p.property_address ? escapeHtml(p.property_address) : "a unit";
  const who = escapeHtml((p.reporter_name ?? "").trim() || "A tenant");
  const cat = escapeHtml(p.category_label);
  const url = escapeHtml(maintenanceInboxUrl());
  // Trim the description to a readable preview; the full text is in the inbox.
  const descRaw = (p.description ?? "").trim();
  const desc = escapeHtml(descRaw.length > 600 ? descRaw.slice(0, 600) + "…" : descRaw);
  const emergency = emergencyLabel(p.emergency_kind);

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      ${
        emergency
          ? `<p style="margin:0 0 16px;padding:12px 16px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:16px;font-weight:700;">Emergency: ${escapeHtml(emergency)}</p>
      <p style="margin:0 0 16px;">${who} marked this an emergency at <strong>${addr}</strong>. Please contact them as soon as you can.</p>`
          : p.is_message
            ? `<p style="margin:0 0 16px;font-size:16px;">New message from a tenant</p>
      <p style="margin:0 0 16px;">${who} sent a message about <strong>${addr}</strong>. It is not a repair, so it will not become a repair.</p>`
            : `<p style="margin:0 0 16px;font-size:16px;">New maintenance report</p>
      <p style="margin:0 0 16px;">${who} reported an issue at <strong>${addr}</strong>.</p>`
      }
      <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 6px;"><span style="color:#71717a;">Category:</span> <strong>${cat}</strong></p>
        <p style="margin:0;white-space:pre-wrap;color:#3f3f46;">${desc || "(no description)"}</p>
      </div>
      <p style="margin:0 0 24px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">${p.is_message ? "Open it" : "Review &amp; approve"}</a>
      </p>
      <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Or open it directly:<br/><span style="color:#52525b;">${url}</span></p>
      <p style="margin:24px 0 0;color:#52525b;">Vacantless</p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you manage maintenance for ${org} in Vacantless.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort operator notification that a tenant filed a report. Never throws;
 * returns { sent:false } if BREVO_API_KEY is unset or there's no recipient. The
 * caller (the public report action) ignores the result — a failed heads-up must
 * never block the tenant's submission.
 */
export async function sendIncidentReportNotification(
  p: IncidentReportNotificationPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };

  const kind = parseEmergencyKind(p.emergency_kind);
  const subject = kind
    ? emergencyEmailSubject(kind, p.property_address)
    : p.is_message
      ? `New message from a tenant${p.property_address ? ` - ${p.property_address}` : ""}`
      : p.property_address
        ? `New maintenance report - ${p.property_address}`
        : "New maintenance report from a tenant";

  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    subject,
    htmlContent: incidentNotificationHtml(p),
    tags: ["kind:incident_report_notification"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Sender confirmation (capture ingress F4, S379). When a landlord adds a
// forwarding address to their capture allow-list, it is created UNVERIFIED and
// this email is sent TO THAT ADDRESS with a one-time link. Clicking it proves
// control of the address and marks it verified, at which point the inbound
// webhook will start accepting captures forwarded from it. Best-effort + degrades
// like the rest (no BREVO_API_KEY => not sent; the row stays pending).
// ---------------------------------------------------------------------------

export type SenderConfirmationPayload = {
  to_email: string; // the sender address being confirmed (validated non-empty by caller)
  token: string; // the raw single-use confirm token
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
};

function senderConfirmUrl(token: string): string {
  return `${APP_BASE_URL}/capture/confirm-sender?token=${encodeURIComponent(token)}`;
}

function senderConfirmationHtml(p: SenderConfirmationPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Your property manager");
  const url = escapeHtml(senderConfirmUrl(p.token));

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Confirm your forwarding address</p>
      <p style="margin:0 0 16px;">This address was added to <strong>${org}</strong> so you can forward photos of appliance plates and receipts straight into your units. Confirm it to turn forwarding on.</p>
      <p style="margin:0 0 16px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">Confirm this address</a>
      </p>
      <p style="margin:0 0 8px;font-size:14px;color:#3f3f46;">If the button does not open, copy and paste this link into your browser:</p>
      <p style="margin:0 0 16px;padding:12px;background:#f4f4f5;border-radius:8px;font-size:14px;color:#3f3f46;word-break:break-all;">${url}</p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      If you weren't expecting this, you can ignore this email - nothing will be forwarded until the address is confirmed. This link expires in 72 hours.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded sender-confirmation email. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or there's no recipient.
 */
export async function sendSenderConfirmation(
  p: SenderConfirmationPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };

  const subject = `Confirm your forwarding address for ${p.org_name || "your account"}`;

  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: senderConfirmationHtml(p),
    tags: ["kind:sender_confirmation"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// S744 (roadmap item 14): an owner invited someone to their team.
export type TeamInvitePayload = {
  to_email: string;
  org_name: string | null;
  inviter_email: string | null;
  role_label: string;
  token: string;
  brand_color?: string | null;
  reply_to_email?: string | null;
  /** S830d: the owner asked them to set up the phone and computer tools. */
  setup?: boolean;
};

/** S830d: the two tools a helper sets up, in plain steps. */
export function teamInviteSetupHtml(): string {
  const store = escapeHtml(MARKETPLACE_HELPER_INSTALL_URL);
  return `<div style="margin:0 0 16px;padding:14px 16px;background:#eff6ff;border-radius:8px;font-size:14px;color:#1e3a8a;">
        <p style="margin:0 0 8px;font-weight:600;">They asked you to set up two tools with them</p>
        <p style="margin:0 0 8px;"><strong>1. Their phone.</strong> Join first. On a computer, open Quick replies in Vacantless and tap Show a code for my phone. Scan the code with their phone and follow the steps. It works on iPhone and Android.</p>
        <p style="margin:0;"><strong>2. Their computer.</strong> In Chrome, add the Vacantless helper: <a href="${store}" style="color:#1d4ed8;">Chrome Web Store</a>. It only works in Chrome on a computer, not on a phone.</p>
      </div>`;
}

export function teamInviteUrl(token: string): string {
  return `${APP_BASE_URL}/join/${encodeURIComponent(token)}`;
}

export function teamInviteSubject(orgName: string | null): string {
  return `You're invited to join ${orgName || "a team"} on Vacantless`;
}

export function teamInviteHtml(p: TeamInvitePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "a landlord");
  const who = p.inviter_email ? escapeHtml(p.inviter_email) : org;
  const url = escapeHtml(teamInviteUrl(p.token));
  const to = escapeHtml(p.to_email);
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      <p style="margin:0 0 16px;font-size:16px;">You're invited to join <strong>${org}</strong></p>
      <p style="margin:0 0 16px;">${who} added you as a ${escapeHtml(p.role_label.toLowerCase())}. You'll share their rentals, renters and viewings.</p>
      <p style="margin:0 0 16px;">Use <strong>${to}</strong> to log in or create your login.</p>
      ${p.setup ? teamInviteSetupHtml() : ""}
      <p style="margin:0 0 16px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">Join the team</a>
      </p>
      <p style="margin:0 0 8px;font-size:14px;color:#3f3f46;">If the button does not open, copy this link:</p>
      <p style="margin:0 0 16px;padding:12px;background:#f4f4f5;border-radius:8px;font-size:14px;color:#3f3f46;word-break:break-all;">${url}</p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      Not expecting this? You can ignore it. The link expires in 14 days.
    </div>
  </div>
</body></html>`;
}

/** Best-effort team invite email. Never throws. */
export async function sendTeamInvite(p: TeamInvitePayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };
  const subject = teamInviteSubject(p.org_name);
  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    replyTo: replyToOf(p.reply_to_email ?? p.inviter_email, p.org_name),
    subject,
    htmlContent: teamInviteHtml(p),
    tags: ["kind:team_invite"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

/**
 * Best-effort branded auto-reply. Never throws — callers can ignore the result.
 */
export async function sendAutoReply(p: AutoReplyPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const vars: Record<string, string> = {
    renter_name: firstName(p.renter_name),
    org_name: p.org_name || "our team",
    property_address: p.property_address || "the property",
    rent: formatRent(p.rent_cents) || "",
    booking_url: p.booking_url?.trim() || "",
    answer: p.answer_text?.trim() || "",
  };

  const subject = p.template_subject
    ? applyTokens(p.template_subject, vars)
    : defaultSubject(p);

  // Operator template body is treated as HTML (they author it); otherwise the
  // branded default. S742a: the VALUES that fill the tokens come from the
  // renter (name, question) and the ad (address), so they are escaped before
  // they land in the operator's HTML. The template itself stays HTML.
  const htmlVars: Record<string, string> = Object.fromEntries(
    Object.entries(vars).map(([k, v]) => [k, escapeHtml(v)]),
  );
  const htmlContent = p.template_body
    ? applyTokens(p.template_body, htmlVars)
    : defaultHtml(p);

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent,
    tags: ["kind:auto_reply"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      // Don't let a slow provider hang the request indefinitely.
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Trade dispatch invite — a work order was dispatched to a trade (Option B
// Slice 5, the guardrail amendment). Goes to the TRADE (a third actor, no
// account): a branded email with the /job/[token] magic link to accept/decline,
// quote, and propose a date. No money — the quote is a recorded number; the owner
// pays the trade directly. Best-effort + degrades like the rest.
// ---------------------------------------------------------------------------

export type TradeDispatchInvitePayload = {
  trade_email: string; // validated non-empty by the caller
  trade_name: string | null;
  token: string;
  job_title: string;
  property_address: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
};

function jobUrl(token: string): string {
  return `${APP_BASE_URL}/job/${encodeURIComponent(token)}`;
}

function tradeDispatchHtml(p: TradeDispatchInvitePayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "A property owner");
  const hi = escapeHtml(firstName(p.trade_name));
  const job = escapeHtml(p.job_title);
  const where = p.property_address
    ? ` at <strong>${escapeHtml(p.property_address)}</strong>`
    : "";
  const url = escapeHtml(jobUrl(p.token));

  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 16px;">${org} would like to send you a job: <strong>${job}</strong>${where}. You can review the details, accept or decline, and send a quote with your earliest date - no account needed.</p>
      <p style="margin:0 0 16px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">View the job</a>
      </p>
      <p style="margin:0 0 8px;font-size:14px;color:#3f3f46;">If the button does not open, copy and paste this link into your browser:</p>
      <p style="margin:0 0 16px;padding:12px;background:#f4f4f5;border-radius:8px;font-size:14px;color:#3f3f46;word-break:break-all;">${url}</p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You're receiving this because ${org} dispatched a job to you. This link is unique to this job - please don't forward it. Any payment is arranged directly with ${org}.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded trade dispatch invite. Never throws; returns
 * { sent:false } if BREVO_API_KEY is unset or the trade has no email.
 */
export async function sendTradeDispatchInvite(
  p: TradeDispatchInvitePayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.trade_email) return { sent: false, reason: "no_trade_email" };

  const subject = p.property_address
    ? `New job from ${p.org_name || "a property owner"} - ${p.property_address}`
    : `New job from ${p.org_name || "a property owner"}`;

  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [
      {
        email: p.trade_email,
        ...(p.trade_name ? { name: p.trade_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: tradeDispatchHtml(p),
    tags: ["kind:trade_dispatch_invite"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Landlord rent confirmation campaign email. Sent only by the dark
// LANDLORD_CAMPAIGN_ENABLED campaign for the rent_increase_confirm reveal.
// ---------------------------------------------------------------------------

export type LandlordRentConfirmEmailUnit = {
  tenancyId?: string;
  address: string;
  rentCents: number | null;
  confirmUrl: string;
};

export type LandlordRentIncreaseHero = LandlordRentConfirmEmailUnit & {
  rentIncrease: {
    status: string;
    effectiveDate: string;
    serveByDate: string;
    guidelinePercent: number | null;
    currentRentCents: number;
    newRentCents: number | null;
    increaseCents: number | null;
    note: string;
  };
};

export type LandlordRentConfirmEmailPayload = {
  org_name?: string | null;
  brand_color?: string | null;
  logo_url?: string | null;
  units: LandlordRentConfirmEmailUnit[];
};

export function renderLandlordRentConfirmEmail(
  p: LandlordRentConfirmEmailPayload,
): { subject: string; html: string; text: string } {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Vacantless");
  const units = p.units;
  const subject =
    units.length === 1
      ? `Confirm current rent for ${units[0].address}`
      : "Confirm current rent for your units";
  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const cards = units
    .map((unit) => {
      const address = escapeHtml(unit.address);
      const rent = formatRent(unit.rentCents);
      const rentChip = rent ? escapeHtml(rent) : "Rent not set";
      const url = escapeHtml(unit.confirmUrl);
      return `<div style="margin:0 0 14px;padding:16px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 8px;font-size:15px;"><strong>${address}</strong></p>
        <p style="margin:0 0 14px;"><span style="display:inline-block;padding:6px 10px;border-radius:999px;background:#eef8f4;color:#17362f;font-size:13px;font-weight:700;">${rentChip}</span></p>
        <p style="margin:0 0 10px;">
          <a href="${url}" style="display:inline-block;background:${escapeHtml(
            brand,
          )};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:700;">Confirm your rent</a>
        </p>
        <p style="margin:0;font-size:12px;color:#71717a;word-break:break-all;">${url}</p>
      </div>`;
    })
    .join("");

  const text =
    "Is this still the rent? Tap to confirm or fix it.\n\n" +
    units
      .map((unit) => {
        const rent = formatRent(unit.rentCents) ?? "rent not set";
        return `- ${unit.address} (${rent}): ${unit.confirmUrl}`;
      })
      .join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Is this still the rent? Tap to confirm or fix it.</p>
      ${cards}
      <p style="margin:20px 0 0;color:#52525b;font-size:13px;">This keeps your rent increase guideline math and N1 notice draft accurate.</p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      ${sentByLine(org)}
    </div>
  </div>
</body></html>`;

  return { subject, html, text };
}

export function renderLandlordAnniversaryRentConfirmEmail(
  p: LandlordRentConfirmEmailPayload & {
    hero: LandlordRentIncreaseHero;
  },
): { subject: string; html: string; text: string } {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Vacantless");
  const hero = p.hero;
  const result = hero.rentIncrease;
  const currentRent = formatRent(result.currentRentCents) ?? "Current rent";
  const newRent = formatRent(result.newRentCents) ?? "New rent";
  const increase = formatRent(result.increaseCents);
  const guideline =
    result.guidelinePercent != null
      ? `${result.guidelinePercent}% guideline`
      : "published guideline";
  const subject =
    result.status === "overdue"
      ? `Rent increase overdue for ${hero.address}`
      : result.status === "serve_late"
        ? `Serve now for ${hero.address}`
        : `Prepare the rent increase for ${hero.address}`;
  const statusLine =
    result.status === "overdue"
      ? "This increase window is overdue. Confirm the rent, then prepare the notice."
      : result.status === "serve_late"
        ? "You can still serve the notice, but the effective date moves forward."
        : "You are in the serve window. Confirm the rent and prepare the notice.";
  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const heroUrl = escapeHtml(hero.confirmUrl);
  const secondary = p.units
    .map((unit) => {
      const address = escapeHtml(unit.address);
      const rent = formatRent(unit.rentCents);
      const rentChip = rent ? escapeHtml(rent) : "Rent not set";
      const url = escapeHtml(unit.confirmUrl);
      return `<div style="margin:0 0 12px;padding:14px;border-radius:10px;background:#fafafa;border:1px solid #e4e4e7;">
        <p style="margin:0 0 8px;font-size:14px;"><strong>${address}</strong></p>
        <p style="margin:0 0 12px;color:#52525b;font-size:13px;">${rentChip}</p>
        <a href="${url}" style="display:inline-block;background:#ffffff;color:${escapeHtml(
          brand,
        )};text-decoration:none;padding:9px 15px;border-radius:999px;font-size:13px;font-weight:700;border:1px solid ${escapeHtml(
          brand,
        )};">Confirm</a>
      </div>`;
    })
    .join("");

  const textLines = [
    subject,
    "",
    `${hero.address}: ${statusLine}`,
    `${currentRent} -> ${newRent}`,
    increase ? `Increase: ${increase}` : null,
    `Effective date: ${result.effectiveDate}`,
    `Serve by: ${result.serveByDate}`,
    `Based on the ${guideline}.`,
    `Confirm and prepare the increase: ${hero.confirmUrl}`,
  ].filter((line): line is string => line != null);
  if (p.units.length > 0) {
    textLines.push("", "Other active units to confirm:");
    for (const unit of p.units) {
      textLines.push(`- ${unit.address}: ${unit.confirmUrl}`);
    }
  }

  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">${escapeHtml(statusLine)}</p>
      <div style="margin:0 0 18px;padding:18px;border-radius:12px;background:#eef8f4;border:1px solid #b7dccf;">
        <p style="margin:0 0 8px;font-size:16px;"><strong>${escapeHtml(hero.address)}</strong></p>
        <p style="margin:0 0 12px;color:#17362f;font-weight:700;">${escapeHtml(currentRent)} &rarr; ${escapeHtml(newRent)}</p>
        <p style="margin:0 0 6px;color:#3f3f46;">Effective date: <strong>${escapeHtml(result.effectiveDate)}</strong></p>
        <p style="margin:0 0 6px;color:#3f3f46;">Serve by: <strong>${escapeHtml(result.serveByDate)}</strong></p>
        <p style="margin:0 0 16px;color:#52525b;font-size:13px;">Based on the ${escapeHtml(guideline)}.${increase ? ` Estimated increase: ${escapeHtml(increase)}.` : ""}</p>
        <a href="${heroUrl}" style="display:inline-block;background:#17362f;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:700;">Confirm &amp; prepare the increase</a>
        <p style="margin:12px 0 0;font-size:12px;color:#71717a;word-break:break-all;">${heroUrl}</p>
      </div>
      ${
        p.units.length > 0
          ? `<p style="margin:0 0 12px;font-weight:700;color:#27272a;">Other active units</p>${secondary}`
          : ""
      }
      <p style="margin:20px 0 0;color:#52525b;font-size:13px;">This keeps your rent increase calendar and N1 notice draft accurate.</p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      ${sentByLine(org)}
    </div>
  </div>
</body></html>`;

  return { subject, html, text: textLines.join("\n") };
}

export async function sendLandlordRentConfirmEmail(
  p: LandlordRentConfirmEmailPayload & {
    to_email: string;
    reply_to_email: string | null;
    hero?: LandlordRentIncreaseHero | null;
  },
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };
  if (p.units.length === 0 && !p.hero) return { sent: false, reason: "no_units" };

  const rendered = p.hero
    ? renderLandlordAnniversaryRentConfirmEmail({
        org_name: p.org_name,
        brand_color: p.brand_color,
        logo_url: p.logo_url,
        units: p.units,
        hero: p.hero,
      })
    : renderLandlordRentConfirmEmail(p);
  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    replyTo: replyToOf(p.reply_to_email, p.org_name ?? null),
    subject: rendered.subject,
    htmlContent: rendered.html,
    textContent: rendered.text,
    tags: ["kind:landlord_rent_confirm"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject: rendered.subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Generic customizable notification (Slice 6 substrate, S327). One branded
// shell every per-org notification draws from: the subject + body are ALREADY
// rendered (operator-edited template or the code default, token-substituted by
// lib/notifications.ts), so this function only wraps + sends. The body is plain
// text (operator-authored), so we escape it and turn newlines into paragraphs —
// an operator can't break the layout. An optional action link renders as both a
// button AND prominent plain text (the S326 Brevo fix: Brevo rewrites <a href>
// into a tracking redirect that some corporate inboxes block, so the bare URL
// must survive unwrapped). Best-effort + degrades like the rest.
// ---------------------------------------------------------------------------
export type NotificationEmailAction = {
  label: string;
  url: string;
  variant?: "primary" | "secondary";
};

export type NotificationEmailPayload = {
  to_email: string;
  subject: string; // already rendered + token-substituted
  body: string; // already rendered plain text (may contain newlines)
  action_label?: string | null;
  action_url?: string | null;
  actions?: NotificationEmailAction[] | null;
  org_name: string | null;
  brand_color: string | null;
  // Per-event top-stripe accent (hex #RRGGBB). When set it overrides brand_color
  // for the email's accent bar only — the "urgency" cue for events like a new
  // lead — while the CTA button stays on the org brand color. Null => brand.
  accent_color?: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
};

function bodyToParagraphs(body: string): string {
  // Split on blank lines into paragraphs; single newlines become <br>.
  return body
    .split(/\n{2,}/)
    .map(
      (para) =>
        `<p style="margin:0 0 16px;">${escapeHtml(para).replace(/\n/g, "<br/>")}</p>`,
    )
    .join("");
}

export function notificationHtml(p: NotificationEmailPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  // The accent bar uses the per-event accent when set, else the org brand. The
  // CTA button below always uses `brand` so the action stays on-brand.
  const accent = p.accent_color || brand;
  const org = escapeHtml(p.org_name || "Vacantless");
  const logo = p.logo_url
    ? `<img src="${escapeHtml(
        p.logo_url,
      )}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";

  let action = "";
  if (p.actions?.length) {
    const buttons = p.actions
      .map((a) => {
        const url = escapeHtml(a.url);
        const label = escapeHtml(a.label);
        const variant = a.variant ?? "primary";
        const style =
          variant === "secondary"
            ? "display:inline-block;background:#ffffff;color:#3f3f46;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;border:1px solid #d4d4d8;margin:0 4px 8px;"
            : `display:inline-block;background:${escapeHtml(
                brand,
              )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;margin:0 4px 8px;`;
        return `<a href="${url}" style="${style}">${label}</a>`;
      })
      .join("");
    // Buttons only: no raw-URL fallback list. The message body carries a single
    // plain link ({{outcome_url}}) for button-stripping clients, so the branded
    // outcome buttons stay clean instead of trailing 2–3 long tokenized URLs.
    action = `
      <p style="margin:0 0 16px;text-align:center;">
        ${buttons}
      </p>`;
  } else if (p.action_url) {
    const url = escapeHtml(p.action_url);
    const label = escapeHtml(p.action_label || "Open in dashboard");
    action = `
      <p style="margin:0 0 16px;text-align:center;">
        <a href="${url}" style="display:inline-block;background:${escapeHtml(
          brand,
        )};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">${label}</a>
      </p>
      <p style="margin:0 0 8px;font-size:14px;color:#3f3f46;">If the button does not open, copy and paste this link into your browser:</p>
      <p style="margin:0 0 16px;padding:12px;background:#f4f4f5;border-radius:8px;font-size:14px;color:#3f3f46;word-break:break-all;">${url}</p>`;
  }

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(accent)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      ${bodyToParagraphs(p.actions?.length ? p.body : stripActionUrlLines(p.body, p.action_url))}
      ${action}
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      ${sentByLine(org)}
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort branded notification send. Never throws; returns { sent:false }
 * when BREVO_API_KEY is unset or there's no recipient. The caller fans this out
 * over the resolved recipient list under Promise.allSettled so one failure never
 * blocks the others or the underlying transition.
 */
export async function sendNotificationEmail(
  p: NotificationEmailPayload,
): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };

  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject: p.subject,
    htmlContent: notificationHtml(p),
    tags: ["kind:notification_email"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject: p.subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S806: a rental site's own email (sign-up link, code, password reset,
// receipt) that arrived at the landlord's Vacantless address, passed on to
// the landlord. Only mail that passed lib/site-mail-pass isTrustedSiteMail
// reaches here. The site's HTML is kept so its buttons and links still work.

export type SiteMailCopyPayload = {
  to_email: string;
  org_name: string | null;
  site_name: string;
  subject: string;
  lead_line: string;
  original_from: string;
  html: string | null;
  text: string | null;
};

function autolinkEscaped(text: string): string {
  // Split on links in the RAW text, then escape each piece, so a tag after a
  // link never becomes part of it.
  const re = /https?:\/\/[^\s<>"']+/g;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    out += escapeHtml(text.slice(last, i));
    const u = escapeHtml(m[0]);
    out += `<a href="${u}" style="color:#4f46e5;">${u}</a>`;
    last = i + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

export function siteMailCopyHtml(p: SiteMailCopyPayload): string {
  const banner = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#eef2ff;border:1px solid #c7d2fe;border-radius:8px;padding:12px 14px;margin:0 0 16px;font-size:14px;color:#1e1b4b;">${escapeHtml(
    p.lead_line,
  )}<br><span style="color:#6b7280;font-size:12px;">From: ${escapeHtml(p.original_from)}</span></div>`;
  const original = p.html && p.html.trim()
    ? p.html.replace(/<script[\s\S]*?<\/script>/gi, "")
    : `<div style="white-space:pre-wrap;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#18181b;">${autolinkEscaped(
        (p.text ?? "").slice(0, 20000),
      )}</div>`;
  return `${banner}${original}`;
}

export async function sendSiteMailCopy(p: SiteMailCopyPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };
  const body = {
    sender: { name: p.org_name || "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    subject: p.subject,
    htmlContent: siteMailCopyHtml(p),
    tags: ["kind:site_mail_copy"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject: p.subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S823c: "Offer times to a renter". The landlord hand-picked up to three
// viewing times; the renter taps one and it is booked. No calendar link: the
// only way forward is one of these times or a reply.
// ---------------------------------------------------------------------------
export type ViewingOfferPayload = {
  lead_id: string;
  renter_name: string | null;
  renter_email: string | null;
  org_name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  property_address: string | null;
  offered_when_labels: string[];
  offer_url: string;
};

function viewingOfferHtml(p: ViewingOfferPayload): string {
  const brand = p.brand_color || DEFAULT_BRAND_COLOR;
  const org = escapeHtml(p.org_name || "Our leasing team");
  const hi = escapeHtml(firstName(p.renter_name));
  const addr = p.property_address ? escapeHtml(p.property_address) : "the rental";
  const offerUrl = escapeHtml(p.offer_url);
  const logo = p.logo_url
    ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />`
    : "";
  const one = p.offered_when_labels.length === 1;
  const times = p.offered_when_labels
    .map((label) => timeChangeBlock("Viewing time", escapeHtml(label), "suggested", offerUrl))
    .join("");

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:${escapeHtml(brand)};"></div>
    <div style="padding:28px 28px 24px;">
      ${logo}
      <p style="margin:0 0 16px;font-size:16px;">Hi ${hi},</p>
      <p style="margin:0 0 8px;">Thank you for asking about this rental. ${one ? "I can show it to you at this time:" : "I can show it to you at one of these times:"}</p>
      <p style="margin:0 0 18px;color:#52525b;"><strong>${addr}</strong></p>
      <div style="margin:0 0 18px;">${times}</div>
      <p style="margin:0 0 12px;color:#52525b;font-size:13px;">Tap ${one ? "the time" : "the time that works"} to confirm it. It is booked right away and you get a confirmation email.</p>
      <p style="margin:0 0 16px;color:#52525b;font-size:13px;">If ${one ? "it does not work" : "none of them work"}, reply to this email with what does and I will send new times.</p>
      <p style="margin:0 0 8px;color:#52525b;font-size:13px;">Or paste this link into your browser:</p>
      <p style="margin:0 0 16px;word-break:break-all;font-size:13px;"><a href="${offerUrl}" style="color:${escapeHtml(brand)};">${offerUrl}</a></p>
      <p style="margin:24px 0 0;color:#52525b;">Thank you,<br/><strong>${org}</strong></p>
    </div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#a1a1aa;">
      You are receiving this because you asked about one of our rentals.
    </div>
  </div>
</body></html>`;
}

export async function sendViewingOffer(p: ViewingOfferPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.renter_email) return { sent: false, reason: "no_renter_email" };

  const subject = p.property_address
    ? `Viewing times for ${p.property_address}`
    : "Viewing times for the rental";

  const body = {
    sender: senderOf(p.mail_alias, p.org_name),
    to: [
      {
        email: p.renter_email,
        ...(p.renter_name ? { name: p.renter_name } : {}),
      },
    ],
    replyTo: replyToOf(p.reply_to_email, p.org_name),
    subject,
    htmlContent: viewingOfferHtml(p),
    tags: ["kind:viewing_offer"],
  };

  try {
    const res = await brevoFetch({
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S831: the per-rental monthly report (lib/rental-report.ts builds the HTML).
// Plain styling like Noam's owner updates; the org's logo sits on top.
export type RentalReportEmailPayload = {
  to_email: string;
  subject: string;
  html: string;
  org_name: string | null;
  logo_url: string | null;
};

/**
 * S855c: reports go out as "Vacantless", never as the account's name: the
 * account owner is the one receiving it, and accounts are often named after a
 * client (Noam, 2026-12-01). The account name leads the subject instead.
 */
export function rentalReportSubject(orgName: string | null | undefined, subject: string): string {
  const name = (orgName ?? "").trim();
  if (!name || name === "Vacantless" || subject.startsWith(`${name}:`)) return subject;
  return `${name}: ${subject}`;
}

export async function sendRentalReportEmail(p: RentalReportEmailPayload): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };
  const org = escapeHtml(p.org_name || "Vacantless");
  const logo = p.logo_url ? `<img src="${escapeHtml(p.logo_url)}" alt="${org}" style="max-height:48px;margin-bottom:16px;" />` : "";
  const htmlContent = `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;">${logo}${scrubEmDashes(p.html)}<p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#888;margin-top:24px;">${sentByLine(org)}</p></body></html>`;
  const body = {
    sender: { name: "Vacantless", email: DEFAULT_SENDER_EMAIL },
    to: [{ email: p.to_email }],
    replyTo: replyToOf(null, null),
    subject: scrubEmDashes(rentalReportSubject(p.org_name, p.subject)),
    htmlContent,
    tags: ["kind:rental_report"],
  };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject: p.subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// S878d: dates, the one reminder and the tips emails for people who asked on
// a free form page (lib/tool-capture.ts). Sent as Vacantless from
// hello@vacantless.com with the mailing address and an unsubscribe link in
// every one, plus a List-Unsubscribe header. Never throws.
export async function sendToolFollowupEmail(p: {
  to_email: string;
  subject: string;
  html: string;
  unsubscribe_url: string;
  step: string;
}): Promise<SendResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { sent: false, reason: "no_api_key" };
  if (!p.to_email) return { sent: false, reason: "no_recipient" };
  const body: Record<string, unknown> = {
    sender: { name: "Vacantless", email: "hello@vacantless.com" },
    to: [{ email: p.to_email }],
    replyTo: { email: "hello@vacantless.com", name: "Vacantless" },
    subject: p.subject,
    htmlContent: p.html,
    tags: ["kind:tool_followup", `step:${p.step}`],
  };
  if (p.unsubscribe_url) body.headers = { "List-Unsubscribe": `<${p.unsubscribe_url}>` };
  try {
    const res = await brevoFetch({
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { sent: false, reason: `brevo_${res.status}:${detail.slice(0, 200)}` };
    }
    return { sent: true, subject: p.subject };
  } catch (e) {
    return { sent: false, reason: `fetch_error:${(e as Error).message}` };
  }
}
