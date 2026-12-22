// ============================================================================
// S882d: late rent monitoring. From the Who paid picture for a month
// (lib/who-paid), the account's settings and today's date, decide for each
// lease exactly one of: nothing yet, wait, tell the landlord, remind the
// landlord, or stop. The notice goes to the LANDLORD only. No message to a
// tenant is ever built here, and no payment is started or changed.
//
// The rule that matters most: never escalate on a number that may be wrong.
// When something is unknown (a held e-Transfer, money with no month set, a
// lease ending this month) the decision says what is unknown instead.
//
// Pure. The reads, claims and sends are lib/late-rent-server.ts.
// Tested in scripts/test-s882d-late-rent.ts.
// ============================================================================

import { dollarsWords, monthWords, shiftMonth, type WhoPaid, type WhoPaidLine } from "./who-paid";

export const LATE_RENT_EVENT_KEY = "leasing.landlord_rent_late";

export type LateRentSettings = {
  /** The account switch. Off means no notice is ever sent. */
  enabled: boolean;
  /** Day of the month for the first notice. Never before the 2nd. */
  firstDay: number;
  /** Days after the first notice for the second one. */
  secondAfterDays: number;
};

export const LATE_RENT_DEFAULTS: LateRentSettings = { enabled: true, firstDay: 3, secondAfterDays: 4 };
export const LATE_RENT_FIRST_DAY_MIN = 2;
export const LATE_RENT_FIRST_DAY_MAX = 28;
export const LATE_RENT_SECOND_MIN = 1;
export const LATE_RENT_SECOND_MAX = 21;
/** Notices go out between these Toronto hours, never in the night. */
export const LATE_RENT_SEND_FROM_HOUR = 9;
export const LATE_RENT_SEND_UNTIL_HOUR = 20;
/** Two amounts this close are treated as the same payment. */
export const LATE_RENT_AMOUNT_SLACK_CENTS = 500;
/** A claim with no send behind it may be taken over after this long. */
export const LATE_RENT_STALE_CLAIM_MINUTES = 30;
/**
 * Is /api/cron/late-rent in the sweep list (lib/cron-sweeps)? The lead flips
 * this when it is registered (S882 round 4: registered, hourly). While false
 * the Who paid page promises no notice, because none can be sent.
 */
export const LATE_RENT_SWEEP_REGISTERED = true;
/**
 * The day late rent monitoring began (migration 0378 was applied). No notice
 * is ever sent for a month that began before it: the first month watched is
 * January 2027. Nobody is told about a month that was already weeks old when
 * monitoring started.
 */
export const LATE_RENT_MONITORING_SINCE = "2026-12-22";
/** A returned payment that may be last month's holds a notice back this many days at most. */
export const LATE_RENT_RETURN_WAIT_DAYS = 7;
/** Days of grace after a lease's first ledger row is entered. */
export const LATE_RENT_NEW_LEDGER_GRACE_DAYS = 1;
/** A payment dated this day of last month or later may be this month's rent. */
export const LATE_RENT_MONTH_END_FROM_DAY = 20;
/** An unconfirmed send is reported for this long, then no longer fails the sweep. */
export const LATE_RENT_LOOK_HOURS = 24;
/** Months of ledger read back to carry a prepayment forward. */
export const LATE_RENT_CARRY_MONTHS = 12;

function wholeNumber(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  return Number.isInteger(n) ? n : null;
}

/** Settings from stored columns or a form. Anything missing or out of range falls back to the safe default. Pure. */
export function cleanLateRentSettings(
  raw: { late_rent_enabled?: unknown; late_rent_first_day?: unknown; late_rent_second_after_days?: unknown } | null | undefined,
): LateRentSettings {
  const first = wholeNumber(raw?.late_rent_first_day);
  const second = wholeNumber(raw?.late_rent_second_after_days);
  return {
    enabled: raw?.late_rent_enabled === false ? false : LATE_RENT_DEFAULTS.enabled,
    firstDay: first != null && first >= LATE_RENT_FIRST_DAY_MIN && first <= LATE_RENT_FIRST_DAY_MAX ? first : LATE_RENT_DEFAULTS.firstDay,
    secondAfterDays: second != null && second >= LATE_RENT_SECOND_MIN && second <= LATE_RENT_SECOND_MAX ? second : LATE_RENT_DEFAULTS.secondAfterDays,
  };
}

export type LateRentStage = "first" | "second";

/** One stored mark: a notice that was sent, a notice being sent, or the landlord's "I have this in hand". */
export type LateRentMark = {
  tenancyId: string;
  month: string; // YYYY-MM-01
  stage: LateRentStage | "in_hand";
  /** Toronto day the notice went out. Null while it is only claimed. */
  sentOn: string | null;
  /** Toronto day the mark was made. Used to reopen "in hand" after a later returned payment. */
  markedOn?: string | null;
  /** The send began but was never confirmed. It is not sent again by itself. */
  unconfirmed?: boolean;
};

export type LateRentAction = "none" | "wait" | "tell" | "remind" | "stop";

export type LateRentReason =
  | "not_read"
  | "outside"
  | "deposit"
  | "paid"
  | "move_out_passed"
  | "in_hand"
  | "off"
  | "before_monitoring"
  | "no_rent"
  | "not_due"
  | "before_first_day"
  | "past_month"
  | "ending"
  | "started"
  | "not_recorded_here"
  | "carried"
  | "new_records"
  | "return_unclear"
  | "settling"
  | "holding"
  | "first_due"
  | "told_first"
  | "second_due"
  | "told_twice";

export type LateRentDecision = {
  tenancyId: string;
  label: string;
  month: string;
  action: LateRentAction;
  reason: LateRentReason;
  /** The notice to send now, when action is tell or remind. */
  stage: LateRentStage | null;
  /** Stable key for that notice: one per lease, month and stage. */
  key: string | null;
  rentCents: number | null;
  paidCents: number;
  /** Rent for the month that is not recorded as paid. Not a statement that it is owed. */
  owingCents: number;
  /** The most that may be unpaid while a returned payment is unclear. Equal to owingCents otherwise. */
  owingMaxCents: number;
  /** Not recorded as paid for the month before, when that month is not in hand. */
  lastMonthOwingCents: number;
  /** The bank sent a payment for this month back. Only then does the notice say "owing". */
  returned: boolean;
  /** The return came from the bank itself (Rotessa or Stripe), not typed by a person. Only then is "owing" said. */
  returnedByBank: boolean;
  /** The month reads as paid, but a payment came back and it may be this month's. */
  returnUnclear: boolean;
  /** True when the amount may be wrong. */
  unsure: boolean;
  /** What is not known, one plain sentence each. */
  unknowns: string[];
  firstSentOn: string | null;
  secondSentOn: string | null;
  /** The state in plain words for the Who paid page. Null when there is nothing to say. */
  words: string | null;
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Jan 3" for 2027-01-03. Pure. */
export function shortDay(ymd: string): string {
  const m = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  return `${SHORT_MONTHS[(m || 1) - 1]} ${d}`;
}

/** "$1,250" or "$1,250.50". Pure. */
export function rentDollars(cents: number): string {
  return dollarsWords(cents);
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function dayOfMonth(month: string, day: number): string {
  return `${month.slice(0, 8)}${String(day).padStart(2, "0")}`;
}

/** The stable key of one notice. Pure. */
export function lateRentKey(orgId: string, tenancyId: string, month: string, stage: LateRentStage): string {
  return `late-rent:${orgId}:${tenancyId}:${month}:${stage}`;
}

/** Today's date and hour in Toronto. Pure. */
export function torontoNow(ms: number): { today: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { today: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

/** The Toronto day of a stored timestamp, or null. Pure. */
export function torontoDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? torontoNow(ms).today : null;
}

const OPEN = new Set(["late", "part", "returned", "settling"]);
const near = (a: number, b: number) => a > 0 && b > 0 && Math.abs(a - b) <= LATE_RENT_AMOUNT_SLACK_CENTS;

export type LateRentBankCredit = { amountCents: number; postedOn: string | null };
/** One ledger row, any month, for the carry forward and the "ever recorded here" check. */
export type LateRentHistoryRow = { tenancyId: string; periodMonth: string | null; amountCents: number; /** When the row was entered (rent_payments.created_at). */ createdAt?: string | null };
/** One returned payment a person entered, any month. */
export type LateRentReturnRow = { tenancyId: string; incurredOn: string | null };

/**
 * Money recorded above the rent in earlier months that has not been used up
 * by a later month. Built to under-count, never to over-count:
 *  - the month a lease began is left out (first and last month's rent are
 *    often recorded together there);
 *  - a month with a returned payment, or the month before one, gives no
 *    credit (the bounced payment and its replacement are both on the ledger);
 *  - nothing is carried across a rent change: months before the date of the
 *    last change are left out, and the same amount above the rent two months
 *    running is read as an older rent, not as money paid ahead.
 * Pure.
 */
export function carriedForward(
  line: Pick<WhoPaidLine, "tenancyId" | "rentCents" | "startDate"> & { rentChangedOn?: string | null },
  month: string,
  history: readonly LateRentHistoryRow[],
  returns: readonly LateRentReturnRow[] = [],
): number {
  const rent = line.rentCents ?? 0;
  if (!(rent > 0)) return 0;
  const startMonth = line.startDate ? `${line.startDate.slice(0, 7)}-01` : null;
  const changedMonth = line.rentChangedOn ? `${line.rentChangedOn.slice(0, 7)}-01` : null;
  const returnMonths = new Set(returns.filter((r) => r.tenancyId === line.tenancyId && !!r.incurredOn).map((r) => (r.incurredOn as string).slice(0, 7)));
  let credit = 0;
  let paidBefore: number | null = null;
  for (let back = LATE_RENT_CARRY_MONTHS; back >= 1; back--) {
    const m = shiftMonth(month, -back);
    if (startMonth && m <= startMonth) continue;
    if (changedMonth && m < changedMonth) continue;
    let paid = history.filter((h) => h.tenancyId === line.tenancyId && (h.periodMonth ?? "").slice(0, 7) === m.slice(0, 7)).reduce((s, h) => s + Math.max(0, h.amountCents), 0);
    if (returnMonths.has(m.slice(0, 7)) || returnMonths.has(shiftMonth(m, 1).slice(0, 7))) paid = Math.min(paid, rent);
    if (paid > rent && paid === paidBefore) {
      // The same amount above today's rent, two months running: the rent was different then.
      credit = 0;
    } else {
      credit = Math.max(0, credit + paid - rent);
    }
    paidBefore = paid;
  }
  return credit;
}

/** Why the amount on this lease may be wrong, one plain sentence each. Pure. */
function unknownsFor(
  line: WhoPaidLine,
  picture: WhoPaid,
  previous: WhoPaid | null,
  lastMonthOwing: number,
  bankCredits: readonly LateRentBankCredit[],
  carried: number | null,
): string[] {
  const out: string[] = [];
  const open = picture.lines.filter((l) => OPEN.has(l.status));
  const owing = line.owingCents;
  const rent = line.rentCents ?? 0;
  // What a payment for this lease could look like: the balance, the full rent,
  // this month and last month together, or this lease and another in one payment.
  const alone = [owing, rent, lastMonthOwing > 0 ? owing + lastMonthOwing : 0, rent * 2];
  const pairWith = (otherId: string | null) =>
    open.filter((o) => o.tenancyId !== line.tenancyId && (otherId == null || o.tenancyId === otherId)).map((o) => owing + o.owingCents);
  const heldTotal = picture.waiting
    .filter((w) => w.suggestedTenancyId == null && w.amountCents > 0 && w.amountCents <= owing + LATE_RENT_AMOUNT_SLACK_CENTS)
    .reduce((s, w) => s + w.amountCents, 0);
  for (const w of picture.waiting) {
    const mine = w.suggestedTenancyId === line.tenancyId;
    const other = w.suggestedTenancyId != null && !mine;
    // A held e-Transfer that is not suggested for another lease may be part of
    // this rent when it is at least half the balance and no bigger than it
    // (two halves, or a payment a few dollars short), or when the held
    // amounts together come to the balance. A small unrelated amount far
    // below the balance never holds a lease.
    const fits = w.amountCents > 0 && w.amountCents <= owing + LATE_RENT_AMOUNT_SLACK_CENTS;
    const hit =
      mine ||
      (other
        ? pairWith(w.suggestedTenancyId).some((t) => near(w.amountCents, t))
        : (fits && (w.amountCents * 2 + LATE_RENT_AMOUNT_SLACK_CENTS >= owing || near(heldTotal, owing))) || [...alone, ...pairWith(null)].some((t) => near(w.amountCents, t)));
    // The sender is not named: they may be nobody on this lease.
    if (hit) out.push(`An e-Transfer of ${rentDollars(w.amountCents)} is waiting for you. It may be this rent.`);
  }
  for (const c of bankCredits) {
    if ([...alone, ...pairWith(null)].some((t) => near(c.amountCents, t))) {
      out.push(`A bank deposit of ${rentDollars(c.amountCents)} is not reviewed yet. It may be this rent.`);
    }
  }
  const loose = picture.unassigned.find((u) => u.tenancyId === line.tenancyId);
  if (loose) out.push(`${rentDollars(loose.amountCents)} came in this month with no month set. It may be this rent.`);
  // A payment received in the last days of last month and filed to last
  // month may be this month's rent (a bank match files by the posting month).
  if (line.paidCents === 0) {
    const lateDay = `${shiftMonth(picture.month, -1).slice(0, 8)}${LATE_RENT_MONTH_END_FROM_DAY}`;
    const beforeLine = previous?.lines.find((l) => l.tenancyId === line.tenancyId);
    for (const p of beforeLine?.payments ?? []) {
      if (p.paidOn && p.paidOn >= lateDay && p.paidOn < picture.month) {
        out.push(`A payment dated ${shortDay(p.paidOn)} is recorded for last month. It may be this rent.`);
      }
    }
  }
  const looseBefore = previous?.unassigned.find((u) => u.tenancyId === line.tenancyId);
  if (looseBefore) out.push(`${rentDollars(looseBefore.amountCents)} came in last month with no month set. It may be this rent.`);
  if (carried != null) {
    if (carried > 0) out.push(`Earlier months show ${rentDollars(carried)} more than the rent. It may cover part of this month.`);
  } else {
    const before = previous?.lines.find((l) => l.tenancyId === line.tenancyId);
    if (before && before.overCents > 0) out.push(`Last month shows ${rentDollars(before.overCents)} more than the rent. It may cover this month.`);
  }
  for (const o of picture.lines) {
    if (o.tenancyId !== line.tenancyId && o.overCents > 0 && near(o.overCents, owing)) {
      out.push(`Another lease shows ${rentDollars(o.overCents)} more than its rent. It may belong here.`);
    }
  }
  for (const r of line.unknownReturns) out.push(returnUnknownWords(r));
  return [...new Set(out)];
}

function returnUnknownWords(r: { incurredOn: string | null }): string {
  return `The bank sent a payment back${r.incurredOn ? ` on ${shortDay(r.incurredOn)}` : ""}. It may be for last month.`;
}

/**
 * The decision for every lease in the picture. `today` is the Toronto day.
 * `marks` are this account's stored marks (any month). `history` is the
 * account's ledger (any month): with it, a lease that never had a payment
 * recorded here gets no notice, and a prepayment is carried forward. Without
 * it the weaker rule applies (this month and last month both empty).
 * `sending` false means no notice can go out, so the words promise none. Pure.
 */
export function decideLateRent(input: {
  orgId?: string;
  picture: WhoPaid;
  previous?: WhoPaid | null;
  today: string;
  settings: LateRentSettings;
  marks: readonly LateRentMark[];
  bankCredits?: readonly LateRentBankCredit[];
  history?: readonly LateRentHistoryRow[] | null;
  /** Returned payments a person entered, any month. Used so a bounced payment is not carried forward. */
  returnHistory?: readonly LateRentReturnRow[];
  sending?: boolean;
}): LateRentDecision[] {
  const { picture, today } = input;
  const settings = cleanLateRentSettings({
    late_rent_enabled: input.settings.enabled,
    late_rent_first_day: input.settings.firstDay,
    late_rent_second_after_days: input.settings.secondAfterDays,
  });
  const previous = input.previous ?? null;
  const history = input.history ?? null;
  const sending = input.sending !== false;
  const month = picture.month;
  const nextMonth = shiftMonth(month, 1);
  const lastMonth = shiftMonth(month, -1);
  const firstOn = dayOfMonth(month, settings.firstDay);
  // An unknown holds a notice back until here, then the notice goes out and
  // names it. Never past the last day of the month: a wait must end in a notice.
  const monthEnd = addDays(nextMonth, -1);
  const cap = (day: string) => (day > monthEnd ? monthEnd : day);
  const holdUntil = cap(addDays(firstOn, settings.secondAfterDays));
  const out: LateRentDecision[] = [];

  for (const line of picture.lines) {
    const mine = input.marks.filter((m) => m.tenancyId === line.tenancyId && m.month === month);
    const first = mine.find((m) => m.stage === "first" && m.sentOn) ?? null;
    const second = mine.find((m) => m.stage === "second" && m.sentOn) ?? null;
    const firstSentOn = first?.sentOn ?? null;
    const secondSentOn = second?.sentOn ?? null;
    const hand = mine.find((m) => m.stage === "in_hand") ?? null;
    // A payment sent back after "I have this in hand" opens the lease again.
    const allReturns = [...line.returns, ...line.unknownReturns];
    const inHand = !!hand && !allReturns.some((r) => !!r.incurredOn && !!hand.markedOn && r.incurredOn > hand.markedOn);
    const before = previous?.lines.find((l) => l.tenancyId === line.tenancyId) ?? null;
    const beforeInHand = input.marks.some((m) => m.tenancyId === line.tenancyId && m.month === lastMonth && m.stage === "in_hand");
    // A month before monitoring began is not brought up in a notice either.
    // A month is judged for a lease only when a payment was recorded FOR that
    // month or an earlier one. A first payment filed to February says nothing
    // about January.
    const recordedBy = (m: string) =>
      !history || history.some((h) => h.tenancyId === line.tenancyId && h.amountCents > 0 && !!h.periodMonth && h.periodMonth.slice(0, 7) <= m.slice(0, 7));
    // Only a row that carries a month counts. A lease whose payments never
    // carry one is never judged; its money shows as "came in with no month set".
    // Money paid ahead that covered last month is taken off before last month is named.
    const lastMonthShort =
      before && recordedBy(lastMonth) && lastMonth >= LATE_RENT_MONITORING_SINCE && ["late", "part", "returned"].includes(before.status) && !beforeInHand ? before.owingCents : 0;
    const lastMonthOwingCents =
      lastMonthShort > 0 && history ? Math.max(0, lastMonthShort - carriedForward(line, lastMonth, history, input.returnHistory ?? [])) : lastMonthShort;
    const toldOne = (m: LateRentMark) => (m.unconfirmed ? `A notice went out on ${shortDay(m.sentOn as string)}. It was not confirmed.` : null);
    const told =
      first && second && !first.unconfirmed && !second.unconfirmed
        ? `You were told on ${shortDay(firstSentOn as string)} and ${shortDay(secondSentOn as string)}.`
        : first
          ? [toldOne(first) ?? `You were told on ${shortDay(firstSentOn as string)}.`, second ? (toldOne(second) ?? `You were told again on ${shortDay(secondSentOn as string)}.`) : null].filter(Boolean).join(" ")
          : null;
    const lastWords = lastMonthOwingCents > 0 ? `Last month still shows ${rentDollars(lastMonthOwingCents)} not recorded as paid.` : null;
    const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(" ") || null;
    const returned = line.status === "returned";
    // Only a return the bank itself reported (Rotessa, Stripe) is certain. One a person typed is not.
    const returnedByBank = line.returns.some((r) => !r.byHand);

    const d = (action: LateRentAction, reason: LateRentReason, words: string | null, more: Partial<LateRentDecision> = {}): LateRentDecision => ({
      tenancyId: line.tenancyId,
      label: line.label,
      month,
      action,
      reason,
      stage: null,
      key: null,
      rentCents: line.rentCents,
      paidCents: line.paidCents,
      owingCents: line.owingCents,
      owingMaxCents: line.owingMaxCents,
      lastMonthOwingCents,
      returned,
      returnedByBank: returned && returnedByBank,
      returnUnclear: line.status === "return_unclear",
      unsure: false,
      unknowns: [],
      firstSentOn,
      secondSentOn,
      words,
      ...more,
    });

    // A read behind either picture failed: judge nothing, send nothing.
    if (picture.failed || previous?.failed) {
      out.push(d("none", "not_read", "Some records did not load, so this lease was not checked.", { lastMonthOwingCents: 0, unsure: true, unknowns: ["Some records did not load."] }));
      continue;
    }
    if (line.status === "outside") {
      out.push(d("stop", "outside", "No late rent notices are sent for this lease.", { lastMonthOwingCents: 0 }));
      continue;
    }
    // The last month, covered by the deposit on file: settled, never a notice.
    if (line.status === "deposit") {
      out.push(d("stop", "deposit", join(told, lastWords)));
      continue;
    }
    if (line.status === "paid") {
      out.push(d("stop", "paid", join(told, lastWords)));
      continue;
    }
    // An active lease whose move-out date has passed: a question for the
    // landlord (the line asks it), never a notice.
    // Who paid already found nothing recorded for this month or any earlier one.
    if (line.status === "not_recorded") {
      out.push(d("none", "not_recorded_here", "Rent is not being recorded here.", { lastMonthOwingCents: 0, unsure: true, unknowns: ["No rent has been recorded for this lease."] }));
      continue;
    }
    if (line.status === "move_out_passed") {
      out.push(d("none", "move_out_passed", null, { unsure: true, unknowns: ["The move-out date on this lease has passed."] }));
      continue;
    }
    if (inHand) {
      out.push(d("stop", "in_hand", join("You said you have this in hand.", "No more notices are sent this month.")));
      continue;
    }
    if (!settings.enabled) {
      // The page says once, above the list, that notices are off and how to turn them on.
      out.push(d("none", "off", told));
      continue;
    }
    // A month that began before monitoring did is never judged.
    if (month < LATE_RENT_MONITORING_SINCE) {
      out.push(d("none", "before_monitoring", told, { lastMonthOwingCents: 0 }));
      continue;
    }
    if (line.status === "no_rent") {
      out.push(d("none", "no_rent", "This lease has no rent amount, so it cannot be checked.", { unsure: true, unknowns: ["The rent amount for this lease is not known."] }));
      continue;
    }
    if (today >= nextMonth) {
      out.push(d("none", "past_month", told));
      continue;
    }
    if (line.status === "due" || today <= month) {
      out.push(d("none", "not_due", null));
      continue;
    }
    // The last month of a lease: a rent deposit may cover it, or the amount
    // may be for part of the month. Never called late here.
    if (line.lastMonth) {
      const unknown =
        line.depositCents > 0
          ? "This lease ends this month. The amount may be for part of the month."
          : "This lease ends this month. A last month rent deposit may cover it.";
      out.push(d("none", "ending", join(unknown, "No notice is sent."), { unsure: true, unknowns: [unknown] }));
      continue;
    }
    // A lease that began this month: first rent is most often paid at signing.
    if (line.startDate && line.startDate >= month && line.startDate < nextMonth) {
      out.push(d("wait", "started", join("This lease began this month.", "First rent is often paid at signing.", "No notice is sent this month."), { unsure: true }));
      continue;
    }
    // A bank debit may still be settling. Part paid waits too: the rest may be the debit.
    if (line.status === "settling" || (line.settleUntil && today <= line.settleUntil && !returned && line.status !== "return_unclear")) {
      out.push(d("wait", "settling", join("A bank debit may still be settling.", "No notice is sent while it settles.")));
      continue;
    }

    // Rent that is not being recorded here at all is not late rent. With the
    // ledger to hand: no payment was ever recorded FOR this month or an earlier
    // one. Without it: this month and last month are both empty. Only a return
    // the bank itself reported bypasses this. A bank debit that is merely set
    // up does not (its first debit may be next month), and neither does a
    // return a person typed. Tradeoff, accepted: a first bank debit that never
    // arrives is not reported.
    const unclear = line.status === "return_unclear";
    const carried = history ? carriedForward(line, month, history, input.returnHistory ?? []) : null;
    const unknowns = unknownsFor(line, picture, previous, lastMonthOwingCents, input.bankCredits ?? [], carried);
    if (!allReturns.some((r) => !r.byHand)) {
      const never = history
        ? !recordedBy(month)
        : line.paidCents === 0 && (!before || before.paidCents === 0) && unknowns.length === 0;
      if (never) {
        out.push(d("none", "not_recorded_here", "Rent is not being recorded here.", { unsure: true, unknowns: ["No rent has been recorded for this lease."] }));
        continue;
      }
    }
    // The lease's first ledger row was entered today or yesterday: the
    // landlord is likely still typing its history in. One day of grace.
    const firstEntered = history
      ? history
          .filter((h) => h.tenancyId === line.tenancyId && !!h.createdAt)
          .map((h) => torontoDay(h.createdAt) ?? "")
          .filter(Boolean)
          .sort()[0]
      : undefined;
    if (firstEntered && today <= addDays(firstEntered, LATE_RENT_NEW_LEDGER_GRACE_DAYS) && !allReturns.some((r) => !r.byHand)) {
      const until = cap(addDays(firstEntered, LATE_RENT_NEW_LEDGER_GRACE_DAYS + 1));
      out.push(d("wait", "new_records", join("Rent records for this lease are new.", sending ? `No notice is sent before ${shortDay(until)}.` : null), { unsure: true }));
      continue;
    }
    // Paid ahead: earlier months hold enough to cover this one.
    if (carried != null && carried > 0 && carried + LATE_RENT_AMOUNT_SLACK_CENTS >= line.owingCents && !returned && !unclear) {
      const why = `Earlier months show ${rentDollars(carried)} more than the rent. It likely covers this month.`;
      out.push(d("none", "carried", join(why, "No notice is sent."), { unsure: true, unknowns: [why] }));
      continue;
    }
    const unsure = unknowns.length > 0;
    // A returned payment that may be last month's waits at most 7 days from
    // the day it came back. Any other unknown waits until holdUntil.
    const returnDay = line.unknownReturns.map((r) => r.incurredOn ?? "").sort().pop() || null;
    const returnUntil = returnDay ? cap(addDays(returnDay, LATE_RENT_RETURN_WAIT_DAYS)) : null;
    // Two returns on one day read as one sentence, so count the sentences, not the rows.
    const onlyReturn = unknowns.length === new Set(line.unknownReturns.map(returnUnknownWords)).size;
    const waitUntil = returnUntil && (onlyReturn || returnUntil > holdUntil) ? returnUntil : holdUntil;
    if (today < firstOn) {
      // S882k: with something still unknown the notice waits past the first day, so name that day.
      const toldOn = unsure && waitUntil > firstOn ? waitUntil : firstOn;
      out.push(d("none", "before_first_day", sending ? `You are told on ${shortDay(toldOn)} if rent is still not recorded.` : null));
      continue;
    }

    if (unsure && today < waitUntil) {
      out.push(
        d("wait", unclear ? "return_unclear" : "holding", join(...unknowns, sending ? `No notice is sent before ${shortDay(waitUntil)}.` : null), { unsure, unknowns }),
      );
      continue;
    }
    if (!firstSentOn) {
      out.push(
        d("tell", "first_due", join(...unknowns, sending ? "A notice is on its way to you." : null), {
          stage: "first",
          key: lateRentKey(input.orgId ?? "", line.tenancyId, month, "first"),
          unsure,
          unknowns,
        }),
      );
      continue;
    }
    if (secondSentOn) {
      out.push(d("none", "told_twice", join(told, "No more notices are sent this month."), { unsure, unknowns }));
      continue;
    }
    const secondOn = addDays(firstSentOn, settings.secondAfterDays);
    if (today >= secondOn) {
      out.push(
        d("remind", "second_due", join(told, sending ? "A reminder is on its way to you." : null), {
          stage: "second",
          key: lateRentKey(input.orgId ?? "", line.tenancyId, month, "second"),
          unsure,
          unknowns,
        }),
      );
      continue;
    }
    out.push(
      d(
        "none",
        "told_first",
        join(told, sending && secondOn < nextMonth ? `A reminder follows on ${shortDay(secondOn)} if rent is still not recorded.` : null),
        { unsure, unknowns },
      ),
    );
  }
  return out;
}

/** May a notice go out at this Toronto hour? Pure. */
export function inLateRentSendWindow(hour: number): boolean {
  return hour >= LATE_RENT_SEND_FROM_HOUR && hour < LATE_RENT_SEND_UNTIL_HOUR;
}

export type LateRentPlan = { send: LateRentDecision[]; why: "send" | "nothing_due" | "quiet_hours" | "already_sent_today" | "off" };

/**
 * What one run may send for one account: every lease that is due, in one
 * message, and never a second message on the same day. Pure.
 */
export function planLateRentRun(input: {
  decisions: readonly LateRentDecision[];
  marks: readonly LateRentMark[];
  settings: LateRentSettings;
  today: string;
  hour: number;
}): LateRentPlan {
  if (!input.settings.enabled) return { send: [], why: "off" };
  const due = input.decisions.filter((x) => (x.action === "tell" || x.action === "remind") && x.stage && x.key);
  if (due.length === 0) return { send: [], why: "nothing_due" };
  if (!inLateRentSendWindow(input.hour)) return { send: [], why: "quiet_hours" };
  if (input.marks.some((m) => m.stage !== "in_hand" && m.sentOn === input.today)) return { send: [], why: "already_sent_today" };
  return { send: [...due].sort((a, b) => a.tenancyId.localeCompare(b.tenancyId)), why: "send" };
}

/** A lease label for an email line: no symbols. Pure. */
function plainLabel(label: string): string {
  return label.replace(/\s*·\s*/g, ", ").replace(/\s*&\s*/g, " and ");
}

/**
 * One line of the notice for one lease. It says what is recorded, never that
 * rent is owed, unless the bank sent a payment back. Pure.
 */
export function lateRentLine(x: LateRentDecision): string {
  const amount = rentDollars(x.owingCents);
  const parts: string[] = [];
  if (x.returnUnclear) {
    parts.push("A payment came back. Was it this month's or last month's?");
  } else if (x.returned && x.returnedByBank) {
    parts.push(`The bank sent a payment back. ${amount} is owing.`);
  } else if (x.returned) {
    parts.push(`A payment came back. ${amount} is not recorded as paid.`);
  } else if (x.owingMaxCents > x.owingCents) {
    // A returned payment is unclear: a range, never one figure stated as fact.
    parts.push(`${rentDollars(x.paidCents)} is recorded. ${amount} to ${rentDollars(x.owingMaxCents)} may be unpaid.`);
  } else if (x.paidCents > 0) {
    parts.push(`${rentDollars(x.paidCents)} came in. ${amount} is not recorded as paid.`);
  } else {
    parts.push(`${amount} is not recorded as paid.`);
  }
  parts.push(...x.unknowns);
  if (x.lastMonthOwingCents > 0) parts.push(`Last month also shows ${rentDollars(x.lastMonthOwingCents)} not recorded as paid.`);
  return `${plainLabel(x.label)}: ${parts.join(" ")}`;
}

/** The one message to the landlord for an account. Lists every lease that is due. Pure. */
export function lateRentMessage(input: { month: string; items: readonly LateRentDecision[] }): {
  subject: string;
  body: string;
  actionLabel: string;
  path: string;
} {
  const first = input.items.filter((x) => x.stage === "first");
  const second = input.items.filter((x) => x.stage === "second");
  const n = input.items.length;
  const onlyReminders = first.length === 0 && second.length > 0;
  const lead = onlyReminders ? "Reminder: rent still not recorded in full" : "Rent not recorded in full";
  const subject = n === 1 ? `${lead}: ${plainLabel(input.items[0].label)}` : `${lead} for ${n} leases`;
  const line = (x: LateRentDecision) => `- ${lateRentLine(x)}`;
  const blocks: string[] = [`Vacantless shows rent not recorded in full for ${monthWords(input.month)}.`];
  if (first.length > 0) blocks.push(first.map(line).join("\n"));
  if (second.length > 0) blocks.push(["Still not recorded in full after your first notice:", ...second.map(line)].join("\n"));
  blocks.push("Vacantless only counts payments recorded in your account. Were you paid another way? Record it on Who paid.");
  blocks.push("To stop notices for a lease, press I have this in hand. That stops them for this month only.");
  blocks.push("Do you collect a rent outside Vacantless? Mark that lease on Who paid.");
  blocks.push("Vacantless has not contacted your tenants.");
  return { subject, body: blocks.join("\n\n"), actionLabel: "Open Who paid", path: `/dashboard/rent/who-paid?month=${input.month.slice(0, 7)}` };
}
