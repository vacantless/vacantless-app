// S882a: open matters. Run: npx tsx scripts/test-s882a-matters.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { awayCheck, awayDays, buildMatters, clockMatters, daysFrom, draftMatter, jobMatter, mattersHeadline, rentMatters, reportMatter, sortMatters, type MatterJob } from "../lib/matters";
import { buildWhoPaid } from "../lib/who-paid";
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
for (const st of ["offered", "accepted", "quoted"]) {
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
assert.match(jobMatter(job({ status: "in_progress", scheduledFor: "2027-01-10" }), today, now).status, /In progress since Jan 10\. Nobody has marked it done/);
// A trade's "done" with the job still open is treated the same way: ask.
assert.equal(jobMatter(job({ latest: offer({ status: "completed", scheduledFor: "2027-01-10" }) }), today, now).lane, "needs_you");
// The confirmed visit date wins over a stale dispatch date.
assert.equal(jobMatter(job({ latest: offer({ status: "scheduled", scheduledFor: "2027-01-10" }), visit: vis({ status: "confirmed", date: "2027-01-15", unitsAsked: 0, unitsAnswered: 0 }) }), today, now).lane, "waiting");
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
assert.match(rent.find((m) => m.tenancyId === "t2")!.status, /\$1,500 came in\. \$500 is still owing/);
assert.match(rent.find((m) => m.tenancyId === "t3")!.status, /No payment recorded yet\. \$2,000 is owing/);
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

console.log("test-s882a-matters: ok");
