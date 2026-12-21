// S881r: a reminder is not marked sent when every send failed; an away tenant
// can say "OK to go in"; the N4 page states the current form rule.
// Run: npx tsx scripts/test-s881r-honest-reminders.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rent = readFileSync("app/api/cron/rent-increase/route.ts", "utf8");
const stamp = rent.indexOf(".update({ rent_increase_nudged_for: stampFor })");
const guard = rent.indexOf('if ((sendResult.attempted > 0 && !sendResult.delivered) || sendResult.skipped === "threw") {');
assert.ok(guard > 0 && stamp > guard, "the failed-delivery check comes before the stamp");
assert.match(rent.slice(guard, stamp), /will_retry: true[\s\S]*continue;/, "a failed send leaves the cycle unstamped");

const appt = readFileSync("app/api/cron/appointment-reminder/route.ts", "utf8");
assert.match(appt, /emailFailures\+\+;[\s\S]{0,260}continue;/);
assert.match(appt, /if \(!dry && !\(emailFailures > 0 && emailFailures === emailTo\.length\)\) \{/, "all failed: not stamped, so it is tried again");

const repair = readFileSync("app/repair/[token]/actions.ts", "utf8");
assert.match(repair, /if \(availability\.length === 0 && !awayAnswer\) redirect\(path\(token, "empty"\)\);/);
assert.match(repair, /view\.kind === "unit" &&\s*availability\.length === 0 &&/, "only for a unit's own answer, and only with no time given");

const n4 = readFileSync("app/tools/n4/page.tsx", "utf8");
assert.ok(!/stops accepting the older 2022 version after November 30/.test(n4));
assert.match(n4, /stopped taking the older N4 after November 30, 2026/);
assert.doesNotMatch(n4, /required since September 21/);
console.log("PASS test-s881r-honest-reminders");
