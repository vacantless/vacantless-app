// S862: the daily dark form check lines in the 8 AM health email. Run: npx tsx scripts/test-s862-form-check-health.ts
import { readFileSync } from "node:fs";
import { formCheckLines, FORM_CHECK_SITES, type FormCheckRow } from "../lib/form-check-health";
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
const now = new Date("2026-12-07T13:00:00Z");
const hAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const row = (channel: string, extra: Partial<FormCheckRow> = {}): FormCheckRow => ({
  channel,
  checked_at: hAgo(2),
  ok: true,
  outcome: "submit_ready",
  filled_count: 14,
  detail: null,
  ...extra,
});
const both = (k: Partial<FormCheckRow> = {}, z: Partial<FormCheckRow> = {}) => ({ checked: true, rows: [row("kijiji", k), row("zumper", z)] });

ok("not checked: quiet", formCheckLines({ checked: false, rows: [] }, now).length === 0);
ok("null: quiet", formCheckLines(null, now).length === 0);
ok("both fresh and ok: quiet", formCheckLines(both(), now).length === 0);

const fail = formCheckLines(both({ ok: false, outcome: "needs_login", filled_count: 0 }), now);
ok("failed Kijiji: one line", fail.length === 1);
ok("failed line names the site and the plain reason", /Kijiji form check failed: the robot is signed out of the site \(0 fields filled\)/.test(fail[0] ?? ""));

const staleK = formCheckLines(both({ checked_at: hAgo(31) }), now);
ok("Kijiji older than 30 h: stale line", staleK.length === 1 && /last ran 31 hours ago \(it runs every day\)/.test(staleK[0]));
ok("Kijiji at 29 h: quiet", formCheckLines(both({ checked_at: hAgo(29) }), now).length === 0);
ok("Zumper at 7 days: quiet", formCheckLines(both({}, { checked_at: hAgo(24 * 7) }), now).length === 0);
const staleZ = formCheckLines(both({}, { checked_at: hAgo(24 * 9) }), now);
ok("Zumper at 9 days: stale line", staleZ.length === 1 && /every Monday/.test(staleZ[0]));

const missing = formCheckLines({ checked: true, rows: [row("kijiji")] }, now);
ok("no Zumper row: has not run yet", missing.length === 1 && /Zumper form check has not run yet/.test(missing[0]));

const clicked = formCheckLines(both({ ok: false, outcome: "post_clicked" }), now);
ok("a Post click is its own loud line", clicked.length === 1 && /pressed Post/.test(clicked[0]));

ok("schedule matches the worker (Kijiji 30 h, Zumper 8 days + 6 h)", FORM_CHECK_SITES.kijiji.staleHours === 30 && FORM_CHECK_SITES.zumper.staleHours === 198);

const base = {
  now,
  sweeps: [],
  lastSweepAt: now.toISOString(),
  emails: { checked: true, problems: [] },
  portal: [],
  parserNotes: [],
  robot: [],
  signIns: [],
};
const clear = buildHealthDigest({ ...base, formChecks: both() });
ok("all clear when forms fill", clear.problems === 0 && /the post forms/.test(clear.body));
const bad = buildHealthDigest({ ...base, formChecks: both({ ok: false, outcome: "no_form", filled_count: null }) });
ok("a failed form counts as a problem under Posting to sites", bad.problems === 1 && /Posting to sites:\n- The Kijiji form check failed: the post form did not open\./.test(bad.body));
ok("not read: no 'the post forms' in Checked", !/the post forms/.test(buildHealthDigest(base).body));

const route = readFileSync("app/api/cron/health-digest/route.ts", "utf8");
ok("route reads form_checks", /from\("form_checks"\)/.test(route) && /formChecks,/.test(route));
const mig = readFileSync("supabase/migrations/0353_form_checks.sql", "utf8");
ok("migration is service-role only", /revoke all on public\.form_checks from anon, authenticated/.test(mig) && /enable row level security/.test(mig));

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
