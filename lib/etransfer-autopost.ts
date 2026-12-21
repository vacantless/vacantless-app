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
  | { post: false; reason: "not_received" | "not_deposited" | "no_name_match" | "several_matches" | "amount_out_of_range" | "rent_unknown" };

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
  e: { direction: string; counterpartyName: string; amountCents: number; txnDate: string; deposited?: boolean },
  tenancies: readonly AutopostTenancy[],
): AutopostDecision {
  if (e.direction !== "received") return { post: false, reason: "not_received" };
  // S881n: "sent you money" is not money received until it is deposited.
  if (e.deposited === false) return { post: false, reason: "not_deposited" };
  const hits = tenancies.filter((t) => t.tenantNames.some((n) => namesMatch(e.counterpartyName, n)));
  if (hits.length === 0) return { post: false, reason: "no_name_match" };
  if (hits.length > 1) return { post: false, reason: "several_matches" };
  const t = hits[0];
  // S881d: with no rent on the lease there is nothing to judge the amount by.
  if (t.rentCents == null || !(t.rentCents > 0)) return { post: false, reason: "rent_unknown" };
  // A part payment is still rent. More than one month's rent may be a deposit,
  // two months at once or arrears: a person decides what it is.
  if (!(e.amountCents > 0) || e.amountCents > t.rentCents) {
    return { post: false, reason: "amount_out_of_range" };
  }
  return { post: true, tenancyId: t.tenancyId, periodMonth: periodMonthFor(e.txnDate), reason: "name_match" };
}

export type LedgerRow = {
  amountCents: number | null;
  periodMonth: string | null;
  paidOn: string | null;
  source: string | null;
  /** The auto-recorded note names the sender, which tells two roommates apart. */
  note?: string | null;
};

/** The note on an auto-recorded e-transfer. One place, so the repeat check can read the name back. */
export function autopostNote(counterpartyName: string): string {
  return `Recorded automatically from a forwarded e-Transfer from ${counterpartyName} (name matched the tenant)`;
}

export type AutopostPlacement =
  | { post: true; periodMonth: string }
  | { post: false; reason: "same_transfer_twice" | "month_already_paid" };

function thisMonth(txnDate: string): string {
  return `${txnDate.slice(0, 7)}-01`;
}

/**
 * S881d: which month a sure e-transfer pays, read against what the ledger
 * already holds for that lease. Pure.
 * - The same amount on the same day from an e-transfer is already there: the
 *   email was forwarded twice. Do not record it again.
 * - Sent on or after the 20th: it is late rent for this month while this
 *   month is part paid, and next month's rent once it is paid in full or when
 *   the ledger is still empty. (S878f sent
 *   every late-month payment to next month, which left this month owing on
 *   the N4 table.)
 * - The month it lands in is already paid in full: a person decides.
 */
export function placeAutopost(
  e: { amountCents: number; txnDate: string; counterpartyName?: string },
  rentCents: number,
  ledger: readonly LedgerRow[],
): AutopostPlacement {
  // The same sender, amount and day: the same email forwarded twice. Two
  // roommates each sending half on one day are two senders, so both count.
  // The note names the sender ("... e-Transfer from AVA LEE ..."). A note that
  // names nobody cannot tell them apart, so it counts as the same sender.
  const sameSender = (r: LedgerRow) =>
    !e.counterpartyName || r.note == null || !/e-Transfer from /.test(r.note) || r.note.includes(`e-Transfer from ${e.counterpartyName}`);
  if (ledger.some((r) => r.source === "etransfer" && r.amountCents === e.amountCents && (r.paidOn ?? "").slice(0, 10) === e.txnDate && sameSender(r))) {
    return { post: false, reason: "same_transfer_twice" };
  }
  const paidFor = (month: string) =>
    ledger.reduce((sum, r) => ((r.periodMonth ?? "").slice(0, 7) === month.slice(0, 7) ? sum + Math.max(0, r.amountCents ?? 0) : sum), 0);
  const current = thisMonth(e.txnDate);
  const next = periodMonthFor(`${e.txnDate.slice(0, 8)}20`);
  const day = Number(e.txnDate.slice(8, 10));
  // With nothing on the ledger yet there is no telling whether this month was
  // paid before the record began. A first payment late in a month is taken as
  // next month's rent, which is what it most often is.
  const month = day >= 20 && (paidFor(current) >= rentCents || ledger.length === 0) ? next : current;
  if (paidFor(month) >= rentCents) return { post: false, reason: "month_already_paid" };
  return { post: true, periodMonth: month };
}
