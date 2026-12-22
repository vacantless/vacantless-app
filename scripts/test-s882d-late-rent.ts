// S882d: late rent monitoring, the decisions. Run: npx tsx scripts/test-s882d-late-rent.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildWhoPaid, isBusinessDay, ontarioHolidays, owesFor, settleUntilFor, shiftMonth, WHO_PAID_STATUS_WORDS, type WhoPaidPayment, type WhoPaidTenancy, type WhoPaidWaiting } from "../lib/who-paid";
import { whoPaidHeadline } from "../lib/who-paid-server";
import {
  LATE_RENT_DEFAULTS,
  LATE_RENT_MONITORING_SINCE,
  LATE_RENT_SWEEP_REGISTERED,
  carriedForward,
  cleanLateRentSettings,
  decideLateRent,
  inLateRentSendWindow,
  lateRentKey,
  lateRentLine,
  lateRentMessage,
  planLateRentRun,
  rentDollars,
  shortDay,
  torontoDay,
  torontoNow,
  type LateRentBankCredit,
  type LateRentDecision,
  type LateRentMark,
  type LateRentSettings,
} from "../lib/late-rent";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

const JAN = "2027-01-01";
const DEC = "2026-12-01";
const t = (over: Partial<WhoPaidTenancy> = {}): WhoPaidTenancy => ({
  id: "t1", address: "12 Elm St, Unit 1", tenantNames: ["Ava Lee"], status: "active", startDate: "2025-06-01", endDate: null, rentCents: 125000, rail: "none", ...over,
});
const p = (over: Partial<WhoPaidPayment> = {}): WhoPaidPayment => ({
  id: "p1", tenancyId: "t1", amountCents: 125000, periodMonth: JAN, paidOn: "2027-01-02", source: "manual", method: "e_transfer", ...over,
});
type Ret = { tenancyId: string; incurredOn: string; note: string | null; byHand?: boolean; periodMonth?: string | null };
type World = {
  tenancies?: WhoPaidTenancy[];
  payments?: WhoPaidPayment[];
  returns?: Ret[];
  waiting?: WhoPaidWaiting[];
  marks?: LateRentMark[];
  settings?: Partial<LateRentSettings>;
  bankCredits?: LateRentBankCredit[];
  month?: string;
  /** The month before is left unpaid. By default it is paid in full. */
  prevUnpaid?: boolean;
  /** No payment was ever recorded on these leases. By default each has an old one. */
  neverPaid?: boolean;
  sending?: boolean;
  /** When every ledger row was typed in (rent_payments.created_at). */
  enteredAt?: string;
};
const copySeen: string[] = [];
function decide(today: string, w: World = {}): LateRentDecision[] {
  const month = w.month ?? `${today.slice(0, 7)}-01`;
  const prevMonth = shiftMonth(month, -1);
  const given = { today, tenancies: w.tenancies ?? [t()], payments: w.payments ?? [], returns: w.returns ?? [] };
  // The month before is paid on its 1st unless the case says otherwise.
  const payments = [
    ...given.payments,
    ...(w.prevUnpaid
      ? []
      : given.tenancies
          .filter((x) => !given.payments.some((y) => y.tenancyId === x.id && y.periodMonth === prevMonth))
          .map((x) => p({ id: `prev-${x.id}`, tenancyId: x.id, amountCents: x.rentCents ?? 0, periodMonth: prevMonth, paidOn: prevMonth }))),
  ];
  const base = { ...given, payments };
  // The ledger: everything above, and one old payment so the lease has been recorded here before.
  const history = [
    ...payments.map((x) => ({ tenancyId: x.tenancyId, periodMonth: x.periodMonth, amountCents: x.amountCents })),
    ...(w.neverPaid ? [] : given.tenancies.map((x) => ({ tenancyId: x.id, periodMonth: "2025-09-01", amountCents: x.rentCents ?? 100 }))),
  ];
  const out = decideLateRent({
    orgId: "org1",
    history: w.enteredAt ? history.map((x) => ({ ...x, createdAt: w.enteredAt })) : history,
    returnHistory: given.returns.map((r) => ({ tenancyId: r.tenancyId, incurredOn: r.incurredOn })),
    sending: w.sending,
    picture: buildWhoPaid({ ...base, month, waiting: w.waiting ?? [] }),
    previous: buildWhoPaid({ ...base, month: prevMonth, waiting: [] }),
    today,
    settings: { ...LATE_RENT_DEFAULTS, ...(w.settings ?? {}) },
    marks: w.marks ?? [],
    bankCredits: w.bankCredits ?? [],
  });
  for (const x of out) if (x.words) copySeen.push(x.words);
  return out;
}
const one = (today: string, w: World = {}, id = "t1") => decide(today, w).find((x) => x.tenancyId === id) as LateRentDecision;
const mark = (stage: LateRentMark["stage"], sentOn: string | null, month = JAN, tenancyId = "t1"): LateRentMark => ({ tenancyId, month, stage, sentOn });

// ---- Settings: safe defaults, overrides, and limits -------------------------
assert.deepEqual(LATE_RENT_DEFAULTS, { enabled: true, firstDay: 3, secondAfterDays: 4 });
assert.deepEqual(cleanLateRentSettings(null), LATE_RENT_DEFAULTS);
assert.deepEqual(cleanLateRentSettings({}), LATE_RENT_DEFAULTS);
assert.deepEqual(cleanLateRentSettings({ late_rent_enabled: false, late_rent_first_day: 5, late_rent_second_after_days: 2 }), { enabled: false, firstDay: 5, secondAfterDays: 2 });
// Never before the 2nd: a 1 or a 0 falls back to the 3rd.
assert.equal(cleanLateRentSettings({ late_rent_first_day: 1 }).firstDay, 3);
assert.equal(cleanLateRentSettings({ late_rent_first_day: 0 }).firstDay, 3);
assert.equal(cleanLateRentSettings({ late_rent_first_day: 2 }).firstDay, 2);
assert.equal(cleanLateRentSettings({ late_rent_first_day: 29 }).firstDay, 3);
assert.equal(cleanLateRentSettings({ late_rent_first_day: "x" }).firstDay, 3);
assert.equal(cleanLateRentSettings({ late_rent_first_day: 4.5 }).firstDay, 3);
assert.equal(cleanLateRentSettings({ late_rent_second_after_days: 0 }).secondAfterDays, 4);
assert.equal(cleanLateRentSettings({ late_rent_second_after_days: 22 }).secondAfterDays, 4);
// Only an explicit false turns it off.
assert.equal(cleanLateRentSettings({ late_rent_enabled: null }).enabled, true);
// A bad setting handed straight to the decision is cleaned too.
assert.equal(one("2027-01-02", { settings: { firstDay: 1 } }).reason, "before_first_day");

// ---- Small helpers ----------------------------------------------------------
assert.equal(rentDollars(125000), "$1,250");
assert.equal(rentDollars(125050), "$1,250.50");
assert.equal(rentDollars(99), "$0.99");
assert.equal(shortDay("2027-01-03"), "Jan 3");
assert.equal(lateRentKey("o", "t", JAN, "first"), "late-rent:o:t:2027-01-01:first");
// Toronto time, not UTC: 04:30 UTC on Jan 3 is still Jan 2 in Toronto.
assert.deepEqual(torontoNow(Date.parse("2027-01-03T04:30:00Z")), { today: "2027-01-02", hour: 23 });
assert.deepEqual(torontoNow(Date.parse("2027-01-03T15:00:00Z")), { today: "2027-01-03", hour: 10 });
assert.deepEqual(torontoNow(Date.parse("2027-07-03T13:00:00Z")), { today: "2027-07-03", hour: 9 });
assert.equal(torontoDay("2027-01-01T03:00:00Z"), "2026-12-31");
assert.equal(torontoDay(null), null);
assert.equal(inLateRentSendWindow(8), false);
assert.equal(inLateRentSendWindow(9), true);
assert.equal(inLateRentSendWindow(19), true);
assert.equal(inLateRentSendWindow(20), false);

// ---- Nothing yet ------------------------------------------------------------
assert.equal(one("2026-12-28", { month: JAN }).reason, "not_due");
assert.equal(one("2027-01-01").reason, "not_due");
const jan2 = one("2027-01-02");
assert.equal(jan2.action, "none");
assert.equal(jan2.reason, "before_first_day");
assert.equal(jan2.words, "You are told on Jan 3 if rent is still not recorded.");

// ---- Tell the landlord: the first notice, on the default 3rd ---------------
const jan3 = one("2027-01-03");
assert.equal(jan3.action, "tell");
assert.equal(jan3.stage, "first");
assert.equal(jan3.key, "late-rent:org1:t1:2027-01-01:first");
assert.equal(jan3.owingCents, 125000);
assert.equal(jan3.unsure, false);
assert.equal(lateRentLine(jan3), "12 Elm St, Unit 1, Ava Lee: $1,250 is not recorded as paid.");
// Override: first notice on the 5th.
assert.equal(one("2027-01-04", { settings: { firstDay: 5 } }).reason, "before_first_day");
assert.equal(one("2027-01-05", { settings: { firstDay: 5 } }).action, "tell");
// Override: the 2nd is the earliest.
assert.equal(one("2027-01-02", { settings: { firstDay: 2 } }).action, "tell");

// ---- Remind the landlord: the second notice, N days after the first went ---
const told = [mark("first", "2027-01-03")];
const jan6 = one("2027-01-06", { marks: told });
assert.equal(jan6.action, "none");
assert.equal(jan6.reason, "told_first");
assert.equal(jan6.words, "You were told on Jan 3. A reminder follows on Jan 7 if rent is still not recorded.");
const jan7 = one("2027-01-07", { marks: told });
assert.equal(jan7.action, "remind");
assert.equal(jan7.stage, "second");
assert.equal(jan7.key, "late-rent:org1:t1:2027-01-01:second");
// Override: 2 days.
assert.equal(one("2027-01-04", { marks: told, settings: { secondAfterDays: 2 } }).reason, "told_first");
assert.equal(one("2027-01-05", { marks: told, settings: { secondAfterDays: 2 } }).action, "remind");
// Counted from the day the first one really went, not from the setting.
assert.equal(one("2027-01-12", { marks: [mark("first", "2027-01-09")] }).reason, "told_first");
assert.equal(one("2027-01-13", { marks: [mark("first", "2027-01-09")] }).action, "remind");
// After both: no third notice, ever.
const twice = [mark("first", "2027-01-03"), mark("second", "2027-01-07")];
const jan20 = one("2027-01-20", { marks: twice });
assert.equal(jan20.action, "none");
assert.equal(jan20.reason, "told_twice");
assert.equal(jan20.words, "You were told on Jan 3 and Jan 7. No more notices are sent this month.");
// A claim with no send behind it is not "told": the first notice is still due.
assert.equal(one("2027-01-03", { marks: [mark("first", null)] }).action, "tell");

// ---- Stop: paid, or the landlord has it in hand -----------------------------
const paid = one("2027-01-05", { payments: [p()] });
assert.equal(paid.action, "stop");
assert.equal(paid.reason, "paid");
assert.equal(paid.words, null);
// Paid after a notice: it stops, and the page still says when you were told.
const paidLater = one("2027-01-08", { payments: [p({ paidOn: "2027-01-05" })], marks: told });
assert.equal(paidLater.action, "stop");
assert.equal(paidLater.words, "You were told on Jan 3.");
const hand = one("2027-01-07", { marks: [...told, mark("in_hand", null)] });
assert.equal(hand.action, "stop");
assert.equal(hand.reason, "in_hand");
// In hand for January says nothing about February.
assert.equal(one("2027-02-03", { marks: [mark("in_hand", null)], month: "2027-02-01" }).action, "tell");
// Overpayment is paid.
const over = one("2027-01-05", { payments: [p({ amountCents: 130000 })] });
assert.equal(over.action, "stop");
assert.equal(over.owingCents, 0);

// ---- The whole thing switched off ------------------------------------------
const off = one("2027-01-10", { settings: { enabled: false } });
assert.equal(off.action, "none");
assert.equal(off.reason, "off");
assert.equal(off.words, null, "the page says it once above the list");

// ---- Partial payment: what came in and what is owing ------------------------
const part = one("2027-01-03", { payments: [p({ amountCents: 50000 })] });
assert.equal(part.action, "tell");
assert.equal(part.paidCents, 50000);
assert.equal(part.owingCents, 75000);
assert.equal(lateRentLine(part), "12 Elm St, Unit 1, Ava Lee: $500 came in. $750 is not recorded as paid.");

// ---- A payment sent back by the bank after it showed paid -------------------
const bounced: World = { payments: [p({ paidOn: "2027-01-01" })], returns: [{ tenancyId: "t1", incurredOn: "2027-01-20", note: null, byHand: true }] };
assert.equal(one("2027-01-19", { payments: bounced.payments }).action, "stop");
const back = one("2027-01-20", bounced);
assert.equal(back.action, "tell");
assert.equal(back.owingCents, 125000);
assert.equal(back.paidCents, 0);
const backMsg = lateRentMessage({ month: JAN, items: [back] });
// Gate round 4, item 2: a return a person typed never says "owing" and never blames the bank.
assert.ok(backMsg.body.includes("- 12 Elm St, Unit 1, Ava Lee: A payment came back. $1,250 is not recorded as paid."), backMsg.body);
assert.ok(!/owing/.test(backMsg.body));
assert.equal(back.returnedByBank, false);
// A return the bank itself reported keeps the plain statement.
const bankBack = one("2027-01-06", { tenancies: [t({ rail: "rotessa" })], returns: [{ tenancyId: "t1", incurredOn: "2027-01-05", note: "NSF" }] });
assert.equal(bankBack.returnedByBank, true);
assert.equal(lateRentLine(bankBack), "12 Elm St, Unit 1, Ava Lee: The bank sent a payment back. $1,250 is owing.");
assert.equal(back.returned, true);

// ---- Wait: a bank debit is still settling -----------------------------------
const settling = one("2027-01-05", { tenancies: [t({ rail: "rotessa" })] });
assert.equal(settling.action, "wait");
assert.equal(settling.reason, "settling");
// Gate 2b: Jan 1, 2027 is a Friday holiday. Seven business days from Monday Jan 4 end on Jan 13.
assert.equal(settleUntilFor(JAN), "2027-01-13");
assert.equal(one("2027-01-08", { tenancies: [t({ rail: "rotessa" })] }).action, "wait");
assert.equal(one("2027-01-13", { tenancies: [t({ rail: "stripe" })] }).reason, "settling");
// Once the settling days are over with no payment, the landlord is told.
assert.equal(one("2027-01-14", { tenancies: [t({ rail: "rotessa" })] }).action, "tell");
// Gate 2a: half by e-Transfer, half by bank debit. The debit may still be settling: wait.
const half = one("2027-01-05", { tenancies: [t({ rail: "rotessa" })], payments: [p({ amountCents: 62500 })] });
assert.equal(half.action, "wait");
assert.equal(half.reason, "settling");
const halfLine = buildWhoPaid({ month: JAN, today: "2027-01-05", tenancies: [t({ rail: "rotessa" })], payments: [p({ amountCents: 62500 })], returns: [], waiting: [] }).lines[0];
assert.equal(halfLine.status, "settling");
assert.equal(halfLine.rail, "rotessa");
assert.equal(halfLine.note, "$625 came in. A bank debit through Rotessa may still be settling for the rest.");
copySeen.push(halfLine.note ?? "");
assert.equal(one("2027-01-14", { tenancies: [t({ rail: "rotessa" })], payments: [p({ amountCents: 62500 })] }).action, "tell");
// A debit the bank sent back does not wait for the settling days.
assert.equal(one("2027-01-06", { tenancies: [t({ rail: "rotessa" })], returns: [{ tenancyId: "t1", incurredOn: "2027-01-05", note: "NSF" }] }).action, "tell");
// No bank debit on the lease: no settling wait.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-05", tenancies: [t()], payments: [], returns: [], waiting: [] }).lines[0].settleUntil, null);
// The Ontario bank holidays, with a weekend holiday taken on the next free weekday.
assert.deepEqual([...ontarioHolidays(2027)].sort(), ["2027-01-01", "2027-02-15", "2027-03-26", "2027-05-24", "2027-07-01", "2027-08-02", "2027-09-06", "2027-10-11", "2027-12-27", "2027-12-28"]);
assert.deepEqual([...ontarioHolidays(2026)].sort(), ["2026-01-01", "2026-02-16", "2026-04-03", "2026-05-18", "2026-07-01", "2026-08-03", "2026-09-07", "2026-10-12", "2026-12-25", "2026-12-28"]);
assert.equal(isBusinessDay("2027-01-01"), false);
assert.equal(isBusinessDay("2027-01-02"), false);
assert.equal(isBusinessDay("2027-01-04"), true);
assert.equal(settleUntilFor("2027-02-01"), "2027-02-10");
assert.equal(settleUntilFor("2027-07-01"), "2027-07-13");

// ---- Wait: a held e-Transfer of about this amount ---------------------------
const held: WhoPaidWaiting[] = [{ id: "w1", counterpartyName: "Ava Lee", amountCents: 125000, txnDate: "2027-01-02", suggestedTenancyId: null }];
const waitHeld = one("2027-01-03", { waiting: held });
assert.equal(waitHeld.action, "wait");
assert.equal(waitHeld.reason, "holding");
assert.equal(waitHeld.words, "An e-Transfer of $1,250 is waiting for you. It may be this rent. No notice is sent before Jan 7.");
// Gate 4: a held e-Transfer a few dollars short, or for part of the rent, may be this rent.
assert.equal(one("2027-01-03", { waiting: [{ ...held[0], amountCents: 124700 }] }).action, "wait");
assert.equal(one("2027-01-03", { waiting: [{ ...held[0], amountCents: 115000 }] }).action, "wait");
const big = t({ rentCents: 200000 });
assert.equal(one("2027-01-03", { tenancies: [big], waiting: [{ ...held[0], amountCents: 199000 }] }).action, "wait");
const halves = one("2027-01-03", { tenancies: [big], waiting: [{ ...held[0], amountCents: 100000 }, { ...held[0], id: "w2", amountCents: 100000, counterpartyName: "Sam Roy" }] });
assert.equal(halves.action, "wait");
assert.equal(halves.unknowns.length, 1, "the sender is not named, so two equal halves read as one sentence");
// A held e-Transfer far bigger than anything this lease could be paying is not this rent.
assert.equal(one("2027-01-03", { waiting: [{ ...held[0], amountCents: 900000 }] }).action, "tell");
// Suggested for this lease: wait whatever the amount.
assert.equal(one("2027-01-03", { waiting: [{ ...held[0], amountCents: 60000, suggestedTenancyId: "t1" }] }).action, "wait");
// Suggested for another lease: not this one's.
assert.equal(one("2027-01-03", { waiting: [{ ...held[0], suggestedTenancyId: "t9" }] }).action, "tell");
// The wait has an end. Then the notice goes, and never states the amount as fact.
const heldLate = one("2027-01-07", { waiting: held });
assert.equal(heldLate.action, "tell");
assert.equal(heldLate.unsure, true);
assert.equal(lateRentLine(heldLate), "12 Elm St, Unit 1, Ava Lee: $1,250 is not recorded as paid. An e-Transfer of $1,250 is waiting for you. It may be this rent.");

// ---- Wait: bank transactions imported and not reviewed ----------------------
const bank = one("2027-01-03", { bankCredits: [{ amountCents: 125000, postedOn: "2027-01-02" }] });
assert.equal(bank.action, "wait");
assert.match(bank.words ?? "", /A bank deposit of \$1,250 is not reviewed yet\./);
assert.equal(one("2027-01-03", { bankCredits: [{ amountCents: 4200, postedOn: "2027-01-02" }] }).action, "tell");

// ---- Wait: money in this month with no month set ----------------------------
const loose = one("2027-01-03", { payments: [p({ periodMonth: null })] });
assert.equal(loose.action, "wait");
assert.match(loose.words ?? "", /\$1,250 came in this month with no month set\. It may be this rent\./);

// ---- Combined payments ------------------------------------------------------
const two = [t(), t({ id: "t2", address: "12 Elm St, Unit 2", tenantNames: ["Ava Lee"] })];
// One e-Transfer for two leases is held: both wait.
const both = decide("2027-01-03", { tenancies: two, waiting: [{ ...held[0], amountCents: 250000 }] });
assert.deepEqual(both.map((x) => x.action), ["wait", "wait"]);
// The same, suggested for one of them.
const sug = decide("2027-01-03", { tenancies: two, waiting: [{ ...held[0], amountCents: 250000, suggestedTenancyId: "t2" }] });
assert.deepEqual(sug.map((x) => x.action), ["wait", "wait"]);
// One payment for both was recorded on one lease: the other is not called late.
const onOne = decide("2027-01-03", { tenancies: two, payments: [p({ tenancyId: "t2", amountCents: 250000 })] });
assert.equal(onOne.find((x) => x.tenancyId === "t2")?.action, "stop");
const other = onOne.find((x) => x.tenancyId === "t1") as LateRentDecision;
assert.equal(other.action, "wait");
assert.match(other.words ?? "", /Another lease shows \$1,250 more than its rent\. It may belong here\./);
// Gate 4: three months paid ahead in December. January and February are covered, March is not.
const ahead = [p({ amountCents: 375000, periodMonth: DEC, paidOn: "2026-12-01" })];
const aheadJan = one("2027-01-03", { payments: ahead });
assert.equal(aheadJan.action, "none");
assert.equal(aheadJan.reason, "carried");
assert.equal(aheadJan.words, "Earlier months show $2,500 more than the rent. It likely covers this month. No notice is sent.");
assert.equal(one("2027-01-20", { payments: ahead }).reason, "carried");
assert.equal(one("2027-02-10", { payments: ahead, month: "2027-02-01", prevUnpaid: true }).reason, "carried");
assert.equal(one("2027-03-10", { payments: ahead, month: "2027-03-01", prevUnpaid: true }).action, "tell");
// Part of a month paid ahead is an unknown, not a cover.
const someAhead = one("2027-01-03", { payments: [p({ amountCents: 165000, periodMonth: DEC, paidOn: "2026-12-01" })] });
assert.equal(someAhead.action, "wait");
assert.match(someAhead.words ?? "", /Earlier months show \$400 more than the rent\. It may cover part of this month\./);
// First and last month recorded together when the lease began are not carried forward.
assert.equal(carriedForward({ tenancyId: "t1", rentCents: 125000, startDate: "2026-10-01" }, JAN, [{ tenancyId: "t1", periodMonth: "2026-10-01", amountCents: 250000 }, { tenancyId: "t1", periodMonth: "2026-11-01", amountCents: 125000 }, { tenancyId: "t1", periodMonth: DEC, amountCents: 125000 }]), 0);
// Without the ledger the month before is still read.
const noLedger = (payments: WhoPaidPayment[], today = "2027-01-03") =>
  decideLateRent({
    picture: buildWhoPaid({ month: JAN, today, tenancies: [t()], payments, returns: [], waiting: [] }),
    previous: buildWhoPaid({ month: DEC, today, tenancies: [t()], payments, returns: [], waiting: [] }),
    today,
    settings: LATE_RENT_DEFAULTS,
    marks: [],
  })[0];
assert.match(noLedger([p({ amountCents: 250000, periodMonth: DEC, paidOn: "2026-12-01" })]).words ?? "", /Last month shows \$1,250 more than the rent\. It may cover this month\./);
// Gate 4: a payment dated Dec 30 with no month set may be January's rent.
const dec30 = one("2027-01-03", { payments: [p({ periodMonth: null, paidOn: "2026-12-30" })] });
assert.equal(dec30.action, "wait");
assert.match(dec30.words ?? "", /\$1,250 came in last month with no month set\. It may be this rent\./);

// ---- Gate 1: rent that is not recorded here is not late rent ----------------
const never = one("2027-01-10", { neverPaid: true, prevUnpaid: true });
assert.equal(never.action, "none");
assert.equal(never.reason, "not_recorded_here");
assert.equal(never.words, "Rent is not being recorded here.");
// The weaker rule, without the ledger: this month and last month both empty.
assert.equal(noLedger([], "2027-01-10").reason, "not_recorded_here");
assert.equal(noLedger([p({ periodMonth: DEC, paidOn: "2026-12-01" })], "2027-01-10").action, "tell");
// One payment ever is enough for the lease to be watched.
assert.equal(one("2027-01-10", { prevUnpaid: true }).action, "tell");
// Gate round 4, item 3: a bank debit that is only set up is not a recorded payment. Its first debit may be next month.
const railNew = one("2027-01-14", { neverPaid: true, prevUnpaid: true, tenancies: [t({ rail: "stripe" })] });
assert.equal(railNew.action, "none");
assert.equal(railNew.reason, "not_recorded_here");
// Once one debit has been recorded, the lease is watched as before.
assert.equal(one("2027-01-14", { prevUnpaid: true, tenancies: [t({ rail: "stripe" })] }).action, "tell");
// A payment the bank sent back is real whatever the ledger holds.
assert.equal(one("2027-01-10", { neverPaid: true, prevUnpaid: true, tenancies: [t({ rail: "rotessa" })], returns: [{ tenancyId: "t1", incurredOn: "2027-01-05", note: "NSF" }] }).action, "tell");
// Gate round 4, item 2: a return a person typed does not make a never-recorded lease late.
const typedReturn = one("2027-01-10", { neverPaid: true, prevUnpaid: true, returns: [{ tenancyId: "t1", incurredOn: "2027-01-05", note: null, byHand: true }] });
assert.equal(typedReturn.action, "none");
assert.equal(typedReturn.reason, "not_recorded_here");

// ---- Gate round 4, item 1: a month is judged only once a payment is recorded for it or an earlier one ----
const FEB1 = "2027-02-01";
const big41 = t({ rentCents: 410000 });
// The first payment ever arrives on Jan 25 and is filed to February.
const febOnly = (amountCents: number) => [p({ id: "f1", amountCents, periodMonth: FEB1, paidOn: "2027-01-25" })];
const jan25 = one("2027-01-25", { tenancies: [big41], payments: febOnly(410000), neverPaid: true, prevUnpaid: true });
assert.equal(jan25.action, "none", "January is not late because February was paid early");
assert.equal(jan25.reason, "not_recorded_here");
assert.equal(jan25.words, "Rent is not being recorded here.");
// A first payment that is part of February: the Feb 3 notice is about February only.
const feb3 = one("2027-02-03", { tenancies: [big41], payments: febOnly(200000), neverPaid: true, prevUnpaid: true, month: FEB1 });
assert.equal(feb3.action, "tell");
assert.equal(feb3.lastMonthOwingCents, 0);
assert.equal(lateRentLine(feb3), "12 Elm St, Unit 1, Ava Lee: $2,000 came in. $2,100 is not recorded as paid.");
// Who paid says the same thing: January is "not recorded here", never unpaid.
const janPic = buildWhoPaid({ month: JAN, today: "2027-01-25", tenancies: [big41], payments: febOnly(410000), returns: [], waiting: [], firstRecorded: { t1: FEB1 } });
assert.equal(janPic.lines[0].status, "not_recorded");
assert.equal(WHO_PAID_STATUS_WORDS.not_recorded, "Not recorded here");
assert.equal(janPic.lines[0].note, "Rent is not being recorded here.");
assert.equal(janPic.lines[0].owingCents, 0);
assert.equal(janPic.owingCents, 0);
assert.equal(janPic.expectedCents, 0);
assert.equal(whoPaidHeadline(janPic, "January 2027", rentDollars), null);
assert.equal(decideLateRent({ picture: janPic, previous: null, today: "2027-01-25", settings: LATE_RENT_DEFAULTS, marks: [] })[0].reason, "not_recorded_here");
// February, the first recorded month, is judged as usual.
const febPic = buildWhoPaid({ month: FEB1, today: "2027-02-03", tenancies: [big41], payments: febOnly(200000), returns: [], waiting: [], firstRecorded: { t1: FEB1 } });
assert.equal(febPic.lines[0].status, "part");
// A lease with no payment at all, and one missing from the map: not recorded. A recorded earlier month: judged.
const firstPic = (firstRecorded: Record<string, string | null>, returns: Ret[] = []) =>
  buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t()], payments: [], returns, waiting: [], firstRecorded }).lines[0].status;
assert.equal(firstPic({ t1: null }), "not_recorded");
assert.equal(firstPic({}), "not_recorded");
assert.equal(firstPic({ t1: "2026-06-01" }), "late");
assert.equal(firstPic({ t1: JAN }), "late");
// A return a person typed does not change it; a return from the bank itself does.
assert.equal(firstPic({}, [{ tenancyId: "t1", incurredOn: "2027-01-05", note: null, byHand: true }]), "not_recorded");
assert.equal(firstPic({}, [{ tenancyId: "t1", incurredOn: "2027-01-05", note: "NSF" }]), "returned");
// Without the map nothing changes.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t()], payments: [], returns: [], waiting: [] }).lines[0].status, "late");

// ---- Gate round 4, item 4: a first payment dated Dec 30 and filed to December ------
const dec30Filed = one("2027-01-03", { payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-30" })], neverPaid: true });
assert.equal(dec30Filed.action, "wait");
assert.equal(dec30Filed.reason, "holding");
assert.equal(dec30Filed.words, "A payment dated Dec 30 is recorded for last month. It may be this rent. No notice is sent before Jan 7.");
assert.equal(one("2027-01-07", { payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-30" })], neverPaid: true }).action, "tell");
// Paid on Dec 19 or earlier is last month's rent, plainly.
assert.equal(one("2027-01-03", { payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-19" })] }).action, "tell");
// Something is already recorded for January: the December payment is not in question.
assert.ok(!(one("2027-01-03", { payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-30" }), p({ amountCents: 50000 })] }).words ?? "").includes("recorded for last month"));

// The notice never says rent is owing or owed, unless the bank sent a payment back.
for (const x of [jan3, part, heldLate]) assert.ok(!/\bow(ing|es|ed)\b/i.test(lateRentLine(x)), lateRentLine(x));

// ---- Gate 3 and final gate: a returned payment that may be last month's --------
const decLate = p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-28", method: "cheque" });
const janPaid = p({ id: "pj", paidOn: "2027-01-02" });
const jan6Return = [{ tenancyId: "t1", incurredOn: "2027-01-06", note: "NSF cheque", byHand: true }];
// Case B: December paid Dec 28, January paid Jan 2, a payment came back Jan 6. Not "paid", not "sent back".
const tied = buildWhoPaid({ month: JAN, today: "2027-01-07", tenancies: [t()], payments: [decLate, janPaid], returns: jan6Return, waiting: [] });
assert.equal(tied.lines[0].status, "return_unclear");
assert.equal(WHO_PAID_STATUS_WORDS.return_unclear, "A payment came back");
assert.equal(tied.lines[0].paidCents, 125000, "January's payment is not taken away");
assert.equal(tied.lines[0].returns.length, 0);
assert.equal(tied.lines[0].unknownReturns.length, 1);
assert.equal(tied.lines[0].note, "A payment came back. Was it this month's or last month's?");
assert.equal(tied.counts.paid, 0);
assert.equal(whoPaidHeadline(tied, "January 2027", rentDollars), "0 of 1 paid for January 2027.", "never everyone has paid");
// Late rent waits at most 7 days from the return, then tells the landlord.
const unclearW: World = { payments: [decLate, janPaid], returns: jan6Return };
const unclearWait = one("2027-01-07", unclearW);
assert.equal(unclearWait.action, "wait");
assert.equal(unclearWait.reason, "return_unclear");
assert.equal(unclearWait.words, "The bank sent a payment back on Jan 6. It may be for last month. No notice is sent before Jan 13.");
assert.equal(one("2027-01-12", unclearW).action, "wait");
const unclearTell = one("2027-01-13", unclearW);
assert.equal(unclearTell.action, "tell");
assert.equal(unclearTell.returnUnclear, true);
assert.equal(lateRentLine(unclearTell), "12 Elm St, Unit 1, Ava Lee: A payment came back. Was it this month's or last month's? The bank sent a payment back on Jan 6. It may be for last month.");
// Paid ahead does not hide it either.
assert.equal(one("2027-01-13", { payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-28", amountCents: 250000 }), janPaid], returns: jan6Return }).action, "tell");
// Case A: January cheque Jan 2, return Jan 8, nothing on file for December. It is January's: sent back, in full.
const caseA = buildWhoPaid({ month: JAN, today: "2027-01-09", tenancies: [t()], payments: [janPaid], returns: [{ tenancyId: "t1", incurredOn: "2027-01-08", note: null, byHand: true }], waiting: [] }).lines[0];
assert.equal(caseA.status, "returned");
assert.equal(caseA.owingCents, 125000);
assert.equal(caseA.paidCents, 0);
// December could be the bounced one and January is not paid yet: an unknown, so wait and say so.
const openBoth = one("2027-01-07", { payments: [decLate], returns: jan6Return });
assert.equal(openBoth.action, "wait");
assert.equal(openBoth.returned, false);
assert.match(openBoth.words ?? "", /The bank sent a payment back on Jan 6\. It may be for last month\./);
assert.equal(one("2027-01-13", { payments: [decLate], returns: jan6Return }).action, "tell");
// December paid on Dec 1 and long cleared: a January return is January's.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-07", tenancies: [t()], payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-01" }), janPaid], returns: jan6Return, waiting: [] }).lines[0].status, "returned");
// A Rotessa or Stripe return is dated by its own debit, so it stays in its month.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-07", tenancies: [t({ rail: "rotessa" })], payments: [decLate], returns: [{ tenancyId: "t1", incurredOn: "2027-01-06", note: "NSF" }], waiting: [] }).lines[0].status, "returned");
copySeen.push(tied.lines[0].note ?? "");

// ---- Round 3 ----------------------------------------------------------------------
// Item 4: two returns on one day read as one sentence. The wait is still 7 days, not the second-notice day.
const twoReturns: World = {
  payments: [decLate, janPaid],
  returns: [jan6Return[0], { ...jan6Return[0] }],
  settings: { firstDay: 3, secondAfterDays: 21 },
};
const twoWait = one("2027-01-07", twoReturns);
assert.equal(twoWait.unknowns.length, 1);
assert.equal(twoWait.words, "The bank sent a payment back on Jan 6. It may be for last month. No notice is sent before Jan 13.");
assert.equal(one("2027-01-13", twoReturns).action, "tell");
// Item 3: January half paid while the return is unclear. The notice gives the range, never one figure.
const halfUnclear = one("2027-01-13", { payments: [decLate, p({ id: "pj", paidOn: "2027-01-02", amountCents: 62500 })], returns: jan6Return });
assert.equal(halfUnclear.action, "tell");
assert.equal(halfUnclear.owingCents, 62500);
assert.equal(halfUnclear.owingMaxCents, 125000);
assert.equal(lateRentLine(halfUnclear), "12 Elm St, Unit 1, Ava Lee: $625 is recorded. $625 to $1,250 may be unpaid. The bank sent a payment back on Jan 6. It may be for last month.");
assert.ok(!lateRentLine(halfUnclear).includes("is not recorded as paid"));
// Item 1: repaid after the return. January is covered whichever payment came back: stop.
const repaidD = one("2027-01-10", { payments: [decLate, janPaid, p({ id: "pj2", paidOn: "2027-01-09" })], returns: jan6Return });
assert.equal(repaidD.action, "stop");
assert.equal(repaidD.reason, "paid");
// Item 2: once the landlord answers, the question is gone.
assert.equal(one("2027-01-07", { payments: [decLate, janPaid], returns: [{ ...jan6Return[0], periodMonth: DEC }] }).reason, "paid");
const answeredThis = one("2027-01-07", { payments: [decLate, janPaid], returns: [{ ...jan6Return[0], periodMonth: JAN }] });
assert.equal(answeredThis.action, "tell");
assert.equal(answeredThis.returned, true);
copySeen.push("$625 to $1,250 may be unpaid.");

// ---- Final gate: a wait always ends inside the month --------------------------
const lateDay = { firstDay: 28, secondAfterDays: 21 };
const bankHold = [{ amountCents: 125000, postedOn: "2027-01-20" }];
assert.equal(one("2027-01-28", { settings: lateDay, bankCredits: bankHold }).action, "wait");
assert.equal(one("2027-01-28", { settings: lateDay, bankCredits: bankHold }).words, "A bank deposit of $1,250 is not reviewed yet. It may be this rent. No notice is sent before Jan 31.");
assert.equal(one("2027-01-31", { settings: lateDay, bankCredits: bankHold }).action, "tell", "the wait ends on the last day of the month");
assert.equal(one("2027-01-31", { settings: { firstDay: 15, secondAfterDays: 20 }, bankCredits: bankHold }).action, "tell");
// An unrelated held $500 against $2,000 never holds the lease.
const big2 = t({ rentCents: 200000 });
const small = one("2027-01-03", { tenancies: [big2], waiting: [{ ...held[0], amountCents: 50000 }] });
assert.equal(small.action, "tell");
assert.equal(small.unsure, false);
assert.equal(one("2027-01-15", { tenancies: [big2], settings: { firstDay: 15, secondAfterDays: 20 }, waiting: [{ ...held[0], amountCents: 50000 }] }).action, "tell");
// Four held $500 that come to the rent do hold it.
const four = ["a", "b", "c", "d"].map((id) => ({ ...held[0], id, amountCents: 50000 }));
assert.equal(one("2027-01-03", { tenancies: [big2], waiting: four }).action, "wait");

// ---- Final gate: the carry forward never counts money twice --------------------
const L = { tenancyId: "t1", rentCents: 125000, startDate: "2025-06-01" };
const h = (periodMonth: string, amountCents: number) => ({ tenancyId: "t1", periodMonth, amountCents });
// A December payment that bounced and was replaced: both rows are on the ledger.
const twiceDec = [h(DEC, 125000), h(DEC, 125000)];
assert.equal(carriedForward(L, JAN, twiceDec), 125000, "without the return it would read as paid ahead");
assert.equal(carriedForward(L, JAN, twiceDec, [{ tenancyId: "t1", incurredOn: "2026-12-10" }]), 0);
assert.equal(carriedForward(L, JAN, twiceDec, [{ tenancyId: "t1", incurredOn: "2027-01-02" }]), 0, "a return early the next month covers it too");
assert.equal(carriedForward(L, JAN, twiceDec, [{ tenancyId: "t9", incurredOn: "2026-12-10" }]), 125000, "another lease's return changes nothing");
// A past rent cut: $1,400 a month then, $1,250 now. Not money paid ahead.
const cut = ["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", DEC].map((m) => h(m, 140000));
assert.equal(carriedForward(L, JAN, cut), 0);
// A recorded rent change date: nothing from before it is carried.
assert.equal(carriedForward({ ...L, rentChangedOn: "2027-01-01" }, JAN, [h(DEC, 375000)]), 0);
assert.equal(carriedForward({ ...L, rentChangedOn: "2026-12-01" }, JAN, [h("2026-11-01", 375000), h(DEC, 125000)]), 0);
assert.equal(carriedForward({ ...L, rentChangedOn: "2026-06-01" }, JAN, [h(DEC, 375000)]), 250000);
// Through the decision: unpaid January after a bounced and replaced December gets its notice.
const replaced: World = {
  payments: [p({ id: "d1", periodMonth: DEC, paidOn: "2026-12-01", method: "cheque" }), p({ id: "d2", periodMonth: DEC, paidOn: "2026-12-15" })],
  returns: [{ tenancyId: "t1", incurredOn: "2026-12-10", note: null, byHand: true }],
};
assert.equal(one("2027-01-03", replaced).action, "tell");
assert.equal(one("2027-01-03", replaced).reason, "first_due");

// A held e-Transfer for two months together.
assert.equal(one("2027-01-03", { waiting: [{ ...held[0], amountCents: 250000 }] }).action, "wait");

// ---- A lease ending mid-month: never called late ----------------------------
const ending = one("2027-01-10", { tenancies: [t({ endDate: "2027-01-15", status: "ended" })] });
assert.equal(ending.action, "none");
assert.equal(ending.reason, "ending");
assert.equal(ending.unsure, true);
assert.equal(ending.words, "This lease ends this month. A last month rent deposit may cover it. No notice is sent.");
// Ending on the last day of the month is the same case.
assert.equal(one("2027-01-10", { tenancies: [t({ endDate: "2027-01-31", status: "ended" })] }).reason, "ending");
// Ending next month is an ordinary month.
assert.equal(one("2027-01-10", { tenancies: [t({ endDate: "2027-02-28", status: "ended" })] }).action, "tell");

// ---- A lease that starts on the 15th ----------------------------------------
const started = one("2027-01-20", { tenancies: [t({ startDate: "2027-01-15" })] });
assert.equal(started.action, "wait");
assert.equal(started.reason, "started");
assert.equal(started.words, "This lease began this month. First rent is often paid at signing. No notice is sent this month.");
// Before it starts, and after: nothing in January, an ordinary February.
assert.equal(one("2027-01-05", { tenancies: [t({ startDate: "2027-01-15", status: "upcoming" })] }).action, "wait");
assert.equal(one("2027-02-03", { tenancies: [t({ startDate: "2027-01-15" })], payments: [p()], month: "2027-02-01" }).action, "tell");

// ---- No rent amount: said as unknown, never escalated -----------------------
const noRent = one("2027-01-10", { tenancies: [t({ rentCents: null })] });
assert.equal(noRent.action, "none");
assert.equal(noRent.unsure, true);

// ---- Month boundaries: Jan 31 to Feb 3 (two months that are both monitored) ----
const FEB = "2027-02-01";
const janMarks = [mark("first", "2027-01-03", JAN), mark("second", "2027-01-07", JAN)];
const jan31 = one("2027-01-31", { marks: janMarks });
assert.equal(jan31.action, "none");
assert.equal(jan31.reason, "told_twice");
// Feb 1 and Feb 2: February is not late yet, and January's marks do not carry over.
assert.equal(one("2027-02-01", { marks: janMarks, month: FEB }).reason, "not_due");
assert.equal(one("2027-02-02", { marks: janMarks, month: FEB }).reason, "before_first_day");
// Feb 3: a new first notice for February, which names January too.
const newMonth = one("2027-02-03", { marks: janMarks, month: FEB, prevUnpaid: true });
assert.equal(newMonth.action, "tell");
assert.equal(newMonth.stage, "first");
assert.equal(newMonth.lastMonthOwingCents, 125000);
assert.equal(lateRentLine(newMonth), "12 Elm St, Unit 1, Ava Lee: $1,250 is not recorded as paid. Last month also shows $1,250 not recorded as paid.");
// Looking back at January from February: no new notice for a past month.
const lookBack = one("2027-02-03", { marks: janMarks, month: JAN });
assert.equal(lookBack.action, "none");
assert.equal(lookBack.reason, "past_month");
assert.equal(lookBack.words, "You were told on Jan 3 and Jan 7.");
// A first notice late in the month has no reminder date in the next month.
assert.equal(one("2027-01-30", { marks: [mark("first", "2027-01-29")] }).words, "You were told on Jan 29.");
// February paid, January still not recorded: stop, and say so.
const janOpen = one("2027-02-05", { payments: [p({ periodMonth: FEB, paidOn: "2027-02-01" })], month: FEB, prevUnpaid: true });
assert.equal(janOpen.action, "stop");
assert.equal(janOpen.words, "Last month still shows $1,250 not recorded as paid.");
// January in hand: it is not brought up again.
assert.equal(one("2027-02-03", { marks: [mark("in_hand", null, JAN)], month: FEB, prevUnpaid: true }).lastMonthOwingCents, 0);

// ---- Round 4: Dec 31 to Jan 3, and no notice for a month before monitoring began ----
assert.equal(LATE_RENT_MONITORING_SINCE, "2026-12-22");
// Dec 22, the day the sweep is registered: December is 3 weeks old. Nobody is told about it, ever.
for (const day of ["2026-12-22", "2026-12-23", "2026-12-31"]) {
  const dec = one(day, { month: DEC });
  assert.equal(dec.action, "none", day);
  assert.equal(dec.reason, "before_monitoring", day);
  assert.equal(dec.words, null, "and the page promises nothing for December");
  assert.equal(planLateRentRun({ decisions: [dec], marks: [], settings: LATE_RENT_DEFAULTS, today: day, hour: 10 }).why, "nothing_due");
}
// Also with a returned payment, a part payment or a bank debit in December.
assert.equal(one("2026-12-22", { month: DEC, returns: [{ tenancyId: "t1", incurredOn: "2026-12-10", note: "NSF" }], tenancies: [t({ rail: "rotessa" })] }).reason, "before_monitoring");
assert.equal(one("2026-12-22", { month: DEC, payments: [p({ periodMonth: DEC, paidOn: "2026-12-02", amountCents: 50000 })] }).reason, "before_monitoring");
// Paid, outside and in hand still read as they are.
assert.equal(one("2026-12-22", { month: DEC, payments: [p({ periodMonth: DEC, paidOn: "2026-12-02" })] }).reason, "paid");
// Jan 1 and 2: nothing yet. Jan 3: the first notice ever, for January only. December is not named.
assert.equal(one("2027-01-01", { prevUnpaid: true }).reason, "not_due");
assert.equal(one("2027-01-02", { prevUnpaid: true }).reason, "before_first_day");
const newYear = one("2027-01-03", { prevUnpaid: true });
assert.equal(newYear.action, "tell");
assert.equal(newYear.lastMonthOwingCents, 0);
assert.equal(lateRentLine(newYear), "12 Elm St, Unit 1, Ava Lee: $1,250 is not recorded as paid.");
// January is the first month watched; a month that begins on or after the floor is judged.
assert.equal(one("2027-01-03").action, "tell");

// ---- Rent collected outside Vacantless --------------------------------------
const outT = [t({ collectedOutside: true }), t({ id: "t2", address: "9 Oak Ave", tenantNames: ["Sam Roy"] })];
const outPic = buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: outT, payments: [], returns: [], waiting: [] });
const outLine = outPic.lines.find((l) => l.tenancyId === "t1");
assert.equal(outLine?.status, "outside");
assert.equal(outLine?.owingCents, 0);
assert.equal(WHO_PAID_STATUS_WORDS.outside, "Collected outside Vacantless");
assert.equal(outPic.expectedCents, 125000, "an outside lease is not expected money");
assert.equal(outPic.owingCents, 125000, "only the other lease is owing");
assert.equal(outPic.counts.outside, 1);
assert.equal(outPic.counts.late, 1);
assert.equal(outPic.lines[outPic.lines.length - 1].tenancyId, "t1", "outside leases sort last");
assert.equal(whoPaidHeadline(outPic, "January 2027", rentDollars), "0 of 1 paid for January 2027. $1,250 not recorded as paid. 1 lease is collected outside Vacantless.");
// Every lease outside: no headline at all, so nothing reads as unpaid.
const allOut = buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t({ collectedOutside: true })], payments: [], returns: [], waiting: [] });
assert.equal(whoPaidHeadline(allOut, "January 2027", rentDollars), null);
assert.equal(allOut.owingCents, 0);
const outD = decide("2027-01-10", { tenancies: outT });
assert.equal(outD.find((x) => x.tenancyId === "t1")?.action, "stop");
assert.equal(outD.find((x) => x.tenancyId === "t1")?.reason, "outside");
assert.equal(outD.find((x) => x.tenancyId === "t2")?.action, "tell");
// Outside with no rent amount is still outside, and a returned payment does not change it.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t({ collectedOutside: true, rentCents: null })], payments: [], returns: [], waiting: [] }).lines[0].status, "outside");
assert.equal(
  buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t({ collectedOutside: true })], payments: [], returns: [{ tenancyId: "t1", incurredOn: "2027-01-05", note: null }], waiting: [] }).lines[0].status,
  "outside",
);
// A month recorded in full on an outside lease still shows as paid.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t({ collectedOutside: true })], payments: [p()], returns: [], waiting: [] }).lines[0].status, "paid");
// Without the switch nothing changed.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t()], payments: [], returns: [], waiting: [] }).lines[0].status, "late");
// An outside lease is never a held e-Transfer's reason to wait for another lease.
assert.equal(one("2027-01-03", { tenancies: [t({ collectedOutside: true, rentCents: 90000 }), outT[1]], waiting: [{ ...held[0], amountCents: 215000 }] }, "t2").action, "tell");

// ---- Lead review 1: a picture whose reads failed judges nothing --------------
const failedPic = buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t()], payments: [], returns: [], waiting: [], failed: true });
assert.equal(failedPic.failed, true);
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t()], payments: [], returns: [], waiting: [] }).failed, false);
assert.equal(whoPaidHeadline(failedPic, "January 2027", rentDollars), null, "a failed picture makes no claim");
const okPrev = buildWhoPaid({ month: DEC, today: "2027-01-10", tenancies: [t()], payments: [p({ periodMonth: DEC })], returns: [], waiting: [] });
const notRead = decideLateRent({ picture: failedPic, previous: okPrev, today: "2027-01-10", settings: LATE_RENT_DEFAULTS, marks: [] });
assert.deepEqual(notRead.map((x) => [x.action, x.reason]), [["none", "not_read"]]);
assert.equal(planLateRentRun({ decisions: notRead, marks: [], settings: LATE_RENT_DEFAULTS, today: "2027-01-10", hour: 10 }).why, "nothing_due");
// The month before failing to load is the same: nothing is judged.
const goodPic = buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t()], payments: [], returns: [], waiting: [] });
assert.equal(decideLateRent({ picture: goodPic, previous: { ...okPrev, failed: true }, today: "2027-01-10", settings: LATE_RENT_DEFAULTS, marks: [] })[0].reason, "not_read");
copySeen.push(notRead[0].words ?? "");

// ---- Gate 5: a move-out date never hides an active lease ----------------------
const movedOut = t({ moveOutDate: "2026-12-20" });
assert.equal(owesFor(movedOut, JAN), true, "an active lease keeps its line after the move-out date");
const passed = buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [movedOut], payments: [], returns: [], waiting: [] });
assert.equal(passed.lines[0].status, "move_out_passed");
assert.equal(passed.lines[0].note, "Move-out date passed. Is the tenant still there?");
assert.equal(passed.lines[0].owingCents, 0, "nothing is called unpaid");
assert.equal(passed.owingCents, 0);
assert.equal(passed.expectedCents, 0);
assert.equal(whoPaidHeadline(passed, "January 2027", rentDollars), null);
const passedD = one("2027-01-10", { tenancies: [movedOut] });
assert.equal(passedD.action, "none");
assert.equal(passedD.reason, "move_out_passed");
// Still paying after the date: paid is paid.
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [movedOut], payments: [p()], returns: [], waiting: [] }).lines[0].status, "paid");
// An ENDED lease stops at its end date first, then its move-out date. A stale move-out date changes nothing.
assert.equal(owesFor(t({ status: "ended", termEndDate: "2026-12-20", moveOutDate: "2027-03-31" }), JAN), false);
assert.equal(owesFor(t({ status: "ended", termEndDate: "2027-01-20", moveOutDate: "2026-11-30" }), JAN), true);
assert.equal(owesFor(t({ status: "ended", termEndDate: null, moveOutDate: "2026-12-20" }), JAN), false);
assert.equal(owesFor(t({ status: "ended" }), JAN), false);
// The end of the term on an active lease is not a move-out: it goes on month to month.
assert.equal(owesFor(t({ endDate: "2026-06-30", termEndDate: "2026-06-30" }), JAN), true);
assert.equal(one("2027-01-03", { tenancies: [t({ endDate: "2027-01-31", termEndDate: "2027-01-31" })] }).action, "tell");

// ---- The last month and the deposit on file ------------------------------------
const lastPic = (over: Partial<WhoPaidTenancy>, pays: WhoPaidPayment[] = [], today = "2027-01-10", month = JAN) =>
  buildWhoPaid({ month, today, tenancies: [t(over)], payments: pays, returns: [], waiting: [] });
const covered = lastPic({ moveOutDate: "2027-01-31", depositCents: 125000 });
assert.equal(covered.lines[0].status, "deposit");
assert.equal(WHO_PAID_STATUS_WORDS.deposit, "Covered by the deposit");
assert.equal(covered.lines[0].owingCents, 0);
assert.equal(covered.lines[0].lastMonth, true);
assert.equal(covered.lines[0].depositCents, 125000);
assert.equal(covered.lines[0].note, "This is the last month of the lease. The deposit on file covers it.");
assert.equal(covered.owingCents, 0);
assert.equal(covered.expectedCents, 0, "money already held is not expected again");
// "Settled", not "paid", when a deposit covered a month.
assert.equal(whoPaidHeadline(covered, "January 2027", rentDollars), "Every lease is settled for January 2027.");
const mixedPic = buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t({ moveOutDate: "2027-01-31", depositCents: 125000 }), t({ id: "t2", address: "9 Oak Ave" })], payments: [], returns: [], waiting: [] });
assert.equal(whoPaidHeadline(mixedPic, "January 2027", rentDollars), "1 of 2 settled for January 2027. $1,250 not recorded as paid.");
const coveredD = one("2027-01-10", { tenancies: [t({ moveOutDate: "2027-01-31", depositCents: 125000 })] });
assert.equal(coveredD.action, "stop");
assert.equal(coveredD.reason, "deposit");
// A bigger deposit covers no more than the rent.
assert.equal(lastPic({ moveOutDate: "2027-01-31", depositCents: 200000 }).lines[0].depositCents, 125000);
// Gate: a move-out on the 1st ends the month before. The deposit lands on December, not January.
const firstOut = { moveOutDate: "2027-01-01", depositCents: 125000 };
const decLast = lastPic(firstOut, [], "2026-12-20", DEC).lines[0];
assert.equal(decLast.status, "deposit");
assert.equal(decLast.lastMonth, true);
const janAfter = lastPic(firstOut, [], "2027-01-10").lines[0];
assert.equal(janAfter.status, "move_out_passed");
assert.equal(janAfter.depositCents, 0);
assert.equal(one("2026-12-20", { tenancies: [t(firstOut)], month: DEC }).reason, "deposit");
// The same lease once ended: January has no line at all.
assert.equal(lastPic({ ...firstOut, status: "ended", termEndDate: "2027-01-01" }).lines.length, 0);
// Gate: an ended lease with only a term end date may carry a stale one. The deposit is named, not applied.
const staleEnd = lastPic({ status: "ended", termEndDate: "2027-01-15", endDate: "2027-01-15", depositCents: 125000 }).lines[0];
assert.equal(staleEnd.status, "late");
assert.equal(staleEnd.depositCents, 0);
assert.equal(staleEnd.depositOnFileCents, 125000);
assert.equal(staleEnd.note, "A deposit of $1,250 is on file. It is not applied here by itself.");
assert.equal(one("2027-01-10", { tenancies: [t({ status: "ended", termEndDate: "2027-01-15", depositCents: 125000 })] }).reason, "ending");
// An ended lease with a recorded move-out date in the month: the deposit applies.
assert.equal(lastPic({ status: "ended", termEndDate: "2027-01-31", moveOutDate: "2027-01-31", depositCents: 125000 }).lines[0].status, "deposit");
// A smaller deposit: the difference is not covered, and still no late rent notice.
const short = lastPic({ moveOutDate: "2027-01-31", depositCents: 100000 });
assert.equal(short.lines[0].status, "late");
assert.equal(short.lines[0].owingCents, 25000);
assert.equal(short.lines[0].note, "The deposit on file covers $1,000 of this last month.");
assert.equal(short.expectedCents, 25000);
const shortD = one("2027-01-10", { tenancies: [t({ moveOutDate: "2027-01-31", depositCents: 100000 })] });
assert.equal(shortD.action, "none");
assert.equal(shortD.reason, "ending");
assert.equal(shortD.words, "This lease ends this month. The amount may be for part of the month. No notice is sent.");
// The difference paid: covered by the deposit and the payment.
const topped = lastPic({ moveOutDate: "2027-01-31", depositCents: 100000 }, [p({ amountCents: 25000 })]);
assert.equal(topped.lines[0].status, "deposit");
assert.equal(topped.lines[0].note, "This is the last month of the lease. The deposit on file and the payments cover it.");
// Paid in full anyway: paid, and the deposit is not counted.
assert.equal(lastPic({ moveOutDate: "2027-01-31", depositCents: 125000 }, [p()]).lines[0].status, "paid");
assert.equal(lastPic({ moveOutDate: "2027-01-31", depositCents: 125000 }, [p()]).lines[0].depositCents, 0);
// Not the last month: the deposit changes nothing.
assert.equal(lastPic({ moveOutDate: "2027-02-28", depositCents: 125000 }).lines[0].status, "late");
assert.equal(lastPic({ depositCents: 125000 }).lines[0].status, "late");
assert.equal(lastPic({ depositCents: 125000 }).lines[0].lastMonth, false);
// The end of the term on an active lease is not a last month.
assert.equal(lastPic({ endDate: "2027-01-31", termEndDate: "2027-01-31", depositCents: 125000 }).lines[0].status, "late");
// No deposit on file in the last month: never a notice.
assert.equal(lastPic({ moveOutDate: "2027-01-31" }).lines[0].owingCents, 125000);
assert.equal(one("2027-01-10", { tenancies: [t({ moveOutDate: "2027-01-31" })] }).reason, "ending");
for (const n of [passed.lines[0].note, staleEnd.note]) copySeen.push(n ?? "");

// ---- Smaller gate items ---------------------------------------------------------
// A payment sent back after "I have this in hand" opens the lease again.
const handOn = (day: string): LateRentMark => ({ ...mark("in_hand", null), markedOn: day });
const nsf10 = [{ tenancyId: "t1", incurredOn: "2027-01-10", note: "NSF" }];
assert.equal(one("2027-01-11", { tenancies: [t({ rail: "rotessa" })], marks: [handOn("2027-01-04")], returns: nsf10 }).action, "tell");
assert.equal(one("2027-01-11", { tenancies: [t({ rail: "rotessa" })], marks: [handOn("2027-01-10")], returns: nsf10 }).reason, "in_hand");
// The page promises a notice only when one can really be sent.
assert.equal(LATE_RENT_SWEEP_REGISTERED, true, "registered in round 4");
assert.equal(one("2027-01-02", { sending: false }).words, null);
assert.equal(one("2027-01-03", { sending: false }).words, null);
assert.equal(one("2027-01-03", { sending: false }).action, "tell", "the decision itself does not change");
assert.equal(one("2027-01-04", { sending: false, marks: [mark("first", "2027-01-03")] }).words, "You were told on Jan 3.");
assert.equal(one("2027-01-03", { sending: false, waiting: held }).words, "An e-Transfer of $1,250 is waiting for you. It may be this rent.");
// A send that began and was never confirmed is not sent again, and the page says so.
const unconfirmed = one("2027-01-04", { marks: [{ ...mark("first", "2027-01-03"), unconfirmed: true }] });
assert.equal(unconfirmed.action, "none");
assert.equal(unconfirmed.words, "A notice went out on Jan 3. It was not confirmed. A reminder follows on Jan 7 if rent is still not recorded.");

// The outside switch is readable on every line.
assert.equal(outLine?.collectedOutside, true);
assert.equal(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies: [t({ collectedOutside: true })], payments: [p()], returns: [], waiting: [] }).lines[0].collectedOutside, true);
assert.equal(covered.lines[0].collectedOutside, false);
for (const pic of [covered, short, topped]) copySeen.push(pic.lines[0].note ?? "");

// ---- The plan for one run: one message, in hours, once a day ----------------
const three = [t(), t({ id: "t2", address: "9 Oak Ave", tenantNames: ["Sam Roy", "Jo Roy"] }), t({ id: "t3", address: "4 Pine Rd", tenantNames: ["Lee Wu"], collectedOutside: true })];
const d3 = decide("2027-01-03", { tenancies: three, payments: [p({ tenancyId: "t2", amountCents: 50000 })] });
const plan = planLateRentRun({ decisions: d3, marks: [], settings: LATE_RENT_DEFAULTS, today: "2027-01-03", hour: 10 });
assert.equal(plan.why, "send");
assert.deepEqual(plan.send.map((x) => x.tenancyId), ["t1", "t2"]);
assert.equal(planLateRentRun({ decisions: d3, marks: [], settings: LATE_RENT_DEFAULTS, today: "2027-01-03", hour: 2 }).why, "quiet_hours");
assert.equal(planLateRentRun({ decisions: d3, marks: [], settings: { ...LATE_RENT_DEFAULTS, enabled: false }, today: "2027-01-03", hour: 10 }).why, "off");
// Something already went today, for any lease: wait for tomorrow.
assert.equal(planLateRentRun({ decisions: d3, marks: [mark("first", "2027-01-03", JAN, "t8")], settings: LATE_RENT_DEFAULTS, today: "2027-01-03", hour: 10 }).why, "already_sent_today");
// "In hand" today is not a message.
assert.equal(planLateRentRun({ decisions: d3, marks: [mark("in_hand", "2027-01-03", JAN, "t8")], settings: LATE_RENT_DEFAULTS, today: "2027-01-03", hour: 10 }).why, "send");
assert.equal(planLateRentRun({ decisions: decide("2027-01-02"), marks: [], settings: LATE_RENT_DEFAULTS, today: "2027-01-02", hour: 10 }).why, "nothing_due");

// ---- The message to the landlord --------------------------------------------
const msg = lateRentMessage({ month: JAN, items: plan.send });
assert.equal(msg.subject, "Rent not recorded in full for 2 leases");
assert.equal(msg.actionLabel, "Open Who paid");
assert.equal(msg.path, "/dashboard/rent/who-paid?month=2027-01");
assert.ok(msg.body.includes("- 12 Elm St, Unit 1, Ava Lee: $1,250 is not recorded as paid."));
assert.ok(msg.body.includes("- 9 Oak Ave, Sam Roy and Jo Roy: $500 came in. $750 is not recorded as paid."));
assert.ok(!msg.body.includes("4 Pine Rd"), "the outside lease is never in the message");
assert.ok(msg.body.includes("Vacantless has not contacted your tenants."));
// Gate round 4, item 10: one short sentence about leases collected outside Vacantless.
assert.ok(msg.body.includes("Do you collect a rent outside Vacantless? Mark that lease on Who paid."));
// Item 9: an e-Transfer's sender is never named: they may be nobody on the lease.
const strangerHeld = one("2027-01-07", { waiting: [{ ...held[0], counterpartyName: "Zed Stranger" }] });
assert.ok(!lateRentMessage({ month: JAN, items: [strangerHeld] }).body.includes("Stranger"));
assert.ok(!(strangerHeld.words ?? "").includes("Stranger"));
assert.ok(msg.body.includes("To stop notices for a lease, press I have this in hand. That stops them for this month only."));
const single = lateRentMessage({ month: JAN, items: [jan3] });
assert.equal(single.subject, "Rent not recorded in full: 12 Elm St, Unit 1, Ava Lee");
const reminder = lateRentMessage({ month: JAN, items: [jan7] });
assert.equal(reminder.subject, "Reminder: rent still not recorded in full: 12 Elm St, Unit 1, Ava Lee");
assert.ok(reminder.body.includes("Still not recorded in full after your first notice:"));
// A first and a second together: one message, the first notice leads.
const mixed = lateRentMessage({ month: JAN, items: [jan3, { ...jan7, tenancyId: "t2", label: "9 Oak Ave · Sam Roy" }] });
assert.equal(mixed.subject, "Rent not recorded in full for 2 leases");
assert.ok(mixed.body.indexOf("12 Elm St") < mixed.body.indexOf("Still not recorded in full after your first notice:"));

// The message never recommends an N4, never speaks to a tenant, and follows the copy rules.
const allCopy = [msg, single, reminder, mixed, backMsg, lateRentMessage({ month: JAN, items: [heldLate, newYear] })];
for (const m of allCopy) {
  const text = `${m.subject}\n${m.body}`;
  assert.ok(!/\bN4\b/i.test(text), "no N4 in the message");
  assert.ok(!/evict|tribunal|\bLTB\b|notice to end/i.test(text), "no legal step in the message");
  assert.ok(!/[\u2014\u2013()&]/.test(text), `no em dash, parenthesis or ampersand: ${text}`);
  assert.ok(!/(^|\n|\. )Nothing\b/.test(text), "no sentence starts with Nothing");
}
// Every fixed sentence passes the plain-language rules. Lease lines carry names and addresses, so they are checked apart from the label.
const sentences = new Set<string>();
for (const m of allCopy) {
  for (const block of m.body.split("\n")) {
    const line = block.replace(/^- /, "");
    const cut = line.includes(": ") && /^\d/.test(line) ? line.slice(line.indexOf(": ") + 2) : line;
    if (cut.trim()) sentences.add(cut.trim());
  }
}
for (const w of copySeen) sentences.add(w);
for (const sentence of sentences) {
  const found = checkPlainLanguage(sentence);
  assert.deepEqual(found.map((f) => `${f.rule}: ${sentence}`), [], `plain language: ${sentence}`);
}
assert.ok(sentences.size >= 15, "copy was collected");

// ---- Source pins ------------------------------------------------------------
const pure = readFileSync("lib/late-rent.ts", "utf8");
assert.ok(!/from "@\/lib\/supabase|from "\.\/supabase|fetch\(/.test(pure), "lib/late-rent.ts stays pure");
const server = readFileSync("lib/late-rent-server.ts", "utf8");
assert.ok(!/pending_tenant_messages|tenant_email|sendSms|rent_payments"\)\s*\.(insert|update|delete)/.test(server), "nothing goes to a tenant and no payment is written");
assert.ok(!/\.from\("(rent_payments|tenancies|organizations|etransfer_captures|bank_transactions)"\)\s*\.(insert|update|delete|upsert)/.test(server), "the sweep writes only its own table");
assert.ok(server.indexOf("await claim(") < server.indexOf("await deps.send("), "claim first, then send");
const route = readFileSync("app/api/cron/late-rent/route.ts", "utf8");
assert.ok(route.includes('req.headers.get("authorization") === `Bearer ${secret}`'), "header auth only");
assert.ok(!route.includes('searchParams.get("secret")'), "no secret in the URL");
const actions = readFileSync("app/dashboard/rent/who-paid/late-rent-actions.ts", "utf8");
assert.equal((actions.match(/requireCapability\(/g) ?? []).length, 4, "every action checks the role");
const answer = actions.slice(actions.indexOf("export async function setReturnPeriod"));
assert.ok(answer.includes('requireCapability("manage_tenancies"'), "the answer checks the role");
assert.equal((answer.match(/\.eq\("organization_id", org\.id\)/g) ?? []).length, 2, "the read and the write carry the account");
assert.ok(answer.includes("if (error) {") && answer.includes('if ((data ?? []).length !== 1) redirect(back("returnchanged"));'), "the write is checked, and 0 rows is not saved");
// Round 3 fix 1: the write is guarded on the row as it was read, so a simultaneous edit is never overwritten.
assert.ok(/\.update\(\{ note, updated_at:[^}]*\}\)\s*\.eq\("organization_id", org\.id\)\s*\.eq\("id", returnId\)\s*\.eq\("updated_at", found\.updated_at\)/.test(answer), "guarded on updated_at");
assert.ok(answer.includes("updated_at") && answer.indexOf('.select("id,tenancy_id,incurred_on,note,source,external_ref,updated_at")') < answer.indexOf(".update("), "the guard value is read first");
assert.ok(answer.includes("if (!returnPeriodFromNote(note, found.incurred_on)) redirect"), "an answer for any other month is refused");
assert.ok(answer.includes('found.source !== "manual" || found.external_ref'), "only a hand-entered return can be answered");
const pageSrc = readFileSync("app/dashboard/rent/who-paid/page.tsx", "utf8");
assert.ok(pageSrc.includes("returnchanged: { ok: false, text: \"That returned payment was changed just now. Your answer was not saved. Try again.\" }"), "0 rows changed tells the landlord");
copySeen.push("That returned payment was changed just now. Your answer was not saved. Try again.");
assert.ok(pageSrc.includes("It was this month's") && pageSrc.includes("It was last month's") && pageSrc.includes("action={setReturnPeriod}"), "the page offers both answers");
assert.ok(!/await supabase\s*\.from\([^)]*\)\s*\.(insert|update|delete)\([^;]*;\s*\n\s*(revalidatePath|redirect)/.test(actions), "no unchecked write");
const loader = readFileSync("lib/who-paid-server.ts", "utf8");
assert.ok(loader.includes('.eq("rent_collected_outside", true)') && loader.includes("outsideRes.error ? []"), "the outside read is its own query and survives a missing column");
const migration = readFileSync("supabase/migrations/0378_late_rent_monitoring.sql", "utf8");
assert.ok(/add column if not exists late_rent_first_day smallint not null default 3\s+check \(late_rent_first_day between 2 and 28\)/.test(migration));
assert.ok(/add column if not exists late_rent_second_after_days smallint not null default 4/.test(migration));
assert.ok(/add column if not exists late_rent_enabled boolean not null default true/.test(migration));
assert.ok(/add column if not exists rent_collected_outside boolean not null default false/.test(migration));
assert.ok(migration.includes("primary key (organization_id, tenancy_id, period_month, stage)"));
assert.ok(migration.includes("enable row level security") && migration.includes("revoke all on public.late_rent_notices from anon"));
assert.ok(!/\bdrop (table|column)\b|alter policy|to anon|grant .* to anon/i.test(migration), "additive, and nothing widened");

// ---- Final gate A: never a false all-clear -----------------------------------------
const head = (tenancies: WhoPaidTenancy[], payments: WhoPaidPayment[], firstRecorded: Record<string, string | null>) =>
  whoPaidHeadline(buildWhoPaid({ month: JAN, today: "2027-01-10", tenancies, payments, returns: [], waiting: [], firstRecorded }), "January 2027", rentDollars);
const tA = t();
const tB = t({ id: "t2", address: "9 Oak Ave" });
const tC = t({ id: "t3", address: "4 Pine Rd" });
// One paid lease and one with nothing recorded: not "Everyone has paid".
assert.equal(head([tA, tB], [p()], { t1: JAN }), "1 of 1 paid for January 2027. 1 lease is not recorded here.");
assert.equal(head([tA, tB, tC], [p()], { t1: JAN }), "1 of 1 paid for January 2027. 2 leases are not recorded here.");
// The same care for a lease collected outside Vacantless.
assert.equal(head([tA, { ...tB, collectedOutside: true }], [p()], { t1: JAN, t2: JAN }), "1 of 1 paid for January 2027. 1 lease is collected outside Vacantless.");
assert.equal(head([tA, { ...tB, collectedOutside: true }, { ...tC, collectedOutside: true }], [p()], { t1: JAN }), "1 of 1 paid for January 2027. 2 leases are collected outside Vacantless.");
// And for a return that is unclear, and a move-out date that passed.
assert.ok(!/Every/.test(whoPaidHeadline(tied, "January 2027", rentDollars) ?? ""));
assert.equal(head([tA, { ...tB, moveOutDate: "2026-12-20" }], [p()], { t1: JAN, t2: "2026-06-01" }), "1 of 1 paid for January 2027. 1 lease has a move-out date that passed.");
// "Everyone" only when every lease in view is paid.
assert.equal(head([tA, tB], [p(), p({ id: "p2", tenancyId: "t2" })], { t1: JAN, t2: JAN }), "Everyone has paid for January 2027.");
assert.equal(head([tA, tB], [p()], { t1: JAN, t2: JAN }), "1 of 2 paid for January 2027. $1,250 not recorded as paid.");
// The page uses the same words as Today.
const pageHead = readFileSync("app/dashboard/rent/who-paid/page.tsx", "utf8");
assert.ok(pageHead.includes('const headline = whoPaidHeadline(picture, monthWords(month), formatMoneyCents) ?? "";') && !pageHead.includes("Everyone has paid"));
// Final gate, item 6: the page says "owing" only for a return the bank reported.
assert.equal((pageHead.match(/=== "returned" && l(ine)?\.returns\.some\(\(r\) => !r\.byHand\) \? "owing" : "not recorded as paid"/g) ?? []).length, 2);
assert.ok(!/=== "returned" \? "owing"/.test(pageHead));

// ---- Final gate B: a payment saved with no month set proves nothing about any month ----
const noMonthRow = { tenancyId: "t1", periodMonth: null, amountCents: 200000 };
const undated = decideLateRent({
  picture: buildWhoPaid({ month: JAN, today: "2027-01-25", tenancies: [t({ rentCents: 200000 })], payments: [p({ periodMonth: null, paidOn: "2027-01-25", amountCents: 200000 })], returns: [], waiting: [] }),
  previous: buildWhoPaid({ month: DEC, today: "2027-01-25", tenancies: [t({ rentCents: 200000 })], payments: [], returns: [], waiting: [] }),
  today: "2027-01-25",
  settings: LATE_RENT_DEFAULTS,
  marks: [],
  history: [noMonthRow],
})[0];
assert.equal(undated.action, "none", "the first payment, saved with no month, does not make January late");
assert.equal(undated.reason, "not_recorded_here");
// With a dated row as well, the lease is judged, and the undated money is an unknown.
assert.equal(one("2027-01-03", { payments: [p({ periodMonth: null })] }).action, "wait");

// ---- Final gate, item 3: money paid ahead that covered last month is not named as unpaid ----
const extraDec = [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-01", amountCents: 250000 })];
assert.equal(one("2027-01-10", { payments: extraDec }).reason, "carried");
const febAfter = one("2027-02-03", { payments: extraDec, month: "2027-02-01", prevUnpaid: true });
assert.equal(febAfter.action, "tell");
assert.equal(febAfter.lastMonthOwingCents, 0);
assert.ok(!lateRentLine(febAfter).includes("Last month"), lateRentLine(febAfter));
// Half a month paid ahead: last month is short by the other half.
assert.equal(one("2027-02-03", { payments: [p({ id: "pd", periodMonth: DEC, paidOn: "2026-12-01", amountCents: 187500 })], month: "2027-02-01", prevUnpaid: true }).lastMonthOwingCents, 62500);

// ---- Final gate, item 5: one day of grace after a lease's first ledger row is typed in ----
const typedIn: World = { payments: [p({ id: "h1", periodMonth: "2026-11-01", paidOn: "2026-11-01" })], enteredAt: "2027-01-20T15:00:00Z", neverPaid: true };
const day20 = one("2027-01-20", typedIn);
assert.equal(day20.action, "wait");
assert.equal(day20.reason, "new_records");
assert.equal(day20.words, "Rent records for this lease are new. No notice is sent before Jan 22.");
assert.equal(one("2027-01-21", typedIn).action, "wait");
assert.equal(one("2027-01-22", typedIn).action, "tell");
// Rows typed in long ago: no grace.
assert.equal(one("2027-01-20", { ...typedIn, enteredAt: "2026-11-01T15:00:00Z" }).action, "tell");
// A return the bank itself reported does not wait.
assert.equal(one("2027-01-20", { ...typedIn, tenancies: [t({ rail: "rotessa" })], returns: [{ tenancyId: "t1", incurredOn: "2027-01-19", note: "NSF" }] }).action, "tell");

// ---- Round 4 source pins --------------------------------------------------------
const sweeps = readFileSync("lib/cron-sweeps.ts", "utf8");
assert.equal((sweeps.match(/"\/api\/cron\/late-rent"/g) ?? []).length, 2, "in SWEEP_PATHS and in HOURLY_SWEEPS");
assert.ok(readFileSync(".github/workflows/reminders.yml", "utf8").includes("/api/cron/late-rent"), "in the workflow list");
// A quiet account is skipped before anything is read or claimed, and so is a month before monitoring.
const runSrc = server.slice(server.indexOf("export async function runLateRentForOrg"));
assert.ok(runSrc.indexOf("isQuietNotificationOrg(org.id)") > 0 && runSrc.indexOf("isQuietNotificationOrg(org.id)") < runSrc.indexOf("loadLateRentMarks("), "quiet before any read");
assert.ok(runSrc.indexOf("month < LATE_RENT_MONITORING_SINCE") < runSrc.indexOf("loadLateRentMarks("), "the floor before any read");
assert.ok(runSrc.indexOf("await deps.canSend(org)") < runSrc.indexOf("await claim("), "the message switch before any claim");
// The page promises a notice only when all of these are true.
const viewSrc = server.slice(server.indexOf("export async function loadLateRentView"), server.indexOf("export type LateRentSendResult"));
assert.ok(viewSrc.includes("const settings = { ...stored, enabled: stored.enabled && messageOn };"), "on means the column AND the message row");
assert.ok(viewSrc.includes("const sending = ready && LATE_RENT_SWEEP_REGISTERED && settings.enabled && !isQuietNotificationOrg(orgId);"), "migration present, sweep registered, turned on, account not quiet");
// Opt-in: with no settings row the message is off (isDripEnqueueEnabled, not isEventEnabled).
const onSrc = server.slice(server.indexOf("export async function lateRentMessageOn"), server.indexOf("/** Everything the Who paid page needs"));
assert.ok(onSrc.includes("if (!event || !event.active) return false;") && onSrc.includes("return isDripEnqueueEnabled("), "registered event, and a row that says on");
assert.ok(onSrc.includes("if (isQuietNotificationOrg(orgId)) return false;"), "a quiet account can never send");
assert.ok(!server.includes("isEventEnabled"), "no path treats a missing row as on");
// The message switch is read before any ledger read.
assert.ok(runSrc.indexOf("await deps.canSend(org)") < runSrc.indexOf("loadLateRentMarks("), "opt-in is checked before any read");
// The card writes the same switch the sweep reads.
const cardSrc = actions.slice(actions.indexOf("export async function saveLateRentSettings"), actions.indexOf("export async function setReturnPeriod"));
assert.ok(cardSrc.includes('.from("notification_settings")') && cardSrc.includes("event_key: LATE_RENT_EVENT_KEY, enabled: on"), "one switch: the message row");
assert.ok(cardSrc.includes("if (sw.error || (sw.data ?? []).length !== 1)"), "the switch write is checked");
assert.ok(!/late_rent_enabled: (false|s\()/.test(cardSrc), "the card never turns the account column off");
// The owners' addresses: a failed read sends to nobody.
assert.ok(server.includes("if (error) return null;") && server.includes('if (owners == null) return { delivered: false, attempted: 1, skipped: "owners_not_read" };'));
// The route comment tells the truth.
assert.ok(!route.includes("NOT registered"));
// The Who paid page says when the emails are off and where to turn them on.
assert.ok(pageSrc.includes("Late-rent emails are off.") && pageSrc.includes("Turn them on here.") && pageSrc.includes('href="#late-rent"'));
copySeen.push("Late-rent emails are off. Choose On below, then Save.");
// The lease page edit box never shows the marker, and saving puts it back.
assert.ok(readFileSync("components/tenancy-nsf-charges.tsx", "utf8").includes("defaultValue={returnNoteForEdit(r.note)}"));
const nsfActions = readFileSync("app/dashboard/tenancies/nsf-actions.ts", "utf8");
assert.ok(nsfActions.includes("note: returnNoteAfterEdit(check.value.note, (before as { note: string | null; updated_at: string }).note)"));
// A marker typed into a NEW return's note is dropped, and an edit is guarded on the row as read.
assert.ok(nsfActions.includes("note: returnNoteAfterEdit(check.value.note, null),"));
assert.ok(nsfActions.includes('.eq("updated_at", (before as { note: string | null; updated_at: string }).updated_at)'));
assert.ok(nsfActions.includes("if (beforeErr || !before) redirect(back(tenancyId, \"fail\"));"), "the read is checked");

// ---- S882k: the promised day follows the wait ------------------------------
// Before the first day with a held e-Transfer: the notice waits to Jan 7, so the page says Jan 7.
const promisedHeld = one("2027-01-02", { waiting: held, sending: true });
assert.equal(promisedHeld.reason, "before_first_day");
assert.equal(promisedHeld.words, "You are told on Jan 7 if rent is still not recorded.");
// Nothing unknown: still the first day.
assert.equal(one("2027-01-02", { sending: true }).words, "You are told on Jan 3 if rent is still not recorded.");
// And the day after the first day it really does wait to Jan 7.
assert.equal(one("2027-01-03", { waiting: held, sending: true }).words, "An e-Transfer of $1,250 is waiting for you. It may be this rent. No notice is sent before Jan 7.");
assert.deepEqual(checkPlainLanguage(promisedHeld.words as string), [], promisedHeld.words as string);

console.log("test-s882d-late-rent: ok");
