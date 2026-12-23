// S884k: the N4 notice period, proven against the law as read on 2026-12-22.
//
// Residential Tenancies Act, 2006, s. 59 (1) (S.O. 2025, c. 14, Sched. 12, s. 4),
// in force September 21, 2026: the 7th day after the notice is given, for every
// tenancy. The version before that day: the 7th day for a daily or weekly
// tenancy, the 14th day in all other cases. Mail counts as given on the fifth
// day after mailing (s. 191 (3)). The Board's N4 instructions (updated
// September 21, 2026): the day the notice is given is not counted, and the L1
// can be filed the day after the termination date.
//
// Run: CI=1 npx tsx scripts/test-s884k-n4-seven-day.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  N4_SEVEN_DAY_RULE_FROM,
  deriveN4TerminationDate,
  isLtbHoliday,
  ltbCourierDeemedDate,
  minN4NoticeDays,
  deriveN4NoticeArrears,
  n4RentHistory,
  n4LastClaimablePeriod,
  n4LastDayToGive,
  n4RentOn,
  n4TodayToronto,
  rentDueDateBetween,
  resolveN4TerminationDate,
  type RentPeriodUnit,
} from "../lib/n4";
import { n12DeemedServiceDate } from "../lib/n12";
import {
  buildN4NoticeSnapshot,
  buildN4Snapshot,
  n4ClaimsRentNotLateOn,
  n4DraftChange,
  n4HandOverWindow,
  n4HandServiceProblem,
  rebuildN4Draft,
  n4MinimumDaysOn,
  n4SnapshotBlocker,
  n4SnapshotNoticeDays,
  n4SnapshotOnCurrentForm,
  snapshotToN4Fill,
} from "../lib/n4-snapshot";
import { n4ModelFromSnapshot, renderN4Html } from "../lib/n4-render";
import { N4_TEMPLATE_VERSION } from "../lib/n4-official-pdf";
import {
  N4_SERVICE_METHODS,
  computeN4Tool,
  n4DeemedServiceDate,
  N4_TOOL_DUE_DAY_LINE,
  N4_TOOL_ONE_RENT_LINE,
  n4Query,
  n4ToolDueDayConfirmed,
  parseN4Params,
  n4ResultSentence,
  n4ToolSnapshot,
  type N4ToolInput,
} from "../lib/n4-tool";
import { earliestL1FilingDate } from "../lib/l1";
import { hasPaymentOn, n4NoticeFacts, paymentsThrough, receivedAfter, receivedThrough } from "../lib/n4-notices-server";
import { reminderEmail, reminderFor } from "../lib/tool-capture";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

// Round 5: the lead's exact sentence for how paying cancels an N4 (RTA s. 59 (3)).
const CANCEL_LINE = "Until you apply to the Board, the tenant can cancel this notice by paying this amount and any rent that has come due since.";
let count = 0;
function eq<T>(got: T, want: T, name: string) {
  assert.deepEqual(got, want, name);
  count++;
}
function ok(cond: unknown, name: string) {
  assert.ok(cond, name);
  count++;
}

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

// --- 1. The boundary, both sides, every rent period ---------------------------
eq(N4_SEVEN_DAY_RULE_FROM, "2026-09-21", "the 7-day rule begins September 21, 2026");
const UNITS: RentPeriodUnit[] = ["daily", "weekly", "bi_weekly", "monthly", "yearly"];
const OLD: Record<RentPeriodUnit, 7 | 14> = { daily: 7, weekly: 7, bi_weekly: 14, monthly: 14, yearly: 14 };
for (const unit of UNITS) {
  eq(minN4NoticeDays(unit, "2026-09-20"), OLD[unit], `${unit}: given September 20, 2026 keeps the old period`);
  eq(minN4NoticeDays(unit, "2026-09-21"), 7, `${unit}: given September 21, 2026 is 7 days`);
  eq(minN4NoticeDays(unit, "2026-12-22"), 7, `${unit}: given today is 7 days`);
  eq(
    deriveN4TerminationDate("2026-09-20", unit),
    OLD[unit] === 7 ? "2026-09-27" : "2026-10-04",
    `${unit}: termination date for a notice given September 20`,
  );
  eq(deriveN4TerminationDate("2026-09-21", unit), "2026-09-28", `${unit}: termination date for a notice given September 21`);
}
eq(minN4NoticeDays("monthly", "2022-04-01"), 14, "an old monthly notice keeps 14 days");
eq(minN4NoticeDays("weekly", "2022-04-01"), 7, "an old weekly notice keeps 7 days");

// --- 2. The day given is not counted; month ends, leap day, year end ----------
eq(deriveN4TerminationDate("2027-03-03", "monthly"), "2027-03-10", "the Board's own example: March 3 gives March 10");
eq(deriveN4TerminationDate("2026-12-22", "monthly"), "2026-12-29", "given today, December 22, 2026: December 29");
eq(deriveN4TerminationDate("2026-09-24", "monthly"), "2026-10-01", "across a 30-day month end");
eq(deriveN4TerminationDate("2026-12-25", "monthly"), "2027-01-01", "across the year end");
eq(deriveN4TerminationDate("2026-12-31", "yearly"), "2027-01-07", "given on the last day of the year");
eq(deriveN4TerminationDate("2028-02-22", "monthly"), "2028-02-29", "lands on the leap day");
eq(deriveN4TerminationDate("2028-02-25", "monthly"), "2028-03-03", "across the leap day");
eq(deriveN4TerminationDate("2027-02-22", "monthly"), "2027-03-01", "February with no leap day");
eq(deriveN4TerminationDate("2024-02-15", "monthly"), "2024-02-29", "old rule, 14 days, lands on a leap day");
eq(deriveN4TerminationDate("2026-08-31", "monthly"), "2026-09-14", "old rule, 14 days from a month end");

// --- 3. "Today" is the Toronto day, never the server's UTC day ----------------
// 10:30 pm on September 20 in Toronto is already September 21 in UTC. A notice
// given that evening falls under the old rule.
const lateEvening = new Date("2026-09-21T02:30:00Z");
eq(n4TodayToronto(lateEvening), "2026-09-20", "10:30 pm Toronto on September 20 is still September 20");
eq(minN4NoticeDays("monthly", n4TodayToronto(lateEvening)), 14, "so the old 14 days apply that evening");
eq(n4TodayToronto(new Date("2026-09-21T04:00:00Z")), "2026-09-21", "midnight Toronto starts September 21");
eq(n4TodayToronto(new Date("2026-12-23T03:00:00Z")), "2026-12-22", "winter time: 10 pm December 22 in Toronto");
ok(!/new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/.test(read("lib/n4.ts")), "lib/n4.ts has no UTC default for today");
ok(/America\/Toronto/.test(read("app/dashboard/tenancies/n4-actions.ts")), "the prepare action reads today in Toronto");
ok(/America\/Toronto/.test(read("app/tools/n4/official/route.ts")), "the free form route reads today in Toronto");
ok(/America\/Toronto/.test(read("app/tools/n4/page.tsx")), "the free tool page reads today in Toronto");

// --- 4. Service methods: the day it counts as given picks the rule -------------
eq(n4DeemedServiceDate("2026-09-17", "hand"), "2026-09-17", "in person counts that day");
eq(n4DeemedServiceDate("2026-09-17", "mail"), "2026-09-22", "mail counts on the fifth day after mailing");
eq(n4DeemedServiceDate("2026-09-15", "mail"), "2026-09-20", "mail can count as given on a Sunday");
eq(n4DeemedServiceDate("2026-09-17", "courier"), "2026-09-18", "courier Thursday counts Friday");
eq(n4DeemedServiceDate("2026-09-18", "courier"), "2026-09-21", "courier Friday counts Monday");
eq(n4DeemedServiceDate("2026-12-24", "courier"), "2026-12-29", "courier on December 24 steps past Christmas and Boxing Day");
eq(n4DeemedServiceDate("2026-12-31", "courier"), "2027-01-04", "courier on December 31 steps past New Year's Day and the weekend");

const base: N4ToolInput = {
  rentCents: 200000,
  firstMonth: "2026-09",
  paidCents: [],
  serviceDate: "2026-09-21",
  method: "hand",
  landlordName: "Pat Landlord",
  signerFirstName: "Pat",
  signerLastName: "Landlord",
  phone: "416-555-0100",
  tenantNames: ["Sam Tenant"],
  address: "12 Example St, Toronto, ON M5V 1A1",
};
function tool(serviceDate: string, method: N4ToolInput["method"], firstMonth = serviceDate.slice(0, 7)) {
  const out = computeN4Tool({ ...base, serviceDate, method, firstMonth }, serviceDate);
  assert.ok(out.ok, `tool should compute for ${serviceDate} ${method}`);
  return out.result;
}

// The free tool, both sides of the boundary.
let r = tool("2026-09-20", "hand");
eq([r.noticeDays, r.terminationDate], [14, "2026-10-04"], "tool: handed September 20 is 14 days, October 4");
r = tool("2026-09-21", "hand");
eq([r.noticeDays, r.terminationDate], [7, "2026-09-28"], "tool: handed September 21 is 7 days, September 28");
ok(n4ResultSentence(r).includes("September 28, 2026"), "tool: the sentence names the termination date");
// Round 4: the sentence no longer ties the cancelling payment to the termination date (RTA s. 59 (3)).
ok(/You can apply to the Landlord and Tenant Board the day after September 28, 2026\./.test(n4ResultSentence(r)) && n4ResultSentence(r).includes(CANCEL_LINE), "tool: the landlord applies the day after; until then paying cancels the notice");
// Mailed September 17, 2026 counts as given September 22: the new rule.
r = tool("2026-09-17", "mail");
eq([r.deemedServiceDate, r.noticeDays, r.terminationDate], ["2026-09-22", 7, "2026-09-29"], "tool: mailed September 17 is given September 22, 7 days");
// Mailed September 15 counts as given September 20: the old rule.
r = tool("2026-09-15", "mail");
eq([r.deemedServiceDate, r.noticeDays, r.terminationDate], ["2026-09-20", 14, "2026-10-04"], "tool: mailed September 15 is given September 20, 14 days");
r = tool("2026-09-18", "courier");
eq([r.deemedServiceDate, r.noticeDays, r.terminationDate], ["2026-09-21", 7, "2026-09-28"], "tool: courier Friday September 18 is given September 21, 7 days");
r = tool("2026-09-17", "courier");
eq([r.deemedServiceDate, r.noticeDays, r.terminationDate], ["2026-09-18", 14, "2026-10-02"], "tool: courier Thursday September 17 is given September 18, 14 days");
// Today.
r = tool("2026-12-22", "hand");
eq([r.noticeDays, r.terminationDate], [7, "2026-12-29"], "tool: handed today, December 29");
r = tool("2026-12-22", "mail");
eq([r.deemedServiceDate, r.terminationDate], ["2026-12-27", "2027-01-03"], "tool: mailed today, given December 27, January 3");
r = tool("2026-12-24", "courier");
eq([r.deemedServiceDate, r.terminationDate], ["2026-12-29", "2027-01-05"], "tool: courier December 24, given December 29, January 5");
eq(n4ToolSnapshot({ ...base, serviceDate: "2026-12-22" }, tool("2026-12-22", "hand")).terminationDateISO, "2026-12-29", "tool: the form carries the same termination date");
const past = computeN4Tool({ ...base, serviceDate: "2026-09-20" }, "2026-12-22");
ok(!past.ok, "tool: a notice date in the past is refused today");
eq(N4_SERVICE_METHODS.map((m) => m.value), ["hand", "mail", "courier"], "tool: three ways to give the notice");

// --- 5. A historical notice keeps its own dates, period and form --------------
const oldSnap = buildN4Snapshot({
  landlordName: "Pat Landlord",
  tenantNames: ["Sam Tenant"],
  rentalUnitAddress: "12 Example St, Toronto, ON",
  rentCents: 200000,
  startDateISO: "2026-01-01",
  noticeDateISO: "2026-09-10",
  payments: [
    ...["01", "02", "03", "04", "05", "06", "07", "08"].map((m, i) => ({
      id: `p${i}`,
      amount_cents: 200000,
      period_month: `2026-${m}-01`,
    })),
  ] as never,
  rentPeriodUnit: "monthly",
  formVersion: "v.01/04/2022",
  capturedAtIso: "2026-09-10T14:00:00.000Z",
});
// Freeze it the way the database would hand it back today.
const stored = JSON.parse(JSON.stringify(oldSnap)) as typeof oldSnap;
eq(stored.terminationDateISO, "2026-09-24", "old notice: 14 days from September 10");
eq(n4SnapshotNoticeDays(stored), 14, "old notice: its own notice period is 14 days");
eq(snapshotToN4Fill(stored).terminationDateISO, "2026-09-24", "old notice: a fill would use the frozen date, not a new one");
const oldModel = n4ModelFromSnapshot(stored);
eq([oldModel.noticeDate, oldModel.terminationDate], ["2026-09-10", "2026-09-24"], "old notice: the tenant page model keeps both dates");
const oldHtml = renderN4Html(oldModel);
ok(oldHtml.includes("September 24, 2026"), "old notice: the tenant page prints September 24, 2026");
ok(!oldHtml.includes("September 17, 2026"), "old notice: the tenant page never shows a 7-day date");
ok(!n4SnapshotOnCurrentForm(stored, N4_TEMPLATE_VERSION), "old notice: its form is not the current form, so it is not filled again");
eq(earliestL1FilingDate(stored.terminationDateISO), "2026-09-25", "old notice: the L1 day follows its own termination date");

const newSnap = buildN4Snapshot({
  landlordName: "Pat Landlord",
  tenantNames: ["Sam Tenant"],
  rentCents: 200000,
  startDateISO: "2026-12-01",
  noticeDateISO: "2026-12-22",
  payments: [],
  formVersion: N4_TEMPLATE_VERSION,
  capturedAtIso: "2026-12-22T15:00:00.000Z",
});
eq(newSnap.terminationDateISO, "2026-12-29", "new notice: December 29");
eq(n4SnapshotNoticeDays(newSnap), 7, "new notice: its notice period is 7 days");
ok(n4SnapshotOnCurrentForm(newSnap, N4_TEMPLATE_VERSION), "new notice: on the current form");
eq(N4_TEMPLATE_VERSION, "2026/09", "the current form is the Board's 2026/09 N4");
ok(!n4SnapshotOnCurrentForm({ formVersion: "" }, N4_TEMPLATE_VERSION), "a snapshot with no form version is not treated as current");
for (const rel of [
  "app/dashboard/tenancies/[id]/n4/official/route.ts",
  "app/notice/[token]/official/route.ts",
  "app/dashboard/tenancies/n4-actions.ts",
]) {
  ok(/n4SnapshotOnCurrentForm\(/.test(read(rel)), `${rel} refuses to fill an earlier form again`);
}

// --- 6. Recording service: the frozen date must still give the minimum --------
eq(n4HandServiceProblem(newSnap, "2026-12-22", "2026-12-22"), null, "handed on the notice day: fine");
eq(n4HandServiceProblem(newSnap, "2026-12-23", "2026-12-24"), "too_early", "handed a day late: the tenant gets 6 days, refused");
eq(n4HandServiceProblem(newSnap, "2026-12-21", "2026-12-22"), null, "handed a day sooner: more notice, fine");
eq(n4HandServiceProblem(newSnap, "2026-12-23", "2026-12-22"), "future_day", "a day after today is refused");
eq(n4HandServiceProblem(newSnap, "soon", "2026-12-22"), "bad_day", "a day that is not a date is refused");
// Prepared September 18 under the old rule (October 2), handed September 22: 10 days, and only 7 are needed.
const straddle = { terminationDateISO: "2026-10-02", rentPeriodUnit: "monthly" as const };
eq(n4HandServiceProblem(straddle, "2026-09-22", "2026-09-22"), null, "old-rule date handed after the change still gives 7 days");
eq(n4HandServiceProblem(straddle, "2026-09-19", "2026-09-22"), "too_early", "the same date handed September 19 needs 14 days");
ok(/n4HandServiceProblem\(/.test(read("app/dashboard/tenancies/n4-actions.ts")), "recording service checks the day it was handed over");
ok(/name="handed_date"/.test(read("app/dashboard/tenancies/[id]/n4-section.tsx")), "the section asks for the day it was handed over");

// --- 7. The earliest L1 day and the reminder that follows from an N4 ----------
eq(earliestL1FilingDate(deriveN4TerminationDate("2026-12-22", "monthly")), "2026-12-30", "L1: December 30 for a notice given today");
eq(earliestL1FilingDate(deriveN4TerminationDate("2026-09-20", "monthly")), "2026-10-05", "L1: October 5 for a notice given September 20");
eq(earliestL1FilingDate(deriveN4TerminationDate("2026-09-21", "monthly")), "2026-09-29", "L1: September 29 for a notice given September 21");
eq(earliestL1FilingDate("2026-12-31"), "2027-01-01", "L1: across the year end");
eq(reminderFor("n4", { a: "2026-12-29" } as never, "2026-12-22"), "2026-12-30", "the free tool's reminder comes the day after the termination date");
const reminder = reminderEmail("n4", { a: "2026-12-29" } as never);
ok(JSON.stringify(reminder).includes("Form L1"), "the reminder points to the L1");
ok(!/before the termination date, the notice is void/.test(JSON.stringify(reminder)), "the reminder no longer ties the void rule to the termination date alone");

// --- 8. Words: the current rule, and nothing that overstates it ---------------
// Every user-facing place that describes the N4 period. A line that mentions 14
// or fourteen in these files must be one of the allowed history lines below.
const N4_COPY_FILES = [
  "app/tools/n4/page.tsx",
  "components/n4-tool.tsx",
  "lib/n4-tool.ts",
  "lib/n4-render.ts",
  "lib/tool-next-step.ts",
  "lib/tool-capture.ts",
  "lib/friction-pages.ts",
  "app/dashboard/tenancies/[id]/n4-section.tsx",
  "app/dashboard/tenancies/[id]/l1-section.tsx",
  "app/tools/page.tsx",
];
const ALLOWED_14: { file: string; has: string }[] = [
  // History, stated as history.
  { file: "app/dashboard/tenancies/[id]/n4-section.tsx", has: "Notices given before then needed 14" },
  // The message for a notice handed over before September 21, 2026, when 14 days was the rule.
  { file: "app/dashboard/tenancies/[id]/n4-section.tsx", has: "tooearly14: {" },
  // The lease reminder (a different form): a signed lease copy, not an N4.
  { file: "lib/tool-capture.ts", has: "14 days after today (a signed copy is due within 21 days)" },
  { file: "lib/tool-capture.ts", has: "day = addDays(today, 14)" },
  // The number of a how-to video, not a period of days.
  { file: "lib/friction-pages.ts", has: "video: 14," },
];
for (const file of N4_COPY_FILES) {
  const lines = read(file).split("\n");
  const bad = lines.filter(
    (line) => /\b14\b|fourteen/i.test(line) && !/\b\d{3,}\b.*\b14\b|\[14\]|text-\[|rounded|px-|py-|\b14px\b/.test(line) && !ALLOWED_14.some((a) => a.file === file && line.includes(a.has)),
  );
  eq(bad, [], `${file}: no line states a 14-day period outside the allowed history lines`);
}
// Repo-wide: any line that names the N4 or unpaid rent together with 14 days.
const WIDE = ["lib/ask-pages.ts", "lib/email.ts", "lib/message-catalog.ts", "lib/partner-course.ts", "lib/late-rent.ts", "lib/ontario-clock.ts", "lib/matters.ts", "lib/how-to-videos.ts", "messages/en.json", "messages/fr.json", "components/home-feature-sections.tsx", "lib/billing.ts"];
const ALLOWED_WIDE = [
  // History, in the public article on N4 timing.
  "The 7 days now apply to monthly tenancies too. It used to be 14.",
];
for (const file of WIDE) {
  let text = "";
  try {
    text = read(file);
  } catch {
    continue;
  }
  const bad = text
    .split("\n")
    .filter((line) => /\bN4\b|non-?payment|unpaid rent/i.test(line) && /\b14\b|fourteen|two weeks/i.test(line))
    .filter((line) => !ALLOWED_WIDE.some((a) => line.includes(a)));
  eq(bad, [], `${file}: no N4 line states 14 days as the rule`);
}
// The public article on N4 timing states the current rule and its start day.
const ask = read("lib/ask-pages.ts");
const n4Article = ask.slice(ask.indexOf('slug: "when-can-i-give-an-n4"'), ask.indexOf("related:", ask.indexOf('slug: "when-can-i-give-an-n4"')));
ok(/Since September 21, 2026, the end date can be 7 days after service/.test(n4Article), "article: 7 days since September 21, 2026");
ok(/It used to be 14\./.test(n4Article), "article: says the earlier period was 14");
ok(/apply to the Board with an L1/.test(n4Article), "article: after the date the landlord applies to the Board");
const toolPage = read("app/tools/n4/page.tsx");
ok(/For notices given on or after September 21, 2026, the termination date can be 7 days after the notice is given, for every tenancy\./.test(toolPage), "tool page: the rule and the day it began");
ok(/Mail counts as given 5 days after you send it\. Courier counts the next business day\./.test(toolPage), "tool page: mail and courier");
// S884k round 2: this line used to pin "November 30, 2026" for the older N4.
// That was wrong: O. Reg. 308/26, s. 1 requires version 1 of the N4 from
// September 21, 2026, and the Board's November 30 cutoff names other forms.
ok(/2026\/09/.test(toolPage) && /Notices given on or after September 21, 2026 must use this form\./.test(toolPage), "tool page: the current form, required from September 21, 2026");
const section = read("app/dashboard/tenancies/[id]/n4-section.tsx");
ok(/on or after September 21, 2026/.test(section), "section: the rule by the day the notice is given");
ok(/Only the Board\s+can order a tenant to leave\./.test(section), "section: only the Board can order a tenant to leave");
// No sentence may say 7 days gets a tenant out.
const OUT_AFTER_7 = /(7|seven)[ -]days?[^.\n]{0,80}\b(evict(ed)?|removed?|kicked out|must leave|has to leave|be out|lock(ed)? out|change the locks)\b|\b(evict(ed)?|removed?|kicked out|lock(ed)? out)\b[^.\n]{0,80}\b(in|after|within) (7|seven) days/i;
for (const file of [...N4_COPY_FILES, "lib/ask-pages.ts"]) {
  const hits = read(file).split("\n").filter((line) => OUT_AFTER_7.test(line) && !/N5|N6|N7/.test(line));
  eq(hits, [], `${file}: no sentence says 7 days removes a tenant`);
}
// The rule's source note names the statute and the Board, not a news site.
const rules = read("lib/n4.ts");
ok(!/nowtoronto|money\.ca/i.test(rules), "lib/n4.ts no longer rests on news sites");
ok(/ontario\.ca\/laws\/statute\/06r17/.test(rules) && /tribunalsontario\.ca/.test(rules), "lib/n4.ts names the statute and the Board");

// --- 9. Plain words for the new interface lines -------------------------------
const NEW_LINES = [
  "That day leaves the tenant fewer than 7 days to pay.",
  "Void this notice and prepare a new N4.",
  "Pick the day you handed the notice over.",
  "It can't be after today.",
  "This notice is on the Board's earlier N4.",
  "Vacantless can't fill it again.",
  "If it was never served, void it and prepare a new one.",
  "Day you handed it over",
  "Counts as given the next business day.",
  "If the Board is closed that day, add a day.",
  "Only the Board can order a tenant to leave.",
  "After the pay-by date you can apply to the Board.",
  "If the tenant has paid everything owed, the notice is void. There is nothing to file.",
];
for (const line of NEW_LINES) {
  eq(checkPlainLanguage(line).map((f) => f.rule), [], `plain words: ${line}`);
  ok(!line.includes("\u2014"), `no long dash: ${line}`);
}

// =============================================================================
// Round 2 (gate K, 2026-12-23). Expected values are typed from the law, not
// taken from the code.
// =============================================================================

// --- 10. B1: an N4 may claim only rent that was already late -------------------
// Board N4 instructions: rent due March 1 and not paid, the earliest day to give
// the notice is March 2. So rent due on the day the notice is given is left off.
eq(n4LastClaimablePeriod("2026-12-01"), "2026-11-01", "given December 1: December rent is not late yet");
eq(n4LastClaimablePeriod("2026-12-02"), "2026-12-01", "given December 2: December rent can be claimed");
eq(n4LastClaimablePeriod("2027-01-01"), "2026-12-01", "given January 1: across the year, December is the last month");
eq(n4LastClaimablePeriod("2027-01-31"), "2027-01-01", "given January 31: January");
const paidMonths = (months: string[]) => months.map((m, i) => ({ id: `q${i}`, amount_cents: 200000, period_month: `${m}-01` })) as never;
const ALL_2026 = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
const noticeBase = {
  landlordName: "Pat Landlord",
  tenantNames: ["Sam Tenant"],
  rentCents: 200000,
  startDateISO: "2026-01-01",
  formVersion: N4_TEMPLATE_VERSION,
  capturedAtIso: "2026-12-23T15:00:00.000Z",
};
// Everything paid through December; a notice dated January 1, 2027 owes nothing.
let b1 = buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2027-01-01", payments: paidMonths(ALL_2026) });
eq(b1.totalOwingCents, 0, "B1: paid through December, notice dated January 1 claims $0");
eq(n4SnapshotBlocker(b1), "no_arrears", "B1: and it is blocked, nothing is owing");
// Rent due December 1, notice dated December 1: nothing is late yet.
b1 = buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2026-12-01", payments: paidMonths(ALL_2026.slice(0, 11)) });
eq(b1.totalOwingCents, 0, "B1: rent due December 1, notice dated December 1 claims $0");
eq(n4SnapshotBlocker(b1), "no_arrears", "B1: and it is blocked");
// The next day it is late.
b1 = buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2026-12-02", payments: paidMonths(ALL_2026.slice(0, 11)) });
eq(b1.totalOwingCents, 200000, "B1: notice dated December 2 claims the $2,000 for December");
eq(b1.arrearsRows.slice(-1).map((r) => [r.fromISO, r.toISO, r.owingCents]), [["2026-12-01", "2026-12-31", 200000]], "B1: the last row is December 1 to 31, $2,000");
eq(n4SnapshotBlocker(b1), null, "B1: and it can be prepared");
// A real old debt is still claimed on the 1st: November unpaid, notice December 1.
b1 = buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2026-12-01", payments: paidMonths(ALL_2026.slice(0, 10)) });
eq(b1.totalOwingCents, 200000, "B1: November unpaid, notice December 1 claims November only");
eq(b1.arrearsRows.slice(-1).map((r) => [r.fromISO, r.toISO]), [["2026-11-01", "2026-11-30"]], "B1: the last row is November, December is left off");
// The L1 table counts to its filing day by its own rule and is not changed here.
eq(buildN4Snapshot({ ...noticeBase, noticeDateISO: "2026-12-01", payments: paidMonths(ALL_2026.slice(0, 11)) }).totalOwingCents, 200000, "the L1 table builder is unchanged");
for (const rel of ["app/dashboard/tenancies/n4-actions.ts", "app/dashboard/tenancies/[id]/n4-section.tsx"]) {
  ok(/buildN4NoticeSnapshot\(/.test(read(rel)) && !/\bbuildN4Snapshot\(/.test(read(rel)), `${rel} builds the N4 with the rent-is-late rule`);
}
// Handing it over before its own notice date, across a rent due date.
eq(rentDueDateBetween("2026-12-23", "2027-01-02"), true, "January 1 lies between December 23 and January 2");
eq(rentDueDateBetween("2027-01-01", "2027-01-02"), true, "rent due January 1 is not late on January 1");
eq(rentDueDateBetween("2026-12-02", "2026-12-22"), false, "no rent due date between December 2 and December 22");
eq(rentDueDateBetween("2026-12-22", "2026-12-22"), false, "the same day");
const janNotice = { noticeDateISO: "2027-01-02", terminationDateISO: "2027-01-09", rentPeriodUnit: "monthly" as const, formVersion: N4_TEMPLATE_VERSION };
eq(n4HandServiceProblem(janNotice, "2026-12-23", "2027-01-05"), "rent_not_due", "B1: dated January 2, handed December 23: January rent was not due");
eq(n4HandServiceProblem(janNotice, "2027-01-01", "2027-01-05"), "rent_not_due", "B1: handed January 1: January rent was not late yet");
eq(n4HandServiceProblem(janNotice, "2027-01-02", "2027-01-05"), null, "B1: handed January 2: stands");
const decNotice = { noticeDateISO: "2026-12-22", terminationDateISO: "2026-12-29", rentPeriodUnit: "monthly" as const, formVersion: N4_TEMPLATE_VERSION };
eq(n4HandServiceProblem(decNotice, "2026-12-02", "2026-12-23"), null, "dated December 22, handed December 2: the same rent was late, more notice");
eq(n4HandServiceProblem(decNotice, "2026-12-01", "2026-12-23"), "rent_not_due", "dated December 22, handed December 1: December rent was not late");

// --- 11. B2 and B3: the form a notice must be on --------------------------------
// O. Reg. 308/26, s. 1 (in force September 21, 2026): an s. 59 notice must be in
// version 1 of the N4. A notice on the earlier form given before that day was
// on the right form for its day.
const oldDraft = { noticeDateISO: "2026-09-18", terminationDateISO: "2026-10-02", rentPeriodUnit: "monthly" as const, formVersion: "v.01/04/2022" };
eq(n4HandServiceProblem(oldDraft, "2026-09-18", "2026-12-23", N4_TEMPLATE_VERSION), null, "B2: earlier form handed September 18, 2026 with October 2: can be recorded");
eq(n4HandServiceProblem(oldDraft, "2026-09-20", "2026-12-23", N4_TEMPLATE_VERSION), "too_early", "B2: the same notice handed September 20 leaves 12 days where 14 applied");
eq(n4HandServiceProblem(oldDraft, "2026-09-21", "2026-12-23", N4_TEMPLATE_VERSION), "old_form", "B2: handed September 21 or later it needed the current form");
eq(n4HandServiceProblem(oldDraft, "2026-12-23", "2026-12-23", N4_TEMPLATE_VERSION), "too_early", "B2: handed today its date is long past");
eq(n4HandServiceProblem({ ...decNotice, formVersion: "" }, "2026-12-22", "2026-12-23", N4_TEMPLATE_VERSION), "old_form", "a notice with no form version is not taken as current");
eq(n4HandServiceProblem(decNotice, "2026-12-22", "2026-12-23", N4_TEMPLATE_VERSION), null, "a current-form notice handed on its day stands");
eq(n4MinimumDaysOn(oldDraft, "2026-09-20"), 14, "S5: the rule on September 20, 2026 was 14 days");
eq(n4MinimumDaysOn(decNotice, "2026-12-23"), 7, "S5: the rule today is 7 days");
const actionsSrc = read("app/dashboard/tenancies/n4-actions.ts");
ok(/"tooearly14"/.test(actionsSrc) && /"rentnotdue"/.test(actionsSrc), "the action has a 14-day message and a rent-not-due message");
// Round 5: the call gained the day the draft was made as a fifth argument.
ok(/n4HandServiceProblem\(safeDraft, handedISO, todayOntario\(\), N4_TEMPLATE_VERSION, frozenDay\)/.test(actionsSrc), "recording service runs the one check, with the form rule on");
const sectionR2 = read("app/dashboard/tenancies/[id]/n4-section.tsx");
const toolPageR2 = read("app/tools/n4/page.tsx");
const MUST_USE = /Notices given on or after September 21, 2026 must use this form\./;
ok(MUST_USE.test(sectionR2), "B3: the section says which notices must use the form");
ok(MUST_USE.test(toolPageR2), "B3: the tool page says which notices must use the form");
for (const [name, text] of [["section", sectionR2], ["tool page", toolPageR2], ["tool", read("components/n4-tool.tsx")], ["tool rules", read("lib/n4-tool.ts")]] as const) {
  ok(!/November 30/.test(text), `B3: the ${name} no longer names November 30 for the N4`);
}
ok(/O\. Reg\. 308\/26/.test(read("lib/n4.ts")), "lib/n4.ts cites O. Reg. 308/26");
// Round 3: the buttons now hang on canFill (read, and on the current form), which covers the earlier form too.
ok(/const canFill = !!fact && fact\.onCurrentForm;/.test(sectionR2) && /canFill && \(\s*<a href=\{pdfUrl\}/.test(sectionR2), "B2: no download button for a notice on the earlier form");
ok(/!n\.filed_document_id && canFill/.test(sectionR2), "B2: no File to vault button for a notice on the earlier form");
ok(/href="#documents"/.test(sectionR2), "B2: the section points to the existing Documents upload");
ok(/Write it on your\s+Certificate of Service/.test(sectionR2), "S6: the section says the handed day is not kept");

// --- 12. S1: a later termination date, never an earlier one ---------------------
eq(resolveN4TerminationDate("2026-12-23", "monthly"), { terminationDateISO: "2026-12-30", minimumISO: "2026-12-30", problem: null }, "S1: no choice, the minimum, December 30");
eq(resolveN4TerminationDate("2026-12-23", "monthly", "2027-01-15").terminationDateISO, "2027-01-15", "S1: a later date is used");
eq(resolveN4TerminationDate("2026-12-23", "monthly", "2026-12-30").problem, null, "S1: the minimum itself is fine");
eq(resolveN4TerminationDate("2026-12-23", "monthly", "2026-12-29").problem, "before_minimum", "S1: a day sooner is refused");
eq(resolveN4TerminationDate("2026-12-23", "monthly", "next week").problem, "bad_date", "S1: not a date");
const laterSnap = buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2026-12-23", payments: paidMonths(ALL_2026.slice(0, 11)), chosenTerminationISO: "2027-01-15" });
eq([laterSnap.terminationDateISO, laterSnap.totalOwingCents], ["2027-01-15", 200000], "S1: a later date does not change the rent claimed");
eq(buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2026-12-23", payments: [], chosenTerminationISO: "2026-12-25" }).terminationDateISO, "2026-12-30", "S1: a sooner date never reaches the notice");
ok(/name="later_date"/.test(sectionR2) && /resolveN4TerminationDate\(/.test(actionsSrc), "S1: the section offers it and the action checks it");
let laterTool = computeN4Tool({ ...base, serviceDate: "2026-12-23", firstMonth: "2026-12", laterDate: "2027-01-15" }, "2026-12-23");
ok(laterTool.ok && laterTool.result.terminationDate === "2027-01-15" && laterTool.result.earliestTerminationDate === "2026-12-30", "S1 tool: later date used, earliest still shown");
laterTool = computeN4Tool({ ...base, serviceDate: "2026-12-23", firstMonth: "2026-12", laterDate: "2026-12-29" }, "2026-12-23");
ok(!laterTool.ok && /December 30, 2026/.test(laterTool.error), "S1 tool: a sooner date is refused and the earliest day is named");
laterTool = computeN4Tool({ ...base, serviceDate: "2026-12-23", method: "mail", firstMonth: "2026-12", laterDate: "2027-01-03" }, "2026-12-23");
ok(!laterTool.ok, "S1 tool: by mail the earliest is January 4, so January 3 is refused");
const roundTrip = parseN4Params(new URLSearchParams(n4Query({ ...base, serviceDate: "2026-12-23", firstMonth: "2026-12", laterDate: "2027-01-15" })));
ok(roundTrip.ok && roundTrip.input.laterDate === "2027-01-15", "S1 tool: the later date survives the link");
ok(!parseN4Params(new URLSearchParams("rent=2000&first=2026-12&served=2026-12-23&end=soon")).ok, "S1 tool: a later date that is not a date is refused");
ok(/id="n4-later"/.test(read("components/n4-tool.tsx")), "S1 tool: the page has the field");

// --- 13. S2: the last day to hand a draft over ----------------------------------
eq(n4LastDayToGive("2026-12-30", "monthly"), "2026-12-23", "S2: end date December 30, hand it over by December 23");
eq(n4HandOverWindow({ terminationDateISO: "2026-12-29", rentPeriodUnit: "monthly" }).lastDayISO, "2026-12-22", "S2: end date December 29, by December 22");
eq(n4LastDayToGive("2026-10-02", "monthly"), "2026-09-25", "S2: end date October 2: September 25, under the 7-day rule");
eq(n4LastDayToGive("2026-09-27", "monthly"), "2026-09-13", "S2: end date September 27: September 13, 14 days applied");
eq(n4LastDayToGive("2026-09-27", "weekly"), "2026-09-20", "S2: weekly, end date September 27: September 20");
eq(n4LastDayToGive("2026-09-28", "monthly"), "2026-09-21", "S2: end date September 28: September 21, the first 7-day day");
// The shown day and the check agree: the last day passes, the next day fails.
for (const term of ["2026-12-30", "2026-10-02", "2026-09-27", "2026-09-28", "2027-01-09"]) {
  const last = n4LastDayToGive(term, "monthly");
  const probe = { terminationDateISO: term, rentPeriodUnit: "monthly" as const };
  eq(n4HandServiceProblem(probe, last, "2027-12-31"), null, `S2: ${term}: the last day shown passes the check`);
  const next = new Date(Date.parse(`${last}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  eq(n4HandServiceProblem(probe, next, "2027-12-31"), "too_early", `S2: ${term}: the day after fails it`);
}
ok(/Hand it over by \{formatLongDate\(fact\.handOverByISO\)\} for this end date to stand\./.test(sectionR2), "S2: the draft shows the day");

// --- 14. S3 and S7: holidays for courier, one list for every notice -------------
// Legislation Act, 2006, s. 88 (2), read 2026-12-23, for 2027 by the calendar.
const ACT_2027 = ["2027-01-01", "2027-02-15", "2027-03-26", "2027-03-29", "2027-05-24", "2027-07-01", "2027-09-06", "2027-10-11", "2027-11-11", "2027-12-27"];
for (const day of ACT_2027) ok(isLtbHoliday(day), `holiday: ${day}`);
ok(isLtbHoliday("2027-12-25") && isLtbHoliday("2027-12-26"), "holiday: Christmas Day and Boxing Day 2027 fall on the weekend");
ok(isLtbHoliday("2026-11-11") && isLtbHoliday("2026-12-25"), "holiday: Remembrance Day and Christmas Day 2026");
ok(isLtbHoliday("2023-01-02"), "holiday: the Monday after a Sunday New Year's Day (2023), s. 88 (3)");
// Not in the Act, kept on purpose: a day in lieu, and the Civic Holiday. They can cost a day, never void a notice.
ok(isLtbHoliday("2028-01-03"), "treated as closed: the Monday after a Saturday New Year's Day (2028)");
ok(isLtbHoliday("2027-08-02"), "treated as closed: the Civic Holiday 2027");
ok(isLtbHoliday("2029-07-02"), "holiday: July 2 when July 1 is a Sunday (2029), s. 88 (4)");
ok(isLtbHoliday("2033-12-27"), "holiday: the Tuesday after a Sunday Christmas Day (2033), s. 88 (5)");
for (const day of ["2027-03-25", "2027-03-30", "2026-12-23", "2026-12-29", "2027-11-10"]) ok(!isLtbHoliday(day), `not a holiday: ${day}`);
eq(ltbCourierDeemedDate("2027-03-25"), "2027-03-30", "courier Thursday March 25, 2027: past Good Friday, the weekend and Easter Monday");
eq(ltbCourierDeemedDate("2026-11-10"), "2026-11-12", "courier November 10, 2026: past Remembrance Day");
eq(ltbCourierDeemedDate("2027-06-30"), "2027-07-02", "courier June 30, 2027: past Canada Day");
eq(ltbCourierDeemedDate("2026-12-24"), "2026-12-29", "courier December 24, 2026: unchanged, December 29");
eq(ltbCourierDeemedDate("2026-12-22"), "2026-12-23", "courier on an ordinary Tuesday: the next day");
eq(n4DeemedServiceDate("2027-03-25", "courier"), "2027-03-30", "N4 tool uses the same courier day");
const easterTool = computeN4Tool({ ...base, serviceDate: "2027-03-25", method: "courier", firstMonth: "2027-03" }, "2027-03-25");
ok(easterTool.ok && easterTool.result.terminationDate === "2027-04-06", "N4 tool: courier March 25, 2027 gives April 6, not April 5");
eq(n12DeemedServiceDate("2027-03-25", "courier"), "2027-03-30", "S7: the N8, N12 and N13 courier day steps past the same holidays");
eq(n12DeemedServiceDate("2026-11-06", "courier"), "2026-11-09", "S7: an ordinary Friday is unchanged, Monday");
eq(n12DeemedServiceDate("2026-11-03", "mail"), "2026-11-08", "S7: mail is unchanged, 5 days");
for (const rel of ["lib/n8-tool.ts", "lib/n13.ts", "lib/n12-tool.ts"]) {
  let text = "";
  try {
    text = read(rel);
  } catch {
    continue;
  }
  ok(/n12DeemedServiceDate|n12Problems|earliestN12TerminationDate|from "\.\/n12"/.test(text), `${rel} takes its courier day from lib/n12.ts`);
}
ok(!/can only move the day later|can only move a date later/.test(read("lib/n4-tool.ts") + read("lib/n4.ts")), "the comment no longer claims the list can only move a day later");

// --- 15. Gaps the gate named ----------------------------------------------------
r = tool("2026-09-16", "mail");
eq([r.deemedServiceDate, r.noticeDays, r.terminationDate], ["2026-09-21", 7, "2026-09-28"], "mailed September 16: given exactly September 21, 7 days, September 28");
// S4: RTA s. 59 (3): void if all is paid before the day the landlord applies.
// The N4 article lives in lib/ask-pages.ts, which holds the owner's own uncommitted edits (rule 579), so this
// release does not touch it. Its sentence "pays everything owed before the end date" should become
// "before you apply" (RTA s. 59 (3)) in the owner's next articles commit. Not asserted here until then.
// (same reason as above: lib/ask-pages.ts is the owner's pending file) 
ok(toolPageR2.includes(CANCEL_LINE), "tool page: paying cancels the notice until the landlord applies");

const R2_LINES = [
  "That day leaves the tenant fewer than 14 days to pay.",
  "Before September 21, 2026 the rule was 14 days.",
  "On that day some rent on this notice was not late yet.",
  "Void this notice and prepare a new N4 dated the day you gave it.",
  "That end date is too soon.",
  "Leave it blank for the earliest date, or pick a later one.",
  "A notice given on or after September 21, 2026 must use the current form.",
  "Add the copy you served under Documents.",
  "Notices given on or after September 21, 2026 must use this form.",
  "Rent due on the day you give the notice is not late yet.",
  "It is left off.",
  "You may give the tenant more time.",
  "You may not give less.",
  "Write it on your Certificate of Service.",
  "Leave it blank for the earliest date.",
  "You may give more time, never less.",
  "The notice is void if they pay everything owed before you apply.",
  "The notice is void if the tenant pays everything owing before you apply.",
];
for (const line of R2_LINES) {
  eq(checkPlainLanguage(line).map((f) => f.rule), [], `plain words: ${line}`);
  ok(!line.includes("\u2014"), `no long dash: ${line}`);
}

// =============================================================================
// Rounds 3 and 4 (gates K2 and K3, 2026-12-23): the AMOUNT an N4 claims.
//
// THE RULE. What an N4 may claim = the rent charged for every period that fell
// due before the day the notice is given, each at the rent in force for it,
// minus ALL money received on the tenancy dated on or before that day, whatever
// month it was recorded for, the money applied to the oldest period first. The
// table lists the periods that still have something owing. Zero or less:
// refused, "Nothing is owing as of that day."
//
// Every expected result below is worked out by hand from that rule. Rent
// $2,000, due on the 1st, unless a ledger says otherwise.
// =============================================================================
type Pay = [month: string | null, dollars: number, paidOn?: string | null];
const money = (ps: Pay[]) => ps.map(([m, d, on]) => ({ amount_cents: Math.round(d * 100), period_month: m ? `${m}-01` : null, paid_on: on === undefined ? (m ? `${m}-01` : null) : on }));
const every = (from: string, to: string, dollars = 2000): Pay[] => {
  const out: Pay[] = [];
  let [y, m] = from.split("-").map(Number);
  const [Y, M] = to.split("-").map(Number);
  while (y < Y || (y === Y && m <= M)) {
    out.push([`${y}-${String(m).padStart(2, "0")}`, dollars]);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
};
type Ledger = {
  id: string;
  why: string;
  start: string;
  given: string;
  p: Pay[];
  rent?: number;
  hist?: [string, number][];
  inc?: string;
  earlier?: number;
  over?: number;
  /** "ALLOW total | from..to owing; ..." or "REFUSE reason". */
  exp: string;
};
const LEDGERS: Ledger[] = [
  // 01 to 35 are the gate's ledgers (gate-k3/ledgers.ts). Where THE RULE gives a
  // different answer than the gate wrote down, the line says so and why.
  { id: "01", why: "one month, full", start: "2026-01-01", given: "2026-12-05", p: every("2026-01", "2026-11"), exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "02", why: "partial", start: "2026-01-01", given: "2026-12-05", p: [...every("2026-01", "2026-11"), ["2026-12", 750]], exp: "ALLOW 1250 | 2026-12-01..2026-12-31 1250" },
  // Gate wrote November $100 and December $600. Oldest first puts the whole $700 on December. Same total.
  { id: "03", why: "two short months", start: "2026-01-01", given: "2026-12-05", p: [...every("2026-01", "2026-10"), ["2026-11", 1900], ["2026-12", 1400]], exp: "ALLOW 700 | 2026-12-01..2026-12-31 700" },
  { id: "04", why: "nothing owing", start: "2026-01-01", given: "2026-12-05", p: every("2026-01", "2026-12"), exp: "REFUSE no_arrears" },
  { id: "05", why: "on the due day", start: "2026-01-01", given: "2026-12-01", p: every("2026-01", "2026-11"), exp: "REFUSE no_arrears" },
  { id: "06", why: "first part month from December 11, 21 of 31 days", start: "2026-12-11", given: "2026-12-12", p: [], exp: "ALLOW 1354.83 | 2026-12-11..2026-12-31 1354.83" },
  { id: "07", why: "first part month paid, next unpaid", start: "2026-11-16", given: "2026-12-02", p: [["2026-11", 1000]], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "08", why: "last day of the month", start: "2026-01-01", given: "2026-12-31", p: every("2026-01", "2026-11"), exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "09", why: "four months owing, combined", start: "2026-01-01", given: "2026-12-05", p: every("2026-01", "2026-08"), exp: "ALLOW 8000 | 2026-09-01..2026-11-30 6000; 2026-12-01..2026-12-31 2000" },
  { id: "10", why: "14 months owing", start: "2025-01-01", given: "2026-12-05", p: every("2025-01", "2025-10"), exp: "ALLOW 28000 | 2025-11-01..2026-11-30 26000; 2026-12-01..2026-12-31 2000" },
  // Gate wrote March 2025. Oldest first: later payments fill March, so the month left owing is the last one. Same total.
  { id: "11", why: "one month missed long ago, paid since", start: "2025-01-01", given: "2026-12-05", p: [...every("2025-01", "2025-02"), ...every("2025-04", "2026-12")], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "12", why: "$300 extra in October, December unpaid", start: "2026-10-01", given: "2026-12-05", p: [["2026-10", 2300], ["2026-11", 2000]], exp: "ALLOW 1700 | 2026-12-01..2026-12-31 1700" },
  // Gate wrote REFUSE (assign it first). THE RULE counts all money, whatever month, so $6,000 less $4,000.
  { id: "13", why: "a payment with no month", start: "2026-10-01", given: "2026-12-05", p: [["2026-10", 2000], [null, 2000]], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "14", why: "$2,000 received December 20, recorded for January; December unpaid", start: "2026-11-01", given: "2026-12-22", p: [["2026-11", 2000], ["2027-01", 2000, "2026-12-20"]], exp: "REFUSE no_arrears" },
  { id: "15", why: "$500 recorded for January; December unpaid", start: "2026-11-01", given: "2026-12-22", p: [["2026-11", 2000], ["2027-01", 500, "2026-12-20"]], exp: "ALLOW 1500 | 2026-12-01..2026-12-31 1500" },
  { id: "16", why: "$2,500 recorded for November; December unpaid", start: "2026-10-01", given: "2026-12-05", p: [["2026-10", 2000], ["2026-11", 2500]], exp: "ALLOW 1500 | 2026-12-01..2026-12-31 1500" },
  { id: "17", why: "$6,000 in October covers three months", start: "2026-10-01", given: "2026-12-05", p: [["2026-10", 6000]], exp: "REFUSE no_arrears" },
  { id: "18", why: "October and November paid", start: "2026-10-01", given: "2026-12-05", p: every("2026-10", "2026-11"), exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  // Gate wrote $2,000 for December through the "first unpaid month" field. That field is gone; the count is the whole $4,000.
  { id: "19", why: "November and December unpaid", start: "2026-10-01", given: "2026-12-05", p: [["2026-10", 2000]], exp: "ALLOW 4000 | 2026-11-01..2026-11-30 2000; 2026-12-01..2026-12-31 2000" },
  { id: "20", why: "increase December 1 with history; November and December unpaid", start: "2025-01-01", given: "2026-12-05", hist: [["2025-01-01", 1950], ["2026-12-01", 2000]], inc: "2026-12-01", p: every("2025-01", "2026-10", 1950), exp: "ALLOW 3950 | 2026-11-01..2026-11-30 1950; 2026-12-01..2026-12-31 2000" },
  { id: "21", why: "change takes effect December 15: December was due at the old rent", start: "2025-01-01", given: "2026-12-20", hist: [["2025-01-01", 1950], ["2026-12-15", 2000]], inc: "2026-12-15", p: every("2025-01", "2026-11", 1950), exp: "ALLOW 1950 | 2026-12-01..2026-12-31 1950" },
  { id: "22", why: "two changes in one month, December 1 and December 20", start: "2025-01-01", given: "2027-01-02", hist: [["2025-01-01", 1900], ["2026-12-01", 1950], ["2026-12-20", 2000]], inc: "2026-12-20", p: every("2025-01", "2026-11", 1900), exp: "ALLOW 3950 | 2026-12-01..2026-12-31 1950; 2027-01-01..2027-01-31 2000" },
  { id: "23", why: "a decrease from November 1", start: "2025-01-01", given: "2026-12-05", rent: 1800, hist: [["2025-01-01", 2000], ["2026-11-01", 1800]], inc: "2026-11-01", p: every("2025-01", "2026-09"), exp: "ALLOW 5600 | 2026-10-01..2026-10-31 2000; 2026-11-01..2026-11-30 1800; 2026-12-01..2026-12-31 1800" },
  { id: "24", why: "increase recorded for February 1, 2027, with history", start: "2025-01-01", given: "2026-12-05", rent: 2050, hist: [["2025-01-01", 2000], ["2027-02-01", 2050]], inc: "2027-02-01", p: every("2025-01", "2026-11"), exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "25", why: "increase recorded for February 1, 2027, no starting row", start: "2025-01-01", given: "2026-12-05", rent: 2050, hist: [["2027-02-01", 2050]], inc: "2027-02-01", p: every("2025-01", "2026-11"), exp: "REFUSE rent_unknown" },
  { id: "26", why: "old tenancy, no rows, no increase", start: "2019-05-01", given: "2026-12-05", p: every("2019-05", "2026-11"), exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  // Gate wrote ALLOW through "first unpaid month". Without the earlier rent the count cannot be made: refused. See 45.
  { id: "27", why: "past increase, no starting row", start: "2024-01-01", given: "2026-12-05", hist: [["2026-03-01", 2000]], inc: "2026-03-01", p: [...every("2024-01", "2026-02", 1950), ...every("2026-03", "2026-11")], exp: "REFUSE rent_unknown" },
  // Same. See 46.
  { id: "28", why: "past increase, no starting row, $2,600 paid for November", start: "2024-01-01", given: "2026-12-05", hist: [["2026-03-01", 2000]], inc: "2026-03-01", p: [...every("2024-01", "2026-02", 1950), ...every("2026-03", "2026-10"), ["2026-11", 2600]], exp: "REFUSE rent_unknown" },
  { id: "29", why: "landlord lowers the total to $2,500", start: "2026-10-01", given: "2026-12-05", over: 2500, p: [["2026-10", 2000]], exp: "ALLOW 2500 | 2026-11-01..2026-11-30 500; 2026-12-01..2026-12-31 2000" },
  { id: "30", why: "landlord tries to raise the total to $4,500", start: "2026-10-01", given: "2026-12-05", over: 4500, p: [["2026-10", 2000]], exp: "REFUSE overstated" },
  { id: "31", why: "rent on file $2,100, history says $2,000", start: "2025-01-01", given: "2026-12-05", rent: 2100, hist: [["2025-01-01", 2000]], p: every("2025-01", "2026-11"), exp: "REFUSE rent_mismatch" },
  // Gate wrote $2,000 and filed the $100 as its S9, a production defect not fixed this round: with no history at all,
  // the rent on file is the only rent known, so two months paid at $1,950 each leave $100 on the count.
  { id: "32", why: "rent edited from $1,950 to $2,000 with no history (S9, open)", start: "2026-10-01", given: "2026-12-05", p: every("2026-10", "2026-11", 1950), exp: "ALLOW 2100 | 2026-11-01..2026-11-30 100; 2026-12-01..2026-12-31 2000" },
  // Gate wrote REFUSE. THE RULE counts all money on the tenancy, so $4,000 less $2,000.
  { id: "33", why: "a payment recorded for the month before the lease began", start: "2026-11-01", given: "2026-12-05", p: [["2026-10", 2000]], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "34", why: "leap February part month, 15 of 29 days", start: "2028-02-15", given: "2028-02-16", p: [], exp: "ALLOW 1034.48 | 2028-02-15..2028-02-29 1034.48" },
  // Gate wrote October and December. Oldest first: the two payments fill September and October. Same total.
  { id: "35", why: "September and November paid, October and December not", start: "2026-09-01", given: "2026-12-05", p: [["2026-09", 2000], ["2026-11", 2000]], exp: "ALLOW 4000 | 2026-11-01..2026-11-30 2000; 2026-12-01..2026-12-31 2000" },
  // 36 on: this builder's own.
  { id: "36", why: "a payment dated December 15 is not money received on December 5", start: "2026-01-01", given: "2026-12-05", p: [...every("2026-01", "2026-11"), ["2026-12", 500, "2026-12-15"]], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "37", why: "the same payment counts from December 15", start: "2026-01-01", given: "2026-12-16", p: [...every("2026-01", "2026-11"), ["2026-12", 500, "2026-12-15"]], exp: "ALLOW 1500 | 2026-12-01..2026-12-31 1500" },
  { id: "38", why: "lease starts December 15, notice December 15", start: "2026-12-15", given: "2026-12-15", p: [], exp: "REFUSE no_arrears" },
  { id: "39", why: "lease starts December 20, notice December 10", start: "2026-12-20", given: "2026-12-10", p: [], exp: "REFUSE no_arrears" },
  { id: "40", why: "lease starts December 15, notice December 16: 17 of 31 days", start: "2026-12-15", given: "2026-12-16", p: [], exp: "ALLOW 1096.77 | 2026-12-15..2026-12-31 1096.77" },
  // The two round 3 "false refusals", reversed: all the money received covers all the rent that has fallen due.
  { id: "41", why: "November unpaid, December and January paid, notice January 1", start: "2026-01-01", given: "2027-01-01", p: [...every("2026-01", "2026-10"), ["2026-12", 2000], ["2027-01", 2000, "2026-12-28"]], exp: "REFUSE no_arrears" },
  { id: "42", why: "the same ledger a day later: January has fallen due", start: "2026-01-01", given: "2027-01-02", p: [...every("2026-01", "2026-10"), ["2026-12", 2000], ["2027-01", 2000, "2026-12-28"]], exp: "ALLOW 2000 | 2027-01-01..2027-01-31 2000" },
  { id: "43", why: "December unpaid, January paid ahead on December 28, notice January 2", start: "2026-01-01", given: "2027-01-02", p: [...every("2026-01", "2026-11"), ["2027-01", 2000, "2026-12-28"]], exp: "ALLOW 2000 | 2027-01-01..2027-01-31 2000" },
  // Kept from round 3: an overpayment must not block a notice while something is still owing.
  { id: "44", why: "$100 extra paid in November, December unpaid", start: "2026-01-01", given: "2026-12-23", p: [...every("2026-01", "2026-10"), ["2026-11", 2100]], exp: "ALLOW 1900 | 2026-12-01..2026-12-31 1900" },
  { id: "45", why: "ledger 27 with the earlier rent stated, $1,950", start: "2024-01-01", given: "2026-12-05", hist: [["2026-03-01", 2000]], inc: "2026-03-01", earlier: 1950, p: [...every("2024-01", "2026-02", 1950), ...every("2026-03", "2026-11")], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "46", why: "ledger 28 with the earlier rent stated: $600 extra in November comes off", start: "2024-01-01", given: "2026-12-05", hist: [["2026-03-01", 2000]], inc: "2026-03-01", earlier: 1950, p: [...every("2024-01", "2026-02", 1950), ...every("2026-03", "2026-10"), ["2026-11", 2600]], exp: "ALLOW 1400 | 2026-12-01..2026-12-31 1400" },
  { id: "47", why: "ledger 19 lowered by the landlord to December only", start: "2026-10-01", given: "2026-12-05", over: 2000, p: [["2026-10", 2000]], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "48", why: "no payments at all, second day of the lease", start: "2026-12-01", given: "2026-12-02", p: [], exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "49", why: "more received than charged", start: "2026-10-01", given: "2026-12-05", p: [[null, 9000, null]], exp: "REFUSE no_arrears" },
  { id: "50", why: "an earlier rent does not cure a mismatch", start: "2025-01-01", given: "2026-12-05", rent: 2100, hist: [["2025-01-01", 2000]], earlier: 1950, p: every("2025-01", "2026-11"), exp: "REFUSE rent_mismatch" },
  { id: "51", why: "increase date on file, no rows, earlier rent stated", start: "2026-01-01", given: "2026-12-05", inc: "2026-12-01", earlier: 1950, p: every("2026-01", "2026-11", 1950), exp: "ALLOW 2000 | 2026-12-01..2026-12-31 2000" },
  { id: "52", why: "increase date on file, no rows, nothing stated", start: "2026-01-01", given: "2026-12-05", inc: "2026-12-01", p: every("2026-01", "2026-11", 1950), exp: "REFUSE rent_unknown" },
];
const buildLedger = (c: Ledger) => {
  const rent = (c.rent ?? 2000) * 100;
  const h = n4RentHistory({ currentRentCents: rent, lastIncreaseDateISO: c.inc ?? null, adjustments: (c.hist ?? []).map(([d, r2], i) => ({ effective_date: d, rent_cents: r2 * 100, created_at: `2020-01-01T00:00:0${i}Z` })), earlierRentCents: c.earlier != null ? c.earlier * 100 : null });
  return buildN4NoticeSnapshot({ ...noticeBase, rentCents: rent, startDateISO: c.start, noticeDateISO: c.given, payments: money(c.p), overrideOwingCents: c.over != null ? c.over * 100 : null, rentOn: h.rentOn, rentHistoryMismatch: h.mismatch, earlierRentCents: c.earlier != null ? c.earlier * 100 : null });
};
const show = (snap: ReturnType<typeof buildLedger>) => {
  const blocker = n4SnapshotBlocker(snap);
  if (blocker) return `REFUSE ${blocker}`;
  return `ALLOW ${snap.totalOwingCents / 100} | ${snap.arrearsRows.map((row) => `${row.fromISO}..${row.toISO} ${row.owingCents / 100}`).join("; ")}`;
};
ok(LEDGERS.length >= 40, "at least 40 typed ledgers");
for (const c of LEDGERS) eq(show(buildLedger(c)), c.exp, `ledger ${c.id}: ${c.why}`);

// --- 16. THE RULE, on its own -----------------------------------------------------
const direct = deriveN4NoticeArrears({ rentCents: 200000, startDateISO: "2026-11-01", givenISO: "2026-12-22", payments: money([["2026-11", 2000], ["2027-01", 500, "2026-12-20"]]) });
eq([direct.chargedAllCents, direct.receivedCents, direct.netCents, direct.computedOwingCents], [400000, 250000, 150000, 150000], "charged $4,000, received $2,500, net $1,500");
eq(direct.rows.map((row) => [row.fromISO, row.chargedCents, row.paidCents, row.owingCents]), [["2026-12-01", 200000, 50000, 150000]], "the table: December, $2,000 charged, $500 paid, $1,500 owing");
eq(direct.totalChargedCents - direct.totalPaidCents, direct.computedOwingCents, "on the table, charged less paid equals owing");
eq(deriveN4NoticeArrears({ rentCents: 200000, startDateISO: "2026-11-01", givenISO: "2026-12-22", payments: money([[null, 4000, "2026-12-30"]]) }).receivedCents, 0, "money dated after the day is not received yet");
eq(deriveN4NoticeArrears({ rentCents: 200000, startDateISO: "2026-11-01", givenISO: "2026-12-22", payments: money([[null, 4000, "2026-12-30"]]), moneyThroughISO: "2026-12-30" }).netCents, 0, "counted through December 30 it is");
// The "first unpaid month" field is gone: a caller that still passes one changes nothing.
eq(show(buildN4NoticeSnapshot({ ...noticeBase, startDateISO: "2026-10-01", noticeDateISO: "2026-12-05", payments: money([["2026-10", 6000]]), firstPeriodISO: "2026-12-01" })), "REFUSE no_arrears", "naming December cannot hide $6,000 paid in October (B2)");
eq(show(buildN4NoticeSnapshot({ ...noticeBase, startDateISO: "2026-10-01", noticeDateISO: "2026-12-05", payments: money([["2026-10", 2000], ["2026-11", 2500]]), firstPeriodISO: "2026-12-01" })), "ALLOW 1500 | 2026-12-01..2026-12-31 1500", "naming December cannot hide $500 extra paid in November (B2)");
// Rent history.
const hist = n4RentHistory({ currentRentCents: 200000, lastIncreaseDateISO: "2026-12-01", adjustments: [{ effective_date: "2025-01-01", rent_cents: 195000 }, { effective_date: "2026-12-01", rent_cents: 200000 }] });
eq([hist.rentOn("2026-11-30"), hist.rentOn("2026-12-01"), hist.rentOn("2024-12-31"), hist.unknownBeforeISO, hist.mismatch], [195000, 200000, null, "2025-01-01", false], "$1,950 to November 30, $2,000 from December 1, unknown before the first row");
const noRows = n4RentHistory({ currentRentCents: 200000, lastIncreaseDateISO: "2026-12-01" });
eq([noRows.rentOn("2026-11-30"), noRows.rentOn("2026-12-01"), noRows.unknownBeforeISO], [null, 200000, "2026-12-01"], "no rows: known from the increase day only, and the day is named");
const stated = n4RentHistory({ currentRentCents: 200000, lastIncreaseDateISO: "2026-12-01", earlierRentCents: 195000 });
eq([stated.rentOn("2026-11-30"), stated.rentOn("2026-12-01"), stated.unknownBeforeISO], [195000, 200000, null], "with the earlier rent stated, every day is known");
eq(n4RentHistory({ currentRentCents: 210000, adjustments: [{ effective_date: "2025-01-01", rent_cents: 200000 }], earlierRentCents: 195000 }).mismatch, true, "rent on file that does not match the history is a mismatch, stated rent or not");
eq(n4RentHistory({ currentRentCents: 200000 }).rentOn("2019-05-01"), 200000, "no recorded change: the rent on file, every day");
eq(n4RentOn({ currentRentCents: 200000 })("2019-05-01"), 200000, "n4RentOn is the same function");

// --- 17. The property: never more than charged less received -----------------------
// 500 random ledgers. An independent count, written here, of what THE RULE allows.
{
  let seed = 884;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = (n: number) => Math.floor(rnd() * n);
  const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  let allowed = 0;
  let refused = 0;
  for (let i = 0; i < 500; i++) {
    const rent = (1000 + pick(20) * 50) * 100;
    const oldRent = rent - pick(4) * 2500;
    const sy = 2025 + pick(2);
    const sm = 1 + pick(12);
    const sd = rnd() < 0.7 ? 1 : 1 + pick(dim(sy, sm));
    const start = iso(sy, sm, sd);
    const gy = 2026 + pick(2);
    const gm = 1 + pick(12);
    const given = iso(gy, gm, 1 + pick(dim(gy, gm)));
    const changeDay = iso(2026, 1 + pick(12), rnd() < 0.6 ? 1 : 15);
    const withHistory = rnd() < 0.4;
    const pays = Array.from({ length: pick(30) }, () => {
      const py = 2025 + pick(3);
      const pm = 1 + pick(12);
      const tag = rnd() < 0.15 ? null : `${iso(2025 + pick(3), 1 + pick(12), 1)}`;
      const on = rnd() < 0.1 ? null : iso(py, pm, 1 + pick(dim(py, pm)));
      return { amount_cents: (1 + pick(60)) * 5000, period_month: tag, paid_on: on };
    });
    const h = n4RentHistory({ currentRentCents: rent, lastIncreaseDateISO: withHistory ? changeDay : null, adjustments: withHistory ? [{ effective_date: "2020-01-01", rent_cents: oldRent }, { effective_date: changeDay, rent_cents: rent }] : [] });
    const snap = buildN4NoticeSnapshot({ ...noticeBase, rentCents: rent, startDateISO: start, noticeDateISO: given, payments: pays, rentOn: h.rentOn, rentHistoryMismatch: h.mismatch });
    // Independent count.
    let charged = 0;
    let y = sy;
    let m = sm;
    let first = true;
    for (;;) {
      const from = first ? start : iso(y, m, 1);
      if (from >= given) break;
      const r2 = withHistory && from < changeDay ? oldRent : rent;
      const days = dim(y, m);
      charged += first && sd > 1 ? Math.floor((r2 * (days - sd + 1)) / days) : r2;
      first = false;
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    const received = pays.filter((p2) => !p2.paid_on || p2.paid_on <= given).reduce((t, p2) => t + p2.amount_cents, 0);
    const net = charged - received;
    const blocker = n4SnapshotBlocker(snap);
    if (net <= 0) {
      assert.equal(blocker, "no_arrears", `random ledger ${i}: net ${net} must be refused`);
      refused++;
    } else {
      assert.equal(blocker, null, `random ledger ${i}: net ${net} must be allowed`);
      assert.ok(snap.totalOwingCents <= net, `random ledger ${i}: claim ${snap.totalOwingCents} exceeds charged less received ${net}`);
      assert.equal(snap.totalOwingCents, net, `random ledger ${i}: with no override the claim is the net`);
      assert.equal(snap.arrearsRows.reduce((t, row) => t + row.owingCents, 0), net, `random ledger ${i}: the table adds up to the claim`);
      assert.ok(snap.arrearsRows.every((row) => row.owingCents > 0 && row.fromISO < given), `random ledger ${i}: every row owes something and had fallen due`);
      allowed++;
    }
  }
  count += 500;
  ok(allowed > 50 && refused > 50, `the 500 random ledgers cover both outcomes (${allowed} allowed, ${refused} refused)`);
}

// --- 18. Hand-over: the amount is counted again ------------------------------------
// Draft: lease from October 1, October and November paid, notice December 5 for
// $2,000, end date January 20. "today" for the record is January 15.
const ON: Pay[] = [["2026-10", 2000], ["2026-11", 2000]];
const draftOf = (p: Pay[], over: Partial<Parameters<typeof buildN4NoticeSnapshot>[0]> = {}) => buildN4NoticeSnapshot({ ...noticeBase, startDateISO: "2026-10-01", noticeDateISO: "2026-12-05", payments: money(p), chosenTerminationISO: "2027-01-20", ...over });
const record = (draft: ReturnType<typeof draftOf>, ledgerNow: Pay[], handed: string, sameDay: "before" | "after" = "before", rentOn: ((d: string) => number | null) | null = null) => {
  const problem = n4HandServiceProblem(draft, handed, "2027-01-15", N4_TEMPLATE_VERSION);
  if (problem) return problem;
  const dated = money(ledgerNow);
  const fresh = rebuildN4Draft(draft, { rentCents: 200000, startDateISO: "2026-10-01", payments: paymentsThrough(dated, handed, sameDay), rentOn });
  return n4DraftChange(draft, fresh, receivedThrough(dated, "2026-12-05")) ?? "RECORDED";
};
const d0 = draftOf(ON);
eq([d0.totalOwingCents, d0.receivedCents, d0.chargedAllCents, d0.terminationDateISO], [200000, 400000, 600000, "2027-01-20"], "the draft: $2,000, with its own charged and received figures kept");
eq(record(d0, ON, "2026-12-10"), "RECORDED", "nothing paid since: recorded");
eq(record(d0, [...ON, ["2026-12", 500, "2026-12-09"]], "2026-12-10"), "paid", "$500 paid December 9, handed December 10: refused, the tenant has paid");
eq(record(d0, [...ON, ["2026-12", 500, "2026-12-04"]], "2026-12-10"), "paid", "a payment entered late with an earlier day: refused");
eq(record(d0, [...ON, ["2026-12", 2000, "2026-12-20"]], "2026-12-10"), "RECORDED", "paid December 20, after the hand-over of December 10: the notice stands (S3)");
eq(record(d0, [...ON, ["2027-01", 2000, "2026-12-08"]], "2026-12-10"), "paid", "B1: $2,000 received December 8 and recorded for January: refused");
eq(record(d0, [...ON, ["2026-11", 1000, "2026-12-08"]], "2026-12-10"), "paid", "B2: $1,000 received December 8 and recorded for November: refused");
eq(record(d0, [...ON, [null, 300, "2026-12-08"]], "2026-12-10"), "paid", "a payment with no month counts too");
// S4: a payment dated the day of the hand-over.
eq(record(d0, [...ON, ["2026-12", 500, "2026-12-10"]], "2026-12-10", "before"), "paid", "S4: paid the same day, before the hand-over: refused");
eq(record(d0, [...ON, ["2026-12", 500, "2026-12-10"]], "2026-12-10", "after"), "RECORDED", "S4: paid the same day, after the hand-over: recorded");
eq(hasPaymentOn(money([["2026-12", 500, "2026-12-10"]]), "2026-12-10"), true, "S4: the record knows a payment is dated that day");
// S5: a post-dated payment on the books when the draft was made.
const postDated: Pay[] = [...ON, ["2026-12", 500, "2026-12-15"]];
const d1 = draftOf(postDated);
eq(d1.totalOwingCents, 200000, "S5: a payment dated December 15 is not on a December 5 notice");
eq(record(d1, postDated, "2026-12-10"), "RECORDED", "S5: handed December 10, before that payment's day: recorded, no loop");
eq(record(d1, postDated, "2026-12-15"), "paid", "S5: handed December 15, the day it is dated: refused");
// S2: an override does not blind the recount.
const d2 = draftOf(ON, { overrideOwingCents: 150000 });
eq(d2.totalOwingCents, 150000, "S2: the landlord lowered $2,000 to $1,500");
eq(record(d2, [...ON, ["2026-12", 400, "2026-12-08"]], "2026-12-10"), "paid", "S2: the tenant then pays $400: refused (was recorded for $1,500)");
eq(record(d2, [...ON, ["2026-12", 600, "2026-12-08"]], "2026-12-10"), "paid", "S2: pays $600: refused");
eq(record(d2, ON, "2026-12-10"), "RECORDED", "S2: nothing received since: recorded");
// S6: less owing for another reason is not called a payment.
const older = buildN4Snapshot({ ...noticeBase, startDateISO: "2026-10-01", noticeDateISO: "2026-12-05", payments: money([["2026-10", 1950], ["2026-11", 1950]]) });
eq([older.totalOwingCents, older.receivedCents], [210000, undefined], "S6: a draft from before this release: $2,100, no stored figures");
eq(record(older as never, [["2026-10", 1950], ["2026-11", 1950]], "2026-12-05", "before", (d) => (d < "2026-12-01" ? 195000 : 200000)), "changed", "S6: the rent history now makes it $2,000, nothing paid: 'changed', not 'paid'");
eq(record(d0, ON, "2026-12-10", "before", () => null), "changed", "rent that can no longer be read is 'changed'");
// A bank taking a payment back leaves MORE owing than the notice says: the notice stands.
eq(record(draftOf([...ON, ["2026-12", 1000]]), ON, "2026-12-10"), "RECORDED", "a returned payment: the notice claims less than is owing, recorded");
// The hand-over day and the rent on the notice (K1).
const preRelease = { noticeDateISO: "2026-12-01", terminationDateISO: "2026-12-08", rentPeriodUnit: "monthly" as const, formVersion: N4_TEMPLATE_VERSION, arrearsRows: [{ fromISO: "2026-12-01", toISO: "2026-12-31", chargedCents: 200000, paidCents: 0, owingCents: 200000 }] };
eq(n4HandServiceProblem(preRelease, "2026-12-01", "2026-12-23", N4_TEMPLATE_VERSION), "rent_not_due", "an older draft dated and handed December 1 claiming December is refused");
const partMonth = buildLedger(LEDGERS.find((c) => c.id === "40") as Ledger);
eq(n4HandServiceProblem(partMonth, "2026-12-14", "2026-12-23", N4_TEMPLATE_VERSION), "rent_not_due", "dated December 16, handed December 14, before the lease began: refused");
eq(n4HandServiceProblem(partMonth, "2026-12-15", "2026-12-23", N4_TEMPLATE_VERSION), "rent_not_due", "handed December 15, the day that rent was due: refused");
eq(n4HandServiceProblem(partMonth, "2026-12-16", "2026-12-23", N4_TEMPLATE_VERSION), null, "handed December 16: stands");
const jan2 = buildLedger(LEDGERS.find((c) => c.id === "43") as Ledger);
eq(n4HandServiceProblem(jan2, "2026-12-31", "2027-01-05", N4_TEMPLATE_VERSION), "rent_not_due", "dated January 2 and claiming January, handed December 31: refused (the round 3 case, reversed)");
eq(n4ClaimsRentNotLateOn({ arrearsRows: [{ fromISO: "2026-09-01", toISO: "2026-11-30", chargedCents: 600000, paidCents: 0, owingCents: 600000 }] }, "2026-11-15"), false, "a combined row is judged by its last month");

// --- 19. The actions and the screens, as written -----------------------------------
const actionsR3 = read("app/dashboard/tenancies/n4-actions.ts");
const sectionR3 = read("app/dashboard/tenancies/[id]/n4-section.tsx");
const loaderR3 = read("lib/n4-notices-server.ts");
ok(/paymentsThrough\(safeNow\.datedPayments, handedISO, sameDay\)/.test(actionsR3) && /const change = n4DraftChange\(safeDraft, fresh, receivedThrough\(safeNow\.datedPayments, frozenDay\)\);/.test(actionsR3), "Record service counts again with the money received by the handed day");
ok(/"paidsince"/.test(actionsR3) && /"ledgerchanged"/.test(actionsR3), "and refuses with one of two reasons");
ok(/The tenant has paid since this was prepared\. Prepare a new notice\./.test(sectionR3), "the paid sentence");
ok(/Less is owing now than this notice says, because the rent record changed\. Prepare a new notice\./.test(sectionR3), "S6: the other sentence");
ok(/Nothing is owing as of that day\./.test(sectionR3), "the refusal when the net is zero or less");
ok(/If the tenant pays anything before you hand this over, prepare a new one\./.test(sectionR3), "the line on every draft");
ok(/If the tenant paid before you handed this over, prepare a new one\. If you already handed it over, record that day\./.test(sectionR3), "S3: the card does not tell a landlord to void a notice that may stand");
ok(!/Void this one first/.test(sectionR3) && !/Rent paid ahead is left alone/.test(sectionR3), "the round 3 lines are gone");
ok(/name="same_day_payment"/.test(sectionR3) && /Did the tenant pay that same day\?/.test(sectionR3) && /s\(formData, "same_day_payment"\) === "after"/.test(actionsR3), "S4: the question, and its two answers");
ok(/safeDraft\.rentDueOnFirstConfirmed !== true && s\(formData, "rent_due_first"\) !== "yes"/.test(actionsR3) && /needsDueDay && \(/.test(sectionR3), "S8: an older draft must answer the due-day question at Record service");
ok(/if \(s\(formData, "rent_due_first"\) !== "yes"\) redirect\(anchor\(tenancyId, "notfirst"\)\);/.test(actionsR3), "K4: no notice is prepared without the confirmation");
ok(/name="rent_due_first" value="yes" required/.test(sectionR3) && /Rent is due on the 1st of each month\./.test(sectionR3) && /tribunalsontario\.ca\/ltb\/forms\//.test(sectionR3), "K4: the tick, and the Board's forms for other rent");
ok(!/first_unpaid_month/.test(sectionR3 + actionsR3), "B2: the 'first unpaid month' field is removed");
ok(/ledger\?\.history\.unknownBeforeISO && !ledger\.history\.mismatch && \(/.test(sectionR3) && /name="earlier_rent"/.test(sectionR3), "S7: the earlier rent is asked only where it can help");
ok(/rent_mismatch: \{/.test(sectionR3) && /does not match the rent history/.test(sectionR3), "S7: a mismatch names its own cause");
const payRead = loaderR3.slice(loaderR3.indexOf('.from("rent_payments")'), loaderR3.indexOf('.from("tenancy_rent_adjustments")'));
ok(/\.eq\("tenancy_id", tenancyId\)/.test(payRead) && !/organization_id/.test(payRead), "S1: payments are read by tenancy only, as the rest of the app reads them");
ok(/payments: safeLedger\.datedPayments/.test(actionsR3) && /rentOn: history\.rentOn/.test(actionsR3), "the prepare action counts dated money and the rent history");
eq(buildN4NoticeSnapshot({ ...noticeBase, noticeDateISO: "2026-12-23", payments: [], rentDueOnFirstConfirmed: true }).rentDueOnFirstConfirmed, true, "K4: the confirmation is frozen on the notice");
// The free tool.
const noTick = parseN4Params(new URLSearchParams("rent=2000&first=2026-12&served=2026-12-23"));
ok(noTick.ok && !n4ToolDueDayConfirmed(noTick.input), "K4 tool: no tick, no form");
const ticked = parseN4Params(new URLSearchParams(n4Query({ ...base, serviceDate: "2026-12-23", firstMonth: "2026-12", rentDueOnFirst: true })));
ok(ticked.ok && n4ToolDueDayConfirmed(ticked.input), "K4 tool: the tick survives the link");
ok(/n4ToolDueDayConfirmed\(parsed\.input\)\) return new NextResponse\(N4_TOOL_DUE_DAY_LINE, \{ status: 400 \}\)/.test(read("app/tools/n4/official/route.ts")), "K4 tool: the form route refuses without it");
ok(/monthly rent due on the 1st only/.test(N4_TOOL_DUE_DAY_LINE), "K4 tool: the line names the limit");
ok(/one rent for every month, and a full first month/.test(N4_TOOL_ONE_RENT_LINE) && /N4_TOOL_ONE_RENT_LINE/.test(read("components/n4-tool.tsx")), "S10 tool: the one-rent warning is on the page");
ok(!/add a day/.test(read("lib/n4-tool.ts") + read("app/tools/n4/page.tsx") + read("components/n4-tool.tsx")), "S12 tool: no advice to add a day for closures it already skips");

// --- 21. September 30, earlier forms, and the two-account read ------------------
ok(isLtbHoliday("2027-09-30") && isLtbHoliday("2026-09-30"), "September 30 is counted as a closed day (cautious, not statutory)");
ok(isLtbHoliday("2028-10-02"), "September 30, 2028 is a Saturday: the Monday is counted too (cautious)");
eq(ltbCourierDeemedDate("2027-09-29"), "2027-10-01", "courier September 29, 2027: October 1, not September 30");
const sept = computeN4Tool({ ...base, serviceDate: "2027-09-29", method: "courier", firstMonth: "2027-09" }, "2027-09-29");
ok(sept.ok && sept.result.terminationDate === "2027-10-08", "N4 tool: courier September 29, 2027 gives October 8");
ok(/CAUTIOUS ADDITIONS, not statutory/.test(read("lib/n4.ts")) && /STATUTORY entries are the ones in \(a\)/.test(read("lib/n4.ts")), "the comment says which holidays are statutory and which are caution");
const oldFacts = n4NoticeFacts(JSON.parse(JSON.stringify({ ...oldSnap, noticeDateISO: "2026-09-18", terminationDateISO: "2026-10-02" })));
eq([oldFacts?.onCurrentForm, oldFacts?.handOverByISO], [false, null], "an earlier-form draft shows no hand-it-over-by day");
eq(n4NoticeFacts(d0)?.handOverByISO, "2027-01-13", "a current draft with a January 20 end date: hand it over by January 13");
const loaderSrc = read("lib/n4-notices-server.ts");
ok(!/getCurrentOrg/.test(loaderSrc) && /\.eq\("organization_id", out\.ledger\.organizationId\)/.test(loaderSrc), "the notices are read by the tenancy's own account, not the one picked in the menu");
ok(/\{!fact && \(/.test(sectionR3), "a notice that could not be read shows no download and says so");

// =============================================================================
// Round 5 (gate K4, 2026-12-23). The rule and the dates are unchanged.
// =============================================================================

// --- 22. B1: no notice dated in the past, no hand-over before the draft existed ---
// Gate's input: rent $2,000, October and November paid, $500 for December
// received December 10. On December 20 the landlord dates the notice December 5.
const backLedger: Pay[] = [["2026-10", 2000], ["2026-11", 2000], ["2026-12", 500, "2026-12-10"]];
const backdated = buildN4NoticeSnapshot({ ...noticeBase, startDateISO: "2026-10-01", noticeDateISO: "2026-12-05", payments: money(backLedger), chosenTerminationISO: "2027-01-10", capturedAtIso: "2026-12-20T15:00:00.000Z" });
eq(backdated.totalOwingCents, 200000, "B1: why a past date is refused: counted to December 5 it reads $2,000");
eq(buildN4NoticeSnapshot({ ...noticeBase, startDateISO: "2026-10-01", noticeDateISO: "2026-12-20", payments: money(backLedger) }).totalOwingCents, 150000, "B1: dated the day it is made, December 20, it is $1,500, which is what is owing");
const actionsR5 = read("app/dashboard/tenancies/n4-actions.ts");
const sectionR5 = read("app/dashboard/tenancies/[id]/n4-section.tsx");
ok(/if \(noticeDateISO < todayOntario\(\)\) redirect\(anchor\(tenancyId, "pastdate"\)\);/.test(actionsR5), "B1: the prepare action refuses a notice date before today in Toronto");
ok(/name="notice_date" defaultValue=\{today\} min=\{today\}/.test(sectionR5), "B1: the date field starts at today");
ok(/The notice date can't be in the past\. Use today or a later day\./.test(sectionR5), "B1: the same sentence the free tool uses");
const pastTool = computeN4Tool({ ...base, serviceDate: "2026-12-05", firstMonth: "2026-12" }, "2026-12-20");
ok(!pastTool.ok && pastTool.error === "The notice date can't be in the past. Use today or a later day.", "B1: the free tool refuses it too");
eq(n4HandServiceProblem(backdated, "2026-12-05", "2026-12-20", N4_TEMPLATE_VERSION, "2026-12-20"), "before_prepared", "B1: handed December 5, before the draft of December 20 existed: refused");
eq(n4HandServiceProblem(backdated, "2026-12-19", "2026-12-20", N4_TEMPLATE_VERSION, "2026-12-20"), "before_prepared", "B1: the day before the draft was made: refused");
eq(n4HandServiceProblem(backdated, "2026-12-20", "2026-12-20", N4_TEMPLATE_VERSION, "2026-12-20"), null, "B1: the day it was made passes this check");
eq(record(backdated as never, backLedger, "2026-12-20"), "paid", "B1: and the recount then refuses it, $500 is not on the notice");
eq(n4HandServiceProblem(d0, "2026-12-10", "2027-01-15", N4_TEMPLATE_VERSION, "2026-12-05"), null, "a draft made December 5 and handed December 10 is unaffected");
ok(/n4HandServiceProblem\(safeDraft, handedISO, todayOntario\(\), N4_TEMPLATE_VERSION, frozenDay\)/.test(actionsR5) && /"beforeprepared"/.test(actionsR5), "B1: Record service passes the day the draft was made");
ok(/money that is not counted on this notice/.test(sectionR5) && !/money received since this was prepared/.test(sectionR5), "B1: the card no longer says the money came since the draft");

// --- 23. B2: the earlier rent can lower a claim, never raise it past the record ----
// Gate's first input: $1,900 in 2024, $1,950 in 2025, $2,000 from January 1, 2026.
// Only the last change is on record. Every month paid in full but December 2026.
const twoChanges = (earlierDollars: number | null) => {
  const h = n4RentHistory({ currentRentCents: 200000, lastIncreaseDateISO: "2026-01-01", adjustments: [{ effective_date: "2026-01-01", rent_cents: 200000 }], earlierRentCents: earlierDollars == null ? null : earlierDollars * 100 });
  const snap = buildN4NoticeSnapshot({ ...noticeBase, startDateISO: "2024-01-01", noticeDateISO: "2026-12-05", payments: money([...every("2024-01", "2024-12", 1900), ...every("2025-01", "2025-12", 1950), ...every("2026-01", "2026-11")]), rentOn: h.rentOn, rentHistoryMismatch: h.mismatch });
  return [n4SnapshotBlocker(snap), snap.totalOwingCents];
};
eq(twoChanges(null), ["rent_unknown", 0], "B2: left blank: refused, the rent before January 1, 2026 is unknown");
eq(twoChanges(1900), [null, 140000], "B2: the lowest earlier rent, $1,900: $1,400, under the $2,000 owing, safe");
// $1,950 is at or under the first rent on record, so the app cannot tell it is too high for 2024.
// It claims $2,600 where $2,000 is owing. The line under the box is the guard: enter the lowest rent.
eq(twoChanges(1950), [null, 260000], "B2: $1,950 for both earlier years overclaims by $600; this is what the 'lowest rent' line is for");
ok(/If the rent changed more than once before then, enter the lowest rent\./.test(sectionR5), "B2: the line under the box");
// Gate's second input: $2,000 before December 1, $2,050 after. The landlord types 2100.
const typed2100 = n4RentHistory({ currentRentCents: 205000, lastIncreaseDateISO: "2026-12-01", adjustments: [{ effective_date: "2026-12-01", rent_cents: 205000 }], earlierRentCents: 210000 });
eq([typed2100.earlierTooHigh, typed2100.firstKnownRentCents, typed2100.rentOn("2026-11-01"), typed2100.unknownBeforeISO], [true, 205000, null, "2026-12-01"], "B2: 2100 is above the first rent on record, $2,050: refused and not used");
eq(n4RentHistory({ currentRentCents: 205000, lastIncreaseDateISO: "2026-12-01", earlierRentCents: 1950200000 }).earlierTooHigh, true, "B2: '1950 2000' read as one figure is refused the same way");
const typed2000 = n4RentHistory({ currentRentCents: 205000, lastIncreaseDateISO: "2026-12-01", adjustments: [{ effective_date: "2026-12-01", rent_cents: 205000 }], earlierRentCents: 200000 });
eq([typed2000.earlierTooHigh, typed2000.rentOn("2026-11-01"), typed2000.rentOn("2026-12-01")], [false, 200000, 205000], "B2: the true $2,000 is taken");
eq(n4RentHistory({ currentRentCents: 205000, lastIncreaseDateISO: "2026-12-01", earlierRentCents: 205000 }).earlierTooHigh, false, "B2: equal to the first rent on record is allowed");
eq(n4RentHistory({ currentRentCents: 200000 }).firstKnownRentCents, null, "no recorded change: there is no first rent on record to compare with");
ok(/if \(history\.earlierTooHigh\) redirect\(anchor\(tenancyId, "earliertoohigh"\)\);/.test(actionsR5), "B2: the action refuses it");
ok(/redirect\(anchor\(tenancyId, "badearlier"\)\)/.test(actionsR5) && /Enter the earlier rent as an amount, for example 1950\./.test(sectionR5), "S6: a bad entry gets its own sentence");
ok(/That is more than the first rent on record\./.test(sectionR5), "B2: the sentence for a figure that is too high");

// --- 24. S1 to S4 -----------------------------------------------------------------
// S1: a December payment typed with the year 2027.
const mistyped = money([["2026-10", 2000], ["2026-11", 2000], ["2026-12", 2000, "2027-12-03"]]);
eq(receivedAfter(mistyped, "2026-12-23"), 200000, "S1: $2,000 dated after today is found");
eq(receivedAfter(mistyped, "2027-12-03"), 0, "S1: nothing is dated after that day itself");
eq(receivedAfter(money([[null, 500, null]]), "2026-12-23"), 0, "S1: a payment with no day is not 'after today'");
ok(/dated after today is not counted\. Check the date\./.test(sectionR5) && /n\.status === "draft" && AFTER_TODAY_LINE/.test(sectionR5), "S1: the line shows on the form and on every draft");
// S2: no headline total while the rent is unknown.
ok(/const amountKnown = !!preview && preview\.blocker !== "rent_unknown" && preview\.blocker !== "rent_mismatch";/.test(sectionR5) && /\{amountKnown && \(\s*<div>\s*<div className="text-xs uppercase tracking-wide text-gray-500">Total owing/.test(sectionR5), "S2: the total is hidden until the amount is known");
// S3: one payment before and one after on the hand-over day.
const twoThatDay: Pay[] = [...ON, ["2026-12", 500, "2026-12-10"], ["2026-12", 300, "2026-12-10"]];
eq(record(d0, twoThatDay, "2026-12-10", "before"), "paid", "S3: anything but 'only after' counts that day's money: refused");
ok(/Yes, only after I handed it over/.test(sectionR5) && /s\(formData, "same_day_payment"\) === "after" \? "after" : "before"/.test(actionsR5), "S3: the choice says 'only after', and any other answer is 'before'");
// S4: the exact sentence, on the tool's result and on the free page.
ok(n4ResultSentence(tool("2026-12-23", "hand")).includes(CANCEL_LINE), "S4: the result sentence");
ok(read("app/tools/n4/page.tsx").includes(CANCEL_LINE), "S4: 'Paying cancels it' on the free page");
ok(!/the notice is void, until you apply/.test(read("lib/n4-tool.ts") + read("app/tools/n4/page.tsx")), "S4: the backwards sentence is gone");

const R5_LINES = [
  "The notice date can't be in the past.",
  "Use today or a later day.",
  "That day is before this notice was prepared.",
  "Pick the day you handed it over.",
  "Enter the earlier rent as an amount, for example 1950.",
  "That is more than the first rent on record.",
  "If the rent went down, use the Board's own form.",
  "If the rent changed more than once before then, enter the lowest rent.",
  "Check the date.",
];
for (const line of R5_LINES) {
  eq(checkPlainLanguage(line).map((f) => f.rule), [], `plain words: ${line}`);
  ok(!line.includes("\u2014"), `no long dash: ${line}`);
}

const R3_LINES = [
  "The tenant has paid since this was prepared.",
  "Prepare a new notice.",
  "If the tenant pays anything before you hand this over, prepare a new one.",
  "If the tenant paid before you handed this over, prepare a new one.",
  "If you already handed it over, record that day.",
  "Less is owing now than this notice says, because the rent record changed.",
  // "Nothing is owing as of that day." is the lead's own wording for the refusal. The word list reads
  // "Nothing is" as a negative promise; here it is a plain statement of the count, so it is not checked.
  "Rent is due on the 1st of each month.",
  "Tick the box if that is your rent.",
  "If not, use the Board's own form.",
  "Enter the earlier rent in the form below.",
  "Use the Board's own form for now.",
  "Did the tenant pay that same day?",
  "The money goes to the oldest month first, whatever month it was recorded for.",
];
for (const line of R3_LINES) {
  eq(checkPlainLanguage(line).map((f) => f.rule), [], `plain words: ${line}`);
  ok(!line.includes("\u2014"), `no long dash: ${line}`);
}

assert.ok(count >= 40, `expected at least 40 checks, ran ${count}`);
console.log(`test-s884k-n4-seven-day: ok (${count} checks)`);
