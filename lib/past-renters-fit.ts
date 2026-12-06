// S868c: "Past renters who may fit". When a rental is being leased, the
// landlord sees a short list of renters who asked about one of their other
// rentals in the last six months and may fit this one, and can send each
// (or all shown) a short email with this rental's booking link.
//
// Founder-approved 2026-12-06. Pure: no I/O. The database read is in
// lib/past-renters-fit-server.ts.
//
// Rules:
//   - Same account, asked within the last 180 days (consent from an inquiry
//     lasts six months under CASL), with an email.
//   - About a different rental, or this one before it was listed again.
//   - Not unsubscribed, not blocked (bounce or spam), not already asking
//     about this rental, never leased or applied anywhere.
//   - Fit: their move-in date is no more than 45 days ago, or in the future;
//     rent within their budget plus 10% (a stated budget, else the rent of
//     the rental they asked about); pets fit the pet rules; people fit the
//     most allowed. Unknown answers never exclude.
//   - Ranked by fit, then most recent. At most 10 shown.
//   - Never sent automatically. A send is recorded on the renter's timeline;
//     a renter sent this rental is not offered it again.
//   - S868g review fixes: out if ANY lead with that email was marked lost or
//     screened out; out if the address has a common typo domain; at most one
//     invite per renter per 14 days across all rentals (shown greyed); a
//     missed viewing stays in but says so. "Sent" comes from
//     past_renter_invites (one row per renter per rental), not the timeline.

import { suggestEmailFix } from "./email-typo";

export const PAST_RENTER_WINDOW_DAYS = 180;
export const PAST_RENTER_MOVE_IN_GRACE_DAYS = 45;
export const PAST_RENTER_BUDGET_SLACK = 0.1;
export const PAST_RENTER_MAX_SHOWN = 10;
/** The timeline note phrase; a note with it and this rental's link means "sent". */
export const PAST_RENTER_INVITE_PHRASE = "Past renter invite sent to";
/** At most one invite per renter (email) per this many days, across all rentals. */
export const PAST_RENTER_CAP_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Lead stages that mean this renter found a home (here or elsewhere with us). */
const WON_STATUSES = new Set(["leased", "applied"]);
/** Lead stages that mean this renter stopped looking with us. */
const LOST_STATUSES = new Set(["lost"]);

export type PastLead = {
  id: string;
  name: string | null;
  email: string | null;
  status: string | null;
  property_id: string | null;
  created_at: string;
  leased_date?: string | null;
  move_in: string | null;
  email_opt_out_at?: string | null;
  screen_has_pets: boolean | null;
  screen_pets_detail?: string | null;
  screen_occupants?: number | null;
  screen_custom_answers?: unknown;
  /** Screening answers that ruled them out (non-empty = screened out). */
  qualify_out_reasons?: string[] | null;
};

export type RentalFacts = {
  id: string;
  address: string | null;
  status: string | null;
  beds: number | null;
  rent_cents: number | null;
  pet_friendly: boolean | null;
  pets_cats: boolean | null;
  pets_dogs: boolean | null;
  max_occupants?: number | null;
  /** When it was last listed; leads on this rental before then are past renters. */
  available_since?: string | null;
};

export type AskedRental = { id: string; address: string | null; rent_cents: number | null; beds: number | null };

export type PastRenterCandidate = {
  leadId: string;
  name: string | null;
  email: string;
  askedAt: string;
  askedPropertyId: string | null;
  askedAddress: string | null;
  reason: string;
  score: number;
  /** When this rental was already sent to them, else null. */
  sentAt: string | null;
  /** Sent another rental in the last 14 days: "Sent 833 Pillette Rd, Unit 20 on Dec 2". */
  cappedNote?: string | null;
};

/** One past-renter invite (a past_renter_invites row). */
export type PastRenterInviteRow = { email_lower: string; property_id: string; sent_at: string };

/** Why renters who asked in the window were left out (counts only). */
export type LeftOutCounts = {
  notLooking: number;
  screenedOut: number;
  overBudget: number;
  noFit: number;
  unsubscribed: number;
  badEmail: number;
};

export function emptyLeftOut(): LeftOutCounts {
  return { notLooking: 0, screenedOut: 0, overBudget: 0, noFit: 0, unsubscribed: 0, badEmail: 0 };
}

/** "12 left out: 5 no longer looking, 4 over budget, 3 unsubscribed." or null. Pure. */
export function leftOutLine(c: LeftOutCounts): string | null {
  const parts: [number, string][] = [
    [c.notLooking, "no longer looking"],
    [c.screenedOut, "screened out"],
    [c.overBudget, "over budget"],
    [c.noFit, "do not fit this unit"],
    [c.unsubscribed, "unsubscribed"],
    [c.badEmail, "email looks mistyped"],
  ];
  const shown = parts.filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]);
  const total = shown.reduce((t, [n]) => t + n, 0);
  if (total === 0) return null;
  return `${total} left out: ${shown.map(([n, w]) => `${n} ${w}`).join(", ")}.`;
}

/** The address uses a common typo domain (gmail.con, gmial.com, hotmial.com). Pure. */
export function hasTypoDomain(email: string): boolean {
  return suggestEmailFix(email) != null;
}

export function normEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

function ms(iso: string | null | undefined): number {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? t : NaN;
}

/** Inside the six-month window. Pure. */
export function withinWindow(createdAt: string, nowMs: number, days = PAST_RENTER_WINDOW_DAYS): boolean {
  const t = ms(createdAt);
  return Number.isFinite(t) && t <= nowMs && nowMs - t <= days * DAY_MS;
}

/** Their move-in date is not long gone. Unknown fits. Pure. */
export function moveInFits(moveIn: string | null | undefined, nowMs: number): boolean | null {
  if (!moveIn) return null;
  const t = ms(/^\d{4}-\d{2}-\d{2}$/.test(moveIn) ? `${moveIn}T12:00:00Z` : moveIn);
  if (!Number.isFinite(t)) return null;
  return t >= nowMs - PAST_RENTER_MOVE_IN_GRACE_DAYS * DAY_MS;
}

/** Parse "$1,400", "1400", "1.4k" into cents. Pure. */
export function parseMoneyCents(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw * 100);
  if (typeof raw !== "string") return null;
  const m = /\$?\s*(\d{1,2}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?/i.exec(raw);
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ""));
  if (m[2]) n *= 1000;
  if (!Number.isFinite(n) || n < 300 || n > 20000) return null;
  return Math.round(n * 100);
}

type Answer = { prompt?: unknown; answer?: unknown; qtype?: unknown };

function answers(raw: unknown): Answer[] {
  return Array.isArray(raw) ? (raw.filter((a) => a && typeof a === "object") as Answer[]) : [];
}

/** A stated budget from their custom answers ("Budget", "Max rent"). Pure. */
export function statedBudgetCents(raw: unknown): number | null {
  for (const a of answers(raw)) {
    if (typeof a.prompt === "string" && /budget|max(imum)?\s*rent|afford/i.test(a.prompt)) {
      const c = parseMoneyCents(a.answer);
      if (c != null) return c;
    }
  }
  return null;
}

/** Stated bedrooms wanted from their custom answers. Pure. */
export function statedBeds(raw: unknown): number | null {
  for (const a of answers(raw)) {
    if (typeof a.prompt === "string" && /bed(room)?s?/i.test(a.prompt)) {
      const s = String(a.answer ?? "");
      if (/bachelor|studio/i.test(s)) return 0;
      const m = /(\d)/.exec(s);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

function normAddr(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ").trim();
}

/** The rental's "street, unit" part ("833 pillette rd, unit 3"). Pure. */
function addressKey(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = normAddr(address).split(", ");
  if (parts.length >= 2 && /^(unit|apt|suite|#)/.test(parts[1])) return `${parts[0]}, ${parts[1]}`;
  return parts[0] || null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function unitAnswers(raw: unknown): Answer[] {
  return answers(raw).filter((a) => a.qtype === "units" || (typeof a.prompt === "string" && /unit/i.test(a.prompt)));
}

/** They named this rental under "Other units of interest". Pure. */
export function namedThisRental(raw: unknown, address: string | null | undefined): boolean {
  const key = addressKey(address);
  if (!key) return false;
  const re = new RegExp(`(^|, )${escapeRe(key)}(?=,|$)`);
  for (const a of unitAnswers(raw)) {
    if (re.test(normAddr(String(a.answer ?? "")))) return true;
  }
  return false;
}


/** Pets fit the rental's pet rules. Unknown fits (null). Pure. */
export function petsFit(
  lead: Pick<PastLead, "screen_has_pets" | "screen_pets_detail">,
  rental: Pick<RentalFacts, "pet_friendly" | "pets_cats" | "pets_dogs">,
): boolean | null {
  if (lead.screen_has_pets == null) return null;
  if (lead.screen_has_pets === false) return true;
  const flags = [rental.pet_friendly, rental.pets_cats, rental.pets_dogs];
  if (flags.every((f) => f == null)) return null;
  if (flags.every((f) => f === false || f == null) && flags.some((f) => f === false)) return false;
  const detail = (lead.screen_pets_detail ?? "").toLowerCase();
  if (/\bdogs?\b|puppy/.test(detail) && rental.pets_dogs === false) return false;
  if (/\bcats?\b|kitten/.test(detail) && rental.pets_cats === false) return false;
  return true;
}

/** Rent within budget plus 10%. Unknown fits (null). Pure. */
export function budgetFits(budgetCents: number | null, rentCents: number | null): boolean | null {
  if (budgetCents == null || rentCents == null || budgetCents <= 0) return null;
  return rentCents <= Math.round(budgetCents * (1 + PAST_RENTER_BUDGET_SLACK));
}

function money(cents: number): string {
  return "$" + Math.round(cents / 100).toLocaleString("en-CA");
}

function shortDate(iso: string, timeZone: string): string {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  const tz = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "UTC" : timeZone;
  try {
    return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: tz });
  } catch {
    return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Toronto" });
  }
}

/** The timeline note for a send. Carries the booking link so the rental is known. Pure. */
export function pastRenterInviteNote(email: string, address: string | null, bookingUrl: string): string {
  return `${PAST_RENTER_INVITE_PHRASE} ${email} for ${address ?? "this rental"}: ${bookingUrl}`;
}

export type FitInput = {
  rental: RentalFacts;
  /** Every lead in the account (any age); old ones still tell us who leased. */
  leads: PastLead[];
  /** The rentals they asked about, by id. */
  rentals: Map<string, AskedRental>;
  /** Addresses that bounced, reported spam or unsubscribed (lower case). */
  blockedEmails: ReadonlySet<string>;
  /** past_renter_invites rows for this account (any rental). */
  invites?: ReadonlyArray<PastRenterInviteRow>;
  /** Leads that missed a viewing (a showing marked no_show). */
  noShowLeadIds?: ReadonlySet<string>;
  nowMs: number;
  timeZone?: string;
};

export type FitResult = {
  /** Not yet sent, best first, at most 10. */
  toSend: PastRenterCandidate[];
  /** Already sent this rental, newest first, at most 10. */
  sent: PastRenterCandidate[];
  /** Sent another rental in the last 14 days; shown greyed, not sendable. */
  capped: PastRenterCandidate[];
  /** Asked in the window but left out, by reason. */
  leftOut: LeftOutCounts;
  /** past_renter_invites can be read and written. False: show read-only, never send. */
  guardReady: boolean;
};

/** The short list for one rental. Pure. */
export function pastRentersWhoFit(input: FitInput): FitResult {
  const { rental, nowMs } = input;
  const tz = input.timeZone || "America/Toronto";
  const relistedAt = ms(rental.available_since);
  const leftOut = emptyLeftOut();

  // Who is out by email, whatever the lead's age or rental. Each email gets
  // the first reason that applies (unsubscribed, then no longer looking, then
  // screened out); "asking about this rental now" is not counted as left out.
  type Out = keyof LeftOutCounts | "asking";
  const outEmails = new Map<string, Out>();
  const mark = (e: string, why: Out) => {
    const rank: Out[] = ["asking", "unsubscribed", "notLooking", "screenedOut"];
    const cur = outEmails.get(e);
    if (!cur || rank.indexOf(why) < rank.indexOf(cur)) outEmails.set(e, why);
  };
  for (const e of input.blockedEmails) mark(e, "unsubscribed");
  const byEmail = new Map<string, PastLead[]>();
  for (const l of input.leads) {
    const e = normEmail(l.email);
    if (!e) continue;
    const list = byEmail.get(e) ?? [];
    list.push(l);
    byEmail.set(e, list);
    if (l.email_opt_out_at) mark(e, "unsubscribed");
    const status = String(l.status ?? "");
    if (WON_STATUSES.has(status) || l.leased_date || LOST_STATUSES.has(status)) mark(e, "notLooking");
    if (Array.isArray(l.qualify_out_reasons) && l.qualify_out_reasons.some((r) => String(r ?? "").trim())) {
      mark(e, "screenedOut");
    }
    // Already asking about this rental in its current listing.
    if (l.property_id === rental.id) {
      const t = ms(l.created_at);
      const before = Number.isFinite(relistedAt) && Number.isFinite(t) && t < relistedAt;
      if (!before) mark(e, "asking");
    }
  }

  // Invites by email: this rental (sent) and the newest of any rental (cap).
  const sentHere = new Map<string, string>();
  const newestAny = new Map<string, PastRenterInviteRow>();
  for (const inv of input.invites ?? []) {
    const e = normEmail(inv.email_lower);
    if (!e) continue;
    if (inv.property_id === rental.id) {
      const cur = sentHere.get(e);
      if (!cur || ms(inv.sent_at) > ms(cur)) sentHere.set(e, inv.sent_at);
    }
    const cur = newestAny.get(e);
    if (!cur || ms(inv.sent_at) > ms(cur.sent_at)) newestAny.set(e, inv);
  }

  const all: PastRenterCandidate[] = [];
  for (const [email, list] of byEmail) {
    // Their newest inquiry inside the window.
    const recent = list
      .filter((l) => withinWindow(l.created_at, nowMs))
      .sort((a, b) => ms(b.created_at) - ms(a.created_at));
    const lead = recent[0];
    if (!lead) continue;
    const out = outEmails.get(email);
    if (out) {
      if (out !== "asking") leftOut[out]++;
      continue;
    }
    if (hasTypoDomain(email)) {
      leftOut.badEmail++;
      continue;
    }

    const asked = lead.property_id ? input.rentals.get(lead.property_id) ?? null : null;
    const named = recent.some((l) => namedThisRental(l.screen_custom_answers, rental.address));

    const moveIn = moveInFits(lead.move_in, nowMs);
    if (moveIn === false) {
      leftOut.notLooking++;
      continue;
    }

    const stated = statedBudgetCents(lead.screen_custom_answers);
    const budget = stated ?? asked?.rent_cents ?? null;
    const budgetOk = budgetFits(budget, rental.rent_cents);
    if (budgetOk === false && !named) {
      leftOut.overBudget++;
      continue;
    }

    const bedsWanted = statedBeds(lead.screen_custom_answers);
    const pets = petsFit(lead, rental);
    const occ = lead.screen_occupants ?? null;
    if (
      (bedsWanted != null && rental.beds != null && rental.beds < bedsWanted) ||
      pets === false ||
      (occ != null && rental.max_occupants != null && occ > rental.max_occupants)
    ) {
      leftOut.noFit++;
      continue;
    }

    // Score: fit first; recency breaks ties.
    let score = 0;
    const why: string[] = [];
    if (named) {
      score += 3;
      why.push("Said they would consider this unit");
    }
    if (moveIn === true && lead.move_in) {
      score += 1;
      why.push(`Moving ${shortDate(lead.move_in, tz)}`);
    }
    if (budgetOk === true) {
      score += 1;
      why.push(stated != null ? `Budget ${money(stated)}` : "Rent close to what they asked about");
    }
    if (pets === true) {
      score += 1;
      why.push(lead.screen_has_pets ? "Pets allowed here" : "No pets");
    }
    const missed = list.some((l) => input.noShowLeadIds?.has(l.id));
    const shown = missed ? [...why.slice(0, 2), "Missed a viewing before"] : why.slice(0, 3);
    const reason = shown.length ? shown.join(". ") + "." : "Asked recently. Nothing rules them out.";

    const sentAt = sentHere.get(email) ?? null;
    const last = newestAny.get(email);
    const capped =
      !sentAt && last && Number.isFinite(ms(last.sent_at)) && nowMs - ms(last.sent_at) < PAST_RENTER_CAP_DAYS * DAY_MS
        ? `Sent ${input.rentals.get(last.property_id)?.address ?? "another rental"} on ${shortDate(last.sent_at, tz)}`
        : null;

    all.push({
      leadId: lead.id,
      name: lead.name,
      email,
      askedAt: lead.created_at,
      askedPropertyId: lead.property_id,
      askedAddress: asked?.address ?? null,
      reason,
      score,
      sentAt,
      cappedNote: capped,
    });
  }

  const ranked = all.sort((a, b) => b.score - a.score || ms(b.askedAt) - ms(a.askedAt));
  return {
    toSend: ranked.filter((c) => !c.sentAt && !c.cappedNote).slice(0, PAST_RENTER_MAX_SHOWN),
    sent: ranked
      .filter((c) => c.sentAt)
      .sort((a, b) => ms(b.sentAt) - ms(a.sentAt))
      .slice(0, PAST_RENTER_MAX_SHOWN),
    capped: ranked.filter((c) => !c.sentAt && c.cappedNote).slice(0, PAST_RENTER_MAX_SHOWN),
    leftOut,
    guardReady: true,
  };
}

/** May this email get an invite now? False when any invite went out in the last 14 days. Pure. */
export function underCap(email: string, invites: ReadonlyArray<Pick<PastRenterInviteRow, "email_lower" | "sent_at">>, nowMs: number): boolean {
  const e = normEmail(email);
  if (!e) return false;
  return !invites.some((i) => normEmail(i.email_lower) === e && nowMs - ms(i.sent_at) < PAST_RENTER_CAP_DAYS * DAY_MS);
}

/** The CASL footer line: "<Org>, <address>. <phone or email>. Sent through Vacantless." Null without an address. Pure. */
export function senderFooterLine(p: {
  orgName: string | null;
  mailingAddress: string | null;
  phone?: string | null;
  email?: string | null;
}): string | null {
  const addr = (p.mailingAddress ?? "").trim().replace(/[.\s]+$/, "");
  if (!addr) return null;
  const name = (p.orgName ?? "").trim() || "Our leasing team";
  const contact = (p.phone ?? "").trim() || (p.email ?? "").trim();
  return `${name}, ${addr}.${contact ? ` ${contact}.` : ""} Sent through Vacantless.`;
}

export const PAST_RENTER_CLOSING_LINE = "Not looking any more? Use the unsubscribe link below.";

/** Beds in words: "Bachelor", "1 bedroom", "2 bedrooms". Pure. */
export function bedsWords(beds: number | null | undefined): string | null {
  if (beds == null) return null;
  if (beds === 0) return "Bachelor";
  return `${beds} bedroom${beds === 1 ? "" : "s"}`;
}

/** The email's lines, plain. Pure. */
export function pastRenterInviteLines(p: {
  askedAddress: string | null;
  askedAt: string;
  address: string | null;
  beds: number | null;
  rentCents: number | null;
  bookingUrl: string;
  timeZone?: string;
}): { subject: string; lines: string[] } {
  const tz = p.timeZone || "America/Toronto";
  const when = shortDate(p.askedAt, tz);
  const facts = [bedsWords(p.beds), p.rentCents != null ? `${money(p.rentCents)} a month` : null].filter(Boolean).join(", ");
  const addr = p.address || "Another of our rentals";
  return {
    subject: p.address ? `${p.address} is available` : "A rental you may like is available",
    lines: [
      `You asked about a rental${p.askedAddress ? ` at ${p.askedAddress}` : ""} on ${when}.`,
      `${addr} is available${facts ? `: ${facts}` : ""}.`,
      `Book a viewing: ${p.bookingUrl}`,
      PAST_RENTER_CLOSING_LINE,
    ],
  };
}
