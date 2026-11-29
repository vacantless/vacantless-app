// S847c: npx tsx scripts/test-s847c-relist-posts.ts
// Found on the 251 Manitoba Suite 124 relist (2026-11-29).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const actions = readFileSync("app/dashboard/properties/actions.ts", "utf8");
const i = actions.indexOf("export async function relistLeasedProperty");
const body = actions.slice(i, actions.indexOf("\n}\n", i));
assert.match(body, /\.eq\("status", "leased"\)\s*\.select\("id"\)/, "relist knows whether it flipped the rental");
assert.match(body, /publishAuthorizedInstantChannelsAfterPageLive\(/, "relist posts to connected instant sites");
assert.match(body, /postRobotSitesAfterPageLive\(/, "relist queues the robot sites like Set Live");
assert.ok(body.indexOf("flipped.length > 0") < body.indexOf("postRobotSitesAfterPageLive("), "only when this press relisted it");

const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
assert.match(page, /let relistHasTenancy = false;/);
assert.match(page, /\{relistHasTenancy \? \(/, "the tenancy warning only with a tenancy on file");
assert.match(page, /Put this rental back on the market\?/);

const pe = readFileSync("app/dashboard/properties/[id]/publish-everywhere.tsx", "utf8");
assert.match(pe, /readSetLiveSiteNotes\(propertyId\)/, "Post everywhere reads the robot sites it will post");
assert.match(pe, /siteNotes\.map\(\(n\) =>/, "and lists them");
assert.match(pe, /instantDestinations\.length \+ siteNotes\.length > 0/, "No site posts yet only when nothing posts");
assert.match(pe, /const siteCount = instantDestinations\.length \+ siteNotes\.length;/);
console.log("ok s847c relist posts");
