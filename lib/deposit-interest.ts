// ============================================================================
// S878g (PLAN-S878-FABLE-INDISPENSABLE item 5): Ontario rent deposit interest.
// RTA s.106(6): every year the landlord owes interest on a last month's rent
// deposit at the rent increase guideline in force when it falls due. s.106(7):
// the landlord may keep some or all of it to top the deposit up to the
// current rent. Due on the anniversary of the deposit (we use the lease start,
// the usual date the deposit was paid). Pure; tested in
// scripts/test-s878g-year-end-pack.ts.
// ============================================================================

export type DepositTenancy = {
  tenancyId: string;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null;
  rentCents: number | null;
  depositCents: number | null;
};

export type DepositInterestLine =
  | {
      kind: "due";
      tenancyId: string;
      dueOn: string;
      percent: number;
      depositCents: number;
      interestCents: number;
      /** Kept to bring the deposit up to the current rent (s.106(7)). */
      topUpCents: number;
      /** Paid or credited to the tenant. */
      payCents: number;
    }
  | { kind: "skip"; tenancyId: string; reason: "no_deposit" | "no_start" | "not_yet" | "ended" | "guideline_unknown"; dueOn: string | null };

/** The anniversary in `year` of a YYYY-MM-DD date (Feb 29 becomes Feb 28). */
export function anniversaryIn(date: string, year: number): string {
  const mm = date.slice(5, 7);
  let dd = date.slice(8, 10);
  if (mm === "02" && dd === "29") {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    if (!leap) dd = "28";
  }
  return `${year}-${mm}-${dd}`;
}

export function depositInterestFor(
  t: DepositTenancy,
  year: number,
  guideline: (year: number) => number | null,
): DepositInterestLine {
  if (!t.depositCents || t.depositCents <= 0) return { kind: "skip", tenancyId: t.tenancyId, reason: "no_deposit", dueOn: null };
  if (!t.startDate || !/^\d{4}-\d{2}-\d{2}$/.test(t.startDate)) {
    return { kind: "skip", tenancyId: t.tenancyId, reason: "no_start", dueOn: null };
  }
  const dueOn = anniversaryIn(t.startDate, year);
  if (Number(t.startDate.slice(0, 4)) >= year) return { kind: "skip", tenancyId: t.tenancyId, reason: "not_yet", dueOn };
  if (t.endDate && t.endDate < dueOn) return { kind: "skip", tenancyId: t.tenancyId, reason: "ended", dueOn };
  const percent = guideline(year);
  if (percent == null) return { kind: "skip", tenancyId: t.tenancyId, reason: "guideline_unknown", dueOn };
  const interestCents = Math.round((t.depositCents * percent) / 100);
  const gap = t.rentCents != null ? Math.max(0, t.rentCents - t.depositCents) : 0;
  const topUpCents = Math.min(interestCents, gap);
  return {
    kind: "due",
    tenancyId: t.tenancyId,
    dueOn,
    percent,
    depositCents: t.depositCents,
    interestCents,
    topUpCents,
    payCents: interestCents - topUpCents,
  };
}

export const DEPOSIT_SKIP_WORDS: Record<Extract<DepositInterestLine, { kind: "skip" }>["reason"], string> = {
  no_deposit: "No deposit recorded",
  no_start: "No lease start date",
  not_yet: "First anniversary not reached this year",
  ended: "Lease ended before the anniversary",
  guideline_unknown: "Ontario has not published this year's guideline yet",
};
