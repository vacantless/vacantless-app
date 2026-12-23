// Pure N4 (Notice to End a Tenancy Early for Non-payment of Rent) domain logic —
// no I/O, unit-tested in isolation. Slice A: the arrears derive (from the tenancy
// rent + the rent_payments ledger, with an operator override) and the minimum
// termination date. The official gov-form PDF fill + the operator serve flow are
// Slices B/C (behind the legal-verify gate).
//
// LEGAL NOTE: these are the app's COMPUTED SUGGESTIONS for the operator to review,
// not legal advice. An N4 is VOID if it overstates the arrears or gives too little
// notice, so the derive surfaces (but does NOT auto-apply) payments it can't
// confidently attribute and exposes a tenant-protective LOWER bound
// (conservativeOwingCents) next to the raw computed UPPER bound; the operator
// confirms/overrides every figure before any serve. The exact
// minimum-notice + deemed-service rules and the current LTB form revision must
// pass the legal-verify gate (N-FORM-LIBRARY-DESIGN-2026-07-12.md, section 6)
// before serve-on-behalf is enabled.

import {
  formatPeriodMonth,
  normalizePeriodMonth,
  type PaymentRow,
} from "./payments";
import { torontoDayOf } from "./toronto-month";

export type RentPeriodUnit =
  | "daily"
  | "weekly"
  | "bi_weekly"
  | "monthly"
  | "yearly";

// --- dates (pure, tz-safe: parse YYYY-MM-DD as a civil date, no local Date) ---

function parseYmd(iso: string): { y: number; m: number; d: number } {
  const match = (iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new Error(`n4: invalid date "${iso}"`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** Add whole days to a YYYY-MM-DD civil date. Returns YYYY-MM-DD. */
export function addDaysISO(iso: string, days: number): string {
  const { y, m, d } = parseYmd(iso);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Last calendar day of the month that `iso` (any YYYY-MM-DD) falls in, as YYYY-MM-DD. */
export function endOfMonthISO(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec((iso ?? "").trim());
  if (!m) throw new Error(`n4: invalid month "${iso}"`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return `${m[1]}-${m[2]}-${String(lastDay).padStart(2, "0")}`;
}

/**
 * The day the 7-day N4 rule began. Read from the primary sources on 2026-12-22
 * and again on 2026-12-23:
 *   - Residential Tenancies Act, 2006, s. 59 (1), as replaced by S.O. 2025,
 *     c. 14, Sched. 12, s. 4 (https://www.ontario.ca/laws/statute/06r17, the
 *     consolidation that begins September 21, 2026): one rule for every
 *     tenancy, the 7th day after the notice is given.
 *   - The version in force July 1 to September 20, 2026 (same page, v52): the
 *     7th day for a daily or weekly tenancy, the 14th day in all other cases.
 *   - O. Reg. 308/26, s. 1 (https://www.ontario.ca/laws/regulation/260308, in
 *     force September 21, 2026): a notice under s. 59 must be in version 1 of
 *     the Board's N4. So a notice given on or after that day must use the
 *     2026/09 form. The Board's November 30, 2026 cutoff for older versions
 *     names other forms (N5, N6, N8, N12, N13, L1, L2, L9, L10, T5), not the N4.
 *   - The Board's operational update of September 21, 2026 and its N4
 *     instructions updated that day (tribunalsontario.ca): the 7 days apply to
 *     notices GIVEN on or after September 21, 2026, the day the notice is
 *     given is not counted, and the earliest day to give an N4 is the day
 *     after the rent was due (rent due March 1: March 2).
 * The date that decides is the day the notice is given. For mail that is the
 * deemed day, the fifth day after mailing (RTA s. 191 (3)).
 */
export const N4_SEVEN_DAY_RULE_FROM = "2026-09-21";

/** Today's calendar day in Toronto (YYYY-MM-DD). Ontario notices run on Ontario days. */
export function n4TodayToronto(now: Date = new Date()): string {
  return torontoDayOf(now.toISOString()) ?? now.toISOString().slice(0, 10);
}

/**
 * Minimum notice for an N4, in days after the day the notice is given (that
 * day itself is not counted). Given before 2026-09-21: 7 days for a daily or
 * weekly tenancy, else 14 (bi-weekly fell under "all other cases"). Given on
 * or after 2026-09-21: 7 days for every tenancy. `givenDateISO` is the day the
 * notice is given, which for mail or courier is the deemed day, not the day it
 * was sent. With no date, today in Toronto is used, never the server's UTC day.
 */
export function minN4NoticeDays(unit: RentPeriodUnit, givenDateISO?: string): 7 | 14 {
  const given = givenDateISO ?? n4TodayToronto();
  if (given >= N4_SEVEN_DAY_RULE_FROM) return 7;
  return unit === "daily" || unit === "weekly" ? 7 : 14;
}

/**
 * Earliest LAWFUL N4 termination date = service date + the minimum notice days.
 * (Unlike a no-fault notice, an N4's termination date need NOT fall on the last
 * day of a rental period.) Returns YYYY-MM-DD. The operator may pick a LATER date;
 * a date before this is void. `serviceDateISO` is the day the notice is GIVEN:
 * for mail or courier pass the deemed day (see n4DeemedServiceDate in
 * lib/n4-tool.ts), so the rule and the count both run from that day.
 */
export function deriveN4TerminationDate(
  serviceDateISO: string,
  unit: RentPeriodUnit,
): string {
  return addDaysISO(serviceDateISO, minN4NoticeDays(unit, serviceDateISO));
}

/**
 * S884k: the termination date to print. The law sets the EARLIEST date; the
 * landlord may choose a later one (RTA s. 59 (1): "not earlier than"). A
 * chosen date before the minimum is refused, never moved. Pure.
 */
export function resolveN4TerminationDate(
  givenDateISO: string,
  unit: RentPeriodUnit,
  chosenISO?: string | null,
): { terminationDateISO: string; minimumISO: string; problem: "bad_date" | "before_minimum" | null } {
  const minimumISO = deriveN4TerminationDate(givenDateISO, unit);
  if (chosenISO == null || chosenISO === "") return { terminationDateISO: minimumISO, minimumISO, problem: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(chosenISO)) return { terminationDateISO: minimumISO, minimumISO, problem: "bad_date" };
  if (chosenISO < minimumISO) return { terminationDateISO: minimumISO, minimumISO, problem: "before_minimum" };
  return { terminationDateISO: chosenISO, minimumISO, problem: null };
}

/**
 * S884k: the last day a notice with this termination date can be given and
 * still leave the minimum days. The same count n4HandServiceProblem checks. Pure.
 */
export function n4LastDayToGive(terminationDateISO: string, unit: RentPeriodUnit): string {
  const sevenBefore = addDaysISO(terminationDateISO, -7);
  return minN4NoticeDays(unit, sevenBefore) === 7 ? sevenBefore : addDaysISO(terminationDateISO, -14);
}

/**
 * S884k: the last rent period (YYYY-MM-01) an N4 given on `givenDateISO` may
 * claim, for rent due on the 1st (the only due day Vacantless stores). Rent is
 * not late until the day after it is due, and the Board's N4 instructions put
 * the earliest giving day on that next day. So a notice given on the 1st may
 * not claim that month; from the 2nd on it may. Same rule as the free tool's
 * lastOwingMonth (lib/n4-tool.ts). Pure.
 */
export function n4LastClaimablePeriod(givenDateISO: string): string {
  const { y, m, d } = parseYmd(givenDateISO);
  if (d > 1) return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${String(py).padStart(4, "0")}-${String(pm).padStart(2, "0")}-01`;
}

/**
 * S884k: true when a rent due date (a 1st of a month) falls on or after
 * `earlyISO` and before `lateISO`. Rent counted for a notice dated `lateISO`
 * would then include rent that was not yet late on `earlyISO`. Pure.
 */
export function rentDueDateBetween(earlyISO: string, lateISO: string): boolean {
  if (earlyISO >= lateISO) return false;
  const { y, m, d } = parseYmd(earlyISO);
  // The first 1st on or after earlyISO.
  let fy = y;
  let fm = m;
  if (d > 1) {
    fm += 1;
    if (fm > 12) {
      fm = 1;
      fy += 1;
    }
  }
  const first = `${String(fy).padStart(4, "0")}-${String(fm).padStart(2, "0")}-01`;
  return first < lateISO;
}

// --- days the Board counts as holidays (courier service) ----------------------

function weekdayOf(iso: string): number {
  const { y, m, d } = parseYmd(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function nthMonday(year: number, month: number, nth: number): string {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const shift = (8 - weekdayOf(first)) % 7; // days to the first Monday
  return addDaysISO(first, shift + 7 * (nth - 1));
}

/** Easter Sunday (Gregorian), by the anonymous algorithm. */
function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const mm = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * mm + 114) / 31);
  const day = ((h + l - 7 * mm + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const LTB_HOLIDAY_YEARS = new Map<number, Set<string>>();

/**
 * S884k: the weekdays in `year` treated as days the Board's offices are closed.
 *
 * The Board's Rules of Procedure (Rule 1.1, updated September 21, 2026) define
 * a holiday as any Saturday, Sunday "or other day on which the LTB's offices
 * are closed". The Board publishes no list of those days in its Rules, so this
 * is the widest list that could be supported, on purpose:
 *   (a) every day in the Legislation Act, 2006, s. 88 (2)
 *       (https://www.ontario.ca/laws/statute/06l21, read 2026-12-23): New
 *       Year's Day, Family Day, Good Friday, Easter Monday, Victoria Day,
 *       Canada Day, Labour Day, Thanksgiving Day, Remembrance Day, Christmas
 *       Day and Boxing Day, with s. 88 (3) to (5): the Monday after a Sunday
 *       New Year's Day, July 2 when July 1 is a Sunday, and the Monday or
 *       Tuesday after a weekend Christmas Day;
 *   (b) CAUTIOUS ADDITIONS, not statutory and NOT proven for the Board: the
 *       Civic Holiday (first Monday of August); September 30, the National
 *       Day for Truth and Reconciliation (not in the Legislation Act list;
 *       whether the Board closes that day was not proven); and the next free
 *       weekday when New Year's Day, Canada Day, September 30, Remembrance
 *       Day, Christmas Day or Boxing Day falls on a weekend. Each is counted
 *       as closed because leaving one out errs EARLIER, the unsafe way, and
 *       counting one errs later.
 * STATUTORY entries are the ones in (a). Everything in (b) is caution.
 * Family Day's date (third Monday of February) is set outside that Act and
 * was not re-read. A day in this list that the Board in fact works moves a
 * courier date one day later, which costs the landlord a day and keeps the
 * notice valid. A day the Board is closed that is NOT in this list (a
 * proclaimed day, a closure for weather) would leave the date one day short.
 * That limit is stated in the release report; the tool cannot know such days. Saturdays and Sundays are handled
 * by isLtbHoliday. Pure.
 */
export function ltbClosedWeekdays(year: number): Set<string> {
  const cached = LTB_HOLIDAY_YEARS.get(year);
  if (cached) return cached;
  const out = new Set<string>();
  const y = String(year).padStart(4, "0");
  const isWeekend = (iso: string) => weekdayOf(iso) === 0 || weekdayOf(iso) === 6;
  const fixed = (iso: string) => {
    out.add(iso);
    // (b): the next free weekday in lieu, when the day falls on a weekend.
    if (isWeekend(iso)) {
      let lieu = iso;
      while (isWeekend(lieu) || out.has(lieu)) lieu = addDaysISO(lieu, 1);
      out.add(lieu);
    }
  };
  fixed(`${y}-01-01`);
  out.add(nthMonday(year, 2, 3)); // Family Day
  const easter = easterSunday(year);
  out.add(addDaysISO(easter, -2)); // Good Friday
  out.add(addDaysISO(easter, 1)); // Easter Monday
  // Victoria Day: the Monday before May 25.
  const may25 = `${y}-05-25`;
  out.add(addDaysISO(may25, -(((weekdayOf(may25) + 6) % 7) || 7)));
  fixed(`${y}-07-01`);
  out.add(nthMonday(year, 8, 1)); // Civic Holiday, see (b)
  out.add(nthMonday(year, 9, 1)); // Labour Day
  fixed(`${y}-09-30`); // National Day for Truth and Reconciliation, see (b): cautious, unproven
  out.add(nthMonday(year, 10, 2)); // Thanksgiving Day
  fixed(`${y}-11-11`);
  fixed(`${y}-12-25`);
  fixed(`${y}-12-26`);
  // s. 88 (5): a Sunday Christmas Day makes the Tuesday a holiday too. The
  // in-lieu rule above already lands Boxing Day's day there; keep it explicit.
  if (weekdayOf(`${y}-12-25`) === 0) out.add(`${y}-12-27`);
  LTB_HOLIDAY_YEARS.set(year, out);
  return out;
}

/** S884k: a Saturday, a Sunday, or a day in ltbClosedWeekdays. Pure. */
export function isLtbHoliday(iso: string): boolean {
  const wd = weekdayOf(iso);
  if (wd === 0 || wd === 6) return true;
  const year = Number(iso.slice(0, 4));
  // A January in-lieu day belongs to the year it falls in; the December ones
  // can spill into the first days of January only through New Year's own rule.
  return ltbClosedWeekdays(year).has(iso);
}

/**
 * S884k: the day a document sent by courier counts as given: the day after it
 * went to the courier, or the next day that is not a holiday (the Board's Rule
 * 3.9). Used by every notice tool, not only the N4. Pure.
 */
export function ltbCourierDeemedDate(sentISO: string): string {
  let day = addDaysISO(sentISO, 1);
  while (isLtbHoliday(day)) day = addDaysISO(day, 1);
  return day;
}

// --- arrears ledger ---------------------------------------------------------

export type N4PeriodRow = {
  period: string; // 'YYYY-MM-01'
  label: string; // 'June 2026'
  fromISO: string; // period first day (YYYY-MM-01)
  toISO: string; // period last day (YYYY-MM-<end>)
  chargedCents: number;
  paidCents: number;
  owingCents: number; // charged - paid (negative = that period was overpaid)
};

export type N4Arrears = {
  rows: N4PeriodRow[];
  totalChargedCents: number;
  totalPaidCents: number; // paid tagged to periods IN the window
  computedOwingCents: number; // max(0, totalCharged - totalPaid) — UPPER bound: credits nothing unattributed
  unassignedPaidCents: number; // payments with no period_month — surfaced, NOT applied to computedOwingCents
  outOfWindowPaidCents: number; // payments tagged outside the window — surfaced, NOT applied to computedOwingCents
  conservativeOwingCents: number; // tenant-protective LOWER bound: computedOwing minus every unattributed credit
  hasUnresolvedCredits: boolean; // unassigned/out-of-window payments exist -> operator must resolve before a default serve
};

/**
 * Enumerate monthly period keys ['YYYY-MM-01', ...] from `firstISO`..`lastISO`
 * inclusive (both normalized to the first of their month). Empty if either is
 * unparseable or first > last. Guarded at 1200 months (100 years) against runaway.
 */
export function monthlyPeriodKeys(firstISO: string, lastISO: string): string[] {
  const first = normalizePeriodMonth(firstISO);
  const last = normalizePeriodMonth(lastISO);
  if (!first || !last || first > last) return [];
  const keys: string[] = [];
  let y = Number(first.slice(0, 4));
  let m = Number(first.slice(5, 7));
  const endY = Number(last.slice(0, 4));
  const endM = Number(last.slice(5, 7));
  let guard = 0;
  while ((y < endY || (y === endY && m <= endM)) && guard < 1200) {
    keys.push(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  return keys;
}

/**
 * S750: the first-month charge when the tenancy starts after the 1st and no
 * explicit first rent period was set. Returns null when the full month applies.
 * Calendar method: rent x days from the start date to month end / days in that
 * month, rounded down to the cent (tenant-protective). Pure.
 */
export function firstMonthProration(
  rentCents: number,
  startDateISO: string,
  firstPeriodISO?: string | null,
): { period: string; fromISO: string; chargedCents: number } | null {
  if (firstPeriodISO) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((startDateISO ?? "").trim());
  if (!m) return null;
  const day = Number(m[3]);
  if (day <= 1) return null;
  const monthEnd = endOfMonthISO(startDateISO);
  const daysInMonth = Number(monthEnd.slice(8, 10));
  if (day > daysInMonth) return null;
  const days = daysInMonth - day + 1;
  const rent = Math.max(0, Math.round(rentCents || 0));
  return {
    period: `${m[1]}-${m[2]}-01`,
    fromISO: `${m[1]}-${m[2]}-${m[3]}`,
    chargedCents: Math.floor((rent * days) / daysInMonth),
  };
}

/**
 * Derive an N4 arrears ledger from the tenancy rent + the payment records. Builds
 * one row per monthly period from the anchor (firstPeriodISO ?? tenancy start)
 * through the period containing `asOfISO` (the notice date), charging `rentCents`
 * each and crediting payments tagged to that exact period. Payments with no
 * period, or tagged outside the window, are summed separately and NOT applied to
 * `computedOwingCents` — they are surfaced (unassigned/outOfWindow totals + the
 * `hasUnresolvedCredits` flag) for the operator to resolve via the override.
 *
 * IMPORTANT: `computedOwingCents` is the UPPER bound and CAN overstate real
 * arrears when a genuine payment is unassigned or tagged out of window. Use
 * `conservativeOwingCents` (the tenant-protective LOWER bound crediting every
 * unattributed payment) as the safe default, and force the operator to resolve
 * credits when `hasUnresolvedCredits` is true before generating/serving an N4
 * (an overstated N4 is void).
 */
export function deriveN4Arrears(input: {
  rentCents: number;
  startDateISO: string;
  asOfISO: string;
  payments: PaymentRow[];
  firstPeriodISO?: string | null;
}): N4Arrears {
  const rent = Math.max(0, Math.round(input.rentCents || 0));
  const anchorISO = input.firstPeriodISO ?? input.startDateISO;
  const windowKeys = monthlyPeriodKeys(anchorISO, input.asOfISO);
  const windowSet = new Set(windowKeys);

  const paidByPeriod = new Map<string, number>();
  let unassignedPaidCents = 0;
  let outOfWindowPaidCents = 0;
  for (const p of input.payments) {
    const amt = Math.round(p.amount_cents || 0);
    if (amt === 0) continue;
    const key = normalizePeriodMonth(p.period_month ?? undefined);
    if (!key) {
      unassignedPaidCents += amt;
      continue;
    }
    if (!windowSet.has(key)) {
      outOfWindowPaidCents += amt;
      continue;
    }
    paidByPeriod.set(key, (paidByPeriod.get(key) ?? 0) + amt);
  }

  // S750: a tenancy that starts mid-month (no explicit firstPeriodISO) owes only
  // the days it existed in that first month, not a full month from the 1st.
  // Calendar-day proration rounded DOWN, so the first row can never overstate
  // (an N4 that overstates the arrears is void). Live walk S750: a June 28
  // start was charged June 1-30 in full, $2,200 instead of about $220.
  const firstPartial = firstMonthProration(rent, input.startDateISO, input.firstPeriodISO);
  const rows: N4PeriodRow[] = windowKeys.map((period, i) => {
    const paid = paidByPeriod.get(period) ?? 0;
    const partial = i === 0 && firstPartial && firstPartial.period === period ? firstPartial : null;
    const charged = partial ? partial.chargedCents : rent;
    return {
      period,
      label: formatPeriodMonth(period),
      fromISO: partial ? partial.fromISO : period,
      toISO: endOfMonthISO(period),
      chargedCents: charged,
      paidCents: paid,
      owingCents: charged - paid,
    };
  });

  const totalChargedCents = rows.reduce((s, r) => s + r.chargedCents, 0);
  const totalPaidCents = rows.reduce((s, r) => s + r.paidCents, 0);
  const computedOwingCents = Math.max(0, totalChargedCents - totalPaidCents);
  // Tenant-protective floor: credit EVERY unattributed payment (unassigned +
  // out-of-window) against owing. This can only lower the figure, so a default
  // built from it can never overstate. The operator override still wins.
  const unresolvedCreditCents = unassignedPaidCents + outOfWindowPaidCents;
  const conservativeOwingCents = Math.max(
    0,
    computedOwingCents - unresolvedCreditCents,
  );

  return {
    rows,
    totalChargedCents,
    totalPaidCents,
    computedOwingCents,
    unassignedPaidCents,
    outOfWindowPaidCents,
    conservativeOwingCents,
    hasUnresolvedCredits: unresolvedCreditCents > 0,
  };
}

// --- S884k: what an N4 itself may claim. ONE rule. ------------------------------

export type N4RentAdjustment = { effective_date: string; rent_cents: number; created_at?: string | null };

export type N4RentHistory = {
  /** The rent in force on a day, or null when the records cannot tell. Never a guess. */
  rentOn: (dayISO: string) => number | null;
  /** The first day the records know the rent for; earlier days are unknown. Null when every day is known. */
  unknownBeforeISO: string | null;
  /** True when the newest row in the history is not the rent on file: nothing can be trusted. */
  mismatch: boolean;
  /** The first rent the records know (the rent on the first known day). Null when there is no recorded change. */
  firstKnownRentCents: number | null;
  /**
   * True when the earlier rent the landlord stated is above the first rent on
   * record. It is then NOT used: a figure that high can only raise the claim,
   * and a mistyped one ("1950 2000") would raise it without limit.
   */
  earlierTooHigh: boolean;
};

/**
 * The rent in force on each day, from what the account has recorded. Pure.
 *   - No recorded change at all: the rent on file, for every day.
 *   - Rows in tenancy_rent_adjustments: the row with the latest effective_date
 *     on or before the day (the newest row wins a tie). A day before the first
 *     row is unknown. If the newest row does not match the rent on file, the
 *     history cannot be trusted: `mismatch`, every day unknown.
 *   - No rows but a recorded last increase date: the rent on file from that
 *     date on; unknown before it.
 *   - `earlierRentCents`: the rent the landlord states for the days before the
 *     first known day. A stated fact, like the rent on file, not a guess. It
 *     does not cure a mismatch. It is refused when it is above the first rent
 *     on record (earlierTooHigh). If the rent changed more than once before
 *     that day, the LOWEST of those rents is the safe answer: a lower figure
 *     can only lower the claim.
 */
export function n4RentHistory(input: {
  currentRentCents: number;
  lastIncreaseDateISO?: string | null;
  adjustments?: N4RentAdjustment[] | null;
  earlierRentCents?: number | null;
}): N4RentHistory {
  const current = Math.max(0, Math.round(input.currentRentCents || 0));
  const rows = (input.adjustments ?? [])
    .filter((a) => /^\d{4}-\d{2}-\d{2}/.test(a.effective_date ?? "") && Math.round(a.rent_cents || 0) > 0)
    .map((a) => ({ day: a.effective_date.slice(0, 10), rent: Math.round(a.rent_cents), made: a.created_at ?? "" }))
    .sort((x, y) => (x.day === y.day ? (x.made < y.made ? -1 : x.made > y.made ? 1 : 0) : x.day < y.day ? -1 : 1));
  const lastIncrease = /^\d{4}-\d{2}-\d{2}/.test(input.lastIncreaseDateISO ?? "") ? (input.lastIncreaseDateISO as string).slice(0, 10) : null;
  const stated = input.earlierRentCents != null && Math.round(input.earlierRentCents) > 0 ? Math.round(input.earlierRentCents) : null;
  if (rows.length === 0 && !lastIncrease) return { rentOn: () => current, unknownBeforeISO: null, mismatch: false, firstKnownRentCents: null, earlierTooHigh: false };
  if (rows.length > 0 && rows[rows.length - 1].rent !== current) return { rentOn: () => null, unknownBeforeISO: null, mismatch: true, firstKnownRentCents: null, earlierTooHigh: false };
  const firstKnown = rows.length > 0 ? rows[0].day : (lastIncrease as string);
  const firstKnownRentCents = rows.length > 0 ? rows[0].rent : current;
  const earlierTooHigh = stated != null && stated > firstKnownRentCents;
  const earlier = earlierTooHigh ? null : stated;
  const known = (day: string): number | null => {
    if (rows.length === 0) return day >= firstKnown ? current : null;
    let found: number | null = null;
    for (const r of rows) {
      if (r.day <= day) found = r.rent;
      else break;
    }
    return found;
  };
  return {
    rentOn: (dayISO) => known(dayISO.slice(0, 10)) ?? earlier,
    unknownBeforeISO: earlier == null ? firstKnown : null,
    mismatch: false,
    firstKnownRentCents,
    earlierTooHigh,
  };
}

/** The rent-on-a-day function alone (see n4RentHistory). */
export function n4RentOn(input: {
  currentRentCents: number;
  lastIncreaseDateISO?: string | null;
  adjustments?: N4RentAdjustment[] | null;
  earlierRentCents?: number | null;
}): (dayISO: string) => number | null {
  return n4RentHistory(input).rentOn;
}

/** A payment with the day it was received, when the record has one. */
export type N4DatedPayment = PaymentRow & { paid_on?: string | null };

export type N4NoticeArrears = N4Arrears & {
  /** Periods in the count whose rent the records cannot tell (YYYY-MM-01). Non-empty blocks the notice. */
  unknownRentPeriods: string[];
  /** Rent charged for EVERY period that fell due before the day, listed or not. */
  chargedAllCents: number;
  /** ALL money received on the tenancy dated on or before the day, whatever month it was recorded for. */
  receivedCents: number;
  /** chargedAllCents - receivedCents. The claim can never be more than this. Zero or less: nothing is owing. */
  netCents: number;
};

/**
 * THE RULE for the amount on an N4 (rent due on the 1st). Pure.
 *
 *   What an N4 may claim
 *     = the rent charged for every period that fell due BEFORE the day the
 *       notice is given, each at the rent in force for it,
 *     minus ALL money received on the tenancy dated on or before that day,
 *       whatever month it was recorded for,
 *   with the money applied to the oldest period first.
 *
 * The table lists the periods that still have something owing under that
 * allocation. No special cases: a payment recorded for a later month, a
 * payment with no month and a payment recorded for a month before the lease
 * all count as money received. A payment dated after the day is not counted
 * (it has not been received yet on that day).
 *
 * Why oldest first: the Board's Interpretation Guideline 11 says payments
 * usually go to the earliest rent owing (as read by the gate review of
 * 2026-12-23, through a fetch summary). The order never changes the total.
 *
 * A first part-month is charged by the day, from the start date, and like any
 * period it counts only once its first day is before the day the notice is
 * given (Board N4 instructions: rent due March 1, the earliest day is March 2).
 * A period whose rent is unknown is listed in unknownRentPeriods.
 */
export function deriveN4NoticeArrears(input: {
  rentCents: number;
  startDateISO: string;
  /** The day the notice is given. Decides which periods have fallen due. */
  givenISO: string;
  payments: N4DatedPayment[];
  rentOn?: ((dayISO: string) => number | null) | null;
  /** Count money dated on or before this day. Defaults to givenISO. */
  moneyThroughISO?: string | null;
}): N4NoticeArrears {
  const current = Math.max(0, Math.round(input.rentCents || 0));
  const rentOn = input.rentOn ?? (() => current);
  const given = input.givenISO.slice(0, 10);
  const moneyThrough = (input.moneyThroughISO ?? given).slice(0, 10);
  const startKey = normalizePeriodMonth(input.startDateISO);
  const keys = startKey ? monthlyPeriodKeys(startKey, n4LastClaimablePeriod(given)) : [];

  const unknownRentPeriods: string[] = [];
  const all: N4PeriodRow[] = [];
  for (let i = 0; i < keys.length; i++) {
    const period = keys[i];
    const startsMidMonth = i === 0 && firstMonthProration(1, input.startDateISO, null) !== null;
    const fromISO = startsMidMonth ? input.startDateISO.slice(0, 10) : period;
    if (fromISO >= given) continue; // not late yet on the day the notice is given
    const rent = rentOn(fromISO);
    if (rent == null) unknownRentPeriods.push(period);
    const full = Math.max(0, Math.round(rent ?? 0));
    const charged = startsMidMonth ? (firstMonthProration(full, input.startDateISO, null)?.chargedCents ?? full) : full;
    all.push({ period, label: formatPeriodMonth(period), fromISO, toISO: endOfMonthISO(period), chargedCents: charged, paidCents: 0, owingCents: charged });
  }

  let receivedCents = 0;
  for (const p of input.payments) {
    const amt = Math.round(p.amount_cents || 0);
    if (amt <= 0) continue;
    const paidOn = typeof p.paid_on === "string" && /^\d{4}-\d{2}-\d{2}/.test(p.paid_on) ? p.paid_on.slice(0, 10) : null;
    if (paidOn && paidOn > moneyThrough) continue; // dated after the day: not received yet
    receivedCents += amt;
  }

  // Oldest period first.
  let left = receivedCents;
  for (const r of all) {
    const credit = Math.min(left, r.chargedCents);
    r.paidCents = credit;
    r.owingCents = r.chargedCents - credit;
    left -= credit;
  }
  const rows = all.filter((r) => r.owingCents > 0);

  const chargedAllCents = all.reduce((t, r) => t + r.chargedCents, 0);
  const netCents = chargedAllCents - receivedCents;
  const totalChargedCents = rows.reduce((t, r) => t + r.chargedCents, 0);
  const totalPaidCents = rows.reduce((t, r) => t + r.paidCents, 0);
  const owing = Math.max(0, netCents);
  return {
    rows,
    totalChargedCents,
    totalPaidCents,
    computedOwingCents: owing,
    unassignedPaidCents: 0,
    outOfWindowPaidCents: 0,
    conservativeOwingCents: owing,
    hasUnresolvedCredits: false,
    unknownRentPeriods,
    chargedAllCents,
    receivedCents,
    netCents,
  };
}

/**
 * The authoritative arrears figure for the notice: the operator override when
 * provided (a finite value >= 0), else the computed figure. The operator is
 * legally responsible for the amount on a served N4, so an explicit override
 * always wins — including overriding DOWN to settle a disputed period.
 */
export function resolveN4OwingCents(
  computedOwingCents: number,
  overrideCents?: number | null,
): number {
  if (
    overrideCents != null &&
    Number.isFinite(overrideCents) &&
    overrideCents >= 0
  ) {
    return Math.round(overrideCents);
  }
  return Math.max(0, Math.round(computedOwingCents || 0));
}

// --- form-row packing (the official N4 table has only THREE rows) ------------

export type N4FormRow = {
  fromISO: string;
  toISO: string;
  chargedCents: number;
  paidCents: number;
  owingCents: number;
};

/**
 * Pack derived monthly period rows into the <=3 rows the official N4 table holds.
 * Per the LTB N4 instructions: "if the tenant owes rent for more than three
 * rental periods, you can combine two or more rental periods in the first or
 * second row... in the last row you complete, you must show the rent charged,
 * paid and owing for the LAST rent period." So <=3 periods -> one row each; >3 ->
 * row 1 = ALL BUT the last period combined (earliest from-date .. second-last
 * to-date, summed), row 2 = the last period alone. `combined` tells the operator
 * review that summarization happened. Pure.
 */
export function packN4ArrearsRows(rows: N4PeriodRow[]): {
  formRows: N4FormRow[];
  combined: boolean;
} {
  const toForm = (r: N4PeriodRow): N4FormRow => ({
    fromISO: r.fromISO,
    toISO: r.toISO,
    chargedCents: r.chargedCents,
    paidCents: r.paidCents,
    owingCents: r.owingCents,
  });
  if (rows.length <= 3) {
    return { formRows: rows.map(toForm), combined: false };
  }
  const last = rows[rows.length - 1];
  const earlier = rows.slice(0, rows.length - 1);
  const combinedRow: N4FormRow = {
    fromISO: earlier[0].fromISO,
    toISO: earlier[earlier.length - 1].toISO,
    chargedCents: earlier.reduce((s, r) => s + r.chargedCents, 0),
    paidCents: earlier.reduce((s, r) => s + r.paidCents, 0),
    owingCents: earlier.reduce((s, r) => s + r.owingCents, 0),
  };
  return { formRows: [combinedRow, toForm(last)], combined: true };
}

/**
 * Reconcile the packed form rows to a LOWER operator total. An override may
 * only settle arrears DOWN (a disputed period): the reduction (current summed
 * owing - target) is credited against the OLDEST rows first (S750), increasing
 * paid and decreasing owing (clamped >= 0), so every row keeps charged - paid =
 * owing and the rows sum EXACTLY to the target. If target >= the current summed
 * owing the rows are returned UNCHANGED - an override ABOVE the ledger is never
 * silently padded; n4SnapshotBlocker rejects it as overstated (a void N4). Pure.
 */
export function creditN4RowsToTotal(
  rows: N4FormRow[],
  targetTotalCents: number,
): N4FormRow[] {
  const target = Math.max(0, Math.round(targetTotalCents || 0));
  const current = rows.reduce((s, r) => s + Math.round(r.owingCents || 0), 0);
  const out = rows.map((r) => ({ ...r }));
  if (target >= current) return out;
  let reduction = current - target;
  // S750: oldest rows first, the way a payment is applied to the oldest debt.
  // Crediting the newest row first told the tenant the current month was paid
  // when it wasn't, and the LTB wants the last row to show the last period as is.
  for (let i = 0; i < out.length && reduction > 0; i++) {
    const owe = Math.round(out[i].owingCents || 0);
    if (owe <= 0) continue;
    const credit = Math.min(reduction, owe);
    out[i].paidCents = Math.round(out[i].paidCents || 0) + credit;
    out[i].owingCents = owe - credit;
    reduction -= credit;
  }
  return out;
}
