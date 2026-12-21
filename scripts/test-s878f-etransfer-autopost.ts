// S878f: a forwarded e-transfer marks rent paid by itself only when sure.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decideAutopost, namesMatch, nameWords, periodMonthFor } from "../lib/etransfer-autopost";

assert.deepEqual(nameWords("JOSÉ  O'Brien-Diaz"), ["jose", "o", "brien", "diaz"]);
assert.equal(namesMatch("JOHN A SMITH", "John Smith"), true);
assert.equal(namesMatch("J SMITH", "John Smith"), true);
assert.equal(namesMatch("John Smith", "J. Smith"), true);
assert.equal(namesMatch("Jane Smith", "John Smith"), false, "a different first name is a different person");
assert.equal(namesMatch("Smith", "John Smith"), false, "one word is not enough");
assert.equal(namesMatch("ACME PROPERTY INC", "John Smith"), false);
assert.equal(namesMatch("Ava Lee", "Ava Leeson"), false);

assert.equal(periodMonthFor("2026-12-28"), "2027-01-01", "late December pays January");
assert.equal(periodMonthFor("2027-01-02"), "2027-01-01");
assert.equal(periodMonthFor("2027-01-19"), "2027-01-01");
assert.equal(periodMonthFor("2027-01-20"), "2027-02-01");

const ten = [
  { tenancyId: "t1", rentCents: 145000, tenantNames: ["Ava Lee", "Sam Lee"] },
  { tenancyId: "t2", rentCents: 210000, tenantNames: ["John Smith"] },
  { tenancyId: "t3", rentCents: 180000, tenantNames: ["Mary Smith"] },
];
const base = { direction: "received", amountCents: 145000, txnDate: "2026-12-30" };

assert.deepEqual(decideAutopost({ ...base, counterpartyName: "AVA LEE" }, ten), {
  post: true,
  tenancyId: "t1",
  periodMonth: "2027-01-01",
  reason: "name_match",
});
assert.equal(decideAutopost({ ...base, counterpartyName: "J SMITH", amountCents: 210000 }, ten).post, true, "J Smith: only John matches J");
assert.deepEqual(decideAutopost({ ...base, counterpartyName: "Ava Lee", direction: "sent" }, ten), { post: false, reason: "not_received" });
assert.deepEqual(decideAutopost({ ...base, counterpartyName: "Unknown Person" }, ten), { post: false, reason: "no_name_match" });
assert.deepEqual(decideAutopost({ ...base, counterpartyName: "Ava Lee", amountCents: 500000 }, ten), { post: false, reason: "amount_out_of_range" });
assert.equal(decideAutopost({ ...base, counterpartyName: "Ava Lee", amountCents: 50000 }, ten).post, true, "a part payment is still rent");
const twoAvas = [...ten, { tenancyId: "t4", rentCents: 100000, tenantNames: ["Ava Lee"] }];
assert.deepEqual(decideAutopost({ ...base, counterpartyName: "Ava Lee" }, twoAvas), { post: false, reason: "several_matches" });

const route = readFileSync("app/api/inbound/asset/route.ts", "utf8");
assert.match(route, /tenants\(name\)/);
assert.match(route, /if \(placement\.post\) await autopostEtransferRent/);
assert.match(route, /\.eq\("status", "pending"\)\s*\.select\("id"\)\s*\.maybeSingle\(\);\s*if \(!claimed\) return;/);
assert.match(readFileSync("supabase/migrations/0371_rent_payments_etransfer.sql", "utf8"), /'etransfer'/);
console.log("PASS test-s878f-etransfer-autopost");
