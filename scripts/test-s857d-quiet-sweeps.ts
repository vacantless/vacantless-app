// S857d: quieter background sweeps and a smaller proof table.
//   * each sweep we touched reads notification_settings ONCE (lib/notification-settings-batch)
//     and the opt-in ones return early when no account has the event on;
//   * the calendar sweeps run hourly (the :00 tick), everything else every 15 minutes;
//   * the freshness sweep writes a new proof row only when the answer changes;
//   * old "stale" proof rows are pruned in batches; 0347 is additive.
// Run: npx tsx scripts/test-s857d-quiet-sweeps.ts
import { readFileSync } from "node:fs";
import {
  HOURLY_SWEEPS,
  SWEEP_PATHS,
  isHourlyTick,
  sweepCadence,
  sweepsForTick,
} from "../lib/cron-sweeps";
import { settingsLookupFromRows, settingsKey } from "../lib/notification-settings-batch";
import { isRepeatVerification, stableJson, type VerificationSnapshot } from "../lib/distribution-verification-repeat";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}
const read = (p: string) => readFileSync(p, "utf8");

async function main() {
  // --- 1. One settings read per sweep, early return where opt-in ------------
  const optIn = [
    "detector-eol",
    "equipment-eol",
    "inspection-reminder",
    "tenancy-insurance",
    "violation-followup",
    "showing-confirmation-nudge",
    "appliance-care",
    "compliance-calendar",
  ];
  const defaultOn = ["appointment-reminder", "showing-outcome-nudge"];
  for (const name of [...optIn, ...defaultOn]) {
    const src = read(`app/api/cron/${name}/route.ts`);
    ok(`${name}: imports the batch loader`, src.includes('from "@/lib/notification-settings-batch"'));
    ok(`${name}: loads settings once, before the org query`, (src.match(/await loadEventSettings\(/g) ?? []).length === 1 &&
      src.indexOf("await loadEventSettings(") < src.indexOf("let orgQuery = admin"));
    ok(`${name}: no per-org notification_settings read left`, !/\.from\("notification_settings"\)[\s\S]{0,200}\.eq\("organization_id", org\.id\)[\s\S]{0,120}\.maybeSingle\(\)/.test(
      // dry-run-only reads are allowed in other sweeps; none of these have any
      src,
    ));
    ok(`${name}: answers from the lookup`, /settings\.get\(org\.id, /.test(src));
  }
  for (const name of optIn) {
    const src = read(`app/api/cron/${name}/route.ts`);
    ok(`${name}: early return when no org has it on`, /if \(settings\.loaded && !settings\.anyEnabled\(\)\) \{\s*return NextResponse\.json\(\s*\{ ok: true, reason: "nothing_due"/.test(src));
  }
  for (const name of defaultOn) {
    const src = read(`app/api/cron/${name}/route.ts`);
    ok(`${name}: on by default, so no early return`, !/anyEnabled\(/.test(src));
  }
  const smart = read("lib/smart-lock-battery-sweep.ts");
  ok("smart-lock: one batch read", (smart.match(/await loadEventSettings\(/g) ?? []).length === 1 && !smart.includes('.from("notification_settings")'));
  ok("smart-lock: early return when no org has it on", /if \(settings\.loaded && !settings\.anyEnabled\(\)\) \{\s*return \{ ok: true, reason: "nothing_due"/.test(smart));
  ok("appliance-care: both events in the one read", /loadEventSettings\(admin, \[WARRANTY_EVENT, CONSUMABLE_EVENT\], onlyOrg\)/.test(read("app/api/cron/appliance-care/route.ts")));
  ok("nothing_due never reads as a switched-off sweep", !/disabled|not_configured|not_enabled/.test("nothing_due"));

  // The lookup answers exactly what the per-org read answered.
  const row = (org: string, key: string, enabled: boolean) => ({
    organization_id: org,
    event_key: key,
    enabled,
    subject_template: null,
    body_template: null,
    recipients: ["a@example.com"],
    accent_color: null,
  });
  let fallbackCalls = 0;
  const fb = async () => {
    fallbackCalls++;
    return null;
  };
  const lk = settingsLookupFromRows([row("o1", "k1", false), row("o2", "k1", true)], fb);
  const o1 = await lk.get("o1", "k1");
  ok("lookup: explicit off row comes back off", o1?.enabled === false && !("organization_id" in (o1 as object)), o1);
  ok("lookup: absent row is null (the default)", (await lk.get("o3", "k1")) === null);
  ok("lookup: same columns as the old read", JSON.stringify(Object.keys((await lk.get("o2", "k1")) ?? {}).sort()) ===
    JSON.stringify(["accent_color", "body_template", "enabled", "event_key", "recipients", "subject_template"]));
  ok("lookup: anyEnabled sees an on row", lk.anyEnabled() === true && lk.anyEnabled(["k2"]) === false);
  ok("lookup: no fallback reads when loaded", fallbackCalls === 0);
  const none = settingsLookupFromRows([row("o1", "k1", false)], fb);
  ok("lookup: only off rows => nothing enabled", none.anyEnabled() === false);
  const broken = settingsLookupFromRows(null, async () => ({ ...row("o9", "k1", false) }));
  ok("lookup: a failed batch read never claims nothing is on", broken.loaded === false && broken.anyEnabled() === true);
  ok("lookup: a failed batch read falls back to the per-org read", (await broken.get("o9", "k1"))?.enabled === false);
  ok("lookup key", settingsKey("a", "b") === "a|b");
  const batchSrc = read("lib/notification-settings-batch.ts");
  ok("batch loader: one query with .in(event_key)", /\.in\("event_key", eventKeys\)/.test(batchSrc));

  // --- 2. Schedule split -----------------------------------------------------
  const expectedHourly = [
    "detector-eol", "equipment-eol", "appliance-care", "smart-lock-battery", "tenancy-insurance",
    "inspection-reminder", "compliance-calendar", "rent-increase", "violation-followup", "founding-trial",
    "rental-report", "account-report", "document-retention", "landlord-campaign", "health-digest", "unit-progress",
    // S878d: date reminders and tips for free form contacts send 9 to 5 only.
    "tool-followups",
    // S881m: property memory, a rewrite of rule-read facts with no sends.
    "property-facts",
    // S882d: late rent, one landlord message a day per account, sent 9:00 to 20:00 Toronto.
    "late-rent",
  ].map((s) => `/api/cron/${s}`).sort();
  ok("hourly group is exactly the calendar sweeps", JSON.stringify([...HOURLY_SWEEPS].sort()) === JSON.stringify(expectedHourly), [...HOURLY_SWEEPS]);
  const mustStay15 = [
    "reminders", "viewing-reminder", "tenant-message-outbox", "distribution-worker", "distribution-freshness",
    "checkout-ready", "onboarding-emails", "rent-stop", "signin-lost", "takedown-alerts", "quiet-new-leads",
    "appointment-reminder", "showing-outcome-nudge", "showing-confirmation-nudge", "leasing-snapshot",
    "feedback", "nurture", "availability-tripwire", "availability-reopened-notify", "reschedule-nudge",
    "posted-results-email", "ad-update-repost", "texting-numbers", "team-unsubscribe-guard",
  ];
  for (const s of mustStay15) ok(`every 15 min: ${s}`, sweepCadence(`/api/cron/${s}`) === "every_15_min");
  ok("every sweep has a cadence", SWEEP_PATHS.every((p) => ["every_15_min", "hourly", "twice_daily"].includes(sweepCadence(p))));
  const at = (iso: string) => new Date(iso);
  ok(":00 tick is hourly", isHourlyTick(at("2026-12-03T14:00:04Z")) && isHourlyTick(at("2026-12-03T14:14:59Z")));
  ok(":15 / :30 / :45 ticks are not", !isHourlyTick(at("2026-12-03T14:15:00Z")) && !isHourlyTick(at("2026-12-03T14:30:02Z")) && !isHourlyTick(at("2026-12-03T14:45:03Z")));
  const t00 = sweepsForTick(at("2026-12-03T14:00:03Z"));
  const t15 = sweepsForTick(at("2026-12-03T14:15:03Z"));
  ok(":00 runs everything", t00.length === SWEEP_PATHS.length);
  ok(":15 runs only the 15-minute group", t15.length === SWEEP_PATHS.length - HOURLY_SWEEPS.size && t15.every((p) => !HOURLY_SWEEPS.has(p)));
  ok("?all=1 runs everything on any tick", sweepsForTick(at("2026-12-03T14:30:03Z"), true).length === SWEEP_PATHS.length);
  // Windows the hourly sweeps rely on still land on the :00 tick (Toronto).
  // 8 am health email: 13:00 UTC is 8:00 EST.
  ok("8 am Toronto tick runs health-digest", sweepsForTick(at("2026-12-03T13:00:02Z")).includes("/api/cron/health-digest"));
  ok("1st of month 9 am Toronto runs the reports", ["/api/cron/rental-report", "/api/cron/account-report"].every((p) => sweepsForTick(at("2027-01-01T14:00:02Z")).includes(p)));
  const sweepAll = read("app/api/cron/sweep-all/route.ts");
  ok("sweep-all picks the tick's group", /const paths = sweepsForTick\(now, runAll\);/.test(sweepAll) && /paths\.map\(/.test(sweepAll));
  ok("sweep-all records the group", /"sweep-group": \{ status: null, reason: group \}/.test(sweepAll));
  ok("sweep-all: group name never reads as switched off", !/disabled|not_configured|not_enabled/.test("every_15_min+hourly"));

  // --- 3. Verification writes only on change --------------------------------
  const base: VerificationSnapshot = {
    run_item_id: "i1",
    listing_post_id: "p1",
    channel: "kijiji",
    verification_type: "external_url",
    result: "stale",
    external_url: "https://x",
    failure_reason: "Portal refresh is due.",
    matched_fields: { trackerFound: true, trackerLive: true },
    checked_by: null,
    metadata: { source: "distribution_freshness_cron", observed_result: "stale" },
  };
  ok("same answer is a repeat", isRepeatVerification(base, { ...base, matched_fields: { trackerLive: true, trackerFound: true } }, "stale"));
  ok("no previous row is a change", !isRepeatVerification(null, base, "stale"));
  ok("different result is a change", !isRepeatVerification(base, { ...base, result: "verified_live" }, "stale"));
  ok("item status differing is a change", !isRepeatVerification(base, base, "verified_live"));
  ok("different reason is a change", !isRepeatVerification(base, { ...base, failure_reason: "The tracked portal post is expired or removed." }, "stale"));
  ok("different matched fields is a change", !isRepeatVerification(base, { ...base, matched_fields: { trackerFound: false, trackerLive: true } }, "stale"));
  ok("different writer is a change", !isRepeatVerification({ ...base, metadata: { source: "vacantless_worker" } }, base, "stale"));
  ok("a person's proof is never reused", !isRepeatVerification({ ...base, checked_by: "u1" }, base, "stale"));
  ok("stableJson sorts keys", stableJson({ b: 1, a: [1, { d: 2, c: 3 }] }) === '{"a":[1,{"c":3,"d":2}],"b":1}');
  const fresh = read("app/api/cron/distribution-freshness/route.ts");
  const rec = fresh.slice(fresh.indexOf("async function recordFreshnessOutcome("), fresh.indexOf("async function processItem("));
  ok("freshness: compares with the item's latest row first", rec.indexOf("isRepeatVerification(") > 0 && rec.indexOf("isRepeatVerification(") < rec.indexOf(".insert({"));
  ok("freshness: a repeat only moves the clock", /\.update\(\{ checked_at: nowISO, next_check_at: outcome\.nextRetryAt \}\)\s*\.eq\("id", item\.last_verification_id\)/.test(rec));
  ok("freshness: a repeat returns before both inserts", (() => {
    const i = rec.indexOf("if (repeat) {");
    const ret = rec.indexOf("return;", i);
    return i > 0 && ret > i && ret < rec.indexOf('.from("distribution_verifications")\n    .insert(') && ret < rec.indexOf('.from("distribution_publish_attempts")');
  })());
  ok("freshness: items carry last_verification_id", /attempt_count, last_verification_id",/.test(fresh));

  // --- 4. Retention and 0347 ------------------------------------------------
  const ret = read("app/api/cron/document-retention/route.ts");
  ok("retention: 30 days", /const PROOF_RETENTION_DAYS = 30;/.test(ret));
  ok("retention: stale rows only", /\.from\("distribution_verifications"\)\s*\.select\("id"\)\s*\.eq\("result", "stale"\)\s*\.lt\("checked_at", cutoffIso\)\s*\.limit\(PRUNE_BATCH\)/.test(ret));
  ok("retention: never names verified_live in a delete", !/verified_live/.test(ret.slice(ret.indexOf("proof history retention"))));
  ok("retention: batched delete by id", /\.delete\(\)\.in\("id", ids\)/.test(ret) && /const PRUNE_BATCH = 200;/.test(ret) && /const PRUNE_MAX_BATCHES = 10;/.test(ret));
  ok("retention: only the freshness sweep's no-op attempts", /\.eq\("actor_type", "system"\)\s*\.eq\("status_before", "stale"\)\s*\.eq\("status_after", "stale"\)\s*\.eq\("metadata->>source", "distribution_freshness_cron"\)/.test(ret));
  ok("retention: dry run deletes nothing", /if \(dry\) \{\s*summary\.proofsPruned \+= ids\.length;[^}]*break;\s*\}/.test(ret));
  const sql = read("supabase/migrations/0347_quiet_sweeps_proof_indexes.sql");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  ok("0347 has no DROP", !/\bdrop\b/i.test(code));
  ok("0347 has no DELETE / TRUNCATE / UPDATE", !/\b(delete|truncate|update)\b/i.test(code));
  ok("0347 index: post + checked_at", /on public\.distribution_verifications \(listing_post_id, checked_at desc\);/.test(code));
  ok("0347 index: verified_live partial", /\(listing_post_id, checked_at desc\)\s*where result = 'verified_live';/.test(code));
  ok("0347 index: attempts proof_id", /on public\.distribution_publish_attempts \(proof_id\);/.test(code));
  ok("0347 policies: ALTER only, seven of them", (code.match(/alter policy /g) ?? []).length === 7 && !/create policy/i.test(code));
  ok("0347 policies: no bare auth.uid()", !/[^(]select auth\.uid\(\)|= auth\.uid\(\)/.test(code.replace(/\(select auth\.uid\(\)\)/g, "")));
  ok("no em dash in the new files", ![
    "lib/notification-settings-batch.ts",
    "lib/distribution-verification-repeat.ts",
    "supabase/migrations/0347_quiet_sweeps_proof_indexes.sql",
    "scripts/test-s857d-quiet-sweeps.ts",
  ].some((p) => read(p).includes(String.fromCharCode(0x2014))));

  console.log(`s857d quiet sweeps: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
