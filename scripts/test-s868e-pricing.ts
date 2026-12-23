// S868e: Fill pack, Landlord plan, PAD paid-only (Fable pricing, Noam 2026-12-06).
// Run: npx tsx scripts/test-s868e-pricing.ts
import { readFileSync } from "node:fs";
import {
  TIERS,
  canCollectRentByPlan,
  hasEntitlement,
  robotPostingAllowedFor,
  robotRentalAllowance,
  ROBOT_ALLOWANCE_CUTOVER,
  madeBeforeRobotCutover,
  canSetUpRobotSites,
  postingLineFor,
  SELF_POSTING_LINE,
  FREE_RENTAL_POSTING_LINE,
  POSTING_ADDON_NOTE_NOT_SOLD,
  PAID_FEATURE_GROUPS,
  bandForRentals,
  planLabelOf,
  freeCapLine,
  PAD_PLAN_LINE,
  PAD_PLAN_HREF,
} from "../lib/billing";
import {
  FILL_PACK_PRICE_CENTS,
  FILL_PACK_DAYS,
  FILL_PACK_EXTENSION_PRICE_CENTS,
  FILL_PACK_REFUND_DAYS,
  FILL_PACK_COPY,
  PRICING_LINES,
  PRICING_CHOOSER,
  fillPackEndsAt,
  isFillPackActive,
  canExtendFillPackFree,
  extendedFillPackEnd,
  fillPackRefundEligible,
  readActiveFillPackRentals,
  rentalHasActiveFillPack,
  canUseApplicationsForLead,
} from "../lib/fill-pack";

let failed = 0;
let passed = 0;
function ok(name: string, cond: boolean) {
  if (cond) {
    passed++;
    console.log(`ok   ${name}`);
  } else {
    failed++;
    console.log(`FAIL ${name}`);
  }
}
const read = (p: string) => readFileSync(p, "utf8");
const DAY = 24 * 60 * 60 * 1000;

async function main() {
  // 1. Tiers: names, prices, caps. Keys and price envs unchanged.
  ok("Landlord is the starter key", TIERS.starter.key === "starter" && TIERS.starter.name === "Landlord");
  ok("Landlord $29 a month, $290 a year", TIERS.starter.priceCents === 2900 && TIERS.starter.yearlyCents === 29000);
  ok("Landlord covers 9 rentals", TIERS.starter.rentalCap === 9);
  ok("Landlord price envs unchanged", TIERS.starter.priceEnv === "STRIPE_PRICE_STARTER" && TIERS.starter.priceEnvYearly === "STRIPE_PRICE_STARTER_YEARLY");
  ok("Operator 25 is growth, $79, 25 rentals", TIERS.growth.name === "Operator 25" && TIERS.growth.priceCents === 7900 && TIERS.growth.rentalCap === 25);
  ok("Operator 75 is portfolio, $149, 75 rentals", TIERS.portfolio.name === "Operator 75" && TIERS.portfolio.priceCents === 14900 && TIERS.portfolio.rentalCap === 75);
  ok("growth price env unchanged (legacy $99 untouched)", TIERS.growth.priceEnv === "STRIPE_PRICE_GROWTH_BAND");
  ok("Landlord is highlighted", TIERS.starter.highlight === true);
  ok("bandForRentals: 9 is Landlord, 10 is Operator 25", bandForRentals(9) === "starter" && bandForRentals(10) === "growth");
  ok("labels", planLabelOf("starter") === "Landlord" && planLabelOf("portfolio") === "Operator 75" && planLabelOf("growth") === "Growth");
  ok("free cap line names $29 and 9 rentals", freeCapLine().includes("CA$29 a month for up to 9 rentals"));

  // 2. PAD rent is paid-only.
  ok("Free: no PAD", !canCollectRentByPlan("free") && !hasEntitlement("free", "rent_collection"));
  ok("trial and unknown: no PAD", !canCollectRentByPlan("trial") && !canCollectRentByPlan(null) && !canCollectRentByPlan("bogus"));
  ok("paid plans and pilot: PAD", ["starter", "growth", "portfolio", "premium", "managed", "pilot"].every((p) => canCollectRentByPlan(p)));
  ok("Free card no longer promises PAD", !TIERS.free.features.join(" ").toLowerCase().includes("pre-authorized"));
  ok("PAD line plain", PAD_PLAN_LINE.includes("paid plans") && !/[()—]/.test(PAD_PLAN_LINE) && PAD_PLAN_HREF === "/dashboard/billing");
  const rot = read("app/dashboard/tenancies/rotessa-actions.ts");
  for (const fn of ["createRotessaCustomer", "createRotessaSchedule", "linkRotessaCustomer"]) {
    const body = rot.slice(rot.indexOf(`export async function ${fn}(`), rot.indexOf("export async function", rot.indexOf(`export async function ${fn}(`) + 10));
    ok(`PAD gate: ${fn}`, body.includes("if (!canCollectRentByPlan(org.plan)) redirect(`${tenancyPath(tenancyId)}?rotessa=plan`)"));
  }
  for (const fn of ["stopRotessaRent", "scheduleRotessaRentStop", "cancelScheduledRotessaRentStop"]) {
    const start = rot.indexOf(`export async function ${fn}(`);
    const end = rot.indexOf("export async function", start + 10);
    ok(`stopping is never gated: ${fn}`, !rot.slice(start, end < 0 ? undefined : end).includes("canCollectRentByPlan"));
  }
  const sr = read("app/dashboard/tenancies/stripe-rent-actions.ts");
  for (const fn of ["startStripeRentMandate", "createStripeRentSubscription"]) {
    const start = sr.indexOf(`export async function ${fn}(`);
    const body = sr.slice(start, sr.indexOf("export async function", start + 10));
    ok(`PAD gate: ${fn}`, body.includes("?striperent=plan"));
  }
  for (const fn of ["stopStripeRentSubscription", "scheduleStripeRentStop", "refreshStripeRentSubscription"]) {
    const start = sr.indexOf(`export async function ${fn}(`);
    const end = sr.indexOf("export async function", start + 10);
    ok(`stopping and refreshing never gated: ${fn}`, !sr.slice(start, end < 0 ? undefined : end).includes("canCollectRentByPlan"));
  }
  ok("PAD gate: connect Rotessa", read("app/dashboard/settings/rotessa-actions.ts").includes("?rotessa=plan#rotessa"));
  ok("PAD gate: connect Stripe", read("app/dashboard/settings/stripe-connect-actions.ts").includes("?stripeconnect=plan#stripe-rent"));
  const tpage = read("app/dashboard/tenancies/[id]/page.tsx");
  ok("tenancy page explains and links Billing", tpage.includes("plan: PAD_PLAN_LINE") && tpage.includes("href={PAD_PLAN_HREF}"));
  // S881q: superseded by Noam on 2026-12-21: a rent sign-up starts free on the tenant-first checklist.
  ok("rent signup lands on the tenant-first checklist", read("app/onboarding/actions.ts").includes('if (planIntent === "rent") redirect(envFlagEnabled(process.env.ONBOARDING_WIZARD_ENABLED) ? "/dashboard/getting-started" : "/dashboard")'));
  const home = read("app/page.tsx");
  // S875: the full plan list, the rent card and the plan questions moved to
  // /pricing (components/pricing-sections.tsx). The home page shows three prices.
  const plans = read("components/pricing-sections.tsx");
  ok("plans page rent card sells Landlord", read("app/pricing/page.tsx").includes("<Pricing />") && plans.includes('href="/signup?plan=starter">Choose Landlord') && !plans.includes("No Vacantless plan needed") && !home.includes("No Vacantless plan needed"));

  // 3. S868j: no robot posting for accounts made from the cutover, on any
  // plan, and a Fill pack never grants it. Older accounts: exactly as before.
  const before = new Date(new Date(ROBOT_ALLOWANCE_CUTOVER).getTime() - 1000).toISOString();
  const after = new Date(new Date(ROBOT_ALLOWANCE_CUTOVER).getTime() + 1000).toISOString();
  ok("cutover is Dec 7 2026, Toronto", new Date(ROBOT_ALLOWANCE_CUTOVER).toISOString() === "2026-12-07T05:00:00.000Z");
  const PLANS_ALL = [null, "free", "trial", "starter", "growth", "portfolio", "premium", "managed", "pilot"];
  ok("before the cutover: 1 on every plan", PLANS_ALL.every((p) => robotRentalAllowance({ plan: p, created_at: before }) === 1));
  ok("after the cutover: 0 on every plan", PLANS_ALL.every((p) => robotRentalAllowance({ plan: p, created_at: after }) === 0));
  ok("no date: 0 (fails closed)", robotRentalAllowance({ plan: "free" }) === 0 && !madeBeforeRobotCutover({ plan: "growth" }));
  ok("bad date: 0", robotRentalAllowance({ plan: "free", created_at: "nonsense" }) === 0);
  ok("no org: 0", robotRentalAllowance(null) === 0);
  const addon = { plan: "free", posting_addon_active: true, created_at: after };
  ok("Posting add-on: every rental, even made after the cutover", robotPostingAllowedFor(addon, { otherRobotRentals: 99 }));
  ok("Agile shape (growth + Posting, June 2026): every rental", robotPostingAllowedFor({ plan: "growth", posting_addon_active: true, created_at: "2026-06-15T19:37:55Z" }, { otherRobotRentals: 40 }));
  ok("Davis shape (growth + Posting, July 2026): every rental", robotPostingAllowedFor({ plan: "growth", posting_addon_active: true, created_at: "2026-07-05T02:21:53Z" }, { otherRobotRentals: 15 }));
  for (const plan of ["free", "starter", "growth", "portfolio"]) {
    const n = { plan, posting_addon_active: false, created_at: after };
    ok(`new ${plan}: no robot rental`, !robotPostingAllowedFor(n, { otherRobotRentals: 0 }));
    const o = { plan, posting_addon_active: false, created_at: before };
    ok(`old ${plan}: first robot rental yes, second no`, robotPostingAllowedFor(o, { otherRobotRentals: 0 }) && !robotPostingAllowedFor(o, { otherRobotRentals: 1 }));
  }
  ok("no rental named: closed without the add-on", !robotPostingAllowedFor({ plan: "free", created_at: before }, null));
  ok("robotPostingAllowedFor takes no Fill pack input", !/hasFillPack/.test(read("lib/billing.ts")));
  ok("sign-in to the sites stays open (renter emails), robot or not", canSetUpRobotSites({ plan: "free", created_at: after }) && !canSetUpRobotSites(null));
  const acc = read("lib/robot-posting-access.ts");
  ok("access: reads created_at, no Fill pack read, legacy flag", acc.includes("created_at") && !acc.includes("readActiveFillPackRentals") && !acc.includes("packed") && acc.includes("legacyFreeRental") && acc.includes("madeBeforeRobotCutover(row)"));
  const mig = read("supabase/migrations/0363_fill_packs.sql");
  const fn = mig.slice(mig.indexOf("create or replace function public.item_can_use_robot_posting"));
  ok("SQL twin: add-on, cutover, live ads and in-progress checks", fn.includes("public.org_can_use_robot_posting(p_organization_id)") && fn.includes("o.created_at is not null") && fn.includes("o.created_at < timestamptz '2026-12-07 00:00:00-05'") && fn.includes("lp.status = 'live'") && fn.includes("oi.status = 'in_progress'") && fn.includes("oi.id <> p_item_id") && fn.includes("orun.property_id <> r.property_id"));
  ok("SQL twin: no Fill pack, no plan allowance", !fn.includes("fill_packs") && !mig.includes("org_robot_rental_allowance") && !/o\.plan/.test(fn));
  ok("SQL twin: service role only", fn.includes("revoke all on function public.item_can_use_robot_posting(uuid, uuid) from public, anon, authenticated") && fn.includes("to service_role"));

  // 3b. S868j: no "we post it for you" for new accounts.
  ok("self-posting line: helper fills, you press Post, kit for other sites", SELF_POSTING_LINE.includes("we fill the form, you press Post") && SELF_POSTING_LINE.includes("ready kit"));
  ok("postingLineFor: legacy keeps the free-rental line, new gets the self line", postingLineFor(true) === FREE_RENTAL_POSTING_LINE && postingLineFor(false) === SELF_POSTING_LINE);
  ok("site note off sale does not promise posting", !/we post/i.test(POSTING_ADDON_NOTE_NOT_SOLD));
  const promise = /we post|posted for you|post it for you|post.{0,20}for you/i;
  ok("Free card does not promise posting", !TIERS.free.features.some((f) => promise.test(f)));
  ok("paid feature groups do not promise posting", !PAID_FEATURE_GROUPS.flatMap((g) => g.items).some((f) => promise.test(f)));
  ok("Fill pack copy does not promise posting", !promise.test([FILL_PACK_COPY.body, ...FILL_PACK_COPY.includes, FILL_PACK_COPY.kijiji].join(" ")));
  ok("Fill pack: second live rental, applications, helper fill", FILL_PACK_COPY.includes.some((f) => f.includes("on top of Free's one")) && FILL_PACK_COPY.includes.some((f) => f.includes("Applications")) && FILL_PACK_COPY.includes.some((f) => f.includes("we fill the form, you press Post")));
  ok("Fill pack does not promise texts (Free has no renter texts)", !/text/i.test([FILL_PACK_COPY.body, ...FILL_PACK_COPY.includes].join(" ")));
  ok("homepage and plans page: no ROBOT_RENTALS_BY_PLAN, no posted-for-you plan lines", [home, plans].every((s) => !s.includes("ROBOT_RENTALS_BY_PLAN") && !s.includes("rentals posted for you") && !s.includes("ads we posted for you")));
  ok("homepage and plans page never promise posting", [home, plans].every((s) => !promise.test(s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""))));
  ok("Kijiji FAQ: paid straight to Kijiji, on the plans page and the home page", plans.includes("You do, straight to Kijiji, when you press Post.") && home.includes('"Who pays the Kijiji fee?"'));
  for (const f of ["app/compare/singlekey/page.tsx", "app/compare/showinghero/page.tsx", "app/realtors/page.tsx", "lib/partner-course.ts", "lib/friction-pages.ts"]) {
    ok(`${f}: no "we post one rental"`, !/we post one rental|On every plan we post/i.test(read(f)));
  }
  const sites = read("app/dashboard/sites/page.tsx");
  ok("sites page: robot rows only for Posting or older accounts", sites.includes("const robotSites = access.setup && (access.addonActive || access.legacyFreeRental);") && sites.includes("postingAllowed: robotSites") && sites.includes("postingLineFor(access.legacyFreeRental)"));
  const ev = read("app/dashboard/properties/[id]/publish-everywhere.tsx");
  const pg = read("app/dashboard/properties/[id]/page.tsx");
  ok("Kijiji row: built and shown whenever the robot may not post", pg.includes("if (linkIsLive && kijijiCopy && !robotPostingAccess.allowed)") && ev.includes("kijijiKit={robotPostingAllowed ? null : kijijiKit}"));

  // 3c. S868j: applications and the signed offer on a Fill pack rental.
  const leadsAct = read("app/dashboard/leads/actions.ts");
  ok("lead actions: every gate takes the plan or a pack", !leadsAct.includes("canUseRentalApplications(") && (leadsAct.match(/canUseApplicationsForLead\(createClient\(\), org, /g) ?? []).length === 3);
  ok("agent route: the plan or a pack", read("app/agent/[token]/actions.ts").includes("rentalHasActiveFillPack(admin!, org.id, lead.property_id)"));
  ok("print route: the plan or a pack", read("app/dashboard/leads/[id]/application/print/route.ts").includes("canUseApplicationsForLead(supabase, org, params.id)"));
  ok("lead page: the plan or a pack", read("app/dashboard/leads/[id]/page.tsx").includes("rentalHasActiveFillPack(supabase, org?.id"));

  // 4. Fill pack entitlement.
  const start = new Date("2026-12-10T15:00:00Z");
  const end = fillPackEndsAt(start);
  ok("price $59, 30 days, extension $29, refund 7 days", FILL_PACK_PRICE_CENTS === 5900 && FILL_PACK_DAYS === 30 && FILL_PACK_EXTENSION_PRICE_CENTS === 2900 && FILL_PACK_REFUND_DAYS === 7);
  ok("ends 30 days after start", end.getTime() - start.getTime() === 30 * DAY);
  const row = { property_id: "p1", starts_at: start, ends_at: end, extended: false, refunded_at: null };
  ok("active on day 1", isFillPackActive(row, new Date(start.getTime() + DAY)));
  ok("not active before start", !isFillPackActive(row, new Date(start.getTime() - 1000)));
  ok("not active at day 30", !isFillPackActive(row, end));
  ok("refunded is not active", !isFillPackActive({ ...row, refunded_at: new Date() }, new Date(start.getTime() + DAY)));
  ok("bad dates are not active", !isFillPackActive({ ...row, ends_at: "x" }, new Date(start.getTime() + DAY)));
  ok("null is not active", !isFillPackActive(null));
  ok("free extension offered while running", canExtendFillPackFree(row, new Date(start.getTime() + 25 * DAY)));
  ok("free extension still offered at day 45", canExtendFillPackFree(row, new Date(start.getTime() + 45 * DAY)));
  ok("free extension gone after day 60", !canExtendFillPackFree(row, new Date(start.getTime() + 61 * DAY)));
  ok("free extension once", !canExtendFillPackFree({ ...row, extended: true }, new Date(start.getTime() + 25 * DAY)));
  ok("no extension after a refund", !canExtendFillPackFree({ ...row, refunded_at: new Date() }, new Date(start.getTime() + DAY)));
  ok("extension adds 30 days to the end while running", extendedFillPackEnd(row, new Date(start.getTime() + 25 * DAY)).getTime() === end.getTime() + 30 * DAY);
  const late = new Date(start.getTime() + 40 * DAY);
  ok("extension after it ended runs 30 days from now", extendedFillPackEnd(row, late).getTime() === late.getTime() + 30 * DAY);

  // Reads fail closed: a client whose query errors gives "no pack".
  const erroring = {
    from() {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      for (const k of ["select", "eq", "is", "gt", "order", "limit"]) q[k] = chain;
      (q as { then: unknown }).then = (res: (v: unknown) => unknown) => res({ data: null, error: { code: "42P01", message: "missing" } });
      return q;
    },
  };
  const throwing = { from() { throw new Error("boom"); } };
  ok("missing table reads as no pack", (await readActiveFillPackRentals(erroring as any, "org")).size === 0);
  ok("a throw reads as no pack", (await readActiveFillPackRentals(throwing as any, "org")).size === 0);
  ok("no org reads as no pack", (await readActiveFillPackRentals(erroring as any, null)).size === 0);
  ok("rentalHasActiveFillPack: error, throw, no rental all false", !(await rentalHasActiveFillPack(erroring as any, "org", "p1")) && !(await rentalHasActiveFillPack(throwing as any, "org", "p1")) && !(await rentalHasActiveFillPack(erroring as any, "org", null)));
  ok("applications: plan grants without a read", await canUseApplicationsForLead(throwing as any, { id: "org", plan: "starter" }, "l1"));
  ok("applications: Free with a read error is closed", !(await canUseApplicationsForLead(erroring as any, { id: "org", plan: "free" }, "l1")) && !(await canUseApplicationsForLead(throwing as any, { id: "org", plan: "free" }, "l1")));
  ok("applications: no org or lead is closed", !(await canUseApplicationsForLead(erroring as any, null, "l1")) && !(await canUseApplicationsForLead(erroring as any, { id: "org", plan: "free" }, null)));
  // A Free account whose lead sits on a packed rental: open.
  const packedClient = {
    from(table: string) {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      for (const k of ["select", "eq", "is", "gt", "order", "limit"]) q[k] = chain;
      q.maybeSingle = async () => ({ data: { property_id: "p1" }, error: null });
      (q as { then: unknown }).then = (res: (v: unknown) => unknown) =>
        res(table === "fill_packs"
          ? { data: [{ property_id: "p1", starts_at: new Date(Date.now() - DAY), ends_at: new Date(Date.now() + DAY), refunded_at: null }], error: null }
          : { data: null, error: null });
      return q;
    },
  };
  ok("applications: Free with an active pack on the renter's rental is open", await canUseApplicationsForLead(packedClient as any, { id: "org", plan: "free" }, "l1"));

  // 5. Refund window.
  const paid = new Date("2026-12-10T15:00:00Z");
  ok("refund: day 3, nothing live, no inquiry", fillPackRefundEligible({ paidAt: paid, now: new Date(paid.getTime() + 3 * DAY), anyAdLive: false, anyInquiry: false }));
  ok("refund: day 8 no", !fillPackRefundEligible({ paidAt: paid, now: new Date(paid.getTime() + 8 * DAY), anyAdLive: false, anyInquiry: false }));
  ok("refund: an ad went live no", !fillPackRefundEligible({ paidAt: paid, now: new Date(paid.getTime() + DAY), anyAdLive: true, anyInquiry: false }));
  ok("refund: a renter wrote in no", !fillPackRefundEligible({ paidAt: paid, now: new Date(paid.getTime() + DAY), anyAdLive: false, anyInquiry: true }));
  ok("refund: unknown counts against", !fillPackRefundEligible({ paidAt: paid, now: new Date(paid.getTime() + DAY), anyAdLive: null, anyInquiry: false }));
  ok("refund: already refunded no", !fillPackRefundEligible({ paidAt: paid, now: new Date(paid.getTime() + DAY), anyAdLive: false, anyInquiry: false, refundedAt: paid }));

  // 6. Stripe and the webhook follow the concierge pattern.
  const act = read("app/dashboard/billing/actions.ts");
  const buy = act.slice(act.indexOf("export async function startFillPackCheckout"));
  ok("checkout: one-time payment", buy.includes('mode: "payment"'));
  ok("checkout: kind fill_pack with org and rental", buy.includes('kind: "fill_pack", org_id: org.id, property_id: propertyId'));
  ok("checkout: owner only", buy.includes('requireCapability("manage_billing"'));
  ok("checkout: no sale before the table exists", buy.includes("fillPacksReady(supabase)"));
  ok("checkout: inline CA$59 unless the env price is set", buy.includes("unit_amount: FILL_PACK_PRICE_CENTS") && buy.includes('currency: "cad"'));
  ok("extension: only an unextended, unrefunded row", act.includes('.eq("extended", false)') && act.includes('.is("refunded_at", null)'));
  const hook = read("app/api/stripe/webhook/route.ts");
  ok("webhook routes kind fill_pack", hook.includes('session.metadata?.kind === "fill_pack"') && hook.includes("applyFillPack(admin, session)"));
  ok("webhook insert is idempotent on the PaymentIntent", hook.includes('onConflict: "stripe_payment_intent", ignoreDuplicates: true'));
  ok("charge.refunded ends the pack", hook.includes("applyFillPackRefund(admin, event.data.object as Stripe.Charge)") && hook.includes("refunded_at: now, ends_at: now"));
  ok("migration: table, unique PI, RLS read by org, service-role writes", mig.includes("create table if not exists public.fill_packs") && mig.includes("stripe_payment_intent  text unique") && mig.includes("enable row level security") && mig.includes("public.user_org_ids()") && mig.includes("grant select, insert, update on public.fill_packs to service_role") && !/grant[^;]*(insert|update)[^;]*to authenticated/.test(mig));
  ok("migration: Landlord caps raised 5 to 9, only raises", mig.includes("set rental_cap = 9") && mig.includes("plan = 'starter'") && mig.includes("rental_cap < 9"));
  ok("migration is additive: no drop table or delete", !/drop table|delete from|drop column/i.test(mig));

  // 7. Free cap: a packed rental does not count.
  const pa = read("app/dashboard/properties/actions.ts");
  ok("cap: packed rental passes and others drop packs", pa.includes("if (packed.has(propertyId)) return false;") && pa.includes("filter((r) => !packed.has(r.id))"));

  // 8. Pricing copy and anchors.
  ok("vacancy anchor maths: $2,400 a week is about $554", Math.round((2400 * 12) / 52) === 554 && PRICING_LINES.vacancy === "A vacant week on $2,400 rent costs about $554. The Fill pack is $59, once.");
  ok("increase anchor maths: 1.9% of $2,400 a year is about $550", Math.abs(2400 * 0.019 * 12 - 550) < 5 && PRICING_LINES.increase.includes("about $550 a year, every year after"));
  ok("Landlord anchor", PRICING_LINES.landlord === "Landlord: $290 a year for up to 9 rentals.");
  ok("chooser: two buttons", PRICING_CHOOSER.length === 2 && PRICING_CHOOSER[0].ask === "A second vacancy, or applications?" && PRICING_CHOOSER[1].ask === "Tenants in place?");
  const allCopy = [...Object.values(FILL_PACK_COPY).flat(), ...Object.values(PRICING_LINES), ...PRICING_CHOOSER.flatMap((c) => [c.ask, c.answer])].join(" ");
  ok("no em dashes in the new copy", !allCopy.includes("—"));
  // S884q (2026-12-22, owner: "Present three primary pricing options while
  // retaining access to additional relevant plans"): the plans page shows three
  // cards (Free, Landlord, Operator 25) and a row with the Fill pack and
  // Operator 75. The two-button chooser left this page and stays on Billing
  // (checked below). The need stays: the Fill pack, Landlord and Operator are
  // each on the page with an anchor other pages can link to.
  ok("plans page: Free/Landlord/Operator cards, Fill pack and Operator 75 kept", !plans.includes("PRICING_CHOOSER") && plans.includes('anchor: "fill-pack"') && plans.includes("name: FILL_PACK_COPY.name") && plans.includes("const g = TIERS.growth;") && plans.includes("const p = TIERS.portfolio;") && plans.includes('anchor: "landlord"') && plans.includes('anchor: "operator"'));
  ok("homepage: three prices from the price files, and a link to the rest", home.includes("TIERS.free.name") && home.includes("FILL_PACK_COPY.name") && home.includes("TIERS.starter.priceCents") && !home.includes("PRICING_CHOOSER") && !home.includes("TIERS.growth") && !home.includes("TIERS.portfolio") && !home.includes("yearlyCents") && /<Link href="\/pricing"[^>]*>\s*See all plans/.test(home));
  ok("homepage Fill pack price matches the price file", FILL_PACK_PRICE_CENTS === 5900 && home.includes('price: "CA$59"'));
  ok("homepage two months free is true", TIERS.starter.yearlyCents === TIERS.starter.priceCents * 10 && home.includes("Pay yearly and get two months free"));
  ok("plans page FAQ: day 30, Kijiji, refund", plans.includes("What happens at day 30 of a Fill pack?") && plans.includes("Who pays the Kijiji fee?") && plans.includes("Can I get my Fill pack money back?"));
  const bill = read("app/dashboard/billing/page.tsx");
  ok("billing page: chooser and Fill pack band", bill.includes("PRICING_CHOOSER.map") && bill.includes('id="fill-pack"'));

  console.log(`\ns868e pricing: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
