// S855b: subscription payments saved for the sales partner payout (0342).
// Run: npx tsx scripts/test-subscription-payments.ts
import { readFileSync } from "node:fs";
import {
  paidMonthNumbers,
  paymentIntentOfInvoice,
  postingAddonCentsOfInvoice,
  refundFromCharge,
  subscriptionPaymentFromInvoice,
} from "../lib/subscription-payments";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.log("FAIL", name, extra ?? "");
  }
}

// Payment intent, both API shapes.
ok("old API payment_intent string", paymentIntentOfInvoice({ payment_intent: "pi_1" }) === "pi_1");
ok("old API payment_intent object", paymentIntentOfInvoice({ payment_intent: { id: "pi_2" } }) === "pi_2");
ok(
  "new API payments: paid entry wins",
  paymentIntentOfInvoice({
    payments: { data: [{ status: "open", payment: { payment_intent: "pi_open" } }, { status: "paid", payment: { payment_intent: { id: "pi_paid" } } }] },
  }) === "pi_paid",
);
ok("none", paymentIntentOfInvoice({}) === null && paymentIntentOfInvoice(null) === null);

// Add-on part.
const lines = {
  data: [
    { amount: 7900, price: { id: "price_growth" } },
    { amount: 4900, pricing: { price_details: { price: "price_addon" } } },
  ],
};
ok("add-on line counted (new shape)", postingAddonCentsOfInvoice({ amount_paid: 12800, lines }, ["price_addon"]) === 4900);
ok("add-on never more than paid", postingAddonCentsOfInvoice({ amount_paid: 1000, lines }, ["price_addon"]) === 1000);
ok("no add-on prices set", postingAddonCentsOfInvoice({ amount_paid: 12800, lines }, []) === 0);
ok("old shape price.id", postingAddonCentsOfInvoice({ amount_paid: 4900, lines: { data: [{ amount: 4900, price: { id: "price_addon" } }] } }, ["price_addon"]) === 4900);

// Row.
const inv = {
  id: "in_1",
  parent: { subscription_details: { subscription: "sub_1" } },
  amount_paid: 12800,
  currency: "CAD",
  billing_reason: "subscription_cycle",
  status_transitions: { paid_at: 1796000000 },
  created: 1795990000,
  payment_intent: "pi_9",
  lines,
};
const row = subscriptionPaymentFromInvoice({ invoice: inv, orgId: "org_1", plan: "growth", interval: "month", addonPriceIds: ["price_addon"] });
ok("row made", !!row);
ok("row fields", !!row && row.stripe_invoice_id === "in_1" && row.stripe_subscription_id === "sub_1" && row.stripe_payment_intent_id === "pi_9");
ok("row money", !!row && row.amount_paid_cents === 12800 && row.posting_addon_cents === 4900 && row.currency === "cad");
ok("row paid_at from paid_at", !!row && row.paid_at === new Date(1796000000 * 1000).toISOString());
ok("row plan and interval", !!row && row.plan === "growth" && row.billing_interval === "month" && row.billing_reason === "subscription_cycle");
ok("paid_at falls back to created", subscriptionPaymentFromInvoice({ invoice: { ...inv, status_transitions: null }, orgId: "o" })?.paid_at === new Date(1795990000 * 1000).toISOString());
ok("no subscription: no row", subscriptionPaymentFromInvoice({ invoice: { id: "in_2", amount_paid: 100 }, orgId: "o" }) === null);
ok("no amount: no row", subscriptionPaymentFromInvoice({ invoice: { id: "in_3", subscription: "sub", amount_paid: null }, orgId: "o" }) === null);
ok("no org: no row", subscriptionPaymentFromInvoice({ invoice: inv, orgId: "" }) === null);
ok("zero invoice saved as 0", subscriptionPaymentFromInvoice({ invoice: { ...inv, amount_paid: 0 }, orgId: "o" })?.amount_paid_cents === 0);

// Refunds.
ok("refund amount", JSON.stringify(refundFromCharge({ payment_intent: "pi_9", amount_refunded: 7900 })) === JSON.stringify({ paymentIntentId: "pi_9", refundedCents: 7900 }));
ok("refunded flag uses amount", refundFromCharge({ payment_intent: { id: "pi_9" }, refunded: true, amount: 12800 })?.refundedCents === 12800);
ok("no intent: nothing", refundFromCharge({ amount_refunded: 100 }) === null);
ok("nothing refunded: nothing", refundFromCharge({ payment_intent: "pi", amount_refunded: 0 }) === null);

// Month numbers.
const nums = paidMonthNumbers([
  { stripe_invoice_id: "c", amount_paid_cents: 7900, paid_at: "2027-03-01T00:00:00.000Z" },
  { stripe_invoice_id: "a", amount_paid_cents: 7900, paid_at: "2027-01-01T00:00:00.000Z" },
  { stripe_invoice_id: "z", amount_paid_cents: 0, paid_at: "2027-01-15T00:00:00.000Z" },
  { stripe_invoice_id: "b", amount_paid_cents: 7900, paid_at: "2027-02-01T00:00:00.000Z" },
]);
ok("months numbered in order", nums.get("a") === 1 && nums.get("b") === 2 && nums.get("c") === 3);
ok("zero invoice not a paid month", !nums.has("z"));

// Wiring.
const mig = readFileSync("supabase/migrations/0342_subscription_payments.sql", "utf8");
ok("0342 has no drop", !/\bdrop\b/i.test(mig));
ok("0342 enables RLS and gives people nothing", /enable row level security/.test(mig) && /revoke all on public\.subscription_payments from anon, authenticated/.test(mig) && !/create policy/i.test(mig));
ok("0342 lets the server role write", /grant select, insert, update on public\.subscription_payments to service_role/.test(mig));
ok("0342 one row per invoice", /stripe_invoice_id\s+text not null unique/.test(mig));
const hook = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
ok("webhook saves on invoice.paid after the plan is applied", hook.includes("await saveSubscriptionPayment(stripe, admin, invoice, sub, applied.orgId)"));
ok("webhook fails the event when the save fails", hook.includes("save_failed:subscription_payment:"));
ok("webhook records refunds", hook.includes("recordSubscriptionRefund(admin, refund)"));
ok("webhook passes add-on prices", hook.includes("addonPriceIds: postingAddonPriceIds()"));
const server = readFileSync("lib/subscription-payments-server.ts", "utf8");
ok("save is idempotent on the invoice", server.includes('onConflict: "stripe_invoice_id", ignoreDuplicates: true'));

console.log(`test-subscription-payments: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
