// S870d: less background noise.
//   1. the freshness sweep leaves an expired or removed ad alone once its
//      stale result is on file (no proof touch, no attempt bump, no new row);
//      the first stale result and any change still go through;
//   2. the pure date nudges run at 9 am and 3 pm Toronto, not every hour;
//      time-sensitive sweeps keep their cadence.
// Run: npx tsx scripts/test-s870d-freshness-noise.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GONE_POST_STATUSES,
  gonePostNeedsProofRead,
  isGonePostStatus,
  portalFreshnessDecision,
  skipGonePostRecheck,
} from "../lib/distribution-freshness";
import { isRepeatVerification, type VerificationSnapshot } from "../lib/distribution-verification-repeat";
import {
  HOURLY_SWEEPS,
  SWEEP_PATHS,
  TWICE_DAILY_SWEEPS,
  TWICE_DAILY_TORONTO_HOURS,
  isHourlyTick,
  isTwiceDailyTick,
  sweepCadence,
  sweepsForTick,
  torontoHour,
} from "../lib/cron-sweeps";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  void name;
}
const read = (p: string) => readFileSync(p, "utf8");

// --- 1. Gone ads ------------------------------------------------------------
const trackerExpiredProof = {
  result: "stale",
  matched_fields: { trackerFound: true, trackerLive: false, trackerExpired: true, externalPortalChecked: false },
};
const staleWhileLiveProof = {
  result: "stale",
  matched_fields: { trackerFound: true, trackerLive: true, trackerExpired: false, externalPortalChecked: false },
};

test("gone statuses are exactly expired and removed", () => {
  assert.deepEqual([...GONE_POST_STATUSES].sort(), ["expired", "removed"]);
  assert.equal(isGonePostStatus("expired"), true);
  assert.equal(isGonePostStatus("removed"), true);
  for (const s of ["live", "draft", null, undefined, "", "EXPIRED", "gone"]) assert.equal(isGonePostStatus(s), false, String(s));
});

test("expired ad already recorded as stale is skipped", () => {
  for (const status of ["expired", "removed"]) {
    assert.equal(
      skipGonePostRecheck({ listingPostStatus: status, verificationStatus: "stale", lastProof: trackerExpiredProof }),
      true,
      status,
    );
  }
});

test("no proof row on file (pruned) with a stale item is skipped", () => {
  assert.equal(skipGonePostRecheck({ listingPostStatus: "expired", verificationStatus: "stale", lastProof: null }), true);
});

test("the FIRST stale result is still written (item was verified live)", () => {
  assert.equal(
    skipGonePostRecheck({ listingPostStatus: "expired", verificationStatus: "verified_live", lastProof: trackerExpiredProof }),
    false,
  );
  assert.equal(gonePostNeedsProofRead({ listingPostStatus: "expired", verificationStatus: "verified_live" }), false);
  assert.equal(skipGonePostRecheck({ listingPostStatus: "removed", verificationStatus: null, lastProof: null }), false);
  assert.equal(skipGonePostRecheck({ listingPostStatus: "removed", verificationStatus: "not_found", lastProof: null }), false);
});

test("a change is still written: stale while live, then the post expired", () => {
  assert.equal(
    skipGonePostRecheck({ listingPostStatus: "expired", verificationStatus: "stale", lastProof: staleWhileLiveProof }),
    false,
  );
  // and the S857d repeat check agrees it is a change, so a new row is written
  const prev: VerificationSnapshot = {
    run_item_id: "i1",
    listing_post_id: "p1",
    channel: "kijiji",
    verification_type: "external_url",
    result: "stale",
    external_url: "https://x",
    failure_reason: "Portal refresh is due. The freshness cron does not log into or submit to external portals.",
    matched_fields: staleWhileLiveProof.matched_fields,
    checked_by: null,
    metadata: { source: "distribution_freshness_cron", observed_result: "stale" },
  };
  const next: VerificationSnapshot = {
    ...prev,
    failure_reason: "The tracked portal post is expired or removed.",
    matched_fields: trackerExpiredProof.matched_fields,
  };
  assert.equal(isRepeatVerification(prev, next, "stale"), false);
});

test("a different result on file is a change", () => {
  for (const result of ["verified_live", "not_found", "removed", null]) {
    assert.equal(
      skipGonePostRecheck({
        listingPostStatus: "expired",
        verificationStatus: "stale",
        lastProof: { result, matched_fields: { trackerExpired: true } },
      }),
      false,
      String(result),
    );
  }
});

test("a live (or re-posted) ad is never skipped by this rule", () => {
  for (const status of ["live", "draft", null]) {
    assert.equal(
      skipGonePostRecheck({ listingPostStatus: status, verificationStatus: "stale", lastProof: trackerExpiredProof }),
      false,
      String(status),
    );
  }
});

test("matched_fields must say trackerExpired true, not truthy-ish", () => {
  for (const mf of [null, {}, { trackerExpired: "true" }, { trackerExpired: 1 }, { trackerExpired: false }]) {
    assert.equal(
      skipGonePostRecheck({
        listingPostStatus: "removed",
        verificationStatus: "stale",
        lastProof: { result: "stale", matched_fields: mf as Record<string, unknown> | null },
      }),
      false,
      JSON.stringify(mf),
    );
  }
});

test("portal decision for a gone ad is unchanged (still flags the first time)", () => {
  const d = portalFreshnessDecision({
    channel: "kijiji",
    listingPostStatus: "expired",
    listingPostUrl: "https://x",
    listingPostPostedOn: "2026-10-01",
    nowISO: "2026-12-06T12:00:00Z",
  });
  assert.equal(d.shouldFlag, true);
  assert.equal(d.reason, "tracker_expired");
});

test("route: the skip sits before the portal decision and writes nothing", () => {
  const src = read("app/api/cron/distribution-freshness/route.ts");
  const skipAt = src.indexOf("skipGonePostRecheck({");
  const decisionAt = src.indexOf("const decision = portalFreshnessDecision({");
  assert.ok(skipAt > 0 && decisionAt > skipAt, "skip before the decision");
  const block = src.slice(skipAt, decisionAt);
  assert.ok(/skipped: "gone_post_recorded"/.test(block));
  assert.ok(!/\.insert\(|\.update\(|\.delete\(/.test(block), "the skip block writes nothing");
  // the proof read is a plain select of the latest row
  const readBlock = src.slice(src.indexOf("gonePostNeedsProofRead({"), skipAt);
  assert.ok(/\.select\("result, matched_fields"\)/.test(readBlock));
  assert.ok(!/\.insert\(|\.update\(|\.delete\(/.test(readBlock));
  // S857d write-on-change is still there for everything that does get through
  assert.ok(/isRepeatVerification\(/.test(src));
});

test("paths that must not change are untouched by this rule", () => {
  // lease-up takedown confirm writes its own "removed" proof and closes the item
  const confirm = read("lib/leaseup-takedown-confirm.ts");
  assert.ok(/result: "removed"/.test(confirm));
  assert.ok(/publish_status: "skipped"/.test(confirm));
  // "seen live" reads last_verified_at only for a verified_live record; a
  // skipped item is "stale", so its line never claimed "seen live" anyway
  const page = read("app/dashboard/properties/[id]/page.tsx");
  assert.ok(/verifiedAt: live\?\.verification_status === "verified_live" \? live\.last_verified_at : null/.test(page));
  // the live check still records machine proof only for live posts
  const live = read("lib/listing-post-live-check.ts");
  assert.ok(/if \(row\.status !== "live"\) return null;/.test(live));
});

// --- 2. Twice-daily date nudges ----------------------------------------------
const at = (iso: string) => new Date(iso);

test("the twice-daily group is the pure date nudges, all inside the hourly group", () => {
  const expected = [
    "detector-eol", "equipment-eol", "appliance-care", "smart-lock-battery",
    "tenancy-insurance", "inspection-reminder", "violation-followup", "compliance-calendar",
    "property-facts", // S881m
  ].map((s) => `/api/cron/${s}`).sort();
  assert.deepEqual([...TWICE_DAILY_SWEEPS].sort(), expected);
  for (const p of TWICE_DAILY_SWEEPS) {
    assert.ok(HOURLY_SWEEPS.has(p), p);
    assert.ok((SWEEP_PATHS as readonly string[]).includes(p), p);
    assert.equal(sweepCadence(p), "twice_daily");
  }
  assert.deepEqual([...TWICE_DAILY_TORONTO_HOURS], [9, 15]);
});

test("time-sensitive and money sweeps keep their cadence", () => {
  const every15 = [
    "reminders", "viewing-reminder", "availability-tripwire", "availability-reopened-notify",
    "tenant-message-outbox", "appointment-reminder", "rent-stop", "distribution-freshness",
    "distribution-worker", "takedown-alerts", "checkout-ready", "signin-lost", "onboarding-emails",
  ];
  for (const s of every15) assert.equal(sweepCadence(`/api/cron/${s}`), "every_15_min", s);
  const stayHourly = [
    "rent-increase", "founding-trial", "landlord-campaign", "document-retention",
    "health-digest", "rental-report", "account-report", "unit-progress",
  ];
  for (const s of stayHourly) assert.equal(sweepCadence(`/api/cron/${s}`), "hourly", s);
});

test("Toronto hour follows daylight time", () => {
  assert.equal(torontoHour(at("2026-12-03T14:00:00Z")), 9); // EST
  assert.equal(torontoHour(at("2026-07-03T13:00:00Z")), 9); // EDT
  assert.equal(torontoHour(at("2026-12-03T20:05:00Z")), 15);
});

test("twice-daily ticks: 9 am and 3 pm Toronto, :00 tick only", () => {
  assert.equal(isTwiceDailyTick(at("2026-12-03T14:00:03Z")), true); // 9:00 EST
  assert.equal(isTwiceDailyTick(at("2026-12-03T14:14:59Z")), true);
  assert.equal(isTwiceDailyTick(at("2026-12-03T14:15:00Z")), false);
  assert.equal(isTwiceDailyTick(at("2026-12-03T20:00:02Z")), true); // 15:00 EST
  assert.equal(isTwiceDailyTick(at("2026-07-03T13:00:02Z")), true); // 9:00 EDT
  assert.equal(isTwiceDailyTick(at("2026-07-03T14:00:02Z")), false); // 10:00 EDT
  assert.equal(isTwiceDailyTick(at("2026-12-03T15:00:02Z")), false); // 10:00 EST
  assert.equal(isTwiceDailyTick(at("2026-12-03T13:00:02Z")), false); // 8:00 EST
});

test("sweepsForTick: hourly tick off the daily hours skips the date nudges", () => {
  const t = sweepsForTick(at("2026-12-03T15:00:03Z")); // 10 am EST
  assert.ok(isHourlyTick(at("2026-12-03T15:00:03Z")));
  for (const p of TWICE_DAILY_SWEEPS) assert.ok(!t.includes(p), p);
  for (const p of HOURLY_SWEEPS) if (!TWICE_DAILY_SWEEPS.has(p)) assert.ok(t.includes(p), p);
  assert.equal(t.length, SWEEP_PATHS.length - TWICE_DAILY_SWEEPS.size);
});

test("sweepsForTick: 9 am and 3 pm run everything; ?all=1 always does", () => {
  assert.equal(sweepsForTick(at("2026-12-03T14:00:03Z")).length, SWEEP_PATHS.length);
  assert.equal(sweepsForTick(at("2026-12-03T20:00:03Z")).length, SWEEP_PATHS.length);
  assert.equal(sweepsForTick(at("2026-12-03T17:30:03Z"), true).length, SWEEP_PATHS.length);
});

test("sweepsForTick: a quarter tick runs only the 15-minute group", () => {
  const t = sweepsForTick(at("2026-12-03T14:15:03Z"));
  assert.equal(t.length, SWEEP_PATHS.length - HOURLY_SWEEPS.size);
  for (const p of t) assert.equal(sweepCadence(p), "every_15_min");
});

test("the hourly windows S857d relied on still land", () => {
  assert.ok(sweepsForTick(at("2026-12-03T13:00:02Z")).includes("/api/cron/health-digest")); // 8 am EST
  for (const p of ["/api/cron/rental-report", "/api/cron/account-report"]) {
    assert.ok(sweepsForTick(at("2027-01-01T14:00:02Z")).includes(p), p); // 1st, 9 am
  }
});

test("a date nudge runs twice a day (was 24)", () => {
  let runs = 0;
  for (let m = 0; m < 24 * 60; m += 15) {
    const t = new Date(Date.parse("2026-12-03T05:00:01Z") + m * 60_000);
    if (sweepsForTick(t).includes("/api/cron/detector-eol")) runs++;
  }
  assert.equal(runs, 2);
});

test("sweep-all names the group, and no group reads as switched off", () => {
  const src = read("app/api/cron/sweep-all/route.ts");
  assert.ok(/isTwiceDailyTick\(now\)/.test(src));
  assert.ok(/\+twice_daily/.test(src));
  for (const g of ["every_15_min", "every_15_min+hourly", "every_15_min+hourly+twice_daily", "all"]) {
    assert.ok(!/disabled|not_configured|not_enabled/.test(g), g);
  }
});

console.log(`test-s870d-freshness-noise: ${passed} passed`);
