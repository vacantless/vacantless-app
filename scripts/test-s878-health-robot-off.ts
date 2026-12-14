// S878: the 8 AM health email must not raise robot alarms for an account
// whose robot posting is off, nor call a form "failed" when there was no
// approved job to test with.
import assert from "node:assert/strict";
import { formCheckLines, isNoTestJob, robotPostsForOrg } from "../lib/form-check-health";

const now = new Date("2026-12-14T13:00:00Z");
const rows = [
  { channel: "kijiji", checked_at: "2026-12-14T12:06:05Z", ok: true, outcome: "submit_ready", filled_count: 17, detail: null },
  { channel: "zumper", checked_at: "2026-12-14T12:06:08Z", ok: false, outcome: "no_item", filled_count: null, detail: "no_approved_job" },
];
assert.deepEqual(formCheckLines({ checked: true, rows }, now), []);
assert.equal(isNoTestJob(rows[1]), true);

const broken = [rows[0], { ...rows[1], outcome: "no_form", detail: null }];
const lines = formCheckLines({ checked: true, rows: broken }, now);
assert.equal(lines.length, 1);
assert.match(lines[0], /Zumper form check failed/);

const otherNoItem = [rows[0], { ...rows[1], detail: "worker_skipped" }];
assert.equal(formCheckLines({ checked: true, rows: otherNoItem }, now).length, 1);

assert.equal(robotPostsForOrg({ posting_autopilot: false }), false);
assert.equal(robotPostsForOrg({ posting_autopilot: true }), true);
assert.equal(robotPostsForOrg({ posting_autopilot: null }), true);
console.log("PASS test-s878-health-robot-off");
