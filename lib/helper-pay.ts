// S869g: approval-gated Pay for the helper. Pure rules, no I/O.
//
// The helper (Chrome extension) fills a paid ad and reaches the site's Pay
// step. It may press Pay only when a person the account chose approved that
// exact payment in Vacantless. This file holds every decision; the database
// and sending live in lib/helper-pay-server.ts. Tested in
// scripts/test-s869g-helper-pay.ts.
//
// Reuses the existing spend limits (lib/spend-cap.ts periodSpendCheck): the
// server runs that check and passes its answer in as `cap`. An approval never
// lifts a limit.

import type { SpendCapResult } from "./spend-cap";

/** An approval lasts this long, then the helper must ask again. */
export const HELPER_PAY_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
/** A request nobody answered stops being offered after this long. */
export const HELPER_PAY_PENDING_TTL_MS = 24 * 60 * 60 * 1000;
/** After the token is used, the helper has this long to say what happened. */
export const HELPER_PAY_REPORT_GRACE_MS = 30 * 60 * 1000;
/** Helper versions before this one never ask to pay. */
export const HELPER_PAY_MIN_VERSION = "1.5.0";

/** Sites the helper may pay on. One entry per site, with the lines that are the plain ad fee. */
export type PaySiteRule = {
  label: string;
  /** Lines that are the base ad itself. */
  base: RegExp[];
  /** Sales tax lines. */
  tax: RegExp[];
  /** Sum lines, never counted as an item. */
  sums: RegExp[];
  /** Lines that are always a paid extra, whatever they cost. */
  extras: RegExp[];
  /** The Pay page must be on one of these hosts. */
  hosts: RegExp;
};

export const PAY_SITES: Record<string, PaySiteRule> = {
  kijiji: {
    label: "Kijiji",
    base: [/^listing fee\b/i, /^ad (posting )?fee\b/i, /^(basic|lite)( package| ad)?\b/i, /^posting fee\b/i],
    tax: [/^(hst|gst|pst|qst|tps|tvq)\b/i, /^(sales )?tax(es)?\b/i],
    sums: [/^sub-?total\b/i, /^total( price)?\b/i, /^order total\b/i, /^amount due\b/i],
    extras: [/top ad/i, /highlight/i, /urgent/i, /homepage gallery/i, /bump/i, /website/i, /price drop/i, /\bplus\b/i, /premium/i, /featured?/i, /showcase/i],
    hosts: /(^|\.)kijiji\.ca$/i,
  },
};

// ---- Which helper may call ---------------------------------------------------

/** Shown when HELPER_EXTENSION_IDS is not set on the server. */
export const HELPER_PAY_NOT_CONFIGURED_LINE =
  "Helper Pay is not set up on the server yet (HELPER_EXTENSION_IDS is missing). Pay the fee yourself.";

/**
 * The helper's Chrome extension ids from HELPER_EXTENSION_IDS (comma list).
 * Missing, empty or malformed gives an empty list, and an empty list means
 * the pay route refuses everyone. A Chrome extension id is 32 letters a to p.
 */
export function helperExtensionIds(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const out = new Set<string>();
  for (const part of raw.split(",")) {
    const id = part.trim().toLowerCase();
    if (/^[a-p]{32}$/.test(id)) out.add(id);
  }
  return [...out];
}

/** True only for an extension Origin whose id is on the list. An empty list allows nobody. */
export function helperOriginAllowed(origin: unknown, ids: readonly string[]): boolean {
  if (typeof origin !== "string" || ids.length === 0) return false;
  const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin.trim());
  return !!m && ids.includes(m[1]);
}

export function isPaySite(site: unknown): site is keyof typeof PAY_SITES {
  return typeof site === "string" && Object.prototype.hasOwnProperty.call(PAY_SITES, site);
}

export function payDollars(cents: number): string {
  const n = Math.round(Number.isFinite(cents) ? cents : 0);
  const whole = Math.floor(Math.abs(n) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${n < 0 ? "-" : ""}$${whole}.${String(Math.abs(n) % 100).padStart(2, "0")}`;
}

export type PayItem = { label: string; cents: number };

export type PayReport = {
  site: string;
  rentalId: string;
  amountCents: number;
  currency: string;
  itemsOnPage: PayItem[];
  pageUrl: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(v: unknown, max: number): string {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s.length > max ? s.slice(0, max) : s;
}

function wholeCents(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100_000_00 ? v : null;
}

/** What the helper sent, checked field by field. Null when any part is wrong. */
export function cleanPayReport(input: unknown): PayReport | null {
  if (!input || typeof input !== "object") return null;
  const r = input as Record<string, unknown>;
  const site = text(r.site, 30);
  if (!isPaySite(site)) return null;
  const rentalId = text(r.rentalId, 40);
  if (!UUID_RE.test(rentalId)) return null;
  const amountCents = wholeCents(r.amountCents);
  if (amountCents == null || amountCents <= 0) return null;
  const currency = text(r.currency, 3).toUpperCase();
  if (currency !== "CAD") return null;
  if (!Array.isArray(r.itemsOnPage) || r.itemsOnPage.length === 0 || r.itemsOnPage.length > 20) return null;
  const itemsOnPage: PayItem[] = [];
  for (const it of r.itemsOnPage) {
    if (!it || typeof it !== "object") return null;
    const label = text((it as Record<string, unknown>).label, 80);
    const cents = wholeCents((it as Record<string, unknown>).cents);
    if (!label || cents == null) return null;
    itemsOnPage.push({ label, cents });
  }
  let pageUrl: string | null = null;
  const rawUrl = text(r.pageUrl, 500);
  if (rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "https:" || !PAY_SITES[site].hosts.test(u.hostname)) return null;
      pageUrl = `${u.origin}${u.pathname}`;
    } catch {
      return null;
    }
  }
  return { site, rentalId, amountCents, currency, itemsOnPage, pageUrl };
}

export type ItemsCheck =
  | { ok: true }
  | { ok: false; reason: "extra_selected" | "items_do_not_add_up" | "no_base_fee"; extras: string[] };

/**
 * The lines must be the plain ad fee and its tax, and add up to the total.
 * Any other line that costs money is a paid extra: refuse.
 */
export function itemsAreBaseFeeOnly(site: string, items: readonly PayItem[], totalCents: number): ItemsCheck {
  const rule = PAY_SITES[site];
  if (!rule) return { ok: false, reason: "no_base_fee", extras: [] };
  const hit = (list: RegExp[], label: string) => list.some((re) => re.test(label));
  const extras: string[] = [];
  let sum = 0;
  let base = 0;
  for (const it of items) {
    if (hit(rule.sums, it.label)) continue;
    if (hit(rule.extras, it.label)) {
      // A named extra shown at $0.00 was not chosen; one with a price was.
      if (it.cents > 0) extras.push(it.label);
      continue;
    }
    if (hit(rule.base, it.label)) {
      base += 1;
      sum += it.cents;
    } else if (hit(rule.tax, it.label)) {
      sum += it.cents;
    } else if (it.cents > 0) {
      extras.push(it.label);
    }
  }
  if (extras.length > 0) return { ok: false, reason: "extra_selected", extras };
  if (base === 0) return { ok: false, reason: "no_base_fee", extras: [] };
  if (sum !== totalCents) return { ok: false, reason: "items_do_not_add_up", extras: [] };
  return { ok: true };
}

// ---- Who may do what --------------------------------------------------------

export type PaySettings = {
  enabled: boolean;
  approverUserIds: string[];
  notifyEmail: boolean;
  notifyPush: boolean;
  notifySms: boolean;
  /** "Don't text me between 9 pm and 8 am". Off by default: the text goes at any hour. */
  smsQuietHours: boolean;
};

/** No row means off. When turned on, all three alerts start on. */
export const PAY_SETTINGS_OFF: PaySettings = {
  enabled: false,
  approverUserIds: [],
  notifyEmail: true,
  notifyPush: true,
  notifySms: true,
  smsQuietHours: false,
};

export function paySettingsFromRow(row: Record<string, unknown> | null | undefined): PaySettings {
  if (!row) return { ...PAY_SETTINGS_OFF };
  const ids = Array.isArray(row.approver_user_ids) ? row.approver_user_ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)) : [];
  return {
    enabled: row.enabled === true,
    approverUserIds: [...new Set(ids)],
    notifyEmail: row.notify_email !== false,
    notifyPush: row.notify_push !== false,
    notifySms: row.notify_sms !== false,
    smsQuietHours: row.sms_quiet_hours === true,
  };
}

/** Only the owner (manage_billing) turns this on or picks approvers. */
export function canChangePaySettings(caps: { manageBilling: boolean }): boolean {
  return caps.manageBilling === true;
}

/**
 * Owners (manage_billing) may always approve. A teammate may approve only when
 * the owner picked them AND their seat can change settings (an operator; never
 * a viewing helper).
 */
export function canApprovePay(input: {
  userId: string;
  caps: { manageBilling: boolean; manageSettings: boolean };
  settings: PaySettings;
}): boolean {
  if (input.caps.manageBilling) return true;
  return input.caps.manageSettings === true && input.settings.approverUserIds.includes(input.userId);
}

/** Teammates the owner may pick as approvers: seats that can change settings, not already owners. */
export function eligibleApprovers<T extends { userId: string; manageBilling: boolean; manageSettings: boolean }>(members: readonly T[]): T[] {
  return members.filter((m) => !m.manageBilling && m.manageSettings);
}

// ---- The request ------------------------------------------------------------

export type PayStatus = "pending" | "approved" | "declined" | "cancelled" | "redeemed" | "paid" | "failed";

export type PayRequestRow = {
  id: string;
  organizationId: string;
  propertyId: string;
  channel: string;
  amountCents: number;
  currency: string;
  status: PayStatus;
  requestedBy: string | null;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  expiresAt: string | null;
  tokenHash: string | null;
  redeemedAt: string | null;
};

function ms(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

/** What the row means right now, with time applied. */
export type PayLiveState = "pending" | "approved" | "declined" | "cancelled" | "expired" | "redeemed" | "paid" | "failed";

export function payLiveState(row: Pick<PayRequestRow, "status" | "requestedAt" | "expiresAt">, now: number): PayLiveState {
  if (row.status === "pending") {
    const asked = ms(row.requestedAt);
    return Number.isFinite(asked) && now - asked < HELPER_PAY_PENDING_TTL_MS ? "pending" : "expired";
  }
  if (row.status === "approved") {
    const until = ms(row.expiresAt);
    return Number.isFinite(until) && now < until ? "approved" : "expired";
  }
  return row.status;
}

export type PayRefusal =
  | "setting_off"
  | "bad_report"
  | "extra_selected"
  | "items_do_not_add_up"
  | "no_base_fee"
  | "spend_limit_missing"
  | "spend_per_ad_cap"
  | "spend_period_cap"
  | "not_allowed"
  | "not_pending"
  | "expired"
  | "declined"
  | "used"
  | "token_wrong"
  | "amount_changed"
  | "wrong_rental"
  | "wrong_person";

/**
 * The existing limits, plus one rule of our own: an account with no per-ad
 * limit cannot use helper Pay at all (the same fail-closed rule the robot's
 * paid claim uses, migration 0243).
 */
export function payCapCheck(input: { perAdMaxCents: number | null | undefined; revoked: boolean; cap: SpendCapResult }):
  | { ok: true }
  | { ok: false; reason: "spend_limit_missing" | "spend_per_ad_cap" | "spend_period_cap" } {
  const perAd = typeof input.perAdMaxCents === "number" && input.perAdMaxCents > 0;
  if (!perAd || input.revoked) return { ok: false, reason: "spend_limit_missing" };
  if (!input.cap.ok) return { ok: false, reason: input.cap.reason };
  return { ok: true };
}

/**
 * Money already promised this month by other approvals: approved and not yet
 * expired, or used with no result reported yet. Added to the month's spend so
 * two approvals cannot together pass the monthly limit.
 */
export function committedPayCents(
  rows: readonly Pick<PayRequestRow, "id" | "status" | "amountCents" | "requestedAt" | "expiresAt" | "redeemedAt">[],
  now: number,
  excludeId?: string | null,
): number {
  let sum = 0;
  for (const r of rows) {
    if (r.id === excludeId) continue;
    if (r.status === "approved" && payLiveState(r, now) === "approved") sum += r.amountCents;
    else if (r.status === "redeemed") sum += r.amountCents;
  }
  return sum;
}

/** The helper says it reached Pay. Open a request, reuse the open one, or refuse. */
export function payRequestDecision(input: {
  settings: PaySettings;
  report: PayReport | null;
  cap: { ok: true } | { ok: false; reason: PayRefusal };
  open: PayRequestRow | null;
  now: number;
}):
  | { action: "refuse"; reason: PayRefusal; extras?: string[] }
  | { action: "create" }
  | { action: "reuse"; id: string }
  | { action: "replace"; cancelId: string } {
  if (!input.settings.enabled) return { action: "refuse", reason: "setting_off" };
  if (!input.report) return { action: "refuse", reason: "bad_report" };
  const items = itemsAreBaseFeeOnly(input.report.site, input.report.itemsOnPage, input.report.amountCents);
  if (!items.ok) return { action: "refuse", reason: items.reason, extras: items.extras };
  if (!input.cap.ok) return { action: "refuse", reason: input.cap.reason };
  const open = input.open;
  if (!open) return { action: "create" };
  const live = payLiveState(open, input.now);
  // Same amount and still good: one request, however many times the page asks.
  if ((live === "pending" || live === "approved") && open.amountCents === input.report.amountCents) {
    return { action: "reuse", id: open.id };
  }
  // The amount changed, or it ran out: the old one is void and a new one is asked.
  return { action: "replace", cancelId: open.id };
}

/** An approver presses Approve or Decline. */
export function payDecideCheck(input: {
  row: PayRequestRow;
  mayApprove: boolean;
  approve: boolean;
  settings: PaySettings;
  cap: { ok: true } | { ok: false; reason: PayRefusal };
  now: number;
}): { ok: true; expiresAt: string | null } | { ok: false; reason: PayRefusal } {
  if (!input.mayApprove) return { ok: false, reason: "not_allowed" };
  const live = payLiveState(input.row, input.now);
  if (live === "expired") return { ok: false, reason: "expired" };
  if (live !== "pending") return { ok: false, reason: "not_pending" };
  if (!input.approve) return { ok: true, expiresAt: null };
  if (!input.settings.enabled) return { ok: false, reason: "setting_off" };
  if (!input.cap.ok) return { ok: false, reason: input.cap.reason };
  return { ok: true, expiresAt: new Date(input.now + HELPER_PAY_APPROVAL_TTL_MS).toISOString() };
}

/** What the helper is told when it asks how its request stands. */
export type HelperPayState = "off" | "waiting" | "approved" | "declined" | "expired" | "used" | "refused";

export function helperPayState(settings: PaySettings, row: PayRequestRow | null, now: number): HelperPayState {
  if (!settings.enabled) return "off";
  if (!row) return "expired";
  const live = payLiveState(row, now);
  if (live === "pending") return "waiting";
  if (live === "approved") return "approved";
  if (live === "declined") return "declined";
  if (live === "redeemed" || live === "paid" || live === "failed") return "used";
  return "expired";
}

/** The token goes only to the person whose helper asked, and only while the approval is good. */
export function mayIssuePayToken(input: { row: PayRequestRow; userId: string; settings: PaySettings; now: number }): boolean {
  return (
    input.settings.enabled &&
    input.row.requestedBy === input.userId &&
    input.row.redeemedAt == null &&
    payLiveState(input.row, input.now) === "approved"
  );
}

/**
 * The last check before Pay is pressed. Every part of the binding is checked
 * here in plain code, and again in one database statement
 * (redeem_helper_pay_token) so the token works once.
 */
export function payRedeemCheck(input: {
  settings: PaySettings;
  row: PayRequestRow | null;
  organizationId: string;
  rentalId: string;
  site: string;
  amountCents: number;
  tokenHash: string;
  userId: string;
  cap: { ok: true } | { ok: false; reason: PayRefusal };
  now: number;
}): { ok: true } | { ok: false; reason: PayRefusal } {
  if (!input.settings.enabled) return { ok: false, reason: "setting_off" };
  const row = input.row;
  if (!row || !row.tokenHash || !input.tokenHash) return { ok: false, reason: "token_wrong" };
  if (row.organizationId !== input.organizationId) return { ok: false, reason: "token_wrong" };
  if (row.status === "redeemed" || row.status === "paid" || row.status === "failed" || row.redeemedAt) return { ok: false, reason: "used" };
  if (row.status === "declined") return { ok: false, reason: "declined" };
  if (payLiveState(row, input.now) !== "approved") return { ok: false, reason: "expired" };
  if (!sameText(row.tokenHash, input.tokenHash)) return { ok: false, reason: "token_wrong" };
  if (row.propertyId !== input.rentalId || row.channel !== input.site) return { ok: false, reason: "wrong_rental" };
  if (row.amountCents !== input.amountCents) return { ok: false, reason: "amount_changed" };
  if (row.requestedBy !== input.userId) return { ok: false, reason: "wrong_person" };
  if (!input.cap.ok) return { ok: false, reason: input.cap.reason };
  return { ok: true };
}

/** Compares every character, so timing tells nothing. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** What the helper reports after the token was used. */
export type PayOutcome = "paid" | "not_pressed" | "stopped" | "unknown";

export function cleanPayOutcome(v: unknown): PayOutcome | null {
  return v === "paid" || v === "not_pressed" || v === "stopped" || v === "unknown" ? v : null;
}

/**
 * How a used token ends. "paid" and "unknown" both count as spent (unknown:
 * Pay was pressed and the result was not seen; the month's total must err
 * high, like lib/spend-cap.ts). "not_pressed" and "stopped" cost nothing.
 */
export function payOutcomeLanding(outcome: PayOutcome): { status: "paid" | "failed"; writeLedger: boolean; note: string } {
  if (outcome === "paid") return { status: "paid", writeLedger: true, note: "The site showed the payment went through." };
  if (outcome === "unknown") return { status: "paid", writeLedger: true, note: "Pay was pressed. The helper did not see the result. Check the site." };
  if (outcome === "stopped") return { status: "failed", writeLedger: false, note: "The site asked for a card check or a new card, so the helper stopped. Nothing was paid by the helper." };
  return { status: "failed", writeLedger: false, note: "The helper did not press Pay. Nothing was paid." };
}

// ---- Words --------------------------------------------------------------------

/** "Unit 3" when the address has one, else the street part. */
export function payWhere(address: string | null | undefined): string {
  const raw = (address ?? "").trim();
  if (!raw) return "your rental";
  const unit = raw.match(/\b(unit|apt\.?|apartment|suite)\s*#?\s*([a-z]?\d+[a-z]?)\b/i) ?? raw.match(/(^|\s)#\s*([a-z]?\d+[a-z]?)\b/i);
  if (unit) return `Unit ${unit[2].toUpperCase()}`;
  const dash = raw.match(/^\s*([a-z]?\d+[a-z]?)\s*-\s*\d+/i);
  if (dash) return `Unit ${dash[1].toUpperCase()}`;
  return raw.split(",")[0].trim() || "your rental";
}

export function paySiteLabel(site: string): string {
  return PAY_SITES[site]?.label ?? site;
}

/** The text. Short on purpose; approving happens on the linked page after sign-in, never by reply. */
export function payApprovalSms(input: { amountCents: number; site: string; where: string; url: string }): string {
  return `Vacantless: approve ${payDollars(input.amountCents)} for the ${paySiteLabel(input.site)} ad on ${input.where}? ${input.url}`;
}

export function payApprovalEmail(input: { amountCents: number; site: string; where: string; askedBy: string | null; items: readonly PayItem[] }): {
  subject: string;
  body: string;
  actionLabel: string;
} {
  const site = paySiteLabel(input.site);
  const money = payDollars(input.amountCents);
  const lines = input.items.map((i) => `${i.label}: ${payDollars(i.cents)}`);
  return {
    subject: `Approve ${money} for the ${site} ad on ${input.where}?`,
    body: [
      `The Vacantless helper is at ${site}'s Pay step for ${input.where}.`,
      `It will pay ${money} only if you approve. It uses the card already saved on ${site}.`,
      input.askedBy ? `Asked by ${input.askedBy}.` : "",
      "",
      "What the page shows:",
      ...lines,
      "",
      "Your approval lasts 24 hours and works once, for this amount only.",
      "Nothing is charged until you approve.",
    ]
      .filter((l, i, a) => l !== "" || a[i - 1] !== "")
      .join("\n"),
    actionLabel: `Review the ${money} payment`,
  };
}

export function payApprovalPush(input: { amountCents: number; site: string; where: string }): { title: string; body: string } {
  return {
    title: `Approve ${payDollars(input.amountCents)}?`,
    body: `${paySiteLabel(input.site)} ad fee for ${input.where}. Open to approve or decline.`,
  };
}

/** The words on the account's checkbox. Off by default. */
export const PAY_SMS_QUIET_LABEL = "Don't text me between 9 pm and 8 am";

/**
 * Which alerts go out. The text needs texting live and a saved mobile. It is
 * held between 9 pm and 8 am only when the account ticked that box; email and
 * the phone alert go at any hour.
 */
export function payNotifyPlan(input: {
  settings: PaySettings;
  smsLive: boolean;
  quietHours: boolean;
  mobile: string | null | undefined;
}): { email: boolean; push: boolean; sms: boolean; smsSkipped: "off" | "not_live" | "no_mobile" | "quiet_hours" | null } {
  let smsSkipped: "off" | "not_live" | "no_mobile" | "quiet_hours" | null = null;
  if (!input.settings.notifySms) smsSkipped = "off";
  else if (!input.smsLive) smsSkipped = "not_live";
  else if (!(input.mobile ?? "").trim()) smsSkipped = "no_mobile";
  else if (input.settings.smsQuietHours && input.quietHours) smsSkipped = "quiet_hours";
  const sms = smsSkipped === null;
  // Never silent: if every way is off or cannot go, the email goes anyway.
  const email = input.settings.notifyEmail || (!input.settings.notifyPush && !sms);
  return { email, push: input.settings.notifyPush, sms, smsSkipped };
}

const REFUSAL_COPY: Record<PayRefusal, string> = {
  setting_off: "Helper Pay is off for this account. Pay the fee yourself, or ask the owner to turn it on in Settings.",
  bad_report: "The helper could not read the Pay page. Pay the fee yourself.",
  extra_selected: "A paid extra is selected. Take it off, or pay yourself. The helper pays the plain ad fee only.",
  items_do_not_add_up: "The lines on the page do not add up to the total. Pay the fee yourself.",
  no_base_fee: "The helper could not find the ad fee on the page. Pay the fee yourself.",
  spend_limit_missing: "Set a limit per ad for this site in Settings first.",
  spend_per_ad_cap: "This costs more than your limit per ad. Raise it in Settings, or pay yourself.",
  spend_period_cap: "This would go over your monthly limit. Raise it in Settings, or pay yourself.",
  not_allowed: "You are not an approver for this account.",
  not_pending: "This request was already answered.",
  expired: "This ran out. Open the Pay page again and the helper will ask again.",
  declined: "This payment was declined. Pay the fee yourself, or ask again.",
  used: "This approval was already used. It works once.",
  token_wrong: "The approval did not match. Press Check again.",
  amount_changed: "The amount on the page changed, so the approval no longer fits. The helper will ask again.",
  wrong_rental: "This approval is for another rental.",
  wrong_person: "This approval belongs to another person's helper.",
};

export function payRefusalLine(reason: PayRefusal): string {
  return REFUSAL_COPY[reason];
}

const STATE_LABEL: Record<PayLiveState, string> = {
  pending: "Waiting for approval",
  approved: "Approved, not paid yet",
  declined: "Declined",
  cancelled: "Replaced by a newer request",
  expired: "Ran out",
  redeemed: "Paying now",
  paid: "Paid",
  failed: "Not paid",
};

export function payStateLabel(state: PayLiveState): string {
  return STATE_LABEL[state];
}

/** The audit lines for the approver page: who, when, how much, and the ad's link. */
export function payAuditLines(input: {
  amountCents: number;
  site: string;
  askedBy: string | null;
  askedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  status: PayStatus;
  paidAt: string | null;
  note: string | null;
  adUrl: string | null;
  when: (iso: string) => string;
}): string[] {
  const out: string[] = [];
  const money = payDollars(input.amountCents);
  out.push(`${input.askedBy ?? "A teammate"}'s helper asked to pay ${money} on ${paySiteLabel(input.site)}, ${input.when(input.askedAt)}.`);
  if (input.decidedAt && input.status === "declined") out.push(`${input.decidedBy ?? "An approver"} declined, ${input.when(input.decidedAt)}.`);
  else if (input.decidedAt) out.push(`${input.decidedBy ?? "An approver"} approved ${money}, ${input.when(input.decidedAt)}.`);
  if (input.status === "paid" && input.paidAt) out.push(`Paid ${money}, ${input.when(input.paidAt)}.`);
  if (input.note) out.push(input.note);
  if (input.adUrl) out.push(`The ad: ${input.adUrl}`);
  return out;
}
