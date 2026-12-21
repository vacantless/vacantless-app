// S881v: the "worth remembering" box on a rental. A person's own note is kept
// as theirs, the sweep never rewrites it, and only the landlord sees it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typedFactBody, factChip, rankFacts } from "../lib/property-facts";

assert.equal(typedFactBody("  Water shut-off is\n behind the furnace.  "), "Water shut-off is behind the furnace.");
assert.equal(typedFactBody("ok"), null);
assert.equal(typedFactBody(""), null);
assert.equal(typedFactBody(null), null);
assert.equal(typedFactBody("x".repeat(400))!.length, 300);
assert.equal(factChip({ sourceKind: "typed", readBy: "person", confirmedAt: "2027-01-01T00:00:00Z" }), "You typed");
// A typed note ranks with the other general notes, ahead of unrelated subjects.
const ranked = rankFacts(
  [
    { subject: "parking:spot", observedOn: null },
    { subject: "other:note", observedOn: "2027-01-01" },
  ],
  { category: "plumbing", limit: 5 },
);
assert.equal(ranked[0].subject, "other:note");

const act = readFileSync("app/dashboard/properties/facts-actions.ts", "utf8");
const add = act.slice(act.indexOf("export async function addTypedFact"));
assert.match(add, /requireCapability\("manage_properties"/);
assert.match(add, /\.from\("properties"\)\.select\("id"\)\.eq\("organization_id", org\.id\)\.eq\("id", propertyId\)/, "the rental must be this account's");
assert.match(add, /read_by: "person"/);
assert.match(add, /fact_key: `p:\$\{randomUUID\(\)\}`/, "never a key the sweep owns");
assert.match(add, /audience: "landlord"/);
// The sweep only rewrites and removes its own rows.
const server = readFileSync("lib/property-facts-server.ts", "utf8");
assert.match(server, /\.delete\(\)\s*\.eq\("organization_id", orgId\)\s*\.eq\("read_by", "rule"\)/);
const ui = readFileSync("components/what-we-know.tsx", "utf8");
assert.match(ui, /Remember this/);
assert.match(ui, /f\.readBy === "person" && dismiss && propertyId/);
console.log("PASS test-s881v-worth-remembering");
