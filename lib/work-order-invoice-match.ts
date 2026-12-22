// ============================================================================
// S882c: match a forwarded receipt or invoice to a repair job. Pure.
//
// A capture carries what the reader saw: the merchant, the total, the date.
// A job carries a trade name, a quote or cost, and visit days. This ranks the
// open and recently closed jobs so the review screen can offer "File on this
// job" first. Filing on a job attaches the document and sets the job's cost.
// It does not also create an expense, so the invoice is counted once: the
// expense report counts a job's cost and the expense ledger, and an invoice
// that lands in both would be counted twice.
// Tested in scripts/test-s882c-invoice-match.ts.
// ============================================================================

/** A closed job is still offered for this many days after it closed. */
export const RECENTLY_CLOSED_DAYS = 60;
/** Ontario HST. A quote is often before tax and the invoice after. */
export const HST_RATE = 0.13;
/** The least evidence worth showing as a suggestion. */
export const MIN_SUGGEST_SCORE = 20;
/** At or above this the match is strong enough to steer away from a second expense. */
export const STRONG_MATCH_SCORE = 60;

export type InvoiceFacts = { merchant: string | null; totalCents: number | null; date: string | null };

export type InvoiceJob = {
  id: string;
  title: string | null;
  status: string;
  /** Address or building label. */
  where: string | null;
  /** The job's trade and any trade it was offered to. */
  tradeNames: readonly (string | null | undefined)[];
  /** Quotes on the job or its offers. */
  quoteCents: readonly (number | null | undefined)[];
  costCents: number | null;
  /** Booked, visited and completed days. */
  visitDates: readonly (string | null | undefined)[];
  completedOn: string | null;
};

export type InvoiceSuggestion = {
  jobId: string;
  score: number;
  strong: boolean;
  /** Why it was suggested, plain words. */
  reasons: string[];
  /** What filing does to the job's cost. */
  cost: CostPlan;
};

export type CostPlan =
  | { kind: "set"; cents: number }
  | { kind: "same"; cents: number }
  | { kind: "choose"; cents: number; wasCents: number }
  | { kind: "none" };

const STOP = new Set(["the", "and", "inc", "ltd", "llc", "co", "corp", "company", "services", "service", "ontario", "toronto", "canada", "of", "for"]);

export function nameTokens(name: string | null | undefined): string[] {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

/** A trade name and a merchant name share a real word. */
export function namesMatch(trade: string | null | undefined, merchant: string | null | undefined): boolean {
  const a = nameTokens(trade);
  const b = new Set(nameTokens(merchant));
  return a.length > 0 && a.some((t) => b.has(t));
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map((n) => parseInt(n, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Open, or closed in the last RECENTLY_CLOSED_DAYS. Never cancelled. */
export function isInvoiceCandidate(job: Pick<InvoiceJob, "status" | "completedOn">, today: string): boolean {
  if (job.status === "open" || job.status === "assigned" || job.status === "in_progress") return true;
  if (job.status !== "completed") return false;
  if (!job.completedOn) return true;
  const age = dayNumber(today) - dayNumber(job.completedOn);
  return age >= 0 && age <= RECENTLY_CLOSED_DAYS;
}

export type AmountMatch = "exact" | "with_tax" | "close" | null;

/** How an invoice total sits against a quote or cost. */
export function amountMatch(totalCents: number | null, baseCents: number | null | undefined): AmountMatch {
  if (totalCents == null || baseCents == null || baseCents <= 0 || totalCents <= 0) return null;
  if (totalCents === baseCents) return "exact";
  const withTax = Math.round(baseCents * (1 + HST_RATE));
  if (Math.abs(totalCents - withTax) <= 2) return "with_tax";
  return Math.abs(totalCents - baseCents) / baseCents <= 0.15 ? "close" : null;
}

/**
 * What filing the invoice does to the job's cost.
 *  - set: the job has no cost yet, so the invoice total becomes it.
 *  - same: the job already shows this amount; only the document is added.
 *  - choose: the job already shows a DIFFERENT cost. A second invoice must
 *    never replace the first one silently, so the landlord picks: add this
 *    total to the cost, or replace the cost with it.
 */
export function costPlan(totalCents: number | null, costCents: number | null): CostPlan {
  if (totalCents == null || totalCents <= 0) return { kind: "none" };
  if (costCents == null) return { kind: "set", cents: totalCents };
  if (costCents === totalCents) return { kind: "same", cents: totalCents };
  return { kind: "choose", cents: totalCents, wasCents: costCents };
}

export type CostChoice = "add" | "replace";

export function isCostChoice(v: unknown): v is CostChoice {
  return v === "add" || v === "replace";
}

/** The job's cost after the landlord's choice. */
export function chosenCost(choice: CostChoice, totalCents: number, wasCents: number): number {
  return choice === "add" ? wasCents + totalCents : totalCents;
}

/**
 * Whether filing may go ahead, and with what cost. For "choose" the form must
 * carry the choice AND the cost the landlord was shown; if the job's cost has
 * changed since the page was drawn, it stops so they can look again.
 */
export type CostDecision =
  | { ok: true; write: null }
  | { ok: true; write: { cents: number; expect: number | null } }
  | { ok: false; code: "job_has_cost" | "job_cost_changed" };

export function decideCost(plan: CostPlan, choice: unknown, shownCents: number | null): CostDecision {
  if (plan.kind === "none" || plan.kind === "same") return { ok: true, write: null };
  if (plan.kind === "set") return { ok: true, write: { cents: plan.cents, expect: null } };
  if (!isCostChoice(choice) || shownCents == null) return { ok: false, code: "job_has_cost" };
  if (shownCents !== plan.wasCents) return { ok: false, code: "job_cost_changed" };
  return { ok: true, write: { cents: chosenCost(choice, plan.cents, plan.wasCents), expect: plan.wasCents } };
}

function score(inv: InvoiceFacts, job: InvoiceJob): { score: number; reasons: string[] } {
  let s = 0;
  const reasons: string[] = [];
  if (job.tradeNames.some((n) => namesMatch(n, inv.merchant))) {
    s += 50;
    reasons.push("Same trade name");
  }
  const bases = [...job.quoteCents, job.costCents];
  const best = bases.map((b) => amountMatch(inv.totalCents, b)).reduce<AmountMatch>((a, b) => {
    const rank = { exact: 3, with_tax: 2, close: 1 } as const;
    return (b ? rank[b] : 0) > (a ? rank[a] : 0) ? b : a;
  }, null);
  if (best === "exact") {
    s += 40;
    reasons.push("Same amount as the quote");
  } else if (best === "with_tax") {
    s += 35;
    reasons.push("The quote plus tax");
  } else if (best === "close") {
    s += 15;
    reasons.push("Close to the quote");
  }
  if (inv.date) {
    const day = dayNumber(inv.date);
    const gaps = job.visitDates.filter((d): d is string => !!d).map((d) => day - dayNumber(d));
    if (gaps.some((g) => g >= -3 && g <= 14)) {
      s += 20;
      reasons.push("Dated near the visit");
    } else if (gaps.some((g) => g >= -3 && g <= 45)) {
      s += 5;
    }
  }
  return { score: s, reasons };
}

/**
 * The jobs this invoice most likely belongs to, best first. A job with no
 * evidence is not suggested. Ties go to the open job, then the later visit.
 */
export function suggestJobsForInvoice(inv: InvoiceFacts, jobs: readonly InvoiceJob[], today: string, max = 3): InvoiceSuggestion[] {
  const out: (InvoiceSuggestion & { open: boolean; last: string })[] = [];
  for (const job of jobs) {
    if (!isInvoiceCandidate(job, today)) continue;
    const r = score(inv, job);
    if (r.score < MIN_SUGGEST_SCORE) continue;
    out.push({
      jobId: job.id,
      score: r.score,
      strong: r.score >= STRONG_MATCH_SCORE,
      reasons: r.reasons,
      cost: costPlan(inv.totalCents, job.costCents),
      open: job.status !== "completed",
      last: [...job.visitDates].filter((d): d is string => !!d).sort().pop() ?? "",
    });
  }
  out.sort((a, b) => b.score - a.score || Number(b.open) - Number(a.open) || b.last.localeCompare(a.last) || a.jobId.localeCompare(b.jobId));
  return out.slice(0, max).map(({ open: _open, last: _last, ...rest }) => rest);
}

function dollars(cents: number): string {
  const v = cents / 100;
  return `$${v.toLocaleString("en-CA", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** One short line saying what filing will do to the cost. */
export function costPlanLine(plan: CostPlan): string {
  switch (plan.kind) {
    case "set":
      return `Sets the job's cost to ${dollars(plan.cents)}.`;
    case "same":
      return `The job already shows ${dollars(plan.cents)}. Only the document is added.`;
    case "choose":
      return `The job already shows ${dollars(plan.wasCents)}. This bill is ${dollars(plan.cents)}.`;
    default:
      return "Adds the document to the job. No amount was read.";
  }
}

/** The two buttons shown when the job already has a different cost. */
export function costChoiceLabels(plan: { cents: number; wasCents: number }): { add: string; replace: string } {
  return { add: `Add it. Cost becomes ${dollars(plan.wasCents + plan.cents)}`, replace: `Replace it. Cost becomes ${dollars(plan.cents)}` };
}

export const DOUBLE_COUNT_WARNING = "This looks like the invoice for a repair job. Logging it as an expense too counts it twice.";
