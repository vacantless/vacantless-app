import { readFileSync } from "node:fs";
// Unit tests for the pure billing helpers. Run: npx tsx scripts/test-billing.ts
import {
  formatPlanPrice,
  isPaidPlan,
  isAnyPaidPlan,
  planForPriceId,
  isSubscriptionActive,
  needsBillingAttention,
  statusLabel,
  formatPeriodEnd,
  buildBillingView,
  subscriptionPeriodEndSeconds,
  shouldApplyStatus,
  pilotStatus,
  formatAmount,
  isPilotPlan,
  PILOT,
  PILOT_DURATION_DAYS,
  PILOT_DEPOSIT_CENTS,
  normalizeDepositStatus,
  depositStatusLabel,
  DEPOSIT_STATUSES,
  PLAN_ENTITLEMENTS,
  PLAN_FEATURES,
  planEntitlements,
  hasEntitlement,
  canUseSms,
  canUseRenterSms,
  canCollectRentByPlan,
  canUseIncidentIntake,
  canUseIncidentDispatch,
  canUseCaptureEmailIn,
  canUseCaptureTextIn,
  canUseRepairSms,
  canUseListingMarketing,
  canUseLeaseOcr,
  canUseListingAiImport,
  canUseRentalApplications,
  canUseMarketRent,
  canUseServeNotice,
  leaseOcrMonthlyCap,
  LEASE_OCR_CAP_GROWTH,
  LEASE_OCR_CAP_PREMIUM,
  conciergeMonthlyIncluded,
  conciergeUsedLeaseUps,
  conciergeUsageLabel,
  CONCIERGE_INCLUDED_GROWTH,
  CONCIERGE_INCLUDED_PREMIUM,
  CONCIERGE_INCLUDED_MANAGED,
  CONCIERGE_INCLUDED_PILOT,
  CONCIERGE_PACK_QUANTITY,
  CONCIERGE_PACK_PRICE_CENTS,
  conciergeMonthlyCap,
  TIERS,
  TIER_KEYS,
  isTierPurchasable,
  listingCapForPlan,
  BASE_PHOTO_CAP,
  PREMIUM_PHOTO_CAP,
  photoCapForPlan,
  storageUpsellNote,
  freeCapLine,
  FREE_CAP_BILLING_HREF,
  canSetUpRobotSites,
  robotPostingAllowedFor,
  FREE_RENTAL_POSTING_LINE,
} from "../lib/billing";
import { MAX_PHOTOS_PER_PROPERTY } from "../lib/photos";

let passed = 0;
let failed = 0;

function ok(name: string, cond: boolean) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  ✗ ${name}`);
  }
}

// --- Plan catalog (S299/S541: live paid plans = growth/premium/managed) -----
ok("growth price env name (S779 band price; the CA$99 one is LEGACY_GROWTH_PRICE_ENV)", TIERS.growth.priceEnv === "STRIPE_PRICE_GROWTH_BAND");
ok("premium price env name", TIERS.premium.priceEnv === "STRIPE_PRICE_PREMIUM");
ok("managed price env name", TIERS.managed.priceEnv === "STRIPE_PRICE_MANAGED");
ok("growth carries a price env (config-shape purchasable)", isTierPurchasable(TIERS.growth));
ok("premium carries a price env (config-shape purchasable)", isTierPurchasable(TIERS.premium));
ok("managed carries a price env (config-shape purchasable)", isTierPurchasable(TIERS.managed));
ok("formatPlanPrice growth", formatPlanPrice(9900) === "$99/month");
ok("formatPlanPrice premium", formatPlanPrice(24900) === "$249/month");
ok("formatPlanPrice managed", formatPlanPrice(39900) === "$399/month");
ok("concierge pack price", CONCIERGE_PACK_PRICE_CENTS === 4900);
ok("concierge pack quantity", CONCIERGE_PACK_QUANTITY === 3);
ok("formatPlanPrice thousands separator", formatPlanPrice(120000) === "$1,200/month");
const premiumCopy = `${TIERS.premium.blurb} ${TIERS.premium.features.join(" ")}`.toLowerCase();
ok("premium copy does not promise post-viewing follow-up", !premiumCopy.includes("post-viewing"));
ok("premium copy does not frame outcome nudges as automatic reminders", !premiumCopy.includes("automatic reminders"));
// S808b: texted repair requests are on every paid plan, so Premium no longer claims them.
ok("premium copy names a concrete Premium-only feature, not text-in repairs", premiumCopy.includes("larger photo capacity") && !premiumCopy.includes("text in repair"));

// --- isPaidPlan (narrow: the LIVE purchasable paid plans only) --------------
ok("growth is paid", isPaidPlan("growth"));
ok("premium is paid", isPaidPlan("premium"));
ok("managed is paid", isPaidPlan("managed"));
ok("core is NOT a live paid plan (retired legacy)", !isPaidPlan("core"));
ok("plus is NOT a live paid plan (retired legacy)", !isPaidPlan("plus"));
ok("trial is not paid", !isPaidPlan("trial"));
ok("null is not paid", !isPaidPlan(null));
ok("garbage is not paid", !isPaidPlan("enterprise"));

// --- isAnyPaidPlan (broad: live + retired legacy) ---------------------------
ok("isAnyPaidPlan growth", isAnyPaidPlan("growth"));
ok("isAnyPaidPlan premium", isAnyPaidPlan("premium"));
ok("isAnyPaidPlan managed", isAnyPaidPlan("managed"));
ok("isAnyPaidPlan core (legacy)", isAnyPaidPlan("core"));
ok("isAnyPaidPlan plus (legacy)", isAnyPaidPlan("plus"));
ok("isAnyPaidPlan trial false", !isAnyPaidPlan("trial"));
ok("isAnyPaidPlan free false", !isAnyPaidPlan("free"));
ok("isAnyPaidPlan pilot false", !isAnyPaidPlan("pilot"));
ok("isAnyPaidPlan null false", !isAnyPaidPlan(null));

// --- planForPriceId --------------------------------------------------------
const MAP = {
  price_growth: "growth" as const,
  price_premium: "premium" as const,
  price_managed: "managed" as const,
};
ok("price→growth", planForPriceId("price_growth", MAP) === "growth");
ok("price→premium", planForPriceId("price_premium", MAP) === "premium");
ok("price→managed", planForPriceId("price_managed", MAP) === "managed");
ok("unknown price→null", planForPriceId("price_unknown", MAP) === null);
ok("null price→null", planForPriceId(null, MAP) === null);
ok("empty map→null", planForPriceId("price_growth", {}) === null);

// --- status helpers --------------------------------------------------------
ok("active is active", isSubscriptionActive("active"));
ok("trialing is active", isSubscriptionActive("trialing"));
ok("past_due is NOT active", !isSubscriptionActive("past_due"));
ok("canceled is NOT active", !isSubscriptionActive("canceled"));
ok("null is NOT active", !isSubscriptionActive(null));

ok("past_due needs attention", needsBillingAttention("past_due"));
ok("unpaid needs attention", needsBillingAttention("unpaid"));
ok("incomplete needs attention", needsBillingAttention("incomplete"));
ok("active does NOT need attention", !needsBillingAttention("active"));
ok("canceled does NOT need attention (terminal)", !needsBillingAttention("canceled"));
ok("null does NOT need attention", !needsBillingAttention(null));

ok("statusLabel active", statusLabel("active") === "Active");
ok("statusLabel past_due", statusLabel("past_due") === "Past due");
ok("statusLabel incomplete", statusLabel("incomplete") === "Payment incomplete");
ok("statusLabel null → dash", statusLabel(null) === "—");

// --- formatPeriodEnd -------------------------------------------------------
ok(
  "period end formats in Toronto tz",
  formatPeriodEnd("2026-07-15T12:00:00Z", "America/Toronto") === "July 15, 2026",
);
ok("period end null → null", formatPeriodEnd(null) === null);
ok("period end invalid → null", formatPeriodEnd("not-a-date") === null);
// A UTC instant just after midnight Toronto still lands on the right calendar day.
ok(
  "period end respects tz boundary",
  formatPeriodEnd("2026-07-15T04:30:00Z", "America/Toronto") === "July 15, 2026",
);

// --- buildBillingView ------------------------------------------------------
const trial = buildBillingView({
  plan: "trial",
  subscription_status: null,
  stripe_subscription_id: null,
  current_period_end: null,
});
ok("trial: planKey", trial.planKey === "trial");
ok("trial: label", trial.planLabel === "Trial");
ok("trial: not paid", !trial.isPaid);
ok("trial: no subscription", !trial.hasSubscription);
ok("trial: no attention", !trial.needsAttention);
ok("trial: no period end label", trial.periodEndLabel === null);

const activeGrowth = buildBillingView({
  plan: "growth",
  subscription_status: "active",
  stripe_subscription_id: "sub_123",
  current_period_end: "2026-07-15T12:00:00Z",
  timezone: "America/Toronto",
});
ok("active growth: planKey", activeGrowth.planKey === "growth");
ok("active growth: label", activeGrowth.planLabel === "Growth");
ok("active growth: isPaid", activeGrowth.isPaid);
ok("active growth: hasSubscription", activeGrowth.hasSubscription);
ok("active growth: no attention", !activeGrowth.needsAttention);
ok("active growth: period end label", activeGrowth.periodEndLabel === "July 15, 2026");
ok("active growth: statusLabel", activeGrowth.statusLabel === "Active");

const activePremium = buildBillingView({
  plan: "premium",
  subscription_status: "active",
  stripe_subscription_id: "sub_321",
  current_period_end: "2026-07-15T12:00:00Z",
  timezone: "America/Toronto",
});
ok("active premium: planKey + label + paid", activePremium.planKey === "premium" && activePremium.planLabel === "Premium" && activePremium.isPaid);

const activeManaged = buildBillingView({
  plan: "managed",
  subscription_status: "active",
  stripe_subscription_id: "sub_654",
  current_period_end: "2026-07-15T12:00:00Z",
  timezone: "America/Toronto",
});
ok("active managed: planKey + label + paid", activeManaged.planKey === "managed" && activeManaged.planLabel === "Managed" && activeManaged.isPaid);

// Legacy core still RECOGNIZED as paid (no live org is on it, but a pre-migration
// org must not silently drop to trial).
const activeCore = buildBillingView({
  plan: "core",
  subscription_status: "active",
  stripe_subscription_id: "sub_legacy",
  current_period_end: "2026-07-15T12:00:00Z",
  timezone: "America/Toronto",
});
ok("legacy core: still planKey core + label Core + paid", activeCore.planKey === "core" && activeCore.planLabel === "Core" && activeCore.isPaid);

const pastDuePlus = buildBillingView({
  plan: "plus",
  subscription_status: "past_due",
  stripe_subscription_id: "sub_456",
  current_period_end: "2026-07-15T12:00:00Z",
});
ok("past_due plus: still paid tier", pastDuePlus.isPaid && pastDuePlus.planKey === "plus");
ok("past_due plus: needs attention", pastDuePlus.needsAttention);
ok("past_due plus: statusLabel", pastDuePlus.statusLabel === "Past due");

// An unknown/garbage plan falls back to trial (defensive).
const garbage = buildBillingView({
  plan: "enterprise",
  subscription_status: null,
  stripe_subscription_id: null,
  current_period_end: null,
});
ok("garbage plan → trial fallback", garbage.planKey === "trial" && !garbage.isPaid);

// Invalid period end on an otherwise-active sub → null label, no crash.
const badDate = buildBillingView({
  plan: "core",
  subscription_status: "active",
  stripe_subscription_id: "sub_789",
  current_period_end: "garbage",
});
ok("bad period end → null label", badDate.periodEndLabel === null && badDate.periodEnd === null);

// --- subscriptionPeriodEndSeconds (webhook sync) ---------------------------
// Newer API (dahlia): value lives on the item, top level absent → use item.
ok(
  "period end: reads item-level (dahlia shape)",
  subscriptionPeriodEndSeconds({ items: { data: [{ current_period_end: 1784137920 }] } }) ===
    1784137920,
);
// Older API: only top level present → fall back to it.
ok(
  "period end: falls back to top level (legacy shape)",
  subscriptionPeriodEndSeconds({ current_period_end: 1700000000 }) === 1700000000,
);
// Item value wins when both are present.
ok(
  "period end: item wins over top level",
  subscriptionPeriodEndSeconds({
    current_period_end: 1700000000,
    items: { data: [{ current_period_end: 1784137920 }] },
  }) === 1784137920,
);
ok("period end: neither present → null", subscriptionPeriodEndSeconds({}) === null);
ok(
  "period end: empty items → null",
  subscriptionPeriodEndSeconds({ items: { data: [] } }) === null,
);

// --- shouldApplyStatus (stale-incomplete guard) ----------------------------
// Non-incomplete statuses always apply.
ok("status: active always applies", shouldApplyStatus("active", "incomplete", true));
ok("status: canceled always applies", shouldApplyStatus("canceled", "active", true));
// Incomplete on a NEW subscription applies (a genuinely-stuck payment surfaces).
ok("status: incomplete on new sub applies", shouldApplyStatus("incomplete", "canceled", false));
ok("status: incomplete with no prior applies", shouldApplyStatus("incomplete", null, true));
ok(
  "status: incomplete when still incomplete applies",
  shouldApplyStatus("incomplete", "incomplete", true),
);
// The bug we fixed: a stale `incomplete` must NOT clobber an active same-sub.
ok(
  "status: stale incomplete skipped over active (same sub)",
  shouldApplyStatus("incomplete", "active", true) === false,
);
ok(
  "status: stale incomplete skipped over past_due (same sub)",
  shouldApplyStatus("incomplete", "past_due", true) === false,
);

// --- Pilot tier ------------------------------------------------------------
ok("isPilotPlan true for 'pilot'", isPilotPlan("pilot"));
ok("isPilotPlan false for core/plus/trial/null",
  !isPilotPlan("core") && !isPilotPlan("plus") && !isPilotPlan("trial") && !isPilotPlan(null));
ok("pilot is not a paid plan", !isPaidPlan("pilot"));

ok("formatAmount has no /month suffix", formatAmount(20000) === "$200");
ok("PILOT deposit + duration constants", PILOT_DEPOSIT_CENTS === 20000 && PILOT_DURATION_DAYS === 30);
ok("PILOT config exposes deposit + duration", PILOT.depositCents === 20000 && PILOT.durationDays === 30);

// pilotStatus: never started
{
  const s = pilotStatus(null);
  ok("pilot not started => inactive", !s.started && !s.active && !s.expired && s.daysRemaining === 0);
}
// pilotStatus: day 0 (just started) => ~30 days left, active
{
  const now = new Date("2026-06-15T12:00:00.000Z");
  const s = pilotStatus("2026-06-15T12:00:00.000Z", now);
  ok("pilot just started is active", s.started && s.active && !s.expired);
  ok("pilot day 0 has 30 days left", s.daysRemaining === 30);
  ok("pilot endsAt = +30 days", s.endsAt?.toISOString() === "2026-07-15T12:00:00.000Z");
}
// pilotStatus: mid-window => days remaining counts down (ceil)
{
  const start = "2026-06-01T00:00:00.000Z";
  const now = new Date("2026-06-21T00:00:00.000Z"); // 20 days in -> 10 left
  const s = pilotStatus(start, now);
  ok("pilot mid-window active", s.active && !s.expired);
  ok("pilot mid-window 10 days left", s.daysRemaining === 10);
}
// pilotStatus: just past 30 days => expired, 0 left
{
  const start = "2026-06-01T00:00:00.000Z";
  const now = new Date("2026-07-01T00:00:01.000Z"); // 1s past 30d
  const s = pilotStatus(start, now);
  ok("pilot expired after 30 days", s.started && s.expired && !s.active);
  ok("pilot expired has 0 days left", s.daysRemaining === 0);
}
// pilotStatus: invalid date => not started
ok("pilot invalid date => not started", pilotStatus("not-a-date").started === false);

// buildBillingView: active pilot
{
  const now = new Date("2026-06-20T00:00:00.000Z");
  const v = buildBillingView({
    plan: "pilot",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_started_at: "2026-06-15T00:00:00.000Z", // 5 days in -> 25 left
    timezone: "America/Toronto",
    now,
  });
  ok("view pilot planKey + label", v.planKey === "pilot" && v.planLabel === "Pilot");
  ok("view pilot is not paid", v.isPaid === false && v.isPilot === true);
  ok("view pilot active + 25 days left", v.pilotActive && !v.pilotExpired && v.pilotDaysRemaining === 25);
  ok("view pilot ends label present", typeof v.pilotEndsAtLabel === "string");
}
// buildBillingView: expired pilot
{
  const now = new Date("2026-08-01T00:00:00.000Z");
  const v = buildBillingView({
    plan: "pilot",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_started_at: "2026-06-15T00:00:00.000Z",
    now,
  });
  ok("view expired pilot flagged", v.isPilot && v.pilotExpired && !v.pilotActive && v.pilotDaysRemaining === 0);
}
// buildBillingView: a paid plan ignores pilot fields
{
  const v = buildBillingView({
    plan: "core",
    subscription_status: "active",
    stripe_subscription_id: "sub_x",
    current_period_end: null,
    pilot_started_at: "2026-06-15T00:00:00.000Z",
  });
  ok("paid plan not treated as pilot", v.isPaid && !v.isPilot && !v.pilotActive);
}

// --- Pilot deposit ---------------------------------------------------------
{
  ok("deposit statuses are none/paid/refunded", DEPOSIT_STATUSES.join(",") === "none,paid,refunded");
  ok("normalize paid", normalizeDepositStatus("paid") === "paid");
  ok("normalize refunded", normalizeDepositStatus("refunded") === "refunded");
  ok("normalize none default for null", normalizeDepositStatus(null) === "none");
  ok("normalize none default for junk", normalizeDepositStatus("whatever") === "none");
  ok("label paid", depositStatusLabel("paid") === "Deposit paid");
  ok("label refunded", depositStatusLabel("refunded") === "Deposit refunded");
  ok("label none", depositStatusLabel("none") === "Deposit not paid");
}
// buildBillingView: active pilot, deposit unpaid -> CTA shown
{
  const now = new Date("2026-06-20T00:00:00.000Z");
  const v = buildBillingView({
    plan: "pilot",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_started_at: "2026-06-15T00:00:00.000Z",
    pilot_deposit_status: "none",
    now,
  });
  ok("active pilot unpaid: CTA shown", v.showDepositCta === true);
  ok("active pilot unpaid: not paid", v.depositPaid === false && v.depositRefunded === false);
  ok("active pilot unpaid: default $200 label", v.depositAmountLabel === "$200");
  ok("active pilot unpaid: status label", v.depositStatusLabel === "Deposit not paid");
  ok("active pilot unpaid: no paid date", v.depositPaidAtLabel === null);
}
// buildBillingView: active pilot, deposit paid -> CTA hidden, paid reflected
{
  const now = new Date("2026-06-20T00:00:00.000Z");
  const v = buildBillingView({
    plan: "pilot",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_started_at: "2026-06-15T00:00:00.000Z",
    pilot_deposit_status: "paid",
    pilot_deposit_amount_cents: 20000,
    pilot_deposit_paid_at: "2026-06-16T12:00:00.000Z",
    now,
  });
  ok("paid pilot: CTA hidden", v.showDepositCta === false);
  ok("paid pilot: depositPaid true", v.depositPaid === true);
  ok("paid pilot: amount label from collected", v.depositAmountLabel === "$200");
  ok("paid pilot: paid date present", typeof v.depositPaidAtLabel === "string");
}
// buildBillingView: refunded deposit
{
  const v = buildBillingView({
    plan: "pilot",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_started_at: "2026-06-15T00:00:00.000Z",
    pilot_deposit_status: "refunded",
    now: new Date("2026-06-20T00:00:00.000Z"),
  });
  ok("refunded pilot: refunded flag", v.depositRefunded === true && v.depositPaid === false);
  ok("refunded pilot: CTA hidden", v.showDepositCta === false);
}
// buildBillingView: expired pilot, unpaid -> no CTA (window over)
{
  const v = buildBillingView({
    plan: "pilot",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_started_at: "2026-05-01T00:00:00.000Z",
    pilot_deposit_status: "none",
    now: new Date("2026-06-20T00:00:00.000Z"),
  });
  ok("expired pilot unpaid: no CTA", v.showDepositCta === false);
}
// buildBillingView: trial (no pilot) never shows the deposit CTA
{
  const v = buildBillingView({
    plan: "trial",
    subscription_status: null,
    stripe_subscription_id: null,
    current_period_end: null,
    pilot_deposit_status: "none",
  });
  ok("trial: no deposit CTA", v.showDepositCta === false);
  ok("trial: deposit status none", v.depositStatus === "none");
}

// --- Plan entitlements (S220 feature × tier matrix) ------------------------
// The `sms` gate is LIVE-enforced (sendTenantMessage); its values across the
// legacy plan ladder must NOT change from the S214 mapping (Plus + Pilot only).
ok("canUseSms: trial false", canUseSms("trial") === false);
ok("canUseSms: core false (base paid tier, email only)", canUseSms("core") === false);
ok("canUseSms: plus true (upper paid tier)", canUseSms("plus") === true);
ok("canUseSms: pilot true (full product access)", canUseSms("pilot") === true);
// Unknown / missing plan defaults to the trial entitlements (no paid capability).
ok("canUseSms: unknown plan false", canUseSms("enterprise") === false);
ok("canUseSms: null false", canUseSms(null) === false);
ok("canUseSms: undefined false", canUseSms(undefined) === false);
// planEntitlements normalizes unknown -> trial (same object identity).
ok("planEntitlements unknown -> trial", planEntitlements("nope") === PLAN_ENTITLEMENTS.trial);
ok("planEntitlements plus has sms", planEntitlements("plus").sms === true);
// hasEntitlement is the generic form the typed helpers delegate to.
ok("hasEntitlement(plus, sms) true", hasEntitlement("plus", "sms") === true);
ok("hasEntitlement(core, sms) false", hasEntitlement("core", "sms") === false);
ok(
  "canUseSms mirrors hasEntitlement",
  ["trial", "pilot", "core", "plus", "starter", "growth", "premium", "managed", "x", null].every(
    (p) => canUseSms(p) === hasEntitlement(p, "sms"),
  ),
);
// Every entitlement record now carries the full feature set (not just sms).
ok(
  "entitlements map: every plan has all PLAN_FEATURES keys",
  (Object.keys(PLAN_ENTITLEMENTS) as Array<keyof typeof PLAN_ENTITLEMENTS>).every(
    (k) =>
      JSON.stringify(Object.keys(PLAN_ENTITLEMENTS[k]).sort()) ===
      JSON.stringify([...PLAN_FEATURES].sort()),
  ),
);
ok("PLAN_FEATURES has 18 features", PLAN_FEATURES.length === 18);

// --- Renter-facing SMS gate (S296: paid tiers Growth+; Free + trial = false) --
// DEFINED now; not yet wired at the renter call sites (see NEXT-SESSION).
ok("canUseRenterSms: trial false", canUseRenterSms("trial") === false);
ok("canUseRenterSms: free false (email-only funnel)", canUseRenterSms("free") === false);
ok("canUseRenterSms: growth true", canUseRenterSms("growth") === true);
ok("canUseRenterSms: premium true", canUseRenterSms("premium") === true);
ok("canUseRenterSms: managed true", canUseRenterSms("managed") === true);
ok("canUseRenterSms: pilot true", canUseRenterSms("pilot") === true);
ok("canUseRenterSms: core true (legacy leasing tier)", canUseRenterSms("core") === true);
ok("canUseRenterSms: null false", canUseRenterSms(null) === false);

// --- Rent-collection gate (S868e: paid plans and pilot; Free and trial off) -
ok("canCollectRentByPlan: free false (S868e)", canCollectRentByPlan("free") === false);
ok(
  "rent_collection: free false (S868e, was free since S594)",
  hasEntitlement("free", "rent_collection") === false,
);
ok("canCollectRentByPlan: starter true (S868e Landlord)", canCollectRentByPlan("starter") === true);
ok("canCollectRentByPlan: portfolio true", canCollectRentByPlan("portfolio") === true);
ok("canCollectRentByPlan: pilot true", canCollectRentByPlan("pilot") === true);
ok("canCollectRentByPlan: null false", canCollectRentByPlan(null) === false);
ok("canCollectRentByPlan: growth true", canCollectRentByPlan("growth") === true);
ok("canCollectRentByPlan: premium true", canCollectRentByPlan("premium") === true);
ok("canCollectRentByPlan: managed true", canCollectRentByPlan("managed") === true);
ok("canCollectRentByPlan: trial false", canCollectRentByPlan("trial") === false);

// --- accounting (Premium only) ---------------------------------------------
ok("accounting: premium only", hasEntitlement("premium", "accounting") === true);
ok("accounting: managed true", hasEntitlement("managed", "accounting") === true);
ok("accounting: growth false", hasEntitlement("growth", "accounting") === false);

// --- bank_feed (Growth & up; Free/trial false) -----------------------------
ok("bank_feed: growth true", hasEntitlement("growth", "bank_feed") === true);
ok("bank_feed: premium true", hasEntitlement("premium", "bank_feed") === true);
ok("bank_feed: free false", hasEntitlement("free", "bank_feed") === false);
ok("bank_feed: trial false", hasEntitlement("trial", "bank_feed") === false);

// --- Capture ingress gates (S368: email-in = Growth+, text-in = Premium) ----
ok("capture_email_in: free false (funnel)", canUseCaptureEmailIn("free") === false);
ok("capture_email_in: growth true (mid tier)", canUseCaptureEmailIn("growth") === true);
ok("capture_email_in: premium true", canUseCaptureEmailIn("premium") === true);
ok("capture_email_in: managed true", canUseCaptureEmailIn("managed") === true);
ok("capture_email_in: trial false", canUseCaptureEmailIn("trial") === false);
ok("capture_email_in: null false", canUseCaptureEmailIn(null) === false);
ok("capture_text_in: free false", canUseCaptureTextIn("free") === false);
ok("capture_text_in: growth false (gated above email)", canUseCaptureTextIn("growth") === false);
ok("capture_text_in: premium true (upper tier)", canUseCaptureTextIn("premium") === true);
ok("capture_text_in: managed true (upper tier)", canUseCaptureTextIn("managed") === true);
ok("capture_text_in: pilot true (full access)", canUseCaptureTextIn("pilot") === true);
ok(
  "text-in is strictly above email-in (no plan has text without email)",
  (["free", "trial", "core", "plus", "growth", "premium", "managed", "pilot"] as const).every(
    (p) => !canUseCaptureTextIn(p) || canUseCaptureEmailIn(p),
  ),
);

// --- Repair-appointment-reminder SMS gate (S387: Premium+, mirrors text-in) --
// The email/in-app reminder legs are ungated; only the SMS leg needs this.
ok("repair_sms: free false", canUseRepairSms("free") === false);
ok("repair_sms: growth true (S759n)", canUseRepairSms("growth") === true);
ok("repair_sms: premium true (upper tier)", canUseRepairSms("premium") === true);
ok("repair_sms: managed true (upper tier)", canUseRepairSms("managed") === true);
ok("repair_sms: pilot true (full access)", canUseRepairSms("pilot") === true);
ok("repair_sms: trial false", canUseRepairSms("trial") === false);
ok("repair_sms: null false", canUseRepairSms(null) === false);

ok("listing_marketing: free false", canUseListingMarketing("free") === false);
ok("listing_marketing: growth true (paid convenience)", canUseListingMarketing("growth") === true);
ok("listing_marketing: premium true", canUseListingMarketing("premium") === true);
ok("listing_marketing: managed true", canUseListingMarketing("managed") === true);
ok("listing_marketing: pilot true (full access)", canUseListingMarketing("pilot") === true);
ok("listing_marketing: core false (legacy non-marketing)", canUseListingMarketing("core") === false);
ok("listing_marketing: trial false", canUseListingMarketing("trial") === false);
ok("listing_marketing: null false", canUseListingMarketing(null) === false);

// --- lease_ocr (Growth & up; S425 paid time-saver, monthly-capped) ----------
ok("lease_ocr: free false", canUseLeaseOcr("free") === false);
ok("lease_ocr: growth true", canUseLeaseOcr("growth") === true);
ok("lease_ocr: premium true", canUseLeaseOcr("premium") === true);
ok("lease_ocr: managed true", canUseLeaseOcr("managed") === true);
ok("lease_ocr: pilot true (full access)", canUseLeaseOcr("pilot") === true);
ok("lease_ocr: core false", canUseLeaseOcr("core") === false);
ok("lease_ocr: trial false", canUseLeaseOcr("trial") === false);
ok("lease_ocr: null false", canUseLeaseOcr(null) === false);
// --- listing_ai_import (Growth & up; S428 AI listing-import backfill) --------
ok("listing_ai_import: free false", canUseListingAiImport("free") === false);
ok("listing_ai_import: growth true", canUseListingAiImport("growth") === true);
ok("listing_ai_import: premium true", canUseListingAiImport("premium") === true);
ok("listing_ai_import: managed true", canUseListingAiImport("managed") === true);
ok("listing_ai_import: pilot true (full access)", canUseListingAiImport("pilot") === true);
ok("listing_ai_import: core false", canUseListingAiImport("core") === false);
ok("listing_ai_import: plus false", canUseListingAiImport("plus") === false);
ok("listing_ai_import: trial false", canUseListingAiImport("trial") === false);
ok("listing_ai_import: null false", canUseListingAiImport(null) === false);
// --- applications (Growth & up; S453/S454 rental application + screening) ----
ok("applications: free false", canUseRentalApplications("free") === false);
ok("applications: growth true", canUseRentalApplications("growth") === true);
ok("applications: premium true", canUseRentalApplications("premium") === true);
ok("applications: managed true", canUseRentalApplications("managed") === true);
ok("applications: pilot true (full access)", canUseRentalApplications("pilot") === true);
ok("applications: core false", canUseRentalApplications("core") === false);
ok("applications: plus false", canUseRentalApplications("plus") === false);
ok("applications: trial false", canUseRentalApplications("trial") === false);
ok("applications: null false", canUseRentalApplications(null) === false);
ok("applications mirrors hasEntitlement", canUseRentalApplications("growth") === hasEntitlement("growth", "applications"));

// --- market_rent (Growth & up; S544 public-benchmark rent guidance) ---------
ok("market_rent: free false", canUseMarketRent("free") === false);
ok("market_rent: growth true", canUseMarketRent("growth") === true);
ok("market_rent: premium true", canUseMarketRent("premium") === true);
ok("market_rent: managed true", canUseMarketRent("managed") === true);
ok("market_rent: pilot true (full access)", canUseMarketRent("pilot") === true);
ok("market_rent: core false", canUseMarketRent("core") === false);
ok("market_rent: plus false", canUseMarketRent("plus") === false);
ok("market_rent: trial false", canUseMarketRent("trial") === false);
ok("market_rent: null false", canUseMarketRent(null) === false);
ok("market_rent mirrors hasEntitlement", canUseMarketRent("growth") === hasEntitlement("growth", "market_rent"));

// --- serve_notice (Growth & up; S460 serve-on-behalf N1 + vault) --------------
ok("serve_notice: free false", canUseServeNotice("free") === false);
ok("serve_notice: growth true", canUseServeNotice("growth") === true);
ok("serve_notice: premium true", canUseServeNotice("premium") === true);
ok("serve_notice: managed true", canUseServeNotice("managed") === true);
ok("serve_notice: pilot true (full access)", canUseServeNotice("pilot") === true);
ok("serve_notice: core false", canUseServeNotice("core") === false);
ok("serve_notice: plus false", canUseServeNotice("plus") === false);
ok("serve_notice: trial false", canUseServeNotice("trial") === false);
ok("serve_notice: null false", canUseServeNotice(null) === false);
ok("serve_notice mirrors hasEntitlement", canUseServeNotice("growth") === hasEntitlement("growth", "serve_notice"));
ok("lease_ocr cap: free 0", leaseOcrMonthlyCap("free") === 0);
ok("lease_ocr cap: growth = growth cap", leaseOcrMonthlyCap("growth") === LEASE_OCR_CAP_GROWTH);
ok("lease_ocr cap: premium = premium cap", leaseOcrMonthlyCap("premium") === LEASE_OCR_CAP_PREMIUM);
ok("lease_ocr cap: managed = premium cap", leaseOcrMonthlyCap("managed") === LEASE_OCR_CAP_PREMIUM);
ok("lease_ocr cap: pilot = premium cap", leaseOcrMonthlyCap("pilot") === LEASE_OCR_CAP_PREMIUM);
ok("lease_ocr cap: premium > growth", LEASE_OCR_CAP_PREMIUM > LEASE_OCR_CAP_GROWTH);
ok("concierge included: free 0", conciergeMonthlyIncluded("free") === 0);
ok("concierge included: core 0", conciergeMonthlyIncluded("core") === 0);
ok("concierge included: plus 0", conciergeMonthlyIncluded("plus") === 0);
ok("concierge included: growth allowance", conciergeMonthlyIncluded("growth") === CONCIERGE_INCLUDED_GROWTH);
ok("concierge included: premium allowance", conciergeMonthlyIncluded("premium") === CONCIERGE_INCLUDED_PREMIUM);
ok("concierge included: managed allowance", conciergeMonthlyIncluded("managed") === CONCIERGE_INCLUDED_MANAGED);
ok("concierge included: pilot founder allowance", conciergeMonthlyIncluded("pilot") === CONCIERGE_INCLUDED_PILOT);
ok("concierge included: unknown 0", conciergeMonthlyIncluded("enterprise") === 0);
ok("concierge included: premium > growth", CONCIERGE_INCLUDED_PREMIUM > CONCIERGE_INCLUDED_GROWTH);
ok("concierge included: managed > premium", CONCIERGE_INCLUDED_MANAGED > CONCIERGE_INCLUDED_PREMIUM);
ok("concierge included: pilot > premium", CONCIERGE_INCLUDED_PILOT > CONCIERGE_INCLUDED_PREMIUM);
ok("concierge cap: free 0", conciergeMonthlyCap("free") === 0);
ok("concierge cap: growth default", conciergeMonthlyCap("growth") === CONCIERGE_INCLUDED_GROWTH);
ok("concierge cap: premium default", conciergeMonthlyCap("premium") === CONCIERGE_INCLUDED_PREMIUM);
ok("concierge cap: managed default", conciergeMonthlyCap("managed") === CONCIERGE_INCLUDED_MANAGED);
ok("concierge cap: pilot default", conciergeMonthlyCap("pilot") === CONCIERGE_INCLUDED_PILOT);
ok("concierge cap: override wins", conciergeMonthlyCap("growth", { overrideCap: 99 }) === 99);
ok("concierge cap: override can be zero", conciergeMonthlyCap("growth", { overrideCap: 0 }) === 0);
ok("concierge cap: packs add to default", conciergeMonthlyCap("premium", { packs: 3 }) === CONCIERGE_INCLUDED_PREMIUM + 3);
ok("concierge cap: growth pack total", conciergeMonthlyCap("growth", { packs: 3 }) === 5);
ok("concierge cap: premium two packs total", conciergeMonthlyCap("premium", { packs: 6 }) === 12);
ok("concierge cap: packs floor fractions", conciergeMonthlyCap("growth", { packs: 2.9 }) === CONCIERGE_INCLUDED_GROWTH + 2);
ok("concierge cap: negative packs clamp", conciergeMonthlyCap("growth", { packs: -4 }) === CONCIERGE_INCLUDED_GROWTH);
ok("concierge cap: override floors fractions", conciergeMonthlyCap("growth", { overrideCap: 4.9 }) === 4);
ok("concierge cap: negative override clamps", conciergeMonthlyCap("growth", { overrideCap: -3 }) === 0);
ok("concierge cap: override wins over packs", conciergeMonthlyCap("growth", { overrideCap: 8, packs: 3 }) === 8);
ok("concierge used lease-ups: same property collapses to one", conciergeUsedLeaseUps([
  { propertyId: "p1" },
  { propertyId: "p1" },
  { propertyId: "p1" },
]) === 1);
ok("concierge used lease-ups: distinct properties count separately", conciergeUsedLeaseUps([
  { propertyId: "p1" },
  { propertyId: "p2" },
  { propertyId: "p1" },
]) === 2);
ok("concierge used lease-ups: blank properties ignored", conciergeUsedLeaseUps([
  { propertyId: null },
  { propertyId: "" },
  { propertyId: "p1" },
]) === 1);
ok(
  "concierge usage label: zero usage of allowance",
  conciergeUsageLabel({ used: 0, included: CONCIERGE_INCLUDED_GROWTH }) ===
    `0 of ${CONCIERGE_INCLUDED_GROWTH} done-for-you lease-ups this month`,
);
ok(
  "concierge usage label: partial allowance",
  conciergeUsageLabel({ used: 1, included: CONCIERGE_INCLUDED_GROWTH }) ===
    `1 of ${CONCIERGE_INCLUDED_GROWTH} done-for-you lease-ups this month`,
);
ok(
  "concierge usage label: formats over allowance",
  conciergeUsageLabel({ used: CONCIERGE_INCLUDED_GROWTH + 2, included: CONCIERGE_INCLUDED_GROWTH }) ===
    `${CONCIERGE_INCLUDED_GROWTH + 2} of ${CONCIERGE_INCLUDED_GROWTH} done-for-you lease-ups this month`,
);
ok(
  "concierge usage label: no included allowance",
  conciergeUsageLabel({ used: 0, included: 0 }) === "0 done-for-you lease-ups this month",
);
ok(
  "concierge usage label: floors negative and decimal values",
  conciergeUsageLabel({ used: -3.5, included: 2.9 }) === "0 of 2 done-for-you lease-ups this month",
);

// --- incident_intake (Growth & up; Option B Slices 1-4) --------------------
ok("incident_intake: growth true", hasEntitlement("growth", "incident_intake") === true);
ok("incident_intake: premium true", hasEntitlement("premium", "incident_intake") === true);
ok("incident_intake: managed true", hasEntitlement("managed", "incident_intake") === true);
ok("incident_intake: pilot true", hasEntitlement("pilot", "incident_intake") === true);
ok("incident_intake: free false", hasEntitlement("free", "incident_intake") === false);
ok("incident_intake: trial false", hasEntitlement("trial", "incident_intake") === false);
ok("canUseIncidentIntake: growth true", canUseIncidentIntake("growth") === true);
ok("canUseIncidentIntake: free false", canUseIncidentIntake("free") === false);

// --- incident_dispatch (Premium only; the guardrail amendment, Slices 5-7) --
ok("incident_dispatch: premium true", hasEntitlement("premium", "incident_dispatch") === true);
ok("incident_dispatch: managed true", hasEntitlement("managed", "incident_dispatch") === true);
ok("incident_dispatch: pilot true", hasEntitlement("pilot", "incident_dispatch") === true);
ok("incident_dispatch: growth true (S759)", hasEntitlement("growth", "incident_dispatch") === true);
ok("incident_dispatch: free false", hasEntitlement("free", "incident_dispatch") === false);
ok("canUseIncidentDispatch: premium true", canUseIncidentDispatch("premium") === true);
ok("canUseIncidentDispatch: managed true", canUseIncidentDispatch("managed") === true);
ok("canUseIncidentDispatch: growth true (S759)", canUseIncidentDispatch("growth") === true);

// --- Live tier ladder shape (Free $0 < Growth $99 < Premium $249 < Managed $399) -----------
ok("TIER_KEYS order", JSON.stringify(TIER_KEYS) === '["free","starter","growth","portfolio","premium","managed"]');
ok("Free $0", TIERS.free.priceCents === 0);
ok("S779 bands: Starter $29, Growth $79, Portfolio $149", TIERS.starter.priceCents === 2900 && TIERS.growth.priceCents === 7900 && TIERS.portfolio.priceCents === 14900);
ok("S779 yearly = ten months", ["starter", "growth", "portfolio"].every((k) => TIERS[k as "growth"].yearlyCents === TIERS[k as "growth"].priceCents * 10));
ok("S868e caps 9/25/75 (Landlord 9, was 5) and texts 200/500/1000", TIERS.starter.rentalCap === 9 && TIERS.growth.rentalCap === 25 && TIERS.portfolio.rentalCap === 75 && TIERS.starter.textCap === 200 && TIERS.growth.textCap === 500 && TIERS.portfolio.textCap === 1000);
ok("Premium $249", TIERS.premium.priceCents === 24900);
ok("Managed $399", TIERS.managed.priceCents === 39900);
ok(
  "tier prices strictly ascending",
  TIERS.free.priceCents < TIERS.growth.priceCents &&
    TIERS.growth.priceCents < TIERS.premium.priceCents &&
    TIERS.premium.priceCents < TIERS.managed.priceCents,
);
ok("S868e: Landlord (starter) is the highlighted tier", TIERS.starter.highlight === true && !TIERS.growth.highlight);
// S299: the paid tiers now carry their price-id env names, so they are
// config-shape purchasable; Free ($0) is never purchasable. (The live runtime
// gate is isBillingConfigured in lib/stripe.ts, which checks the env VALUES.)
ok("Growth is config-shape purchasable", isTierPurchasable(TIERS.growth) === true);
ok("Premium is config-shape purchasable", isTierPurchasable(TIERS.premium) === true);
ok("Managed is config-shape purchasable", isTierPurchasable(TIERS.managed) === true);
ok("Free is $0 and never purchasable", isTierPurchasable(TIERS.free) === false);
const freeTierCopy = `${TIERS.free.blurb} ${TIERS.free.features.join(" ")}`.toLowerCase();
const growthTierCopy = `${TIERS.growth.blurb} ${TIERS.growth.features.join(" ")}`.toLowerCase();
// S702j: Free and Growth read like the homepage pricing (leasing first).
ok("Free tier card offers one live rental", freeTierCopy.includes("one live rental"));
// S717: texting is Agile only until each landlord has its own number; Growth must not sell it.
// S726 sells texting on Growth (Twilio); S734 brings the assertion back to the truth.
ok("Growth tier card sells renter texts (S726)", /\btexts?\b/i.test(growthTierCopy));
ok("Growth tier card no longer lists rent collection", !growthTierCopy.includes("rent collection"));
ok("Growth blurb no longer says collect rent", !TIERS.growth.blurb.toLowerCase().includes("collect rent"));

// --- Listing allowance (Free funnel cap; config-only until wired) -----------
ok("listing cap: free = 1", TIERS.free.maxActiveListings === 1);
ok("listing cap: growth unlimited", TIERS.growth.maxActiveListings === null);
ok("listing cap: premium unlimited", TIERS.premium.maxActiveListings === null);
ok("listing cap: managed unlimited", TIERS.managed.maxActiveListings === null);
ok("listingCapForPlan free -> 1", listingCapForPlan("free") === 1);
ok("listingCapForPlan trial -> free cap (1)", listingCapForPlan("trial") === 1);
ok("listingCapForPlan unknown -> free cap (1)", listingCapForPlan("zzz") === 1);
ok("listingCapForPlan null -> free cap (1)", listingCapForPlan(null) === 1);
ok("listingCapForPlan growth -> unlimited", listingCapForPlan("growth") === null);
ok("listingCapForPlan premium -> unlimited", listingCapForPlan("premium") === null);
ok("listingCapForPlan managed -> unlimited", listingCapForPlan("managed") === null);
ok("listingCapForPlan pilot -> unlimited", listingCapForPlan("pilot") === null);
ok("listingCapForPlan core -> unlimited (legacy paid)", listingCapForPlan("core") === null);
ok("listingCapForPlan plus -> unlimited (legacy paid)", listingCapForPlan("plus") === null);

// --- Photo storage allowance (per-tier) ------------------------------------
// The base cap MUST equal the photos-module constant the uploader validates
// against, or the display and enforcement would disagree.
ok(
  "BASE_PHOTO_CAP matches MAX_PHOTOS_PER_PROPERTY",
  BASE_PHOTO_CAP === MAX_PHOTOS_PER_PROPERTY,
);
ok("Premium cap is higher than base", PREMIUM_PHOTO_CAP > BASE_PHOTO_CAP);

// Every non-top plan resolves to the base cap. Premium and Managed get more.
ok("photoCapForPlan trial -> base", photoCapForPlan("trial") === BASE_PHOTO_CAP);
ok("photoCapForPlan core -> base", photoCapForPlan("core") === BASE_PHOTO_CAP);
ok("photoCapForPlan plus -> base", photoCapForPlan("plus") === BASE_PHOTO_CAP);
ok("photoCapForPlan pilot -> base", photoCapForPlan("pilot") === BASE_PHOTO_CAP);
ok("photoCapForPlan free -> base", photoCapForPlan("free") === BASE_PHOTO_CAP);
ok("photoCapForPlan growth -> base", photoCapForPlan("growth") === BASE_PHOTO_CAP);
ok("photoCapForPlan null -> base", photoCapForPlan(null) === BASE_PHOTO_CAP);
ok("photoCapForPlan unknown -> base", photoCapForPlan("zzz") === BASE_PHOTO_CAP);
ok("photoCapForPlan premium -> premium cap", photoCapForPlan("premium") === PREMIUM_PHOTO_CAP);
ok("photoCapForPlan managed -> premium cap", photoCapForPlan("managed") === PREMIUM_PHOTO_CAP);

// --- storageUpsellNote ------------------------------------------------------
{
  // Well under the base cap on a non-premium plan: no nudge.
  const low = storageUpsellNote("free", 3);
  ok("storageUpsell: low count cap = base", low.cap === BASE_PHOTO_CAP);
  ok("storageUpsell: low count remaining", low.remaining === BASE_PHOTO_CAP - 3);
  ok("storageUpsell: low count not at cap", low.atCap === false);
  ok("storageUpsell: low count hidden", low.showUpsell === false);

  // Within 4 of the base cap on a non-premium plan: nudge shows.
  const near = storageUpsellNote("core", BASE_PHOTO_CAP - 2);
  ok("storageUpsell: near cap remaining 2", near.remaining === 2);
  ok("storageUpsell: near cap not at cap", near.atCap === false);
  // S728: no higher plan is sold, so the nudge never shows (S734 fixed the stale check).
  ok("storageUpsell: near cap does not show, no higher plan on sale", near.showUpsell === false);

  // At the base cap on a non-premium plan: nudge shows + atCap.
  const at = storageUpsellNote("plus", BASE_PHOTO_CAP);
  ok("storageUpsell: at cap remaining 0", at.remaining === 0);
  ok("storageUpsell: at cap true", at.atCap === true);
  ok("storageUpsell: at cap does not show, no higher plan on sale", at.showUpsell === false);

  // Premium/Managed share the top photo capacity -> never nudged, even at cap.
  const premiumAt = storageUpsellNote("premium", PREMIUM_PHOTO_CAP);
  ok("storageUpsell: premium at cap is atCap", premiumAt.atCap === true);
  ok("storageUpsell: premium never nudged", premiumAt.showUpsell === false);
  const managedAt = storageUpsellNote("managed", PREMIUM_PHOTO_CAP);
  ok("storageUpsell: managed at cap is atCap", managedAt.atCap === true);
  ok("storageUpsell: managed never nudged", managedAt.showUpsell === false);

  // Negative/garbage count floors to 0 used.
  const neg = storageUpsellNote("free", -5);
  ok("storageUpsell: negative count -> used 0", neg.used === 0);
  ok("storageUpsell: negative count remaining = cap", neg.remaining === BASE_PHOTO_CAP);
}

// S702j: paid checkout switches renter texts on; Premium hidden on billing.
{
  const hook = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
  const i = hook.indexOf('case "checkout.session.completed"');
  const block = hook.slice(i, hook.indexOf("break;", hook.indexOf("applySubscription(admin, sub, false)", i)));
  // S712: the switch moved into applySubscription so EVERY subscription event
  // that moves an org onto a texting plan turns texts on, not only checkout.
  ok(
    "checkout turns renter texts on",
    block.includes("applySubscription(admin, sub, false)") &&
      hook.includes("shouldEnableSmsOnPlanChange(existing.plan, nextPlan)") &&
      hook.includes("update.sms_enabled = true"),
  );
  const billingPage = readFileSync("app/dashboard/billing/page.tsx", "utf8");
  ok("premium hidden unless current", billingPage.includes('key !== "premium" || org?.plan === "premium"'));
}

// S767 (item E): one Free-cap wording, naming the plan and the price.
{
  const line = freeCapLine();
  ok("free cap names Free and the lowest paid price (S779)", line.includes("Free covers one live rental") && line.includes("CA$29 a month"));
  ok("free cap: no parentheses or em dash", !/[()\u2014]/.test(line));
  ok("free cap links Billing", FREE_CAP_BILLING_HREF === "/dashboard/billing");
  const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
  const actions = readFileSync("app/dashboard/properties/actions.ts", "utf8");
  ok("old cap wording gone", !page.includes("live-rental limit is full") && !actions.includes("live-rental limit is full"));
  ok("rental page links Billing beside the cap line", page.includes("href={FREE_CAP_BILLING_HREF}"));
  ok("onboarding reads the same line", readFileSync("lib/onboarding.ts", "utf8").includes("freeCapLine()"));
}

// S767 (item F), S832b, S868e: the robot allowance by plan.
{
  const OLD = "2026-11-01T00:00:00Z";
  const NEW = "2026-12-08T00:00:00Z";
  const free = { plan: "free", posting_addon_active: false, created_at: OLD };
  const freeNull = { plan: null, posting_addon_active: false, created_at: OLD };
  const freeNew = { plan: "free", posting_addon_active: false, created_at: NEW };
  const growth = { plan: "growth", posting_addon_active: false, created_at: OLD };
  const addon = { plan: "free", posting_addon_active: true, created_at: NEW };
  ok("free made before the cutover, no other robot rental -> robot posts", robotPostingAllowedFor(free, { otherRobotRentals: 0 }));
  ok("free (null plan) made before the cutover counts as Free", robotPostingAllowedFor(freeNull, { otherRobotRentals: 0 }));
  ok("free, another robot rental -> not allowed", !robotPostingAllowedFor(free, { otherRobotRentals: 1 }));
  ok("S868e: free made after the cutover -> no free robot rental", !robotPostingAllowedFor(freeNew, { otherRobotRentals: 0 }));
  ok("S868j: growth made after the cutover -> no robot rental", !robotPostingAllowedFor({ plan: "growth", posting_addon_active: false, created_at: NEW }, { otherRobotRentals: 0 }));
  ok("S868e: free with no created_at fails closed", !robotPostingAllowedFor({ plan: "free", posting_addon_active: false }, { otherRobotRentals: 0 }));
  ok("free, no rental named -> not allowed", !robotPostingAllowedFor(free, null));
  ok("S832b: growth without Posting gets a robot rental", robotPostingAllowedFor(growth, { otherRobotRentals: 0 }));
  ok("S868j: growth made before the cutover, 1 other robot rental -> not allowed (one, any plan)", !robotPostingAllowedFor(growth, { otherRobotRentals: 1 }));
  ok("add-on -> every rental", robotPostingAllowedFor(addon, { otherRobotRentals: 5 }));
  ok("no org -> closed", !robotPostingAllowedFor(null, { otherRobotRentals: 0 }));
  ok("setup: free yes", canSetUpRobotSites(free) && canSetUpRobotSites(freeNull));
  ok("S832b setup: growth without Posting yes", canSetUpRobotSites(growth));
  ok("setup: add-on yes", canSetUpRobotSites(addon) && canSetUpRobotSites({ plan: "growth", posting_addon_active: true }));
  ok("setup: no org no", !canSetUpRobotSites(null));
  ok("free line: no parentheses or em dash", !/[()\u2014]/.test(FREE_RENTAL_POSTING_LINE));
  ok("S868j: legacy posting line names the one free rental, no plan allowances", FREE_RENTAL_POSTING_LINE.includes("one rental we post") && !FREE_RENTAL_POSTING_LINE.includes("Fill pack"));
  const mig = readFileSync("supabase/migrations/0322_every_account_one_robot_rental.sql", "utf8");
  ok("SQL twin: no plan check, other rentals' live robot ads", !mig.includes("o.plan") && mig.includes("lp.property_id <> r.property_id") && mig.includes("'kijiji', 'rentals_ca', 'zumper'"));
  const mig3 = readFileSync("supabase/migrations/0363_fill_packs.sql", "utf8");
  ok(
    "S868j: SQL twin keeps the add-on, live ads and in-progress checks, adds the created_at cutover, no packs",
    mig3.includes("public.org_can_use_robot_posting(p_organization_id)") &&
      mig3.includes("lp.status = 'live'") &&
      mig3.includes("oi.status = 'in_progress'") &&
      mig3.includes("oi.id <> p_item_id") &&
      mig3.includes("o.created_at < timestamptz '2026-12-07 00:00:00-05'") &&
      !mig3.includes("from public.fill_packs fp") &&
      !mig3.includes("org_robot_rental_allowance"),
  );
  const acc = readFileSync("lib/robot-posting-access.ts", "utf8");
  ok("access reads live robot-site ads, not live rentals", acc.includes('.from("listing_posts")') && acc.includes("ROBOT_PORTALS"));
  ok("gap: access counts robot posts under way for other rentals", acc.includes('.from("distribution_run_items")') && acc.includes('.eq("status", "in_progress")'));
  const mig2 = readFileSync("supabase/migrations/0324_robot_rental_in_progress.sql", "utf8");
  ok("gap: SQL twin counts in-progress robot items for other rentals", mig2.includes("oi.status = 'in_progress'") && mig2.includes("orun.property_id <> r.property_id") && mig2.includes("oi.id <> p_item_id"));
}

console.log(`\nbilling: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
