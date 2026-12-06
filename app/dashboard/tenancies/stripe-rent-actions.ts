"use server";

import type Stripe from "stripe";
import { mandateCoversSubscriptions } from "@/lib/stripe-connect";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { getStripe } from "@/lib/stripe";
import { canCollectRentByPlan } from "@/lib/billing";
import {
  validateStripeTenant,
  buildCustomerCreateParams,
  buildSetupSessionParams,
  parseSetupSession,
  validateRentSubscriptionPrereqs,
  buildSubscriptionParams,
  parseSubscription,
  isoToUnixSeconds,
  validateStripeRentUpdate,
  selectActiveSchedulePhase,
  scheduleStillRunning,
  canCreateRentSubscription,
  rentSubscriptionIdempotencyKey,
  findLiveRentSubscription,
  reusableSetupLink,
} from "@/lib/stripe-connect";
import { stopTenancyStripeRent, scheduleTenancyRentStopAfterNext } from "@/lib/stripe-rent-stop";
import type { N1Snapshot } from "@/lib/n1-render";
import { isValidProcessDate } from "@/lib/rotessa";

// Stripe Connect rent mandate actions for a tenancy (platform pivot step 2,
// ALT provider, increment 2; S215). Sibling of rotessa-actions.ts.
//
// Collects a PAD/ACH mandate from the tenancy's PRIMARY tenant on the
// LANDLORD's connected account (all Stripe calls carry the Stripe-Account
// header = direct charges; the tenant authorizes the landlord directly). We
// store only Stripe identifiers + a mandate status — never bank numbers.
// Guarded on manage_rent (owner_admin + operator). REDIRECT-based (S170 WATCH).

const APP_BASE_URL = (
  process.env.NEXT_PUBLIC_APP_URL || "https://vacantless-app.vercel.app"
).replace(/\/+$/, "");

function tenancyPath(id: string): string {
  return `/dashboard/tenancies/${id}`;
}

type PrimaryTenant = { name: string | null; email: string | null; phone: string | null };
type TenancyRow = {
  id: string;
  stripe_customer_id: string | null;
  stripe_setup_session_id: string | null;
  tenants: PrimaryTenant[];
};

// Start (or restart) tenant bank authorization: ensure a Stripe customer on the
// connected account, create a hosted Checkout SETUP session for the right
// bank-debit method, store the references, and redirect to the hosted URL. The
// operator can complete it as a walkthrough or copy the URL to send the tenant.
export async function startStripeRentMandate(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);
  // S868e: PAD rent is on paid plans. Free records rent by hand.
  if (!canCollectRentByPlan(org.plan)) redirect(`${tenancyPath(tenancyId)}?striperent=plan`);

  const stripe = getStripe();
  if (!stripe) redirect(`${tenancyPath(tenancyId)}?striperent=notconfigured`);

  const supabase = createClient();

  // The org's connected account must be onboarded + able to charge.
  const { data: cData } = await supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id, country, charges_enabled")
    .eq("organization_id", org.id)
    .limit(1);
  const connect = cData?.[0] as
    | { connected_account_id: string; country: string | null; charges_enabled: boolean }
    | undefined;
  if (!connect?.connected_account_id) redirect(`${tenancyPath(tenancyId)}?striperent=notconnected`);
  if (!connect.charges_enabled) redirect(`${tenancyPath(tenancyId)}?striperent=notready`);

  // Tenancy + primary tenant (RLS scopes to this org).
  const { data: tData } = await supabase
    .from("tenancies")
    .select("id, stripe_customer_id, stripe_setup_session_id, tenants!inner(name, email, phone, is_primary)")
    .eq("id", tenancyId)
    .eq("tenants.is_primary", true)
    .maybeSingle();
  const tenancy = tData as unknown as TenancyRow | null;
  if (!tenancy) redirect(`${tenancyPath(tenancyId)}?striperent=noprimary`);

  const primary = tenancy.tenants?.[0];
  const check = validateStripeTenant({ name: primary?.name, email: primary?.email, phone: primary?.phone });
  if (!check.ok) {
    const code = !primary?.email ? "noemail" : "noname";
    redirect(`${tenancyPath(tenancyId)}?striperent=${code}`);
  }
  // `check` is the ok branch past this point.
  const tenant = check.ok ? check.value : null!;

  const stripeAccount = connect.connected_account_id;

  try {
    // Reuse an existing customer on the connected account, else create one.
    let customerId = tenancy.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe!.customers.create(
        buildCustomerCreateParams(tenant, tenancyId),
        { stripeAccount },
      );
      customerId = customer.id;
    }

    // S835b (REVIEW-S835 finding 4): keep the link already made while it still
    // works. A new link each press left the tenant finishing on an old one
    // that nothing was watching. The link is shown on the tenancy with a Copy
    // button, so the landlord sends it and never fills it in by mistake.
    if (tenancy.stripe_setup_session_id) {
      try {
        const prior = await stripe!.checkout.sessions.retrieve(tenancy.stripe_setup_session_id, {}, { stripeAccount });
        if (reusableSetupLink(prior, Math.floor(Date.now() / 1000))) {
          await supabase
            .from("tenancies")
            .update({ stripe_mandate_status: "pending", updated_at: new Date().toISOString() })
            .eq("id", tenancyId);
          redirect(`${tenancyPath(tenancyId)}?striperent=linkready#rent-collection`);
        }
      } catch (err) {
        if (err && typeof err === "object" && "digest" in err) throw err;
        // Could not read the old link: make a new one below.
      }
    }

    const session = await stripe!.checkout.sessions.create(
      buildSetupSessionParams({
        country: connect.country,
        customerId: customerId!,
        successUrl: `${APP_BASE_URL}/rent-authorized`,
        cancelUrl: `${APP_BASE_URL}/rent-authorized?canceled=1`,
      }),
      { stripeAccount },
    );

    await supabase
      .from("tenancies")
      .update({
        stripe_customer_id: customerId,
        stripe_setup_session_id: session.id,
        stripe_mandate_status: "pending",
        stripe_rent_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenancyId);

    if (!session.url) redirect(`${tenancyPath(tenancyId)}?striperent=linkfail`);
    redirect(`${tenancyPath(tenancyId)}?striperent=linkready#rent-collection`);
  } catch (err) {
    // redirect() throws a special digest error — re-throw so Next navigates.
    if (err && typeof err === "object" && "digest" in err) throw err;
    // S816h: say why (the default_for 400 was swallowed here).
    console.error("[stripe-rent] setup session failed:", err instanceof Error ? err.message : String(err));
    redirect(`${tenancyPath(tenancyId)}?striperent=createfail`);
  }
}

// Refresh the mandate status: re-read the setup session (with its SetupIntent)
// on the connected account and store the resulting payment method + status.
export async function refreshStripeRentMandate(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);

  const stripe = getStripe();
  if (!stripe) redirect(`${tenancyPath(tenancyId)}?striperent=notconfigured`);

  const supabase = createClient();

  const { data: cData } = await supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id")
    .eq("organization_id", org.id)
    .limit(1);
  const stripeAccount = (cData?.[0] as { connected_account_id: string } | undefined)?.connected_account_id;
  if (!stripeAccount) redirect(`${tenancyPath(tenancyId)}?striperent=notconnected`);

  const { data: tData } = await supabase
    .from("tenancies")
    .select("id, stripe_setup_session_id")
    .eq("id", tenancyId)
    .maybeSingle();
  const tenancy = tData as { id: string; stripe_setup_session_id: string | null } | null;
  if (!tenancy?.stripe_setup_session_id) redirect(`${tenancyPath(tenancyId)}?striperent=nosession`);

  try {
    const session = await stripe!.checkout.sessions.retrieve(
      tenancy.stripe_setup_session_id,
      { expand: ["setup_intent"] },
      { stripeAccount },
    );
    const parsed = parseSetupSession(session as Parameters<typeof parseSetupSession>[0]);
    if (!parsed.ok) redirect(`${tenancyPath(tenancyId)}?striperent=syncfail`);

    await supabase
      .from("tenancies")
      .update({
        stripe_payment_method_id: parsed.paymentMethodId,
        stripe_mandate_status: parsed.mandateStatus,
        stripe_rent_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenancyId);
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    redirect(`${tenancyPath(tenancyId)}?striperent=syncfail`);
  }

  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=synced`);
}

// ===========================================================================
// Increment 3 — create a monthly rent subscription off the saved payment
// method. Requires an active mandate (increment 2) + a rent amount. Idempotent
// on stripe_subscription_id. Bills the tenant monthly at the tenancy rent,
// starting on the chosen first-charge date.
// ===========================================================================

type SubTenancyRow = {
  id: string;
  rent_cents: number | null;
  stripe_customer_id: string | null;
  stripe_payment_method_id: string | null;
  stripe_mandate_status: string | null;
  stripe_subscription_id: string | null;
  stripe_subscription_status: string | null;
  stripe_setup_session_id: string | null;
};

export async function createStripeRentSubscription(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");
  const firstChargeIso = String(formData.get("first_charge_date") ?? "").trim();

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);
  // S868e: PAD rent is on paid plans. Free records rent by hand.
  if (!canCollectRentByPlan(org.plan)) redirect(`${tenancyPath(tenancyId)}?striperent=plan`);

  const stripe = getStripe();
  if (!stripe) redirect(`${tenancyPath(tenancyId)}?striperent=notconfigured`);

  const supabase = createClient();

  const { data: cData } = await supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id, country, charges_enabled")
    .eq("organization_id", org.id)
    .limit(1);
  const connect = cData?.[0] as
    | { connected_account_id: string; country: string | null; charges_enabled: boolean }
    | undefined;
  if (!connect?.connected_account_id) redirect(`${tenancyPath(tenancyId)}?striperent=notconnected`);
  if (!connect.charges_enabled) redirect(`${tenancyPath(tenancyId)}?striperent=notready`);

  const { data: tData } = await supabase
    .from("tenancies")
    .select("id, rent_cents, stripe_customer_id, stripe_payment_method_id, stripe_mandate_status, stripe_subscription_id, stripe_subscription_status, stripe_setup_session_id")
    .eq("id", tenancyId)
    .maybeSingle();
  const tenancy = tData as SubTenancyRow | null;
  if (!tenancy) redirect("/dashboard/tenancies");
  // A stopped (canceled / expired) subscription no longer blocks a restart.
  if (
    !canCreateRentSubscription({
      subscriptionId: tenancy.stripe_subscription_id,
      subscriptionStatus: tenancy.stripe_subscription_status,
    })
  ) {
    redirect(`${tenancyPath(tenancyId)}?striperent=subalready`);
  }
  if (!tenancy.stripe_customer_id) redirect(`${tenancyPath(tenancyId)}?striperent=nocustomer`);

  const prereq = validateRentSubscriptionPrereqs({
    mandateStatus: tenancy.stripe_mandate_status,
    paymentMethodId: tenancy.stripe_payment_method_id,
    amountCents: tenancy.rent_cents,
  });
  if (!prereq.ok) {
    const code = prereq.code === "no_mandate" ? "nomandate" : prereq.code === "no_rent" ? "norent" : "nopm";
    redirect(`${tenancyPath(tenancyId)}?striperent=${code}`);
  }
  // past this point prereq is the ok branch
  const ok = prereq.ok ? prereq : null!;

  // S816h: the bank authorization must cover subscriptions, or the first debit
  // stays incomplete and Stripe ends the subscription (the $5 test, 2026-11-18).
  // Authorizations made before S816h don't; the tenant authorizes again.
  if (tenancy.stripe_setup_session_id) {
    try {
      const session = await stripe!.checkout.sessions.retrieve(
        tenancy.stripe_setup_session_id,
        { expand: ["setup_intent.mandate"] },
        { stripeAccount: connect.connected_account_id },
      );
      const mandate = (session.setup_intent as { mandate?: unknown } | null)?.mandate as
        | { payment_method_details?: { acss_debit?: { default_for?: string[] } ; type?: string } }
        | null
        | undefined;
      if (!mandateCoversSubscriptions(mandate)) {
        redirect(`${tenancyPath(tenancyId)}?striperent=reauthorize`);
      }
    } catch (err) {
      if (err && typeof err === "object" && "digest" in err) throw err;
      console.error("[stripe-rent] mandate check failed:", err instanceof Error ? err.message : String(err));
      // S835f (REVIEW-S835): do not schedule rent on an authorization we could
      // not check. An unchecked one is how the first $5 test failed (S816h).
      redirect(`${tenancyPath(tenancyId)}?striperent=mandatecheck`);
    }
  }

  // First-charge date: must be at least 2 business days out (same rule as the
  // Rotessa rail). Convert to a future billing_cycle_anchor.
  const todayIso = new Date().toISOString().slice(0, 10);
  if (!isValidProcessDate(firstChargeIso, todayIso)) {
    redirect(`${tenancyPath(tenancyId)}?striperent=baddate`);
  }
  const anchorUnix = isoToUnixSeconds(firstChargeIso);

  try {
    // S835a: never a second subscription for one tenancy. If Stripe already
    // has a live Vacantless rent subscription for this tenant (a save that
    // failed after Stripe said yes, or a second tab), show that one here
    // instead of creating another debit.
    const existing = await stripe!.subscriptions.list(
      { customer: tenancy.stripe_customer_id!, status: "all", limit: 20 },
      { stripeAccount: connect.connected_account_id },
    );
    const liveAtStripe = findLiveRentSubscription(
      (existing.data ?? []) as unknown as Parameters<typeof findLiveRentSubscription>[0],
    );
    if (liveAtStripe) {
      const { error: adoptErr } = await supabase
        .from("tenancies")
        .update({
          stripe_subscription_id: liveAtStripe.id,
          stripe_subscription_status: liveAtStripe.status,
          stripe_subscription_synced_at: new Date().toISOString(),
          rent_stop_after: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", tenancyId);
      redirect(`${tenancyPath(tenancyId)}?striperent=${adoptErr ? "subsavefail" : "subadopted"}`);
    }

    // Subscription items' price_data needs an existing Product id (inline
    // product_data is rejected by the Subscriptions API), so create a rent
    // Product on the connected account first.
    const product = await stripe!.products.create(
      { name: "Monthly rent", metadata: { source: "vacantless_rent", tenancy_id: tenancyId } },
      { stripeAccount: connect.connected_account_id },
    );
    const sub = await stripe!.subscriptions.create(
      buildSubscriptionParams({
        customerId: tenancy.stripe_customer_id!,
        paymentMethodId: ok.paymentMethodId,
        productId: product.id,
        country: connect.country,
        amountCents: ok.amountCents,
        anchorUnix,
        tenancyId,
      }) as unknown as Stripe.SubscriptionCreateParams,
      {
        stripeAccount: connect.connected_account_id,
        // S835a: a repeated create gets the same subscription back.
        idempotencyKey: rentSubscriptionIdempotencyKey({
          tenancyId,
          amountCents: ok.amountCents,
          firstChargeIso,
          previousSubscriptionId: tenancy.stripe_subscription_id,
        }),
      },
    );
    const parsed = parseSubscription(sub as Parameters<typeof parseSubscription>[0]);
    if (!parsed.ok) redirect(`${tenancyPath(tenancyId)}?striperent=subfail`);

    const { error: saveErr } = await supabase
      .from("tenancies")
      .update({
        stripe_subscription_id: parsed.subscriptionId,
        stripe_subscription_status: parsed.status,
        stripe_subscription_synced_at: new Date().toISOString(),
        rent_stop_after: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenancyId);
    if (saveErr) {
      // S835a: Stripe has the subscription but this page could not record it.
      // Nothing is cancelled: pressing the button again finds it at Stripe
      // (the list above) and shows it here, with no second debit.
      console.error("[stripe-rent] subscription made but not saved:", parsed.subscriptionId, saveErr.message);
      redirect(`${tenancyPath(tenancyId)}?striperent=subsavefail`);
    }
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    // Surface the real Stripe error instead of swallowing it (S216 pattern):
    // log it server-side AND pass a short reason to the page via the redirect.
    const reason =
      (err && typeof err === "object"
        ? ((err as { message?: string }).message ??
            (err as { raw?: { message?: string } }).raw?.message)
        : String(err)) || "unknown error";
    console.error("[stripe-rent] subscriptions.create failed:", reason, err);
    redirect(
      `${tenancyPath(tenancyId)}?striperent=subfail&reason=${encodeURIComponent(
        String(reason).slice(0, 300),
      )}`,
    );
  }

  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=subscribed`);
}

// Refresh the subscription status from Stripe (until the webhook reconciliation
// in increment 4, this is the manual pull).
export async function refreshStripeRentSubscription(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);

  const stripe = getStripe();
  if (!stripe) redirect(`${tenancyPath(tenancyId)}?striperent=notconfigured`);

  const supabase = createClient();

  const { data: cData } = await supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id")
    .eq("organization_id", org.id)
    .limit(1);
  const stripeAccount = (cData?.[0] as { connected_account_id: string } | undefined)?.connected_account_id;
  if (!stripeAccount) redirect(`${tenancyPath(tenancyId)}?striperent=notconnected`);

  const { data: tData } = await supabase
    .from("tenancies")
    .select("id, stripe_subscription_id")
    .eq("id", tenancyId)
    .maybeSingle();
  const tenancy = tData as { id: string; stripe_subscription_id: string | null } | null;
  if (!tenancy?.stripe_subscription_id) redirect(`${tenancyPath(tenancyId)}?striperent=nosub`);

  try {
    const sub = await stripe!.subscriptions.retrieve(tenancy.stripe_subscription_id, { stripeAccount });
    const parsed = parseSubscription(sub as Parameters<typeof parseSubscription>[0]);
    if (!parsed.ok) redirect(`${tenancyPath(tenancyId)}?striperent=syncfail`);

    await supabase
      .from("tenancies")
      .update({
        stripe_subscription_status: parsed.status,
        stripe_subscription_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenancyId);
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    redirect(`${tenancyPath(tenancyId)}?striperent=syncfail`);
  }

  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=subsynced`);
}

// Stop the monthly rent subscription (S796). Cancels it at Stripe right away so
// no further debits run; the bank authorization is kept so rent can be
// restarted later without the tenant authorizing again.
export async function stopStripeRentSubscription(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);

  const supabase = createClient();
  const result = await stopTenancyStripeRent(supabase, org.id, tenancyId);
  if (!result.ok) {
    const reason = result.reason ? `&reason=${encodeURIComponent(result.reason)}` : "";
    redirect(`${tenancyPath(tenancyId)}?striperent=${result.code}${reason}`);
  }

  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=${result.stopped ? "stopped" : "nothingtostop"}`);
}

// S796b: stop after the next payment. Rent keeps collecting; the rent-stop
// sweep cancels the debit once that payment clears.
export async function scheduleStripeRentStop(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);

  const supabase = createClient();
  const result = await scheduleTenancyRentStopAfterNext(
    supabase,
    org.id,
    tenancyId,
    String(formData.get("last_payment") ?? "").trim() || null,
  );
  if (!result.ok) {
    redirect(`${tenancyPath(tenancyId)}?striperent=${result.code === "nolive" ? "nothingtostop" : result.code}`);
  }
  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=stopscheduled`);
}

// S796b: undo a scheduled stop. Rent carries on as before.
export async function cancelScheduledStripeRentStop(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);

  const supabase = createClient();
  // An ended tenancy must not go back to collecting rent with no end in sight.
  const { data: stRow } = await supabase.from("tenancies").select("status").eq("id", tenancyId).maybeSingle();
  if ((stRow as { status: string | null } | null)?.status === "ended") {
    redirect(`${tenancyPath(tenancyId)}?striperent=keepended`);
  }
  await supabase
    .from("tenancies")
    .update({ rent_stop_after: null, updated_at: new Date().toISOString() })
    .eq("id", tenancyId);
  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=stopcleared`);
}


// ===========================================================================
// updateStripeRentAmount — push a recorded rent increase onto the tenancy's
// Stripe rent subscription so it BILLS the new amount starting on the legal
// effective date, never before (autopilot Slice C, S460; spec S420).
//
// Applied via a Stripe Subscription Schedule: phase 1 = the current price,
// ending at the effective date; phase 2 = the new price, open-ended;
// proration_behavior 'none' (rent is a flat monthly, no mid-cycle proration).
// Idempotent on stripe_rent_amount_synced_cents; a later amount edit REPLACES
// phase 2 on the existing schedule rather than stacking a second one. Kept a
// SEPARATE action from recordRentIncrease so a Stripe failure never blocks
// recording the increase — the increase is already saved; this only syncs the
// rail. manage_rent + the connected account, exactly like the create path.
//
// VERIFIED (S467, 2026-07-12): the schedule orchestration below was exercised
//     end-to-end against Stripe TEST mode via scripts/harness-stripe-slice-c.ts
//     (13/0) on a Test Clock — schedule create -> selectActiveSchedulePhase ->
//     two-phase update; phase 2 bills exactly on the effective date (no early
//     charge), and across a forced annual transition the S462 active-phase fix
//     succeeds where the old phases[0] approach is rejected by Stripe. The pure
//     precondition guard (validateStripeRentUpdate) + selectActiveSchedulePhase
//     are unit-tested in scripts/test-stripe-rent-update.ts (17/0).
// ===========================================================================
type RateChangeTenancyRow = {
  id: string;
  stripe_subscription_id: string | null;
  stripe_subscription_status: string | null;
  stripe_rent_amount_synced_cents: number | null;
  stripe_subscription_schedule_id: string | null;
  last_rent_increase_date: string | null;
  n1_snapshot: N1Snapshot | null;
};

export async function updateStripeRentAmount(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");

  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${tenancyPath(tenancyId)}?striperent=forbidden`);

  const stripe = getStripe();
  if (!stripe) redirect(`${tenancyPath(tenancyId)}?striperent=notconfigured`);

  const supabase = createClient();

  const { data: cData } = await supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id, charges_enabled")
    .eq("organization_id", org.id)
    .limit(1);
  const connect = cData?.[0] as
    | { connected_account_id: string; charges_enabled: boolean }
    | undefined;
  if (!connect?.connected_account_id) redirect(`${tenancyPath(tenancyId)}?striperent=notconnected`);
  if (!connect.charges_enabled) redirect(`${tenancyPath(tenancyId)}?striperent=notready`);

  const { data: tData } = await supabase
    .from("tenancies")
    .select(
      "id, stripe_subscription_id, stripe_subscription_status, stripe_rent_amount_synced_cents, stripe_subscription_schedule_id, last_rent_increase_date, n1_snapshot",
    )
    .eq("id", tenancyId)
    .maybeSingle();
  const tenancy = tData as RateChangeTenancyRow | null;
  if (!tenancy) redirect("/dashboard/tenancies");

  // Codex P1a fix: the amount + effective date come from the IMMUTABLE served N1
  // snapshot (frozen at serveN1), NEVER a client hidden field or a live re-derive.
  // After recordRentIncrease rolls the anchor forward the live derive is next
  // cycle; the snapshot still holds the served increase, so the rail bills exactly
  // what was served. Must serve the N1 first (which writes the snapshot).
  const snap = tenancy.n1_snapshot;
  if (!snap || snap.newRentCents == null) {
    redirect(`${tenancyPath(tenancyId)}?striperent=nosnapshot`);
  }
  const newAmountCents: number = snap.newRentCents;
  const effectiveIso = snap.effectiveDate ?? "";

  const check = validateStripeRentUpdate({
    subscriptionId: tenancy.stripe_subscription_id,
    subscriptionStatus: tenancy.stripe_subscription_status,
    newAmountCents,
    syncedAmountCents: tenancy.stripe_rent_amount_synced_cents,
    effectiveIso,
    recordedEffectiveIso: tenancy.last_rent_increase_date,
    todayIso: new Date().toISOString().slice(0, 10),
  });
  if (!check.ok) redirect(`${tenancyPath(tenancyId)}?striperent=${check.code}`);
  const acct = { stripeAccount: connect.connected_account_id };

  try {
    // The rent product + currency to reuse for the new phase-2 price. Read them
    // off the live subscription item (the create path made one "Monthly rent"
    // product; the schedule's new price must reference the SAME product id).
    const sub = await stripe!.subscriptions.retrieve(
      tenancy.stripe_subscription_id!,
      { expand: ["items.data.price"] },
      acct,
    );
    const item = sub.items.data[0];
    if (!item) redirect(`${tenancyPath(tenancyId)}?striperent=nosub`);
    const price = item.price as Stripe.Price;
    const productId =
      typeof price.product === "string" ? price.product : price.product.id;
    const currency = price.currency;

    // Get (or create) the schedule that date-gates the change. A re-edit reuses
    // the stored schedule; the first change creates one from the subscription.
    let scheduleId = tenancy.stripe_subscription_schedule_id;
    let currentPhaseStart: number;
    let currentPriceId: string;
    // S837 (REVIEW-S835 finding 11): the open-ended second phase lasts one
    // cycle, then Stripe RELEASES the schedule and the subscription runs on its
    // own. A saved schedule that is no longer running cannot be updated, so the
    // next year's increase starts a fresh schedule from the subscription.
    let storedSched: Stripe.SubscriptionSchedule | null = null;
    if (scheduleId) {
      storedSched = await stripe!.subscriptionSchedules.retrieve(scheduleId, acct);
      if (!scheduleStillRunning(storedSched.status)) {
        storedSched = null;
        scheduleId = null;
      }
    }
    if (scheduleId && storedSched) {
      const sched = storedSched;
      // S462 fix (KI733): pick the CURRENTLY ACTIVE phase, never phases[0].
      // schedule.phases keeps elapsed phases, so after an annual transition the
      // first entry is a stale completed phase and Stripe rejects it as phases[0]
      // on update ("can only update current and future phases") -> the 2nd annual
      // increase would fail. selectActiveSchedulePhase matches current_phase.
      const sel = selectActiveSchedulePhase(sched);
      if (!sel.ok) redirect(`${tenancyPath(tenancyId)}?striperent=nosub`);
      currentPhaseStart = sel.startDate;
      currentPriceId = sel.priceId ?? price.id;
    } else {
      const sched = await stripe!.subscriptionSchedules.create(
        { from_subscription: tenancy.stripe_subscription_id! },
        acct,
      );
      scheduleId = sched.id;
      // A fresh from_subscription schedule has a single (current) phase; use the
      // same active-phase selector for consistency.
      const sel = selectActiveSchedulePhase(sched);
      currentPhaseStart = sel.ok ? sel.startDate : sched.phases[0].start_date;
      currentPriceId = (sel.ok ? sel.priceId : null) ?? price.id;
    }

    // Phase 1 = current price until the effective date; phase 2 = the new amount,
    // open-ended. No early billing: phase 2 starts exactly at effectiveUnix.
    await stripe!.subscriptionSchedules.update(
      scheduleId,
      {
        end_behavior: "release",
        proration_behavior: "none",
        phases: [
          {
            items: [{ price: currentPriceId, quantity: 1 }],
            start_date: currentPhaseStart,
            end_date: check.effectiveUnix,
          },
          {
            items: [
              {
                price_data: {
                  product: productId,
                  currency,
                  recurring: { interval: "month" },
                  unit_amount: check.newAmountCents,
                },
                quantity: 1,
              },
            ],
            proration_behavior: "none",
          },
        ],
      } as unknown as Stripe.SubscriptionScheduleUpdateParams,
      acct,
    );

    await supabase
      .from("tenancies")
      .update({
        stripe_rent_amount_synced_cents: check.newAmountCents,
        stripe_rent_amount_synced_at: new Date().toISOString(),
        stripe_subscription_schedule_id: scheduleId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenancyId);
  } catch (err) {
    if (err && typeof err === "object" && "digest" in err) throw err;
    const reason =
      (err && typeof err === "object"
        ? ((err as { message?: string }).message ??
            (err as { raw?: { message?: string } }).raw?.message)
        : String(err)) || "unknown error";
    console.error("[stripe-rent] updateStripeRentAmount failed:", reason, err);
    redirect(
      `${tenancyPath(tenancyId)}?striperent=ratefail&reason=${encodeURIComponent(
        String(reason).slice(0, 300),
      )}`,
    );
  }

  revalidatePath(tenancyPath(tenancyId));
  redirect(`${tenancyPath(tenancyId)}?striperent=rateupdated`);
}
