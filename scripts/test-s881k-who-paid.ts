// S881k: who paid this month. Run: npx tsx scripts/test-s881k-who-paid.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { returnNoteAfterEdit, returnNoteForEdit, returnNoteWithPeriod, returnNoteWords, returnPeriodFromNote } from "../lib/who-paid";
import { buildWhoPaid, monthWords, owesFor, paymentHow, shiftMonth, whoPaidMonth, type WhoPaidPayment, type WhoPaidTenancy } from "../lib/who-paid";

const month = "2027-01-01";
const t = (over: Partial<WhoPaidTenancy>): WhoPaidTenancy => ({
  id: "t1", address: "12 Elm St, Unit 1", tenantNames: ["Ava Lee"], status: "active", startDate: "2025-06-01", endDate: null, rentCents: 200000, rail: "none", ...over,
});
const p = (over: Partial<WhoPaidPayment>): WhoPaidPayment => ({
  id: "p1", tenancyId: "t1", amountCents: 200000, periodMonth: month, paidOn: "2027-01-02", source: "etransfer", method: "e_transfer", ...over,
});
type Ret = { tenancyId: string; incurredOn: string; note: string | null; byHand?: boolean; id?: string; periodMonth?: string | null };
const run = (today: string, tenancies: WhoPaidTenancy[], payments: WhoPaidPayment[] = [], returns: Ret[] = []) =>
  buildWhoPaid({ month, today, tenancies, payments, returns, waiting: [] });
const st = (today: string, ten: WhoPaidTenancy, pays: WhoPaidPayment[] = [], rets: Ret[] = []) => run(today, [ten], pays, rets).lines[0];

// Paid in full, with where it came from.
const paid = st("2027-01-05", t({}), [p({})]);
assert.equal(paid.status, "paid");
assert.equal(paid.owingCents, 0);
assert.deepEqual(paid.payments[0], { id: "p1", amountCents: 200000, paidOn: "2027-01-02", how: "e-Transfer, read from your bank's email", byItself: true });
// Two halves make it paid.
assert.equal(st("2027-01-05", t({}), [p({ amountCents: 100000 }), p({ id: "p2", amountCents: 100000 })]).status, "paid");
// Part paid: what is owing.
const part = st("2027-01-05", t({}), [p({ amountCents: 150000 })]);
assert.equal(part.status, "part");
assert.equal(part.owingCents, 50000);
// Nothing by the 2nd: not paid.
assert.equal(st("2027-01-02", t({})).status, "late");
assert.equal(st("2027-01-02", t({})).owingCents, 200000);
// On the 1st it is due today; before the month, not due yet and nothing owing.
assert.equal(st("2027-01-01", t({})).status, "due");
assert.equal(st("2026-12-28", t({})).status, "due");
assert.equal(st("2026-12-28", t({})).owingCents, 0);
// January's rent sent early in December counts for January.
assert.equal(st("2026-12-29", t({}), [p({ paidOn: "2026-12-28" })]).status, "paid");
// A bank debit has a few days to settle, then it is not paid.
assert.equal(st("2027-01-04", t({ rail: "rotessa" })).status, "settling");
assert.match(st("2027-01-04", t({ rail: "rotessa" })).note ?? "", /Rotessa/);
assert.equal(st("2027-01-07", t({ rail: "stripe" })).status, "settling");
// S882d: the wait is 7 business days from the first business day. Jan 1, 2027 is a Friday holiday, so it runs to Jan 13.
assert.equal(st("2027-01-08", t({ rail: "rotessa" })).status, "settling");
assert.equal(st("2027-01-13", t({ rail: "rotessa" })).status, "settling");
assert.equal(st("2027-01-14", t({ rail: "rotessa" })).status, "late");
// Sent back by the bank beats "settling"; a later payment in full clears it.
const nsf = [{ tenancyId: "t1", incurredOn: "2027-01-04", note: "NSF" }];
assert.equal(st("2027-01-05", t({ rail: "rotessa" }), [], nsf).status, "returned");
assert.equal(st("2027-01-09", t({ rail: "rotessa" }), [p({ source: "manual", paidOn: "2027-01-08" })], nsf).status, "paid");
// Gate J4: a bounced cheque added by hand. The payment row is still there, and it is not counted.
const bounced = [{ tenancyId: "t1", incurredOn: "2027-01-06", note: "NSF cheque", byHand: true }];
const back = st("2027-01-07", t({}), [p({ source: "manual", method: "cheque", paidOn: "2027-01-02" })], bounced);
assert.equal(back.status, "returned");
assert.equal(back.paidCents, 0);
assert.equal(back.owingCents, 200000);
assert.match(back.payments[0].how, /, came back$/);
assert.equal(back.note, "A recorded payment came back. It is not counted here.");
// Paid again after the bounce: paid, and only the good payment counts.
const again2 = st("2027-01-10", t({}), [p({ id: "p1", source: "manual", paidOn: "2027-01-02" }), p({ id: "p2", source: "manual", paidOn: "2027-01-09" })], bounced);
assert.equal(again2.status, "paid");
assert.equal(again2.paidCents, 200000);
// S882d final gate, case A: January cheque Jan 2, return Jan 8, no December payment on file. It is January's.
const caseA = st("2027-01-09", t({}), [p({ source: "manual", method: "cheque", paidOn: "2027-01-02" })], [{ tenancyId: "t1", incurredOn: "2027-01-08", note: null, byHand: true }]);
assert.equal(caseA.status, "returned");
assert.equal(caseA.owingCents, 200000);
// Case B: December paid Dec 28, a January payment bounced Jan 6. Never "paid": which one came back is not known.
const dec28 = p({ id: "pd", source: "manual", method: "cheque", periodMonth: "2026-12-01", paidOn: "2026-12-28" });
const caseBRun = run("2027-01-07", [t({})], [dec28, p({ source: "manual", method: "cheque", paidOn: "2027-01-02" })], [{ tenancyId: "t1", incurredOn: "2027-01-06", note: null, byHand: true }]);
const caseB = caseBRun.lines[0];
assert.equal(caseB.status, "return_unclear");
assert.equal(caseB.note, "A payment came back. Was it this month's or last month's?");
assert.equal(caseBRun.counts.paid, 0, "not in the paid count");
assert.equal(caseBRun.counts.return_unclear, 1);
// December really could be the bounced one: paid Dec 30, January not paid yet, return Jan 4. January is not "sent back".
const decBounce = st("2027-01-05", t({}), [p({ id: "pd", source: "manual", method: "cheque", periodMonth: "2026-12-01", paidOn: "2026-12-30" })], [{ tenancyId: "t1", incurredOn: "2027-01-04", note: null, byHand: true }]);
assert.equal(decBounce.status, "late");
assert.equal(decBounce.returns.length, 0);
assert.equal(decBounce.unknownReturns.length, 1);
// December paid on Dec 1, long cleared: a January return is January's.
assert.equal(st("2027-01-07", t({}), [p({ id: "pd", source: "manual", periodMonth: "2026-12-01", paidOn: "2026-12-01" }), p({ source: "manual", paidOn: "2027-01-02" })], [{ tenancyId: "t1", incurredOn: "2027-01-06", note: null, byHand: true }]).status, "returned");
// S882d round 3, item 1: the same, repaid on Jan 9. Whichever payment came back, January is covered: paid.
const jan6 = { tenancyId: "t1", incurredOn: "2027-01-06", note: null as string | null, byHand: true, id: "r1" };
const repaid = run("2027-01-10", [t({})], [dec28, p({ id: "j1", source: "manual", method: "cheque", paidOn: "2027-01-02" }), p({ id: "j2", source: "manual", paidOn: "2027-01-09" })], [jan6]);
assert.equal(repaid.lines[0].status, "paid");
assert.equal(repaid.counts.return_unclear, 0);
assert.equal(repaid.lines[0].owingMaxCents, 0);
// A second payment made BEFORE the return does not settle it: either could be the one that came back... only the latest is set aside.
assert.equal(run("2027-01-07", [t({})], [dec28, p({ id: "j1", source: "manual", paidOn: "2027-01-02", amountCents: 100000 }), p({ id: "j2", source: "manual", paidOn: "2027-01-03", amountCents: 100000 })], [jan6]).lines[0].status, "return_unclear");
// Item 3: January half paid and the return unclear. $1,000 is recorded as unpaid, but $2,000 may be right: a range.
const halfUnclear = run("2027-01-07", [t({})], [dec28, p({ id: "j1", source: "manual", paidOn: "2027-01-02", amountCents: 100000 })], [jan6]).lines[0];
assert.equal(halfUnclear.status, "part");
assert.equal(halfUnclear.owingCents, 100000);
assert.equal(halfUnclear.owingMaxCents, 200000);
assert.equal(halfUnclear.note, "The bank sent a payment back. It may be for last month. $1,000 to $2,000 may be unpaid.");
assert.equal(caseB.owingMaxCents, 200000);
assert.equal(caseA.owingMaxCents, caseA.owingCents, "no range when the return is tied");
// Item 2: the landlord's answer is kept at the end of the return's note and settles it.
assert.equal(returnPeriodFromNote("NSF cheque [period: 2026-12]", "2027-01-06"), "2026-12-01");
assert.equal(returnPeriodFromNote("[period: 2027-01]", "2027-01-06"), "2027-01-01");
assert.equal(returnPeriodFromNote("NSF cheque", "2027-01-06"), null);
assert.equal(returnPeriodFromNote(null, "2027-01-06"), null);
// Round 3 fix 2: a landlord's own words never tie a return to a month.
assert.equal(returnPeriodFromNote("Bounced cheque. For March 2025.", "2027-01-06"), null);
assert.equal(returnPeriodFromNote("For December 2026.", "2027-01-06"), null);
// The marker counts only for the return's own month or the month before.
assert.equal(returnPeriodFromNote("[period: 2025-03]", "2027-01-06"), null);
assert.equal(returnPeriodFromNote("[period: 2027-02]", "2027-01-06"), null);
assert.equal(returnPeriodFromNote("[period: 2026-11]", "2027-01-06"), null);
assert.equal(returnPeriodFromNote("[period: 2026-12]", null), null);
assert.equal(returnPeriodFromNote("[period: 2026-12] Called the tenant.", "2027-01-06"), null, "only a marker at the end counts");
assert.equal(returnNoteWithPeriod("NSF cheque", "2026-12-01"), "NSF cheque [period: 2026-12]");
assert.equal(returnNoteWithPeriod(null, "2027-01-01"), "[period: 2027-01]");
assert.equal(returnNoteWithPeriod("NSF cheque [period: 2026-12]", "2027-01-01"), "NSF cheque [period: 2027-01]", "a new answer replaces the old one");
// Round 4: the lease page edit box. The marker is taken off for display and put back on save.
assert.equal(returnNoteForEdit("NSF cheque [period: 2026-12]"), "NSF cheque");
assert.equal(returnNoteForEdit("[period: 2026-12]"), "");
assert.equal(returnNoteForEdit("NSF cheque"), "NSF cheque");
assert.equal(returnNoteForEdit(null), "");
assert.equal(returnNoteAfterEdit("Bounced, tenant called", "NSF cheque [period: 2026-12]"), "Bounced, tenant called [period: 2026-12]");
assert.equal(returnNoteAfterEdit("", "NSF cheque [period: 2026-12]"), "[period: 2026-12]", "clearing the box keeps the answer");
assert.equal(returnNoteAfterEdit("Bounced", "NSF cheque"), "Bounced", "no marker stored, none added");
assert.equal(returnNoteAfterEdit("", null), null);
assert.equal(returnNoteAfterEdit("Bounced [period: 2025-03]", "NSF cheque"), "Bounced", "a marker typed into the box is dropped");
assert.equal(returnNoteAfterEdit("Bounced [period: 2025-03]", "NSF [period: 2026-12]"), "Bounced [period: 2026-12]");
assert.equal(returnPeriodFromNote(returnNoteAfterEdit(returnNoteForEdit("NSF [period: 2026-12]"), "NSF [period: 2026-12]"), "2027-01-06"), "2026-12-01", "an untouched edit keeps the answer");
// The landlord reads plain words, never the marker.
assert.equal(returnNoteWords("NSF cheque [period: 2026-12]"), "NSF cheque. Counted for December 2026.");
assert.equal(returnNoteWords("[period: 2027-01]"), "Counted for January 2027.");
assert.equal(returnNoteWords("Bounced cheque. For March 2025."), "Bounced cheque. For March 2025.");
assert.equal(returnNoteWords(null), null);
const bPays = [dec28, p({ id: "j1", source: "manual", method: "cheque", paidOn: "2027-01-02" })];
// "It was this month's": January is sent back, its payment is not counted.
const saidThis = run("2027-01-07", [t({})], bPays, [{ ...jan6, periodMonth: "2027-01-01" }]).lines[0];
assert.equal(saidThis.status, "returned");
assert.equal(saidThis.paidCents, 0);
assert.equal(saidThis.unknownReturns.length, 0);
// "It was last month's": January is paid, and December shows the payment came back.
const saidLast = [{ ...jan6, periodMonth: "2026-12-01" }];
const janAfter = run("2027-01-07", [t({})], bPays, saidLast).lines[0];
assert.equal(janAfter.status, "paid");
assert.equal(janAfter.unknownReturns.length, 0);
assert.equal(janAfter.note, null);
const decAfter = buildWhoPaid({ month: "2026-12-01", today: "2027-01-07", tenancies: [t({})], payments: bPays, returns: saidLast, waiting: [] }).lines[0];
assert.equal(decAfter.status, "returned");
assert.equal(decAfter.paidCents, 0);
assert.equal(decAfter.owingCents, 200000);
// An answer on a Rotessa return is ignored: it is dated by its own debit.
assert.equal(run("2027-01-07", [t({ rail: "rotessa" })], [], [{ tenancyId: "t1", incurredOn: "2027-01-06", note: "NSF", periodMonth: "2026-12-01" }]).lines[0].status, "returned");
// A Rotessa return (not by hand) never takes out someone else's payment.
const afterRotessa = st("2027-01-07", t({ rail: "rotessa" }), [p({ amountCents: 50000, paidOn: "2027-01-02" })], [{ tenancyId: "t1", incurredOn: "2027-01-06", note: "NSF" }]);
assert.equal(afterRotessa.paidCents, 50000);
assert.equal(afterRotessa.status, "returned");
// A payment for another month does not count; one with no month is shown apart, not counted.
assert.equal(st("2027-01-05", t({}), [p({ periodMonth: "2026-12-01" })]).status, "late");
const loose = run("2027-01-05", [t({})], [p({ periodMonth: null })]);
assert.equal(loose.lines[0].status, "late");
assert.deepEqual(loose.unassigned, [{ tenancyId: "t1", label: "12 Elm St, Unit 1 · Ava Lee", amountCents: 200000 }]);
// No rent on the lease: say so, never "paid" or "late".
assert.equal(st("2027-01-05", t({ rentCents: null })).status, "no_rent");
// Overpaid.
assert.equal(st("2027-01-05", t({}), [p({ amountCents: 250000 })]).overCents, 50000);

// Which leases owe for the month.
assert.equal(owesFor({ status: "active", startDate: "2027-01-15", endDate: null }, month), true, "moved in mid month");
assert.equal(owesFor({ status: "upcoming", startDate: "2027-02-01", endDate: null }, month), false);
assert.equal(owesFor({ status: "ended", startDate: "2021-08-01", endDate: "2026-11-30" }, month), false);
assert.equal(owesFor({ status: "ended", startDate: "2021-08-01", endDate: "2027-01-31" }, month), true);
assert.equal(owesFor({ status: "ended", startDate: "2021-08-01", endDate: null }, month), false);
assert.equal(owesFor({ status: "draft", startDate: "2021-08-01", endDate: null }, month), false);

// The whole picture: totals, order (trouble first) and what was recorded without typing.
const all = run(
  "2027-01-14",
  [t({}), t({ id: "t2", address: "12 Elm St, Unit 2", tenantNames: ["Sam Roy"], rail: "rotessa", rentCents: 150000 }), t({ id: "t3", address: "12 Elm St, Unit 3", tenantNames: ["Kim Wu"], rentCents: 100000 })],
  [p({}), p({ id: "p3", tenancyId: "t3", amountCents: 40000, source: "manual", method: "cash" })],
);
assert.deepEqual(all.lines.map((l) => l.status), ["late", "part", "paid"]);
assert.equal(all.expectedCents, 450000);
assert.equal(all.receivedCents, 240000);
assert.equal(all.owingCents, 210000);
assert.equal(all.recordedByItself, 1);
assert.deepEqual(all.counts, { paid: 1, part: 1, late: 1, returned: 0, settling: 0, due: 0, no_rent: 0, outside: 0, deposit: 0, move_out_passed: 0, return_unclear: 0, not_recorded: 0 });

assert.equal(paymentHow({ source: "rotessa", method: "pad" }), "Bank debit through Rotessa");
assert.equal(paymentHow({ source: "stripe", method: "pad" }), "Bank debit through Stripe");
assert.equal(paymentHow({ source: "bank", method: "other" }), "Matched from your bank feed");
assert.equal(paymentHow({ source: "manual", method: "cheque" }), "Cheque, entered by hand");
assert.equal(paymentHow({ source: null, method: null }), "Entered by hand");

assert.equal(whoPaidMonth("2026-11", "2027-01-09"), "2026-11-01");
assert.equal(whoPaidMonth(undefined, "2027-01-09"), "2027-01-01");
assert.equal(whoPaidMonth("2027-13", "2027-01-09"), "2027-01-01");
assert.equal(whoPaidMonth("2031-01", "2027-01-09"), "2027-01-01", "not years ahead");
assert.equal(shiftMonth("2027-01-01", -1), "2026-12-01");
assert.equal(shiftMonth("2026-12-01", 1), "2027-01-01");
assert.equal(monthWords("2027-01-01"), "January 2027");

const action = readFileSync("app/dashboard/rent/who-paid/actions.ts", "utf8");
assert.match(action, /requireCapability\("manage_tenancies"/);
assert.match(action, /\.eq\("organization_id", org\.id\)\s*\.maybeSingle\(\)/, "the lease must be this account's");
assert.match(action, /if \(error \|\| !saved\) \{[\s\S]*?redirect\(back\("notsaved"\)\)/, "never says recorded when the save failed");
console.log("PASS test-s881k-who-paid");
