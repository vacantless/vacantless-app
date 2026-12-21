// ============================================================================
// S881a: a rent debit that clears through Rotessa becomes a row in the rent
// ledger (rent_payments). S878c did this for Stripe; Rotessa rent still showed
// as unpaid on the receipt, statement, year-end pack and N4 arrears table.
// Rotessa sends nothing when a debit settles, so the rent sweep reads its
// transaction report (the same read S835d makes for failed debits). Pure; the
// write is in lib/rotessa-nsf-server.ts.
// Tested in scripts/test-s881a-rotessa-rent-ledger.ts.
// ============================================================================
import type { RotessaTransaction } from "@/lib/rotessa";
import { rotessaAmountCents } from "@/lib/rotessa-nsf";

/**
 * How far back the ledger read looks. A payer has 90 days to dispute a
 * pre-authorized debit, so a debit recorded as paid can be sent back that much
 * later; reading 100 days lets the returned one take our row out again.
 */
export const ROTESSA_RENT_LOOKBACK_DAYS = 100;

export type RotessaRentRow = {
  organization_id: string;
  tenancy_id: string;
  amount_cents: number;
  method: "pad";
  source: "rotessa";
  paid_on: string;
  period_month: string;
  reference: string;
  note: string;
};

/** Rotessa says "Approved" once the bank has settled the debit. Pure. */
export function isApprovedRotessaTransaction(t: Pick<RotessaTransaction, "status">): boolean {
  return (t.status ?? "").trim().toLowerCase() === "approved";
}

/** One ledger row per Rotessa transaction: its id is the reference. Pure. */
export function rotessaRentRef(transactionId: string): string {
  return `rotessa:${transactionId.trim()}`;
}

function datePart(v: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((v ?? "").trim());
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/**
 * The ledger row for an approved Rotessa debit, or null when there is nothing
 * to record: not approved, no transaction id, no readable amount or date, or
 * a date after today (a debit cannot have settled in the future).
 * paid_on: the settlement date, else the process date.
 * period_month: the month of the process date. A bank debit runs on the day
 * rent is due or the next business day, never ahead of it, so the month it
 * ran in is the month it pays for.
 */
export function rentRowFromRotessaTransaction(
  txn: RotessaTransaction,
  ids: { organizationId: string; tenancyId: string },
  todayIso: string,
): RotessaRentRow | null {
  if (!isApprovedRotessaTransaction(txn)) return null;
  const id = (txn.id ?? "").trim();
  if (!id) return null;
  const amount = rotessaAmountCents(txn.amount);
  if (amount == null || !(amount > 0)) return null;
  const processed = datePart(txn.processDate);
  const paidOn = datePart(txn.settlementDate) ?? processed;
  if (!paidOn || paidOn > todayIso) return null;
  const periodDay = processed ?? paidOn;
  return {
    organization_id: ids.organizationId,
    tenancy_id: ids.tenancyId,
    amount_cents: amount,
    method: "pad",
    source: "rotessa",
    paid_on: paidOn,
    period_month: `${periodDay.slice(0, 7)}-01`,
    reference: rotessaRentRef(id),
    note: "Bank debit through Rotessa",
  };
}

/**
 * Was this month's rent already written down by hand or from the bank for the
 * same amount? Then the Rotessa row would count the same money twice. Pure.
 */
export function alreadyRecordedElsewhere(
  row: Pick<RotessaRentRow, "amount_cents" | "period_month">,
  existing: readonly { amount_cents: number | null; period_month: string | null; source: string | null }[],
): boolean {
  return existing.some(
    (e) => e.source !== "rotessa" && e.amount_cents === row.amount_cents && (e.period_month ?? "").slice(0, 7) === row.period_month.slice(0, 7),
  );
}
