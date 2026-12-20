// S879a: a free form carries into a new account's first tenancy (Fable item 6).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CARRY_KEY,
  CARRY_TTL_MS,
  carryFromLeaseFields,
  carryFromN1,
  carryFromN4,
  carryFromN8,
  carryFromN12,
  carryNotes,
  clean,
  dollarsToCents,
  lastIncreaseForSave,
  parseCarry,
  serializeCarry,
} from "../lib/tool-carry";

const NOW = Date.UTC(2026, 11, 20, 15, 0, 0);
const common = { address: "  Unit 2,  12 Main St, Toronto ON ", tenantNames: ["Ann Lee", "", "Bo Kim", "C", "D"], rentCents: 210000 };

// N4: address, tenants (three rows at most), rent, dates as note lines only.
const n4 = carryFromN4({ ...common, serviceDate: "2026-12-20" }, { terminationDate: "2027-01-04" }, NOW);
assert.equal(n4.address, "Unit 2, 12 Main St, Toronto ON");
assert.deepEqual(n4.tenantNames, ["Ann Lee", "Bo Kim", "C"]);
assert.equal(n4.rentCents, 210000);
assert.equal(n4.startDate, null);
assert.deepEqual(n4.dateLines, ["N4 given on: 2026-12-20", "N4 termination date: 2027-01-04"]);
assert.match(carryNotes(n4), /^Started from the free N4 form on vacantless\.com\.\nN4 given on/);

// N8 and N12: a fixed term end becomes the lease end.
const n8 = carryFromN8({ ...common, serviceDate: "2026-12-20", fixedTermEnd: "2027-06-30" }, { terminationDate: "2027-06-30" }, NOW);
assert.equal(n8.endDate, "2027-06-30");
const n12 = carryFromN12({ ...common, serviceDate: "2026-12-20", fixedTermEnd: null }, { terminationDate: "2027-02-28", compensationRequired: true }, NOW);
assert.equal(n12.endDate, null);
assert.ok(n12.dateLines.some((l) => /compensation/.test(l)));

// N1: the base date anchors the 12-month clock; new rent in dollars, not cents.
const n1 = carryFromN1({ ...common, baseDate: "2025-03-01" }, { serveByDate: "2026-12-31", effectiveDate: "2027-04-01", newRentCents: 213990 }, NOW);
assert.equal(n1.lastIncreaseDate, "2025-03-01");
assert.ok(n1.dateLines.includes("N1 new rent starts: 2027-04-01 ($2139.90)"));

// Lease: reads the plain form. Month to month drops the end date.
const fields: Record<string, string> = {
  address: "5 Oak Ave", tenant1: "Ann", tenant2: "", tenant3: "Bo", tenant4: "",
  rent: "1,950", deposit: "$1,950.00", start_date: "2027-02-01", term: "fixed", end_date: "2028-01-31",
};
const lease = carryFromLeaseFields((n) => fields[n] ?? "", NOW);
assert.equal(lease.rentCents, 195000);
assert.equal(lease.depositCents, 195000);
assert.equal(lease.startDate, "2027-02-01");
assert.equal(lease.endDate, "2028-01-31");
assert.deepEqual(lease.tenantNames, ["Ann", "Bo"]);
assert.equal(carryFromLeaseFields((n) => ({ ...fields, term: "monthly" })[n] ?? "", NOW).endDate, null);

// Bad values never reach the form.
assert.equal(dollarsToCents("abc"), null);
assert.equal(dollarsToCents("0"), null);
assert.equal(dollarsToCents("12.345"), null);
const bad = clean({ tool: "evil", startDate: "2027-02-30", endDate: "2026-01-01", rentCents: -5, tenantNames: "x" as unknown as string[] });
assert.equal(bad.tool, "lease");
assert.equal(bad.startDate, null);
assert.equal(bad.rentCents, null);
assert.deepEqual(bad.tenantNames, []);
assert.equal(clean({ startDate: "2027-02-01", endDate: "2027-01-01" }).endDate, null, "end before start is dropped");

// Storage round trip, 24-hour life, junk refused.
assert.equal(CARRY_KEY, "vl_tool_carry");
assert.deepEqual(parseCarry(serializeCarry(lease), NOW + 1000), lease);
assert.equal(parseCarry(serializeCarry(lease), NOW + CARRY_TTL_MS + 1), null, "expired");
assert.equal(parseCarry(serializeCarry({ ...lease, savedAt: NOW + 3_600_000 }), NOW), null, "from the future");
assert.equal(parseCarry("{not json", NOW), null);
assert.equal(parseCarry(JSON.stringify({ v: 2 }), NOW), null);
assert.equal(parseCarry(null, NOW), null);
assert.equal(parseCarry("x".repeat(9000), NOW), null);

// Last increase: only a real past or today date is saved.
assert.equal(lastIncreaseForSave("2025-03-01", "2026-12-20"), "2025-03-01");
assert.equal(lastIncreaseForSave("2026-12-20", "2026-12-20"), "2026-12-20");
assert.equal(lastIncreaseForSave("2027-01-01", "2026-12-20"), null);
assert.equal(lastIncreaseForSave("", "2026-12-20"), null);

// Wiring: saved only on the Start free press, read after sign-up, cleared on send.
const done = readFileSync("components/tool-done.tsx", "utf8");
assert.match(done, /onClick=\{saveCarry\}/);
assert.doesNotMatch(done, /useEffect/, "nothing is stored just for reaching the done screen");
for (const f of ["components/n4-tool.tsx", "components/n8-tool.tsx", "components/n12-tool.tsx", "components/rent-increase-tool.tsx"]) {
  assert.match(readFileSync(f, "utf8"), /carry=\{/, `${f} passes the carry`);
}
assert.match(readFileSync("app/tools/standard-lease/page.tsx", "utf8"), /<LeaseCarryLink/);
assert.match(readFileSync("app/onboarding/onboarding-form.tsx", "utf8"), /<CarryField \/>/);
const onb = readFileSync("app/onboarding/actions.ts", "utf8");
assert.match(onb, /\/dashboard\/tenancies\/new\?carry=1/);
assert.ok(onb.indexOf('planIntent === "rent"') < onb.indexOf("tenancies/new?carry=1"), "paid and rent intent still win");
const prefill = readFileSync("app/dashboard/tenancies/new/tool-carry-prefill.tsx", "utf8");
assert.match(prefill, /removeItem\(CARRY_KEY\)/);
assert.match(prefill, /addEventListener\("submit"/);
assert.match(readFileSync("app/dashboard/tenancies/new/page.tsx", "utf8"), /<ToolCarryPrefill/);
const act = readFileSync("app/dashboard/tenancies/actions.ts", "utf8");
assert.match(act, /last_rent_increase_date: carriedLastIncrease/);
// The capture table stays dates only: nothing here writes tool_contacts.
for (const f of ["lib/tool-carry.ts", "components/tool-done.tsx", "app/dashboard/tenancies/new/tool-carry-prefill.tsx"]) {
  assert.doesNotMatch(readFileSync(f, "utf8"), /tool_contacts\b.*insert|fetch\(/, `${f} sends nothing`);
}
console.log("PASS test-s879a-tool-carry");
