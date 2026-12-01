// S855b: saves Vacantless subscription payments and their refunds (0342).
// Service role only; the Stripe webhook is the one caller. Pure shapes in
// lib/subscription-payments.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { SubscriptionPaymentRow } from "@/lib/subscription-payments";

/**
 * Save one paid invoice. Idempotent on stripe_invoice_id (a Stripe retry, or
 * invoice.paid and invoice.payment_succeeded for the same invoice, write once).
 * Returns the error message so the webhook can fail the event and let Stripe
 * retry rather than lose a payment.
 */
export async function recordSubscriptionPayment(
  admin: SupabaseClient,
  row: SubscriptionPaymentRow,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await admin
    .from("subscription_payments")
    .upsert(row, { onConflict: "stripe_invoice_id", ignoreDuplicates: true });
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Mark a saved payment refunded (full or part). No saved payment: nothing to do. */
export async function recordSubscriptionRefund(
  admin: SupabaseClient,
  refund: { paymentIntentId: string; refundedCents: number },
): Promise<{ matched: boolean; error?: string }> {
  const { data, error } = await admin
    .from("subscription_payments")
    .update({ refunded_cents: refund.refundedCents, refunded_at: new Date().toISOString() })
    .eq("stripe_payment_intent_id", refund.paymentIntentId)
    .select("id");
  if (error) return { matched: false, error: error.message };
  return { matched: ((data as unknown[] | null) ?? []).length > 0 };
}
