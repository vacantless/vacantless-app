// Unit tests for the Stripe webhook route. Run: npx tsx scripts/test-stripe-webhook.ts
import * as foundingPrice from "../lib/founding-price";
import { readFileSync } from "node:fs";
import { createContext, Script } from "node:vm";
import ts from "typescript";
import * as billing from "../lib/billing";
import { fillPackEndsAt } from "../lib/fill-pack";
import * as subscriptionPayments from "../lib/subscription-payments";
import * as stripeRentLedger from "../lib/stripe-rent-ledger";
import {
  isRentReconcileEvent,
  rentStatusFromEvent,
  shouldApplyRentStatus,
  subscriptionIdOfInvoice,
} from "../lib/stripe-connect";

let passed = 0;
let failed = 0;
// S855b: what the route asked the payment writer to save.
const savedPayments: Array<Record<string, unknown>> = [];
const savedRefunds: Array<Record<string, unknown>> = [];
let paymentSaveError: string | null = null;

function ok(name: string, cond: boolean) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  \u2717 ${name}`);
  }
}

type OrgRow = {
  id: string;
  plan?: string | null;
  subscription_status?: string | null;
  stripe_subscription_id?: string | null;
  stripe_customer_id?: string | null;
  current_period_end?: string | null;
  [key: string]: unknown;
};

type FakeDb = {
  organizations: Map<string, OrgRow>;
  /** S868e: Fill pack rows (applyFillPack / applyFillPackRefund). */
  fillPacks?: Array<Record<string, unknown>>;
  updates: Array<{
    table: string;
    values: Record<string, unknown>;
    column: string;
    value: unknown;
  }>;
};

class FakeQuery {
  private selected: string | null = null;
  private updateValues: Record<string, unknown> | null = null;
  private filters: Array<{ column: string; value: unknown }> = [];

  constructor(
    private readonly table: string,
    private readonly db: FakeDb,
  ) {}

  select(columns: string) {
    this.selected = columns;
    if (this.table === "fill_packs" && this.updateValues) return this.fillPackSelect();
    return this;
  }

  update(values: Record<string, unknown>) {
    this.updateValues = values;
    return this;
  }

  // S868e: fill_packs is a chainable builder (update().eq().is().select()).
  private nulls: string[] = [];
  is(column: string, value: null) {
    if (value === null) this.nulls.push(column);
    return this;
  }
  upsert(values: Record<string, unknown>, opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    const rows = (this.db.fillPacks ??= []);
    if (this.table === "fill_packs") {
      const key = opts?.onConflict ?? "id";
      if (!rows.some((r) => r[key] === values[key])) rows.push({ ...values, refunded_at: null });
    }
    return Promise.resolve({ error: null });
  }
  private fillPackSelect() {
    const rows = (this.db.fillPacks ?? []).filter(
      (r) => this.filters.every((f) => r[f.column] === f.value) && this.nulls.every((c) => r[c] == null),
    );
    if (this.updateValues) rows.forEach((r) => Object.assign(r, this.updateValues));
    return Promise.resolve({ data: rows.map((r) => ({ id: r.stripe_payment_intent })), error: null });
  }

  eq(column: string, value: unknown) {
    this.filters.push({ column, value });
    if (this.table === "fill_packs") return this;
    if (!this.updateValues) return this;

    const rows = this.matchRows();
    rows.forEach((row) => Object.assign(row, this.updateValues));
    this.db.updates.push({
      table: this.table,
      values: { ...this.updateValues },
      column,
      value,
    });
    return Promise.resolve({ data: rows, error: null });
  }

  maybeSingle() {
    const row = this.matchRows()[0];
    return Promise.resolve({ data: row ? this.project(row) : null, error: null });
  }

  limit(n: number) {
    return Promise.resolve({
      data: this.matchRows()
        .slice(0, n)
        .map((row) => this.project(row)),
      error: null,
    });
  }

  private matchRows(): OrgRow[] {
    if (this.table !== "organizations") return [];
    let rows = Array.from(this.db.organizations.values());
    for (const filter of this.filters) {
      rows = rows.filter((row) => row[filter.column] === filter.value);
    }
    return rows;
  }

  private project(row: OrgRow): Record<string, unknown> {
    if (!this.selected || this.selected === "*") return { ...row };
    return this.selected.split(",").reduce<Record<string, unknown>>((out, column) => {
      const key = column.trim();
      out[key] = row[key];
      return out;
    }, {});
  }
}

function createFakeAdmin(initialOrgs: OrgRow[]) {
  const db: FakeDb = {
    organizations: new Map(initialOrgs.map((org) => [org.id, { ...org }])),
    updates: [],
  };
  return {
    db,
    admin: {
      from(table: string) {
        return new FakeQuery(table, db);
      },
    },
  };
}

type FakeEvent = {
  type: string;
  account?: string;
  data: { object: unknown };
};

function activeSubscription(
  id: string,
  orgId: string,
  priceId: string,
  status = "active",
) {
  return {
    id,
    status,
    customer: "cus_123",
    metadata: { org_id: orgId },
    items: {
      data: [
        {
          price: { id: priceId },
          current_period_end: 1784137920,
        },
      ],
    },
  };
}

function createStripe(event: FakeEvent, subscriptions: Record<string, unknown>) {
  const retrieved: string[] = [];
  return {
    retrieved,
    stripe: {
      webhooks: {
        constructEvent() {
          return event;
        },
      },
      subscriptions: {
        async retrieve(subId: string) {
          retrieved.push(subId);
          const sub = subscriptions[subId];
          if (!sub) throw new Error(`missing test subscription ${subId}`);
          return sub;
        },
      },
    },
  };
}

type RouteExports = {
  POST: (req: {
    text: () => Promise<string>;
    headers: { get: (name: string) => string | null };
  }) => Promise<Response>;
};

function loadRoute(event: FakeEvent, admin: unknown, subscriptions: Record<string, unknown>) {
  const { stripe, retrieved } = createStripe(event, subscriptions);
  const source = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: "app/api/stripe/webhook/route.ts",
  }).outputText;

  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };
  const sandbox = createContext({
    Buffer,
    Response,
    clearTimeout,
    console,
    exports: exportsObj,
    module: moduleObj,
    process,
    require(id: string) {
      if (id === "next/server") {
        return {
          NextResponse: {
            json(data: unknown, init?: ResponseInit) {
              return new Response(JSON.stringify(data), {
                status: init?.status ?? 200,
                headers: { "content-type": "application/json" },
              });
            },
          },
        };
      }
      if (id === "@/lib/stripe") {
        return {
          getStripe: () => stripe,
          priceMap: () => ({ price_growth: "growth", price_premium: "premium" }),
          postingAddonPriceId: () => process.env.STRIPE_PRICE_POSTING_ADDON || null,
          // S779: the webhook reads every Posting price and the door-band extras.
          postingAddonPriceIds: () => (process.env.STRIPE_PRICE_POSTING_ADDON ? [process.env.STRIPE_PRICE_POSTING_ADDON] : []),
          extraRentalPriceIds: () => [],
          // price_growth plays the grandfathered CA$99 Growth (no rental limit).
          isLegacyGrowthPrice: (id: string | null | undefined) => id === "price_growth",
        };
      }
      if (id === "@/lib/supabase/admin") {
        return { createAdminClient: () => admin };
      }
      if (id === "@/lib/founding-price") {
        return foundingPrice;
      }
      if (id === "@/lib/billing") {
        return billing;
      }
      if (id === "@/lib/referral-credit-server") {
        // S747: the route grants referral credit on a paid invoice (S746b).
        // Its own suite (test-referral-credit) covers it; here it is a no-op.
        return {
          grantReferralCredit: async () => ({ granted: false, reason: "no_referral" }),
        };
      }
      if (id === "@/lib/subscription-payments") {
        return subscriptionPayments;
      }
      if (id === "@/lib/subscription-payments-server") {
        // S855b: the writer itself is two plain queries; here we keep what was asked.
        return {
          recordSubscriptionPayment: async (_a: unknown, row: Record<string, unknown>) => {
            if (paymentSaveError) return { ok: false, error: paymentSaveError };
            savedPayments.push(row);
            return { ok: true };
          },
          recordSubscriptionRefund: async (_a: unknown, refund: Record<string, unknown>) => {
            savedRefunds.push(refund);
            return { matched: true };
          },
        };
      }
      if (id === "@/lib/stripe-rent-ledger") {
        // S878c: pure; the ledger row itself has its own suite (test-s878c-stripe-rent-ledger).
        return stripeRentLedger;
      }
      if (id === "@/lib/fill-pack") {
        return { fillPackEndsAt };
      }
      if (id === "@/lib/stripe-event-claim") {
        // S748c: the once-per-event claim has its own suite
        // (test-s748-stripe-event-claim); here every event is new.
        return {
          claimStripeEvent: async () => "new",
          releaseStripeEvent: async () => undefined,
        };
      }
      if (id === "@/lib/nsf-charge-server") {
        // S835c: recording the fee has its own checks (test-s835c-nsf-charges).
        return { recordStripeNsf: async () => ({ recorded: false }) };
      }
      if (id === "@/lib/rent-failed-notify") {
        // S835b: the owners' failed-rent email has its own checks
        // (test-stripe-rent-stop); here it sends nothing.
        return { notifyRentPaymentFailed: async () => ({ sent: 0 }) };
      }
      if (id === "@/lib/stripe-connect") {
        return {
          isRentReconcileEvent,
          rentStatusFromEvent,
          shouldApplyRentStatus,
          subscriptionIdOfInvoice,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    setTimeout,
  });
  new Script(compiled, { filename: "app/api/stripe/webhook/route.ts" }).runInContext(sandbox);
  return { route: moduleObj.exports as RouteExports, retrieved };
}

async function postEvent(
  event: FakeEvent,
  admin: unknown,
  subscriptions: Record<string, unknown> = {},
) {
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  const { route, retrieved } = loadRoute(event, admin, subscriptions);
  const response = await route.POST({
    text: async () => JSON.stringify(event),
    headers: { get: (name: string) => (name.toLowerCase() === "stripe-signature" ? "sig" : null) },
  });
  const body = (await response.json()) as { ok?: boolean; type?: string };
  return { body, response, retrieved };
}

async function run() {
  {
    const { admin, db } = createFakeAdmin([
      {
        id: "org_growth",
        plan: "free",
        subscription_status: "incomplete",
        stripe_subscription_id: "sub_growth",
      },
    ]);
    const { body, response, retrieved } = await postEvent(
      {
        type: "invoice.paid",
        data: { object: { id: "in_growth", subscription: "sub_growth" } },
      },
      admin,
      {
        sub_growth: activeSubscription("sub_growth", "org_growth", "price_growth"),
      },
    );
    const org = db.organizations.get("org_growth");
    ok(
      "invoice.paid retrieves the subscription and promotes incomplete Growth org to active",
      response.status === 200 &&
        body.ok === true &&
        retrieved.join(",") === "sub_growth" &&
        org?.subscription_status === "active" &&
        org?.plan === "growth",
    );
  }

  {
    const { admin, db } = createFakeAdmin([
      {
        id: "org_premium",
        plan: "free",
        subscription_status: "incomplete",
        stripe_subscription_id: "sub_premium",
      },
    ]);
    const { retrieved } = await postEvent(
      {
        type: "invoice.payment_succeeded",
        data: {
          object: {
            id: "in_premium",
            parent: { subscription_details: { subscription: "sub_premium" } },
          },
        },
      },
      admin,
      {
        sub_premium: activeSubscription("sub_premium", "org_premium", "price_premium"),
      },
    );
    const org = db.organizations.get("org_premium");
    ok(
      "invoice.payment_succeeded uses the parent subscription shape and promotes Premium org",
      retrieved.join(",") === "sub_premium" &&
        org?.subscription_status === "active" &&
        org?.plan === "premium",
    );
  }

  {
    const { admin, db } = createFakeAdmin([
      {
        id: "org_deposit",
        plan: "pilot",
        subscription_status: null,
        stripe_subscription_id: null,
      },
    ]);
    const { body, response, retrieved } = await postEvent(
      {
        type: "invoice.paid",
        data: { object: { id: "in_one_time" } },
      },
      admin,
    );
    const org = db.organizations.get("org_deposit");
    ok(
      "invoice.paid with no subscription is a no-op for one-time/deposit-style invoices",
      response.status === 200 &&
        body.ok === true &&
        retrieved.length === 0 &&
        db.updates.length === 0 &&
        org?.plan === "pilot",
    );
  }

  {
    const { admin, db } = createFakeAdmin([
      {
        id: "org_active",
        plan: "growth",
        subscription_status: "active",
        stripe_subscription_id: "sub_active",
      },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: {
          object: activeSubscription("sub_active", "org_active", "price_growth", "incomplete"),
        },
      },
      admin,
    );
    const org = db.organizations.get("org_active");
    ok(
      "stale incomplete subscription event still does not downgrade an active org",
      org?.subscription_status === "active",
    );
  }
}

async function runS712() {
  // S712: an incomplete first payment must NOT grant Growth.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_inc", plan: "free", subscription_status: null, stripe_subscription_id: null, sms_enabled: false },
    ]);
    await postEvent(
      {
        type: "customer.subscription.created",
        data: { object: activeSubscription("sub_inc", "org_inc", "price_growth", "incomplete") },
      },
      admin,
    );
    const org = db.organizations.get("org_inc");
    ok(
      "S712: incomplete new subscription leaves a free org on free with texts off",
      org?.plan === "free" && org?.subscription_status === "incomplete" && org?.sms_enabled === false,
    );
  }
  // S712: subscription.updated active -> Growth AND texts on (not only checkout).
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_up", plan: "free", subscription_status: "incomplete", stripe_subscription_id: "sub_up", sms_enabled: false },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: { object: activeSubscription("sub_up", "org_up", "price_growth", "active") },
      },
      admin,
    );
    const org = db.organizations.get("org_up");
    ok("S712: subscription.updated active grants Growth", org?.plan === "growth");
    ok("S712: moving onto Growth switches texts on", org?.sms_enabled === true);
  }
  // S712: a renewal on Growth never re-enables texts the owner turned off.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_ren", plan: "growth", subscription_status: "active", stripe_subscription_id: "sub_ren", sms_enabled: false },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: { object: activeSubscription("sub_ren", "org_ren", "price_growth", "active") },
      },
      admin,
    );
    const org = db.organizations.get("org_ren");
    ok("S712: Growth renewal keeps texts off when the owner turned them off", org?.sms_enabled === false && org?.plan === "growth");
  }
  // S712: unpaid drops a paying org to free.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_unpaid", plan: "growth", subscription_status: "past_due", stripe_subscription_id: "sub_unpaid" },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: { object: activeSubscription("sub_unpaid", "org_unpaid", "price_growth", "unpaid") },
      },
      admin,
    );
    const org = db.organizations.get("org_unpaid");
    ok("S712: unpaid subscription moves a Growth org to free", org?.plan === "free" && org?.subscription_status === "unpaid");
  }
  // S712: past_due keeps Growth (grace window).
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_pd", plan: "growth", subscription_status: "active", stripe_subscription_id: "sub_pd" },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: { object: activeSubscription("sub_pd", "org_pd", "price_growth", "past_due") },
      },
      admin,
    );
    const org = db.organizations.get("org_pd");
    ok("S712: past_due keeps Growth", org?.plan === "growth" && org?.subscription_status === "past_due");
  }
}

// S713: the Posting add-on rides on the Growth subscription as a 2nd item.
function subWithItems(
  id: string,
  orgId: string,
  items: Array<{ id: string; price: string }>,
  status = "active",
) {
  return {
    id,
    status,
    customer: "cus_123",
    metadata: { org_id: orgId },
    items: {
      data: items.map((it) => ({ id: it.id, price: { id: it.price }, current_period_end: 1784137920 })),
    },
  };
}

async function runS713() {
  process.env.STRIPE_PRICE_POSTING_ADDON = "price_addon";
  // Checkout with Growth + Posting, add-on item listed FIRST.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_both", plan: "free", subscription_status: null, stripe_subscription_id: null, posting_addon_active: false, posting_addon_subscription_item_id: null },
    ]);
    await postEvent(
      {
        type: "customer.subscription.created",
        data: {
          object: subWithItems("sub_both", "org_both", [
            { id: "si_addon", price: "price_addon" },
            { id: "si_growth", price: "price_growth" },
          ]),
        },
      },
      admin,
    );
    const org = db.organizations.get("org_both");
    ok("S713: Growth is found even when the add-on item is first", org?.plan === "growth");
    ok(
      "S713: active sub with the add-on item turns Posting on and stores the item",
      org?.posting_addon_active === true && org?.posting_addon_subscription_item_id === "si_addon",
    );
  }
  // Item removed -> off.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_rm", plan: "growth", subscription_status: "active", stripe_subscription_id: "sub_rm", posting_addon_active: true, posting_addon_subscription_item_id: "si_addon" },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: { object: subWithItems("sub_rm", "org_rm", [{ id: "si_growth", price: "price_growth" }]) },
      },
      admin,
    );
    const org = db.organizations.get("org_rm");
    ok(
      "S713: removing the add-on item turns Posting off, Growth stays",
      org?.posting_addon_active === false && org?.posting_addon_subscription_item_id === null && org?.plan === "growth",
    );
  }
  // Grandfathered (Agile): flag on, no item. A plain Growth renewal leaves it on.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_gf", plan: "growth", subscription_status: "active", stripe_subscription_id: "sub_gf", posting_addon_active: true, posting_addon_subscription_item_id: null },
    ]);
    await postEvent(
      {
        type: "invoice.paid",
        data: { object: { id: "in_gf", subscription: "sub_gf" } },
      },
      admin,
      { sub_gf: subWithItems("sub_gf", "org_gf", [{ id: "si_growth", price: "price_growth" }]) },
    );
    const org = db.organizations.get("org_gf");
    ok("S713: grandfathered Posting survives a Growth renewal", org?.posting_addon_active === true && org?.plan === "growth");
  }
  // Deleted sub with a bought add-on -> off.
  {
    const { admin, db } = createFakeAdmin([
      { id: "org_del", plan: "growth", subscription_status: "active", stripe_subscription_id: "sub_del", posting_addon_active: true, posting_addon_subscription_item_id: "si_addon" },
    ]);
    await postEvent(
      {
        type: "customer.subscription.deleted",
        data: {
          object: subWithItems("sub_del", "org_del", [
            { id: "si_growth", price: "price_growth" },
            { id: "si_addon", price: "price_addon" },
          ], "canceled"),
        },
      },
      admin,
    );
    const org = db.organizations.get("org_del");
    ok("S713: deleted subscription turns a bought add-on off", org?.posting_addon_active === false && org?.plan === "free");
  }
  // Price env unset -> the add-on columns are never touched.
  {
    delete process.env.STRIPE_PRICE_POSTING_ADDON;
    const { admin, db } = createFakeAdmin([
      { id: "org_noenv", plan: "growth", subscription_status: "active", stripe_subscription_id: "sub_noenv", posting_addon_active: true, posting_addon_subscription_item_id: "si_addon" },
    ]);
    await postEvent(
      {
        type: "customer.subscription.updated",
        data: { object: subWithItems("sub_noenv", "org_noenv", [{ id: "si_growth", price: "price_growth" }]) },
      },
      admin,
    );
    const org = db.organizations.get("org_noenv");
    ok(
      "S713: no add-on price set leaves the add-on columns alone",
      org?.posting_addon_active === true && !db.updates.some((u) => "posting_addon_active" in u.values),
    );
  }
}

function runS797() {
  const src = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
  ok("S797b: connected-account bank authorization updates the mandate", src.includes("reconcileMandate(admin, stripe, event)") && src.includes("stripe_setup_session_id\", session.id"));
  ok("S797b: mandate reconcile reads the session on the connected account", src.includes("stripeAccount: event.account"));
}

async function runS855b() {
  savedPayments.length = 0;
  savedRefunds.length = 0;
  paymentSaveError = null;
  {
    const { admin } = createFakeAdmin([{ id: "org_pay", plan: "free", subscription_status: "incomplete", stripe_subscription_id: "sub_pay" }]);
    const { response } = await postEvent(
      {
        type: "invoice.paid",
        data: {
          object: {
            id: "in_pay",
            subscription: "sub_pay",
            amount_paid: 7900,
            currency: "cad",
            payment_intent: "pi_pay",
            status_transitions: { paid_at: 1796000000 },
          },
        },
      },
      admin,
      { sub_pay: activeSubscription("sub_pay", "org_pay", "price_growth") },
    );
    const row = savedPayments[0];
    ok("S855b: invoice.paid saves the payment for the paying org", response.status === 200 && savedPayments.length === 1 && row?.organization_id === "org_pay" && row?.stripe_invoice_id === "in_pay");
    ok("S855b: the saved payment has the amount, intent and the plan after the update", row?.amount_paid_cents === 7900 && row?.stripe_payment_intent_id === "pi_pay" && row?.plan === "growth");
  }
  {
    paymentSaveError = "boom";
    const { admin } = createFakeAdmin([{ id: "org_fail", plan: "free", stripe_subscription_id: "sub_fail" }]);
    const { response } = await postEvent(
      { type: "invoice.paid", data: { object: { id: "in_fail", subscription: "sub_fail", amount_paid: 7900, payment_intent: "pi_f" } } },
      admin,
      { sub_fail: activeSubscription("sub_fail", "org_fail", "price_growth") },
    );
    ok("S855b: a failed payment save answers 500 so Stripe retries", response.status === 500);
    paymentSaveError = null;
  }
  {
    const { admin } = createFakeAdmin([]);
    const { response } = await postEvent(
      { type: "charge.refunded", data: { object: { id: "ch_1", payment_intent: "pi_pay", amount: 7900, amount_refunded: 7900, refunded: true } } },
      admin,
    );
    ok("S855b: charge.refunded records the refund against the payment intent", response.status === 200 && savedRefunds.length === 1 && savedRefunds[0]?.paymentIntentId === "pi_pay" && savedRefunds[0]?.refundedCents === 7900);
  }
}

// S868e: a paid Fill pack writes one row; a retry writes nothing more; a full
// refund ends it; a refund of some other charge leaves it alone.
async function runS868e() {
  const { admin, db } = createFakeAdmin([{ id: "org_fp", plan: "free" }]);
  const session = {
    id: "cs_fp",
    mode: "payment",
    payment_status: "paid",
    payment_intent: "pi_fp",
    amount_total: 5900,
    client_reference_id: "org_fp",
    metadata: { kind: "fill_pack", org_id: "org_fp", property_id: "prop_1" },
  };
  const first = await postEvent({ type: "checkout.session.completed", data: { object: session } }, admin);
  await postEvent({ type: "checkout.session.completed", data: { object: session } }, admin);
  const rows = db.fillPacks ?? [];
  ok("S868e: fill_pack checkout writes one row", first.response.status === 200 && rows.length === 1);
  const row = rows[0] ?? {};
  ok(
    "S868e: the row has the org, rental, amount and 30 days",
    row.organization_id === "org_fp" &&
      row.property_id === "prop_1" &&
      row.amount_cents === 5900 &&
      new Date(String(row.ends_at)).getTime() - new Date(String(row.starts_at)).getTime() === 30 * 24 * 3600 * 1000,
  );
  ok("S868e: a fill_pack checkout is not read as a subscription", first.retrieved.length === 0 && db.organizations.get("org_fp")?.plan === "free");
  await postEvent({ type: "charge.refunded", data: { object: { id: "ch_x", payment_intent: "pi_other", amount: 100, amount_refunded: 100, refunded: true } } }, admin);
  ok("S868e: another charge's refund leaves the pack", rows[0]?.refunded_at == null);
  await postEvent({ type: "charge.refunded", data: { object: { id: "ch_fp", payment_intent: "pi_fp", amount: 5900, amount_refunded: 2000, refunded: false } } }, admin);
  ok("S868e: a partial refund leaves the pack", rows[0]?.refunded_at == null);
  const refunded = await postEvent({ type: "charge.refunded", data: { object: { id: "ch_fp", payment_intent: "pi_fp", amount: 5900, amount_refunded: 5900, refunded: true } } }, admin);
  ok("S868e: a full refund ends the pack", refunded.response.status === 200 && rows[0]?.refunded_at != null && rows[0]?.ends_at === rows[0]?.refunded_at);
}

run().then(runS868e).then(runS855b).then(runS797).then(runS712).then(runS713).then(() => {
  console.log(`\nstripe-webhook: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
});
