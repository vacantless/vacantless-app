// S882c: visit outcomes and "Is it fixed?". Run: npx tsx scripts/test-s882c-visit-outcome.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  appendHistory,
  buildFixEntry,
  buildOfferEndedEntry,
  buildOutcomeEntry,
  calledOffLine,
  doneChoiceHint,
  fixSummary,
  fixSummaryLine,
  visitCalledOff,
  canRecordOutcome,
  fixAnswerEffects,
  fixCheckEmailOn,
  FIX_CHECK_EVENT_KEY,
  fixCheckState,
  fixEntries,
  landlordOutcomeBanner,
  landlordOutcomeLine,
  landlordVisitLines,
  latestOutcome,
  needsReturnVisit,
  noShowCount,
  outcomeEffects,
  outcomeEntries,
  outcomeVisitDate,
  pendingPart,
  promptedKeys,
  tradeCarryForward,
  tradeSaysDone,
  validateFixAnswer,
  validateOutcomeInput,
  HISTORY_CAP,
  OUTCOME_ERROR,
  OUTCOME_FLASH,
  type ValidOutcome,
} from "../lib/visit-outcome";
import { checkPlainLanguage } from "../lib/i18n/plain-words";
import { getNotificationEvent, NOTIFICATION_EVENTS } from "../lib/notifications";
import { eventIsOn, eventNotStartedNote, OPT_IN_EVENT_KEYS } from "../lib/message-catalog";
import { LATE_RENT_SWEEP_REGISTERED } from "../lib/late-rent";

const today = "2026-12-21";
const v = (over: Partial<ValidOutcome>): ValidOutcome => ({ outcome: "not_finished", note: null, tradeNote: null, partDueOn: null, ...over });
const entry = (over: Partial<ValidOutcome>, more: Partial<Parameters<typeof buildOutcomeEntry>[0]> = {}) =>
  buildOutcomeEntry({ value: v(over), by: "landlord", visitDate: "2026-12-18", nowIso: "2026-12-19T14:00:00.000Z", dispatchId: "d1", tradeName: "Acme Heating", ...more });

// --- Validation ---------------------------------------------------------------
assert.deepEqual(validateOutcomeInput({ outcome: "banana" }, "landlord", today), { ok: false, code: "outcome" });
assert.deepEqual(validateOutcomeInput({ outcome: "no_show" }, "trade", today), { ok: false, code: "trade_no_show" });
assert.equal(validateOutcomeInput({ outcome: "no_show" }, "landlord", today).ok, true);
// A part date must be real and not in the past; today is fine.
assert.deepEqual(validateOutcomeInput({ outcome: "not_finished", partDueOn: "2026-12-20" }, "trade", today), { ok: false, code: "part_date" });
assert.deepEqual(validateOutcomeInput({ outcome: "not_finished", partDueOn: "2026-02-30" }, "trade", today), { ok: false, code: "part_date" });
assert.equal(validateOutcomeInput({ outcome: "not_finished", partDueOn: today }, "trade", today).ok, true);
// A part date only belongs to "not finished".
const doneWithPart = validateOutcomeInput({ outcome: "done", partDueOn: "2027-01-05", tradeNote: "x" }, "landlord", today);
assert.ok(doneWithPart.ok && doneWithPart.value.partDueOn === null && doneWithPart.value.tradeNote === null);
// Notes are trimmed and bounded; a trade has no "note for the trade".
const long = validateOutcomeInput({ outcome: "not_finished", note: `  needs   a\nvalve ${"x".repeat(900)}`, tradeNote: "bring the valve" }, "trade", today);
assert.ok(long.ok && long.value.note!.length === 500 && long.value.note!.startsWith("needs a valve") && long.value.tradeNote === null);
const ll = validateOutcomeInput({ outcome: "not_finished", note: "he was rude", tradeNote: "bring the valve", partDueOn: "2027-01-05" }, "landlord", today);
assert.ok(ll.ok && ll.value.tradeNote === "bring the valve" && ll.value.partDueOn === "2027-01-05");

assert.equal(canRecordOutcome("open"), true);
assert.equal(canRecordOutcome("in_progress"), true);
assert.equal(canRecordOutcome("completed"), false);
assert.equal(canRecordOutcome("cancelled"), false);
assert.equal(outcomeVisitDate("2026-12-18", today), "2026-12-18");
assert.equal(outcomeVisitDate("2026-12-28", today), today); // came early
assert.equal(outcomeVisitDate(null, today), today);

// --- What each outcome does ---------------------------------------------------
// Not finished: never closes, never tells the tenant, reopens booking.
for (const by of ["landlord", "trade"] as const) {
  for (const status of ["open", "assigned", "in_progress"]) {
    const e = outcomeEffects("not_finished", by, status);
    assert.equal(e.closeJob, false);
    assert.equal(e.tellTenantDone, false);
    assert.equal(e.reopenBooking, true);
    assert.equal(e.needsLandlord, true);
  }
}
assert.equal(outcomeEffects("not_finished", "trade", "assigned").jobStatus, "in_progress");
assert.equal(outcomeEffects("not_finished", "trade", "in_progress").jobStatus, null);
// Nobody came: back to the landlord, nothing closes, the tenant hears nothing.
assert.deepEqual(outcomeEffects("no_show", "landlord", "assigned"), { closeJob: false, tellTenantDone: false, reopenBooking: true, jobStatus: null, needsLandlord: true });
// Done by the landlord closes. Done by the trade is a report only.
assert.deepEqual(outcomeEffects("done", "landlord", "assigned"), { closeJob: true, tellTenantDone: true, reopenBooking: false, jobStatus: null, needsLandlord: false });
assert.deepEqual(outcomeEffects("done", "trade", "assigned"), { closeJob: false, tellTenantDone: false, reopenBooking: false, jobStatus: null, needsLandlord: true });
// The tenant is only ever told "done" together with closing.
for (const o of ["done", "not_finished", "no_show"] as const) for (const by of ["landlord", "trade"] as const) {
  const e = outcomeEffects(o, by, "assigned");
  assert.ok(!e.tellTenantDone || e.closeJob);
}

// --- The history list ---------------------------------------------------------
const legacy = [{ date: "2026-12-10", start: 540, end: 720, replaced_at: "2026-12-09T10:00:00Z" }];
const h1 = appendHistory(legacy, entry({ note: "landlord only: he was rude", tradeNote: "bring the valve", partDueOn: "2027-01-05" }, { start: 540, end: 720 }));
assert.equal(h1.length, 2);
assert.deepEqual(h1[0], legacy[0]); // older entries are kept as they were
assert.equal(outcomeEntries(h1).length, 1);
assert.equal(outcomeEntries("nonsense").length, 0);
assert.equal(outcomeEntries([{ kind: "outcome", outcome: "weird", visit_date: "2026-12-18", at: "x" }, null, 4]).length, 0);
assert.equal(appendHistory(Array.from({ length: 60 }, (_, i) => ({ i }))).length, HISTORY_CAP);
const first = outcomeEntries(h1)[0];
assert.equal(first.visit_date, "2026-12-18");
assert.equal(first.start, 540);
assert.equal(first.dispatch_id, "d1");
assert.deepEqual(pendingPart(h1), { dueOn: "2027-01-05", since: "2026-12-18" });
assert.equal(needsReturnVisit(h1, "in_progress")?.outcome, "not_finished");
assert.equal(needsReturnVisit(h1, "completed"), null);

// The return visit carries the earlier outcome to the trade, without the landlord's own note.
const carry = tradeCarryForward(h1, "d1");
assert.equal(carry.length, 1);
assert.match(carry[0], /Visit 1, Dec 18\. Not finished\./);
assert.match(carry[0], /Part expected Jan 5\./);
assert.match(carry[0], /From the landlord: bring the valve/);
assert.ok(!carry.join(" ").includes("rude"), "a landlord's own note must never reach the trade");
// The landlord sees their own note.
const mine = landlordVisitLines(h1)[0];
assert.equal(mine.note, "landlord only: he was rude");
assert.equal(mine.noteFrom, "you");
assert.equal(mine.line, "Dec 18. They came but did not finish. A part is expected Jan 5.");

// A trade's own note is shown back to that trade, and to the landlord.
const h2 = appendHistory([], entry({ note: "igniter cracked, ordered" }, { by: "trade" }));
assert.match(tradeCarryForward(h2, "d1")[0], /Your note: igniter cracked, ordered/);
// Gate: trade A's note is never shown to trade B (or to a link with no offer id).
assert.ok(!tradeCarryForward(h2, "other").join(" ").includes("igniter"), "another trade's note must not be shown");
assert.ok(!tradeCarryForward(h2, null).join(" ").includes("igniter"));
assert.match(tradeCarryForward(h2, "other")[0], /^Visit 1, Dec 18\. Not finished\.$/);
assert.equal(landlordVisitLines(h2)[0].noteFrom, "trade");

// Nobody came: on the landlord's record, against the offer, not in the trade's brief.
const h3 = appendHistory(h2, entry({ outcome: "no_show", note: "second time" }, { visitDate: "2026-12-20", nowIso: "2026-12-21T13:00:00.000Z" }));
assert.equal(noShowCount(h3), 1);
assert.equal(noShowCount(h3, "d1"), 1);
assert.equal(noShowCount(h3, "d2"), 0);
assert.equal(tradeCarryForward(h3, "d1").length, 1);
assert.ok(!tradeCarryForward(h3, "d1").join(" ").includes("second time"));
assert.equal(latestOutcome(h3)?.outcome, "no_show");
assert.equal(pendingPart(h3), null); // a later visit replaces the wait
assert.equal(landlordOutcomeLine(latestOutcome(h3)!), "Dec 20. Nobody came.");

// The trade says done: a report, shown to the landlord to confirm.
const h4 = appendHistory(h1, entry({ outcome: "done" }, { by: "trade", visitDate: "2027-01-06", nowIso: "2027-01-06T20:00:00.000Z" }));
const nowD1 = { dispatchId: "d1", bookedDay: "2027-01-06" };
assert.equal(tradeSaysDone(h4, "in_progress", nowD1)?.visit_date, "2027-01-06");
assert.equal(tradeSaysDone(h4, "completed", nowD1), null);
assert.equal(tradeSaysDone(h1, "in_progress", nowD1), null);
// Gate blocker 3: one trade's "done" must not stick to the next trade.
assert.equal(tradeSaysDone(h4, "in_progress", { dispatchId: "d2", bookedDay: null }), null, "another trade now has the job");
assert.equal(tradeSaysDone(h4, "in_progress", { dispatchId: null, bookedDay: null }), null, "no offer is open");
assert.equal(tradeSaysDone(h4, "in_progress", { dispatchId: "d1", bookedDay: "2027-01-20" }), null, "a later visit is booked");
assert.equal(tradeSaysDone(h4, "in_progress", { dispatchId: "d1", bookedDay: null })?.visit_date, "2027-01-06");
const doneThenNo = appendHistory(h4, buildFixEntry({ answer: "no", words: "still cold", nowIso: "2027-01-07T09:00:00.000Z" }));
assert.equal(tradeSaysDone(doneThenNo, "in_progress", nowD1), null, "the tenant has since said it is not fixed");
assert.equal(landlordOutcomeBanner({ history: h4, jobStatus: "in_progress", bookedDay: null, dispatchId: "d2" }), null, "no green banner for the next trade");
assert.equal(needsReturnVisit(h4, "in_progress"), null);
assert.equal(tradeCarryForward(h4, "d1").length, 2);
assert.match(tradeCarryForward(h4, "d1")[1], /Visit 2, Jan 6\. Reported done\./);

// --- Landlord banner ------------------------------------------------------------
assert.equal(landlordOutcomeBanner({ history: [], jobStatus: "assigned", bookedDay: "2027-01-20", dispatchId: "d1" }), null);
const b1 = landlordOutcomeBanner({ history: h1, jobStatus: "in_progress", bookedDay: null, dispatchId: "d1" })!;
assert.equal(b1.tone, "amber");
assert.deepEqual(b1.lines, ["Dec 18. They came but did not finish. A part is expected Jan 5.", "The tenant was not told the work is done.", "Book the return visit below."]);
assert.equal(landlordOutcomeBanner({ history: h1, jobStatus: "in_progress", bookedDay: "2027-01-20", dispatchId: "d1" })!.lines[2], "The return visit is booked.");
const b3 = landlordOutcomeBanner({ history: h3, jobStatus: "assigned", bookedDay: null, dispatchId: "d1" })!;
assert.equal(b3.tone, "red");
assert.equal(b3.lines[1], "The job is back with you. Rebook this trade or cancel the offer.");
const b4 = landlordOutcomeBanner({ history: h4, jobStatus: "in_progress", bookedDay: "2027-01-06", dispatchId: "d1" })!;
assert.deepEqual(b4, { tone: "green", lines: ["Jan 6. The trade says the work is done.", "Confirm it to close the job."] });
assert.equal(landlordOutcomeBanner({ history: h4, jobStatus: "completed", bookedDay: null, dispatchId: "d1" }), null);

// --- Is it fixed? ---------------------------------------------------------------
assert.deepEqual(validateFixAnswer("maybe", ""), { ok: false, code: "answer" });
assert.deepEqual(validateFixAnswer("no", "  "), { ok: false, code: "words" });
assert.deepEqual(validateFixAnswer("no", "still   cold\nat night"), { ok: true, value: { answer: "no", words: "still cold at night" } });
assert.deepEqual(validateFixAnswer("yes", ""), { ok: true, value: { answer: "yes", words: null } });
assert.deepEqual(fixAnswerEffects("no"), { reopenJob: true, tellTrade: false, needsLandlord: true });
assert.deepEqual(fixAnswerEffects("yes"), { reopenJob: false, tellTrade: false, needsLandlord: false });

// A closed job asks, inside the window only.
const day = "2027-01-08";
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2027-01-07", history: h4, today: day }), { state: "ask" });
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2026-11-01", history: h4, today: day }), { state: "none" });
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2026-12-09", history: h4, today: day }), { state: "ask" }); // day 30
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2026-12-08", history: h4, today: day }), { state: "none" }); // day 31
assert.deepEqual(fixCheckState({ jobStatus: "assigned", completedOn: null, history: h4, today: day }), { state: "none" });
// Gate: a closed job with no close date cannot be bounded, so it is not asked forever.
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: null, history: h4, today: "2031-01-01" }), { state: "none" });
// Gate: an expired link is not asked, even inside the window.
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2027-01-07", history: h4, today: day, linkExpired: true }), { state: "none" });
// Yes stamps it verified.
const yes = appendHistory(h4, buildFixEntry({ answer: "yes", words: null, nowIso: "2027-01-08T15:00:00.000Z" }));
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2027-01-07", history: yes, today: day }), { state: "verified", at: "2027-01-08T15:00:00.000Z" });
// A "yes" from before the job was closed again does not count for the new close.
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2027-01-15", history: yes, today: "2027-01-16" }), { state: "ask" });
// No reopens: the open job shows their words, and no trade sees them.
const no = appendHistory(h4, buildFixEntry({ answer: "no", words: "still cold at night", nowIso: "2027-01-08T15:00:00.000Z", where: "12 Elm St, Unit B", unitId: "u2", wasCompletedOn: "2027-01-07" }));
assert.deepEqual(fixCheckState({ jobStatus: "in_progress", completedOn: null, history: no, today: day }), { state: "not_fixed", at: "2027-01-08T15:00:00.000Z", words: "still cold at night", where: "12 Elm St, Unit B", wasCompletedOn: "2027-01-07" });
assert.equal(fixEntries(no).length, 1);
assert.ok(!tradeCarryForward(no, "d1").join(" ").includes("cold"), "tenant words must never reach the trade");
const bNo = landlordOutcomeBanner({ history: no, jobStatus: "in_progress", bookedDay: null, dispatchId: "d1" })!;
assert.equal(bNo.tone, "red");
// The close date a "no" clears is kept, and the landlord is warned what that does to reports.
assert.deepEqual(bNo.lines, [
  "The tenant says it is not fixed.",
  "They wrote: still cold at night",
  "The job is open again. No trade was told.",
  "It was closed on Jan 7.",
  "Its cost is out of your reports until you close it again.",
]);
assert.equal(fixEntries(no)[0].was_completed_on, "2027-01-07");
assert.equal(buildFixEntry({ answer: "yes", words: null, nowIso: "x", wasCompletedOn: "2027-01-07" }).was_completed_on, null);
// Closed again after a "no": the tenant is asked again.
assert.deepEqual(fixCheckState({ jobStatus: "completed", completedOn: "2027-01-10", history: no, today: "2027-01-11" }), { state: "ask" });
// A visit result after the "no" moves the job on from "not fixed".
const after = appendHistory(no, entry({ outcome: "not_finished" }, { visitDate: "2027-01-09", nowIso: "2027-01-09T18:00:00.000Z" }));
assert.deepEqual(fixCheckState({ jobStatus: "in_progress", completedOn: null, history: after, today: "2027-01-10" }), { state: "none" });

// Gate blocker 4: one unit's "yes" does not answer for the whole building.
const unitYes = appendHistory(h4, buildFixEntry({ answer: "yes", words: null, nowIso: "2027-01-08T15:00:00.000Z", unitId: "u1", where: "Unit A" }));
const closed = { jobStatus: "completed", completedOn: "2027-01-07", history: unitYes, today: day };
assert.equal(fixCheckState({ ...closed, unitId: "u1" }).state, "verified");
assert.equal(fixCheckState({ ...closed, unitId: "u2" }).state, "ask", "another unit is still asked");
assert.equal(fixCheckState({ ...closed, unitId: null }).state, "ask");
// The landlord sees "1 of 3 units", never "verified", for a building job.
assert.deepEqual(fixSummary({ ...closed, unitCount: 3 }), { state: "units", yes: 1, of: 3 });
assert.equal(fixSummaryLine(fixSummary({ ...closed, unitCount: 3 })), "1 of 3 units say it is fixed.");
assert.equal(fixSummary({ ...closed, history: h4, unitCount: 3 }).state, "waiting");
// A single-unit job is verified by its one tenant.
assert.deepEqual(fixSummary({ jobStatus: "completed", completedOn: "2027-01-07", history: yes, today: day, unitCount: 1 }), { state: "verified", at: "2027-01-08T15:00:00.000Z" });
assert.equal(fixSummaryLine(fixSummary({ jobStatus: "completed", completedOn: "2027-01-07", history: yes, today: day, unitCount: 1 })), "The tenant confirmed it is fixed on Jan 8.");
assert.equal(fixSummary({ jobStatus: "in_progress", completedOn: null, history: yes, today: day, unitCount: 1 }).state, "none");
// Any one "no" reopens, and stays "not fixed" even when another unit says yes after it.
const noThenOtherYes = appendHistory(no, buildFixEntry({ answer: "yes", words: null, nowIso: "2027-01-08T16:00:00.000Z", unitId: "u1" }));
assert.equal(fixCheckState({ jobStatus: "in_progress", completedOn: null, history: noThenOtherYes, today: day }).state, "not_fixed");
// The same unit taking its "no" back with a later "yes" clears it.
const noThenSameYes = appendHistory(no, buildFixEntry({ answer: "yes", words: null, nowIso: "2027-01-12T16:00:00.000Z", unitId: "u2" }));
assert.equal(fixCheckState({ jobStatus: "in_progress", completedOn: null, history: noThenSameYes, today: day }).state, "none");

// Gate blocker 6: a confirmed visit whose offer ended is flagged for the landlord, and nobody is messaged.
const off = appendHistory([], buildOfferEndedEntry({ date: "2027-01-20", start: 540, end: 720, nowIso: "2027-01-12T10:00:00.000Z", reason: "offer_cancelled" }));
assert.deepEqual(visitCalledOff(off, null), { day: "2027-01-20", at: "2027-01-12T10:00:00.000Z" });
assert.equal(visitCalledOff(off, "2027-01-25"), null, "a new visit is booked");
assert.equal(visitCalledOff([{ date: "2027-01-20", start: 1, end: 2, cancelled_at: "x" }], null), null, "an ordinary cancel already told the units");
assert.equal(calledOffLine("2027-01-20"), "The tenant was told Jan 20. Let them know.");
const bOff = landlordOutcomeBanner({ history: off, jobStatus: "assigned", bookedDay: null, dispatchId: null })!;
assert.deepEqual(bOff, { tone: "red", lines: ["The visit on Jan 20 is off. The trade is no longer on the job.", "The tenant was told Jan 20. Let them know."] });
assert.equal(landlordOutcomeBanner({ history: off, jobStatus: "assigned", bookedDay: "2027-01-25", dispatchId: "d2" }), null);

// The "done" choice says what is true for this job.
assert.equal(doneChoiceHint(true), "Closes the job. The tenant gets the usual done email.");
assert.equal(doneChoiceHint(false), "Closes the job. No message goes to the tenant.");

// The automatic mention is OFF unless switched on.
// Round 3: the env flag is gone. The switch is the message's own row, and no row means off.
assert.equal(fixCheckEmailOn(null), false);
assert.equal(fixCheckEmailOn(undefined), false);
assert.equal(fixCheckEmailOn({ enabled: false }), false);
assert.equal(fixCheckEmailOn({ enabled: null }), false);
assert.equal(fixCheckEmailOn({ enabled: true }), true);
assert.equal(FIX_CHECK_EVENT_KEY, "dispatch.fix_check.tenant");
{
  const fixEvent = getNotificationEvent(FIX_CHECK_EVENT_KEY)!;
  assert.equal(fixEvent.audience, "tenant");
  assert.ok(fixEvent.tokens.includes("fix_url") && fixEvent.defaultBody.includes("{{fix_url}}"));
  // "Every message we send" shows it off until a row turns it on.
  assert.ok(OPT_IN_EVENT_KEYS.has(FIX_CHECK_EVENT_KEY));
  assert.equal(eventIsOn(fixEvent, null), false);
  assert.equal(eventIsOn(fixEvent, { enabled: true }), true);
  const done = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
  assert.ok(!/FIX_CHECK_IN_DONE_EMAIL|process\.env\.FIX_CHECK/.test(done), "no env flag left");
  // The row is read, scoped to the account, before the email is sent.
  const readAt = done.indexOf('.eq("event_key", FIX_CHECK_EVENT_KEY)');
  const sendAt = done.indexOf("eventKey: FIX_CHECK_EVENT_KEY");
  assert.ok(readAt > 0 && sendAt > readAt);
  assert.match(done.slice(readAt - 200, sendAt), /\.eq\("organization_id", org\.id\)[\s\S]*fixCheckEmailOn\(fixSwitch/);
  for (const text of [fixEvent.label, fixEvent.description]) assert.ok(!/[\u2014()&/]/.test(text), text);
}

assert.equal(promptedKeys([{ kind: "prompted", key: "a", at: "x" }, { kind: "outcome" }]).has("a"), true);

// --- Landlord copy follows the plain-language rules -----------------------------
const copy = [
  ...Object.values(OUTCOME_FLASH),
  ...Object.values(OUTCOME_ERROR),
  ...b1.lines, ...b3.lines, ...b4.lines, bNo.lines[0], bNo.lines[2], bNo.lines[3], bNo.lines[4], ...bOff.lines,
  doneChoiceHint(true), doneChoiceHint(false), "1 of 3 units say it is fixed.", "The tenant has not said if it is fixed.",
  landlordOutcomeBanner({ history: h3, jobStatus: "assigned", bookedDay: "2027-01-20", dispatchId: "d1" })!.lines[1],
];
for (const line of copy) {
  assert.deepEqual(checkPlainLanguage(line), [], `plain language: ${line}`);
  assert.ok(!/[—()&/]/.test(line), `no dashes, brackets, & or /: ${line}`);
  assert.ok(!/^Nothing\b/.test(line), line);
}

// --- Source pins ----------------------------------------------------------------
const server = readFileSync("lib/visit-outcome-server.ts", "utf8");
// Every query in the server file names the account, except the two token lookups.
const statements = server.split(".from(").slice(1).map((chunk) => chunk.split(";")[0]);
assert.ok(statements.length >= 20);
const unscoped = statements.filter((q) => !q.includes('.eq("organization_id"') && !q.includes("organization_id: "));
assert.equal(unscoped.length, 3, "only the three token lookups may run without an account filter");
for (const q of unscoped) assert.match(q, /_token", token\)/);
// Every write checks its error.
const writes = [...server.matchAll(/\.(?:update|insert)\(/g)];
assert.ok(writes.length >= 10);
for (const w of writes) {
  // The destructured { error } sits just before the query; the check just after.
  // (The guarded history write builds the query first and awaits it a few lines on.)
  const before = server.slice(Math.max(0, (w.index ?? 0) - 160), (w.index ?? 0) + 420);
  assert.match(before, /\{ (?:data(?:: \w+)?, )?error(?:: \w+)? \} = await/, `a write without an error check near: ${server.slice(w.index ?? 0, (w.index ?? 0) + 80)}`);
}
// The server file sends nothing.
assert.ok(!/sendOrgNotification|sendTenantMessageEmail|sendSms|from "@\/lib\/email"/.test(server), "the outcome server file must not send");
// "Not finished" never reaches the code that tells the tenant the work is done.
const actions = readFileSync("app/dashboard/maintenance/outcome-actions.ts", "utf8");
assert.match(actions, /effects\.closeJob/);
assert.ok(!actions.includes("dispatch.completed.tenant"), "the outcome action never sends the done email itself");
const tradeActions = readFileSync("app/job/[token]/actions.ts", "utf8");
assert.match(tradeActions, /by: "trade"/);
assert.ok(!/tradeRecordOutcome[\s\S]*dispatch\.completed\.tenant/.test(tradeActions), "a trade's report never emails the tenant");
// The tenant's answer goes through the pure rule and never to a trade.
const repair = readFileSync("app/repair/[token]/actions.ts", "utf8");
assert.match(repair, /recordFixAnswer/);
assert.ok(!/sendTradeDispatchInvite|dispatch\./.test(repair), "the tenant's answer never contacts a trade");

// Round 3 gate, blocker 3: the Automations page must not show an opt-in message as on, or Save
// (pressed after editing the wording) writes enabled true and starts tenant emails.
{
  const auto = readFileSync("app/dashboard/automations/page.tsx", "utf8");
  assert.ok(!/row \? row\.enabled : true|r \? r\.enabled : true/.test(auto), "no 'no row means on' left on the Automations page");
  assert.match(auto, /return eventIsOn\(e, r\);/);
  assert.match(auto, /const enabled = calendarUnavailable \? false : eventIsOn\(event, row\);/);
  assert.match(auto, /defaultChecked=\{enabled\}/);
  // Every default-off event reads off with no row, here and on Every message.
  const optIn = NOTIFICATION_EVENTS.filter((e) => OPT_IN_EVENT_KEYS.has(e.key) || e.sendMode === "approve_to_send");
  assert.deepEqual(optIn.map((e) => e.key).sort(), [
    "dispatch.fix_check.tenant",
    "leasing.listing_health",
    "leasing.rent_increase_tenant_notice",
    "leasing.seasonal_ac_startup",
    "leasing.seasonal_dryer_vent",
    "leasing.seasonal_eavestrough",
    "leasing.seasonal_furnace_filter",
    "leasing.seasonal_heat_on",
    "leasing.seasonal_smoke_co_test",
    "leasing.seasonal_water_shutoff",
    "leasing.seasonal_water_turnon",
    "leasing.seasonal_winter_walkways",
  ]);
  for (const e of optIn) {
    assert.equal(eventIsOn(e, null), false, `${e.key} is off with no row`);
    assert.equal(eventIsOn(e, { enabled: true }), true);
  }
  // A plain event is still on with no row.
  assert.equal(eventIsOn(getNotificationEvent("dispatch.completed.tenant")!, null), true);
}
// Round 3 gate, item 6: the late-rent message does not read "On" before its sweep is registered.
{
  assert.equal(LATE_RENT_SWEEP_REGISTERED, false);
  assert.equal(eventNotStartedNote("leasing.landlord_rent_late"), "Begins once late-rent checks are switched on.");
  assert.equal(eventNotStartedNote("leasing.landlord_rent_late", true), null);
  assert.equal(eventNotStartedNote("dispatch.followup.operator"), null);
  assert.deepEqual(checkPlainLanguage("Begins once late-rent checks are switched on."), []);
  const every = readFileSync("app/dashboard/automations/every-message/page.tsx", "utf8");
  assert.match(every, /state: notStarted \? "later" : !on \? "off"/);
  assert.match(every, /later: "Not active yet",/);
  const cat = readFileSync("lib/message-catalog.ts", "utf8");
  assert.ok(!/from "\.\/[a-z-]*server"|supabase/.test(cat), "the catalog stays pure");
}

// Gate copy fixes: each line now says only what is true.
const panel = readFileSync("app/dashboard/maintenance/visit-outcome-panel.tsx", "utf8");
assert.ok(!panel.includes("The tenant is told as usual"));
assert.match(panel, /doneChoiceHint\(doneTellsTenant\)/);
const mpage = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
assert.match(mpage, /doneTellsTenant=\{!isBuilding && !!o\.tenancy_id && od\?\.dispatch_status === "scheduled"\}/);
const rpage = readFileSync("app/repair/[token]/page.tsx", "utf8");
assert.ok(!/will be in touch|will follow up with you|we already have your answer/.test(rpage));
assert.equal((rpage.match(/Your landlord can see this\./g) ?? []).length, 2);
assert.match(rpage, /This question is closed/);

console.log("test-s882c-visit-outcome: ok");
