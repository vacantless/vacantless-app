import { foundingStampMetadata } from "@/lib/founding-price";
import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import {
  extraRentalPriceIds,
  getStripe,
  isLegacyGrowthPrice,
  postingAddonPriceIds,
  priceMap,
} from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { grantReferralCredit } from "@/lib/referral-credit-server";
import {
  paymentIntentOfInvoice,
  refundFromCharge,
  subscriptionPaymentFromInvoice,
  type RawPaidInvoice,
} from "@/lib/subscription-payments";
import { recordSubscriptionPayment, recordSubscriptionRefund } from "@/lib/subscription-payments-server";
import { claimStripeEvent, releaseStripeEvent } from "@/lib/stripe-event-claim";
import {
  disputeRentAction,
  disputedChargeId,
  refundedRentInvoiceId,
  isDuplicateRow,
  rentRowFromPaidInvoice,
  type PaidRentInvoice,
} from "@/lib/stripe-rent-ledger";
import { notifyRentPaymentFailed } from "@/lib/rent-failed-notify";
import { recordStripeNsf } from "@/lib/nsf-charge-server";
import { fillPackEndsAt } from "@/lib/fill-pack";
import {
  planForPriceId,
  planForSubscriptionEvent,
  planPriceIdOfItems,
  postingAddonForSubscriptionEvent,
  subscriptionPeriodEndSeconds,
  bandRentalCap,
  subscriptionCancelAtSeconds,
  shouldApplyStatus,
  shouldEnableSmsOnPlanChange,
} from "@/lib/billing";
import {
  isRentReconcileEvent,
  parseSetupSession,
  rentStatusFromEvent,
  shouldApplyRentStatus,
  type RawStripeInvoice,
  subscriptionIdOfInvoice,
} from "@/lib/stripe-connect";

// Stripe webhook (M4 billing). Keeps each org's plan / subscription_status /
// current_period_end in sync with Stripe as the source of truth.
//
// Verifies the Stripe signature with STRIPE_WEBHOOK_SECRET, then on the
// subscription lifecycle events updates the org row via the SERVICE-ROLE admin
// client (the webhook is not an authenticated user session, so it can't use the
// RLS client). Idempotent: every handler is a plain UPSERT of the current
// state, so Stripe retries are harmless.
//
// Set the endpoint in Stripe → Developers → Webhooks to:
//   https://vacantless-app.vercel.app/api/stripe/webhook
// listening for: checkout.session.completed, customer.subscription.created,
// customer.subscription.updated, customer.subscription.deleted, charge.refunded
// (the last for the refundable pilot deposit).

// S835e (REVIEW-S835 finding 9): Supabase hands back a failed write as a value,
// it does not throw. Unchecked, the route answered 200 and Stripe never sent
// the event again. Throwing here reaches the catch in POST, which releases the
// event claim and answers 500, so Stripe's retry runs it again.
function mustSave(res: unknown, what: string): void {
  const error = (res as { error?: { message?: string } | null } | null | undefined)?.error;
  if (error) throw new Error(`save_failed:${what}:${error.message ?? "unknown"}`);
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs"; // Stripe signature verification needs Node crypto

function customerIdOf(sub: Stripe.Subscription): string | null {
  return typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null;
}

// S713: the Posting add-on columns (migration 0244), read on their own. If the
// read fails (0244 not applied yet) we skip the add-on write and leave the
// plan logic untouched, so a missing column can never break Growth billing.
async function readAddonItemId(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  orgId: string,
): Promise<{ ok: boolean; itemId: string | null }> {
  const { data, error } = await admin
    .from("organizations")
    .select("posting_addon_subscription_item_id")
    .eq("id", orgId)
    .maybeSingle();
  if (error) return { ok: false, itemId: null };
  return {
    ok: true,
    itemId:
      ((data as { posting_addon_subscription_item_id?: string | null } | null)
        ?.posting_addon_subscription_item_id as string | null | undefined) ?? null,
  };
}

async function applyPostingAddon(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  orgId: string,
  sub: Stripe.Subscription,
  opts: { ended: boolean; statusApplies: boolean },
): Promise<{ active: boolean; itemId: string | null } | null> {
  const addonPriceId = postingAddonPriceIds();
  if (addonPriceId.length === 0) return null;
  const existing = await readAddonItemId(admin, orgId);
  if (!existing.ok) return null;
  const next = postingAddonForSubscriptionEvent({
    addonPriceId,
    items: (sub.items?.data ?? []).map((it) => ({ id: it.id, price: { id: it.price?.id ?? null } })),
    status: sub.status,
    statusApplies: opts.statusApplies,
    ended: opts.ended,
    existingItemId: existing.itemId,
  });
  if (!next) return null;
  await admin
    .from("organizations")
    .update({
      posting_addon_active: next.active,
      posting_addon_subscription_item_id: next.itemId,
    })
    .eq("id", orgId);
  return next;
}

// S855b: save one paid Vacantless subscription invoice (0342) for the sales
// partner payout. The event's invoice may lack the payment intent on newer API
// versions, so read it once with payments expanded (best effort). A failed
// save throws, so the event is released and Stripe retries.
async function saveSubscriptionPayment(
  stripe: Stripe,
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  invoice: Stripe.Invoice,
  sub: Stripe.Subscription,
  orgId: string,
) {
  let raw = invoice as unknown as RawPaidInvoice;
  if (!paymentIntentOfInvoice(raw) && typeof raw.id === "string") {
    try {
      const full = await stripe.invoices.retrieve(raw.id, { expand: ["payments"] } as unknown as Stripe.InvoiceRetrieveParams);
      raw = full as unknown as RawPaidInvoice;
    } catch (err) {
      console.error("[stripe-webhook] invoice payments read failed", err instanceof Error ? err.message : err);
    }
  }
  const { data: orgRow } = await admin.from("organizations").select("plan").eq("id", orgId).maybeSingle();
  const interval =
    (sub.items?.data ?? []).map((it) => it.price?.recurring?.interval ?? null).find((v): v is Stripe.Price.Recurring.Interval => !!v) ?? null;
  const row = subscriptionPaymentFromInvoice({
    invoice: raw,
    orgId,
    plan: (orgRow as { plan?: string | null } | null)?.plan ?? null,
    interval,
    addonPriceIds: postingAddonPriceIds(),
  });
  if (!row) return;
  const saved = await recordSubscriptionPayment(admin, row);
  if (!saved.ok) throw new Error(`save_failed:subscription_payment:${saved.error}`);
}

// Apply a subscription's state to its org. `ended` is the cancellation path
// (subscription.deleted): drop the tier back to the free funnel tier and clear
// the sub fields (S299: was 'trial'; 'free' is the permanent no-card landing a
// canceled customer keeps — 1 listing + the standalone tools).
async function applySubscription(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  sub: Stripe.Subscription,
  ended: boolean,
) {
  const customerId = customerIdOf(sub);

  // Resolve the org: prefer the metadata stamped at checkout, else match the
  // Stripe customer id we stored.
  let orgId = (sub.metadata?.org_id as string | undefined) || null;
  if (!orgId && customerId) {
    const { data } = await admin
      .from("organizations")
      .select("id")
      .eq("stripe_customer_id", customerId)
      .limit(1);
    orgId = data?.[0]?.id ?? null;
  }
  if (!orgId) return { matched: false as const };

  if (ended) {
    mustSave(
      await admin
        .from("organizations")
        .update({
          plan: "free",
          subscription_status: "canceled",
          stripe_subscription_id: null,
          current_period_end: null,
          subscription_cancel_at: null,
          // S779: Free has its own one-live-rental rule.
          rental_cap: null,
        })
        .eq("id", orgId),
      "plan_ended",
    );
    await applyPostingAddon(admin, orgId, sub, { ended: true, statusApplies: true });
    return { matched: true as const, orgId, plan: "free" };
  }

  // Read the org's current billing state so a stale, out-of-order `incomplete`
  // event can't clobber a subscription that has already advanced past it.
  const { data: existingRows } = await admin
    .from("organizations")
    .select("plan, subscription_status, stripe_subscription_id")
    .eq("id", orgId)
    .limit(1);
  const existing = (existingRows?.[0] ?? {}) as {
    plan?: string | null;
    subscription_status?: string | null;
    stripe_subscription_id?: string | null;
  };
  const sameSubscription = existing.stripe_subscription_id === sub.id;
  const statusApplies = shouldApplyStatus(
    sub.status,
    existing.subscription_status,
    sameSubscription,
  );

  // S713: with the Posting add-on a sub has two items, in no promised order,
  // so take the item whose price is a plan (one item = the same as before).
  const plans = priceMap();
  const priceId = planPriceIdOfItems(
    (sub.items?.data ?? []).map((it) => ({ id: it.id, price: { id: it.price?.id ?? null } })),
    plans,
  );
  const tier = planForPriceId(priceId, plans);
  // stripe v17 types lag the dahlia runtime, where current_period_end moved onto
  // the subscription item; cast so we can read it without fighting stale types.
  const periodEndSec = subscriptionPeriodEndSeconds(
    sub as unknown as Parameters<typeof subscriptionPeriodEndSeconds>[0],
  );

  const update: Record<string, unknown> = {
    stripe_subscription_id: sub.id,
  };
  // Only write a period end when we actually have one, so a stale event with a
  // missing value can't wipe a good date (the cancel path nulls it explicitly).
  if (periodEndSec != null) {
    update.current_period_end = new Date(periodEndSec * 1000).toISOString();
  }
  if (customerId) update.stripe_customer_id = customerId;
  // S714d: mirror a scheduled cancel (or its undo) so Billing can say
  // "Cancels on <date>". Always written: null clears a resumed subscription.
  const cancelAtSec = subscriptionCancelAtSeconds(
    sub as unknown as Parameters<typeof subscriptionCancelAtSeconds>[0],
    periodEndSec,
  );
  update.subscription_cancel_at = cancelAtSec != null ? new Date(cancelAtSec * 1000).toISOString() : null;
  // S712: the plan follows the subscription STATUS, not just the price. Only
  // active / trialing / past_due grant the tier; an incomplete first payment
  // grants nothing, and unpaid / expired / canceled drop a paying org to free.
  // An unknown price never wipes a plan (planForSubscriptionEvent returns null).
  const nextPlan = planForSubscriptionEvent({
    tier,
    status: sub.status,
    statusApplies,
    existingPlan: existing.plan,
    sameSubscription,
    existingSubscriptionId: existing.stripe_subscription_id,
  });
  if (nextPlan) update.plan = nextPlan;
  // S779: door bands. The rental limit follows the plan price: the
  // grandfathered CA$99 Growth (and Premium, Managed) has none; a band price
  // covers its rentals plus any extra rentals bought on Portfolio. Written only
  // when the plan is written, so a stale event never changes it.
  if (nextPlan) {
    const extraIds = extraRentalPriceIds();
    const extra = (sub.items?.data ?? [])
      .filter((it) => !!it.price?.id && extraIds.includes(it.price.id))
      .reduce((n, it) => n + (it.quantity ?? 0), 0);
    update.rental_cap = isLegacyGrowthPrice(priceId) ? null : bandRentalCap(nextPlan, extra);
  }
  // S702j/S712: moving onto a plan with renter texts switches texts on, on
  // every subscription path (not only checkout). Only on the transition, so a
  // renewal never re-enables texts the owner turned off in Settings.
  if (nextPlan && shouldEnableSmsOnPlanChange(existing.plan, nextPlan)) {
    update.sms_enabled = true;
  }
  // Apply the status unless it's a stale `incomplete` for a sub that already
  // advanced (see shouldApplyStatus).
  if (statusApplies) {
    update.subscription_status = sub.status;
  }

  mustSave(await admin.from("organizations").update(update).eq("id", orgId), "plan");
  // S713: mirror the Posting add-on item onto the org (on iff the item is on a
  // sub whose status grants a plan). Separate write; never touches the plan.
  const addon = await applyPostingAddon(admin, orgId, sub, { ended: false, statusApplies });
  return {
    matched: true as const,
    orgId,
    plan: nextPlan ?? "(unchanged)",
    postingAddon: addon ? addon.active : "(unchanged)",
  };
}

// Record a paid pilot deposit on its org (one-time payment Checkout).
// Idempotent: a replayed event just re-writes the same paid state. Never
// un-refunds — if the org's deposit was already refunded, a late/duplicate
// completed event is ignored.
async function applyDepositPaid(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  session: Stripe.Checkout.Session,
) {
  const orgId =
    (session.metadata?.org_id as string | undefined) ||
    session.client_reference_id ||
    null;
  if (!orgId) return { matched: false as const };

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id ?? null;

  const { data: rows } = await admin
    .from("organizations")
    .select("pilot_deposit_status")
    .eq("id", orgId)
    .limit(1);
  const current = (rows?.[0]?.pilot_deposit_status as string | undefined) ?? "none";
  if (current === "refunded") return { matched: true as const, orgId, skipped: true };

  await admin
    .from("organizations")
    .update({
      pilot_deposit_status: "paid",
      pilot_deposit_payment_intent_id: paymentIntentId,
      pilot_deposit_amount_cents: session.amount_total ?? null,
      pilot_deposit_paid_at: new Date().toISOString(),
    })
    .eq("id", orgId);
  return { matched: true as const, orgId };
}

// Record a one-time concierge pack purchase for the current month. Idempotent:
// Stripe retries reuse the same PaymentIntent id, and the table has a unique
// stripe_payment_intent_id.
async function applyConciergePack(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  session: Stripe.Checkout.Session,
) {
  const orgId =
    (session.metadata?.org_id as string | undefined) ||
    session.client_reference_id ||
    null;
  const period = (session.metadata?.period as string | undefined) || null;
  const rawQuantity = Number(session.metadata?.quantity ?? 0);
  const quantity =
    Number.isFinite(rawQuantity) && rawQuantity > 0
      ? Math.floor(rawQuantity)
      : 0;
  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id ?? null;

  if (!orgId || !period || quantity <= 0 || !paymentIntentId) {
    return { matched: false as const };
  }

  const { error } = await admin.from("concierge_pack_purchases").upsert(
    {
      organization_id: orgId,
      period,
      quantity,
      stripe_payment_intent_id: paymentIntentId,
      amount_cents: session.amount_total ?? null,
    },
    { onConflict: "stripe_payment_intent_id", ignoreDuplicates: true },
  );
  if (error) throw error;
  return { matched: true as const, orgId, period, quantity };
}

// S868e: a paid Fill pack (CA$59, one rental, 30 days). Idempotent on the
// PaymentIntent id (unique), so a Stripe retry writes nothing twice. An error
// (the table missing included) throws, so Stripe retries until it lands.
async function applyFillPack(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  session: Stripe.Checkout.Session,
) {
  const orgId = (session.metadata?.org_id as string | undefined) || session.client_reference_id || null;
  const propertyId = (session.metadata?.property_id as string | undefined) || null;
  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
  if (!orgId || !propertyId || !paymentIntentId || session.payment_status === "unpaid") {
    return { matched: false as const };
  }
  const start = new Date();
  const { error } = await admin.from("fill_packs").upsert(
    {
      organization_id: orgId,
      property_id: propertyId,
      stripe_payment_intent: paymentIntentId,
      amount_cents: session.amount_total ?? null,
      starts_at: start.toISOString(),
      ends_at: fillPackEndsAt(start).toISOString(),
    },
    { onConflict: "stripe_payment_intent", ignoreDuplicates: true },
  );
  if (error) throw error;
  return { matched: true as const, orgId, propertyId };
}

// S868e: a fully refunded Fill pack ends now. Matched by PaymentIntent id; a
// charge that is not a pack matches no row. A missing table (0363 not
// applied) is not an error here, so other refunds still go through.
async function applyFillPackRefund(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  charge: Stripe.Charge,
) {
  const fullyRefunded =
    charge.refunded === true ||
    (typeof charge.amount_refunded === "number" &&
      typeof charge.amount === "number" &&
      charge.amount > 0 &&
      charge.amount_refunded >= charge.amount);
  if (!fullyRefunded) return { matched: false as const };
  const paymentIntentId =
    typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
  if (!paymentIntentId) return { matched: false as const };
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("fill_packs")
    .update({ refunded_at: now, ends_at: now })
    .eq("stripe_payment_intent", paymentIntentId)
    .is("refunded_at", null)
    .select("id");
  if (error) {
    const code = (error as { code?: string }).code ?? "";
    if (code === "42P01" || code === "PGRST205") return { matched: false as const };
    throw error;
  }
  return { matched: (data ?? []).length > 0 };
}

// Flip a paid deposit to 'refunded' when its charge is fully refunded. Matches
// the org by the stored PaymentIntent id. Order-independent (audit C4): it acts
// on any matched org whose deposit isn't already 'refunded', regardless of the
// current status string, so a refund event delivered out of order (e.g. after a
// later status write) can't leave the org stuck on 'paid'. Idempotent: a replay
// once 'refunded' is a no-op. A partial refund leaves the deposit 'paid'.
//
// Residual (acceptable): the PI id is only stored at deposit-paid time, so a
// refund delivered strictly BEFORE the deposit-paid write matches nothing. In
// practice the refund is a manual end-of-pilot action months after payment, so
// that ordering does not occur; if it ever did, re-driving the refund event
// (Stripe dashboard "resend") after the paid row lands resolves it.
async function applyDepositRefund(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  charge: Stripe.Charge,
) {
  const fullyRefunded =
    charge.refunded === true ||
    (typeof charge.amount_refunded === "number" &&
      typeof charge.amount === "number" &&
      charge.amount_refunded >= charge.amount &&
      charge.amount > 0);
  if (!fullyRefunded) return { matched: false as const };

  const paymentIntentId =
    typeof charge.payment_intent === "string"
      ? charge.payment_intent
      : charge.payment_intent?.id ?? null;
  if (!paymentIntentId) return { matched: false as const };

  const { data: rows } = await admin
    .from("organizations")
    .select("id, pilot_deposit_status")
    .eq("pilot_deposit_payment_intent_id", paymentIntentId)
    .limit(1);
  const org = rows?.[0] as { id?: string; pilot_deposit_status?: string } | undefined;
  if (!org?.id) return { matched: false as const };
  // Already refunded: idempotent no-op (don't re-write).
  if (org.pilot_deposit_status === "refunded") {
    return { matched: true as const, orgId: org.id, skipped: true };
  }

  await admin
    .from("organizations")
    .update({ pilot_deposit_status: "refunded" })
    .eq("id", org.id);
  return { matched: true as const, orgId: org.id };
}

// ---------------------------------------------------------------------------
// Increment 4 — reconcile a CONNECTED-account (rent rail) event onto its
// tenancy. These events arrive with `event.account` set; the POST handler
// routes them here BEFORE the platform-billing switch so a rent event can never
// be misread as a platform event. We match the tenancy by stripe_subscription_id
// and write the rent status + synced_at via the service-role admin client (the
// webhook is not an RLS user session). Idempotent: every handler is a plain
// status UPSERT, so Stripe retries are harmless. The shouldApplyRentStatus
// guard stops a late invoice event from resurrecting a canceled subscription.
// ---------------------------------------------------------------------------
/**
 * S881n / gate J2: a rent debit refunded in full is no longer rent received.
 * Takes out only our own ledger row for that invoice (an in_ id is unique
 * across Stripe). Newer webhook versions send a charge with no invoice on it,
 * so when it is missing the charge is read again through the SDK, whose pinned
 * version still carries it.
 */
async function removeRefundedRent(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  stripe: Stripe,
  event: Stripe.Event,
): Promise<{ removed: number; reason?: string }> {
  type RefundCharge = Parameters<typeof refundedRentInvoiceId>[0];
  const charge = event.data.object as unknown as NonNullable<RefundCharge> & { id?: string };
  let invoiceId = refundedRentInvoiceId(charge);
  const full = charge.refunded === true || (typeof charge.amount === "number" && typeof charge.amount_refunded === "number" && charge.amount > 0 && charge.amount_refunded >= charge.amount);
  if (!invoiceId && full && typeof charge.id === "string" && event.account) {
    const again = await stripe.charges.retrieve(charge.id, {}, { stripeAccount: event.account });
    invoiceId = refundedRentInvoiceId(again as unknown as RefundCharge);
  }
  if (!invoiceId) return { removed: 0, reason: full ? "no_invoice" : "not_full_refund" };
  const gone = await admin.from("rent_payments").delete().eq("source", "stripe").eq("reference", invoiceId).select("id");
  if (gone.error) throw new Error(`save_failed:rent_refund:${gone.error.message}`);
  return { removed: (gone.data ?? []).length };
}

/**
 * S881u: a dispute on a rent debit, on the landlord's own Stripe account.
 * The dispute names a charge; the charge (read through the SDK, whose pinned
 * version carries it) names the invoice our ledger row is keyed on.
 */
async function applyRentDispute(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  stripe: Stripe,
  event: Stripe.Event,
): Promise<{ action: string | null; changed: number; reason?: string }> {
  const action = disputeRentAction(event.type);
  const chargeId = disputedChargeId(event.data.object as unknown as Parameters<typeof disputedChargeId>[0]);
  if (!action || !chargeId || !event.account) return { action, changed: 0, reason: "no_charge" };
  const opts = { stripeAccount: event.account };
  const charge = (await stripe.charges.retrieve(chargeId, {}, opts)) as unknown as { invoice?: string | { id?: string | null } | null };
  const invoiceId = typeof charge.invoice === "string" ? charge.invoice : typeof charge.invoice?.id === "string" ? charge.invoice.id : "";
  if (!invoiceId) return { action, changed: 0, reason: "no_invoice" };

  if (action === "remove") {
    const gone = await admin.from("rent_payments").delete().eq("source", "stripe").eq("reference", invoiceId).select("id");
    if (gone.error) throw new Error(`save_failed:rent_dispute:${gone.error.message}`);
    return { action, changed: (gone.data ?? []).length };
  }

  // restore: the same row invoice.paid wrote, found the same way.
  const invoice = await stripe.invoices.retrieve(invoiceId, {}, opts);
  const subscriptionId = subscriptionIdOfInvoice(invoice as unknown as Parameters<typeof subscriptionIdOfInvoice>[0]);
  if (!subscriptionId) return { action, changed: 0, reason: "no_subscription_id" };
  const { data: rows } = await admin.from("tenancies").select("id, organization_id").eq("stripe_subscription_id", subscriptionId).limit(1);
  const tenancy = rows?.[0] as { id?: string; organization_id?: string } | undefined;
  if (!tenancy?.id || !tenancy.organization_id) return { action, changed: 0, reason: "no_tenancy" };
  const row = rentRowFromPaidInvoice(invoice as unknown as PaidRentInvoice, { organizationId: tenancy.organization_id, tenancyId: tenancy.id }, null);
  if (!row) return { action, changed: 0, reason: "no_row" };
  const res = await admin.from("rent_payments").insert(row);
  if (isDuplicateRow(res.error)) return { action, changed: 0, reason: "already_there" };
  mustSave(res, "rent_dispute_restore");
  return { action, changed: 1 };
}

async function reconcileRent(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  event: Stripe.Event,
) {
  if (!isRentReconcileEvent(event.type)) return { matched: false as const, reason: "ignored" };

  // Resolve the subscription id + (for subscription events) its current status.
  let subscriptionId: string | null = null;
  let subStatus: string | null = null;
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const sub = event.data.object as Stripe.Subscription;
    subscriptionId = typeof sub.id === "string" ? sub.id : null;
    subStatus = typeof sub.status === "string" ? sub.status : null;
  } else {
    // invoice.paid / invoice.payment_failed
    const invoice = event.data.object as Stripe.Invoice;
    subscriptionId = subscriptionIdOfInvoice(
      invoice as unknown as Parameters<typeof subscriptionIdOfInvoice>[0],
    );
  }
  if (!subscriptionId) return { matched: false as const, reason: "no_subscription_id" };

  const nextStatus = rentStatusFromEvent(event.type, subStatus);
  if (!nextStatus) return { matched: false as const, reason: "no_status" };

  const { data: rows } = await admin
    .from("tenancies")
    .select("id, organization_id, stripe_subscription_status")
    .eq("stripe_subscription_id", subscriptionId)
    .limit(1);
  const tenancy = rows?.[0] as
    | { id?: string; organization_id?: string; stripe_subscription_status?: string | null }
    | undefined;
  if (!tenancy?.id) return { matched: false as const, reason: "no_tenancy" };

  // Don't let a straggling invoice event flip a terminal 'canceled' sub.
  if (!shouldApplyRentStatus(tenancy.stripe_subscription_status, event.type)) {
    return { matched: true as const, tenancyId: tenancy.id, skipped: true };
  }

  mustSave(
    await admin
      .from("tenancies")
      .update({
        stripe_subscription_status: nextStatus,
        stripe_subscription_synced_at: new Date().toISOString(),
      })
      .eq("id", tenancy.id),
    "rent_status",
  );
  // S878c: a cleared debit is rent received. One ledger row per invoice; a
  // resent event hits the unique index and is taken as already recorded.
  if (event.type === "invoice.paid" && tenancy.organization_id) {
    const row = rentRowFromPaidInvoice(
      event.data.object as unknown as PaidRentInvoice,
      { organizationId: tenancy.organization_id, tenancyId: tenancy.id },
      typeof event.created === "number" ? event.created : null,
    );
    if (row) {
      const res = await admin.from("rent_payments").insert(row);
      if (!isDuplicateRow(res.error)) mustSave(res, "rent_payment");
    }
  }
  // S835b (REVIEW-S835 finding 5): tell the owners a rent payment failed.
  // Each Stripe event is taken once (claimStripeEvent), so this sends once.
  // Never throws: a failed email must not make Stripe resend the event.
  if (event.type === "invoice.payment_failed") {
    const amountDue = (event.data.object as Stripe.Invoice).amount_due;
    // S835c: the fee as an expense, and an NSF charge on the tenancy. One
    // per failed invoice; never throws.
    const failedInvoice = event.data.object as Stripe.Invoice;
    await recordStripeNsf(admin, {
      tenancyId: tenancy.id,
      invoiceId: typeof failedInvoice.id === "string" ? failedInvoice.id : null,
      amountDueCents: typeof amountDue === "number" ? amountDue : null,
      incurredOn: new Date((typeof event.created === "number" ? event.created : Date.now() / 1000) * 1000).toISOString().slice(0, 10),
    });
    await notifyRentPaymentFailed(admin, tenancy.id, typeof amountDue === "number" ? amountDue : null).catch((e) =>
      console.error("[stripe-webhook] rent failed notice", e instanceof Error ? e.message : e),
    );
  }
  return { matched: true as const, tenancyId: tenancy.id, status: nextStatus };
}

// S797b: a tenant finishing the bank authorization on a landlord's connected
// account. The event is checkout.session.completed with event.account set. We
// match the tenancy by its stored setup session id, re-read the session (with
// its SetupIntent) on that account, and store the payment method + mandate
// status, exactly what "Refresh status" does by hand. Idempotent: a plain
// status write, so a Stripe retry is harmless.
async function reconcileMandate(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  stripe: NonNullable<ReturnType<typeof getStripe>>,
  event: Stripe.Event,
) {
  const session = event.data.object as Stripe.Checkout.Session;
  if (session.mode !== "setup" || typeof session.id !== "string" || !event.account) {
    return { matched: false as const, reason: "not_setup_session" };
  }
  const { data: rows } = await admin
    .from("tenancies")
    .select("id")
    .eq("stripe_setup_session_id", session.id)
    .limit(1);
  let tenancyId = (rows?.[0] as { id?: string } | undefined)?.id;
  // S835b (REVIEW-S835 finding 4): the tenant finished on an earlier link than
  // the one saved. Match by the Stripe customer, which is one per tenancy.
  let viaCustomer = false;
  if (!tenancyId) {
    const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id ?? null;
    if (customerId) {
      const { data: byCustomer } = await admin
        .from("tenancies")
        .select("id")
        .eq("stripe_customer_id", customerId)
        .limit(2);
      if ((byCustomer ?? []).length === 1) {
        tenancyId = (byCustomer![0] as { id: string }).id;
        viaCustomer = true;
      }
    }
  }
  if (!tenancyId) return { matched: false as const, reason: "no_tenancy" };

  const full = await stripe.checkout.sessions.retrieve(
    session.id,
    { expand: ["setup_intent"] },
    { stripeAccount: event.account },
  );
  const parsed = parseSetupSession(full as Parameters<typeof parseSetupSession>[0]);
  if (!parsed.ok) return { matched: false as const, reason: "unparsed" };

  // An earlier link only counts when the tenant really finished on it.
  if (viaCustomer && parsed.mandateStatus !== "active") {
    return { matched: false as const, reason: "older_link_not_finished" };
  }
  mustSave(
    await admin
      .from("tenancies")
      .update({
        stripe_payment_method_id: parsed.paymentMethodId,
        stripe_mandate_status: parsed.mandateStatus,
        ...(viaCustomer ? { stripe_setup_session_id: session.id } : {}),
        stripe_rent_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenancyId),
    "mandate",
  );
  return { matched: true as const, tenancyId, mandate: parsed.mandateStatus };
}

export async function POST(req: NextRequest) {
  const stripe = getStripe();
  // Two webhook surfaces, two destinations, two signing secrets:
  //   STRIPE_WEBHOOK_SECRET          — the PLATFORM "Your account" destination
  //                                    (org billing: checkout, subscriptions).
  //   STRIPE_CONNECT_WEBHOOK_SECRET  — the CONNECTED-accounts destination
  //                                    (the rent rail: per-landlord acct events).
  // Stripe signs each destination's payloads with that destination's own secret,
  // so we try each configured secret in turn (constructEvent throws on a secret
  // mismatch). Connect secret is OPTIONAL — if unset we behave exactly as before
  // (platform-only), so this stays backward compatible until the connect
  // destination is created + its secret added to env.
  const secrets = [
    process.env.STRIPE_WEBHOOK_SECRET,
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
  ].filter((s): s is string => !!s);
  if (!stripe || secrets.length === 0) {
    // Not configured yet — acknowledge so Stripe doesn't disable the endpoint.
    return NextResponse.json({ ok: false, reason: "not_configured" }, { status: 200 });
  }

  const body = await req.text();
  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    return NextResponse.json({ ok: false, reason: "no_signature" }, { status: 400 });
  }

  let event: Stripe.Event | null = null;
  let lastError = "invalid signature";
  for (const secret of secrets) {
    try {
      event = stripe.webhooks.constructEvent(body, sig, secret);
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : "invalid signature";
    }
  }
  if (!event) {
    return NextResponse.json({ ok: false, reason: `bad_signature:${lastError}` }, { status: 400 });
  }

  const admin = createAdminClient();
  if (!admin) {
    // Verified but we can't write — surface it (Stripe will retry).
    return NextResponse.json(
      { ok: false, reason: "service_role_not_configured" },
      { status: 500 },
    );
  }

  // S748c: take each event once. A repeat delivery is acknowledged and skipped.
  const claim = await claimStripeEvent(admin, event.id, event.type);
  if (claim === "duplicate") {
    return NextResponse.json({ ok: true, type: event.type, duplicate: true }, { status: 200 });
  }

  try {
    // CONNECTED-account (rent rail) events carry event.account (the acct_... id).
    // They are a different surface from the PLATFORM billing events below (org
    // plans, no event.account), so route them to tenancy reconciliation and
    // return BEFORE the platform switch — a rent event must never be read as a
    // platform-billing event.
    if (event.account) {
      if (event.type === "checkout.session.completed") {
        const m = await reconcileMandate(admin, stripe, event);
        return NextResponse.json(
          { ok: true, type: event.type, account: event.account, mandate: m },
          { status: 200 },
        );
      }
      // Gate J2: rent is charged on the landlord's own Stripe account, so its
      // refund arrives here, not in the platform switch below.
      if (event.type === "charge.refunded") {
        const removed = await removeRefundedRent(admin, stripe, event);
        return NextResponse.json({ ok: true, type: event.type, account: event.account, rent_refund: removed }, { status: 200 });
      }
      // S881u: a disputed rent debit. Money pulled back takes the row out;
      // money returned puts it back.
      if (disputeRentAction(event.type)) {
        const d = await applyRentDispute(admin, stripe, event);
        return NextResponse.json({ ok: true, type: event.type, account: event.account, rent_dispute: d }, { status: 200 });
      }
      const r = await reconcileRent(admin, event);
      return NextResponse.json(
        { ok: true, type: event.type, account: event.account, rent: r },
        { status: 200 },
      );
    }

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.metadata?.kind === "concierge_pack") {
          await applyConciergePack(admin, session);
          break;
        }
        if (session.metadata?.kind === "fill_pack") {
          await applyFillPack(admin, session);
          break;
        }
        // The one-time pilot deposit is recognized SOLELY by its stamped kind
        // (audit C3). startDepositCheckout always sets metadata.kind='pilot_deposit'
        // on the session, so this is precise; a future one-time payment Checkout
        // for anything else won't be misrouted to applyDepositPaid (it would fall
        // through, find no subscription, and be a harmless no-op).
        if (session.metadata?.kind === "pilot_deposit") {
          await applyDepositPaid(admin, session);
          break;
        }
        const subId =
          typeof session.subscription === "string"
            ? session.subscription
            : session.subscription?.id ?? null;
        if (subId) {
          const sub = await stripe.subscriptions.retrieve(subId);
          // Carry the org id from the checkout session if the sub lacks it.
          if (!sub.metadata?.org_id && session.client_reference_id) {
            sub.metadata = { ...(sub.metadata ?? {}), org_id: session.client_reference_id };
          }
          // S702j/S712: applySubscription switches renter texts on when the
          // org moves onto a plan that includes them (every subscription
          // event, not only this one). They can still turn it off in Settings.
          await applySubscription(admin, sub, false);
          // S726h: founding-price stamp. A FOUNDING10 checkout locks the
          // price for 12 months from sign-up, written on the subscription.
          try {
            const withDiscounts = await stripe.subscriptions.retrieve(subId, { expand: ["discounts"] });
            const stamp = foundingStampMetadata({
              subscription: withDiscounts,
              session,
              createdSec: withDiscounts.created,
              existingMetadata: withDiscounts.metadata as Record<string, string>,
            });
            if (stamp) {
              await stripe.subscriptions.update(subId, {
                metadata: { ...(withDiscounts.metadata ?? {}), ...(sub.metadata ?? {}), ...stamp },
              });
            }
          } catch (err) {
            console.error("[stripe-webhook] founding stamp failed", err instanceof Error ? err.message : err);
          }
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        await applySubscription(admin, event.data.object as Stripe.Subscription, false);
        break;
      }
      case "customer.subscription.deleted": {
        await applySubscription(admin, event.data.object as Stripe.Subscription, true);
        break;
      }
      case "invoice.paid":
      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = subscriptionIdOfInvoice(invoice as unknown as RawStripeInvoice);
        if (subId) {
          const sub = await stripe.subscriptions.retrieve(subId);
          const applied = await applySubscription(admin, sub, false);
          // S855b: keep the payment for the partner payout (0342).
          if (applied.matched && applied.orgId) {
            await saveSubscriptionPayment(stripe, admin, invoice, sub, applied.orgId);
          }
          // S746b: a referred landlord's first real payment earns both sides a
          // $99 credit. Idempotent on org_invites.referral_credit_at; never throws.
          if (applied.matched && applied.orgId) {
            const credit = await grantReferralCredit(stripe, admin, applied.orgId, invoice);
            if (credit.granted) console.log("[stripe-webhook] referral credit granted", credit);
            else if (credit.reason !== "no_referral" && credit.reason !== "already_credited") {
              console.log("[stripe-webhook] referral credit skipped", credit.reason);
            }
          }
        }
        break;
      }
      case "charge.refunded": {
        // (A refunded RENT debit is handled above, with the connected-account events.)
        await applyDepositRefund(admin, event.data.object as Stripe.Charge);
        // S868e: a refunded Fill pack ends now.
        await applyFillPackRefund(admin, event.data.object as Stripe.Charge);
        // S855b: a refunded subscription payment (no saved payment: nothing to do).
        const refund = refundFromCharge(event.data.object as unknown as Parameters<typeof refundFromCharge>[0]);
        if (refund) {
          const r = await recordSubscriptionRefund(admin, refund);
          if (r.error) throw new Error(`save_failed:subscription_refund:${r.error}`);
        }
        break;
      }
      default:
        // Ignore everything else; acknowledge so Stripe stops retrying.
        break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "handler_error";
    // S748c: let Stripe's retry run this event again.
    if (claim === "new") await releaseStripeEvent(admin, event.id);
    return NextResponse.json({ ok: false, reason: message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, type: event.type }, { status: 200 });
}
