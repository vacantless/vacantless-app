// S882a: open matters. Run: npx tsx scripts/test-s882a-matters.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { awayCheck, awayDays, buildMatters, clockMatters, daysFrom, draftMatter, jobMatter, jobRecord, mattersHeadline, nameUpToThree, rentMatters, rentMattersBoth, reportMatter, sortMatters, type MatterJob } from "../lib/matters";
import { buildWhoPaid, type WhoPaid } from "../lib/who-paid";
import { appendHistory, buildFixEntry, buildOfferEndedEntry, buildOutcomeEntry } from "../lib/visit-outcome";
import { checkPlainLanguage } from "../lib/i18n/plain-words";
import { contractorFollowUps } from "../lib/visit-outcome-followup";
import type { ClockDate } from "../lib/ontario-clock";

const today = "2027-01-12";
const now = Date.parse("2027-01-12T15:00:00Z");
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const job = (over: Partial<MatterJob>): MatterJob => ({
  id: "j1", propertyId: "p1", tenancyId: "t1", where: "12 Elm St, Basement", title: "Not enough heat", priority: "normal", status: "open",
  startedOn: "2027-01-08", assignedTradeName: null, scheduledFor: null, latest: null, visit: null, ...over,
});
const offer = (over: Partial<NonNullable<MatterJob["latest"]>>): NonNullable<MatterJob["latest"]> => ({
  status: "offered", tradeName: "Keystone Heating", offeredAt: hoursAgo(2), acceptedOn: null, quoteCents: null, proposedDate: null, scheduledFor: null, ...over,
});

assert.equal(daysFrom("2027-01-08", today), 4);
assert.equal(daysFrom("2027-01-08T23:30:00Z", today), 4);

// A tenant's request waits for a yes or a no.
const rep = reportMatter({ id: "r1", propertyId: "p1", tenancyId: "t1", where: "12 Elm St, Basement", categoryLabel: "Heating", description: "It is cold  down here", submittedAt: "2027-01-11T09:00:00Z", emergency: false }, today);
assert.equal(rep.lane, "needs_you");
assert.equal(rep.needsYes, true);
assert.match(rep.what, /a heating repair, yesterday: "It is cold down here"/);

// No trade asked: yours.
const none = jobMatter(job({}), today, now);
assert.equal(none.lane, "needs_you");
assert.equal(none.next.label, "Pick a trade");
// Asked 2 hours ago: with the trade, and it says when it comes back.
const asked = jobMatter(job({ latest: offer({}) }), today, now);
assert.equal(asked.lane, "waiting");
assert.equal(asked.owner, "trade");
assert.match(asked.followUp ?? "", /24 hours/);
// The same offer on an urgent job is already yours after an hour.
const urgentQuiet = jobMatter(job({ priority: "urgent", latest: offer({}) }), today, now);
assert.equal(urgentQuiet.lane, "needs_you");
assert.match(urgentQuiet.status, /No answer from Keystone Heating in 2 hours/);
// Quiet for 3 days.
assert.match(jobMatter(job({ latest: offer({ offeredAt: hoursAgo(73) }) }), today, now).status, /in 3 days/);
// Declined.
assert.equal(jobMatter(job({ latest: offer({ status: "declined" }) }), today, now).next.label, "Pick another trade");
// A quote never books itself.
const quoted = jobMatter(job({ latest: offer({ status: "quoted", quoteCents: 48000 }) }), today, now);
assert.equal(quoted.needsYes, true);
assert.match(quoted.status, /quoted \$480\. No visit is booked until you say yes/);
// Said yes, tenants still answering: with the tenants.
const vis = (over: Partial<NonNullable<MatterJob["visit"]>>): NonNullable<MatterJob["visit"]> => ({ status: "collecting", date: null, unitsAsked: 3, unitsAnswered: 1, askedOn: "2027-01-11", remindersSent: 0, lastReminderOn: null, ...over });
const collecting = jobMatter(job({ latest: offer({ status: "accepted", acceptedOn: "2027-01-11" }), visit: vis({}) }), today, now);
assert.equal(collecting.owner, "tenant");
assert.match(collecting.status, /2 of 3 units have not said/);
assert.match(jobMatter(job({ visit: vis({ unitsAsked: 1, unitsAnswered: 0 }) }), today, now).status, /^The tenant has not said when they are home\.$/);
// Everyone answered and no time picked: yours.
const answered = jobMatter(job({ latest: offer({ status: "accepted", acceptedOn: "2027-01-11" }), visit: vis({ unitsAnswered: 3 }) }), today, now);
assert.equal(answered.lane, "needs_you");
assert.equal(answered.next.label, "Pick a time");
// A quote needing a yes, or an urgent offer gone quiet, is not hidden behind tenants still answering.
assert.equal(jobMatter(job({ latest: offer({ status: "quoted", quoteCents: 20000 }), visit: vis({}) }), today, now).needsYes, true);
assert.match(jobMatter(job({ priority: "urgent", latest: offer({ offeredAt: hoursAgo(30) }), visit: vis({}) }), today, now).status, /No answer from Keystone Heating in 1 day/);
assert.equal(collecting.followUp, "It moves to your list if they stay quiet.");
// Two reminders went and two more days passed: it is the landlord's now.
const quiet = jobMatter(job({ latest: offer({ status: "accepted", acceptedOn: "2027-01-05" }), visit: vis({ askedOn: "2027-01-07", remindersSent: 2, lastReminderOn: "2027-01-10" }) }), today, now);
assert.equal(quiet.lane, "needs_you");
assert.match(quiet.status, /They have gone quiet/);
// No reminders at all (the switch is off): six days is the limit.
assert.equal(jobMatter(job({ visit: vis({ askedOn: "2027-01-06" }) }), today, now).lane, "needs_you");
assert.equal(jobMatter(job({ visit: vis({ askedOn: "2027-01-08" }) }), today, now).lane, "waiting");
// Said yes 4 days ago and no date: yours.
assert.equal(jobMatter(job({ latest: offer({ status: "accepted", acceptedOn: "2027-01-08" }) }), today, now).lane, "needs_you");
// A date the trade offered rides on the quote and is not a booking.
const offered = jobMatter(job({ latest: offer({ status: "quoted", proposedDate: "2027-01-14" }) }), today, now);
assert.equal(offered.needsYes, true);
assert.equal(offered.due, "2027-01-14");
// Booked for Thursday: waiting, with the date.
const booked = jobMatter(job({ latest: offer({ status: "scheduled", scheduledFor: "2027-01-14" }), visit: vis({ status: "confirmed", date: "2027-01-14", unitsAsked: 1, unitsAnswered: 1 }) }), today, now);
assert.equal(booked.lane, "waiting");
assert.equal(booked.due, "2027-01-14");
assert.match(booked.followUp ?? "", /next day/);
// Booking a visit does not change the offer's status. A confirmed visit still reads as booked
// when the offer says offered (11 days quiet), accepted (10 days) or quoted.
for (const st of ["offered", "accepted", "quoted", "scheduled"]) {
  const m = jobMatter(job({ latest: offer({ status: st, offeredAt: hoursAgo(264), acceptedOn: "2027-01-02", quoteCents: 30000 }), visit: vis({ status: "confirmed", date: "2027-01-28", unitsAsked: 1, unitsAnswered: 1 }) }), today, now);
  assert.equal(m.lane, "waiting", st);
  assert.match(m.status, /is booked for Jan 28/, st);
  assert.equal(m.needsYes, false, st);
}
// A trade picked by hand with a date on the job, and no offer row at all.
const byHand = jobMatter(job({ assignedTradeName: "Vince", scheduledFor: "2027-01-20" }), today, now);
assert.equal(byHand.lane, "waiting");
assert.match(byHand.status, /Vince is booked for Jan 20/);
assert.match(jobMatter(job({ assignedTradeName: "Vince" }), today, now).status, /Assigned to Vince\. No date is booked/);
// A job folded into a building visit rides on that visit's date.
assert.equal(jobMatter(job({ visit: vis({ status: "confirmed", date: "2027-01-19", unitsAsked: 0, unitsAnswered: 0 }) }), today, now).due, "2027-01-19");
// The day passed and the job is still open: nobody said how it went.
const passed = jobMatter(job({ latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }) }), today, now);
assert.equal(passed.lane, "needs_you");
assert.match(passed.status, /booked for Jan 10\. Nobody has said how it went/);
assert.match(passed.doneWhen, /or book the next visit/);
assert.match(jobMatter(job({ status: "in_progress", assignedTradeName: "Vince", scheduledFor: "2027-01-10" }), today, now).status, /In progress\. The visit was set for Jan 10\. Nobody has marked it done/);
assert.equal(jobMatter(job({ status: "in_progress" }), today, now).status, "In progress. No visit date is on file.");
// A visit that did not finish the job leaves the offer booked with no date: a return visit is needed.
assert.match(jobMatter(job({ latest: offer({ status: "scheduled", scheduledFor: null }) }), today, now).status, /Keystone Heating needs to come back\. No return date is booked/);
// Stale dates book nothing: a declined or cancelled offer, or a date with no trade on the job.
const staleDeclined = jobMatter(job({ scheduledFor: "2027-01-20", latest: offer({ status: "declined", scheduledFor: "2027-01-20" }) }), today, now);
assert.equal(staleDeclined.lane, "needs_you");
assert.match(staleDeclined.status, /A visit is set for Jan 20, but no trade is on the job/);
assert.equal(jobMatter(job({ scheduledFor: "2027-01-20", latest: offer({ status: "cancelled" }) }), today, now).lane, "needs_you");
assert.match(jobMatter(job({ scheduledFor: "2027-01-20" }), today, now).status, /no trade is on the job/);
// Declined, then another trade picked by hand: the new trade is named, not the one who said no.
const repicked = jobMatter(job({ assignedTradeName: "Vince", scheduledFor: "2027-01-20", latest: offer({ status: "declined" }) }), today, now);
assert.match(repicked.status, /^Vince is booked for Jan 20/);
assert.match(jobMatter(job({ assignedTradeName: "Vince", latest: offer({ status: "declined" }) }), today, now).status, /Assigned to Vince/);
assert.match(jobMatter(job({ assignedTradeName: "Keystone Heating", latest: offer({ status: "declined" }) }), today, now).status, /Keystone Heating said no/);
// A trade's "done" with the job still open says so; it does not claim nobody reported.
assert.match(jobMatter(job({ latest: offer({ status: "completed", scheduledFor: "2027-01-10" }) }), today, now).status, /Keystone Heating marked the work done\. The job is still open/);
// The confirmed visit date wins over a stale dispatch date.
assert.equal(jobMatter(job({ latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }), visit: vis({ status: "confirmed", date: "2027-01-15", unitsAsked: 0, unitsAnswered: 0 }) }), today, now).lane, "waiting");
// --- S882c second gate: the list reads the visit's own record -------------------
const oc = (outcome: "done" | "not_finished" | "no_show", visitDate: string, more: { by?: "landlord" | "trade"; partDueOn?: string | null; dispatchId?: string | null; at?: string } = {}) =>
  buildOutcomeEntry({ value: { outcome, note: null, tradeNote: null, partDueOn: more.partDueOn ?? null }, by: more.by ?? "landlord", visitDate, nowIso: more.at ?? `${visitDate}T20:00:00.000Z`, dispatchId: more.dispatchId === undefined ? "d1" : more.dispatchId, tradeName: "Keystone Heating" });
const nowJob = { dispatchId: "d1", bookedDay: null as string | null };
const cleared = vis({ status: "collecting", date: null, unitsAsked: 0, unitsAnswered: 0, askedOn: null });
const open = offer({ status: "scheduled", scheduledFor: null });
assert.equal(jobRecord([], "assigned", nowJob), null);
assert.equal(jobRecord([{ date: "2027-01-02", replaced_at: "x" }], "assigned", nowJob), null);

// B7. A trade's "done" report is not "Nobody has said how it went".
const tradeDone = appendHistory([], oc("done", "2027-01-10", { by: "trade" }));
const recDone = jobRecord(tradeDone, "assigned", { dispatchId: "d1", bookedDay: "2027-01-10" })!;
assert.equal(recDone.tradeSaysDone, true);
const saysDone = jobMatter(job({ status: "assigned", latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }), visit: vis({ status: "confirmed", date: "2027-01-10", unitsAsked: 0, unitsAnswered: 0 }), record: recDone }), today, now);
assert.equal(saysDone.lane, "needs_you");
assert.equal(saysDone.status, "Keystone Heating says the work is done. Confirm it.");
assert.ok(!/Nobody has said/.test(saysDone.status));
// Without the record the same rows read the old, wrong way: this is the blocker.
assert.match(jobMatter(job({ status: "assigned", latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }) }), today, now).status, /Nobody has said how it went/);
// One trade's "done" does not stick to the next trade, to a later booking, or past a tenant's "no".
assert.equal(jobRecord(tradeDone, "assigned", { dispatchId: "d2", bookedDay: null })!.tradeSaysDone, false);
assert.equal(jobRecord(tradeDone, "assigned", { dispatchId: "d1", bookedDay: "2027-01-20" })!.tradeSaysDone, false);
assert.equal(jobRecord(tradeDone, "assigned", { dispatchId: null, bookedDay: null })!.tradeSaysDone, false);

// B7. A tenant's "not fixed" is not "the trade marked the work done".
const notFixed = appendHistory(tradeDone, buildFixEntry({ answer: "no", words: `still cold at night ${"and so on ".repeat(20)}`, nowIso: "2027-01-11T14:00:00.000Z", wasCompletedOn: "2027-01-10" }));
const recNo = jobRecord(notFixed, "in_progress", { dispatchId: null, bookedDay: null })!;
assert.equal(recNo.tenantSaysNotFixed?.on, "2027-01-11");
assert.equal(recNo.tradeSaysDone, false);
const saysNo = jobMatter(job({ status: "in_progress", latest: offer({ status: "completed", scheduledFor: "2027-01-10" }), record: recNo }), today, now);
assert.equal(saysNo.lane, "needs_you");
assert.match(saysNo.status, /^The tenant says it is not fixed\. They wrote: "still cold at night and so on .*\.\.\."$/);
assert.ok(saysNo.status.length < 140, "their words are trimmed");
assert.ok(!/marked the work done/.test(saysNo.status));
assert.match(jobMatter(job({ status: "in_progress", latest: offer({ status: "completed", scheduledFor: "2027-01-10" }) }), today, now).status, /marked the work done/); // the blocker, without the record

// B6. After "not finished" the visit is collecting with the old link: nobody was asked again.
const notDone = appendHistory([], oc("not_finished", "2027-01-10"));
const recBack = jobRecord(notDone, "in_progress", nowJob)!;
assert.equal(recBack.needsReturn, true);
const back = jobMatter(job({ status: "in_progress", latest: open, visit: cleared, record: recBack }), today, now);
assert.equal(back.lane, "needs_you");
assert.equal(back.status, "Keystone Heating needs to come back. No return date is booked.");
// Even if a stale "asked and answered" visit were passed in, the record is read first.
for (const stale of [vis({ unitsAsked: 1, unitsAnswered: 1 }), vis({ unitsAsked: 1, unitsAnswered: 0, askedOn: "2027-01-01" })]) {
  const m = jobMatter(job({ status: "in_progress", latest: open, visit: stale, record: recBack }), today, now);
  assert.ok(!/has answered|gone quiet|has not said/.test(m.status), m.status);
}
// A part with a date: waiting until that day, then yours.
const part = appendHistory([], oc("not_finished", "2027-01-10", { partDueOn: "2027-01-15" }));
const recPart = jobRecord(part, "in_progress", nowJob)!;
assert.equal(recPart.partDue, "2027-01-15");
const waitPart = jobMatter(job({ status: "in_progress", latest: open, visit: cleared, record: recPart }), today, now);
assert.deepEqual([waitPart.lane, waitPart.owner, waitPart.due], ["waiting", "trade", "2027-01-15"]);
assert.equal(waitPart.status, "Waiting on a part, expected Jan 15. No return date is booked.");
assert.equal(jobMatter(job({ status: "in_progress", latest: open, visit: cleared, record: recPart }), "2027-01-15", now).lane, "waiting");
const latePart = jobMatter(job({ status: "in_progress", latest: open, visit: cleared, record: recPart }), "2027-01-16", now);
assert.equal(latePart.lane, "needs_you");
assert.equal(latePart.status, "The part was expected Jan 15. No return date is booked.");
// Nobody came.
const ghost = jobRecord(appendHistory([], oc("no_show", "2027-01-10")), "assigned", nowJob)!;
assert.equal(jobMatter(job({ status: "assigned", latest: open, visit: cleared, record: ghost }), today, now).status, "Nobody came on Jan 10. No new visit is booked.");
// The return visit is booked: it reads as booked, not as "needs to come back".
assert.match(jobMatter(job({ status: "in_progress", latest: offer({ status: "scheduled", scheduledFor: "2027-01-18" }), visit: vis({ status: "confirmed", date: "2027-01-18", unitsAsked: 0, unitsAnswered: 0 }), record: recBack }), today, now).status, /is booked for Jan 18/);
// A new offer to another trade is read by its own state, not as the old trade coming back.
assert.match(jobMatter(job({ status: "in_progress", latest: offer({ status: "quoted", quoteCents: 30000, tradeName: "Pipe Pros" }), visit: cleared, record: recBack }), today, now).status, /Pipe Pros quoted \$300/);
// No trade at all on the job after a visit that did not finish.
assert.equal(jobMatter(job({ status: "in_progress", visit: cleared, record: recBack }), today, now).status, "The last visit did not finish the job. No trade is on the job.");

// --- Final gate, small faults -----------------------------------------------------
// 1. Acme came, its offer was cancelled, Bob is assigned: Bob is not "coming back".
const acmeVisit = appendHistory([], buildOutcomeEntry({ value: { outcome: "not_finished", note: null, tradeNote: null, partDueOn: null }, by: "landlord", visitDate: "2027-01-10", nowIso: "2027-01-10T20:00:00.000Z", dispatchId: "d1", tradeName: "Acme Heating" }));
const recAcmeGone = jobRecord(acmeVisit, "in_progress", { dispatchId: null, bookedDay: null })!;
assert.equal(recAcmeGone.lastOutcome?.sameOffer, false);
const bob = jobMatter(job({ status: "in_progress", assignedTradeName: "Bob", latest: offer({ status: "cancelled", tradeName: "Acme Heating" }), visit: cleared, record: recAcmeGone }), today, now);
assert.equal(bob.status, "A return visit is needed. Bob is assigned, with no date booked.");
assert.ok(!/Bob needs to come back/.test(bob.status));
assert.equal(bob.lane, "needs_you");
// The trade that came, still on the job, is named from the visit's own record.
const recAcmeOn = jobRecord(acmeVisit, "in_progress", { dispatchId: "d1", bookedDay: null })!;
assert.equal(jobMatter(job({ status: "in_progress", latest: offer({ status: "scheduled", scheduledFor: null, tradeName: "Acme Heating" }), visit: cleared, record: recAcmeOn }), today, now).status, "Acme Heating needs to come back. No return date is booked.");
// 2. After "not fixed", a new visit booked for a day ahead is with the trade, and says why.
const rebooked = jobMatter(job({ status: "in_progress", latest: offer({ status: "scheduled", scheduledFor: "2027-01-18" }), visit: vis({ status: "confirmed", date: "2027-01-18", unitsAsked: 0, unitsAnswered: 0 }), record: recNo }), today, now);
assert.deepEqual([rebooked.lane, rebooked.owner, rebooked.due], ["waiting", "trade", "2027-01-18"]);
assert.equal(rebooked.status, "Keystone Heating is booked for Jan 18. The tenant said it was not fixed.");
// A stale date from before their "no", or a day already past, does not count as the new booking.
assert.equal(jobMatter(job({ status: "in_progress", latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }), record: recNo }), today, now).lane, "needs_you");
// 4. Waiting on a part with the offer cancelled is not "waiting on a trade".
const recPartGone = jobRecord(part, "in_progress", { dispatchId: null, bookedDay: null })!;
const partNoTrade = jobMatter(job({ status: "in_progress", latest: offer({ status: "cancelled" }), visit: cleared, record: recPartGone }), today, now);
assert.equal(partNoTrade.lane, "needs_you");
assert.equal(partNoTrade.owner, "you");
assert.equal(partNoTrade.status, "A part was on order. No trade is on the job.");
for (const m of [bob, rebooked, partNoTrade]) {
  for (const text of [m.status, m.followUp ?? "", m.doneWhen, m.next.label]) {
    assert.deepEqual(checkPlainLanguage(text), [], text);
    assert.ok(!/[\u2014()&/]/.test(text) && !/^Nothing\b/.test(text), text);
  }
}

// B8. A confirmed visit time with no trade on the job is not "the trade is booked".
const noTrade = jobMatter(job({ visit: vis({ status: "confirmed", date: "2027-01-28", unitsAsked: 1, unitsAnswered: 1 }) }), today, now);
assert.equal(noTrade.lane, "needs_you");
assert.equal(noTrade.status, "A visit is set for Jan 28, but no trade is on the job.");
assert.ok(!/the trade is booked/.test(noTrade.status));
assert.equal(jobMatter(job({ visit: vis({ status: "confirmed", date: "2027-01-05", unitsAsked: 1, unitsAnswered: 1 }) }), today, now).status, "A visit was set for Jan 5, but no trade is on the job.");
assert.equal(jobMatter(job({ latest: offer({ status: "cancelled" }), visit: vis({ status: "confirmed", date: "2027-01-28", unitsAsked: 1, unitsAnswered: 1 }) }), today, now).status, "A visit is set for Jan 28, but no trade is on the job.");

// Every new line follows the copy rules.
for (const m of [saysDone, back, waitPart, latePart, noTrade]) {
  for (const text of [m.status, m.followUp ?? "", m.doneWhen, m.next.label]) {
    assert.deepEqual(checkPlainLanguage(text), [], text);
    assert.ok(!/[\u2014()&/]/.test(text) && !/^Nothing\b/.test(text), text);
  }
}
void buildOfferEndedEntry;

// Round 3, B4: the contractor follow-ups are NOT added as separate matters. Every kind the
// follow-up rules raise is already one needs-you line from jobMatter, so adding them would
// list the same job twice. This holds the two in step: same rows, each kind, one matter.
{
  const fJob = { id: "j1", title: "Not enough heat", status: "in_progress", priority: "normal" };
  const fOffer = (over: Record<string, unknown> = {}) => ({ id: "d1", work_order_id: "j1", dispatch_status: "scheduled", scheduled_for: null as string | null, offered_at: hoursAgo(200), trade_name: "Keystone Heating", ...over });
  const cases: { kind: string; history: unknown[]; appt: { status: string; chosen_date: string | null }; offer: ReturnType<typeof fOffer> | null; mj: Partial<MatterJob> }[] = [
    { kind: "visit_no_outcome", history: [], appt: { status: "confirmed", chosen_date: "2027-01-10" }, offer: fOffer({ scheduled_for: "2027-01-10" }), mj: { latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }), visit: vis({ status: "confirmed", date: "2027-01-10", unitsAsked: 0, unitsAnswered: 0 }) } },
    { kind: "trade_says_done", history: tradeDone, appt: { status: "confirmed", chosen_date: "2027-01-10" }, offer: fOffer({ scheduled_for: "2027-01-10" }), mj: { latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }), visit: vis({ status: "confirmed", date: "2027-01-10", unitsAsked: 0, unitsAnswered: 0 }) } },
    { kind: "part_due", history: appendHistory([], oc("not_finished", "2027-01-05", { partDueOn: "2027-01-09" })), appt: { status: "collecting", chosen_date: null }, offer: fOffer(), mj: { latest: open, visit: cleared } },
    { kind: "return_unbooked", history: appendHistory([], oc("not_finished", "2027-01-08")), appt: { status: "collecting", chosen_date: null }, offer: fOffer(), mj: { latest: open, visit: cleared } },
    { kind: "not_fixed", history: notFixed, appt: { status: "collecting", chosen_date: null }, offer: null, mj: { latest: offer({ status: "completed", scheduledFor: "2027-01-10" }) } },
    { kind: "offer_no_answer", history: [], appt: { status: "collecting", chosen_date: null }, offer: fOffer({ dispatch_status: "offered" }), mj: { latest: offer({ offeredAt: hoursAgo(200) }) } },
  ];
  for (const c of cases) {
    const raised = contractorFollowUps({ jobs: [fJob], appointments: [{ work_order_id: "j1", ...c.appt, history: c.history }], dispatches: c.offer ? [c.offer] : [], today, nowMs: now });
    assert.ok(raised.some((f) => f.kind === c.kind), `the follow-up rules raise ${c.kind}`);
    const booked = c.appt.chosen_date ?? c.offer?.scheduled_for ?? null;
    const record = jobRecord(c.history, "in_progress", { dispatchId: c.offer?.id ?? null, bookedDay: booked });
    const m = jobMatter(job({ status: "in_progress", ...c.mj, record }), today, now);
    assert.equal(m.lane, "needs_you", `${c.kind} is already a needs-you matter: ${m.status}`);
    assert.equal(m.key, "job:j1");
  }
  const loader = readFileSync(new URL("../lib/matters-server.ts", import.meta.url), "utf8");
  assert.ok(!loader.includes("loadContractorFollowUps") && !loader.includes("contractorFollowUps("), "the list does not also add the follow-ups");
}

// No sentence promises a reminder the account may have switched off.
for (const m of [collecting, booked, byHand]) assert.ok(!/remind/i.test(`${m.status} ${m.followUp}`));
// Same job, same key, every load.
assert.equal(none.key, passed.key);

// Rent: late and part are yours, settling is watched, paid is not a matter.
const month = "2027-01-01";
const ten = (id: string, rail: "none" | "rotessa" = "none") => ({ id, address: `${id} Elm St`, tenantNames: ["A B"], status: "active", startDate: "2025-06-01", endDate: null, rentCents: 200000, rail });
const pay = (id: string, tenancyId: string, amountCents: number) => ({ id, tenancyId, amountCents, periodMonth: month, paidOn: "2027-01-02", source: "etransfer", method: "e_transfer" });
const who = buildWhoPaid({
  month, today,
  tenancies: [ten("t1"), ten("t2"), ten("t3")],
  payments: [pay("p1", "t1", 200000), pay("p2", "t2", 150000)],
  returns: [],
  waiting: [{ id: "w1", counterpartyName: "J SMITH", amountCents: 200000, txnDate: "2027-01-03", suggestedTenancyId: null }],
});
const rent = rentMatters(who, today, "January 2027");
assert.equal(rent.filter((m) => m.kind === "rent").length, 2);
assert.match(rent.find((m) => m.tenancyId === "t2")!.status, /\$1,500 came in\. \$500 is not recorded yet/);
assert.match(rent.find((m) => m.tenancyId === "t3")!.status, /No payment is recorded\. \$2,000 is not marked paid/);
const held = rent.find((m) => m.kind === "etransfer")!;
assert.equal(held.needsYes, true);
assert.match(held.what, /\$2,000 arrived on Jan 3/);
const settling = rentMatters(buildWhoPaid({ month, today: "2027-01-03", tenancies: [ten("t9", "rotessa")], payments: [], returns: [], waiting: [] }), "2027-01-03", "January 2027");
assert.equal(settling[0].lane, "waiting");
assert.equal(settling[0].owner, "vacantless");

// Last month's unpaid rent does not vanish on the 1st: an earlier month lists what is owing, and only that.
const dec = buildWhoPaid({ month: "2026-12-01", today, tenancies: [ten("t1"), ten("t9", "rotessa")], payments: [], returns: [], waiting: [{ id: "w1", counterpartyName: "J SMITH", amountCents: 200000, txnDate: "2026-12-03", suggestedTenancyId: null }] });
const decRent = rentMatters(dec, today, "December 2026", true);
assert.ok(decRent.length >= 1 && decRent.every((m) => m.kind === "rent" && m.lane === "needs_you"));
assert.equal(decRent[0].key, "rent:t1:2026-12-01");
assert.equal(new Set([...decRent, ...rent].map((m) => m.key)).size, decRent.length + rent.length);

// A lease with no payment in either month is not called a debtor: one line for all of them, naming them.
const decPic = (tenancies: ReturnType<typeof ten>[], payments: { id: string; tenancyId: string; amountCents: number; periodMonth: string; paidOn: string; source: string; method: string }[] = []) =>
  buildWhoPaid({ month: "2026-12-01", today, tenancies, payments, returns: [], waiting: [] });
const decPaid = { id: "d1", tenancyId: "t1", amountCents: 200000, periodMonth: "2026-12-01", paidOn: "2026-12-02", source: "etransfer", method: "e_transfer" };
const both = rentMattersBoth(who, decPic([ten("t1"), ten("t2"), ten("t3")], [decPaid]), today, "January 2027", "December 2026");
assert.equal(both.filter((m) => m.tenancyId === "t3").length, 0);
const calm = both.find((m) => m.key === "rent:unrecorded")!;
// It needs the landlord (so it is in the away view), is not urgent, and names the address.
assert.equal(calm.lane, "needs_you");
assert.equal(calm.urgent, false);
assert.equal(calm.where, "t3 Elm St");
assert.equal(calm.status, "No payment is on file for December 2026 or January 2027. If it was paid elsewhere, record it. If not, two months are unpaid.");
assert.deepEqual(checkPlainLanguage(calm.status), []);
assert.ok(awayCheck(buildMatters(both), today, 7).beforeYouGo.some((m) => m.key === "rent:unrecorded"), "the folded line is in the away view");
assert.ok(both.some((m) => m.key === "rent:t2:2026-12-01") && both.some((m) => m.key === "rent:t2:2027-01-01"), "a lease that pays in part is still listed for both months");
for (const m of both) assert.ok(!/\bowing\b/.test(m.status), "no debt is asserted from missing records");
// Up to three addresses, then a count.
assert.equal(nameUpToThree(["a", "b", "c"]), "a, b, c");
assert.equal(nameUpToThree(["a", "b", "c", "d", "e"]), "a, b, c and 2 more");
const five = ["t1", "t2", "t3", "t4", "t5"].map((id) => ten(id));
const manyNow = buildWhoPaid({ month, today, tenancies: five, payments: [], returns: [], waiting: [] });
const many = rentMattersBoth(manyNow, decPic(five), today, "January 2027", "December 2026");
assert.equal(many.length, 1);
assert.equal(many[0].where, "t1 Elm St, t2 Elm St, t3 Elm St and 2 more");

// B9. Money saved with no month is in `unassigned`, not on a month's line. "No payment is on file" would be false.
const withLoose = (p: WhoPaid, tenancyId: string, amountCents: number): WhoPaid => ({ ...p, unassigned: [{ tenancyId, label: `${tenancyId} Elm St`, amountCents }] });
// The blocker: without reading `unassigned`, t3 folds into "No payment is on file".
const looseBoth = rentMattersBoth(withLoose(who, "t3", 400000), decPic([ten("t1"), ten("t2"), ten("t3")], [decPaid]), today, "January 2027", "December 2026");
assert.equal(looseBoth.find((m) => m.key === "rent:unrecorded"), undefined, "a lease with unassigned money is not folded");
const looseLine = looseBoth.find((m) => m.key === "rent:nomonth:t3")!;
assert.equal(looseLine.lane, "needs_you");
assert.equal(looseLine.status, "$4,000 came in with no month set. Say which month it is for.");
assert.equal(looseLine.where, "t3 Elm St");
// Final gate 3: the unassigned amount does not hide that lease's months still not marked paid. Both are listed.
assert.deepEqual(looseBoth.filter((m) => m.tenancyId === "t3").map((m) => m.key).sort(), ["rent:nomonth:t3", "rent:t3:2026-12-01", "rent:t3:2027-01-01"]);
const fifty = rentMattersBoth(withLoose(who, "t3", 5000), decPic([ten("t1"), ten("t2"), ten("t3")], [decPaid]), today, "January 2027", "December 2026");
assert.equal(fifty.find((m) => m.key === "rent:nomonth:t3")!.status, "$50 came in with no month set. Say which month it is for.");
assert.equal(fifty.filter((m) => m.tenancyId === "t3" && /not marked paid/.test(m.status)).length, 2, "$50 with no month must not hide two unpaid months");
// Unassigned money in last month's picture only counts the same way, and is not added twice.
const looseLast = rentMattersBoth(withLoose(who, "t3", 200000), withLoose(decPic([ten("t1"), ten("t2"), ten("t3")], [decPaid]), "t3", 200000), today, "January 2027", "December 2026");
assert.equal(looseLast.find((m) => m.key === "rent:nomonth:t3")!.status, "$2,000 came in with no month set. Say which month it is for.");
assert.equal(looseLast.find((m) => m.key === "rent:unrecorded"), undefined);
assert.deepEqual(checkPlainLanguage(looseLine.status), []);

// On the 1st this month is not due yet. Two silent months still fold: last month and the month before.
const first = "2027-01-01";
const three = [ten("t1"), ten("t2"), ten("t3")];
const janFirst = buildWhoPaid({ month, today: first, tenancies: three, payments: [], returns: [], waiting: [] });
assert.ok(janFirst.lines.every((l) => l.status === "due"));
const decOnFirst = buildWhoPaid({ month: "2026-12-01", today: first, tenancies: three, payments: [], returns: [], waiting: [] });
const novPaidT1 = { id: "n1", tenancyId: "t1", amountCents: 200000, periodMonth: "2026-11-01", paidOn: "2026-11-02", source: "etransfer", method: "e_transfer" };
const novOnFirst = buildWhoPaid({ month: "2026-11-01", today: first, tenancies: three, payments: [novPaidT1], returns: [], waiting: [] });
const onFirst = rentMattersBoth(janFirst, decOnFirst, first, "January 2027", "December 2026", { picture: novOnFirst, name: "November 2026" });
const earlier = onFirst.find((m) => m.key === "rent:unrecorded:earlier")!;
assert.equal(earlier.where, "t2 Elm St, t3 Elm St");
assert.equal(earlier.status, "No payment is on file for November 2026 or December 2026. If it was paid elsewhere, record it. If not, two months are unpaid.");
// t1 paid November, so only December is listed for it, by itself.
assert.deepEqual(onFirst.filter((m) => m.tenancyId != null).map((m) => m.key), ["rent:t1:2026-12-01"]);
// The blocker: without the month before, the 1st lists each lease one by one.
assert.equal(rentMattersBoth(janFirst, decOnFirst, first, "January 2027", "December 2026").filter((m) => m.tenancyId != null).length, 3);
// On the 2nd the same leases are still one line, now for this month and last.
const second = "2027-01-02";
const janSecond = buildWhoPaid({ month, today: second, tenancies: three, payments: [], returns: [], waiting: [] });
const decOnSecond = buildWhoPaid({ month: "2026-12-01", today: second, tenancies: three, payments: [], returns: [], waiting: [] });
const onSecond = rentMattersBoth(janSecond, decOnSecond, second, "January 2027", "December 2026", { picture: novOnFirst, name: "November 2026" });
assert.deepEqual(onSecond.map((m) => m.key), ["rent:unrecorded"]);
assert.equal(onSecond[0].where, "t1 Elm St, t2 Elm St, t3 Elm St");

// Never listed as unpaid: collected elsewhere, a deposit month, a lease past its move-out date.
const forced = (status: string, extra: Record<string, unknown> = {}): WhoPaid => ({ ...manyNow, lines: manyNow.lines.map((l) => ({ ...l, status, ...extra })) } as WhoPaid);
for (const p of [forced("outside"), forced("deposit"), forced("late", { collectedOutside: true }), forced("move_out_passed"), forced("late", { moveOutPassed: true })]) {
  const list = rentMattersBoth(p, p, today, "January 2027", "December 2026");
  assert.equal(list.filter((m) => /unpaid|not marked paid|No payment/.test(m.status)).length, 0, JSON.stringify(p.lines[0].status));
}
// A lease past its move-out date is asked about instead, once.
const gone = rentMattersBoth(forced("move_out_passed"), forced("move_out_passed"), today, "January 2027", "December 2026");
assert.equal(gone.length, 5);
assert.equal(gone[0].key, "moveout:t1");
assert.equal(gone[0].status, "Move-out date passed. Is the tenant still there?");
assert.equal(gone[0].lane, "needs_you");
// Final gate 5: a returned payment the rent lane cannot tie to a month is a question for the landlord.
const unclear = rentMatters(forced("return_unclear"), today, "January 2027");
assert.equal(unclear.length, 5);
assert.deepEqual([unclear[0].lane, unclear[0].what, unclear[0].status, unclear[0].next.label], ["needs_you", "A payment came back", "Was it this month's or last month's?", "Open Who paid"]);
// Carried by both months' pictures, it is still asked once per lease, and such a lease is never folded.
const unclearBoth = rentMattersBoth(forced("return_unclear"), forced("return_unclear"), today, "January 2027", "December 2026");
assert.deepEqual(unclearBoth.map((m) => m.key), ["rent:return:t1:2027-01-01", "rent:return:t2:2027-01-01", "rent:return:t3:2027-01-01", "rent:return:t4:2027-01-01", "rent:return:t5:2027-01-01"]);
for (const text of [unclear[0].what, unclear[0].status, unclear[0].doneWhen]) assert.deepEqual(checkPlainLanguage(text), [], text);
// "Owing" is said only for a payment the bank sent back.
const bounced = rentMatters(forced("returned", { owingCents: 200000 }), today, "January 2027");
assert.equal(bounced[0].status, "The bank sent the payment back. $2,000 is owing.");
// S882k: a return a person typed is never called owing.
const typedBack = rentMatters(forced("returned", { owingCents: 200000, returns: [{ tenancyId: "t1", incurredOn: "2027-01-04", note: null, byHand: true }] }), today, "January 2027");
assert.equal(typedBack[0].status, "A payment came back. $2,000 is not recorded yet.");
assert.deepEqual(checkPlainLanguage(typedBack[0].status), [], typedBack[0].status);
// One typed and one from the bank: the bank's word stands.
const mixedBack = rentMatters(forced("returned", { owingCents: 200000, returns: [{ tenancyId: "t1", incurredOn: "2027-01-04", note: null, byHand: true }, { tenancyId: "t1", incurredOn: "2027-01-05", note: null }] }), today, "January 2027");
assert.equal(mixedBack[0].status, "The bank sent the payment back. $2,000 is owing.");
for (const m of [...both, ...many, ...looseBoth, ...onFirst, ...onSecond, ...gone, ...rent]) assert.ok(!/\bowing\b/i.test(`${m.what} ${m.status} ${m.doneWhen}`), m.key);
for (const m of [calm, earlier, looseLine, gone[0], bounced[0]]) {
  for (const text of [m.what, m.status, m.doneWhen, m.next.label]) {
    assert.deepEqual(checkPlainLanguage(text), [], text);
    assert.ok(!/[\u2014()&/]/.test(text) && !/^Nothing\b/.test(text), text);
  }
}
// A lease marked as collected elsewhere is never listed.
assert.equal(rentMatters({ ...who, lines: who.lines.map((l) => ({ ...l, outside: true })) } as typeof who, today, "January 2027").filter((m) => m.kind === "rent").length, 0);

// Legal dates: late or a serve-by inside 14 days is now; the rest is coming up; far ones are left to Dates.
const cd = (over: Partial<ClockDate>): ClockDate => ({ tenancyId: "t1", kind: "n1_serve", date: "2027-01-20", days: 8, late: false, title: "Serve the N1", detail: "By Jan 20 for an increase on May 1.", ...over });
const clock = clockMatters(
  { dates: [cd({}), cd({ kind: "deposit_interest", date: "2027-02-01", days: 20 }), cd({ kind: "term_ends", date: "2027-04-30", days: 108 }), cd({ kind: "increase_needs_date", days: 0 })], gaps: [{ tenancyId: "t1", gap: "last_increase" }, { tenancyId: "t2", gap: "deposit" }, { tenancyId: "t2", gap: "insurance" }, { tenancyId: "t3", gap: "insurance" }] },
  () => "12 Elm St",
);
assert.deepEqual(clock.map((m) => [m.kind, m.lane]), [["legal_date", "needs_you"], ["legal_date", "coming_up"], ["record_gap", "coming_up"]]);
assert.equal(clock[0].needsYes, true);
// A late date keeps one key from day to day; an expired policy closes when the new one is recorded.
const lateIns = clockMatters({ dates: [cd({ kind: "insurance_expires", date: "2027-01-02", days: -10, late: true })], gaps: [] }, () => "x")[0];
assert.equal(lateIns.key, "date:t1:insurance_expires:late");
assert.equal(lateIns.doneWhen, "You record the renewed policy.");
assert.equal(clock[2].where, "2 leases");

// The picture: yours first, urgent first, then the earliest date; no repeats.
const draft = draftMatter({ id: "m1", tenancyId: "t1", propertyId: null, tenantName: "Ava Lee", subject: "Filter change next week", createdAt: "2027-01-11T10:00:00Z" }, today);
// One job is one matter, whatever order the rows load in.
assert.equal(buildMatters([asked, urgentQuiet]).needsYou.length + buildMatters([asked, urgentQuiet]).waiting.length, 1);
const pic = buildMatters([...clock, { ...asked, key: "job:j2" }, { ...booked, key: "job:j3" }, draft, urgentQuiet, rep, rep, ...rent]);
assert.equal(pic.needsYou[0].urgent, true);
assert.equal(new Set(pic.needsYou.map((m) => m.key)).size, pic.needsYou.length);
assert.equal(pic.needsYou.filter((m) => m.key === "report:r1").length, 1);
assert.equal(sortMatters([booked, rep])[0].lane, "needs_you");
assert.match(mattersHeadline(pic), /^\d+ things need you\. \d+ of them need your yes\. 2 are waiting on someone else\. 2 coming up\.$/);
assert.equal(mattersHeadline(buildMatters([])), "All clear.");
// A failed read never says all clear.
assert.match(mattersHeadline(buildMatters([], true)), /did not load/);
assert.equal(mattersHeadline(buildMatters([asked])), "No step is waiting on you. 1 is waiting on someone else.");

// Going away for 10 days: what to decide first, what comes due, what is with someone else.
const away = awayCheck(buildMatters([...clock, booked, rep]), today, 10);
assert.equal(away.beforeYouGo.length, 2);
assert.equal(away.dueWhileAway.length, 0); // Feb 1 is past Jan 22
assert.equal(awayCheck(buildMatters(clock), today, 21).dueWhileAway.length, 1);
assert.equal(away.mayComeBack.length, 1);
assert.equal(awayDays("10"), 10);
assert.equal(awayDays("0"), null);
assert.equal(awayDays("abc"), null);
assert.equal(awayDays("400"), null);
assert.equal(awayDays("46"), null);
assert.equal(awayDays("45"), 45);

// Words: no em dashes, money in dollars, never raw cents.
for (const m of [...pic.needsYou, ...pic.waiting, ...pic.comingUp]) {
  const text = [m.where, m.what, m.status, m.next.label, m.followUp ?? "", m.doneWhen].join(" ");
  assert.ok(!/\u2014|\u2013/.test(text), `dash in ${m.key}`);
  assert.ok(!/cents|\d{6,}/.test(text), `raw amount in ${m.key}`);
}

// Source pins: the loader and page only read, and every query carries the account.
const server = readFileSync(new URL("../lib/matters-server.ts", import.meta.url), "utf8");
assert.ok(/if \(r\.error\) incomplete = true/.test(server) && server.includes("buildMatters(all, incomplete)"), "read errors are carried to the page");
assert.ok(server.includes("loadWhoPaid(supabase, orgId, lastMonth, today)"), "last month is read too");
assert.ok(server.includes("loadWhoPaid(supabase, orgId, priorMonth, today)") && server.includes("{ picture: whoPaidPrior, name: monthWords(priorMonth) }"), "and the month before, so the 1st folds too");
// S882c: the visit's history is read and turned into the job's record with the pure rules.
assert.equal((server.match(/tenant_availability,created_at,history"/g) ?? []).length, 2, "both visit reads select history");
assert.ok(server.includes("jobRecord(own.history, j.status, { dispatchId: liveOffer?.id ?? null, bookedDay: bookedNow ?? null })"));
assert.ok(server.includes("v.tenant_access_token && !staleLink"), "an old tenant link after a visit result is not read as asked");
const pure = readFileSync(new URL("../lib/matters.ts", import.meta.url), "utf8");
assert.ok(!/from "\.\/[a-z-]*server"|supabase/.test(pure), "lib/matters.ts stays pure");
assert.ok(server.includes("if (clockRead.failed) incomplete = true") && server.includes("if (!rentFailed) all.push(...rentMattersBoth("), "a failed lease or rent read is never read as all clear or as unpaid");
assert.ok(!/\.(insert|update|delete|upsert)\(/.test(server), "loader must not write");
assert.equal((server.match(/\.from\("/g) ?? []).length, (server.match(/\.eq\("organization_id", orgId\)/g) ?? []).length, "every query is scoped to the account");
const page = readFileSync(new URL("../app/dashboard/open/page.tsx", import.meta.url), "utf8");
assert.ok(!/"use server"|\.insert\(|\.update\(|\.delete\(/.test(page), "page must not write");
// The Dates page and the matters list read leases through the same loader.
const dates = readFileSync(new URL("../app/dashboard/dates/page.tsx", import.meta.url), "utf8");
assert.ok(dates.includes("loadClockTenancies") && server.includes("loadClockTenancies"));


// S882b: two foreign keys join visits and jobs since 0361, so every embed of the job from a visit names its key.
for (const f of ["app/api/cron/appointment-reminder/route.ts", "lib/visit-units-server.ts", "lib/visit-followup-server.ts"]) {
  const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.ok(!/work_order:work_orders[(!](?!work_order_appointments_work_order_id_fkey)/.test(src.replace(/work_order:work_orders!work_order_appointments_work_order_id_fkey/g, "")), `${f} embeds the job without naming the key`);
  assert.ok(src.includes("work_order:work_orders!work_order_appointments_work_order_id_fkey"), f);
}

// S882j: leases with no payment ever recorded get one calm line, never a debt claim, and not one per lease.
{
  const nr = { ...who, lines: who.lines.map((l) => ({ ...l, status: "not_recorded", paidCents: 0, owingCents: 0 })), waiting: [], unassigned: [] } as unknown as typeof who;
  const list = rentMattersBoth(nr, nr, today, "January 2027", "December 2026");
  assert.equal(list.filter((m) => m.kind === "rent").length, 1);
  assert.equal(list[0].key, "rent:not_recorded");
  assert.equal(list[0].lane, "coming_up");
  assert.ok(!/owing|unpaid|late/i.test(`${list[0].what} ${list[0].status}`));
  // S882d round 4: a later month may hold a payment, so the line never says "ever".
  assert.equal(list[0].status, nr.lines.length === 1 ? "No payment is recorded for this month or earlier on this lease." : "No payment is recorded for this month or earlier on these leases.");
  const oneLease = { ...nr, lines: nr.lines.slice(0, 1) } as unknown as typeof who;
  assert.equal(rentMattersBoth(oneLease, oneLease, today, "January 2027", "December 2026")[0].status, "No payment is recorded for this month or earlier on this lease.");
  assert.ok(!/\bever\b/.test(readFileSync("lib/matters.ts", "utf8").split("rent:not_recorded")[1].slice(0, 600)));
  const outside = { ...nr, lines: nr.lines.map((l) => ({ ...l, collectedOutside: true })) } as unknown as typeof who;
  assert.equal(rentMattersBoth(outside, outside, today, "January 2027", "December 2026").length, 0);
}

console.log("test-s882a-matters: ok");
