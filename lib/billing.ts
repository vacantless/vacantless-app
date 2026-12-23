// Pure billing config + view-model helpers (M4 Stripe billing).
//
// NO Stripe SDK, env, or DB access here — everything is a pure function so it
// unit-tests cleanly via `npx tsx scripts/test-billing.ts`. The impure pieces
// (the Stripe client, env-driven price-id lookup) live in lib/stripe.ts.

// `free` is the permanent, no-card funnel tier (Package B, S296). `trial` stays
// the pre-anything default for legacy orgs. `growth`/`premium`/`managed` are the LIVE
// purchasable paid plans (S299/S541 Stripe-product migrations). `core`/`plus` are the
// retired leasing-era plans — recognized for any pre-migration org (see
// isAnyPaidPlan / the entitlements matrix) but never offered for sale.
import { HELPER_FILL_LINE, KIT_OTHER_LINE, KIT_SITES_LINE, KIJIJI_FILL_ON_STORE } from "@/lib/posting-copy";
export type PlanKey =
  | "trial"
  | "free"
  | "pilot"
  | "growth"
  | "premium"
  | "managed"
  | "core"
  | "plus"
  | "starter"
  | "portfolio";

// The purchasable paid plans. As of S541 these are the live Free/Growth/Premium/Managed
// ladder's paid tiers — they are exactly the paid keys of TIERS, so the
// Stripe price layer (lib/stripe.ts) reads each plan's `priceEnv` straight off
// TIERS. Core/Plus are NO LONGER part of this union (they are retired legacy).
// S779: door bands (Noam approved 2026-11-10 17:10). Starter, Growth and
// Portfolio are the sold plans; every paid plan gets every feature and they
// differ only in how many rentals and texts they cover. Premium and Managed
// stay recognised for any org on them but are not sold.
export type PaidPlanKey = "starter" | "growth" | "portfolio" | "premium" | "managed";

export const PAID_PLAN_KEYS: PaidPlanKey[] = ["starter", "growth", "portfolio", "premium", "managed"];

// True for a LIVE purchasable paid plan (growth/premium/managed). This narrows the type,
// so checkout/price-lookup callers can pass the result straight to TIERS[plan].
export function isPaidPlan(plan: string | null | undefined): plan is PaidPlanKey {
  return (
    plan === "starter" ||
    plan === "growth" ||
    plan === "portfolio" ||
    plan === "premium" ||
    plan === "managed"
  );
}

// True for ANY paid subscription plan — the live ones (growth/premium/managed) PLUS the
// retired legacy plans (core/plus). Used by the billing view + the "already on a
// paid plan" guards so a pre-migration paid org still reads as paid even though
// Core/Plus are no longer sold. (No live org is on core/plus today; this is the
// defensive belt-and-suspenders for the migration.)
export function isAnyPaidPlan(plan: string | null | undefined): boolean {
  return (
    isPaidPlan(plan) ||
    plan === "core" ||
    plan === "plus"
  );
}

// --- Plan entitlements (feature tier-gating) -------------------------------
// The platform pivot (S208) turns Vacantless into a Buildium-style PM platform
// where higher-cost capabilities are tier-gated. This is the entitlement source
// of truth: a pure plan -> capability map, enforced server-side (never UI-only).
// Every gate in the app reads through `hasEntitlement` / the typed helpers
// below, so re-pointing the matrix is the ONLY edit needed to re-tier.
//
// S220 generalized this from the S214 SMS-only boolean into a feature × tier
// MATRIX; S296 set the live Free/Growth/Premium ladder (see TIERS below; the
// $49 Starter was dropped). The matrix is keyed by BOTH the new tier keys AND the legacy
// leasing-era plan keys (trial/pilot/core/plus) so nothing breaks before the
// rename + Stripe-product migration lands — a legacy org resolves to the same
// entitlements it had under S214 (the only LIVE-enforced feature today is `sms`).
//
// FEATURES (capabilities that may be gated):
//   sms             landlord -> tenant SMS (email is ALWAYS free, never gated)
//   renter_sms      public booking/reminder SMS to renters (the leasing wedge)
//   rent_collection automated rent rails (Stripe Connect / Rotessa; paid plans only, S884b)
//   tax_export      year-end rent / tax CSV export
//   bank_feed       live bank/card transaction sync (Growth+; Plaid). Distinct
//                   from `accounting`: bank_feed says a live feed exists at all;
//                   provider routing (Plaid vs Flinks) keys off accounting too —
//                   see lib/bank-feed providerForPlan (accounting -> Flinks).
//   accounting      full accounting module + Premium aggregator (Flinks)
//   incident_intake tenant self-serve incident reporting + operator triage
//                   (Option B Slices 1-4). Growth+ — table-stakes for the
//                   self-managed-owner wedge (an Abbas-type expects tenants to
//                   report issues). Split from incident_dispatch deliberately
//                   (plan doc §7 / locked decision 4): intake is broad value,
//                   the trade-coordination depth is reserved for Premium.
//   incident_dispatch in-app trade dispatch / quote / two-way scheduling
//                   (Growth+ since S759: it is the "repairs without the
//                   back and forth" promise Growth is sold on)
//                   (Option B Slices 5-7, the guardrail amendment). Premium+ —
//                   the marketplace-coordination depth, gated above intake.
export type PlanFeature =
  | "sms"
  | "renter_sms"
  | "rent_collection"
  | "tax_export"
  | "bank_feed"
  | "accounting"
  | "incident_intake"
  | "incident_dispatch"
  // Capture Phase 3 ingress (S368): forward/text a plate or receipt to a per-org
  // address and it files a pending capture. email-in = Growth+ (cheap to run);
  // text-in = Premium (per-message MMS cost + the premium convenience).
  | "capture_email_in"
  | "capture_text_in"
  // Repair-scheduling appointment reminders (S387, Slice 4): the SMS leg of the
  // 1-day / same-day tenant appointment reminder. Growth+ since S759n (was Premium+),
  // mirroring capture_text_in — the email/in-app legs need no entitlement.
  | "repair_sms"
  // Listing-marketing kit (S388, Tier A): the self-serve promotion kit for an
  // active rental listing — packaged per-channel copy + the /r landing link + a
  // QR + syndication surfacing. Growth+ (a paid convenience that monetizes the
  // listing-copy / feed plumbing). The kit surface enforces this; it never runs
  // or pays for an ad (that is the later Tier B done-for-you boost).
  | "listing_marketing"
  // Lease-OCR prefill (S425): upload a signed lease and pre-fill the tenancy from
  // it. Growth+ (a paid time-saver over manual tenancy entry). It carries a real
  // per-use model/API cost, so the gate is paired with a monthly per-org cap
  // (see LEASE_OCR_MONTHLY_CAP). The extractLease* actions enforce both.
  | "lease_ocr"
  // AI listing import (Feature B, S428): paste a non-MLS listing (a Kijiji /
  // Facebook / PM-page blurb, or a photo) and have a model backfill the property
  // fields the deterministic MLS parser can't read. Growth+ (a paid time-saver
  // over re-keying, sibling to lease_ocr). Carries a real per-use model/API cost;
  // the import action enforces the entitlement server-side.
  | "listing_ai_import"
  // Rental-application capture + credit screening (S453/S454): request a
  // Form-410-equivalent application from a lead via a tokenized applicant link,
  // then (Slice 2) a provider-hosted credit/background report. Growth+ — the
  // report is applicant-paid (near-zero COGS) and screening completes the
  // leasing funnel Growth already owns. The requestRentalApplication action +
  // the lead-detail affordance enforce this server-side.
  | "applications"
  // Waiting list (S457): capture interested renters for a listing that is not
  // currently available, then notify them with one tap when it opens. Growth+ —
  // a leasing-funnel capture that completes the "keep the lead" loop Growth owns.
  // The public join form still captures for ungated plans (an upgrade hook); this
  // entitlement gates only the operator MANAGE + NOTIFY surface.
  | "waitlist"
  // Market-rent guidance (S544): benchmark-anchored suggested rent range with
  // org-owned comps blended in. Growth+ for the self-managed leasing workflow;
  // richer Premium-only market intelligence can layer on later.
  | "market_rent"
  // Serve-on-behalf of the N1 (S460): deliver the rent-increase notice to the
  // tenant + file it to the vault. Growth+ (the "do it for me" premium; the free
  // tier still gets the print-yourself N1). The serveN1 action enforces this.
  | "serve_notice";

export const PLAN_FEATURES: PlanFeature[] = [
  "sms",
  "renter_sms",
  "rent_collection",
  "tax_export",
  "bank_feed",
  "accounting",
  "incident_intake",
  "incident_dispatch",
  "capture_email_in",
  "capture_text_in",
  "repair_sms",
  "listing_marketing",
  "lease_ocr",
  "listing_ai_import",
  "applications",
  "waitlist",
  "market_rent",
  "serve_notice",
];

export type PlanEntitlements = Record<PlanFeature, boolean>;

// Every feature off — the safe default and the trial baseline.
function noEntitlements(): PlanEntitlements {
  return {
    sms: false,
    renter_sms: false,
    rent_collection: false,
    tax_export: false,
    bank_feed: false,
    accounting: false,
    incident_intake: false,
    incident_dispatch: false,
    capture_email_in: false,
    capture_text_in: false,
    repair_sms: false,
    listing_marketing: false,
    lease_ocr: false,
    listing_ai_import: false,
    applications: false,
    waitlist: false,
    market_rent: false,
    serve_notice: false,
  };
}

// The live Free / Growth / Premium / Managed ladder (S296/S541; initial numbers validated
// 2026-06-22 — see PRICING-RESEARCH-2026-06-22.md). Replaces the S220 three-
// paid-tier draft: the $49 Starter is dropped (the leasing wedge moves into the
// Free funnel, matching how Avail/TurboTenant convert), so the ladder is one
// free tier + two paid tiers. Tier keys are distinct from the legacy plan keys
// so both can coexist through the Stripe-product migration.
export type TierKey = "free" | "starter" | "growth" | "portfolio" | "premium" | "managed";
export const TIER_KEYS: TierKey[] = ["free", "starter", "growth", "portfolio", "premium", "managed"];
/** S779: the plans on sale, in order. Premium and Managed are not sold. */
export const SOLD_TIER_KEYS = ["free", "starter", "growth", "portfolio"] as const;
export type BandKey = "starter" | "growth" | "portfolio";
export const BAND_KEYS: BandKey[] = ["starter", "growth", "portfolio"];
export function isBandPlan(plan: string | null | undefined): plan is BandKey {
  return plan === "starter" || plan === "growth" || plan === "portfolio";
}
export type BillingInterval = "month" | "year";
export function asInterval(v: unknown): BillingInterval {
  return String(v ?? "") === "year" ? "year" : "month";
}

// Any stored plan string we recognize: the new ladder + the legacy plans.
export type AnyPlanKey = PlanKey | TierKey;

// THE MATRIX. Legacy keys (trial/pilot/core/plus) keep their S214 `sms` value
// EXACTLY (trial/core false, plus/pilot true) so the only live-enforced gate is
// unchanged; their non-`sms` values are forward-looking config, not yet enforced
// for legacy orgs (which migrate to the new tiers anyway).
//
// Live ladder (S296, Package B):
//   Free     = lead-gen funnel. One live listing + the standalone tools, rent
//              collection included, EMAIL ONLY (no renter SMS).
//   Growth   = landlord<->tenant + renter SMS + tax export + live bank feed
//              (Plaid) + the paid leasing/ops tools.
//   Premium  = + accounting module + Premium aggregator (Flinks).
export const PLAN_ENTITLEMENTS: Record<AnyPlanKey, PlanEntitlements> = {
  // Legacy leasing-era plans (migrate to the new ladder; `sms` value frozen).
  trial: noEntitlements(),
  pilot: { serve_notice: true, applications: true, sms: true, renter_sms: true, rent_collection: true, tax_export: true, bank_feed: true, accounting: true, incident_intake: true, incident_dispatch: true, capture_email_in: true, capture_text_in: true, repair_sms: true, listing_marketing: true, lease_ocr: true, listing_ai_import: true, waitlist: true, market_rent: true }, // founder pilot = full access
  core: { serve_notice: false, applications: false, sms: false, renter_sms: true, rent_collection: false, tax_export: false, bank_feed: false, accounting: false, incident_intake: false, incident_dispatch: false, capture_email_in: false, capture_text_in: false, repair_sms: false, listing_marketing: false, lease_ocr: false, listing_ai_import: false, waitlist: false, market_rent: false },
  plus: { serve_notice: false, applications: false, sms: true, renter_sms: true, rent_collection: false, tax_export: false, bank_feed: false, accounting: false, incident_intake: false, incident_dispatch: false, capture_email_in: false, capture_text_in: false, repair_sms: false, listing_marketing: false, lease_ocr: false, listing_ai_import: false, waitlist: false, market_rent: false },
  // Live ladder.
  // S868e (Fable pricing, Noam 2026-12-06): Free no longer starts rent by
  // pre-authorized debit. Rent is recorded by hand on Free; PAD is on paid plans.
  free: { ...noEntitlements() }, // funnel tier: email only
  growth: { serve_notice: true, applications: true, sms: true, renter_sms: true, rent_collection: true, tax_export: true, bank_feed: true, accounting: false, incident_intake: true, incident_dispatch: true, capture_email_in: true, capture_text_in: false, repair_sms: true, listing_marketing: true, lease_ocr: true, listing_ai_import: true, waitlist: true, market_rent: true }, // Plaid feed; tenant intake (Slices 1-4); email-in capture; listing-marketing kit; lease-OCR prefill; AI listing import; market-rent guidance
  premium: { serve_notice: true, applications: true, sms: true, renter_sms: true, rent_collection: true, tax_export: true, bank_feed: true, accounting: true, incident_intake: true, incident_dispatch: true, capture_email_in: true, capture_text_in: true, repair_sms: true, listing_marketing: true, lease_ocr: true, listing_ai_import: true, waitlist: true, market_rent: true }, // Flinks feed; + in-app trade dispatch (Slices 5-7); email-in + text-in capture; appointment-reminder SMS; listing-marketing kit; lease-OCR prefill; AI listing import; market-rent guidance
  managed: { serve_notice: true, applications: true, sms: true, renter_sms: true, rent_collection: true, tax_export: true, bank_feed: true, accounting: true, incident_intake: true, incident_dispatch: true, capture_email_in: true, capture_text_in: true, repair_sms: true, listing_marketing: true, lease_ocr: true, listing_ai_import: true, waitlist: true, market_rent: true }, // Premium feature set plus the larger concierge allowance.
  // S779: the door bands. Every paid plan gets every feature Growth has.
  starter: { serve_notice: true, applications: true, sms: true, renter_sms: true, rent_collection: true, tax_export: true, bank_feed: true, accounting: false, incident_intake: true, incident_dispatch: true, capture_email_in: true, capture_text_in: false, repair_sms: true, listing_marketing: true, lease_ocr: true, listing_ai_import: true, waitlist: true, market_rent: true },
  portfolio: { serve_notice: true, applications: true, sms: true, renter_sms: true, rent_collection: true, tax_export: true, bank_feed: true, accounting: false, incident_intake: true, incident_dispatch: true, capture_email_in: true, capture_text_in: false, repair_sms: true, listing_marketing: true, lease_ocr: true, listing_ai_import: true, waitlist: true, market_rent: true },
};

const TRIAL_ENTITLEMENTS: PlanEntitlements = PLAN_ENTITLEMENTS.trial;

// Resolve the entitlements for a stored plan value, defaulting an
// unknown/missing plan to the trial (no paid capabilities). Looks the plan up
// directly in the matrix so it covers both legacy keys and new tier keys.
export function planEntitlements(plan: string | null | undefined): PlanEntitlements {
  if (plan && Object.prototype.hasOwnProperty.call(PLAN_ENTITLEMENTS, plan)) {
    return PLAN_ENTITLEMENTS[plan as AnyPlanKey];
  }
  return TRIAL_ENTITLEMENTS;
}

// Generic capability check, keyed by feature. Every server-side gate funnels
// through here.
export function hasEntitlement(
  plan: string | null | undefined,
  feature: PlanFeature,
): boolean {
  return planEntitlements(plan)[feature] === true;
}

// Whether this plan may send landlord -> tenant SMS. The gate the
// sendTenantMessage server action enforces; email needs no entitlement.
export function canUseSms(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "sms");
}

// Whether this plan may send renter-facing booking/reminder SMS (the public
// leasing flow). S296 decision: gated to PAID tiers (Growth and up); Free + trial
// = email only. The public booking path, reminder cron, and settings save path
// all re-check this gate at their send/write sites.
export function canUseRenterSms(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "renter_sms");
}

// Whether this plan may use the automated rent-collection rails (Stripe/Rotessa).
// S868e: paid plans and pilot only. Free, trial and unknown are false. Every
// path that STARTS a PAD connection, mandate or schedule checks this; stopping
// or refreshing rent that already runs is never blocked.
export function canCollectRentByPlan(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "rent_collection");
}

/** S868e: the one wording when a Free account tries to start PAD rent. */
export const PAD_PLAN_LINE =
  "Rent by pre-authorized debit is on paid plans. On Free, e-Transfers for one lease can be recorded for you. Landlord covers up to 9 rentals for $290 a year.";
export const PAD_PLAN_HREF = "/dashboard/billing";

// Whether this plan may use tenant incident intake + operator triage (Option B
// Slices 1-4). Growth+. The gate the /report token surfaces + the operator
// triage inbox enforce server-side.
export function canUseIncidentIntake(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "incident_intake");
}

// Whether this plan may use in-app trade dispatch / quote / scheduling (Option B
// Slices 5-7, the guardrail amendment). Premium+. Gated above intake.
export function canUseIncidentDispatch(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "incident_dispatch");
}

// Whether this plan may provision an email-in capture address (forward a plate/
// receipt photo to u-<token>@in.vacantless.com -> a pending capture). Growth+
// (S368). The gate the ingest-address provisioning action + the settings panel
// enforce; the inbound webhook itself stays org-scoped regardless.
export function canUseCaptureEmailIn(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "capture_email_in");
}

// S881p (Noam, 2026-12-21): every plan, Free included, gets a private address
// for the bank's Interac e-Transfer notices, so a new landlord sees rent mark
// itself paid before being asked to pay. Photos, receipts and plates sent to
// that address still need a plan with email-in capture.
export function canUseEtransferRent(_plan: string | null | undefined): boolean {
  return true;
}

/** How many leases get e-transfer rent recorded by itself: every lease on a
 * plan with email-in capture, one lease on the rest. null = no limit. */
export function etransferAutoLeaseLimit(plan: string | null | undefined): number | null {
  return canUseCaptureEmailIn(plan) ? null : 1;
}

/**
 * Is this lease one that records by itself on this plan? With a limit of one,
 * it is the active lease the account has had the longest, so the answer does
 * not change as leases are added. Pure.
 */
export function etransferLeaseIncluded(
  plan: string | null | undefined,
  tenancyId: string,
  activeLeases: readonly { id: string; created_at?: string | null }[],
): boolean {
  const limit = etransferAutoLeaseLimit(plan);
  if (limit == null) return true;
  const first = [...activeLeases]
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((t) => t.id);
  return first.includes(tenancyId);
}

// Whether this plan may provision a text/MMS-in capture identity. Premium+
// (S368) — above email-in, since MMS carries a per-message cost. Gated at
// provisioning; the foundation is tier-agnostic.
export function canUseCaptureTextIn(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "capture_text_in");
}

// Whether this plan may send the SMS leg of a repair-appointment reminder
// (S387). Premium+ (per-message SMS cost), mirroring capture_text_in — the
// email/in-app reminder legs are ungated. The appointment-reminder cron enforces
// this server-side before texting the tenant; email always sends regardless.
export function canUseRepairSms(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "repair_sms");
}

// Whether this plan may use the listing-marketing kit (S388, Tier A): the
// self-serve promotion package for an active listing (per-channel copy + the
// /r landing link + a QR + syndication surfacing). Growth+ — a paid convenience
// over the existing listing-copy / feed plumbing. The kit surface enforces this
// server-side; an ungated plan sees the locked upsell, never the kit payload.
// NB: this gates the SELF-SERVE kit only; it never runs or pays for an ad.
export function canUseListingMarketing(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "listing_marketing");
}

// Whether this plan may manage + notify a waiting list (S457): capture
// interested renters for a not-currently-available listing and email them when
// it opens. Growth+. The public join form captures regardless of plan (an
// upgrade hook); this gate controls only the operator manage + notify surface,
// enforced by the waitlist actions and the property-page card.
export function canUseWaitlist(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "waitlist");
}

// Whether this plan may use benchmark-anchored market-rent guidance (S544).
// Growth+ gets the v1 suggestion panel; Premium can layer richer intelligence
// later without changing the calling surface.
export function canUseMarketRent(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "market_rent");
}

// Serve-on-behalf of the N1 + vault filing (S460). Growth+; the free tier still
// gets the print-yourself N1 from the rent-increase card (the upgrade hook).
export function canUseServeNotice(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "serve_notice");
}

// Whether this plan may use lease-OCR prefill (S425): upload a signed lease and
// pre-fill the tenancy from it. Growth+. A paid time-saver over manual entry that
// carries a real per-use model/API cost, so it is ALSO metered by a monthly
// per-org cap (leaseOcrMonthlyCap). The extractLease* actions enforce both the
// entitlement and the cap server-side; an ungated plan sees the locked upsell.
export function canUseLeaseOcr(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "lease_ocr");
}

// Whether this plan may use the AI listing import (Feature B, S428): paste a
// non-MLS listing (or a photo) and have a model backfill the property fields the
// deterministic MLS parser can't read. Growth+. A paid time-saver over re-keying
// that carries a real per-use model/API cost; the import action enforces the
// entitlement server-side, and an ungated plan simply gets the deterministic
// parse (no AI backfill), never an error.
export function canUseListingAiImport(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "listing_ai_import");
}

// Whether this plan may request rental applications + credit screening (S453/
// S454). Growth+. The report is applicant-paid (near-zero COGS) and screening is
// the climax of the leasing funnel Growth already owns. The
// requestRentalApplication action + the lead-detail "Request application"
// affordance enforce this server-side; an ungated plan sees the locked upsell.
export function canUseRentalApplications(plan: string | null | undefined): boolean {
  return hasEntitlement(plan, "applications");
}

// Monthly per-org lease-OCR scan cap (a runaway/abuse backstop, not a meter -
// generous for real use: a landlord signs a handful of leases a year). Premium
// gets a higher ceiling than Growth. 0 for ungated plans. (Noam, S425.)
export const LEASE_OCR_CAP_GROWTH = 25;
export const LEASE_OCR_CAP_PREMIUM = 100;
export function leaseOcrMonthlyCap(plan: string | null | undefined): number {
  if (!canUseLeaseOcr(plan)) return 0;
  // Premium (and the founder pilot) get the higher ceiling; every other gated
  // plan (Growth) gets the standard one.
  return plan === "premium" || plan === "managed" || plan === "pilot"
    ? LEASE_OCR_CAP_PREMIUM
    : LEASE_OCR_CAP_GROWTH;
}

// Included monthly concierge posting allowance. Enforced server-side by
// requestConciergePublish through claim_concierge_leaseup: cap = plan included
// + purchased packs + optional admin override; used = distinct properties with
// distribution_run_items.concierge_requested_at in the UTC calendar month.
export const CONCIERGE_INCLUDED_GROWTH = 2;
export const CONCIERGE_INCLUDED_PREMIUM = 6;
export const CONCIERGE_INCLUDED_MANAGED = 20;
export const CONCIERGE_INCLUDED_PILOT = 99;
export const CONCIERGE_PACK_QUANTITY = 3;
export const CONCIERGE_PACK_PRICE_CENTS = 4900;

export function conciergeMonthlyIncluded(plan: string | null | undefined): number {
  if (!canUseListingMarketing(plan)) return 0;
  if (plan === "pilot") return CONCIERGE_INCLUDED_PILOT;
  if (plan === "managed") return CONCIERGE_INCLUDED_MANAGED;
  return plan === "premium" ? CONCIERGE_INCLUDED_PREMIUM : CONCIERGE_INCLUDED_GROWTH;
}

export function conciergeMonthlyCap(
  plan: string | null | undefined,
  opts?: { overrideCap?: number | null; packs?: number },
): number {
  if (!canUseListingMarketing(plan)) return 0;
  if (opts?.overrideCap != null) return Math.max(0, Math.floor(opts.overrideCap));
  return conciergeMonthlyIncluded(plan) + Math.max(0, Math.floor(opts?.packs ?? 0));
}

export function conciergeUsedLeaseUps(
  rows: readonly { propertyId: string | null | undefined }[],
): number {
  const propertyIds = new Set<string>();
  for (const row of rows) {
    const propertyId = row.propertyId?.trim();
    if (propertyId) propertyIds.add(propertyId);
  }
  return propertyIds.size;
}

export function conciergeUsageLabel({
  used,
  included,
}: {
  used: number | null | undefined;
  included: number | null | undefined;
}): string {
  const safeUsed = Math.max(0, Math.floor(used ?? 0));
  const safeIncluded = Math.max(0, Math.floor(included ?? 0));
  if (safeIncluded === 0) {
    return `${safeUsed} done-for-you lease-up${
      safeUsed === 1 ? "" : "s"
    } this month`;
  }
  return `${safeUsed} of ${safeIncluded} done-for-you lease-ups this month`;
}

// --- Photo storage allowance (per-tier; an expansion-revenue lever) ---------
// Photos are the heaviest stored asset per rental, so the per-rental photo cap
// is a natural paid lever. BASE_PHOTO_CAP must equal MAX_PHOTOS_PER_PROPERTY in
// lib/photos (a test asserts this) — it's the allowance every CURRENT plan gets;
// only Premium raises it. Because no live org is on Premium today, wiring this
// into the uploader changes ZERO live behavior (the same config-only discipline
// as the SMS gate, S220): the cap is the entitlement source of truth, enforced
// server-side, and re-tiering is a one-line edit here.
export const BASE_PHOTO_CAP = 24;
export const PREMIUM_PHOTO_CAP = 60;

// The per-rental photo allowance for a plan. Everything below Premium gets the
// base; Premium gets more. Unknown/missing plan -> base (never less).
export function photoCapForPlan(plan: string | null | undefined): number {
  return plan === "premium" || plan === "managed" ? PREMIUM_PHOTO_CAP : BASE_PHOTO_CAP;
}

// Soft, non-blocking upsell for the Photos card. "Show, don't block" (the
// two-axis visibility rule): we never stop an operator from managing photos —
// we only point out that a higher plan has more room, and only when they're at
// or near their current cap AND a higher tier actually offers more.
export type StorageUpsell = {
  cap: number; // this plan's per-rental allowance
  used: number; // photos currently on the rental
  remaining: number; // cap - used, floored at 0
  atCap: boolean; // used >= cap
  showUpsell: boolean; // near/at cap AND a higher tier offers more room
};

export function storageUpsellNote(
  plan: string | null | undefined,
  photoCount: number,
): StorageUpsell {
  const cap = photoCapForPlan(plan);
  const used = Math.max(0, Math.floor(photoCount));
  const remaining = Math.max(0, cap - used);
  const atCap = used >= cap;
  // S728: Premium is not sold (the billing page never shows it), so nothing
  // points a landlord at a plan they cannot buy. Re-enable when it is.
  const higherCapAvailable = false && cap < PREMIUM_PHOTO_CAP;
  // Surface within 4 of the cap (or at it), but only if more room exists above.
  const showUpsell = higherCapAvailable && remaining <= 4;
  return { cap, used, remaining, atCap, showUpsell };
}

// --- Live Free / Growth / Premium / Managed ladder (S296 + S541) ------------
// Display config for the live tier ladder. NUMBERS VALIDATED 2026-06-22
// against the market (PRICING-RESEARCH-2026-06-22.md): $0 Free funnel + $99
// Growth anchor + $249 Premium, all flat (no per-unit caps — the 20–100 door
// ICP balks at per-unit math; flat is the wedge). The paid tiers are NOT yet
// wired to Stripe products, so the comparison still renders behind a preview
// flag (GTM is HELD) and `priceEnv` stays null until the products exist.
//
// MIGRATION (S299): the ladder is now WIRED as the live billing surface. The
// paid tiers carry their Stripe price-id env vars (STRIPE_PRICE_GROWTH /
// STRIPE_PRICE_PREMIUM / STRIPE_PRICE_MANAGED); once those envs hold a real price id, isTierPurchasable
// -> true and the billing page's Subscribe buttons go live. Done in S299:
//   [x] Growth/Premium/Managed `priceEnv` set (below).
//   [x] lib/stripe.ts priceIdForPlan/priceMap read the paid TIERS.
//   [x] PaidPlanKey = growth|premium|managed; billing page renders TIERS (Core/Plus cards removed).
//   [x] startCheckout accepts the tier key; webhook maps the price -> growth/premium/managed.
//   [x] A fresh org defaults to plan='free' at signup (onboarding actions).
// ENFORCED (post-S402): `publishProperty` (app/dashboard/properties/actions.ts)
// checks `listingCapForPlan` before flipping a rental Live and bounces a
// Free-plan org that's already at its live-listing allowance with ?publish=plan.
// Manual step OUTSIDE the code: create the two CAD Stripe products + set the two
// price-id envs in Vercel.
// Hard/usage costs (Twilio SMS, ad/portal spend, payment processing) always
// pass through at cost on top — these monthly prices are the platform fee only.
export type TierInfo = {
  key: TierKey;
  name: string;
  priceCents: number; // CAD / month — 0 for Free; platform fee for paid tiers
  priceEnv: string | null; // Stripe price-id env var (null until the product exists; Free is never purchasable)
  maxActiveListings: number | null; // published-listing allowance; null = unlimited
  /** S779: yearly price (two months free) and its Stripe price-id env. */
  yearlyCents?: number;
  priceEnvYearly?: string | null;
  /** S779: rentals in the account this plan covers (null = no limit). */
  rentalCap?: number | null;
  /** S779: texts a month from the account's own number. */
  textCap?: number;
  blurb: string;
  features: string[]; // customer-facing bullets ("Everything in X, plus…")
  highlight?: boolean; // the recommended/most-popular tier
};

export const TIERS: Record<TierKey, TierInfo> = {
  free: {
    key: "free",
    name: "Free",
    priceCents: 0,
    priceEnv: null,
    maxActiveListings: 1,
    // S702j: the same words as the homepage pricing (app/page.tsx), which
    // sells the leasing part first. One wording, so the plan a landlord
    // chose on the homepage reads the same on the billing page.
    blurb: "One live rental, with everything renters need to book.",
    features: [
      "One live rental page",
      "Instant email replies with a booking link",
      "Self-booked viewings and email reminders",
      "Group viewings: set how many renters can book each time",
      "Every renter in one list",
      // S881p: the core promise, free for one lease.
      "Rent marked paid from your bank's e-Transfer emails, for one lease",
      // S832: data sheet import is a Free feature (S732), named on the card.
      "Paste an old ad or drop a realtor's data sheet, and the rental fills itself",
      "Posts to your Facebook Page, free",
      // S868j: no robot posting for new accounts on any plan.
      HELPER_FILL_LINE,
      KIT_SITES_LINE,
      // S790b: unit progress links are on every plan (S788/S789).
      "Turnover links for your crew: each unit's stage, Drive photos pulled in",
      // S868e: PAD rent moved to paid plans. Free records rent by hand.
      "Record rent by hand, and a reminder when a rent increase is due",
    ],
  },
  // S779: door bands. Every paid plan gets every feature (PAID_FEATURE_GROUPS);
  // they differ in rentals covered and texts a month. Yearly = two months free.
  starter: {
    key: "starter",
    // S868e (Noam 2026-12-06): shown as "Landlord", up to 9 rentals. The key
    // and the Stripe price envs stay "starter".
    name: "Landlord",
    priceCents: 2900,
    yearlyCents: 29000,
    priceEnv: "STRIPE_PRICE_STARTER",
    priceEnvYearly: "STRIPE_PRICE_STARTER_YEARLY",
    maxActiveListings: null,
    rentalCap: 9,
    textCap: 200,
    blurb: "Up to 9 rentals, with everything. Rent by pre-authorized debit included.",
    highlight: true,
    features: [] as string[],
  },
  growth: {
    key: "growth",
    // S868e: shown as "Operator 25" (one Operator card on the homepage). The
    // key, the price envs and the CA$99 legacy Growth are unchanged.
    name: "Operator 25",
    priceCents: 7900,
    yearlyCents: 79000,
    priceEnv: "STRIPE_PRICE_GROWTH_BAND",
    priceEnvYearly: "STRIPE_PRICE_GROWTH_BAND_YEARLY",
    maxActiveListings: null,
    rentalCap: 25,
    textCap: 500,
    blurb: "Up to 25 rentals, with everything.",
    features: [] as string[],
  },
  portfolio: {
    key: "portfolio",
    // S868e: shown as "Operator 75". Key and price envs unchanged.
    name: "Operator 75",
    priceCents: 14900,
    yearlyCents: 149000,
    priceEnv: "STRIPE_PRICE_PORTFOLIO",
    priceEnvYearly: "STRIPE_PRICE_PORTFOLIO_YEARLY",
    maxActiveListings: null,
    rentalCap: 75,
    textCap: 1000,
    blurb: "Up to 75 rentals, then CA$2 a rental.",
    features: [] as string[],
  },
  premium: {
    key: "premium",
    name: "Premium",
    priceCents: 24900,
    priceEnv: "STRIPE_PRICE_PREMIUM",
    maxActiveListings: null,
    blurb:
      "Everything in Growth, plus help for bigger teams.",
    features: [
      "Everything in Growth",
      "Larger photo capacity",
      "Shares new inquiries evenly across your team",
      "Priority support",
    ],
  },
  managed: {
    key: "managed",
    name: "Managed",
    priceCents: 39900,
    priceEnv: "STRIPE_PRICE_MANAGED",
    maxActiveListings: null,
    blurb:
      "Everything in Premium, plus done-for-you posting for portfolio operators.",
    features: [
      "Everything in Premium",
      "20 done-for-you lease-ups per month",
      "Priority publishing desk",
    ],
  },
};

// S779: one feature list for every paid plan, grouped for the homepage card
// and the billing page. app/page.tsx and the billing page read these, so edit
// them here only. S832 (PLAN-S832, Noam 2026-11-23): grouped by the job it does
// for the landlord, and every line checked against the live code (audit in
// PLAN-S832-MARKETING-PASS-AND-VENDOR-TABLE.md). No parentheses, no em dashes
// (scripts/test-books-growth.ts).
export const PAID_FEATURE_GROUPS: { head: string; items: string[] }[] = [
  {
    head: "Find renters",
    items: [
      "Booking pages, instant replies and reminders for every rental",
      "Paste an old ad or drop a realtor's data sheet, and the rental fills itself",
      // S868j: no plan posts for you. The helper fills the forms.
      `${HELPER_FILL_LINE}. ${KIT_OTHER_LINE}`,
      "Renter wrote in a chat? Send the screenshot and they land in your list, with a reply ready",
      "Quick replies: ready answers on pets, parking and utilities, written for you",
    ],
  },
  {
    head: "Viewings",
    items: [
      "Text renters their confirmations and reminders from your own local number; they reply YES to confirm",
      "Group viewings, and viewings at one building booked close together",
      "Your showing agent gets a phone page with the times and the lockbox note",
    ],
  },
  {
    head: "Applications and paperwork",
    items: [
      "Renter applications, questions before booking and a waiting list",
      "Applications and offers signed online; one credit check link for the applicant you pick",
      "Drop in a signed lease and the tenancy fills itself: rent, dates and tenants",
      "Ontario LTB notices filled for you: N4, N5, N8, N12, L1 and more",
      "Rent increase reminders with the N1 filled in",
    ],
  },
  {
    head: "Rent and repairs",
    items: [
      "Rent by pre-authorized debit through your own Stripe or Rotessa account",
      "Repairs: tenants report from a link or a text and pick times; emergencies alert you at once; your trade accepts, quotes and books from a link; rate each trade after the job",
      "Turnover links for your crew: each unit's stage, and photos from your Drive or Dropbox folder pulled in",
      "Phone photos brightened, originals kept, and dark or blurry ones flagged",
    ],
  },
  {
    head: "Reports and year-end",
    items: [
      "A monthly report for each rental: days on the market, what each site cost, renters and viewings",
      "Expenses from a bank file or typed in, and an owner statement per building",
      "Books & Tax: your T776 summary, bank matching, an income statement and one zip for your accountant",
    ],
  },
];
export const PAID_SUPPORT_LINE = "Email help from us within one business day";

function bandRentalLine(t: TierInfo): string {
  return t.rentalCap ? `Up to ${t.rentalCap} rentals` : "Unlimited rentals";
}
for (const k of BAND_KEYS) {
  const t = TIERS[k];
  t.features = [
    bandRentalLine(t),
    `Up to ${(t.textCap ?? 0).toLocaleString("en-CA")} texts a month`,
    ...PAID_FEATURE_GROUPS.flatMap((g) => g.items),
    PAID_SUPPORT_LINE,
  ];
}

// S779: the CA$99 Growth price every account bought before the door bands.
// Subscriptions on it keep Growth with no rental limit (grandfathered: Agile,
// FRIENDS12, the first Founding 20 sign-ups). Never sold again.
export const LEGACY_GROWTH_PRICE_ENV = "STRIPE_PRICE_GROWTH";

// S779: above Portfolio's 75 rentals, CA$2 a rental a month (CA$20 a year).
export const EXTRA_RENTAL = {
  priceCents: 200,
  yearlyCents: 2000,
  priceEnv: "STRIPE_PRICE_EXTRA_RENTAL",
  priceEnvYearly: "STRIPE_PRICE_EXTRA_RENTAL_YEARLY",
} as const;

/** Rentals a band covers, with any extra rentals bought on Portfolio. */
export function bandRentalCap(plan: string | null | undefined, extraRentals = 0): number | null {
  if (!isBandPlan(plan)) return null;
  const base = TIERS[plan].rentalCap ?? null;
  if (base == null) return null;
  return base + (plan === "portfolio" ? Math.max(0, Math.floor(extraRentals || 0)) : 0);
}

/** Texts a month from the account's own number (lib/sms-limit). */
export function textCapForPlan(plan: string | null | undefined): number {
  if (plan === "starter") return TIERS.starter.textCap ?? 200;
  if (plan === "portfolio") return TIERS.portfolio.textCap ?? 1000;
  return TIERS.growth.textCap ?? 500;
}

/** The cheapest band that covers `rentals`, for upgrade prompts. */
export function bandForRentals(rentals: number): BandKey {
  if (rentals <= (TIERS.starter.rentalCap ?? 9)) return "starter";
  if (rentals <= (TIERS.growth.rentalCap ?? 25)) return "growth";
  return "portfolio";
}

/**
 * S779: true when adding one more rental would go over the account's paid
 * rental limit. `rentalCap` is organizations.rental_cap (written by the Stripe
 * webhook; null = no limit, which is every grandfathered account). Free keeps
 * its one-live-rental rule (listingCapForPlan), so it is never "full" here.
 */
export function paidRentalLimitReached(input: {
  plan: string | null | undefined;
  rentalCap: number | null | undefined;
  rentals: number;
}): boolean {
  if (!isAnyPaidPlan(input.plan)) return false;
  if (input.rentalCap == null) return false;
  return input.rentals >= input.rentalCap;
}

export function bandFullLine(plan: string | null | undefined, rentalCap: number): string {
  const name = isBandPlan(plan) ? TIERS[plan].name : "Your plan";
  return `${name} covers ${rentalCap} rentals. Move up a plan on Billing to add more, or archive a rental you no longer manage.`;
}

// Config-shape check: the tier is set up to be SOLD — it has a price and a
// price-id env name. True for the paid tiers (growth/premium/managed), false for Free
// ($0, never purchasable). NOTE: this does not read the env VALUE, so it does
// not by itself prove a Stripe product exists. The live runtime gate the
// billing page uses is isBillingConfigured() in lib/stripe.ts (it checks the
// actual price-id env values + the secret key).
export function isTierPurchasable(tier: TierInfo): boolean {
  return tier.priceCents > 0 && tier.priceEnv != null;
}

// --- Posting add-on (Noam, 2026-10-13) -------------------------------------
// CA$49 a month on top of a paid plan (Growth or better). It covers our robot
// posting to Kijiji, Rentals.ca and Zumper (lib/posting-lanes
// ROBOT_POSTED_CHANNELS; S717: Rentals.ca posts from the home runner). Kijiji's own ad fees pass through at cost, inside the
// landlord's per-ad and monthly limits (lib/spend-cap.ts). The Facebook
// Marketplace kit and the Facebook Page / Instagram connections stay in every
// plan. Sold as a second Stripe subscription item (price env
// STRIPE_PRICE_POSTING_ADDON). The webhook mirrors it onto
// organizations.posting_addon_active (migration 0244).
// S868 (REVIEW-S868, Noam's go 2026-12-06): the Posting add-on is no longer
// sold to new accounts. Accounts that already have it keep it and can remove
// it. Flip to true to sell it again.
export const POSTING_ADDON_ON_SALE = false;
// S868f: what the billing page says in place of the Posting card when it is
// not sold, and next to "Remove Posting" for an account that still has it.
export const POSTING_NOT_SOLD_NOTE =
  "Posting is not offered to new accounts. Put your booking link in your Kijiji, Rentals.ca and Zumper ads.";
export const POSTING_REMOVE_FINAL_NOTE =
  "Posting is no longer sold. If you remove it, you cannot add it back.";

export const POSTING_ADDON = {
  key: "posting" as const,
  name: "Posting",
  priceCents: 4900,
  priceEnv: "STRIPE_PRICE_POSTING_ADDON",
  // S779: CA$490 a year for accounts on a yearly plan (Noam 2026-11-10).
  yearlyCents: 49000,
  priceEnvYearly: "STRIPE_PRICE_POSTING_ADDON_YEARLY",
  // S875: the robot no longer runs Rentals.ca.
  blurb: "We post your rentals to Kijiji and Zumper for you.",
  features: [
    "We post to Kijiji and Zumper",
    "Set up with you, on your own Kijiji and Zumper accounts",
    "Ads go up as soon as they are ready",
    "Change the rent, dates or photos and your live ads update",
    "A site ended your ad early? We post it again",
    "Rented? The ads come down",
    "Kijiji ad fees extra, at cost, inside your limits",
  ],
};

export type RobotPostingOrg = {
  plan: string | null | undefined;
  posting_addon_active?: boolean | null;
  /** S868e, S868j: organizations.created_at; accounts made before the cutover keep one free robot rental. */
  created_at?: string | Date | null;
};

// THE robot-posting gate. A live paid plan (Growth, Premium or Managed) AND the
// Posting add-on. Every server path that queues, approves or claims a robot post
// for Kijiji / Rentals.ca / Zumper funnels through here (or its SQL twin in the
// worker claim RPC, migration 0244). Free, trial, pilot and a lapsed paid org
// (the webhook drops it to free) never pass, even with the flag left on.
export function canUseRobotPosting(org: RobotPostingOrg | null | undefined): boolean {
  if (!org) return false;
  // S734 (review item 5): the add-on works on any plan, Free included. The
  // Stripe webhook owns the flag, so it is on only while a subscription that
  // carries the add-on item (alone, or beside Growth) is active.
  return org.posting_addon_active === true;
}

// S767 (PLAN-S766 item F, Noam 2026-11-08): a Free account's one live rental
// is posted by the robot at no charge (Rentals.ca and Zumper free; Kijiji at
// the site's own fee, paid at checkout as today).
// S832b (Noam 2026-11-23): EVERY account gets that one free robot rental, so
// upgrading from Free to a paid plan never takes posting away. The free one is
// whichever rental already has live ads on Kijiji, Rentals.ca or Zumper; with
// none, the rental being posted becomes it. The Posting add-on buys robot
// posting for every other rental. Two questions, one place:
//  - may this account sign in to the robot sites at all?  canSetUpRobotSites
//  - may the robot post THIS rental?                      robotPostingAllowedFor
// The SQL twin is public.item_can_use_robot_posting (migration 0322, then 0324,
// then 0363 for the S868j cutover: none for accounts made from 2026-12-07),
// read by the worker claim.
export function isFreePlan(plan: string | null | undefined): boolean {
  return !plan || plan === "free";
}

/**
 * S832b: every account may sign in to the robot sites. S868j: that stays true
 * for new accounts (the sites' renter emails reach Vacantless through it), but
 * the robot never posts for them: see robotRentalAllowance.
 */
export function canSetUpRobotSites(org: RobotPostingOrg | null | undefined): boolean {
  return Boolean(org);
}

/** The portals the robot posts to; live ads there mark an account's free robot rental. */
export const ROBOT_PORTALS = ["kijiji", "rentals_ca", "zumper"] as const;

/**
 * S868j (Noam 2026-12-06): the robot is not sold to new accounts in any form.
 * Accounts made from this moment on get no robot posting on any plan, and a
 * Fill pack grants none either (they post with the helper and copy kits).
 * Accounts made before keep exactly what they had: Posting holders every
 * rental, everyone else one free robot rental whatever the plan.
 * The SQL twin (migration 0363, item_can_use_robot_posting) uses the same
 * instant: timestamptz '2026-12-07 00:00:00-05'.
 */
export const ROBOT_ALLOWANCE_CUTOVER = "2026-12-07T00:00:00-05:00";

/** True for an account made before the cutover. No or bad date: false (fails closed). */
export function madeBeforeRobotCutover(org: RobotPostingOrg | null | undefined): boolean {
  if (!org?.created_at) return false;
  const made = new Date(org.created_at).getTime();
  if (!Number.isFinite(made)) return false;
  return made < new Date(ROBOT_ALLOWANCE_CUTOVER).getTime();
}

/** S868j: rentals the robot posts without the add-on: 1 before the cutover, 0 after, on every plan. */
export function robotRentalAllowance(org: RobotPostingOrg | null | undefined): number {
  return madeBeforeRobotCutover(org) ? 1 : 0;
}

/**
 * The robot may post this rental: the account has Posting, or it was made
 * before the cutover and has no OTHER robot rental (live Kijiji, Rentals.ca or
 * Zumper ads, or a robot post under way). A Fill pack never counts (S868j).
 */
export function robotPostingAllowedFor(
  org: RobotPostingOrg | null | undefined,
  rental: { otherRobotRentals: number } | null,
): boolean {
  if (!org) return false;
  if (canUseRobotPosting(org)) return true;
  if (!rental) return false;
  return rental.otherRobotRentals < robotRentalAllowance(org);
}

// One wording for the free first rental, read by the sites setup and the
// billing page. S868j: true only for accounts made before the cutover (they
// keep their one free robot rental). Never shown to a new account: use
// postingLineFor(access.legacyFreeRental).
export const FREE_RENTAL_POSTING_LINE = POSTING_ADDON_ON_SALE
  ? "Your account has one rental we post to Zumper at no charge. Kijiji charges its own ad fee. Posting, $49 a month, covers every other rental."
  : "Your account has one rental we post to Zumper at no charge. Kijiji charges its own ad fee. For your other rentals, put your booking link in your own ads.";
// S868j (Noam 2026-12-06): how every account made from the cutover on posts,
// on every plan and with a Fill pack. We never post for them.
export const SELF_POSTING_LINE =
  `${HELPER_FILL_LINE}. ${KIT_SITES_LINE}, with your booking link.`;
export function postingLineFor(legacyFreeRental: boolean): string {
  return legacyFreeRental ? FREE_RENTAL_POSTING_LINE : SELF_POSTING_LINE;
}
export const FREE_RENTAL_POSTING_SHORT = "Free for one rental";

// The landlord line shown on a robot site instead of its post / sign-in button.
// S868f: off sale, the note says what to do instead of naming the add-on.
export const POSTING_ADDON_NOTE_ON_SALE = "Part of the Posting add-on. $49 a month.";
// S868j: true for every account (a new one never had a free robot rental).
export const POSTING_ADDON_NOTE_NOT_SOLD =
  KIJIJI_FILL_ON_STORE
    ? "Post this one yourself. On a computer the helper fills the form and you press Post. Or copy the ready kit with your booking link."
    : "Post this one yourself with the ready kit and your booking link.";
export const POSTING_ADDON_NOTE = POSTING_ADDON_ON_SALE ? POSTING_ADDON_NOTE_ON_SALE : POSTING_ADDON_NOTE_NOT_SOLD;
export const POSTING_ADDON_HREF = "/dashboard/billing#posting-addon";

// S734: one Posting offer card instead of three price tags on three tiles.
export const POSTING_OFFER = {
  title: "Add 3 more sites, posted for you",
  body:
    "We post this ad on Kijiji, Rentals.ca and Zumper + PadMapper for you. You sign in to each site once, about three minutes. We never see your password. Ads go up as soon as they are ready; you can switch to approving each one first.",
  price: "$49 a month, on any plan.",
  fees: "Site fees: Kijiji gives one free ad per account, then $33.84 each. Rentals.ca and Zumper are free up to their own limits.",
  action: "Post on 3 more sites",
} as const;

// Find the subscription item that carries a given price, or null.
export type SubscriptionItemShape = {
  id?: string | null;
  price?: { id?: string | null } | null;
};
export function itemForPrice(
  items: readonly SubscriptionItemShape[] | null | undefined,
  priceId: string | null | undefined,
): SubscriptionItemShape | null {
  if (!priceId || !items) return null;
  return items.find((it) => it?.price?.id === priceId) ?? null;
}

// The plan price among a subscription's items. Before the add-on a sub had one
// item, so items[0] was the plan. With the add-on the order is not promised,
// so pick the first item whose price maps to a plan. One item = same answer.
export function planPriceIdOfItems(
  items: readonly SubscriptionItemShape[] | null | undefined,
  map: Record<string, PaidPlanKey>,
): string | null {
  if (!items || items.length === 0) return null;
  const hit = items.find((it) => {
    const id = it?.price?.id;
    return !!id && Object.prototype.hasOwnProperty.call(map, id);
  });
  return hit?.price?.id ?? items[0]?.price?.id ?? null;
}

// What the webhook should write for the Posting add-on, or null to leave the
// org's add-on columns as they are.
//   - add-on price not configured -> null (we cannot recognise the item).
//   - stale event (statusApplies false) -> null.
//   - sub deleted, or no granting add-on item -> off, BUT only when we were
//     tracking a bought add-on item (existingItemId set). A grandfathered org
//     (flag on, no item id; Agile in migration 0244) is never switched off by
//     its plain Growth subscription's events. The plan gate still applies.
//   - the add-on item is on a sub whose status grants a plan -> on + its id.
export function postingAddonForSubscriptionEvent(input: {
  /** S779: the monthly and yearly Posting prices (a single id still works). */
  addonPriceId: string | readonly string[] | null | undefined;
  items: readonly SubscriptionItemShape[] | null | undefined;
  status: string | null | undefined;
  statusApplies: boolean;
  ended: boolean;
  existingItemId: string | null | undefined;
}): { active: boolean; itemId: string | null } | null {
  const addonIds = (Array.isArray(input.addonPriceId) ? input.addonPriceId : [input.addonPriceId]).filter(
    (x): x is string => typeof x === "string" && x.length > 0,
  );
  if (addonIds.length === 0) return null;
  if (!input.ended && !input.statusApplies) return null;
  const item = input.ended
    ? null
    : addonIds.map((id) => itemForPrice(input.items, id)).find((it) => !!it) ?? null;
  if (item?.id && subscriptionGrantsPlan(input.status)) {
    return { active: true, itemId: item.id };
  }
  if (input.existingItemId) return { active: false, itemId: null };
  return null;
}


// What the billing page's Posting card should offer.
//   unavailable  add-on price not set: no buy button (admins see "Coming soon")
//   on_bought    on, paid as a subscription item (can be removed)
//   on_included  on with no item (grandfathered): nothing to buy or remove
//   add          paid plan with a live subscription: add it to that sub
//   needs_growth anyone else: Growth + Posting together at checkout
export type PostingAddonOffer =
  | "unavailable"
  | "on_bought"
  | "on_included"
  | "add"
  /** S734: Free with no live subscription: buy Posting on its own ($49). */
  | "add_free"
  | "needs_growth"
  /** S868: not sold to accounts that do not already have it. */
  | "not_sold";
export function postingAddonOffer(input: {
  priceConfigured: boolean;
  plan: string | null | undefined;
  addonActive: boolean | null | undefined;
  addonItemId: string | null | undefined;
  hasSubscription: boolean;
  subscriptionStatus: string | null | undefined;
  /** S868: defaults to POSTING_ADDON_ON_SALE; tests pass true to check the sale path. */
  onSale?: boolean;
}): PostingAddonOffer {
  const on = canUseRobotPosting({ plan: input.plan, posting_addon_active: input.addonActive });
  if (on && input.addonItemId) return "on_bought";
  if (on) return "on_included";
  if (!(input.onSale ?? POSTING_ADDON_ON_SALE)) return "not_sold";
  if (!input.priceConfigured) return "unavailable";
  if (
    isPaidPlan(input.plan) &&
    input.hasSubscription &&
    subscriptionGrantsPlan(input.subscriptionStatus)
  ) {
    return "add";
  }
  // S734: a Free account with no live subscription buys Posting alone.
  if (!isPaidPlan(input.plan) && !(input.hasSubscription && subscriptionGrantsPlan(input.subscriptionStatus))) {
    return "add_free";
  }
  return "needs_growth";
}

// S714b: the "Current plan" card named only the plan ("Growth"), so a landlord
// who bought Growth with Posting could not see the add-on they pay for at the
// top of Billing. Name it there too.
export function currentPlanTitle(planLabel: string, offer: PostingAddonOffer): string {
  if (offer === "on_bought") return `${planLabel} + Posting`;
  if (offer === "on_included") return `${planLabel} + Posting (included)`;
  return planLabel;
}

// S714: right after a Posting purchase (or removal) the page reloads before
// Stripe's webhook has flipped the flag, so the old button would still show
// and invite a second click. While the URL says a change was just made and
// the offer has not caught up, show "switching" instead of a button.
export type PostingAddonPending = "switching_on" | "switching_off" | null;
export function postingAddonPending(
  offer: PostingAddonOffer,
  params: { addon?: string | null; checkout?: string | null },
): PostingAddonPending {
  if (params.addon === "added" && offer === "add") return "switching_on";
  if (params.checkout === "success" && (offer === "needs_growth" || offer === "add_free")) return "switching_on";
  if (params.checkout === "posting" && offer === "add_free") return "switching_on";
  if (params.addon === "removed" && offer === "on_bought") return "switching_off";
  return null;
}

// --- Books & Tax (Noam, 2026-11-06, S760: part of Growth) ------------------
// The books part of Money: the T776 tax package, bank matching, the income
// statement, the accountant package, spend analysis, the investment package
// and the rent roll. Growth and every plan with the `accounting` entitlement
// (Premium, Managed, pilot) get it. A plain plan check, so it does NOT touch
// bank-feed provider routing: lib/bank-feed keys Flinks off `accounting`, and
// Growth stays on Plaid.
export type BooksOrg = { plan: string | null | undefined };
export function canUseBooks(org: BooksOrg | null | undefined): boolean {
  if (!org) return false;
  return isBandPlan(org.plan) || hasEntitlement(org.plan, "accounting");
}

// The published-listing allowance for a stored plan (the Free funnel cap; null =
// unlimited). The publish path (publishProperty) enforces this by counting the
// org's other non-archived live listings before it makes a rental public. Unknown/missing
// plan -> the Free cap (never more).
export function listingCapForPlan(plan: string | null | undefined): number | null {
  // Any paid plan (live growth/premium/managed or legacy core/plus) + pilot = unlimited.
  if (isAnyPaidPlan(plan) || isPilotPlan(plan)) return null;
  return TIERS.free.maxActiveListings; // free / trial / unknown
}

// S767 (PLAN-S766 item E): the one wording for the Free-cap moment, read by the
// rental page, Set Live, the properties list, the distribution run's blocker
// and the getting-started checklist. It names the plan and the price and comes
// with a link to FREE_CAP_BILLING_HREF wherever a link can sit.
export const FREE_CAP_BILLING_HREF = "/dashboard/billing";
export function freeCapLine(): string {
  const dollars = Math.round(TIERS.starter.priceCents / 100);
  return `Free covers one live rental. Paid plans start at CA$${dollars} a month for up to ${TIERS.starter.rentalCap} rentals. Or take the other rental off market.`;
}

// S712: after a downgrade to Free, rentals beyond the cap stay live (we never
// auto-take ads down). Instead the dashboard and billing page show this plain
// notice. Null when the plan has no cap or the org is within it.
export function overListingCapNotice(
  plan: string | null | undefined,
  liveRentalCount: number,
): string | null {
  const cap = listingCapForPlan(plan);
  if (cap == null || liveRentalCount <= cap) return null;
  return `You have ${liveRentalCount} live rentals. Free covers one. Upgrade or take some down.`;
}

// --- Pilot tier (GTM Layer 1) ----------------------------------------------
// A self-serve 30-day, founder-led pilot at $0/month with a refundable $200
// setup deposit (paid in-app via the one-time Stripe deposit Checkout, S199;
// see startDepositCheckout + the deposit columns from migration 0021).
// Recorded as plan='pilot' + organizations.pilot_started_at;
// the 30-day end is DERIVED here, never stored. A pilot gets full product access
// because no feature is gated on plan tier.
export const PILOT_DURATION_DAYS = 30;
export const PILOT_DEPOSIT_CENTS = 20000; // CAD, one-time, refundable
const DAY_MS = 86_400_000;

export const PILOT = {
  key: "pilot" as const,
  name: "Pilot",
  durationDays: PILOT_DURATION_DAYS,
  depositCents: PILOT_DEPOSIT_CENTS,
  blurb:
    "A 30-day, set-up-with-you trial of the full system, at no monthly cost.",
  features: [
    "Full access to every Growth and Premium feature",
    "We set it up and onboard you",
    "$0 monthly fee for 30 days",
    "Refundable $200 setup deposit",
    "Third-party ad/portal costs billed at cost",
  ],
};

export function isPilotPlan(plan: string | null | undefined): boolean {
  return plan === "pilot";
}

// --- Pilot deposit state (Phase B: in-app Stripe deposit Checkout) ----------
// The refundable setup deposit is a one-time charge, tracked separately from the
// subscription fields. `none` = not paid yet, `paid` = collected (refundable at
// the end of the pilot), `refunded` = returned. Mirrors the DB CHECK in 0021.
export type DepositStatus = "none" | "paid" | "refunded";

export const DEPOSIT_STATUSES: DepositStatus[] = ["none", "paid", "refunded"];

// Coerce any stored/raw value to a known DepositStatus (defaults to "none").
export function normalizeDepositStatus(
  value: string | null | undefined,
): DepositStatus {
  return value === "paid" || value === "refunded" ? value : "none";
}

// Human label for the deposit state.
export function depositStatusLabel(status: DepositStatus): string {
  switch (status) {
    case "paid":
      return "Deposit paid";
    case "refunded":
      return "Deposit refunded";
    default:
      return "Deposit not paid";
  }
}

// Format a plain one-time amount, e.g. "$200" (no "/month"). Use for the deposit.
export function formatAmount(cents: number): string {
  return "$" + Math.round(cents / 100).toLocaleString("en-CA");
}

export type PilotStatus = {
  started: boolean; // a pilot was ever started
  active: boolean; // started and within the 30-day window
  expired: boolean; // started but the 30 days have passed
  daysRemaining: number; // whole days left (0 once expired / not started)
  startedAt: Date | null;
  endsAt: Date | null;
};

// Derive the live pilot status from the stored start timestamp. `now` is
// injectable for testing. A missing/invalid start = "never started".
export function pilotStatus(
  startedAt: string | Date | null | undefined,
  now: Date = new Date(),
): PilotStatus {
  const start =
    startedAt == null
      ? null
      : startedAt instanceof Date
        ? startedAt
        : new Date(startedAt);
  if (!start || isNaN(start.getTime())) {
    return {
      started: false,
      active: false,
      expired: false,
      daysRemaining: 0,
      startedAt: null,
      endsAt: null,
    };
  }
  const endsAt = new Date(start.getTime() + PILOT_DURATION_DAYS * DAY_MS);
  const msLeft = endsAt.getTime() - now.getTime();
  const active = msLeft > 0;
  return {
    started: true,
    active,
    expired: !active,
    daysRemaining: active ? Math.ceil(msLeft / DAY_MS) : 0,
    startedAt: start,
    endsAt,
  };
}

// Format a cents amount as a monthly price label, e.g. "$400/month".
export function formatPlanPrice(cents: number): string {
  return "$" + Math.round(cents / 100).toLocaleString("en-CA") + "/month";
}

// Map a Stripe price id back to its plan tier using a priceId→plan lookup
// (built from env in lib/stripe.ts). Returns null for an unknown price.
export function planForPriceId(
  priceId: string | null | undefined,
  map: Record<string, PaidPlanKey>,
): PaidPlanKey | null {
  if (!priceId) return null;
  return map[priceId] ?? null;
}

// Stripe subscription statuses that should unlock paid features. `trialing`
// counts (the customer is in a paid trial); `past_due` keeps access during the
// dunning grace window but is flagged as needing attention below.
export const ACTIVE_STATUSES = ["active", "trialing"] as const;
export const GRACE_STATUSES = ["past_due"] as const;
export const ATTENTION_STATUSES = [
  "past_due",
  "unpaid",
  "incomplete",
  "incomplete_expired",
] as const;

export function isSubscriptionActive(status: string | null | undefined): boolean {
  return !!status && (ACTIVE_STATUSES as readonly string[]).includes(status);
}

export function needsBillingAttention(status: string | null | undefined): boolean {
  return !!status && (ATTENTION_STATUSES as readonly string[]).includes(status);
}

// --- Webhook sync helpers (M4) ---------------------------------------------
// The current-period-end timestamp (unix seconds) for a Stripe subscription.
// Newer Stripe API versions (2025-* / "dahlia") expose it per subscription item;
// older versions put it at the top level. Prefer the item value, fall back to
// the top level, else null. Reading only the top level (the old shape) yields
// null on the newer payloads — the cause of the blank "period ends …" date.
// Structural shape only (lib/billing stays Stripe-free). The caller casts its
// Stripe.Subscription to this — the v17 SubscriptionItem type doesn't declare
// current_period_end even though the runtime dahlia payload carries it.
export type SubscriptionPeriodShape = {
  current_period_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> | null } | null;
};
export function subscriptionPeriodEndSeconds(
  sub: SubscriptionPeriodShape,
): number | null {
  const item = sub.items?.data?.[0]?.current_period_end;
  if (typeof item === "number") return item;
  if (typeof sub.current_period_end === "number") return sub.current_period_end;
  return null;
}

// S714d: when a subscription is set to end (Stripe billing portal "Cancel"),
// it stays active to the period end and carries cancel_at_period_end (older
// API) or cancel_at (newer API). Return that end as epoch seconds, or null
// when it is not cancelling (also null after the owner resumes it).
export function subscriptionCancelAtSeconds(
  sub: { cancel_at?: number | null; cancel_at_period_end?: boolean | null },
  periodEndSec: number | null,
): number | null {
  if (typeof sub.cancel_at === "number" && sub.cancel_at > 0) return sub.cancel_at;
  if (sub.cancel_at_period_end === true) return periodEndSec;
  return null;
}

// Guard against a stale, out-of-order `incomplete` event clobbering a
// subscription that has already advanced past it. `incomplete` is only ever a
// transient *initial* state — once a subscription is active / trialing /
// past_due / unpaid / canceled, Stripe never legitimately moves it back to
// `incomplete`. So an `incomplete` event that is processed after (but was
// created before) the `active` event must not overwrite the real status.
// Only guard when it's the SAME subscription; a brand-new subscription is
// allowed to write `incomplete` so a genuinely-stuck payment still surfaces.
const INCOMPLETE_STATUSES = ["incomplete", "incomplete_expired"] as const;
export function shouldApplyStatus(
  incomingStatus: string | null | undefined,
  existingStatus: string | null | undefined,
  sameSubscription: boolean,
): boolean {
  if (incomingStatus !== "incomplete") return true;
  if (!sameSubscription) return true;
  if (!existingStatus) return true;
  // Existing status is settled (non-incomplete) → skip the stale downgrade.
  return (INCOMPLETE_STATUSES as readonly string[]).includes(existingStatus);
}

// --- Status-aware plan grant (S712) ----------------------------------------
// A subscription only GRANTS its paid tier while Stripe says it is being paid
// for: active, trialing, or past_due (the dunning grace window). An
// `incomplete` first payment, an expired/unpaid one, or a canceled/paused sub
// grants nothing. Before S712 the webhook wrote plan=growth on ANY event with a
// recognised price, so a card that failed at checkout still unlocked Growth.
export const PLAN_GRANTING_STATUSES = ["active", "trialing", "past_due"] as const;

export function subscriptionGrantsPlan(status: string | null | undefined): boolean {
  return !!status && (PLAN_GRANTING_STATUSES as readonly string[]).includes(status);
}

// The plan the webhook should WRITE for a (non-deleted) subscription event, or
// null to leave the stored plan untouched.
//   - statusApplies=false (a stale, out-of-order `incomplete`; see
//     shouldApplyStatus) -> null: the event is ignored for billing state.
//   - a granting status -> the recognised tier (null for an unknown price, so an
//     unknown price never wipes a plan).
//   - a non-granting status -> "free" when the org currently holds a paid plan
//     that this subscription was paying for (same sub, or no sub on record);
//     otherwise null, so a pilot/free/trial org is left as it is.
export function planForSubscriptionEvent(input: {
  tier: PaidPlanKey | null;
  status: string | null | undefined;
  statusApplies: boolean;
  existingPlan: string | null | undefined;
  sameSubscription: boolean;
  existingSubscriptionId: string | null | undefined;
}): PaidPlanKey | "free" | null {
  if (!input.statusApplies) return null;
  if (subscriptionGrantsPlan(input.status)) return input.tier;
  const paidBySub = input.sameSubscription || !input.existingSubscriptionId;
  if (isAnyPaidPlan(input.existingPlan) && paidBySub) return "free";
  return null;
}

// Should a plan change switch renter texts ON? (S702j/S712) A landlord who moves
// onto a plan that includes renter texts gets them on by default, on every path
// (checkout, subscription events, pilot). There is no stored "explicitly off"
// flag, so we only flip on the TRANSITION from a plan without texts to one with
// them. A later event on the same plan never re-enables texts the owner turned
// off in Settings.
export function shouldEnableSmsOnPlanChange(
  previousPlan: string | null | undefined,
  nextPlan: string | null | undefined,
): boolean {
  return canUseRenterSms(nextPlan) && !canUseRenterSms(previousPlan);
}

// Human label for a raw Stripe status.
export function statusLabel(status: string | null | undefined): string {
  switch (status) {
    case "active":
      return "Active";
    case "trialing":
      return "Trial";
    case "past_due":
      return "Past due";
    case "unpaid":
      return "Unpaid";
    case "canceled":
      return "Canceled";
    case "incomplete":
    case "incomplete_expired":
      return "Payment incomplete";
    case "paused":
      return "Paused";
    default:
      return status ? status : "—";
  }
}

export type BillingView = {
  planKey: PlanKey;
  planLabel: string; // "Trial" | "Free" | "Pilot" | "Growth" | "Premium" | "Managed" | (legacy) "Core" | "Plus"
  isPaid: boolean; // org is on a paid tier (growth/premium/managed, or legacy core/plus)
  isPilot: boolean; // org is on the pilot plan (active OR expired-not-yet-converted)
  pilotActive: boolean; // pilot started and within the 30-day window
  pilotExpired: boolean; // pilot started but the 30 days have passed
  pilotDaysRemaining: number;
  pilotEndsAtLabel: string | null; // formatted in the org timezone
  hasSubscription: boolean; // a Stripe subscription is on file
  status: string | null;
  statusLabel: string;
  needsAttention: boolean; // past_due / unpaid / incomplete
  periodEnd: Date | null;
  periodEndLabel: string | null; // formatted in the org timezone
  /** S714d: "November 14, 2026" when the plan is set to end; null otherwise. */
  cancelsOnLabel: string | null;
  // Pilot deposit
  depositStatus: DepositStatus; // none | paid | refunded
  depositPaid: boolean; // status === "paid"
  depositRefunded: boolean; // status === "refunded"
  depositStatusLabel: string;
  depositAmountLabel: string; // the collected amount, else the standard $200
  depositPaidAtLabel: string | null; // formatted in the org timezone
  showDepositCta: boolean; // active pilot + deposit not yet paid -> show "Pay deposit"
};

export type BillingInput = {
  plan: string | null | undefined;
  subscription_status: string | null | undefined;
  stripe_subscription_id: string | null | undefined;
  current_period_end: string | Date | null | undefined;
  /** S714d: when a scheduled cancel ends the plan (null = not cancelling). */
  subscription_cancel_at?: string | Date | null | undefined;
  pilot_started_at?: string | Date | null | undefined;
  pilot_deposit_status?: string | null | undefined;
  pilot_deposit_amount_cents?: number | null | undefined;
  pilot_deposit_paid_at?: string | Date | null | undefined;
  timezone?: string;
  now?: Date; // injectable for tests
};

/** S728: exported so the dashboard header prints "Growth", not the raw key. */
export function planLabelOf(plan: PlanKey): string {
  // S868e: Starter is sold as "Landlord", Portfolio as "Operator 75". Every
  // account on the growth key today is the CA$99 legacy Growth, so it keeps
  // its name.
  if (plan === "starter") return "Landlord";
  if (plan === "portfolio") return "Operator 75";
  if (plan === "growth") return "Growth";
  if (plan === "premium") return "Premium";
  if (plan === "managed") return "Managed";
  if (plan === "core") return "Core"; // retired legacy plan, still labeled for any pre-migration org
  if (plan === "plus") return "Plus"; // retired legacy plan, still labeled for any pre-migration org
  if (plan === "pilot") return "Pilot";
  if (plan === "free") return "Free";
  return "Trial";
}

// Format a date as a plain day label in the given timezone, e.g.
// "June 16, 2026". Returns null for a missing/invalid date.
export function formatPeriodEnd(
  value: string | Date | null | undefined,
  timezone = "America/Toronto",
): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(d);
}

// Build the view-model the Billing page + settings Account panel render from.
export function buildBillingView(input: BillingInput): BillingView {
  // A paid Stripe plan wins (live growth/premium/managed OR retired legacy core/plus);
  // otherwise pilot; otherwise the free funnel tier; else trial (the legacy
  // pre-anything default).
  const planKey: PlanKey = isAnyPaidPlan(input.plan)
    ? (input.plan as PlanKey)
    : isPilotPlan(input.plan)
      ? "pilot"
      : input.plan === "free"
        ? "free"
        : "trial";
  const status = input.subscription_status ?? null;
  const periodEnd =
    input.current_period_end != null
      ? input.current_period_end instanceof Date
        ? input.current_period_end
        : new Date(input.current_period_end)
      : null;
  const validPeriodEnd = periodEnd && !isNaN(periodEnd.getTime()) ? periodEnd : null;

  const pilot = pilotStatus(input.pilot_started_at, input.now);

  const depositStatus = normalizeDepositStatus(input.pilot_deposit_status);
  const depositAmountCents =
    typeof input.pilot_deposit_amount_cents === "number" &&
    input.pilot_deposit_amount_cents > 0
      ? input.pilot_deposit_amount_cents
      : PILOT_DEPOSIT_CENTS;

  return {
    planKey,
    planLabel: planLabelOf(planKey),
    isPaid: isAnyPaidPlan(planKey),
    isPilot: planKey === "pilot",
    pilotActive: planKey === "pilot" && pilot.active,
    pilotExpired: planKey === "pilot" && pilot.expired,
    pilotDaysRemaining: planKey === "pilot" ? pilot.daysRemaining : 0,
    pilotEndsAtLabel:
      planKey === "pilot" && pilot.endsAt
        ? formatPeriodEnd(pilot.endsAt, input.timezone)
        : null,
    hasSubscription: !!input.stripe_subscription_id,
    status,
    statusLabel: statusLabel(status),
    needsAttention: needsBillingAttention(status),
    periodEnd: validPeriodEnd,
    periodEndLabel: formatPeriodEnd(input.current_period_end, input.timezone),
    cancelsOnLabel: isAnyPaidPlan(planKey)
      ? formatPeriodEnd(input.subscription_cancel_at ?? null, input.timezone)
      : null,
    depositStatus,
    depositPaid: depositStatus === "paid",
    depositRefunded: depositStatus === "refunded",
    depositStatusLabel: depositStatusLabel(depositStatus),
    depositAmountLabel: formatAmount(depositAmountCents),
    depositPaidAtLabel: formatPeriodEnd(input.pilot_deposit_paid_at, input.timezone),
    // Only nudge an active pilot that hasn't paid yet; an expired pilot or a paid
    // one shows status instead of a CTA.
    showDepositCta: planKey === "pilot" && pilot.active && depositStatus === "none",
  };
}

// ---- S724 (V251-16): the next bill, as Stripe will charge it ----------------
// The plan card listed $99 + $49 while a 100%-off code made the real bill $0.
// Show what Stripe will actually charge next, discount included.
export type NextBillPreview = {
  amountDueCents: number;
  subtotalCents: number;
  dateSec: number | null;
  discountNames: string[];
};

export function nextBillLine(p: NextBillPreview | null, timeZone = "America/Toronto"): string | null {
  if (!p) return null;
  const amount =
    "$" +
    (p.amountDueCents / 100).toLocaleString("en-CA", {
      minimumFractionDigits: p.amountDueCents % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  const when = p.dateSec
    ? new Date(p.dateSec * 1000).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone })
    : null;
  let line = `Next bill: ${amount}${when ? ` on ${when}` : ""}.`;
  if (p.subtotalCents > p.amountDueCents) {
    const names = p.discountNames.filter(Boolean);
    line += names.length ? ` Your discount (${names[0]}) is applied.` : " Your discount is applied.";
  }
  return line;
}
