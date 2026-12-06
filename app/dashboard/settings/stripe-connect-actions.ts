"use server";

import { backQuery } from "@/lib/rent-return";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { canCollectRentByPlan } from "@/lib/billing";
import { getStripe } from "@/lib/stripe";
import {
  rentCapabilityRequest,
  normalizeConnectCountry,
  summarizeStripeAccount,
  connectAccountController,
  countLiveStripeRent,
} from "@/lib/stripe-connect";

// Stripe Connect rent-collection actions (platform pivot step 2, ALT provider; S215).
//
// Sibling to rotessa-actions.ts. MODEL: STANDARD connected account + DIRECT
// charges — the LANDLORD is the merchant of record, funds settle to them, the
// platform never holds funds. We store only the connected account id + a cached
// status snapshot (NO secret key, NO bank numbers). The Stripe SDK is called
// directly here, exactly like billing/actions.ts; the pure mapping lives in
// lib/stripe-connect.ts.
//
// All actions guard on manage_rent (owner_admin + operator). Redirect-based, per
// the S170 Vercel-edge revalidate-503 WATCH.

const SETTINGS = "/dashboard/settings";

// S835e (REVIEW-S835 finding 7): the Stripe link is written with the service
// role, and only here, after manage_rent passed for the signed-in account
// (org.id comes from the session, never from the form). Migration 0327 then
// refuses writes from a signed-in browser, so nobody can point their account
// at another landlord's Stripe account id through the database.
function railWriter() {
  return createAdminClient() ?? createClient();
}

// Pull a short, human-readable reason out of a Stripe (or other) error so the
// onboarding failure can be surfaced on the Settings page instead of swallowed.
// Stripe SDK errors carry the API message on `.message` (and `.raw.message`).
function stripeErrorReason(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { message?: unknown; raw?: { message?: unknown } | null };
    const msg =
      (typeof e.raw?.message === "string" && e.raw.message) ||
      (typeof e.message === "string" && e.message) ||
      "";
    if (msg) return msg.slice(0, 300);
  }
  return "unknown_error";
}

// Public base URL for Stripe onboarding return/refresh redirects. Matches
// billing/actions.ts; override with NEXT_PUBLIC_APP_URL in Vercel.
const APP_BASE_URL = (
  process.env.NEXT_PUBLIC_APP_URL || "https://vacantless-app.vercel.app"
).replace(/\/+$/, "");

type ConnectRow = {
  connected_account_id: string;
  country: string | null;
};

// Load the org's existing Stripe Connect row (RLS-scoped), if any.
async function loadConnectRow(orgId: string): Promise<ConnectRow | null> {
  const supabase = createClient();
  const { data } = await supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id, country")
    .eq("organization_id", orgId)
    .limit(1);
  return (data?.[0] as ConnectRow | undefined) ?? null;
}

// Persist a fresh status snapshot for an account id (insert or update). Pulled
// out so both the create flow and the explicit refresh write the same shape.
async function saveSnapshot(
  orgId: string,
  accountId: string,
  account: Parameters<typeof summarizeStripeAccount>[0],
) {
  const s = summarizeStripeAccount(account);
  const supabase = railWriter();
  await supabase.from("stripe_connect_accounts").upsert(
    {
      organization_id: orgId,
      connected_account_id: accountId,
      country: s.country,
      charges_enabled: s.chargesEnabled,
      payouts_enabled: s.payoutsEnabled,
      details_submitted: s.detailsSubmitted,
      acss_status: s.acssStatus,
      ach_status: s.achStatus,
      onboarding_state: s.onboardingState,
      last_synced_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );
}

// Start (or resume) Stripe Connect onboarding. Creates an EXPRESS connected
// account on first use, requests the rent capabilities, persists the account id,
// then creates a single-use Account Link and redirects the landlord to Stripe's
// hosted onboarding. Returning lands back on Settings, where they hit "Refresh
// status".
//
// S796d: accounts are now created with controller settings (full dashboard,
// landlord pays Stripe directly) instead of type "express", which billed
// Stripe's Connect fees to the platform. The onboarding reasons below still
// hold. Stripe refuses an Express dashboard with those settings.
//
// Why Express (not Standard): Standard accounts force the holder to sign into a
// FULL Stripe Dashboard account with mandatory 2FA, which made onboarding collide
// with the operator's existing Stripe login + authenticator at every turn. Express
// is Stripe-hosted, phone-OTP, test-data-autofill onboarding with no separate
// dashboard login — far less friction for a landlord. The Account object shape,
// capabilities, Direct-charge model, and our status logic are unchanged.
export async function startStripeConnect(formData: FormData) {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${SETTINGS}?forbidden=1`);
  // S868e: PAD rent is on paid plans. Free records rent by hand.
  if (!canCollectRentByPlan(org.plan)) redirect(`${SETTINGS}?stripeconnect=plan#stripe-rent`);

  const stripe = getStripe();
  if (!stripe) redirect(`${SETTINGS}?stripeconnect=notconfigured#stripe-rent`);

  let row = await loadConnectRow(org.id);
  let accountId = row?.connected_account_id ?? null;

  // First time: create the connected account.
  if (!accountId) {
    const country = normalizeConnectCountry(String(formData.get("country") ?? "CA"));
    try {
      const account = await stripe!.accounts.create({
        // S796d: controller settings, not type "express". The landlord pays
        // Stripe's fees directly and Stripe bills the platform nothing (see
        // connectAccountController). Full dashboard: the landlord signs in to Stripe.
        controller: connectAccountController(),
        country,
        // NOTE: deliberately NOT prefilling the operator's email — Express
        // onboarding collects the account holder's own contact details, and
        // prefilling an email that already has a Stripe account can still attach
        // the flow to that login.
        capabilities: rentCapabilityRequest(country),
        metadata: { org_id: org.id },
      });
      accountId = account.id;
      await saveSnapshot(org.id, account.id, account);
    } catch (err) {
      // redirect() throws a digest error — re-throw so Next navigates.
      if (err && typeof err === "object" && "digest" in err) throw err;
      const reason = stripeErrorReason(err);
      console.error("[stripe-connect] accounts.create failed:", reason, err);
      redirect(`${SETTINGS}?stripeconnect=createfail&reason=${encodeURIComponent(reason)}#stripe-rent`);
    }
  }

  // Create a single-use onboarding link and send them to Stripe.
  try {
    const link = await stripe!.accountLinks.create({
      account: accountId!,
      refresh_url: `${APP_BASE_URL}${SETTINGS}?stripeconnect=refresh${backQuery(formData.get("back"))}#stripe-rent`,
      return_url: `${APP_BASE_URL}${SETTINGS}?stripeconnect=returned${backQuery(formData.get("back"))}#stripe-rent`,
      type: "account_onboarding",
      collection_options: { fields: "eventually_due" },
    });
    if (!link.url) redirect(`${SETTINGS}?stripeconnect=linkfail#stripe-rent`);
    redirect(link.url);
  } catch (err) {
    // redirect() throws internally; re-throw so Next handles the navigation.
    if (err && typeof err === "object" && "digest" in err) throw err;
    const reason = stripeErrorReason(err);
    console.error("[stripe-connect] accountLinks.create failed:", reason, err);
    redirect(`${SETTINGS}?stripeconnect=linkfail&reason=${encodeURIComponent(reason)}#stripe-rent`);
  }
}

// Refresh the cached status from Stripe (the connected account is the source of
// truth). Called after the landlord returns from onboarding.
export async function refreshStripeConnect() {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${SETTINGS}?forbidden=1`);

  const stripe = getStripe();
  if (!stripe) redirect(`${SETTINGS}?stripeconnect=notconfigured#stripe-rent`);

  const row = await loadConnectRow(org.id);
  if (!row?.connected_account_id) redirect(`${SETTINGS}?stripeconnect=norow#stripe-rent`);

  try {
    const account = await stripe!.accounts.retrieve(row.connected_account_id);
    await saveSnapshot(org.id, row.connected_account_id, account);
  } catch {
    const supabase = railWriter();
    await supabase
      .from("stripe_connect_accounts")
      .update({ last_error: "Couldn't reach Stripe to refresh status.", updated_at: new Date().toISOString() })
      .eq("organization_id", org.id);
    redirect(`${SETTINGS}?stripeconnect=syncfail#stripe-rent`);
  }

  redirect(`${SETTINGS}?stripeconnect=synced#stripe-rent`);
}

// Disconnect: remove our stored link to the connected account. The Stripe
// account itself (and any tenant authorizations) is untouched — this only
// severs Vacantless's stored connection.
export async function disconnectStripeConnect() {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_rent", `${SETTINGS}?forbidden=1`);

  const supabase = createClient();
  // S835a (REVIEW-S835 finding 1): disconnecting while rent is collecting
  // would leave tenants being debited with no way to stop it from here. Refuse
  // until every tenancy's monthly rent is stopped. A failed read refuses too.
  const { data: liveRows, error: liveErr } = await supabase
    .from("tenancies")
    .select("stripe_subscription_id, stripe_subscription_status")
    .eq("organization_id", org.id)
    .not("stripe_subscription_id", "is", null);
  if (liveErr) redirect(`${SETTINGS}?stripeconnect=disconnectcheck#stripe-rent`);
  const live = countLiveStripeRent(liveRows as Parameters<typeof countLiveStripeRent>[0]);
  if (live > 0) redirect(`${SETTINGS}?stripeconnect=liverent&n=${live}#stripe-rent`);

  await railWriter().from("stripe_connect_accounts").delete().eq("organization_id", org.id);

  redirect(`${SETTINGS}?stripeconnect=disconnected#stripe-rent`);
}
