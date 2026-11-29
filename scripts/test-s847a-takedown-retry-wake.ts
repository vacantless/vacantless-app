// S847a: npx tsx scripts/test-s847a-takedown-retry-wake.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { takedownRetryWakes, type RetryWakeRow } from "../lib/takedown-alerts";

const now = Date.parse("2026-11-28T21:50:00Z");
const m = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const row = (o: Partial<RetryWakeRow>): RetryWakeRow => ({
  channel: "kijiji",
  publish_status: "queued",
  attempt_count: 1,
  next_retry_at: iso(now - 4 * m),
  last_attempted_at: iso(now - 14 * m),
  ...o,
});
const none = { cloud: false, home: false };
assert.deepEqual(takedownRetryWakes([row({})], now), { cloud: true, home: false }, "Manitoba case: due Kijiji retry wakes the cloud robot");
assert.deepEqual(takedownRetryWakes([row({ channel: "zumper" })], now), { cloud: true, home: false });
assert.deepEqual(takedownRetryWakes([row({ channel: "rentals_ca" })], now), { cloud: false, home: true }, "Rentals.ca wakes the home runner");
assert.deepEqual(takedownRetryWakes([row({ next_retry_at: iso(now + 5 * m) })], now), none, "not due yet");
assert.deepEqual(takedownRetryWakes([row({ attempt_count: 0, next_retry_at: null })], now), none, "a first try is woken by the press, not here");
assert.deepEqual(takedownRetryWakes([row({ next_retry_at: iso(now - 3 * 60 * m) })], now), none, "stale retry does not wake forever");
assert.deepEqual(takedownRetryWakes([row({ publish_status: "skipped" })], now), none, "done");
assert.deepEqual(
  takedownRetryWakes([row({}), row({ channel: "zumper", publish_status: "submitting", last_attempted_at: iso(now - 5 * m) })], now),
  none,
  "a cloud try in flight: wait",
);
assert.deepEqual(
  takedownRetryWakes([row({}), row({ channel: "zumper", publish_status: "submitting", last_attempted_at: iso(now - 45 * m) })], now),
  { cloud: true, home: false },
  "a dead run (over 30 min) does not block",
);
assert.deepEqual(
  takedownRetryWakes([row({}), row({ channel: "rentals_ca", publish_status: "submitting", last_attempted_at: iso(now - 5 * m) })], now),
  { cloud: true, home: false },
  "home busy does not block cloud",
);
const route = readFileSync("app/api/cron/takedown-alerts/route.ts", "utf8");
assert.match(route, /runTakedownRetryWake\(admin\)/, "the 15-minute sweep calls the wake");
console.log("ok s847a takedown retry wake");
