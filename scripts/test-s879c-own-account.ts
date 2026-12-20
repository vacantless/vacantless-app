// S879c: a record opened from another account of the same login switches to
// its own account before the page shows (251 Manitoba ad signed "Agile").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ownAccountToOpen, pathAfterSwitch } from "../lib/own-account";

const DAVIS = "9315e41e-1c03-43e3-9c8f-78563512f302";
const AGILE = "921f7c08-98af-428f-a238-36f4a781b0de";
const OTHER = "00000000-0000-0000-0000-000000000001";
const members = [AGILE, DAVIS];

assert.equal(ownAccountToOpen({ recordOrgId: DAVIS, currentOrgId: AGILE, memberOrgIds: members }), DAVIS);
assert.equal(ownAccountToOpen({ recordOrgId: DAVIS, currentOrgId: DAVIS, memberOrgIds: members }), null, "same account");
assert.equal(ownAccountToOpen({ recordOrgId: OTHER, currentOrgId: AGILE, memberOrgIds: members }), null, "not a member: never switch, never loop");
assert.equal(ownAccountToOpen({ recordOrgId: null, currentOrgId: AGILE, memberOrgIds: members }), null);
assert.equal(ownAccountToOpen({ recordOrgId: DAVIS, currentOrgId: null, memberOrgIds: members }), null);

// Every record page asks before it renders, right after its row loads.
const pages = [
  "app/dashboard/properties/[id]/page.tsx",
  "app/dashboard/tenancies/[id]/page.tsx",
  "app/dashboard/leads/[id]/page.tsx",
  "app/dashboard/people/[id]/page.tsx",
  "app/dashboard/pay-approvals/[id]/page.tsx",
];
for (const f of pages) {
  const src = readFileSync(f, "utf8");
  assert.match(src, /const ownGate = await ownAccountGate\(.*organization_id\);\n  if \(ownGate\) return ownGate;/, `${f} gates`);
  assert.match(src, /import \{ ownAccountGate \} from "@\/lib\/own-account-gate";/);
  assert.ok(src.indexOf("ownAccountGate(") < src.indexOf("getCurrentOrg()") || !src.includes("getCurrentOrg()"), `${f}: gate before the page reads the account`);
}
// The record's account id is read with the row.
for (const f of pages.slice(1, 4)) assert.match(readFileSync(f, "utf8"), /"id, organization_id, /);
const gate = readFileSync("lib/own-account-gate.tsx", "utf8");
assert.match(gate, /\.from\("memberships"\)/, "member check stops a loop");
const ui = readFileSync("components/open-in-own-account.tsx", "utf8");
assert.match(ui, /setSelectedOrg\(orgId\)/, "same switch as the menu, which re-checks membership");
assert.match(ui, /router\.refresh\(\)/);
// S879d: a menu switch on a record page lands on its list, not back on the record.
const ID = "db7d147e-cf0b-4339-a52a-abc8a5b92825";
assert.equal(pathAfterSwitch(`/dashboard/properties/${ID}`), "/dashboard/properties");
assert.equal(pathAfterSwitch(`/dashboard/tenancies/${ID}/receipt`), "/dashboard/tenancies");
assert.equal(pathAfterSwitch(`/dashboard/leads/${ID}`), "/dashboard/leads");
assert.equal(pathAfterSwitch(`/dashboard/people/${ID}`), "/dashboard/people");
assert.equal(pathAfterSwitch(`/dashboard/pay-approvals/${ID}`), "/dashboard");
assert.equal(pathAfterSwitch("/dashboard/properties/new"), null);
assert.equal(pathAfterSwitch("/dashboard/tenancies/watch"), null);
assert.equal(pathAfterSwitch("/dashboard/properties"), null);
assert.equal(pathAfterSwitch("/dashboard"), null);
assert.equal(pathAfterSwitch(null), null);
assert.match(readFileSync("app/dashboard/dashboard-nav.tsx", "utf8"), /const listPath = pathAfterSwitch\(pathname\);\n      if \(listPath\) router\.push\(listPath\);/);
console.log("PASS test-s879c-own-account");
