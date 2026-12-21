// S881c: the trade is never told it may go in alone where the tenant was told
// it would not. Run: npx tsx scripts/test-s881c-trade-entry-basis.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { entryBasis, noticedUnitIds, tradeVisitText, type NoticeLogRow, type TradeUnitLine } from "../lib/entry-notice";

// A valid notice that covers the window is enough by itself.
assert.equal(entryBasis({ validNoticeCoversWindow: true, entryOk: null, moveAskedAt: null, moveAnswer: null }), "notice");
// No notice: only the tenant's yes allows it.
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: true, moveAskedAt: null, moveAnswer: null }), "consent");
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: null, moveAskedAt: null, moveAnswer: null }), "none");
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: false, moveAskedAt: null, moveAnswer: null }), "none");
// A moved time the tenant was asked about: an OK for the old time does not carry.
const asked = "2026-12-21T15:00:00Z";
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: true, moveAskedAt: asked, moveAnswer: null }), "none", "no answer is not a yes");
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: true, moveAskedAt: asked, moveAnswer: "no" }), "none");
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: null, moveAskedAt: asked, moveAnswer: "yes" }), "consent");

const unit = (over: Partial<TradeUnitLine>): TradeUnitLine => ({
  address: "12 Elm St, Unit 1", order: 1, expectedMinute: null, access: "landlord", mustAccess: false, note: null, ...over,
});
const base = {
  orgName: "Elm Rentals", jobTitle: "Furnace repair", building: "12 Elm St", date: "2026-12-22", start: 600, end: 840,
  buildingNotes: [], scope: null, landlordPhone: "416-555-0100",
};
const line = (u: TradeUnitLine, mayEnterAlone: boolean) =>
  tradeVisitText({ ...base, units: [u], mayEnterAlone }).body.split("\n").find((l) => l.startsWith("1. "))!;

// The bug: under 24 hours, a trade allowed to enter alone was told to enter.
for (const access of ["landlord", "entry_ok"] as const) {
  const l = line(unit({ access, entry: "none" }), true);
  assert.doesNotMatch(l, /enter on your own/, `${access}: no basis, no solo entry`);
  assert.match(l, /go in only if the tenant is home/);
  assert.match(l, /416-555-0100/);
  assert.doesNotMatch(line(unit({ access, entry: "none" }), false), /lets you in/, "nor is the landlord said to let them in");
}
// With a valid notice or the tenant's yes, the wording is as before.
assert.match(line(unit({ access: "landlord", entry: "notice" }), true), /tenant may be out; you may enter on your own/);
assert.match(line(unit({ access: "entry_ok", entry: "consent" }), true), /tenant OK if out; you may enter on your own/);
assert.match(line(unit({ access: "landlord" }), true), /you may enter on your own/, "older callers unchanged");
// A tenant who is home is simply home.
assert.match(line(unit({ access: "home", entry: "none" }), true), /tenant home/);
assert.doesNotMatch(line(unit({ access: "home", entry: "none" }), true), /go in only/);

// Which units count as noticed.
const n = (over: Partial<NoticeLogRow>): NoticeLogRow => ({
  unit_id: "u1", kind: "notice", valid_notice: true, method: "email", sent_to: 1, entry_date: "2026-12-22",
  window_start_minute: 600, window_end_minute: 840, created_at: "2026-12-20T15:00:00Z", ...over,
});
const w = { date: "2026-12-22", start: 600, end: 840 };
assert.deepEqual(noticedUnitIds([n({})], w), ["u1"]);
assert.deepEqual(noticedUnitIds([n({ method: "print", sent_to: 0 })], w), [], "a notice waiting to be printed has not reached the tenant");
assert.deepEqual(noticedUnitIds([n({ valid_notice: false })], w), []);
assert.deepEqual(noticedUnitIds([n({ entry_date: "2026-12-23" })], w), []);
assert.deepEqual(noticedUnitIds([n({})], { date: "2026-12-22", start: 540, end: 840 }), [], "the notice must cover the whole window");
assert.deepEqual(noticedUnitIds([n({})], { date: "2026-12-22", start: 660, end: 780 }), ["u1"], "a time inside the noticed window is covered");
// Cancelled, then booked again for the same day: the old notice is spent.
assert.deepEqual(noticedUnitIds([n({}), n({ kind: "cancel", valid_notice: false, created_at: "2026-12-20T18:00:00Z" })], w), []);
assert.deepEqual(
  noticedUnitIds([n({}), n({ kind: "cancel", valid_notice: false, created_at: "2026-12-20T18:00:00Z" }), n({ created_at: "2026-12-20T19:00:00Z" })], w),
  ["u1"],
  "a fresh notice after the cancel counts",
);

const server = readFileSync("lib/building-visit-server.ts", "utf8");
assert.match(server, /noticedUnitIds\(\(logErr \? \[\] : logged \?\? \[\]\) as NoticeLogRow\[\]/);
assert.match(server, /entry: entryBasis\(\{/);
console.log("PASS test-s881c-trade-entry-basis");
