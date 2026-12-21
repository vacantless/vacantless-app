// ============================================================================
// S878c (REVIEW-S878-FABLE-READY-TO-SELL item 8): a cleared Stripe rent debit
// becomes a row in the rent ledger (rent_payments). Before this, invoice.paid
// only set the tenancy's status, so collected rent showed as unpaid on the
// receipt, statement, tax package and N4 arrears table. Pure; the webhook
// writes the row (app/api/stripe/webhook/route.ts, reconcileRent).
// Tested in scripts/test-s878c-stripe-rent-ledger.ts.
// ============================================================================

export type PaidRentInvoice = {
  id?: string | null;
  amount_paid?: number | null;
  currency?: string | null;
  created?: number | null;
  status_transitions?: { paid_at?: number | null } | null;
  lines?: { data?: { period?: { start?: number | null } | null }[] | null } | null;
};

export type StripeRentRow = {
  organization_id: string;
  tenancy_id: string;
  amount_cents: number;
  method: "pad";
  source: "stripe";
  paid_on: string;
  period_month: string;
  reference: string;
  note: string;
};

/** The Toronto calendar date (YYYY-MM-DD) of a unix time in seconds. */
export function torontoDate(unixSeconds: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(unixSeconds * 1000));
}

/**
 * The ledger row for a paid rent invoice, or null when there is nothing to
 * record (no invoice id, nothing paid, or not Canadian dollars).
 * paid_on: when Stripe marked it paid (else when the event was made).
 * period_month: the month the invoice line covers, else the month it was paid.
 */
export function rentRowFromPaidInvoice(
  invoice: PaidRentInvoice | null | undefined,
  ids: { organizationId: string; tenancyId: string },
  eventCreated?: number | null,
): StripeRentRow | null {
  const i = invoice ?? {};
  const id = typeof i.id === "string" ? i.id.trim() : "";
  if (!id) return null;
  const amount = typeof i.amount_paid === "number" ? Math.round(i.amount_paid) : 0;
  if (!(amount > 0)) return null;
  if (typeof i.currency === "string" && i.currency.toLowerCase() !== "cad") return null;
  const paidAt =
    typeof i.status_transitions?.paid_at === "number"
      ? i.status_transitions.paid_at
      : typeof eventCreated === "number"
        ? eventCreated
        : typeof i.created === "number"
          ? i.created
          : null;
  if (paidAt == null) return null;
  const paidOn = torontoDate(paidAt);
  const start = i.lines?.data?.[0]?.period?.start;
  const periodDay = typeof start === "number" ? torontoDate(start) : paidOn;
  return {
    organization_id: ids.organizationId,
    tenancy_id: ids.tenancyId,
    amount_cents: amount,
    method: "pad",
    source: "stripe",
    paid_on: paidOn,
    period_month: `${periodDay.slice(0, 7)}-01`,
    reference: id,
    note: "Bank debit through Stripe",
  };
}

/** A Postgres unique-violation answer: the row is already there. */
export function isDuplicateRow(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "23505";
}

/**
 * S881n: the invoice whose rent row must come off the ledger because the
 * charge was refunded in full. A part refund leaves the row: the landlord
 * decides what it means. Returns the invoice id, or null. Pure.
 */
export function refundedRentInvoiceId(
  charge: { invoice?: string | { id?: string | null } | null; amount?: number | null; amount_refunded?: number | null; refunded?: boolean | null } | null | undefined,
): string | null {
  const c = charge ?? {};
  const full = c.refunded === true || (typeof c.amount === "number" && typeof c.amount_refunded === "number" && c.amount > 0 && c.amount_refunded >= c.amount);
  if (!full) return null;
  const inv = typeof c.invoice === "string" ? c.invoice : typeof c.invoice?.id === "string" ? c.invoice.id : "";
  return inv.trim() || null;
}

/**
 * S881u: what a dispute on a rent debit does to the ledger. When the bank
 * pulls the money back (funds_withdrawn) the rent is no longer received, so
 * our row for that invoice comes out. When the landlord wins and the money
 * returns (funds_reinstated) the row goes back. Other dispute events change
 * no money. Pure.
 */
export function disputeRentAction(eventType: unknown): "remove" | "restore" | null {
  if (eventType === "charge.dispute.funds_withdrawn") return "remove";
  if (eventType === "charge.dispute.funds_reinstated") return "restore";
  return null;
}

/** The charge a dispute is about, or null. Pure. */
export function disputedChargeId(dispute: { charge?: string | { id?: string | null } | null } | null | undefined): string | null {
  const c = dispute?.charge;
  const id = typeof c === "string" ? c : typeof c?.id === "string" ? c.id : "";
  return id.trim() || null;
}
