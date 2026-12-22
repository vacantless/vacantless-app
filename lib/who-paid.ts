// ============================================================================
// S881k: "Who paid this month". One screen, every lease: paid, part paid,
// late, sent back by the bank, bank debit not settled yet, and what Vacantless
// recorded by itself. Read from the rent ledger (rent_payments), failed debits
// (tenancy_nsf_charges) and e-transfers waiting for a person
// (etransfer_captures). Rent is due on the 1st: Vacantless stores no other due
// day. Pure; the page is app/dashboard/rent/who-paid.
// Tested in scripts/test-s881k-who-paid.ts.
// ============================================================================

export type WhoPaidRail = "rotessa" | "stripe" | "none";

export type WhoPaidTenancy = {
  id: string;
  address: string | null;
  tenantNames: string[];
  status: string; // active | upcoming | ended
  startDate: string | null;
  endDate: string | null; // move-out or lease end when the tenancy has ended
  rentCents: number | null;
  /** A bank debit is set up and running for this lease. */
  rail: WhoPaidRail;
  /** S882d: the landlord collects this rent outside Vacantless, so it is never judged late. */
  collectedOutside?: boolean;
  /** S882d: the move-out date a person recorded (tenancies.move_out_date). Not the end of the lease term. */
  moveOutDate?: string | null;
  /** S882d: the rent deposit on file (tenancies.deposit_cents). */
  depositCents?: number | null;
  /** S882d: the date of the last rent change on the lease (tenancies.last_rent_increase_date). */
  rentChangedOn?: string | null;
  /** S882d: the end of the lease term, or the date an ended lease was ended (tenancies.end_date). */
  termEndDate?: string | null;
};

export type WhoPaidPayment = {
  id: string;
  tenancyId: string;
  amountCents: number;
  periodMonth: string | null;
  paidOn: string | null;
  source: string | null;
  method: string | null;
};

export type WhoPaidReturn = {
  /** S882d: the row id, so the landlord's answer can be saved on it. */
  id?: string;
  /** S882d: the month the landlord said this return was for (read from the note). YYYY-MM-01. */
  periodMonth?: string | null;
  tenancyId: string;
  incurredOn: string | null;
  note: string | null;
  /** Added by a person (a bounced cheque or e-Transfer). The payment it sent back is still in the ledger. */
  byHand?: boolean;
};

export type WhoPaidWaiting = {
  id: string;
  counterpartyName: string;
  amountCents: number;
  txnDate: string | null;
  suggestedTenancyId: string | null;
};

export type WhoPaidStatus = "paid" | "part" | "late" | "returned" | "settling" | "due" | "no_rent" | "outside" | "deposit" | "move_out_passed" | "return_unclear" | "not_recorded";

export type WhoPaidLine = {
  tenancyId: string;
  label: string;
  status: WhoPaidStatus;
  rentCents: number | null;
  paidCents: number;
  owingCents: number;
  /**
   * S882d: the most that may be unpaid. Above owingCents only while a returned
   * payment is unclear: the latest payment before it may be the one that came back.
   */
  owingMaxCents: number;
  /** Paid more than the rent for this month. */
  overCents: number;
  payments: { id: string; amountCents: number; paidOn: string | null; how: string; byItself: boolean }[];
  returns: WhoPaidReturn[];
  note: string | null;
  /** S882d: for the late rent check (lib/late-rent). */
  startDate: string | null;
  endDate: string | null;
  /** S882d: the landlord collects this rent outside Vacantless. True even in a month recorded as paid. */
  collectedOutside: boolean;
  /** S882d: this is the last month of the lease: a recorded move-out, or an ended lease. */
  lastMonth: boolean;
  /** S882d: how much of this last month the deposit on file covers. 0 in any other month. */
  depositCents: number;
  /** S882d: a deposit is on file for a last month known only from an end date. It is not applied by itself. */
  depositOnFileCents: number;
  /** S882d: the bank debit set up for this lease, if any. */
  rail: WhoPaidRail;
  /** S882d: the date of the last rent change, when known. Money is not carried forward across it. */
  rentChangedOn: string | null;
  /** S882d: a bank debit may still be settling until this day. Null with no bank debit. */
  settleUntil: string | null;
  /** S882d: the lease is active but its recorded move-out date has passed. Nothing is called unpaid. */
  moveOutPassed: boolean;
  /** S882d: returned payments that cannot be tied to this month. Never counted against it. */
  unknownReturns: WhoPaidReturn[];
};

export type WhoPaid = {
  month: string; // YYYY-MM-01
  lines: WhoPaidLine[];
  expectedCents: number;
  receivedCents: number;
  owingCents: number;
  counts: Record<WhoPaidStatus, number>;
  /** Payments this month that nobody typed. */
  recordedByItself: number;
  waiting: WhoPaidWaiting[];
  /** Money on the ledger this month with no month set, by lease. */
  unassigned: { tenancyId: string; label: string; amountCents: number }[];
  /** S882d: a read behind this picture failed, so it may be wrong. Show no lease as unpaid and send no notice. */
  failed: boolean;
};

/** Kept for older callers. The settling wait is now counted in business days (SETTLING_BUSINESS_DAYS). */
export const SETTLING_DAYS = 6;
/** S882d: business days a bank debit may take to settle, from the first business day of the month. */
export const SETTLING_BUSINESS_DAYS = 7;
/** S882d: a returned payment this close after last month's payment may be last month's. */
export const RETURN_TIE_DAYS = 10;

const BY_ITSELF = new Set(["rotessa", "stripe", "etransfer", "bank"]);

/** Where a payment came from, in the landlord's words. Pure. */
export function paymentHow(p: Pick<WhoPaidPayment, "source" | "method">): string {
  switch (p.source) {
    case "rotessa":
      return "Bank debit through Rotessa";
    case "stripe":
      return "Bank debit through Stripe";
    case "etransfer":
      return "e-Transfer, read from your bank's email";
    case "bank":
      return "Matched from your bank feed";
    default:
      switch (p.method) {
        case "e_transfer":
          return "e-Transfer, entered by hand";
        case "cheque":
          return "Cheque, entered by hand";
        case "cash":
          return "Cash, entered by hand";
        default:
          return "Entered by hand";
      }
  }
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// A marker no landlord would type, at the very end of the note.
const RETURN_PERIOD = /\s*\[period: (\d{4})-(\d{2})\]\s*$/;

/**
 * S882d: the month a hand-entered returned payment was for, when the landlord
 * has answered on Who paid. The answer is kept as a marker at the end of the
 * return's own note ("[period: 2026-12]"), so it needs no new column. It is
 * accepted only when it names the month the return is dated in or the month
 * before: anything else is ignored. YYYY-MM-01 or null. Pure.
 */
export function returnPeriodFromNote(note: string | null | undefined, incurredOn: string | null | undefined): string | null {
  const m = RETURN_PERIOD.exec(note ?? "");
  const own = monthKey(incurredOn);
  if (!m || !own) return null;
  const said = `${m[1]}-${m[2]}`;
  return said === own || said === shiftMonth(`${own}-01`, -1).slice(0, 7) ? `${said}-01` : null;
}

/** S882d: the note with the answer marker at its end, replacing an earlier one. Pure. */
export function returnNoteWithPeriod(note: string | null | undefined, month: string): string {
  const base = (note ?? "").replace(RETURN_PERIOD, "").trim();
  const marker = `[period: ${month.slice(0, 7)}]`;
  return base ? `${base} ${marker}` : marker;
}

/** S882d: the note for an edit box: the marker is taken off, so the landlord never sees or edits it. Pure. */
export function returnNoteForEdit(note: string | null | undefined): string {
  return (note ?? "").replace(RETURN_PERIOD, "").trim();
}

/**
 * S882d: the note to save after the landlord edited it. Whatever marker the
 * stored note carried is put back at the end, and a marker typed into the box
 * is dropped, so an edit never loses or forges the answer. Pure.
 */
export function returnNoteAfterEdit(edited: string | null | undefined, stored: string | null | undefined): string | null {
  let text = (edited ?? "").trim();
  while (RETURN_PERIOD.test(text)) text = text.replace(RETURN_PERIOD, "").trim();
  const kept = RETURN_PERIOD.exec(stored ?? "");
  const marker = kept ? `[period: ${kept[1]}-${kept[2]}]` : "";
  return [text, marker].filter(Boolean).join(" ") || null;
}

/** S882d: the note as the landlord reads it: the marker becomes "Counted for December 2026." Pure. */
export function returnNoteWords(note: string | null | undefined): string | null {
  const text = note ?? "";
  const m = RETURN_PERIOD.exec(text);
  if (!m) return text.trim() || null;
  const name = MONTH_NAMES[Number(m[2]) - 1];
  const base = text.replace(RETURN_PERIOD, "").trim();
  if (!name) return base || null;
  const words = `Counted for ${name} ${m[1]}.`;
  return base ? `${base}${/[.!?]$/.test(base) ? "" : "."} ${words}` : words;
}

/** "$1,250" or "$1,250.50". Pure. */
export function dollarsWords(cents: number): string {
  const whole = Math.floor(Math.abs(cents) / 100);
  const rest = Math.abs(cents) % 100;
  const body = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${body}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

function monthKey(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})/.exec((iso ?? "").trim());
  return m ? `${m[1]}-${m[2]}` : null;
}

function lastDay(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month.slice(0, 8)}${String(d).padStart(2, "0")}`;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function weekday(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function nthWeekday(year: number, month: number, day: number, n: number): string {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  return addDays(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7);
}

function goodFriday(year: number): string {
  // Easter Sunday by the Gregorian rule, then two days back.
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
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return addDays(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, -2);
}

/**
 * S882d: the days in `year` that banks in Ontario are closed for a holiday:
 * New Year's Day, Family Day, Good Friday, Victoria Day, Canada Day, the
 * Civic Holiday, Labour Day, Thanksgiving, Christmas and Boxing Day. A holiday
 * on a weekend is taken on the next free weekday. Pure.
 */
export function ontarioHolidays(year: number): Set<string> {
  const out = new Set<string>();
  const observed = (iso: string) => {
    let day = iso;
    while (weekday(day) === 0 || weekday(day) === 6 || out.has(day)) day = addDays(day, 1);
    out.add(day);
  };
  observed(`${year}-01-01`);
  out.add(nthWeekday(year, 2, 1, 3)); // Family Day: third Monday of February
  out.add(goodFriday(year));
  // Victoria Day: the Monday before May 25.
  out.add(addDays(`${year}-05-25`, -(((weekday(`${year}-05-25`) + 6) % 7) || 7)));
  observed(`${year}-07-01`);
  out.add(nthWeekday(year, 8, 1, 1)); // Civic Holiday: first Monday of August
  out.add(nthWeekday(year, 9, 1, 1)); // Labour Day
  out.add(nthWeekday(year, 10, 1, 2)); // Thanksgiving: second Monday of October
  observed(`${year}-12-25`);
  observed(`${year}-12-26`);
  return out;
}

const HOLIDAY_YEARS = new Map<number, Set<string>>();
/** S882d: a weekday that is not an Ontario bank holiday. Pure. */
export function isBusinessDay(iso: string): boolean {
  const wd = weekday(iso);
  if (wd === 0 || wd === 6) return false;
  const year = Number(iso.slice(0, 4));
  let set = HOLIDAY_YEARS.get(year);
  if (!set) HOLIDAY_YEARS.set(year, (set = ontarioHolidays(year)));
  return !set.has(iso);
}

/** S882d: `n` business days after `iso`. Pure. */
export function addBusinessDays(iso: string, n: number): string {
  let day = iso;
  for (let left = n; left > 0; ) {
    day = addDays(day, 1);
    if (isBusinessDay(day)) left--;
  }
  return day;
}

/**
 * S882d: the last day a bank debit for `month` may still be settling: seven
 * business days after the first business day of the month. Vacantless stores
 * no debit day other than the 1st. Pure.
 */
export function settleUntilFor(month: string): string {
  let first = month;
  while (!isBusinessDay(first)) first = addDays(first, 1);
  return addBusinessDays(first, SETTLING_BUSINESS_DAYS);
}

/** S882d: a date on the 1st ends the month before. Pure. */
export function effectiveLastDay(iso: string): string {
  return iso.slice(8, 10) === "01" ? addDays(iso, -1) : iso;
}

/**
 * Is rent owed for `month` on this lease at all? An ENDED lease owes nothing
 * after its end date (the date it was ended, else its move-out date). An
 * ACTIVE lease keeps its line even when a recorded move-out date has passed:
 * a stale date must never hide a lease (the line then asks about it). Pure.
 */
export function owesFor(t: Pick<WhoPaidTenancy, "status" | "startDate" | "endDate" | "moveOutDate" | "termEndDate">, month: string): boolean {
  if (!["active", "upcoming", "ended"].includes(t.status)) return false;
  if (!t.startDate || t.startDate > lastDay(month)) return false;
  if (t.status === "ended") {
    const cut = t.termEndDate ?? t.moveOutDate ?? t.endDate;
    if (!cut || effectiveLastDay(cut) < month) return false;
  }
  return true;
}

export function whoPaidLabel(t: Pick<WhoPaidTenancy, "address" | "tenantNames">): string {
  return [t.address, t.tenantNames.join(" & ")].filter(Boolean).join(" · ") || "Lease";
}

/** The picture for one month. `month` is YYYY-MM-01, `today` is YYYY-MM-DD (Toronto). Pure. */
export function buildWhoPaid(input: {
  month: string;
  today: string;
  tenancies: readonly WhoPaidTenancy[];
  payments: readonly WhoPaidPayment[];
  returns: readonly WhoPaidReturn[];
  waiting: readonly WhoPaidWaiting[];
  /** S882d: a read behind this input failed. Carried through as `failed`. */
  failed?: boolean;
  /**
   * S882d: for each lease, the first month a payment was ever recorded FOR
   * (YYYY-MM-01), or null when none was. When given, a month before a
   * lease's first recorded month is "Rent is not being recorded here", never
   * unpaid: a lease the landlord does not record here is not late. A lease
   * missing from the map has no payment. Left out, nothing changes.
   */
  firstRecorded?: Readonly<Record<string, string | null>>;
}): WhoPaid {
  const { month, today } = input;
  const mk = month.slice(0, 7);
  const counts: Record<WhoPaidStatus, number> = { paid: 0, part: 0, late: 0, returned: 0, settling: 0, due: 0, no_rent: 0, outside: 0, deposit: 0, move_out_passed: 0, return_unclear: 0, not_recorded: 0 };
  const lines: WhoPaidLine[] = [];
  const unassigned: WhoPaid["unassigned"] = [];
  let expectedCents = 0;
  let receivedCents = 0;
  let owingCents = 0;
  let recordedByItself = 0;

  for (const t of input.tenancies) {
    if (!owesFor(t, month)) continue;
    const label = whoPaidLabel(t);
    const mine = input.payments.filter((p) => p.tenancyId === t.id);
    const forMonth = mine
      .filter((p) => monthKey(p.periodMonth) === mk)
      .sort((a, b) => (a.paidOn ?? "").localeCompare(b.paidOn ?? ""));
    // Money received in this calendar month with no month set: shown, never guessed into a month.
    const loose = mine.filter((p) => !monthKey(p.periodMonth) && monthKey(p.paidOn) === mk).reduce((s, p) => s + p.amountCents, 0);
    if (loose > 0) unassigned.push({ tenancyId: t.id, label, amountCents: loose });
    const rent = t.rentCents;
    // S882d: a returned payment a person added by hand carries no month. When
    // last month was paid shortly before the return, the return may be last
    // month's: it is kept apart as an unknown. It does not take this month's
    // payment away, and it does not let this month read as paid either
    // (status return_unclear). A return from Rotessa or Stripe is dated by its
    // own debit, so it belongs to the month it is dated in.
    const prevMonth = shiftMonth(month, -1);
    const prevPays = mine.filter((p) => monthKey(p.periodMonth) === prevMonth.slice(0, 7));
    const prevOwed = owesFor(t, prevMonth);
    const returns: WhoPaidReturn[] = [];
    const unknownReturns: WhoPaidReturn[] = [];
    for (const r of input.returns) {
      if (r.tenancyId !== t.id) continue;
      // The landlord answered which month it was for: that settles it.
      if (r.byHand && r.periodMonth) {
        if (monthKey(r.periodMonth) === mk) returns.push(r);
        continue;
      }
      if (monthKey(r.incurredOn) !== mk) continue;
      const on = r.incurredOn as string;
      // Only a payment that could have come back makes the return unclear:
      // one for last month, received on or shortly before the return. With
      // none, the return is this month's, as it always was.
      const prevRecent = prevPays.some((p) => !!p.paidOn && p.paidOn <= on && p.paidOn >= addDays(on, -RETURN_TIE_DAYS));
      if (r.byHand && prevOwed && prevRecent) unknownReturns.push(r);
      else returns.push(r);
    }
    // S881 gate J4: a returned payment a person added by hand leaves the
    // payment row in place. The latest payment on or before each such return
    // is the one that came back, so it is not counted as received. (A Rotessa
    // return already took its own row out.)
    const cameBack = new Set<string>();
    for (const r of returns) {
      if (!r.byHand || !r.incurredOn) continue;
      const hit = [...forMonth].reverse().find((p) => !cameBack.has(p.id) && (p.paidOn ?? "") !== "" && (p.paidOn as string) <= (r.incurredOn as string));
      if (hit) cameBack.add(hit.id);
    }
    const paidCents = forMonth.reduce((s, p) => s + (cameBack.has(p.id) ? 0 : Math.max(0, p.amountCents)), 0);
    // For each unclear return, the latest payment on or before it is the one
    // that may have come back. It still counts as received, but the month is
    // only "paid" when the rest covers the rent without it.
    const suspect = new Set<string>();
    for (const r of unknownReturns) {
      const hit = [...forMonth]
        .reverse()
        .find((p) => !cameBack.has(p.id) && !suspect.has(p.id) && (p.paidOn ?? "") !== "" && (p.paidOn as string) <= (r.incurredOn as string));
      if (hit) suspect.add(hit.id);
    }
    const suspectCents = forMonth.reduce((s, p) => s + (suspect.has(p.id) ? Math.max(0, p.amountCents) : 0), 0);
    recordedByItself += forMonth.filter((p) => BY_ITSELF.has(p.source ?? "")).length;

    let status: WhoPaidStatus;
    let note: string | null = null;
    // S882d: the last month of a lease. For an active lease it is the month of
    // a recorded move-out date. For an ended lease it is the month it ended.
    // The end of the term on a lease that is still active is not an ending:
    // the tenancy carries on month to month. A date on the 1st ends the month
    // before.
    const ended = t.status === "ended";
    const moveOutLast = t.moveOutDate ? effectiveLastDay(t.moveOutDate) : null;
    const endedCut = ended ? (t.termEndDate ?? t.moveOutDate ?? t.endDate) : null;
    const lastOn = ended ? (endedCut ? effectiveLastDay(endedCut) : null) : moveOutLast;
    const lastMonth = !!lastOn && monthKey(lastOn) === mk;
    const moveOutPassed = !ended && !!moveOutLast && moveOutLast < month;
    // The deposit is applied only to the month of a recorded move-out date. An
    // ended lease with nothing but an end date may carry a stale one, so its
    // deposit is named as on file and not applied by itself.
    const onFile = t.collectedOutside !== true && rent != null && rent > 0 ? Math.max(0, t.depositCents ?? 0) : 0;
    const depositApplies = !!moveOutLast && monthKey(moveOutLast) === mk;
    const depositCents = depositApplies && rent != null ? Math.min(rent, onFile) : 0;
    const depositOnFileCents = lastMonth && !depositApplies ? onFile : 0;
    const settleUntil = t.rail !== "none" ? settleUntilFor(month) : null;
    // S882d: rent collected outside Vacantless is never called unpaid. A month
    // recorded here in full still shows as paid.
    if (t.collectedOutside === true && !(rent != null && rent > 0 && paidCents >= rent)) {
      status = "outside";
      note = "You collect this rent outside Vacantless. It is not checked here.";
    } else if (rent == null || !(rent > 0)) {
      status = "no_rent";
      note = "No rent amount on this lease, so it cannot be checked. Add it on the lease.";
    } else if (paidCents >= rent && unknownReturns.length > 0 && paidCents - suspectCents < rent) {
      // Paid on paper, but a payment came back and it may be this month's.
      status = "return_unclear";
      note = "A payment came back. Was it this month's or last month's?";
    } else if (paidCents >= rent) {
      status = "paid";
    } else if (input.firstRecorded && !((input.firstRecorded[t.id] ?? null) != null && (input.firstRecorded[t.id] as string).slice(0, 7) <= mk) && !returns.some((r) => !r.byHand)) {
      // Nothing was ever recorded for this month or an earlier one. Only a
      // return that came from the bank itself (Rotessa, Stripe) says otherwise.
      status = "not_recorded";
      note = "Rent is not being recorded here.";
    } else if (moveOutPassed) {
      status = "move_out_passed";
      note = "Move-out date passed. Is the tenant still there?";
    } else if (depositCents > 0 && paidCents + depositCents >= rent) {
      status = "deposit";
      note =
        paidCents > 0
          ? "This is the last month of the lease. The deposit on file and the payments cover it."
          : "This is the last month of the lease. The deposit on file covers it.";
    } else if (returns.length > 0) {
      status = "returned";
      note = cameBack.size > 0 ? "A recorded payment came back. It is not counted here." : "The bank sent a payment back. This month is not paid.";
    } else if (today <= month) {
      status = paidCents > 0 ? "part" : "due";
      note = paidCents > 0 ? null : today < month ? "Not due yet." : "Due today.";
    } else if (settleUntil && today <= settleUntil) {
      // Part paid counts too: the rest may be a bank debit that has not settled.
      status = "settling";
      const rail = t.rail === "rotessa" ? "Rotessa" : "Stripe";
      note =
        paidCents > 0
          ? `${dollarsWords(paidCents)} came in. A bank debit through ${rail} may still be settling for the rest.`
          : `Bank debit through ${rail}. It shows here when the bank settles it, most often within a few business days.`;
    } else if (paidCents > 0) {
      status = "part";
    } else {
      status = "late";
    }
    if (depositCents > 0 && status !== "deposit" && status !== "paid") {
      note = [note, `The deposit on file covers ${dollarsWords(depositCents)} of this last month.`].filter(Boolean).join(" ");
    }
    if (depositOnFileCents > 0 && status !== "paid" && status !== "outside") {
      note = [note, `A deposit of ${dollarsWords(depositOnFileCents)} is on file. It is not applied here by itself.`].filter(Boolean).join(" ");
    }
    if (unknownReturns.length > 0 && status !== "return_unclear") {
      note = [note, "The bank sent a payment back. It may be for last month."].filter(Boolean).join(" ");
    }
    const owing = status !== "outside" && status !== "move_out_passed" && status !== "not_recorded" && rent != null && rent > 0 && today >= month ? Math.max(0, rent - depositCents - paidCents) : 0;
    const countsUnpaid = status !== "outside" && status !== "move_out_passed" && status !== "not_recorded" && status !== "paid" && status !== "deposit";
    const owingMax =
      countsUnpaid && rent != null && rent > 0 && today >= month && suspectCents > 0
        ? Math.max(owing, Math.min(rent - depositCents, rent - depositCents - (paidCents - suspectCents)))
        : owing;
    // While the return is unclear the amount is a range, never one figure.
    if (owingMax > owing && status !== "return_unclear") {
      note = [note, `${dollarsWords(owing)} to ${dollarsWords(owingMax)} may be unpaid.`].filter(Boolean).join(" ");
    }
    counts[status]++;
    if (status !== "outside" && status !== "move_out_passed" && status !== "not_recorded" && rent != null && rent > 0) expectedCents += rent - (status === "paid" ? 0 : depositCents);
    receivedCents += paidCents;
    owingCents += owing;
    lines.push({
      tenancyId: t.id,
      label,
      status,
      rentCents: rent,
      paidCents,
      owingCents: owing,
      owingMaxCents: owingMax,
      overCents: rent != null && rent > 0 ? Math.max(0, paidCents - rent) : 0,
      payments: forMonth.map((p) => ({
        id: p.id,
        amountCents: p.amountCents,
        paidOn: p.paidOn,
        how: cameBack.has(p.id) ? `${paymentHow(p)}, came back` : paymentHow(p),
        byItself: BY_ITSELF.has(p.source ?? ""),
      })),
      returns,
      note,
      startDate: t.startDate,
      endDate: t.endDate,
      collectedOutside: t.collectedOutside === true,
      lastMonth,
      depositCents: status === "paid" || status === "outside" ? 0 : depositCents,
      depositOnFileCents: status === "paid" || status === "outside" ? 0 : depositOnFileCents,
      rail: t.rail,
      rentChangedOn: t.rentChangedOn ?? null,
      settleUntil,
      moveOutPassed,
      unknownReturns,
    });
  }

  const order: Record<WhoPaidStatus, number> = { returned: 0, return_unclear: 0, late: 1, part: 2, no_rent: 3, settling: 4, due: 5, move_out_passed: 3, deposit: 6, paid: 7, outside: 8, not_recorded: 8 };
  lines.sort((a, b) => order[a.status] - order[b.status] || a.label.localeCompare(b.label));
  return { month, lines, expectedCents, receivedCents, owingCents, counts, recordedByItself, waiting: [...input.waiting], unassigned, failed: input.failed === true };
}

export const WHO_PAID_STATUS_WORDS: Record<WhoPaidStatus, string> = {
  paid: "Paid",
  part: "Part paid",
  late: "Not paid",
  returned: "Sent back by the bank",
  settling: "Bank debit not settled yet",
  due: "Not due yet",
  no_rent: "Needs a rent amount",
  outside: "Collected outside Vacantless",
  deposit: "Covered by the deposit",
  move_out_passed: "Move-out date passed",
  return_unclear: "A payment came back",
  not_recorded: "Not recorded here",
};

/** "2027-01-01" for a ?month=2027-01 value, else the month of `today`. Never more than a year ahead. Pure. */
export function whoPaidMonth(param: string | null | undefined, today: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((param ?? "").trim());
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 2000) {
    const asked = `${m[1]}-${m[2]}-01`;
    if (asked <= shiftMonth(`${today.slice(0, 7)}-01`, 12)) return asked;
  }
  return `${today.slice(0, 7)}-01`;
}

export function shiftMonth(month: string, by: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + by;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function monthWords(month: string): string {
  return new Date(`${month}T12:00:00Z`).toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * S881u: the held bank notice a hand-recorded e-Transfer is about, if there is
 * exactly one. Same amount, dated within 3 days of the payment, and either
 * suggested for this lease or for none. Two candidates is not sure enough, so
 * neither is closed and both stay for a person in Expenses. Pure.
 */
export function heldNoticeFor(
  payment: { tenancyId: string; amountCents: number; paidOn: string | null },
  held: readonly { id: string; amountCents: number; txnDate: string | null; suggestedTenancyId: string | null }[],
): string | null {
  if (!payment.paidOn) return null;
  const day = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86400000;
  const hits = held.filter(
    (h) =>
      h.amountCents === payment.amountCents &&
      !!h.txnDate &&
      Math.abs(day(h.txnDate) - day(payment.paidOn as string)) <= 3 &&
      (h.suggestedTenancyId == null || h.suggestedTenancyId === payment.tenancyId),
  );
  return hits.length === 1 ? hits[0].id : null;
}
