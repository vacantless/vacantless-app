// S846e: npx tsx scripts/test-s846e-takedown-alerts.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { takedownAlertDue, type TakedownAlertRow } from "../lib/takedown-alerts";

const now = Date.parse("2026-11-28T20:00:00Z");
const h = 60 * 60_000;
const row = (o: Partial<TakedownAlertRow>): TakedownAlertRow => ({
  channel: "zumper",
  publish_status: "queued",
  error_code: null,
  last_attempted_at: new Date(now - h).toISOString(),
  next_retry_at: null,
  landlord_notified_at: null,
  ...o,
});
assert.equal(takedownAlertDue(row({ publish_status: "needs_operator", error_code: "takedown_failed" }), now), "failed");
assert.equal(takedownAlertDue(row({ publish_status: "needs_operator", error_code: "takedown_needs_signin" }), now), null, "sign-in has its own ask");
assert.equal(takedownAlertDue(row({ publish_status: "needs_operator", error_code: "takedown_failed", landlord_notified_at: "x" }), now), null, "once");
assert.equal(takedownAlertDue(row({}), now), null, "queued 1 h: still fine");
assert.equal(takedownAlertDue(row({ last_attempted_at: new Date(now - 7 * h).toISOString() }), now), "no_pickup");
assert.equal(takedownAlertDue(row({ channel: "rentals_ca", last_attempted_at: new Date(now - 7 * h).toISOString() }), now), null, "Rentals.ca waits 26 h");
assert.equal(takedownAlertDue(row({ channel: "rentals_ca", last_attempted_at: new Date(now - 27 * h).toISOString() }), now), "no_pickup");
assert.equal(
  takedownAlertDue(row({ last_attempted_at: new Date(now - 7 * h).toISOString(), next_retry_at: new Date(now - h).toISOString() }), now),
  null,
  "a retry that just came due is the robot working",
);
assert.equal(takedownAlertDue(row({ publish_status: "submitting" }), now), null);

assert.match(readFileSync("lib/cron-sweeps.ts", "utf8"), /\/api\/cron\/takedown-alerts/);
assert.match(readFileSync(".github/workflows/reminders.yml", "utf8"), /\/api\/cron\/takedown-alerts/);
const rt = readFileSync("lib/robot-takedown.ts", "utf8");
assert.match(rt, /triggerRentalsTakedown\(\)/);
assert.match(rt, /attempt_count: 0,\s*next_retry_at: null,\s*landlord_notified_at: null/);
assert.match(rt, /error_code\.neq\.takedown_needs_signin/);
const card = readFileSync("app/dashboard/properties/[id]/ads-still-up-card.tsx", "utf8");
assert.match(card, /try \$\{tries \+ 1\} of 3/);
assert.match(card, /down since/);
assert.doesNotMatch(card, /This takes a few hours/);
assert.match(readFileSync("supabase/migrations/0335_takedown_landlord_notified.sql", "utf8"), /landlord_notified_at timestamptz/);
console.log("test-s846e-takedown-alerts: all passed");
