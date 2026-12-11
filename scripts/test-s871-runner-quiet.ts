// S871: home computer quiet alert. Run: npx tsx scripts/test-s871-runner-quiet.ts
import { existsSync, readFileSync } from "node:fs";
import {
  HOME_QUIET_HOURS,
  homeQuietHours,
  homeQuietLine,
  runnerQuietAlertDue,
  runnerQuietEmail,
} from "../lib/robot-heartbeat";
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
const now = new Date("2026-12-07T15:00:00Z");
const hAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

ok("threshold is 12 hours", HOME_QUIET_HOURS === 12);
ok("hours: never seen is null", homeQuietHours(null, now) === null);
ok("hours: 13.9 floors to 13", homeQuietHours(hAgo(13.9), now) === 13);

ok("never seen: no alert", !runnerQuietAlertDue({ lastSeenAt: null, quietAlertSentAt: null }, now));
ok("null beat: no alert", !runnerQuietAlertDue(null, now));
ok("11h: no alert", !runnerQuietAlertDue({ lastSeenAt: hAgo(11.5), quietAlertSentAt: null }, now));
ok("12h: alert", runnerQuietAlertDue({ lastSeenAt: hAgo(12), quietAlertSentAt: null }, now));
ok("sent this spell: no repeat", !runnerQuietAlertDue({ lastSeenAt: hAgo(30), quietAlertSentAt: hAgo(17) }, now));
ok("sent last spell, quiet again: alert", runnerQuietAlertDue({ lastSeenAt: hAgo(13), quietAlertSentAt: hAgo(40) }, now));

ok("line: under 12h quiet", homeQuietLine(hAgo(5), now) === null);
ok("line: never seen null", homeQuietLine(null, now) === null);
const line = homeQuietLine(hAgo(14), now) ?? "";
ok("line names hours and what waits", line.includes("14 hours") && line.includes("Rentals.ca posts, takedowns and renewals"));

const e = runnerQuietEmail(hAgo(14), now);
ok("email subject", e.subject === "Home computer quiet for 14 hours");
ok("email says how to fix", e.body.includes("./svc.sh start") && e.body.includes("noam-mac"));
ok("email points to the runbook", e.body.includes("RUNBOOK-IF-NOAM-IS-AWAY"));
ok("email has no em dash", !e.subject.includes("—") && !e.body.includes("—"));

const base = {
  now,
  sweeps: [],
  lastSweepAt: hAgo(0.1),
  emails: { checked: true, problems: [] },
  portal: [],
  parserNotes: [],
  robot: [],
  signIns: [],
};
const quiet = buildHealthDigest({ ...base, homeRunner: { checked: true, lastSeenAt: hAgo(20), waiting: [] } });
// S875: retired, so a quiet home computer is no longer a problem.
ok("digest ignores a quiet home computer (retired)", quiet.problems === 0 && !quiet.body.includes("not checked in for"));
const fine = buildHealthDigest({ ...base, homeRunner: { checked: true, lastSeenAt: hAgo(2), waiting: [] } });
ok("digest quiet when it checked in", fine.problems === 0);
const both = buildHealthDigest({
  ...base,
  homeRunner: { checked: true, lastSeenAt: hAgo(30), waiting: [{ channel: "rentals_ca", approvedAt: hAgo(8) }] },
});
ok("digest: no home lines at all (retired)", both.problems === 0 && !both.body.includes("home computer"));

const worker = readFileSync("app/api/cron/distribution-worker/route.ts", "utf8");
const gate = worker.indexOf("// Env dark gate (posting only).");
const call = worker.indexOf("runRunnerQuietAlert(admin)");
ok("timer runs the alert before the dark gate", call > 0 && call < gate);
const server = readFileSync("lib/runner-quiet-server.ts", "utf8");
ok("S875: the quiet email is retired", server.includes('if (HOME_RUNNER_RETIRED) return "retired";'));
ok("server claims before sending", server.indexOf("quiet_alert_sent_at: now") < server.indexOf("sendNotificationEmail({"));
ok("server sends to staff only", server.includes("adminEmails()"));
ok("migration adds the stamp", readFileSync("supabase/migrations/0366_runner_quiet_alert.sql", "utf8").includes("add column if not exists quiet_alert_sent_at"));
// The worker repo sits beside this one on Noam's Mac only; CI checks out the app alone.
const ymlPath = "../vacantless-worker/.github/workflows/home-heartbeat.yml";
if (existsSync(ymlPath)) {
  const yml = readFileSync(ymlPath, "utf8");
  // S875: retired; manual runs only, still on the home runner.
  ok("worker heartbeat has no schedule (retired)", !yml.includes("schedule:") && yml.includes("vacantless-home"));
  ok("worker heartbeat never writes the alert stamp", !yml.includes("quiet_alert_sent_at"));
} else {
  console.log("skip: worker repo not beside the app (CI)");
}
for (const f of ["lib/robot-heartbeat.ts", "lib/runner-quiet-server.ts", "supabase/migrations/0366_runner_quiet_alert.sql"]) {
  ok(`${f} has no em dash`, !readFileSync(f, "utf8").includes("—"));
}

console.log(`s871 runner-quiet: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
