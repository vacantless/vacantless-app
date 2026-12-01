// S855b: one row per Vacantless subscription payment (migration 0342), so the
// sales partner payout (lib/partner-course.ts terms) can be worked out from the
// app's own records: the landlord's 1st, 2nd, 3rd paid month, refunds within 60
// days, and that month's commission for the bug bonus cap. Pure: shapes only.
// The webhook writes through lib/subscription-payments-server.ts.

import { subscriptionIdOfInvoice, type RawStripeInvoice } from "@/lib/stripe-connect";

/** The Stripe invoice bits read here, on top of RawStripeInvoice. Both API shapes. */
export type RawPaidInvoice = RawStripeInvoice & {
  billing_reason?: string | null;
  lines?: {
    data?: Array<{
      amount?: number | null;
      price?: { id?: string | null } | null;
      pricing?: { price_details?: { price?: string | { id?: string | null } | null } | null } | null;
    } | null> | null;
  } | null;
  payment_intent?: string | { id?: string | null } | null;
  payments?: {
    data?: Array<{
      status?: string | null;
      payment?: { payment_intent?: string | { id?: string | null } | null } | null;
    } | null> | null;
  } | null;
};

export type SubscriptionPaymentRow = {
  organization_id: string;
  stripe_invoice_id: string;
  stripe_subscription_id: string | null;
  stripe_payment_intent_id: string | null;
  amount_paid_cents: number;
  posting_addon_cents: number;
  currency: string | null;
  plan: string | null;
  billing_interval: string | null;
  billing_reason: string | null;
  paid_at: string;
};

function idOf(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (v && typeof v === "object") {
    const id = (v as { id?: unknown }).id;
    if (typeof id === "string" && id.trim()) return id.trim();
  }
  return null;
}

/**
 * The payment intent behind an invoice. Older API: invoice.payment_intent.
 * Newer (2025+): invoice.payments.data[].payment.payment_intent (needs
 * expand: ["payments"]); a paid entry wins over the others.
 */
export function paymentIntentOfInvoice(invoice: RawPaidInvoice | null | undefined): string | null {
  const i = invoice ?? {};
  const direct = idOf(i.payment_intent);
  if (direct) return direct;
  const list = (i.payments?.data ?? []).filter(Boolean) as Array<{
    status?: string | null;
    payment?: { payment_intent?: unknown } | null;
  }>;
  const paid = list.find((p) => p.status === "paid" && idOf(p.payment?.payment_intent));
  const any = paid ?? list.find((p) => idOf(p.payment?.payment_intent));
  return any ? idOf(any.payment?.payment_intent) : null;
}

/**
 * The part of an invoice that was the Posting add-on: the sum of lines whose
 * price is an add-on price, never more than what was paid. Old API: line.price;
 * newer: line.pricing.price_details.price.
 */
export function postingAddonCentsOfInvoice(invoice: RawPaidInvoice | null | undefined, addonPriceIds: string[]): number {
  const ids = new Set(addonPriceIds.filter(Boolean));
  if (ids.size === 0) return 0;
  const lines = (invoice?.lines?.data ?? []).filter(Boolean) as Array<NonNullable<NonNullable<NonNullable<RawPaidInvoice["lines"]>["data"]>[number]>>;
  let sum = 0;
  for (const l of lines) {
    const price = idOf(l.price) ?? idOf(l.pricing?.price_details?.price);
    if (price && ids.has(price) && typeof l.amount === "number" && l.amount > 0) sum += Math.round(l.amount);
  }
  const paid = typeof invoice?.amount_paid === "number" ? Math.max(0, Math.round(invoice.amount_paid)) : 0;
  return Math.min(sum, paid);
}

/** Unix seconds to ISO, or null. */
function isoFromUnix(sec: unknown): string | null {
  return typeof sec === "number" && Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : null;
}

/**
 * The row to save for a paid subscription invoice, or null when it is not one
 * (no invoice id, no subscription, no amount field). A CA$0 invoice (a 100%
 * coupon month) is still saved with 0: it is not a paid month (paidMonthNumbers).
 */
export function subscriptionPaymentFromInvoice(input: {
  invoice: RawPaidInvoice | null | undefined;
  orgId: string;
  plan?: string | null;
  interval?: string | null;
  addonPriceIds?: string[];
}): SubscriptionPaymentRow | null {
  const i = input.invoice ?? {};
  const invoiceId = idOf(i.id);
  const subId = subscriptionIdOfInvoice(i);
  if (!invoiceId || !subId || !input.orgId) return null;
  if (typeof i.amount_paid !== "number" || !Number.isFinite(i.amount_paid)) return null;
  const paidAt = isoFromUnix(i.status_transitions?.paid_at) ?? isoFromUnix(i.created) ?? new Date().toISOString();
  return {
    organization_id: input.orgId,
    stripe_invoice_id: invoiceId,
    stripe_subscription_id: subId,
    stripe_payment_intent_id: paymentIntentOfInvoice(i),
    amount_paid_cents: Math.max(0, Math.round(i.amount_paid)),
    posting_addon_cents: postingAddonCentsOfInvoice(i, input.addonPriceIds ?? []),
    currency: typeof i.currency === "string" ? i.currency.toLowerCase() : null,
    plan: input.plan ?? null,
    billing_interval: input.interval ?? null,
    billing_reason: typeof i.billing_reason === "string" ? i.billing_reason : null,
    paid_at: paidAt,
  };
}

/** A refund to record against a saved payment, read off a Stripe charge. */
export function refundFromCharge(charge: {
  payment_intent?: string | { id?: string | null } | null;
  amount_refunded?: number | null;
  refunded?: boolean | null;
  amount?: number | null;
} | null | undefined): { paymentIntentId: string; refundedCents: number } | null {
  const c = charge ?? {};
  const pi = idOf(c.payment_intent);
  if (!pi) return null;
  const refunded =
    typeof c.amount_refunded === "number" && c.amount_refunded > 0
      ? Math.round(c.amount_refunded)
      : c.refunded === true && typeof c.amount === "number"
        ? Math.round(c.amount)
        : 0;
  return refunded > 0 ? { paymentIntentId: pi, refundedCents: refunded } : null;
}

/**
 * Number each real payment as the landlord's paid month: 1 = first ever paid
 * month. CA$0 invoices are skipped. Order by paid_at, then invoice id.
 */
export function paidMonthNumbers(
  rows: Array<{ stripe_invoice_id: string; amount_paid_cents: number; paid_at: string }>,
): Map<string, number> {
  const real = rows
    .filter((r) => r.amount_paid_cents > 0)
    .slice()
    .sort((a, b) => (a.paid_at === b.paid_at ? a.stripe_invoice_id.localeCompare(b.stripe_invoice_id) : a.paid_at < b.paid_at ? -1 : 1));
  const out = new Map<string, number>();
  real.forEach((r, idx) => out.set(r.stripe_invoice_id, idx + 1));
  return out;
}
