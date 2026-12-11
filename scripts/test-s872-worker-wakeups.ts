// S872: the app wakes a late home heartbeat and a missed form check, because
// GitHub's own timer missed them. Run: npx tsx scripts/test-s872-worker-wakeups.ts
import { existsSync, readFileSync } from "node:fs";
import {
  FORM_CHECK_EVENT,
  HOME_HEARTBEAT_EVENT,
  HOME_WAKE_AFTER_MINUTES,
  formCheckCatchUpDue,
  homeHeartbeatWakeDue,
} from "../lib/robot-heartbeat";
import { runWorkerWakeups } from "../lib/runner-quiet-server";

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
const mAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

ok("wake after 110 minutes", HOME_WAKE_AFTER_MINUTES === 110);
ok("events match the worker", HOME_HEARTBEAT_EVENT === "home-heartbeat" && FORM_CHECK_EVENT === "form-check");
ok("never seen: no wake", !homeHeartbeatWakeDue(null, now));
ok("bad date: no wake", !homeHeartbeatWakeDue("nope", now));
ok("100 min: no wake", !homeHeartbeatWakeDue(mAgo(100), now));
ok("110 min: wake", homeHeartbeatWakeDue(mAgo(110), now));
ok("5 hours: wake", homeHeartbeatWakeDue(mAgo(300), now));

const at = (iso: string) => new Date(iso);
ok("form: 12:00 UTC, none today: start", formCheckCatchUpDue("2026-12-06T19:31:12Z", at("2026-12-07T12:00:00Z")));
ok("form: 12:14 UTC, never: start", formCheckCatchUpDue(null, at("2026-12-07T12:14:59Z")));
ok("form: 12:15 UTC: outside the tick", !formCheckCatchUpDue(null, at("2026-12-07T12:15:00Z")));
ok("form: 11:59 UTC: outside the tick", !formCheckCatchUpDue(null, at("2026-12-07T11:59:00Z")));
ok("form: ran at 11:29 today: no start", !formCheckCatchUpDue("2026-12-07T11:29:00Z", at("2026-12-07T12:05:00Z")));
ok("form: ran at 10:59 today (manual, before schedule): start", formCheckCatchUpDue("2026-12-07T10:59:00Z", at("2026-12-07T12:05:00Z")));

// runWorkerWakeups with a fake Supabase and a fake GitHub.
type Rows = { heartbeat: { last_seen_at: string | null } | null; forms: { checked_at: string }[] };
function fakeAdmin(rows: Rows) {
  return {
    from(table: string) {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.eq = chain;
      q.order = chain;
      q.limit = async () => ({ data: table === "form_checks" ? rows.forms : [], error: null });
      q.maybeSingle = async () => ({ data: table === "worker_heartbeats" ? rows.heartbeat : null, error: null });
      return q;
    },
  } as never;
}
const sent: string[] = [];
const fakeFetch = (async (_url: string, init: RequestInit) => {
  sent.push(JSON.parse(String(init.body)).event_type);
  return new Response(null, { status: 204 });
}) as unknown as typeof fetch;

(async () => {
  ok("no token: nothing", (await runWorkerWakeups(fakeAdmin({ heartbeat: null, forms: [] }), now, fakeFetch, undefined)) === "no_token");
  sent.length = 0;
  const r1 = await runWorkerWakeups(
    fakeAdmin({ heartbeat: { last_seen_at: "2026-12-07T09:03:05Z" }, forms: [{ checked_at: "2026-12-06T19:31:12Z" }] }),
    at("2026-12-07T12:00:00Z"),
    fakeFetch,
    "t",
  );
  // S875: the home runner is retired; only the form check is woken.
ok("Dec 7 morning: wakes the form check only", r1 === "form_check_started" && sent.join() === "form-check");
  sent.length = 0;
  const r2 = await runWorkerWakeups(
    fakeAdmin({ heartbeat: { last_seen_at: mAgo(30) }, forms: [] }),
    now,
    fakeFetch,
    "t",
  );
  ok("fresh heartbeat, afternoon: nothing sent", r2 === "none" && sent.length === 0);
  const failFetch = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
  const r3 = await runWorkerWakeups(fakeAdmin({ heartbeat: { last_seen_at: mAgo(200) }, forms: [] }), now, failFetch, "t");
  ok("retired heartbeat: nothing sent, no throw", r3 === "none");

  const route = readFileSync("app/api/cron/distribution-worker/route.ts", "utf8");
  const gate = route.indexOf("// Env dark gate (posting only).");
  const call = route.indexOf("runWorkerWakeups(admin)");
  ok("timer wakes before the dark gate", call > 0 && call < gate);
  const server = readFileSync("lib/runner-quiet-server.ts", "utf8");
  ok("no em dash in new code", !server.includes("—"));
  // The worker repo sits beside this one on Noam's Mac only; CI checks out the app alone.
  const hb = "../vacantless-worker/.github/workflows/home-heartbeat.yml";
  const fc = "../vacantless-worker/.github/workflows/form-check.yml";
  if (existsSync(hb) && existsSync(fc)) {
    ok("S875: worker heartbeat no longer listens for home-heartbeat", !/types: \[home-heartbeat\]/.test(readFileSync(hb, "utf8")));
    ok("worker form check listens for form-check", /repository_dispatch:\s*\n\s*types: \[form-check\]/.test(readFileSync(fc, "utf8")));
  } else {
    console.log("(worker repo not beside the app: yml checks skipped)");
  }
  console.log(`${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
