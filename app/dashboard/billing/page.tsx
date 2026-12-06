import Link from "next/link";
import { getCurrentOrg } from "@/lib/org";
import { getRoleForOrg } from "@/lib/membership";
import { roleCan } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import {
  TIERS,
  TIER_KEYS,
  PILOT,
  formatPlanPrice,
  formatAmount,
  buildBillingView,
  overListingCapNotice,
  POSTING_ADDON,
  postingAddonOffer,
  postingAddonPending,
  currentPlanTitle,
  nextBillLine,
  EXTRA_RENTAL,
  isBandPlan,
  bandForRentals,
  PAID_FEATURE_GROUPS,
  PAID_SUPPORT_LINE,
  POSTING_ADDON_ON_SALE,
  POSTING_NOT_SOLD_NOTE,
  POSTING_REMOVE_FINAL_NOTE,
} from "@/lib/billing";
import {
  getStripe,
  isBillingConfigured,
  isDepositConfigured,
  postingAddonPriceId,
  priceIdForPlan,
  readNextBill,
} from "@/lib/stripe";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { FILL_PACK_COPY, PRICING_CHOOSER, PRICING_LINES, readActiveFillPackRentals } from "@/lib/fill-pack";
import { POSTING_AUTOPILOT_COPY } from "@/lib/posting-autopilot";
import { adminEmails } from "@/lib/provisioning-server";
import { isAdminEmail } from "@/lib/provisioning";
import {
  startCheckout,
  startFoundingCheckout,
  openBillingPortal,
  startPilot,
  startDepositCheckout,
  addPostingAddon,
  removePostingAddon,
  setPostingAutopilot,
  startPostingOnlyCheckout,
} from "./actions";
import { PageHeader } from "@/components/ui";
import { VendorCostTable } from "@/components/vendor-cost-table";
import {
  FOUNDING20_OFFER,
  foundingChannel,
  foundingOfferVisible,
  foundingSpotsLeft,
  foundingMonthlyCents,
} from "@/lib/founding-offer";
import { Icons } from "@/components/icons";

export const dynamic = "force-dynamic";

export default async function BillingPage(
  props: {
    searchParams: Promise<{
      checkout?: string;
      error?: string;
      pilot?: string;
      deposit?: string;
      plan?: string;
      addon?: string;
      founding?: string;
      forbidden?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) return null;
  // S744b: a teammate (team invites) can open this page, but every billing
  // action refuses them (requireCapability manage_billing). Say so up front,
  // instead of a button that bounces back with no message.
  const billingRole = await getRoleForOrg(org.id);
  const canManageBilling = billingRole != null && roleCan(billingRole, "manage_billing");

  const view = buildBillingView({
    plan: org.plan,
    subscription_status: org.subscription_status,
    stripe_subscription_id: org.stripe_subscription_id,
    current_period_end: org.current_period_end,
    subscription_cancel_at: org.subscription_cancel_at,
    // Without this, a Pilot org's pilot window can't be derived, so the page
    // wrongly falls through to the "free trial" copy (live QA finding S192).
    pilot_started_at: org.pilot_started_at,
    // Deposit state must be threaded in or buildBillingView defaults it to
    // "none" and the panel always shows "Pay deposit" even after it's paid
    // (live QA finding S202: deposit recorded in the DB but never reflected).
    pilot_deposit_status: org.pilot_deposit_status,
    pilot_deposit_amount_cents: org.pilot_deposit_amount_cents,
    pilot_deposit_paid_at: org.pilot_deposit_paid_at,
    timezone: org.booking_timezone,
  });

  // S712: after a downgrade, rentals beyond the Free cap stay live. Say so
  // plainly here instead of taking ads down.
  const { data: liveRentalRows } = await createClient()
    .from("properties")
    .select("id")
    .eq("organization_id", org.id)
    .eq("status", "available")
    .is("archived_at", null);
  // S868e: live rentals with an active Fill pack do not count against Free.
  const packedRentals = await readActiveFillPackRentals(createClient(), org.id);
  const liveRentalCount = ((liveRentalRows ?? []) as { id: string }[]).filter((r) => !packedRentals.has(r.id)).length;
  const overCapNotice = overListingCapNotice(org.plan, liveRentalCount);
  // S779: door bands. Every unarchived rental counts toward a paid plan's
  // limit (organizations.rental_cap; null = no limit, grandfathered).
  const [{ count: rentalCountRaw }, { data: capRow }] = await Promise.all([
    createClient()
      .from("properties")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .is("archived_at", null),
    createClient().from("organizations").select("rental_cap").eq("id", org.id).maybeSingle(),
  ]);
  const rentalCount = rentalCountRaw ?? 0;
  const rentalCap = (capRow as { rental_cap?: number | null } | null)?.rental_cap ?? null;
  const grandfatheredGrowth = org.plan === "growth" && rentalCap == null && Boolean(org.stripe_subscription_id);
  const suggestedBand = bandForRentals(Math.max(1, rentalCount));
  // S724 (V251-16): what Stripe will actually charge next, discount included.
  const nextBill =
    view.isPaid && !view.cancelsOnLabel && isBillingConfigured()
      ? nextBillLine(
          await readNextBill(org.stripe_customer_id, org.stripe_subscription_id),
          org.booking_timezone ?? "America/Toronto",
        )
      : null;

  // S713: the Posting add-on card. No price id = no buy button (no fake
  // feature); our own team sees a "Coming soon" note instead.
  const supabaseForAddon = createClient();
  const [addonAccess, { data: { user: viewer } }] = await Promise.all([
    readRobotPostingAccess(supabaseForAddon, org.id),
    supabaseForAddon.auth.getUser(),
  ]);
  const viewerIsAdmin = isAdminEmail(viewer?.email ?? null, adminEmails());
  const addonOffer = postingAddonOffer({
    priceConfigured: Boolean(postingAddonPriceId()) && isBillingConfigured(),
    plan: org.plan,
    addonActive: addonAccess.addonActive,
    addonItemId: addonAccess.addonItemId,
    hasSubscription: Boolean(org.stripe_subscription_id),
    subscriptionStatus: org.subscription_status,
  });
  const growthPriceSet = Boolean(priceIdForPlan("growth"));
  const addonPending = postingAddonPending(addonOffer, {
    addon: searchParams.addon ?? null,
    checkout: searchParams.checkout ?? null,
  });
  const addonNotice: Record<string, string> = {
    added: "Posting is switching on. Refresh in a few seconds.",
    removed: "Posting is switching off. You get a credit for the unused days.",
    already: "Posting is already on.",
    none: "There is no Posting add-on to remove.",
    ending: "Posting ends at the end of this billing period. Nothing more is charged.",
  };

  const configured = isBillingConfigured();
  const depositConfigured = isDepositConfigured();
  const checkout = searchParams.checkout;
  const error = searchParams.error;
  const pilot = searchParams.pilot;
  const deposit = searchParams.deposit;
  const conciergeDeskEnabled = process.env.CONCIERGE_DESK_ENABLED === "true";
  // S702j: the product on sale is the leasing part at CA$99 (Growth). Premium
  // stays hidden unless the org is already on it, so nobody is sold a tier
  // whose extras are walled off.
  // S702p: Managed (done-for-you posting) is a later upgrade too, so it is
  // hidden the same way unless the org is already on it.
  const visibleTierKeys = TIER_KEYS.filter(
    (key) =>
      (key !== "managed" || (conciergeDeskEnabled && org?.plan === "managed")) &&
      (key !== "premium" || org?.plan === "premium"),
  );
  // A canceled subscription is not a current plan: offer to restart it.
  const subscriptionEnded = org?.subscription_status === "canceled";
  // Honor the plan the visitor picked on the pricing page (?plan=growth|premium|
  // managed, carried through signup -> onboarding -> here). We never silently
  // drop that intent: acknowledge it and highlight the tier, while keeping the
  // free pilot as the on-ramp. Only a visible paid tier counts (ignore
  // free/unknown so a bad param can't produce an empty acknowledgment).
  const planIntent =
    searchParams.plan &&
    searchParams.plan !== "free" &&
    visibleTierKeys.includes(searchParams.plan as (typeof TIER_KEYS)[number])
      ? (searchParams.plan as (typeof TIER_KEYS)[number])
      : null;

  const errorCopy: Record<string, string> = {
    not_configured:
      "Card payments are not switched on yet. Free covers one rental until they are.",
    plan:
      "That plan isn't recognized. Please choose a plan below and try again.",
    band_too_small:
      "That plan covers fewer rentals than you have. Choose a bigger plan, or archive rentals you no longer manage first.",
    band_full:
      "Your plan covers the rentals you have now. Move up a plan below to add more, or archive a rental you no longer manage.",
    interval_mismatch:
      "Posting is billed monthly on your account, so the plan has to be monthly too. Choose monthly, or email us and we will switch both to yearly.",
    checkout: "Couldn't start checkout. Please try again.",
    portal:
      "No billing account yet. Subscribe to a plan first, then you can manage it here.",
    already_paid:
      "You're already on a paid plan, so there's no need to start a pilot.",
    pilot: "Couldn't start your pilot. Please try again.",
    deposit: "Couldn't start the deposit payment. Please try again.",
    deposit_not_pilot:
      "The setup deposit is part of the pilot. Start your pilot first.",
    addon_not_configured: POSTING_ADDON_ON_SALE ? "The Posting add-on is not on sale yet." : "The Posting add-on is no longer on sale.",
    addon_needs_growth:
      "Posting could not be added that way. Use the Posting button below.",
    addon: "We could not change Posting. Please try again.",
    founding_link: "The founding offer needs the link from your founding invite.",
    founding_full: "All 20 founding spots are taken. Growth is still $79 a month.",
  };

  // S731: the Founding 20 card, only for an account with a founding link
  // (?founding=<channel>, or a sign-up from a utm_source=founding link) that
  // is not paying yet, and only while spots are left.
  const { data: srcRow } = await createClient()
    .from("organizations")
    .select("signup_source")
    .eq("id", org.id)
    .maybeSingle();
  const foundingFrom = foundingChannel({
    param: searchParams.founding ?? null,
    signupSource: (srcRow as { signup_source?: unknown } | null)?.signup_source ?? null,
  });
  // S863: count the founding spots in a helper (no variable reassigned inside the render).
  const founding = foundingOfferVisible({
    channel: foundingFrom,
    plan: org.plan,
    hasSubscription: Boolean(org.stripe_subscription_id),
    billingReady: isBillingConfigured() && Boolean(priceIdForPlan("growth")),
  })
    ? await countFoundingSpots()
    : { shown: false, spots: 0 };
  const foundingShown = founding.shown;
  const foundingSpots = founding.spots;

  // S732: the founding offer with Posting, when the add-on price exists.
  const foundingPostingOffered =
    POSTING_ADDON_ON_SALE && foundingShown && foundingSpots > 0 && Boolean(postingAddonPriceId());
  const foundingWithPosting = foundingMonthlyCents({
    growthCents: TIERS.growth.priceCents,
    postingCents: POSTING_ADDON.priceCents,
    withPosting: true,
  });

  // Whether to show the standalone pilot offer (only for a fresh trial org that
  // hasn't started a pilot or subscribed).
  // S710 (Noam): the 30-day pilot is no longer offered. The plans are Free
  // and Growth. Orgs already in a pilot keep their status panel below.
  const freshOrg = !view.isPaid && !view.isPilot;
  const showPilotOffer: boolean = false;

  return (
    <div>
      <PageHeader
        icon={<Icons.card />}
        eyebrow="Account"
        title="Billing"
        subtitle="Your plan. Billed monthly or yearly - change or cancel anytime, no contract."
      />

      {(!canManageBilling || searchParams.forbidden === "1") && (
        <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Only the account owner can change the plan or billing.
        </div>
      )}

      {overCapNotice && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {overCapNotice}
        </div>
      )}
      {checkout === "success" && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {/* S724 (V251-17): once Stripe has confirmed, say it is done. */}
          {view.isPaid && !addonPending
            ? `Thanks! ${currentPlanTitle(view.planLabel, addonOffer)} is active.`
            : "Thanks! Your subscription is being activated. It can take a few seconds to reflect here. Refresh if it still shows your old plan."}
        </div>
      )}
      {checkout === "posting" && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {addonOffer === "on_bought"
            ? "Thanks! Posting is on. Sign in to Kijiji, Rentals.ca and Zumper once and we post your ads."
            : "Thanks! Posting is switching on. It can take a few seconds to show here. Refresh if it still says Free."}
        </div>
      )}
      {checkout === "cancel" && (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          Checkout was canceled. No charge was made.
        </div>
      )}
      {pilot === "started" && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Your 30-day pilot has started. You have full access to every feature.
          You can pay your refundable ${PILOT.depositCents / 100} setup deposit
          below whenever you&apos;re ready.
        </div>
      )}
      {deposit === "success" && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Thanks! Your refundable setup deposit is being processed. It can take a
          few seconds to show as paid here. Refresh if it still shows as unpaid.
        </div>
      )}
      {deposit === "cancel" && (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          Deposit payment was canceled. No charge was made.
        </div>
      )}
      {deposit === "already" && (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          Your setup deposit is already paid. Nothing more to do.
        </div>
      )}
      {searchParams.addon && addonNotice[searchParams.addon] && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {addonNotice[searchParams.addon]}
        </div>
      )}
      {searchParams.plan === "changed" && (
        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Your plan is changing. It can take a few seconds to show here. You pay only the difference for the days left.
        </div>
      )}
      {error && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorCopy[error] ?? "Something went wrong. Please try again."}
        </div>
      )}
      {foundingShown && (
        <section className="mt-4 rounded-xl border border-green-300 bg-green-50 p-5">
          <h2 className="text-base font-semibold text-gray-900">Founding offer</h2>
          {foundingSpots > 0 ? (
            <>
              <p className="mt-2 text-sm text-gray-800">
                Pay nothing until Vacantless books your first viewing. Then you get 30 more days
                free, then Growth is $49 a month for the rest of your first year. It is normally $79.
              </p>
              <p className="mt-2 text-sm text-gray-700">
                We ask for a card now. You are not charged during the free time, which is 90 days at
                most. After your first year, Growth is $79 a month. Cancel anytime.{" "}
                {foundingSpots} of 20 spots left.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <form action={startFoundingCheckout}>
                  <input type="hidden" name="founding" value={searchParams.founding ?? ""} />
                  <button
                    type="submit"
                    className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
                  >
                    Start the founding offer
                  </button>
                </form>
                {foundingPostingOffered && (
                  <form action={startFoundingCheckout}>
                    <input type="hidden" name="founding" value={searchParams.founding ?? ""} />
                    <input type="hidden" name="with_posting" value="1" />
                    <button
                      type="submit"
                      className="rounded-lg border border-green-700 bg-white px-4 py-2 text-sm font-semibold text-green-800 hover:bg-green-100"
                    >
                      Start it with Posting ({formatAmount(foundingWithPosting.firstYear)} a month in your first year)
                    </button>
                  </form>
                )}
              </div>
              {foundingPostingOffered && (
                <p className="mt-2 text-xs text-gray-600">
                  With Posting we post your rentals to Kijiji, Rentals.ca and Zumper for you. It is
                  free during your free time too, then {formatAmount(foundingWithPosting.firstYear)} a
                  month for the first year and {formatAmount(foundingWithPosting.after)} after.
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 text-sm text-gray-800">
              All 20 founding spots are taken. Growth is still $79 a month below.
            </p>
          )}
        </section>
      )}

      {/* Current plan + status */}
      <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
              Current plan
            </h3>
            <p className="mt-1 text-2xl font-bold text-gray-900">
              {currentPlanTitle(view.planLabel, addonOffer)}
            </p>
            <p className="mt-1 text-sm text-gray-500">
              {view.isPaid && view.cancelsOnLabel ? (
                <>
                  Cancelled. You keep your plan until {view.cancelsOnLabel}, then
                  it moves to Free. Changed your mind? Use Manage billing.
                </>
              ) : view.isPaid ? (
                <>
                  {view.statusLabel}
                  {view.periodEndLabel
                    ? ` · current period ends ${view.periodEndLabel}`
                    : ""}
                </>
              ) : view.pilotActive ? (
                <>
                  {view.pilotDaysRemaining} day
                  {view.pilotDaysRemaining === 1 ? "" : "s"} left
                  {view.pilotEndsAtLabel ? ` · ends ${view.pilotEndsAtLabel}` : ""}
                </>
              ) : view.pilotExpired ? (
                "Your 30-day pilot has ended. Choose a plan below to keep going."
              ) : (
                "Free covers one live rental. Choose a plan below for more rentals."
              )}
            </p>
            {nextBill && (
              <p className="mt-1 text-sm font-medium text-gray-700">{nextBill}</p>
            )}
          </div>
          {view.hasSubscription && configured && (
            <form action={openBillingPortal}>
              <button className="whitespace-nowrap rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                Manage billing
              </button>
            </form>
          )}
        </div>

        {view.needsAttention && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            There&apos;s a problem with your subscription payment ({view.statusLabel}
            ). Open <strong>Manage billing</strong> to update your card and keep
            your account active.
          </div>
        )}
      </div>

      {/* Plan-intent acknowledgment (S555): the visitor clicked "Choose {tier}"
          on pricing; honor it instead of dropping it. Free-first framing keeps
          the guided pilot as the on-ramp. Only shown for a fresh org still
          deciding (showPilotOffer). */}
      {planIntent && freshOrg && (
        <div className="mt-4 rounded-lg border border-brand/30 bg-brand/[0.04] px-4 py-3 text-sm text-gray-700">
          <p>
            <strong className="text-gray-900">
              You picked {TIERS[planIntent].name} (
              {formatPlanPrice(TIERS[planIntent].priceCents)}).
            </strong>{" "}
            {configured ? (
              <>
                <a
                  href={`#plan-${planIntent}`}
                  className="font-medium text-brand underline"
                >
                  Subscribe to {TIERS[planIntent].name}
                </a>{" "}
                below to post all your rentals.
              </>
            ) : (
              <>
                Card payments are not switched on yet. Free covers one rental
                until they are.
              </>
            )}
          </p>
        </div>
      )}

      {!configured && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Card payments are not switched on for your account yet. Free covers
          one rental until they are. The plan buttons turn on by themselves.
        </div>
      )}

      {/* Pilot offer — only for a fresh trial org */}
      {showPilotOffer && (
        <div className="mt-6 overflow-hidden rounded-2xl border-2 border-brand bg-white shadow-sm">
          <div className="border-b border-gray-100 bg-gray-50 px-6 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-brand">
              Recommended · guided start
            </span>
          </div>
          <div className="p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-bold text-gray-900">
                {PILOT.name} · 30 days
              </h3>
              <p className="text-right">
                <span className="text-xl font-bold text-gray-900">
                  $0<span className="text-sm font-medium text-gray-500">/month</span>
                </span>
                <span className="ml-2 text-sm text-gray-500">
                  + {formatAmount(PILOT.depositCents)} refundable deposit
                </span>
              </p>
            </div>
            <p className="mt-1 text-sm text-gray-500">{PILOT.blurb}</p>
            <ul className="mt-4 grid grid-cols-1 gap-2 text-sm text-gray-700 sm:grid-cols-2">
              {PILOT.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span className="mt-0.5 text-brand">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6">
              <form action={startPilot}>
                <button className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white sm:w-auto sm:px-8">
                  Start my 30-day pilot
                </button>
              </form>
              <p className="mt-2 text-xs text-gray-400">
                Starts instantly with full access, no card needed. You can pay the
                refundable {formatAmount(PILOT.depositCents)} deposit afterward
                (returned at the end of the pilot), and we&apos;ll help you get set
                up.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Active-pilot status panel */}
      {view.pilotActive && (
        <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-gray-900">
                Your pilot is active
              </h3>
              <p className="mt-1 text-sm text-gray-500">
                {view.pilotDaysRemaining} day
                {view.pilotDaysRemaining === 1 ? "" : "s"} left
                {view.pilotEndsAtLabel ? ` · ends ${view.pilotEndsAtLabel}` : ""}.
                You have full access to every feature. Choose a plan below
                whenever you&apos;re ready to continue after the pilot.
              </p>
            </div>
            <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700">
              Pilot
            </span>
          </div>

          {/* Refundable setup deposit */}
          <div className="mt-5 border-t border-gray-100 pt-5">
            {view.depositPaid ? (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gray-900">
                    Setup deposit paid
                  </p>
                  <p className="mt-1 text-sm text-gray-500">
                    {view.depositAmountLabel} received
                    {view.depositPaidAtLabel ? ` on ${view.depositPaidAtLabel}` : ""}.
                    It&apos;s fully refundable and returned at the end of your
                    pilot.
                  </p>
                </div>
                <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700">
                  Paid
                </span>
              </div>
            ) : view.depositRefunded ? (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gray-900">
                    Setup deposit refunded
                  </p>
                  <p className="mt-1 text-sm text-gray-500">
                    Your {view.depositAmountLabel} deposit has been returned.
                  </p>
                </div>
                <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
                  Refunded
                </span>
              </div>
            ) : view.showDepositCta ? (
              <div>
                <p className="text-sm font-semibold text-gray-900">
                  Pay your refundable {view.depositAmountLabel} setup deposit
                </p>
                <p className="mt-1 text-sm text-gray-500">
                  A one-time, fully refundable deposit, returned at the end of
                  your pilot. Paid securely through Stripe; we never see your card
                  details.
                </p>
                <form action={startDepositCheckout} className="mt-4">
                  <button
                    disabled={!depositConfigured}
                    className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-8"
                  >
                    Pay {view.depositAmountLabel} deposit
                  </button>
                </form>
                {!depositConfigured && (
                  <p className="mt-2 text-xs text-amber-700">
                    Online deposit payment isn&apos;t connected yet. We&apos;ll
                    send you a secure payment link instead.
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* S868e: the chooser and the Fill pack band (lib/fill-pack). The pack is
          bought on the rental itself, at Set Live. */}
      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        {PRICING_CHOOSER.map((c) => (
          <a
            key={c.target}
            href={c.target === "landlord" ? "#plan-starter" : "#fill-pack"}
            className="rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand"
          >
            <span className="block text-sm font-semibold text-gray-900">{c.ask}</span>
            <span className="block text-sm text-brand">{c.answer}</span>
          </a>
        ))}
      </div>
      <div id="fill-pack" className="mt-4 rounded-2xl border border-brand bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg font-bold text-gray-900">{FILL_PACK_COPY.name}</h3>
          <span className="text-2xl font-bold text-gray-900">{FILL_PACK_COPY.price}</span>
        </div>
        <p className="mt-1 text-sm text-gray-600">{FILL_PACK_COPY.body}</p>
        <ul className="mt-3 grid gap-1.5 text-sm text-gray-700 sm:grid-cols-2">
          {FILL_PACK_COPY.includes.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <span className="mt-0.5 text-brand">✓</span>
              <span>{f}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-gray-600">
          {FILL_PACK_COPY.kijiji} {FILL_PACK_COPY.refund}
        </p>
        <p className="mt-1 text-sm font-medium text-gray-800">{PRICING_LINES.vacancy}</p>
        <p className="mt-3 text-sm text-gray-600">
          Buy it on the rental, when you press Set Live.{" "}
          <Link href="/dashboard/properties" className="font-semibold text-brand underline">
            Open your rentals
          </Link>
        </p>
      </div>
      <p className="mt-3 text-sm text-gray-600">
        {PRICING_LINES.landlord} {PRICING_LINES.increase}
      </p>

      {/* Plan options — the live Free / Growth / Premium ladder plus dark
          Managed (S541). Free is the funnel baseline; paid cards subscribe via
          startCheckout with the tier key. Usage costs (texts, ad spend,
          payment processing) always pass through at cost. */}
      <h3 className="mt-8 text-sm font-semibold uppercase tracking-wider text-gray-500">
        {view.pilotActive
          ? "Continue after your pilot"
          : view.pilotExpired
            ? "Choose a plan to keep going"
            : showPilotOffer
              ? "Or subscribe now and go live"
              : "Plans"}
      </h3>
      <p id="plans" className="mt-1 text-sm text-gray-600">
        You have {rentalCount} {rentalCount === 1 ? "rental" : "rentals"}.{" "}
        {grandfatheredGrowth
          ? "You keep Growth at the price you signed up for, with no limit on rentals."
          : rentalCap != null
            ? `Your plan covers ${rentalCap}.`
            : `${TIERS[suggestedBand].name} covers that.`}{" "}
        Every paid plan has every feature. Pay yearly and get two months free.
      </p>
      {showPilotOffer && (
        <p className="mt-1 text-sm text-gray-500">
          Prefer to start on your own? Subscribe with a card and go live right
          away - no setup call needed.
        </p>
      )}
      <div
        className={`mt-4 grid grid-cols-1 gap-6 lg:grid-cols-3 ${
          visibleTierKeys.length > 3 ? "xl:grid-cols-4" : ""
        }`}
      >
        {visibleTierKeys.map((key) => {
          const tier = TIERS[key];
          const isFree = tier.priceCents === 0;
          const isPicked = key === planIntent;
          const tierConfigured =
            configured &&
            (key !== "managed" || Boolean(process.env.STRIPE_PRICE_MANAGED));
          // "Current plan" when the org is on this exact tier. The free card is
          // also the current plan for a fresh free/trial org (anyone not on a
          // paid plan or an active/expired pilot).
          const isCurrent = isFree
            ? view.planKey === "free" ||
              (!view.isPaid && !view.isPilot && view.planKey === "trial")
            : view.planKey === key && view.isPaid && !subscriptionEnded && !(key === "growth" && grandfatheredGrowth);
          const isGrandfatheredCard = key === "growth" && grandfatheredGrowth;
          // S779: a plan that covers fewer rentals than the account has is shown, not offered.
          const tooSmall = Boolean(tier.rentalCap && key !== "portfolio" && rentalCount > tier.rentalCap);
          return (
            <div
              key={key}
              id={`plan-${key}`}
              className={`flex flex-col rounded-2xl border bg-white p-6 shadow-sm ${
                isPicked
                  ? "border-brand ring-2 ring-brand"
                  : tier.highlight
                    ? "border-brand ring-1 ring-brand"
                    : "border-gray-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-bold text-gray-900">{tier.name}</h3>
                {(isPicked || tier.highlight) && (
                  <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand">
                    {isPicked ? "Your pick" : "Most popular"}
                  </span>
                )}
              </div>
              <p className="mt-1">
                <span className="text-2xl font-bold text-gray-900">
                  {formatPlanPrice(tier.priceCents)}
                </span>
              </p>
              {isGrandfatheredCard ? (
                <p className="text-xs font-medium text-brand">
                  This is today&apos;s price. You keep your original price. Your next bill is shown above.
                </p>
              ) : tier.yearlyCents ? (
                <p className="text-xs text-gray-500">
                  or {formatAmount(tier.yearlyCents)} a year (two months free)
                </p>
              ) : null}
              <p className="mt-1 text-sm text-gray-500">{tier.blurb}</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-gray-700">
                {/* S832: a band card shows its limits; the full list, grouped
                    by job, sits once below the cards (PAID_FEATURE_GROUPS). */}
                {(isBandPlan(key) ? [...tier.features.slice(0, 2), "Everything in the list below"] : tier.features).map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <span className="mt-0.5 text-brand">✓</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-6">
                {isGrandfatheredCard ? (
                  <div className="rounded-lg bg-gray-100 px-4 py-2 text-center text-sm font-medium text-gray-500">
                    Current plan, at your original price
                  </div>
                ) : isCurrent ? (
                  <div className="rounded-lg bg-gray-100 px-4 py-2 text-center text-sm font-medium text-gray-500">
                    Current plan
                  </div>
                ) : isFree ? (
                  <div className="rounded-lg bg-gray-50 px-4 py-2 text-center text-sm font-medium text-gray-400">
                    Free forever
                  </div>
                ) : tooSmall ? (
                  <div className="rounded-lg bg-gray-50 px-4 py-2 text-center text-sm font-medium text-gray-500">
                    Covers {tier.rentalCap} rentals. You have {rentalCount}.
                  </div>
                ) : (
                  <form action={startCheckout} className="space-y-2">
                    <input type="hidden" name="plan" value={key} />
                    {isBandPlan(key) && tier.yearlyCents ? (
                      <select
                        name="interval"
                        defaultValue="month"
                        aria-label={`${tier.name} billing`}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700"
                      >
                        <option value="month">Billed monthly</option>
                        <option value="year">Billed yearly, two months free</option>
                      </select>
                    ) : null}
                    {key === "portfolio" ? (
                      <label className="block text-xs text-gray-600">
                        Rentals above 75 ({formatAmount(EXTRA_RENTAL.priceCents)} each a month)
                        <input
                          type="number"
                          name="extra_rentals"
                          min={0}
                          max={1000}
                          defaultValue={Math.max(0, rentalCount - 75)}
                          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                        />
                      </label>
                    ) : null}
                    <button
                      disabled={!tierConfigured}
                      className="w-full rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {!tierConfigured
                        ? "Billing not configured"
                        : subscriptionEnded && view.planKey === key
                        ? `Restart ${tier.name}`
                        : view.isPaid
                        ? `Switch to ${tier.name}`
                        : view.isPilot
                          ? `Continue on ${tier.name}`
                          : `Subscribe to ${tier.name}`}
                    </button>
                  </form>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* S832 (PLAN-S829 item 4 and 4b): what every paid plan does, grouped
          by job, then what those jobs typically cost elsewhere. */}
      <div id="paid-plans" className="mt-6 rounded-lg border border-[#d9e1dc] bg-white p-[22px]">
        <h3 className="mb-4 text-base font-semibold text-gray-900">Every paid plan includes</h3>
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {PAID_FEATURE_GROUPS.map((g) => (
            <div key={g.head}>
              <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.08em] text-brand">{g.head}</p>
              <ul className="space-y-2 text-sm text-gray-700">
                {g.items.map((f) => (
                  <li key={f} className="flex items-start gap-2">
                    <span className="mt-0.5 text-brand">✓</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-gray-500">{PAID_SUPPORT_LINE}.</p>
      </div>
      <VendorCostTable className="mt-4" />

      {/* S713: the Posting add-on (CA$49 a month on top of Growth). */}
      {addonOffer === "not_sold" ? (
        <div
          id="posting-addon"
          className="mt-6 rounded-2xl border border-gray-200 bg-gray-50 p-5 text-sm text-gray-600"
        >
          <p>{POSTING_NOT_SOLD_NOTE}</p>
        </div>
      ) : addonOffer === "unavailable" ? (
        viewerIsAdmin ? (
          <div
            id="posting-addon"
            className="mt-6 rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-5 text-sm text-gray-600"
          >
            <p className="font-semibold text-gray-800">
              {POSTING_ADDON.name} add-on: coming soon
            </p>
            <p className="mt-1">
              Only our team sees this. Set {POSTING_ADDON.priceEnv} in Vercel
              to put it on sale.
            </p>
          </div>
        ) : null
      ) : (
        <div
          id="posting-addon"
          className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg font-bold text-gray-900">
              {POSTING_ADDON.name} add-on
            </h3>
            <p className="text-xl font-bold text-gray-900">
              {formatPlanPrice(POSTING_ADDON.priceCents)}
            </p>
          </div>
          <p className="mt-1 text-sm text-gray-500">{POSTING_ADDON.blurb}</p>
          <ul className="mt-4 space-y-2 text-sm text-gray-700">
            {POSTING_ADDON.features.map((f) => (
              <li key={f} className="flex items-start gap-2">
                <span className="mt-0.5 text-brand">✓</span>
                <span>{f}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-gray-500">
            The Facebook Marketplace kit and your Facebook Page and Instagram
            stay free with every account.
          </p>
          {addonAccess.allowed ? (
            // S754 (review item 3): standing consent for the free robot sites.
            <div
              id="posting-autopilot"
              className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gray-900">
                    {POSTING_AUTOPILOT_COPY.title}
                  </p>
                  <p className="mt-1 text-xs text-gray-600">
                    {addonAccess.autopilot ? POSTING_AUTOPILOT_COPY.on : POSTING_AUTOPILOT_COPY.off}
                  </p>
                </div>
                {canManageBilling ? (
                  <form action={setPostingAutopilot}>
                    <input type="hidden" name="on" value={addonAccess.autopilot ? "0" : "1"} />
                    <button className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                      {addonAccess.autopilot ? POSTING_AUTOPILOT_COPY.turnOff : POSTING_AUTOPILOT_COPY.turnOn}
                    </button>
                  </form>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="mt-5">
            {addonPending ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-700">
                  {addonPending === "switching_on" ? "Posting is switching on" : "Posting is switching off"}
                </span>
                <a href="/dashboard/billing#posting-addon" className="text-sm font-medium text-brand">
                  Refresh
                </a>
              </div>
            ) : addonOffer === "on_bought" ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700">
                  Posting is on
                </span>
                <form action={removePostingAddon}>
                  <button className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                    Remove Posting
                  </button>
                </form>
                {!POSTING_ADDON_ON_SALE ? (
                  <p className="w-full text-xs text-gray-600">{POSTING_REMOVE_FINAL_NOTE}</p>
                ) : null}
              </div>
            ) : addonOffer === "on_included" ? (
              <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700">
                Posting is on. It is included for your account.
              </span>
            ) : addonOffer === "add" ? (
              <form action={addPostingAddon}>
                <button className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white sm:w-auto sm:px-8">
                  Add Posting for {formatAmount(POSTING_ADDON.priceCents)} a month
                </button>
                <p className="mt-2 text-xs text-gray-400">
                  It goes on your next bill, charged only for the days left
                  this month.
                </p>
              </form>
            ) : addonOffer === "add_free" && !foundingPostingOffered ? (
              // S734 (review item 5): Posting on its own for a Free account.
              <form action={startPostingOnlyCheckout}>
                <p className="mb-3 text-sm text-gray-700">
                  Works with your free rental. Add a paid plan later if you want more rentals live at once.
                </p>
                <button className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white sm:w-auto sm:px-8">
                  Add Posting for {formatAmount(POSTING_ADDON.priceCents)} a month
                </button>
                <p className="mt-2 text-xs text-gray-400">
                  Billed monthly. Cancel anytime; Posting then ends at the end of the period.
                </p>
              </form>
            ) : foundingPostingOffered ? (
              // S732: a founding account saw "Get Growth with Posting ($148)"
              // here, with no founding price. Same checkout as the founding
              // card, with Posting.
              <form action={startFoundingCheckout}>
                <input type="hidden" name="founding" value={searchParams.founding ?? ""} />
                <input type="hidden" name="with_posting" value="1" />
                <p className="mb-3 text-sm text-gray-700">
                  Your founding offer covers Growth and Posting. Free until 30 days after your first
                  booked viewing. Then {formatAmount(foundingWithPosting.firstYear)} a month for the
                  first year.
                </p>
                <button className="w-full rounded-lg bg-green-700 px-4 py-2.5 text-sm font-medium text-white sm:w-auto sm:px-8">
                  Start the founding offer with Posting
                </button>
              </form>
            ) : (
              <form action={startCheckout}>
                <input type="hidden" name="plan" value="growth" />
                <input type="hidden" name="with_posting" value="1" />
                <p className="mb-3 text-sm text-gray-700">
                  Get Growth and Posting together in one checkout.
                </p>
                <button
                  disabled={!growthPriceSet}
                  className="w-full rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:px-8"
                >
                  Get Growth with Posting (
                  {formatAmount(TIERS.growth.priceCents + POSTING_ADDON.priceCents)} a
                  month)
                </button>
              </form>
            )}
          </div>
        </div>
      )}


      <div className="mt-6 rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-xs text-gray-500">
        <p>
          Billed monthly or yearly, plus applicable taxes. On a yearly plan, Posting is {formatAmount(POSTING_ADDON.yearlyCents)} a year. Cancel anytime from the
          billing portal, with no contract and no cancellation fee.
        </p>
      </div>

      <p className="mt-3 text-xs text-gray-400">
        Payments are processed by Stripe; Vacantless never sees your card
        details. Prices are in CAD.
      </p>
    </div>
  );
}

/** S863: how many founding spots are left; shown false when Stripe cannot be read. */
async function countFoundingSpots(): Promise<{ shown: boolean; spots: number }> {
  try {
    const found = await getStripe()!.subscriptions.search({
      query: `metadata['founding_offer']:'${FOUNDING20_OFFER}'`,
      limit: 100,
    });
    return { shown: true, spots: foundingSpotsLeft(found.data.length) };
  } catch {
    return { shown: false, spots: 0 };
  }
}
