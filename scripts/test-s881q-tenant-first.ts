// S881q: a landlord who already has a tenant gets a tenant-first checklist.
// Run: npx tsx scripts/test-s881q-tenant-first.ts
import assert from "node:assert/strict";
import { computeOnboardingState, startsFromTenant, type OnboardingWizardInput } from "../lib/onboarding-wizard";
import { tenantFirstFacts } from "../lib/tenant-first-server";

assert.equal(startsFromTenant({ rentIntent: true, hasTenancy: false, hasLiveListing: false, hasLead: false }), true, "signed up to track rent");
assert.equal(startsFromTenant({ rentIntent: false, hasTenancy: true, hasLiveListing: false, hasLead: false }), true, "has a lease, never advertised");
assert.equal(startsFromTenant({ rentIntent: false, hasTenancy: true, hasLiveListing: true, hasLead: false }), false, "a leasing account keeps its list");
assert.equal(startsFromTenant({ rentIntent: false, hasTenancy: true, hasLiveListing: false, hasLead: true }), false);
assert.equal(startsFromTenant({ rentIntent: false, hasTenancy: false, hasLiveListing: false, hasLead: false }), false, "a brand-new account");

const base: OnboardingWizardInput = { hasProperty: false, hasLiveListing: false, hasTenancy: false, wizardEnabled: false, railStepDoneAt: null, dismissedAt: null, hasLead: false, hasViewingTimes: false, hasConnectedSite: false };
const none = { datesComplete: false, rentAuto: false, tenantPage: false, firstTenancyId: null };

// Rent intent, nothing yet: three steps to value, the tenant first.
const s0 = computeOnboardingState({ ...base, tenantFirst: none });
assert.deepEqual(s0.steps.map((s) => s.key), ["tf_tenancy", "tf_dates", "tf_rent", "tf_tenant_page", "tf_vacancy"]);
assert.equal(s0.startTotalCount, 3);
assert.equal(s0.nextIncompleteStep?.key, "tf_tenancy");
assert.equal(s0.nextIncompleteStep?.href, "/dashboard/properties/import");
assert.equal(s0.startGoal, "to have rent and dates look after themselves");
assert.ok(!s0.steps.some((s) => ["viewing_times", "connect_sites", "get_online"].includes(s.key)), "no leasing steps in the way");

// With a lease: Dates is next, and it is not done until the dates are complete.
const s1 = computeOnboardingState({ ...base, hasProperty: true, hasTenancy: true, tenantFirst: { ...none, firstTenancyId: "t1" } });
assert.equal(s1.nextIncompleteStep?.key, "tf_dates");
assert.equal(s1.steps.find((s) => s.key === "tf_tenant_page")!.href, "/dashboard/tenancies/t1#tenant-page");
const s2 = computeOnboardingState({ ...base, hasProperty: true, hasTenancy: true, tenantFirst: { datesComplete: true, rentAuto: true, tenantPage: false, firstTenancyId: "t1" } });
assert.equal(s2.startComplete, true);
assert.equal(s2.nextIncompleteStep?.key, "tf_tenant_page");
assert.equal(s2.shouldShowCard, true);
// Everything but the vacant-unit pointer done: the card goes away.
const s3 = computeOnboardingState({ ...base, hasProperty: true, hasTenancy: true, tenantFirst: { datesComplete: true, rentAuto: true, tenantPage: true, firstTenancyId: "t1" } });
assert.equal(s3.shouldShowCard, false);

// The leasing list is unchanged, and now offers the other door on its first step.
const lease = computeOnboardingState(base);
assert.equal(lease.steps[0].key, "property");
assert.equal(lease.steps[0].helpCta, "I already have a tenant");
assert.equal(lease.startGoal, "to get your first ad up");
assert.ok(!lease.steps.some((s) => s.key.startsWith("tf_")));

// The facts.
const today = "2026-12-21";
const L = (o: Record<string, unknown>) => ({ id: "t1", start_date: "2026-03-01", rent_cents: 200000, last_rent_increase_date: null, tenant_page_token: null, rotessa_customer_id: null, stripe_subscription_status: null, created_at: "2026-03-01", ...o }) as Parameters<typeof tenantFirstFacts>[0][number];
assert.deepEqual(tenantFirstFacts([L({})], false, today), { datesComplete: true, rentAuto: false, tenantPage: false, firstTenancyId: "t1" });
assert.equal(tenantFirstFacts([L({ start_date: "2021-08-01" })], false, today).datesComplete, false, "an old lease needs its last increase date");
assert.equal(tenantFirstFacts([L({ start_date: "2021-08-01", last_rent_increase_date: "2026-05-01" })], false, today).datesComplete, true);
assert.equal(tenantFirstFacts([L({ rent_cents: null })], false, today).datesComplete, false);
assert.equal(tenantFirstFacts([], true, today).datesComplete, false);
assert.equal(tenantFirstFacts([L({})], true, today).rentAuto, true, "a confirmed mailbox");
assert.equal(tenantFirstFacts([L({ rotessa_customer_id: "c1" })], false, today).rentAuto, true, "a lease on bank debit");
assert.equal(tenantFirstFacts([L({ tenant_page_token: "x" })], false, today).tenantPage, true);
assert.equal(tenantFirstFacts([L({ id: "b", created_at: "2026-09-01" }), L({ id: "a", created_at: "2026-01-01" })], false, today).firstTenancyId, "a");
console.log("PASS test-s881q-tenant-first");
