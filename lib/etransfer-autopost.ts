// ============================================================================
// S878f (PLAN-S878-FABLE-INDISPENSABLE item 1): a forwarded Interac e-Transfer
// marks the rent paid by itself when we are sure whose it is. Until now every
// capture waited in Expenses for a person to press Confirm, so rent paid by
// e-transfer (what most small Ontario landlords use) rarely reached the rent
// ledger. Sure means: the sender's name matches a tenant on exactly one
// active tenancy, and the amount is believable for that rent. Anything less
// stays waiting, as before. Pure; the write is in app/api/inbound/asset.
// Tested in scripts/test-s878f-etransfer-autopost.ts.
// ============================================================================

export type AutopostTenancy = {
  tenancyId: string;
  rentCents: number | null;
  tenantNames: string[];
};

export type AutopostDecision =
  | { post: true; tenancyId: string; periodMonth: string; reason: "name_match" }
  | { post: false; reason: "not_received" | "no_name_match" | "several_matches" | "amount_out_of_range" };

/** Lower-case letters only, accents dropped, split into words. Pure. */
export function nameWords(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, " ")
    .split(/[\s'-]+/)
    .filter((w) => w.length > 0);
}

/**
 * Does the e-transfer sender name belong to this tenant? Same last word
 * (surname) and either the same first word or the same first initial. Banks
 * show "JOHN A SMITH", "John Smith" or "J SMITH"; a business name never
 * matches a person. Pure.
 */
export function namesMatch(sender: string, tenant: string): boolean {
  const a = nameWords(sender);
  const b = nameWords(tenant);
  if (a.length < 2 || b.length < 2) return false;
  if (a[a.length - 1] !== b[b.length - 1]) return false;
  const fa = a[0];
  const fb = b[0];
  if (fa === fb) return true;
  return (fa.length === 1 && fb.startsWith(fa)) || (fb.length === 1 && fa.startsWith(fb));
}

/**
 * The month this payment is for: rent sent on or after the 20th is for the
 * next month (rent for January often arrives in late December). Pure.
 */
export function periodMonthFor(txnDate: string): string {
  const y = Number(txnDate.slice(0, 4));
  const m = Number(txnDate.slice(5, 7));
  const d = Number(txnDate.slice(8, 10));
  if (d >= 20) {
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    return `${ny}-${String(nm).padStart(2, "0")}-01`;
  }
  return `${y}-${String(m).padStart(2, "0")}-01`;
}

export function decideAutopost(
  e: { direction: string; counterpartyName: string; amountCents: number; txnDate: string },
  tenancies: readonly AutopostTenancy[],
): AutopostDecision {
  if (e.direction !== "received") return { post: false, reason: "not_received" };
  const hits = tenancies.filter((t) => t.tenantNames.some((n) => namesMatch(e.counterpartyName, n)));
  if (hits.length === 0) return { post: false, reason: "no_name_match" };
  if (hits.length > 1) return { post: false, reason: "several_matches" };
  const t = hits[0];
  // A part payment is still rent; more than three months at once is not.
  if (!(e.amountCents > 0) || (t.rentCents != null && e.amountCents > t.rentCents * 3)) {
    return { post: false, reason: "amount_out_of_range" };
  }
  return { post: true, tenancyId: t.tenancyId, periodMonth: periodMonthFor(e.txnDate), reason: "name_match" };
}
