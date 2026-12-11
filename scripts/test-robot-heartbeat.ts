// S859g: robot heartbeat rules and wiring. Run: npx tsx scripts/test-robot-heartbeat.ts
import { readFileSync } from "node:fs";
import { homeRunnerLine, shouldNudgePostNow, HOME_SILENT_HOURS } from "../lib/robot-heartbeat";
import { buildHealthDigest } from "../lib/health-digest";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}
const now = new Date("2026-12-04T20:00:00Z");
const hAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const mAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

ok("not checked: quiet", homeRunnerLine({ checked: false, lastSeenAt: null, waiting: [{ channel: "rentals_ca", approvedAt: hAgo(10) }] }, now) === null);
ok("nothing waiting: quiet", homeRunnerLine({ checked: true, lastSeenAt: hAgo(48), waiting: [] }, now) === null);
ok("cloud post waiting: quiet", homeRunnerLine({ checked: true, lastSeenAt: hAgo(48), waiting: [{ channel: "kijiji", approvedAt: hAgo(10) }] }, now) === null);
ok("home post 5h: quiet", homeRunnerLine({ checked: true, lastSeenAt: hAgo(48), waiting: [{ channel: "rentals_ca", approvedAt: hAgo(5) }] }, now) === null);
const line = homeRunnerLine({ checked: true, lastSeenAt: hAgo(30), waiting: [{ channel: "rentals_ca", approvedAt: hAgo(8) }] }, now);
ok("home post 8h, silent: flagged", !!line && line.includes("8 hours") && line.includes("30 hours ago"));
ok("ran after approval: quiet", homeRunnerLine({ checked: true, lastSeenAt: hAgo(2), waiting: [{ channel: "rentals_ca", approvedAt: hAgo(8) }] }, now) === null);
const never = homeRunnerLine({ checked: true, lastSeenAt: null, waiting: [{ channel: "rentals_ca", approvedAt: hAgo(7) }, { channel: "rentals_ca", approvedAt: hAgo(9) }] }, now);
ok("never seen, two posts", !!never && never.startsWith("2 Rentals.ca posts have waited 9 hours") && never.includes("not checked in yet"));
ok("threshold is 6 hours", HOME_SILENT_HOURS === 6);

ok("nudge at 25 min", shouldNudgePostNow([mAgo(25)], now));
ok("no nudge at 10 min", !shouldNudgePostNow([mAgo(10)], now));
ok("no nudge at 2 hours", !shouldNudgePostNow([mAgo(120)], now));
ok("no nudge empty", !shouldNudgePostNow([], now));

const d = buildHealthDigest({
  now,
  sweeps: [],
  lastSweepAt: mAgo(5),
  emails: { checked: true, problems: [] },
  portal: [],
  parserNotes: [],
  robot: [],
  signIns: [],
  homeRunner: { checked: true, lastSeenAt: hAgo(30), waiting: [{ channel: "rentals_ca", approvedAt: hAgo(8) }] },
});
// S875: the home runner is retired, so the digest writes no home-computer line.
ok("digest has no home-computer problem (retired)", d.problems === 0 && !d.body.includes("home computer"));

const worker = readFileSync("app/api/cron/distribution-worker/route.ts", "utf8");
ok("worker timer nudges", worker.includes("shouldNudgePostNow(approvedAt"));
ok("nudge runs before the dark gate", worker.indexOf("shouldNudgePostNow(approvedAt") < worker.indexOf("// Env dark gate (posting only)."));
const digest = readFileSync("app/api/cron/health-digest/route.ts", "utf8");
ok("digest reads the heartbeat", digest.includes('from("worker_heartbeats")') && digest.includes("homeRunner,"));
for (const f of ["lib/robot-heartbeat.ts", "supabase/migrations/0351_worker_heartbeats.sql"]) {
  ok(`${f} has no em dash`, !readFileSync(f, "utf8").includes("—"));
}

console.log(`robot-heartbeat: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
