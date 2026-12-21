// ============================================================================
// S878h (PLAN-S878-FABLE-INDISPENSABLE item 2): the Ontario clock. Every
// legal date for every lease in one list, soonest first: when to serve the
// N1 and when the increase can start, when deposit interest is due, when a
// fixed term ends, when tenant insurance runs out. Plus what is missing for
// the clock to be right (last increase date, deposit, insurance). Pure; the
// page is app/dashboard/dates. Tested in scripts/test-s878h-ontario-clock.ts.
// ============================================================================
import { deriveRentIncrease, lastIncreaseUnknown } from "./rent-increase";
import { anniversaryIn, depositInterestFor } from "./deposit-interest";
import { daysBetween } from "./tenancy-insurance";

export type ClockTenancy = {
  id: string;
  address: string | null;
  tenantNames: string[];
  status: string;
  startDate: string | null;
  endDate: string | null;
  rentCents: number | null;
  depositCents: number | null;
  lastIncreaseDate: string | null;
  exempt: boolean;
  n1ServedFor: string | null; // tenancies.n1_effective_date when an N1 was served
  insuranceExpiry: string | null; // latest expiry on file, if any
};

export type ClockKind = "increase_needs_date" | "n1_serve" | "increase_starts" | "deposit_interest" | "term_ends" | "insurance_expires";

export type ClockDate = {
  tenancyId: string;
  kind: ClockKind;
  date: string;
  days: number; // from today; negative = past
  late: boolean;
  title: string;
  detail: string;
};

export type ClockGap = { tenancyId: string; gap: "last_increase" | "deposit" | "insurance" };

export const CLOCK_GAP_WORDS: Record<ClockGap["gap"], string> = {
  last_increase: "Last rent increase date",
  deposit: "Last month's rent deposit",
  insurance: "Tenant insurance",
};

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function clockForTenancy(
  t: ClockTenancy,
  today: string,
  guideline: (year: number) => number | null,
): { dates: ClockDate[]; gaps: ClockGap[] } {
  const dates: ClockDate[] = [];
  const gaps: ClockGap[] = [];
  if (t.status !== "active") return { dates, gaps };
  const at = (kind: ClockKind, date: string, title: string, detail: string, late = false) => {
    const days = daysBetween(today, date);
    if (days == null) return;
    dates.push({ tenancyId: t.id, kind, date, days, late: late || days < 0, title, detail });
  };

  // S881b: with no last-increase date on a lease over a year old, a date
  // counted from move-in may be too early and the increase would be void. Say what
  // is missing instead of "Serve the N1 now". Exempt units too: the 12
  // months apply to them as well.
  const increaseUnknown = lastIncreaseUnknown({ startDate: t.startDate, lastIncreaseDate: t.lastIncreaseDate }, today);
  if (increaseUnknown && t.startDate && t.rentCents != null) {
    at(
      "increase_needs_date",
      today,
      "Rent increase: add the last increase date first",
      "This lease is over a year old with no last increase date. An increase that begins within 12 months of the last one is void. Never raised the rent? Enter the move-in date.",
    );
    gaps.push({ tenancyId: t.id, gap: "last_increase" });
  } else if (t.startDate && t.rentCents != null) {
    const ri = deriveRentIncrease(
      { startDate: t.startDate, currentRentCents: t.rentCents, lastIncreaseDate: t.lastIncreaseDate, exempt: t.exempt, guideline },
      today,
    );
    if (ri) {
    // S881j: an N1 already served for a date on or after the earliest legal
    // date is served. (On an overdue lease the worked-out date moves forward
    // a day every day, so matching it exactly said "serve now" again the day
    // after serving.)
    const served = t.n1ServedFor != null && t.n1ServedFor >= ri.earliestEffectiveDate && t.n1ServedFor >= today;
    const amount = ri.newRentCents != null && ri.increaseCents != null ? ` New rent up to ${money(ri.newRentCents)}, ${money(ri.increaseCents)} more a month.` : "";
    if (!served) {
      const late = ri.status === "serve_late" || ri.status === "overdue";
      at(
        "n1_serve",
        late ? today : ri.serveByDate,
        late ? "Serve the N1 now" : "Serve the N1 by this date",
        `${late ? "The earliest date has passed; serving today sets the increase for " + ri.effectiveDate + "." : "At least 90 days before the increase."}${amount}`,
        late,
      );
    }
    at("increase_starts", served ? (t.n1ServedFor as string) : ri.effectiveDate, served ? "Rent increase begins, N1 served" : "Earliest rent increase", ri.exempt ? "No guideline cap on this unit. The 12 months and 90 days still apply." : ri.guidelinePercent != null ? `Guideline ${ri.guidelinePercent}%.` : "Ontario has not set that year's guideline yet.");
    }
    const startedOverAYearAgo = (daysBetween(t.startDate, today) ?? 0) > 365;
    if (!t.lastIncreaseDate && startedOverAYearAgo) gaps.push({ tenancyId: t.id, gap: "last_increase" });
  }

  if (t.depositCents && t.depositCents > 0 && t.startDate) {
    const y = Number(today.slice(0, 4));
    const year = anniversaryIn(t.startDate, y) >= today ? y : y + 1;
    const line = depositInterestFor(
      { tenancyId: t.id, startDate: t.startDate, endDate: t.endDate, rentCents: t.rentCents, depositCents: t.depositCents },
      year,
      guideline,
    );
    if (line.kind === "due") {
      at(
        "deposit_interest",
        line.dueOn,
        "Deposit interest due",
        `${money(line.interestCents)}, ${line.percent}% of ${money(line.depositCents)}.${line.topUpCents > 0 ? ` You may keep ${money(line.topUpCents)} to top up the deposit; ${money(line.payCents)} to the tenant.` : " Pay it or take it off a month's rent."}`,
      );
    } else if (line.reason === "guideline_unknown" && line.dueOn) {
      at("deposit_interest", line.dueOn, "Deposit interest due", "Ontario has not set that year's guideline yet.");
    }
  } else if (!t.depositCents) {
    gaps.push({ tenancyId: t.id, gap: "deposit" });
  }

  if (t.endDate && t.endDate >= today) {
    at("term_ends", t.endDate, "Fixed term ends", "The lease carries on month to month unless the tenant gives notice. A good time to ask if they are staying.");
  }

  if (t.insuranceExpiry) {
    at("insurance_expires", t.insuranceExpiry, "Tenant insurance runs out", "Ask for the renewed policy.");
  } else {
    gaps.push({ tenancyId: t.id, gap: "insurance" });
  }
  return { dates, gaps };
}

/** Every lease's dates within `horizonDays`, late ones first, then soonest. */
export function buildClock(
  tenancies: readonly ClockTenancy[],
  today: string,
  guideline: (year: number) => number | null,
  horizonDays = 120,
): { dates: ClockDate[]; gaps: ClockGap[] } {
  const dates: ClockDate[] = [];
  const gaps: ClockGap[] = [];
  for (const t of tenancies) {
    const c = clockForTenancy(t, today, guideline);
    for (const d of c.dates) if (d.late || d.days <= horizonDays) dates.push(d);
    gaps.push(...c.gaps);
  }
  dates.sort((a, b) => Number(b.late) - Number(a.late) || a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  return { dates, gaps };
}
