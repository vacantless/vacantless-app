// S853: the sales partner course rules (lib/partner-course.ts), the agreement
// (lib/partner-agreement.ts) and the wiring that keeps writes on the server.
// Run: npx tsx scripts/test-partner-course.ts
import { readFileSync } from "node:fs";
import { TIERS as TIERS_S884Q } from "../lib/billing";
import {
  LESSONS,
  QUESTIONS,
  MAX_TEST_TRIES,
  PASS_PERCENT,
  TEST_QUESTION_COUNT,
  TEST_RETRY_WAIT_MS,
  TEST_TIME_LIMIT_MS,
  canCompleteLesson,
  drawQuestions,
  gradeTest,
  lessonMinSeconds,
  lessonStates,
  allLessonsDone,
  shouldTurnOnPartner,
  partnerPlanUpgrade,
  PARTNER_FREE_PLAN,
  PARTNER_PLAN_SHOWN,
  BUG_BONUS_CENTS,
  SECURITY_BUG_BONUS_CENTS,
  BUG_BONUS_BASE_CAP_CENTS,
  bugBonusCapCents,
  testGate,
  sha256,
  type Attempt,
  type HandsOnCheck,
  type LessonProgress,
} from "../lib/partner-course";
import { agreementSigningOpen, agreementText, validatePartnerSignature, AGREEMENT_SECTIONS } from "../lib/partner-agreement";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`FAIL ${name}`, extra ?? "");
  }
}

const allChecks: Record<HandsOnCheck, boolean> = { has_rental: true, viewing_times: true, test_viewing: true, referral_link: true };
const noChecks: Record<HandsOnCheck, boolean> = { has_rental: false, viewing_times: false, test_viewing: false, referral_link: false };
const t0 = new Date("2026-12-01T15:00:00Z");
const at = (s: number) => new Date(t0.getTime() + s * 1000);

// Lessons unlock in order.
let st = lessonStates([]);
ok("first lesson open at start", st[LESSONS[0].key] === "open");
ok("second lesson locked at start", st[LESSONS[1].key] === "locked");
const p1: LessonProgress[] = [{ lesson_key: LESSONS[0].key, started_at: t0.toISOString(), completed_at: at(300).toISOString() }];
st = lessonStates(p1);
ok("after lesson 1, lesson 2 opens", st[LESSONS[0].key] === "done" && st[LESSONS[1].key] === "open" && st[LESSONS[2].key] === "locked");

// Minimum time is counted from opening, on server time.
const l2 = LESSONS[1];
const p2: LessonProgress[] = [...p1, { lesson_key: l2.key, started_at: t0.toISOString(), completed_at: null }];
const min2 = lessonMinSeconds(l2);
ok("lesson 2 has video time in its minimum", min2 > l2.readingSeconds, min2);
let c = canCompleteLesson({ lessonKey: l2.key, progress: p2, now: at(min2 - 5), checksDone: allChecks });
ok("too soon before the minimum", !c.ok && c.reason === "too_soon" && (c.waitSeconds ?? 0) >= 5, c);
c = canCompleteLesson({ lessonKey: l2.key, progress: p2, now: at(min2 + 1), checksDone: noChecks });
ok("tasks left blocks finishing", !c.ok && c.reason === "tasks_left" && (c.tasks ?? []).includes("has_rental"), c);
c = canCompleteLesson({ lessonKey: l2.key, progress: p2, now: at(min2 + 1), checksDone: allChecks });
ok("time up and tasks done finishes", c.ok, c);
c = canCompleteLesson({ lessonKey: LESSONS[3].key, progress: p2, now: at(99999), checksDone: allChecks });
ok("a locked lesson can't be finished", !c.ok && c.reason === "locked", c);
c = canCompleteLesson({ lessonKey: l2.key, progress: p1, now: at(99999), checksDone: allChecks });
ok("an unopened lesson can't be finished", !c.ok && c.reason === "not_started", c);
ok("unknown lesson refused", !canCompleteLesson({ lessonKey: "nope", progress: [], now: t0, checksDone: allChecks }).ok);

const allDone: LessonProgress[] = LESSONS.map((l) => ({ lesson_key: l.key, started_at: t0.toISOString(), completed_at: at(1).toISOString() }));
ok("all lessons done", allLessonsDone(allDone) && !allLessonsDone(p2));

// Question bank.
ok("bank larger than a test", QUESTIONS.length > TEST_QUESTION_COUNT, QUESTIONS.length);
ok("question ids unique", new Set(QUESTIONS.map((q) => q.id)).size === QUESTIONS.length);
ok("every answer index is in range", QUESTIONS.every((q) => q.answer >= 0 && q.answer < q.options.length));
ok("no em dashes in course copy", !/—/.test(JSON.stringify([LESSONS, QUESTIONS, AGREEMENT_SECTIONS])));
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const drawn = drawQuestions(TEST_QUESTION_COUNT, rand);
ok("draws the right number, no repeats", drawn.length === TEST_QUESTION_COUNT && new Set(drawn).size === drawn.length);
const drawn2 = drawQuestions(TEST_QUESTION_COUNT, rand);
ok("a second draw differs", drawn.join() !== drawn2.join());

// Grading.
const right = Object.fromEntries(drawn.map((id) => [id, QUESTIONS.find((q) => q.id === id)!.answer]));
ok("all right passes", gradeTest(drawn, right).passed && gradeTest(drawn, right).percent === 100);
const needWrong = TEST_QUESTION_COUNT - Math.ceil((PASS_PERCENT * TEST_QUESTION_COUNT) / 100);
const someWrong = { ...right };
drawn.slice(0, needWrong).forEach((id) => (someWrong[id] = (right[id] + 1) % 4));
ok("exactly at the line passes", gradeTest(drawn, someWrong).passed, gradeTest(drawn, someWrong));
someWrong[drawn[needWrong]] = (right[drawn[needWrong]] + 1) % 4;
ok("one more wrong fails", !gradeTest(drawn, someWrong).passed, gradeTest(drawn, someWrong));
ok("no answers fails", !gradeTest(drawn, {}).passed);
ok("empty test never passes", !gradeTest([], {}).passed);

// Test gate.
const a = (startS: number, sub: boolean, passed: boolean | null): Attempt => ({
  id: `a${startS}`,
  started_at: at(startS).toISOString(),
  submitted_at: sub ? at(startS + 60).toISOString() : null,
  passed,
  score: passed ? 90 : 50,
});
ok("lessons left blocks the test", testGate({ lessonsDone: false, attempts: [], now: t0 }).kind === "lessons_left");
let g = testGate({ lessonsDone: true, attempts: [], now: t0 });
ok("ready with all tries", g.kind === "ready" && g.triesLeft === MAX_TEST_TRIES, g);
g = testGate({ lessonsDone: true, attempts: [a(0, false, null)], now: at(60) });
ok("an open try resumes", g.kind === "in_progress", g);
g = testGate({ lessonsDone: true, attempts: [a(0, false, null)], now: at(TEST_TIME_LIMIT_MS / 1000 + 10) });
ok("an abandoned try still counts and waits", g.kind === "wait" && g.triesLeft === MAX_TEST_TRIES - 1, g);
g = testGate({ lessonsDone: true, attempts: [a(0, true, false)], now: at(3600) });
ok("a failed try waits a day", g.kind === "wait", g);
g = testGate({ lessonsDone: true, attempts: [a(0, true, false)], now: at(TEST_RETRY_WAIT_MS / 1000 + 1) });
ok("after a day, ready again", g.kind === "ready" && g.triesLeft === MAX_TEST_TRIES - 1, g);
const day = TEST_RETRY_WAIT_MS / 1000 + 10;
g = testGate({ lessonsDone: true, attempts: [a(0, true, false), a(day, true, false), a(2 * day, true, false)], now: at(10 * day) });
ok("out of tries after 3", g.kind === "out_of_tries", g);
g = testGate({ lessonsDone: true, attempts: [a(0, true, false), a(day, true, true)], now: at(10 * day) });
ok("a pass ends the gate", g.kind === "passed", g);

// Partner switch.
ok("switch needs pass and signature", shouldTurnOnPartner({ passed: true, signed: true }) && !shouldTurnOnPartner({ passed: true, signed: false }) && !shouldTurnOnPartner({ passed: false, signed: true }));

// Agreement.
ok("signing closed by default", !agreementSigningOpen({}) && agreementSigningOpen({ PARTNER_AGREEMENT_SIGNING: "1" }));
ok("agreement hash is stable", sha256(agreementText()) === sha256(agreementText()) && sha256(agreementText()).length === 64);
ok("agreement names the legal entity and address", agreementText().includes("Neely Davis") && agreementText().includes("506 Manning"));
ok("agreement has the training gate and first-landlord bonus", agreementText().includes("Training first") && agreementText().includes("CA$50 once"));
ok("signature needs consent", !validatePartnerSignature({ signedName: "Odette Smith", consent: false, accountName: null }).ok);
ok("signature needs a name", !validatePartnerSignature({ signedName: " ", consent: true, accountName: null }).ok);
ok("good signature passes", validatePartnerSignature({ signedName: "Odette Smith", consent: true, accountName: null }).ok);

// Wiring: writes are server-only.
const mig = readFileSync("supabase/migrations/0338_partner_course.sql", "utf8");
ok("0338 has no drop", !/\bdrop\b/i.test(mig));
ok("0338 gives people select only", !/grant (insert|update|delete)[^;]*to authenticated/i.test(mig) && !/for (insert|update|delete) to authenticated/i.test(mig));
ok("0338 enables RLS on all three", (mig.match(/enable row level security/g) ?? []).length === 3);
const actions = readFileSync("app/dashboard/partner-course/actions.ts", "utf8");
ok("actions use the service role", actions.includes("createAdminClient"));
ok("completeLesson checks server time", actions.includes("canCompleteLesson") && actions.includes("new Date()"));
ok("submitTest grades on the server and checks the time limit", actions.includes("gradeTest(row.question_ids") && actions.includes("TEST_TIME_LIMIT_MS"));
ok("signAgreement checks signing is open and the test is passed", actions.includes("agreementSigningOpen()") && actions.includes("state.passed"));
const page = readFileSync("app/dashboard/partner-course/page.tsx", "utf8");
ok("page never sends answers to the browser", page.includes("options: q.options") && !/answer:\s*q\.answer/.test(page));
const client = readFileSync("app/dashboard/partner-course/course-client.tsx", "utf8");
ok("video blocks forward seeking and speed-up", client.includes('addEventListener("seeking"') && client.includes("playbackRate = 1"));
ok("client never imports the question bank", !/from\s+"[^"]*partner-course/.test(client));

// S855: Growth free while a partner, and the bug bonus.
ok("partner free plan is growth", PARTNER_FREE_PLAN === "growth");
ok("free account moves to growth", partnerPlanUpgrade("free") === "growth" && partnerPlanUpgrade(null) === "growth");
ok("paying, pilot and growth accounts are left", ["starter", "growth", "portfolio", "pilot"].every((p) => partnerPlanUpgrade(p) === null));
ok("bug bonus amounts", BUG_BONUS_CENTS === 2500 && SECURITY_BUG_BONUS_CENTS === 10000 && BUG_BONUS_BASE_CAP_CENTS === 5000);
ok("bug cap is CA$50 with no sales", bugBonusCapCents(0) === 5000 && bugBonusCapCents(-10) === 5000 && bugBonusCapCents(NaN) === 5000);
ok("bug cap rises with that month's commission", bugBonusCapCents(3000) === 5000 && bugBonusCapCents(15800) === 15800);
ok("agreement has the bug bonus, its cap and free Growth", agreementText().includes("Bug bonus. CA$25") && agreementText().includes("at most CA$50, or the Partner's commission") && agreementText().includes("Free Growth."));
// S884q (2026-12-22, outside review, owner's go): the lesson and the partners
// page name the free plan as the price list does ("Operator 25", the growth
// key), not "Growth", a name the price list dropped in S868. The need stays:
// both still tell the partner their own account is free, with no card.
ok("the partner plan name is the price list's name for the plan the code grants", PARTNER_FREE_PLAN === "growth" && PARTNER_PLAN_SHOWN === TIERS_S884Q.growth.name);
ok("lesson 1 tells the bug bonus and the free plan", LESSONS[0].reading.some((l) => l.includes("Bug bonus: CA$25")) && LESSONS[0].reading.some((l) => l.includes(`${PARTNER_PLAN_SHOWN} free, with no card`)));
const server = readFileSync("lib/partner-course-server.ts", "utf8");
ok("turning a partner on moves only a free account to growth", server.includes("partnerPlanUpgrade(") && server.includes('.eq("plan", "free")'));
const partnersPage = readFileSync("app/partners/page.tsx", "utf8");
ok("commission includes any GST/HST", agreementText().includes("Every amount in this agreement includes any GST/HST"));
ok("partners page tells the free plan and the bug bonus", partnersPage.includes("${PARTNER_PLAN_SHOWN} free with no card") && partnersPage.includes("CA$25 for"));
// S872: the page's example plan must be one of its own PLANS rows ("Growth" was not, and every visit crashed).
{
  const example = /const EXAMPLE_PLAN = "([^"]+)"/.exec(partnersPage)?.[1] ?? "";
  ok("partners page example plan is in its plan table", !!example && partnersPage.includes(`name: "${example}"`));
  ok("partners page has no find() on a missing plan", !/EARN\.find\([^)]*"Growth"\)/.test(partnersPage));
}

console.log(`test-partner-course: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
