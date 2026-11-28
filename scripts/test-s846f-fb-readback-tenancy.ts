// S846f: npx tsx scripts/test-s846f-fb-readback-tenancy.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { facebookReadbackVerdict } from "../lib/facebook-page-graph";

assert.equal(facebookReadbackVerdict(200, { id: "123_456" }), "present");
assert.equal(facebookReadbackVerdict(400, { error: { code: 100, message: "does not exist" } }), "gone");
assert.equal(facebookReadbackVerdict(500, null), "unknown");
assert.equal(facebookReadbackVerdict(400, { error: { code: 190 } }), "unknown");
const g = readFileSync("lib/facebook-page-graph.ts", "utf8");
assert.match(g, /Facebook still shows the post after the delete/);
const t = readFileSync("app/dashboard/tenancies/actions.ts", "utf8");
assert.ok(t.indexOf("queueRobotTakedowns({ supabase, organizationId: org.id, propertyId })") < t.indexOf("notifyAdsStillUp({ supabase, org, propertyId })"));
console.log("test-s846f-fb-readback-tenancy: all passed");
