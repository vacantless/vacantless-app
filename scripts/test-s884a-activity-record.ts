// S884a: the activity record. Run: npx tsx scripts/test-s884a-activity-record.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACTIVITY_STATE_LABEL, AUTOPOST_NOTE_START, actLabel, briefingDay, briefingHeadline, buildActivityItems, buildActivityRecord, dollars, greeting, rentRecordedByItself, shortActivityDay, type ActivityInput, type ActivityPayment } from "../lib/activity-record";
import { autopostNote } from "../lib/etransfer-autopost";
import type { Matter } from "../lib/matters";
import { whoPaidMonth } from "../lib/who-paid";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

const today = "2026-12-22";
const since = "2026-12-16";
const empty: ActivityInput = { since, today, payments: [], leads: [], offerBookings: [], dispatches: [], jobsDone: [], n1Served: [], matters: [] };
const matter = (over: Partial<Matter>): Matter => ({
  key: "m1", kind: "repair_job", lane: "needs_you", owner: "you", propertyId: "p1", tenancyId: "t1", where: "88 Lakeview Ave Unit 1", what: "Dishwasher not draining",
  status: "Riverside Appliance quoted $165", next: { label: "Open the job", href: "/dashboard/maintenance" }, due: null, needsYes: true, followUp: null, doneWhen: "x", urgent: false, ageDays: 2, ...over,
});
const pay = (over: Partial<ActivityPayment>): ActivityPayment => ({ id: "a", tenancyId: "t1", who: "88 Lakeview Ave Unit 1", amountCents: 140000, source: "etransfer", note: autopostNote("SAM WATCHER"), day: "2026-12-17", periodMonth: "2026-12-01", ...over });

assert.equal(dollars(140000), "$1,400");
assert.equal(dollars(142660), "$1,426.60");
assert.equal(shortActivityDay("2026-12-22"), "Dec 22");
assert.equal(shortActivityDay(null), "");

// The note the automatic recorder writes is the one this file looks for.
assert.ok(autopostNote("AVA LEE").startsWith(AUTOPOST_NOTE_START));

// Rent: only a row that proves it is "done for you". A bank row, a typed row and a
// held e-Transfer the landlord confirmed by hand (no automatic note) are the landlord's.
assert.equal(rentRecordedByItself({ source: "stripe", note: null }), true);
assert.equal(rentRecordedByItself({ source: "rotessa", note: null }), true);
assert.equal(rentRecordedByItself({ source: "etransfer", note: autopostNote("AVA LEE") }), true);
assert.equal(rentRecordedByItself({ source: "etransfer", note: null }), false);
assert.equal(rentRecordedByItself({ source: "etransfer", note: "Confirmed by hand" }), false);
assert.equal(rentRecordedByItself({ source: "bank", note: null }), false);
assert.equal(rentRecordedByItself({ source: "manual", note: autopostNote("X") }), false);
assert.equal(rentRecordedByItself({ source: null, note: null }), false);
{
  const r = buildActivityRecord({
    ...empty,
    payments: [
      pay({ id: "a" }),
      pay({ id: "b", source: "manual", note: null, amountCents: 100000, day: "2026-12-18" }),
      pay({ id: "c", source: "stripe", day: "2026-12-01" }),
      pay({ id: "d", source: "stripe", amountCents: 0 }),
      pay({ id: "e", source: "bank", note: null }),
      pay({ id: "f", source: "etransfer", note: null }),
    ],
  });
  assert.equal(r.handled, 1);
  assert.equal(r.counts.done_you, 3);
  const a = r.items.find((i) => i.key === "rent_payments:a")!;
  assert.equal(a.what, "Recorded $1,400 of rent for 88 Lakeview Ave Unit 1");
  // The line opens the month the payment counts for.
  assert.equal(a.href, "/dashboard/rent/who-paid?month=2026-12");
  // Who paid opens that month from the link (lib/who-paid.ts whoPaidMonth).
  assert.equal(whoPaidMonth(new URL(`http://x${pay({ periodMonth: "2026-11-01" }).periodMonth ? buildActivityItems({ ...empty, payments: [pay({ periodMonth: "2026-11-01" })] })[0].href : ""}`).searchParams.get("month"), today), "2026-11-01");
  assert.match(r.items.find((i) => i.key === "rent_payments:b")!.what, /^You recorded/);
  assert.equal(buildActivityItems({ ...empty, payments: [pay({ periodMonth: "x" })] })[0].href, "/dashboard/rent/who-paid");
}

// An inquiry counts only when the row carries the rental site's message key. The site name is shown as stored.
{
  const items = buildActivityItems({
    ...empty,
    leads: [
      { id: "l1", name: "Ava Martin", site: "Kijiji", hasSiteMessageKey: true, day: "2026-12-21" },
      { id: "l2", name: "Typed In", site: null, hasSiteMessageKey: false, day: "2026-12-21" },
      { id: "l3", name: null, site: " ", hasSiteMessageKey: true, day: "2026-12-21" },
      { id: "l4", name: "Mia Chen", site: "website", hasSiteMessageKey: true, day: "2026-12-21" },
    ],
  });
  assert.equal(items.length, 3);
  // "website" is the intake's fallback, not a site name.
  assert.equal(items[2].what, "Picked up Mia Chen's inquiry");
  assert.equal(items[0].what, "Picked up Ava Martin's inquiry from Kijiji");
  assert.deepEqual(items[0].source, { table: "leads", id: "l1" });
  assert.equal(items[1].what, "Picked up a renter's inquiry");
}

// Viewings: only a time the renter picked from an offer is counted. A cancelled one is nothing.
{
  const items = buildActivityItems({
    ...empty,
    offerBookings: [
      { offerId: "o1", leadId: "l1", renter: "Emma Wilson", whenLabel: "Thu Dec 24, 5:30 pm", day: "2026-12-22", cancelled: false },
      { offerId: "o2", leadId: "l2", renter: "Gone", whenLabel: "x", day: "2026-12-21", cancelled: true },
      { offerId: "o3", leadId: "l3", renter: "Old", whenLabel: "x", day: "2026-12-01", cancelled: false },
    ],
  });
  assert.deepEqual(items.map((i) => i.key), ["viewing_offers:o1"]);
  assert.equal(items[0].what, "Emma Wilson picked a viewing time: Thu Dec 24, 5:30 pm");
  assert.equal(items[0].state, "done_vacantless");
}

// Repairs: booking and finishing are the landlord's. No claim about a quote. A job finished through a trade offer is counted once.
{
  const items = buildActivityItems({
    ...empty,
    dispatches: [{ id: "d1", jobTitle: '"Dishwasher not draining"', trade: "Riverside Appliance", bookedDay: "2026-12-22", bookedForLabel: "Tue Dec 29", completedDay: "2026-12-22", jobFinished: true }],
    jobsDone: [
      { id: "w1", title: '"Faucet"', completedDay: "2026-12-19", hasDispatch: false },
      { id: "w2", title: '"Dishwasher not draining"', completedDay: "2026-12-22", hasDispatch: true },
    ],
    n1Served: [{ tenancyId: "t1", where: "88 Lakeview Ave Unit 1", servedDay: "2026-12-20" }],
  });
  assert.equal(items.length, 4);
  assert.equal(items[0].what, 'You booked Riverside Appliance for "Dishwasher not draining". Set for Tue Dec 29.');
  assert.ok(!items.some((i) => /quote|approved/i.test(i.what)));
  assert.ok(items.every((i) => i.state === "done_you"));
  // A job the tenant reopened ("not fixed") no longer reads finished.
  const reopened = buildActivityItems({ ...empty, dispatches: [{ id: "d1", jobTitle: "a repair", trade: "T", bookedDay: null, bookedForLabel: null, completedDay: "2026-12-22", jobFinished: false }] });
  assert.equal(reopened.length, 0);
}

// Nothing in the rules counts a reminder.
{
  const src = readFileSync(new URL("../lib/activity-record.ts", import.meta.url), "utf8");
  assert.ok(!/Reminded/.test(src));
}

// Open matters land in the four states that are not done, by lane. Urgent is carried, sorts first,
// and an urgent step that is someone else's is shown on top without being called a decision.
{
  const r = buildActivityRecord({
    ...empty,
    matters: [
      matter({ key: "a", lane: "needs_you", needsYes: true }),
      matter({ key: "b", lane: "needs_you", needsYes: false, due: "2026-12-10" }),
      matter({ key: "c", lane: "needs_you", needsYes: false, urgent: true }),
      matter({ key: "d", lane: "waiting", owner: "tenant", due: "2026-12-20" }),
      matter({ key: "e", lane: "coming_up", due: "2027-01-31" }),
      matter({ key: "f", lane: "waiting", owner: "trade", urgent: true }),
    ],
  });
  assert.deepEqual(r.counts, { done_vacantless: 0, done_you: 0, waiting_other: 2, waiting_approval: 1, scheduled: 1, needs_you: 2 });
  assert.equal(r.decisions, 3);
  assert.equal(r.urgentOpen, 1);
  // Urgent and undated comes before dated and not urgent, inside each state.
  assert.deepEqual(r.items.filter((i) => i.state === "needs_you").map((i) => i.key), ["open:c", "open:b"]);
  assert.deepEqual(r.items.filter((i) => i.state === "waiting_other").map((i) => i.key), ["open:f", "open:d"]);
  // The card carries where it stands and the button's words.
  assert.equal(r.items[0].detail, "Riverside Appliance quoted $165");
  assert.equal(r.items[0].nextLabel, "Open the job");
  // What needs the landlord is first even with finished work on the list.
  const withDone = buildActivityRecord({ ...empty, payments: [pay({ day: "2026-12-22" })], matters: [matter({ key: "c", needsYes: false, urgent: true })] });
  assert.equal(withDone.items[0].state, "needs_you");
  assert.equal(briefingDay(withDone, true), "needs_you");
  // An urgent job already with a trade: never "all clear", and not called a decision.
  const withTrade = buildActivityRecord({ ...empty, payments: [pay({})], matters: [matter({ key: "f", lane: "waiting", owner: "trade", urgent: true })] });
  assert.equal(withTrade.decisions, 0);
  assert.equal(briefingDay(withTrade, true), "needs_you");
  assert.deepEqual(briefingHeadline(withTrade, "needs_you"), { handled: "1 task completed for you.", decisions: "1 urgent thing open." });
}

// The same row handed in twice is counted once.
assert.equal(buildActivityRecord({ ...empty, payments: [pay({}), pay({})] }).handled, 1);

// Every item names one row and one page, and no two share a key.
{
  const all = buildActivityItems({
    ...empty,
    payments: [pay({})],
    leads: [{ id: "l1", name: null, site: null, hasSiteMessageKey: true, day: "2026-12-21" }],
    offerBookings: [{ offerId: "o1", leadId: null, renter: null, whenLabel: "Thu Dec 24, 5:30 pm", day: "2026-12-22", cancelled: false }],
    matters: [matter({})],
  });
  for (const i of all) {
    assert.ok(i.source.table && i.source.id, i.key);
    assert.ok(i.href.startsWith("/dashboard"), i.key);
  }
  assert.equal(new Set(all.map((x) => x.key)).size, all.length);
}

// The five days.
{
  const none = buildActivityRecord(empty);
  assert.equal(briefingDay(none, false), "new_account");
  assert.equal(briefingDay(none, true), "quiet");
  assert.deepEqual(briefingHeadline(none, "quiet"), { handled: null, decisions: "You're all caught up." });
  assert.equal(briefingHeadline(none, "new_account").handled, null);

  const clear = buildActivityRecord({ ...empty, payments: [pay({})] });
  assert.equal(briefingDay(clear, true), "all_clear");
  assert.deepEqual(briefingHeadline(clear, "all_clear"), { handled: "1 task completed for you.", decisions: "You're all caught up." });

  const busy = buildActivityRecord({ ...empty, matters: [matter({ key: "a" }), matter({ key: "b" })] });
  assert.deepEqual(briefingHeadline(busy, briefingDay(busy, true)), { handled: null, decisions: "2 decisions for you." });

  // A record that did not load never reads as good news.
  const failedEmpty = buildActivityRecord(empty, true);
  assert.equal(briefingDay(failedEmpty, false), "incomplete");
  assert.equal(briefingDay(failedEmpty, true), "incomplete");
  assert.deepEqual(briefingHeadline(failedEmpty, "incomplete"), { handled: null, decisions: "Some records did not load." });
  const failedSome = buildActivityRecord({ ...empty, payments: [pay({})] }, true);
  assert.deepEqual(briefingHeadline(failedSome, briefingDay(failedSome, true)), { handled: "At least 1 completed for you.", decisions: "Some records did not load." });
  const failedBusy = buildActivityRecord({ ...empty, matters: [matter({})] }, true);
  assert.deepEqual(briefingHeadline(failedBusy, briefingDay(failedBusy, true)), { handled: null, decisions: "At least 1 for you to decide." });
}

// The button says what the landlord can do, not where it goes.
assert.equal(actLabel({ kind: "approve_quote", dispatchId: "d", jobTitle: "x", trade: "t", quoteCents: 16500, quoteNote: null, proposedDate: null }, "See the quote"), "Review $165 quote");
assert.equal(actLabel({ kind: "approve_quote", dispatchId: "d", jobTitle: "x", trade: "t", quoteCents: null, quoteNote: null, proposedDate: null }, null), "Review the quote");
assert.equal(actLabel({ kind: "record_rent", tenancyId: "t", month: "2026-12-01", monthName: "December", owingCents: 1, paidCents: 0 }, null), "Review payment");
assert.equal(actLabel({ kind: "rent_increase", tenancyId: "t", serveBy: "2027-01-31" }, null), "Prepare rent increase");
assert.equal(actLabel(null, "Open the lease"), "Open the lease");
assert.equal(actLabel(null, null), "Open it");
// The action rides from the open matter to the briefing item.
{
  const act = { kind: "rent_increase" as const, tenancyId: "t1", serveBy: "2027-01-31" };
  const it = buildActivityItems({ ...empty, matters: [matter({ act })] })[0];
  assert.deepEqual(it.act, act);
  assert.equal(buildActivityItems({ ...empty, payments: [pay({})] })[0].act, null);
}

assert.equal(greeting(8, "Noam"), "Good morning, Noam.");
assert.equal(greeting(13, " "), "Good afternoon.");
assert.equal(greeting(19, null), "Good evening.");

// The loader: every read names the account, the joins are the single-key ones, and it only reads.
{
  const src = readFileSync(new URL("../lib/activity-record-server.ts", import.meta.url), "utf8");
  const froms = src.match(/\.from\("[a-z_]+"\)/g) ?? [];
  const scoped = src.match(/\.eq\("organization_id", orgId\)/g) ?? [];
  assert.equal(froms.length, 7);
  assert.equal(scoped.length, froms.length);
  // work_order_appointments has two keys to work_orders (S882b); this loader must not join through it.
  assert.ok(!src.includes("work_order_appointments"));
  // The viewing line shows the time the renter picked, not a later move.
  assert.ok(src.includes("whenLabel(o.chosen_slot ??"));
  // A finished line needs the job itself to still read completed.
  assert.ok(src.includes('jobFinished: d.work_order?.status === "completed"'));
  assert.ok(!/createAdminClient|\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/.test(src));
}

// Plain words in everything a landlord reads.
{
  const texts = [
    ...Object.values(ACTIVITY_STATE_LABEL),
    ...buildActivityItems({
      ...empty,
      payments: [pay({}), pay({ id: "b", source: "manual", note: null })],
      leads: [{ id: "l1", name: "Ava Martin", site: "Kijiji", hasSiteMessageKey: true, day: "2026-12-21" }],
      offerBookings: [{ offerId: "o1", leadId: "l1", renter: "Emma Wilson", whenLabel: "Thu Dec 24, 5:30 pm", day: "2026-12-22", cancelled: false }],
      dispatches: [{ id: "d1", jobTitle: "a repair", trade: "Riverside Appliance", bookedDay: "2026-12-22", bookedForLabel: "Tue Dec 29", completedDay: "2026-12-22", jobFinished: true }],
      n1Served: [{ tenancyId: "t1", where: "88 Lakeview Ave Unit 1", servedDay: "2026-12-20" }],
    }).map((i) => i.what),
    "You're all caught up.",
    "4 tasks completed for you.",
    "Some records did not load.",
    "At least 2 for you to decide.",
    "1 urgent thing open.",
    "2 urgent things open.",
  ];
  for (const t of texts) {
    assert.ok(!t.includes("\u2014"), t);
    const issues = checkPlainLanguage(t);
    assert.deepEqual(issues, [], `${t}: ${JSON.stringify(issues)}`);
  }
}

console.log("test-s884a-activity-record: ok");
