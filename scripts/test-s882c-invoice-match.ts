// S882c: match a receipt or invoice capture to a repair job, and count it once.
// Run: npx tsx scripts/test-s882c-invoice-match.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  amountMatch,
  costChoiceLabels,
  costPlan,
  costPlanLine,
  decideCost,
  isInvoiceCandidate,
  namesMatch,
  suggestJobsForInvoice,
  DOUBLE_COUNT_WARNING,
  type InvoiceJob,
} from "../lib/work-order-invoice-match";
import { buildExpenseReport, possibleDoubleCounts, type ExpenseLine } from "../lib/expense-report";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

const today = "2026-12-21";
const job = (over: Partial<InvoiceJob>): InvoiceJob => ({
  id: "j1", title: "No heat in basement", status: "in_progress", where: "12 Elm St, Unit B", tradeNames: ["Acme Heating Ltd."], quoteCents: [45000], costCents: null, visitDates: ["2026-12-18"], completedOn: null, ...over,
});

// Names: a shared real word, not "the", "inc" or "services".
assert.equal(namesMatch("Acme Heating Ltd.", "ACME HEATING & COOLING INC"), true);
assert.equal(namesMatch("Acme Heating", "Home Depot #7001"), false);
assert.equal(namesMatch("The Services Co", "Toronto Services Inc"), false);
assert.equal(namesMatch(null, "Acme"), false);

// Amounts: the same, the quote plus 13 percent HST, or close.
assert.equal(amountMatch(45000, 45000), "exact");
assert.equal(amountMatch(50850, 45000), "with_tax");
assert.equal(amountMatch(48000, 45000), "close");
assert.equal(amountMatch(90000, 45000), null);
assert.equal(amountMatch(null, 45000), null);
assert.equal(amountMatch(45000, null), null);

// Which jobs are offered: open, or closed in the last 60 days. Never cancelled.
assert.equal(isInvoiceCandidate({ status: "open", completedOn: null }, today), true);
assert.equal(isInvoiceCandidate({ status: "completed", completedOn: "2026-10-22" }, today), true); // day 60
assert.equal(isInvoiceCandidate({ status: "completed", completedOn: "2026-10-21" }, today), false);
assert.equal(isInvoiceCandidate({ status: "cancelled", completedOn: null }, today), false);

// The forwarded invoice offers the furnace job first.
const furnace = job({});
const tap = job({ id: "j2", title: "Leaking tap", tradeNames: ["Pipe Pros"], quoteCents: [18000], visitDates: ["2026-12-19"] });
const old = job({ id: "j3", title: "Old furnace job", status: "completed", completedOn: "2026-06-01", visitDates: ["2026-06-01"] });
const cancelled = job({ id: "j4", status: "cancelled" });
const got = suggestJobsForInvoice({ merchant: "Acme Heating & Cooling Inc", totalCents: 50850, date: "2026-12-19" }, [tap, old, cancelled, furnace], today);
assert.equal(got[0].jobId, "j1");
assert.deepEqual(got[0].reasons, ["Same trade name", "The quote plus tax", "Dated near the visit"]);
assert.equal(got[0].score, 105);
assert.equal(got[0].strong, true);
assert.deepEqual(got[0].cost, { kind: "set", cents: 50850 });
// The tap job is near in date only: offered second, not strong. The old and cancelled jobs are never offered.
assert.deepEqual(got.map((g) => g.jobId), ["j1", "j2"]);
assert.equal(got[1].strong, false);
// No evidence, no suggestion.
assert.deepEqual(suggestJobsForInvoice({ merchant: "Home Depot", totalCents: 2399, date: "2026-09-01" }, [furnace, tap], today), []);
// Trade name alone is enough to suggest, but is not strong.
const nameOnly = suggestJobsForInvoice({ merchant: "Acme Heating", totalCents: null, date: null }, [furnace], today);
assert.equal(nameOnly.length, 1);
assert.equal(nameOnly[0].strong, false);
assert.deepEqual(nameOnly[0].cost, { kind: "none" });
// A recently closed job still matches, and an offer's trade and quote count.
const closed = job({ id: "j5", status: "completed", completedOn: "2026-12-10", tradeNames: [null, "Acme Heating"], quoteCents: [null, 45000], costCents: 45000, visitDates: ["2026-12-10"] });
const c = suggestJobsForInvoice({ merchant: "Acme Heating", totalCents: 45000, date: "2026-12-12" }, [closed], today);
assert.equal(c[0].jobId, "j5");
assert.deepEqual(c[0].cost, { kind: "same", cents: 45000 });
// Equal evidence: the open job comes first. At most three.
const twins = suggestJobsForInvoice({ merchant: "Acme Heating", totalCents: null, date: null }, [closed, furnace, job({ id: "j6" }), job({ id: "j7" })], today);
assert.equal(twins.length, 3);
assert.notEqual(twins[0].jobId, "j5");

// What filing does to the job's cost: the invoice total is the cost, once.
assert.deepEqual(costPlan(50850, null), { kind: "set", cents: 50850 });
assert.deepEqual(costPlan(50850, 50850), { kind: "same", cents: 50850 });
// Gate blocker 5: a job that already shows a different cost is never replaced silently.
const second = costPlan(50850, 45000);
assert.deepEqual(second, { kind: "choose", cents: 50850, wasCents: 45000 });
// With no explicit choice, or no shown cost, filing stops.
assert.deepEqual(decideCost(second, null, null), { ok: false, code: "job_has_cost" });
assert.deepEqual(decideCost(second, "replace", null), { ok: false, code: "job_has_cost" });
assert.deepEqual(decideCost(second, "yes please", 45000), { ok: false, code: "job_has_cost" });
// The cost changed since the page was drawn: stop and look again.
assert.deepEqual(decideCost(second, "add", 40000), { ok: false, code: "job_cost_changed" });
// An explicit choice with the cost that was shown goes ahead, guarded on that cost.
assert.deepEqual(decideCost(second, "add", 45000), { ok: true, write: { cents: 95850, expect: 45000 } });
assert.deepEqual(decideCost(second, "replace", 45000), { ok: true, write: { cents: 50850, expect: 45000 } });
// A job with no cost is set, guarded on it still being empty. The same amount writes nothing.
assert.deepEqual(decideCost(costPlan(50850, null), null, null), { ok: true, write: { cents: 50850, expect: null } });
assert.deepEqual(decideCost(costPlan(45000, 45000), null, null), { ok: true, write: null });
assert.deepEqual(decideCost(costPlan(null, 45000), null, null), { ok: true, write: null });
assert.deepEqual(costChoiceLabels({ cents: 50850, wasCents: 45000 }), { add: "Add it. Cost becomes $958.50", replace: "Replace it. Cost becomes $508.50" });
assert.deepEqual(costPlan(null, 45000), { kind: "none" });
assert.equal(costPlanLine(costPlan(50850, null)), "Sets the job's cost to $508.50.");
assert.equal(costPlanLine(costPlan(50850, 45000)), "The job already shows $450. This bill is $508.50.");
assert.equal(costPlanLine(costPlan(45000, 45000)), "The job already shows $450. Only the document is added.");
for (const line of [costChoiceLabels({ cents: 50850, wasCents: 45000 }).add, costChoiceLabels({ cents: 50850, wasCents: 45000 }).replace, costPlanLine(costPlan(50850, null)), costPlanLine(costPlan(50850, 45000)), costPlanLine(costPlan(45000, 45000)), costPlanLine(costPlan(null, null)), DOUBLE_COUNT_WARNING, ...got[0].reasons]) {
  assert.deepEqual(checkPlainLanguage(line), [], line);
  assert.ok(!/[—()&/]/.test(line), line);
}

// --- Counted once ------------------------------------------------------------------
const line = (over: Partial<ExpenseLine>): ExpenseLine => ({
  source: "repair", category: "hvac", categoryLabel: "HVAC", amountCents: 50850, day: "2026-12-20", merchant: null, detail: "No heat in basement", where: "Unit B", propertyId: "p1", ...over,
});
// Filed on the job: one repair line, no expense. The report counts it once.
const once = [line({})];
assert.equal(buildExpenseReport(once, { from: "2026-12-01", to: "2026-12-31" }).operatingCents, 50850);
assert.deepEqual(possibleDoubleCounts(once), []);
// The same invoice also typed as an expense: both rows add up, and the pair is flagged.
const twice = [line({}), line({ source: "expense", category: "maintenance", categoryLabel: "Maintenance", merchant: "Acme Heating", day: "2026-12-19", detail: null })];
assert.equal(buildExpenseReport(twice, { from: "2026-12-01", to: "2026-12-31" }).operatingCents, 101700);
const pairs = possibleDoubleCounts(twice);
assert.equal(pairs.length, 1);
assert.equal(pairs[0].expense.merchant, "Acme Heating");
assert.equal(pairs[0].repair.detail, "No heat in basement");
// Not a pair: another unit, another amount, or far apart in time.
assert.deepEqual(possibleDoubleCounts([line({}), line({ source: "expense", propertyId: "p2", where: "Unit A" })]), []);
assert.deepEqual(possibleDoubleCounts([line({}), line({ source: "expense", amountCents: 50000 })]), []);
assert.deepEqual(possibleDoubleCounts([line({}), line({ source: "expense", day: "2026-11-01" })]), []);
// One repair pairs with one expense only.
assert.equal(possibleDoubleCounts([line({}), line({ source: "expense" }), line({ source: "expense", day: "2026-12-21" })]).length, 1);

// --- Source pins --------------------------------------------------------------------
const actions = readFileSync("app/dashboard/captures/actions.ts", "utf8");
const attach = actions.slice(actions.indexOf("export async function attachCaptureToJob("));
assert.ok(attach.length > 500);
// Filing on a job never creates an expense row.
assert.ok(!attach.includes('.from("expenses")'), "attachCaptureToJob must not create an expense");
assert.ok(!attach.includes("expense_id:"), "attachCaptureToJob must not link an expense");
// The amount comes from the stored capture, not the form.
assert.ok(!/formData\.get\("(amount|total|cost_cents)[^"]*"\)/.test(attach));
// (The form does carry the landlord's add or replace choice and the cost they were shown; neither is the amount.)
assert.match(attach, /ingest_draft/);
// Guarded to a pending, unlinked capture in the account, and exactly one row.
for (const guard of ['.eq("organization_id", org.id)', '.not("pending_until", "is", null)', '.is("expense_id", null)', '.is("work_order_id", null)', "linked.length !== 1"]) {
  assert.ok(attach.includes(guard), guard);
}
assert.match(attach, /requireCapability\("manage_work_orders"/);
assert.equal((attach.match(/\.eq\("organization_id", org\.id\)/g) ?? []).length, 4, "every query names the account");
for (const e of ["docErr", "jobErr", "linkErr"]) assert.ok(attach.includes(`if (${e})`), `${e} is checked`);
// Gate blocker 5, in the action: the decision comes BEFORE the document is linked,
// reads the explicit choice and the shown cost from the form, and the cost write
// is guarded on the previous cost and must change exactly one row.
const decideAt = attach.indexOf("const decision = decideCost(plan, formData.get(\"cost_choice\"), shown);");
const stopAt = attach.indexOf("if (!decision.ok) redirect(");
const linkAt = attach.indexOf('.from("documents")\n    .update(');
assert.ok(decideAt > 0 && stopAt > decideAt && linkAt > stopAt, "stop before linking the document");
assert.match(attach, /formData\.get\("shown_cost_cents"\)/);
assert.match(attach, /decision\.write\.expect == null \? base\.is\("cost_cents", null\) : base\.eq\("cost_cents", decision\.write\.expect\)/);
assert.match(attach, /if \(costErr \|\| !costRows \|\| costRows\.length !== 1\)/);
assert.ok(!/cost_cents: plan\.cents/.test(attach), "the old unconditional replace is gone");
// Once filed on a job the capture is no longer pending, so "Log expense" cannot also take it:
// that action only links a document that is still pending (or already saved as an appliance).
const props = readFileSync("app/dashboard/properties/actions.ts", "utf8");
const logExp = props.slice(props.indexOf("export async function logScanExpense("), props.indexOf("export async function logScanExpense(") + 6500);
assert.match(logExp, /\.is\("expense_id", null\)[\s\S]{0,200}pending_until\.not\.is\.null,appliance_id\.not\.is\.null/);
// Gate: a stale tab must not log an expense for a capture already filed on a job.
// The capture is checked BEFORE the expense row is made, not after.
const checkAt = logExp.indexOf('redirect(scanExpAnchor("already_filed"))');
const insertAt = logExp.indexOf('.from("expenses")');
assert.ok(checkAt > 0 && insertAt > checkAt, "the pending check comes before the insert");
assert.match(logExp, /sd\.expense_id != null \|\| sd\.work_order_id != null \|\| \(sd\.pending_until == null && sd\.appliance_id == null\)/);
assert.match(attach, /\.is\("appliance_id", null\)/);
// The review screen offers the job first and warns before a second expense.
const page = readFileSync("app/dashboard/captures/page.tsx", "utf8");
assert.ok(page.indexOf("File on this job") < page.indexOf("Log expense"));
// Gate: "It is counted once" was not true (a landlord can still log it below). The page says what is true.
assert.ok(!page.includes("It is counted once"));
assert.match(page, /Filing on a job makes no separate expense\. If you file it here, do not also log it below\./);
// The add or replace choice carries the cost that was shown.
assert.match(page, /name="cost_choice" value=\{choice\}/);
assert.equal((page.match(/name="shown_cost_cents"/g) ?? []).length, 2);
assert.match(page, /strongJobMatch[\s\S]{0,200}DOUBLE_COUNT_WARNING/);
// The expense report still reads the same rows as the income statement, and reports the pairs.
const server = readFileSync("lib/expense-report-server.ts", "utf8");
assert.match(server, /const doubles = possibleDoubleCounts\(lines\)/);

// Round 3, B5: the expense report shows the pairs, in the dates and filters on screen, with links.
const report = readFileSync("app/dashboard/money/expense-report/page.tsx", "utf8");
assert.match(report, /const \{ lines, units, doubles \} = await loadExpenseLines\(/);
assert.match(report, /These may be counted twice/);
assert.match(report, /shownDoubles\.length > 0 &&/);
assert.ok(report.includes('href="/dashboard/expenses"') && report.includes('href="/dashboard/maintenance?status=all"'));
for (const line of ["These may be counted twice", "Each pair is an expense and a repair cost.", "Same amount, same place.", "If it is one bill, remove one."]) {
  assert.ok(report.includes(line), line);
  assert.deepEqual(checkPlainLanguage(line), [], line);
  assert.ok(!/[—()&/]/.test(line), line);
}

console.log("test-s882c-invoice-match: ok");
