// S881p: Free gets e-transfer rent recorded by itself for one lease.
// Run: npx tsx scripts/test-s881p-free-etransfer.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TIERS, canUseCaptureEmailIn, canUseEtransferRent, etransferAutoLeaseLimit, etransferLeaseIncluded } from "../lib/billing";

assert.equal(canUseEtransferRent("free"), true);
assert.equal(canUseEtransferRent(null), true);
assert.equal(canUseCaptureEmailIn("free"), false, "photos and receipts still need a paid plan");
assert.equal(etransferAutoLeaseLimit("free"), 1);
assert.equal(etransferAutoLeaseLimit("starter"), null);
assert.equal(etransferAutoLeaseLimit("growth"), null);

const leases = [
  { id: "b", created_at: "2026-06-01T00:00:00Z" },
  { id: "a", created_at: "2026-03-01T00:00:00Z" },
  { id: "c", created_at: "2026-09-01T00:00:00Z" },
];
// Free: the lease the account has had longest, and it stays that one as leases are added.
assert.equal(etransferLeaseIncluded("free", "a", leases), true);
assert.equal(etransferLeaseIncluded("free", "b", leases), false);
assert.equal(etransferLeaseIncluded("free", "a", [...leases, { id: "d", created_at: "2027-01-01T00:00:00Z" }]), true);
assert.equal(etransferLeaseIncluded("free", "x", []), false);
// A paid plan: every lease.
for (const id of ["a", "b", "c"]) assert.equal(etransferLeaseIncluded("starter", id, leases), true);

assert.ok(TIERS.free.features.some((f) => /e-Transfer emails, for one lease/.test(f)));

const route = readFileSync("app/api/inbound/asset/route.ts", "utf8");
assert.match(route, /if \(!canUseEtransferRent\(orgPlan\)\) \{/);
// The attachment path stays behind the paid gate, after the e-Transfer block.
const eBlock = route.indexOf("handled: \"captured_etransfer\"");
const gate = route.indexOf("if (orgId && !canUseCaptureEmailIn(orgPlan)) {");
const attach = route.indexOf("const decision = decideIngest({");
assert.ok(eBlock > 0 && gate > eBlock && attach > gate, "e-Transfer first, then the plan gate, then attachments");
assert.match(route, /decision\.post && etransferLeaseIncluded\(plan, decision\.tenancyId,/);
assert.match(readFileSync("app/dashboard/captures/actions.ts", "utf8"), /canUseEtransferRent\(org\.plan\)/);
// Gate J: a held notice can be recorded as rent, or set aside, on every plan
// (so it is never left open and recorded twice). Filing one as an expense is still paid.
const exp = readFileSync("app/dashboard/expenses/actions.ts", "utf8");
assert.match(exp, /use === "rent" \? canUseEtransferRent\(org\.plan\) : canUseCaptureEmailIn\(org\.plan\)/);
for (const fn of ["confirmEtransferRent", "dismissEtransferCapture"]) {
  const at = exp.indexOf(`export async function ${fn}(`);
  assert.match(exp.slice(at, at + 400), /gateEtransferCapture\("rent"\)/, fn);
}
const expAt = exp.indexOf("export async function confirmEtransferExpense(");
assert.match(exp.slice(expAt, expAt + 400), /gateEtransferCapture\(\)/);
assert.match(readFileSync("app/dashboard/expenses/page.tsx", "utf8"), /const emailCaptureAllowed = canUseEtransferRent\(org\.plan\)/);
console.log("PASS test-s881p-free-etransfer");
