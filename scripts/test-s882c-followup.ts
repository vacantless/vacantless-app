// S882c: contractor follow-ups. Run: npx tsx scripts/test-s882c-followup.ts
import assert from "node:assert/strict";
import { appendHistory, buildFixEntry, buildOutcomeEntry, promptedKeys } from "../lib/visit-outcome";
import {
  bookedDay,
  contractorFollowUps,
  followUpMessage,
  followUpsForSweep,
  followUpsToRaise,
  localHour,
  rotateAccounts,
  stampPrompted,
  sweepHourOk,
  SWEEP_KINDS,
  SWEEP_MAX_AGE_DAYS,
  OFFER_QUIET_HOURS,
  OFFER_QUIET_HOURS_URGENT,
  type FollowAppointment,
  type FollowDispatch,
  type FollowJob,
} from "../lib/visit-outcome-followup";
import { TRADE_QUIET_HOURS, TRADE_QUIET_HOURS_URGENT } from "../lib/matters";
import { checkPlainLanguage } from "../lib/i18n/plain-words";
import { readFileSync } from "node:fs";

const today = "2026-12-21";
const nowMs = Date.parse("2026-12-21T14:00:00.000Z");
const job = (over: Partial<FollowJob> = {}): FollowJob => ({ id: "j1", title: "No heat in basement", status: "assigned", priority: "normal", ...over });
const appt = (over: Partial<FollowAppointment> = {}): FollowAppointment => ({ work_order_id: "j1", status: "confirmed", chosen_date: "2026-12-20", history: [], ...over });
const disp = (over: Partial<FollowDispatch> = {}): FollowDispatch => ({ id: "d1", work_order_id: "j1", dispatch_status: "scheduled", scheduled_for: "2026-12-20", offered_at: "2026-12-15T14:00:00.000Z", trade_name: "Acme Heating", ...over });
const outcome = (o: "done" | "not_finished" | "no_show", visitDate: string, more: { by?: "landlord" | "trade"; partDueOn?: string | null; at?: string } = {}) =>
  buildOutcomeEntry({ value: { outcome: o, note: null, tradeNote: null, partDueOn: more.partDueOn ?? null }, by: more.by ?? "landlord", visitDate, nowIso: more.at ?? `${visitDate}T20:00:00.000Z`, dispatchId: "d1" });
const run = (jobs: FollowJob[], appointments: FollowAppointment[], dispatches: FollowDispatch[], day = today, ms = nowMs, alreadyPrompted?: Set<string>) =>
  contractorFollowUps({ jobs, appointments, dispatches, today: day, nowMs: ms, alreadyPrompted });

// The same quiet hours as What's open, so the two never disagree.
assert.equal(OFFER_QUIET_HOURS, TRADE_QUIET_HOURS);
assert.equal(OFFER_QUIET_HOURS_URGENT, TRADE_QUIET_HOURS_URGENT);

assert.equal(bookedDay(appt(), disp()), "2026-12-20");
assert.equal(bookedDay(appt({ status: "collecting", chosen_date: null }), disp()), "2026-12-20");
assert.equal(bookedDay(null, disp({ dispatch_status: "quoted" })), null);

// 1. A booked day that passed with no outcome asks the landlord the next morning.
assert.deepEqual(run([job()], [appt()], [disp()], "2026-12-20"), []); // the day itself: not yet
const next = run([job()], [appt()], [disp()]);
assert.equal(next.length, 1);
assert.deepEqual(next[0], {
  key: "visit-outcome:j1:2026-12-20",
  kind: "visit_no_outcome",
  workOrderId: "j1",
  dispatchId: "d1",
  title: "No heat in basement",
  line: "The visit on Dec 20 has no result yet. Was the work done?",
  due: "2026-12-20",
  prompted: false,
});
// The same rows give the same key every time: raising it twice is one follow-up.
assert.deepEqual(run([job()], [appt()], [disp()], "2026-12-24").map((f) => f.key), ["visit-outcome:j1:2026-12-20"]);
// A date-only booking on the offer counts too, with no visit row.
assert.equal(run([job()], [], [disp()])[0].key, "visit-outcome:j1:2026-12-20");
// A closed or cancelled job raises nothing.
assert.deepEqual(run([job({ status: "completed" })], [appt()], [disp()]), []);
assert.deepEqual(run([job({ status: "cancelled" })], [appt()], [disp()]), []);
// A future visit raises nothing.
assert.deepEqual(run([job()], [appt({ chosen_date: "2026-12-23" })], [disp({ scheduled_for: "2026-12-23" })]), []);
// Once stamped it is still listed, but a sweep does not raise it again.
const stamped = stampPrompted([], ["visit-outcome:j1:2026-12-20"], "2026-12-21T14:00:00.000Z");
const again = run([job()], [appt({ history: stamped })], [disp()]);
assert.equal(again[0].prompted, true);
assert.deepEqual(followUpsToRaise(again), []);
assert.deepEqual(followUpsToRaise(next), next);
// Stamping twice adds nothing.
assert.equal(stampPrompted(stamped, ["visit-outcome:j1:2026-12-20"], "x").length, 1);
assert.equal(stampPrompted(stamped, ["a", "a", "b"], "x").length, 3);
assert.ok(promptedKeys(stampPrompted(stamped, ["b"], "x")).has("b"));
// Keys raised elsewhere can be passed in.
assert.equal(run([job()], [appt()], [disp()], today, nowMs, new Set(["visit-outcome:j1:2026-12-20"]))[0].prompted, true);

// The trade said done: no "what happened?", a "confirm" instead.
const saidDone = appendHistory([], outcome("done", "2026-12-20", { by: "trade" }));
const conf = run([job()], [appt({ history: saidDone })], [disp()]);
assert.deepEqual(conf.map((f) => f.kind), ["trade_says_done"]);
assert.equal(conf[0].key, "trade-done:j1:2026-12-20");
// Gate: that report belongs to that trade. With another trade's offer open it raises no "confirm it".
assert.deepEqual(run([job()], [appt({ status: "collecting", chosen_date: null, history: saidDone })], [disp({ id: "d2", dispatch_status: "offered", scheduled_for: null, offered_at: "2026-12-21T13:30:00.000Z" })]).map((f) => f.kind), []);

// 2. Not finished, waiting on a part: quiet until the date has passed, then once.
const waiting = appendHistory([], outcome("not_finished", "2026-12-12", { partDueOn: "2026-12-20" }));
const cleared = appt({ status: "collecting", chosen_date: null, history: waiting });
const open = disp({ scheduled_for: null });
assert.deepEqual(run([job({ status: "in_progress" })], [cleared], [open], "2026-12-20"), []); // due day itself
const due = run([job({ status: "in_progress" })], [cleared], [open]);
assert.deepEqual(due.map((f) => f.key), ["part-due:j1:2026-12-20"]);
assert.equal(due[0].line, "The part was expected Dec 20. Ask the trade, then book the return visit.");
const dueStamped = run([job({ status: "in_progress" })], [{ ...cleared, history: stampPrompted(waiting, [due[0].key], "x") }], [open]);
assert.deepEqual(followUpsToRaise(dueStamped), []);
// A return visit already booked: the part date needs no prompt.
assert.deepEqual(run([job({ status: "in_progress" })], [appt({ chosen_date: "2026-12-23", history: waiting })], [disp({ scheduled_for: "2026-12-23" })]), []);

// Not finished with no part date: raised when no return visit is booked after two days.
const stuck = appendHistory([], outcome("not_finished", "2026-12-19"));
assert.deepEqual(run([job({ status: "in_progress" })], [{ ...cleared, history: stuck }], [open], "2026-12-20"), []);
const ret = run([job({ status: "in_progress" })], [{ ...cleared, history: stuck }], [open]);
assert.deepEqual(ret.map((f) => f.key), ["return-visit:j1:2026-12-19"]);
assert.equal(ret[0].line, "The visit on Dec 19 did not finish the job. No new visit is booked yet.");
// Nobody came, not rebooked.
const ghost = appendHistory([], outcome("no_show", "2026-12-18"));
assert.equal(run([job()], [{ ...cleared, history: ghost }], [open])[0].line, "Nobody came on Dec 18. No new visit is booked yet.");

// The tenant says it is not fixed.
const notFixed = appendHistory([], outcome("done", "2026-12-15"), buildFixEntry({ answer: "no", words: "still cold", nowIso: "2026-12-21T09:00:00.000Z" }));
const nf = run([job({ status: "in_progress" })], [appt({ status: "collecting", chosen_date: null, history: notFixed })], []);
assert.deepEqual(nf.map((f) => f.key), ["not-fixed:j1:2026-12-21T09:00:00.000Z"]);
assert.ok(!nf[0].line.includes("still cold")); // their words stay on the job card
// An old booked day left on a job that was closed and reopened is not asked about again.
assert.deepEqual(run([job({ status: "in_progress" })], [appt({ chosen_date: "2026-12-15", history: notFixed })], []).map((f) => f.kind), ["not_fixed"]);

// 3. An offer with no answer.
const offered = disp({ dispatch_status: "offered", scheduled_for: null, offered_at: "2026-12-20T15:00:00.000Z" }); // 23 hours ago
assert.deepEqual(run([job()], [], [offered]), []);
const quiet = run([job()], [], [{ ...offered, offered_at: "2026-12-20T13:00:00.000Z" }]); // 25 hours
assert.deepEqual(quiet.map((f) => f.key), ["offer-quiet:d1"]);
assert.equal(quiet[0].line, "Acme Heating has not answered the offer. Call them or send it to someone else.");
// Urgent: after one hour.
assert.deepEqual(run([job({ priority: "urgent" })], [], [{ ...offered, offered_at: "2026-12-21T13:30:00.000Z" }]), []);
assert.equal(run([job({ priority: "urgent" })], [], [{ ...offered, offered_at: "2026-12-21T12:59:00.000Z" }]).length, 1);
// An answered offer is not quiet.
assert.deepEqual(run([job()], [], [{ ...offered, dispatch_status: "accepted", offered_at: "2026-12-10T13:00:00.000Z" }]), []);

// Nothing here auto-dispatches or approves: the output is words and keys only.
for (const f of [...next, ...conf, ...due, ...ret, ...nf, ...quiet]) {
  assert.deepEqual(Object.keys(f).sort(), ["dispatchId", "due", "key", "kind", "line", "prompted", "title", "workOrderId"]);
  assert.deepEqual(checkPlainLanguage(f.line), [], f.line);
  assert.ok(!/[—()&/]/.test(f.line), f.line);
}

// --- Round 3: what the sweep emails, and when ----------------------------------------
assert.deepEqual([...SWEEP_KINDS], ["visit_no_outcome", "part_due", "not_fixed"]);
// A booked day with no result and a late part: 8 am to 8 pm. "Not fixed": to 9 pm. Never overnight.
for (const k of ["visit_no_outcome", "part_due"] as const) {
  assert.deepEqual([7, 8, 19, 20, 23, 2].map((h) => sweepHourOk(k, h)), [false, true, true, false, false, false], k);
}
assert.deepEqual([7, 8, 20, 21, 23, 2].map((h) => sweepHourOk("not_fixed", h)), [false, true, true, false, false, false]);
for (const k of ["offer_no_answer", "trade_says_done", "return_unbooked"] as const) assert.equal(sweepHourOk(k, 10), false, `${k} stays on What's open`);
const mixed = [...next, ...conf, ...due, ...ret, ...nf, ...quiet];
assert.deepEqual(followUpsForSweep(mixed, 10, today).map((f) => f.kind), ["visit_no_outcome", "part_due", "not_fixed"]);
assert.deepEqual(followUpsForSweep(mixed, 20, today).map((f) => f.kind), ["not_fixed"]);
assert.deepEqual(followUpsForSweep(mixed, 3, today), []);
// Already raised: not sent again.
assert.deepEqual(followUpsForSweep(again, 10, today), []);
// An old one is left to What's open, so a first run does not mail about old jobs.
assert.equal(followUpsForSweep(next, 10, "2027-01-03").length, 1); // day 14
assert.equal(followUpsForSweep(next, 10, "2027-01-04").length, 0);
assert.equal(SWEEP_MAX_AGE_DAYS, 14);
assert.equal(localHour(new Date("2026-12-21T14:00:00.000Z"), "America/Toronto"), 9);
assert.equal(localHour(new Date("2026-12-21T05:30:00.000Z"), "America/Toronto"), 0);
assert.equal(localHour(new Date("2026-12-21T14:00:00.000Z"), null), 9);
// One message per account, listing each job.
const one = followUpMessage(next);
assert.deepEqual(one, { subject: "A repair needs you: No heat in basement", itemsText: "No heat in basement. The visit on Dec 20 has no result yet. Was the work done?", count: "1 repair" });
const three = followUpMessage(followUpsForSweep(mixed, 10, today));
assert.equal(three.subject, "3 repairs need you");
assert.equal(three.count, "3 repairs");
assert.equal(three.itemsText.split("\n").length, 3);
assert.ok(!/[—()&/]/.test(`${one.subject} ${three.subject} ${three.itemsText}`));

// Round 4: accounts are worked in id order with the start moved on each quarter-hour.
const accts = ["c", "a", "d", "b"].map((id) => ({ id }));
const q = 15 * 60_000;
assert.deepEqual(rotateAccounts(accts, 0).map((a) => a.id), ["a", "b", "c", "d"]);
assert.deepEqual(rotateAccounts(accts, q).map((a) => a.id), ["b", "c", "d", "a"]);
assert.deepEqual(rotateAccounts(accts, 3 * q + 5).map((a) => a.id), ["d", "a", "b", "c"]);
// Over one full turn every account is first once, so none is starved by a run that stops early.
assert.deepEqual([0, 1, 2, 3].map((i) => rotateAccounts(accts, i * q)[0].id).sort(), ["a", "b", "c", "d"]);
assert.deepEqual(rotateAccounts([], 123), []);
assert.equal(accts[0].id, "c", "the input is not reordered");
{
  const route = readFileSync("app/api/cron/visit-outcome-followups/route.ts", "utf8");
  // A run stopped by the time budget is not ok, and says how many accounts it did not reach.
  assert.match(route, /const queue = rotateAccounts\(\(orgRows \?\? \[\]\) as OrgRow\[\], now\.getTime\(\)\);/);
  assert.match(route, /summary\.notReached = queue\.length - summary\.orgs;[\s\S]{0,200}break;/);
  assert.match(route, /summary\.ok = summary\.failed === 0 && summary\.notReached === 0;/);
  assert.ok(route.indexOf("summary.notReached = queue.length - summary.orgs;") < route.indexOf("summary.orgs++;"), "counted before the next account is started");
}

console.log("test-s882c-followup: ok");
