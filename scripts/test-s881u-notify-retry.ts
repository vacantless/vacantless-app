// S881u: a reminder sweep never marks a reminder sent when nobody got it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { shouldRetrySend } from "../lib/notify-retry";

assert.equal(shouldRetrySend({ delivered: true, attempted: 2 }), false);
assert.equal(shouldRetrySend({ delivered: false, attempted: 2 }), true, "all tried, all failed");
assert.equal(shouldRetrySend({ delivered: false, attempted: 0, skipped: "event_inactive" }), false, "switched off: stamp, do not rebuild");
assert.equal(shouldRetrySend({ delivered: false, attempted: 0, skipped: "quiet_org" }), false);
assert.equal(shouldRetrySend({ delivered: false, attempted: 0, skipped: "threw" }), true);
assert.equal(shouldRetrySend(null), true);

// No sweep throws the answer away.
let seen = 0;
for (const dir of readdirSync("app/api/cron")) {
  const p = `app/api/cron/${dir}/route.ts`;
  if (!existsSync(p)) continue;
  const src = readFileSync(p, "utf8");
  assert.doesNotMatch(src, /^\s*await sendOrgNotification\(/m, `${dir}: the send's answer is thrown away`);
  if (/shouldRetrySend\(sendResult\)/.test(src)) seen++;
}
assert.ok(seen >= 8, `eight sweeps check the answer (saw ${seen})`);
console.log("PASS test-s881u-notify-retry");
