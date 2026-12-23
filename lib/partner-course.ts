// S853: the sales partner course (Noam, 2026-11-30: "training that tracks progress
// and can't be fast forwarded like a course", ending in a test). Pure: lessons,
// question bank, grading and the unlock rules. Server reads and writes live in
// lib/partner-course-server.ts; every write goes through the service role, so a
// partner cannot mark their own lesson done or set their own score.
//
// Rules:
// - Lessons unlock one at a time, in order.
// - A lesson can be finished only after its minimum time (its videos' length plus
//   reading time) has passed since it was opened, counted on the server.
// - Videos play without forward seeking (components/partner-course/no-skip-video).
// - Some lessons also need a task done in the partner's own training account
//   (a rental, viewing times, a test viewing, a sign-up link), read from the data.
// - The final test: 15 questions drawn at random from the bank, 80% to pass,
//   3 tries, 24 hours between tries.
// - Pass + signed agreement turns on organizations.sales_partner (0336).
// - First-landlord bonus: CA$50 once, when the first credited landlord's signing
//   bonus is paid (Noam, 2026-11-30). Passing alone earns nothing.
// - S855 (Noam, 2026-12-01): a partner's own account gets Growth free, no card,
//   while they are a partner (turned on with sales_partner), and a bug bonus:
//   CA$25 per confirmed bug reported first that breaks something, capped each
//   month at CA$50 or that month's commission if more (bugBonusCapCents);
//   CA$100 for one that could expose another account or move money wrongly,
//   outside the cap.

import { createHash } from "node:crypto";
import { TIERS } from "@/lib/billing";
import { HOW_TO_VIDEOS } from "@/lib/how-to-videos";
import { HELPER_FILL_SITES, KIJIJI_FILL_ON_STORE, KIT_SITES_LINE } from "@/lib/posting-copy";

export const PARTNER_COURSE_PATH = "/dashboard/partner-course";
export const PASS_PERCENT = 80;
export const TEST_QUESTION_COUNT = 15;
export const MAX_TEST_TRIES = 3;
export const TEST_RETRY_WAIT_MS = 24 * 60 * 60 * 1000;
/** A test must be sent within this long of starting it. */
export const TEST_TIME_LIMIT_MS = 45 * 60 * 1000;
export const FIRST_LANDLORD_BONUS_CENTS = 5000;
export const BUG_BONUS_CENTS = 2500;
export const SECURITY_BUG_BONUS_CENTS = 10000;
/** The monthly bug bonus floor; the cap rises to match that month's commission. */
export const BUG_BONUS_BASE_CAP_CENTS = 5000;

/**
 * Most a partner's ordinary bug bonuses can add up to in a month: CA$50, or
 * their commission earned that month if that is more, so finding bugs never
 * pays more than selling once they sell. Security bonuses sit outside it.
 */
export function bugBonusCapCents(commissionCentsThisMonth: number): number {
  return Math.max(BUG_BONUS_BASE_CAP_CENTS, Math.max(0, Math.round(commissionCentsThisMonth || 0)));
}
/** The plan a partner's own account gets free while they are a partner. */
export const PARTNER_FREE_PLAN = "growth" as const;
/** S884q: that plan by the name on the price list (lib/billing.ts TIERS.growth.name).
 * It read "Growth", a name the price list dropped in S868. */
export const PARTNER_PLAN_SHOWN = TIERS[PARTNER_FREE_PLAN].name;

/**
 * The plan to give a new partner's own account, or null to leave it. Only a
 * free account moves up: a paying, pilot or already-Growth account is left as is.
 */
export function partnerPlanUpgrade(plan: string | null | undefined): string | null {
  return plan == null || plan === "free" ? PARTNER_FREE_PLAN : null;
}

export type HandsOnCheck = "has_rental" | "viewing_times" | "test_viewing" | "referral_link";

export const HANDS_ON_LABEL: Record<HandsOnCheck, string> = {
  has_rental: "Add a rental in your training account",
  viewing_times: "Set viewing times in your training account",
  test_viewing: "Book yourself a test viewing on your rental's page",
  referral_link: "Make one sign-up link on the Referrals page",
};

export const HANDS_ON_LINK: Record<HandsOnCheck, string> = {
  has_rental: "/dashboard/properties",
  viewing_times: "/dashboard/availability",
  test_viewing: "/dashboard/properties",
  referral_link: "/dashboard/referrals",
};

export type Lesson = {
  key: string;
  title: string;
  /** Plain paragraphs. A line starting "- " is a bullet. */
  reading: string[];
  /** How-to video numbers (lib/how-to-videos). */
  videos: number[];
  /** Time to read the text, in seconds. */
  readingSeconds: number;
  checks: HandsOnCheck[];
};

export const LESSONS: Lesson[] = [
  {
    key: "who-and-what",
    title: "Who you sell to, and what you earn",
    readingSeconds: 240,
    videos: [],
    checks: [],
    reading: [
      "You sell Vacantless to landlords with 1 to 75 rentals who lease their own units, and to small property managers. They are busy, often not tech people, and lose money every week a unit sits empty.",
      "Vacantless fills a vacancy faster: it answers every renter, books viewings and sends reminders. After the lease it keeps the tenancy: rent, repairs, Ontario forms and the books.",
      `Plans: free for one rental. Landlord CA$29 a month for up to 9 rentals, Operator from CA$79, and a CA$59 Fill pack for one more vacancy. We do not post ads for new accounts: the helper fills the ${HELPER_FILL_SITES} ${KIJIJI_FILL_ON_STORE ? "forms" : "form"} and the landlord presses Post.`,
      "What you earn for each landlord who signs up through your link and pays:",
      "- A signing bonus equal to their first 2 monthly payments, once both clear.",
      "- Then 20% of each payment for the next 12 months.",
      "- CA$50 once, when your first landlord's signing bonus is paid.",
      "- CA$100 extra in any month you bring in 10 or more new paying landlords.",
      "- Bug bonus: CA$25 for each bug you report first to partners@vacantless.com with the steps to repeat it, when it breaks something (a step fails, wrong information shows, a message does not send). Typos and looks earn nothing, and one cause pays once. Each month it is capped at CA$50, or at your commission that month if that is more. A bug that could let someone see another account or move money wrongly pays CA$100, outside the cap (report it privately, never try it on someone else's account).",
      `While you are a partner, your own account is on ${PARTNER_PLAN_SHOWN} free, with no card.`,
      "No commission on the free plan (until they pay), on taxes, or on refunds. If a landlord cancels or is refunded within 60 days of their first payment, no signing bonus is owed. You are paid monthly by Interac e-transfer by the 15th, once CA$50 or more is owed.",
    ],
  },
  {
    key: "rental-and-times",
    title: "Add a rental and set viewing times",
    readingSeconds: 90,
    videos: [13],
    checks: ["has_rental", "viewing_times"],
    reading: [
      "Every landlord starts here. Watch both videos, then do the same in your own training account: add a rental (any real-looking address is fine, it is not posted) and set weekly viewing times.",
      "When you show a landlord Vacantless, this is the first five minutes: copy their old ad, add photos, and their rental page is ready.",
    ],
  },
  {
    key: "renters-and-sites",
    title: "Answering renters and posting to the sites",
    readingSeconds: 90,
    videos: [14, 16],
    checks: [],
    reading: [
      "Most landlords spend their evenings answering the same Marketplace questions. Vacantless drafts the reply with the booking link, and Quick replies answer a chat in one tap.",
      `The ad goes to the landlord's Facebook Page, and the helper fills the ${HELPER_FILL_SITES} ${KIJIJI_FILL_ON_STORE ? "forms" : "form"} for the landlord to press Post. ${KIT_SITES_LINE.replace(": a ready kit to copy", " get a ready kit with the booking link")}. When the unit rents, Vacantless lists every ad still up.`,
      "Never promise a landlord a number of renters or a days-to-lease figure. Say what it does, not what it will achieve.",
    ],
  },
  {
    key: "viewings",
    title: "Viewings",
    readingSeconds: 90,
    videos: [15],
    checks: ["test_viewing"],
    reading: [
      "Renters book a time themselves, get reminders, and confirm. Unconfirmed viewings are flagged before the landlord drives over. Showing agents get one link on their phone.",
      "Open your rental's public page and book yourself a test viewing, the way a renter would.",
    ],
  },
  {
    key: "after-the-lease",
    title: "After the lease",
    readingSeconds: 90,
    videos: [9, 10, 11],
    checks: [],
    reading: [
      "Paid plans keep the landlord after the unit rents: applications and offers, the Ontario Standard Lease and LTB forms, rent collection, repairs with after-hours emergencies, and the books for tax time.",
      "This is why landlords stay, and why your 12 months of 20% keep paying.",
    ],
  },
  {
    key: "reaching-landlords",
    title: "How you may reach landlords",
    readingSeconds: 240,
    videos: [],
    checks: [],
    reading: [
      "Always say you are an independent partner who earns a commission. Never pose as Vacantless staff or as Noam Muscovitch.",
      "Allowed:",
      "- People you already know, and introductions. Your best channel.",
      "- Calls to a landlord's published business number, respecting a no and the National Do Not Call List.",
      "- In person: landlord meetups, open houses, trade shows. Ask first at private events.",
      "- Landlord Facebook groups and forums, only where the group's rules allow it.",
      "Not allowed:",
      "- Replies to rental ads on Kijiji, Marketplace, Rentals.ca or Zumper. Those sites ban it.",
      "- Cold emails or texts to strangers, unless Canada's anti-spam law (CASL) allows it.",
      "- Paid ads that bid on the Vacantless name.",
      "After a no, never contact that landlord again. Keep landlord and renter information private. Breaking these rules can end your agreement at once.",
    ],
  },
  {
    key: "your-links",
    title: "Your links",
    readingSeconds: 120,
    videos: [],
    checks: ["referral_link"],
    reading: [
      "A landlord is yours when they first create their Vacantless account through one of your links. A landlord who already had an account, or who used someone else's link first, is not.",
      "Make a link for each landlord you talk to on the Referrals page. Make one now to finish this lesson. Your links start earning once you pass the test and sign the agreement.",
    ],
  },
];

export function lessonMinSeconds(l: Lesson): number {
  const video = l.videos.reduce((s, n) => s + (HOW_TO_VIDEOS.find((v) => v.n === n)?.seconds ?? 0), 0);
  return video + l.readingSeconds;
}

export type LessonProgress = { lesson_key: string; started_at: string; completed_at: string | null };

export type LessonState = "done" | "open" | "locked";

/** Each lesson's state: done ones, then the first not-done one open, the rest locked. */
export function lessonStates(progress: LessonProgress[]): Record<string, LessonState> {
  const done = new Set(progress.filter((p) => p.completed_at).map((p) => p.lesson_key));
  const out: Record<string, LessonState> = {};
  let opened = false;
  for (const l of LESSONS) {
    if (done.has(l.key)) out[l.key] = "done";
    else if (!opened) {
      out[l.key] = "open";
      opened = true;
    } else out[l.key] = "locked";
  }
  return out;
}

export function allLessonsDone(progress: LessonProgress[]): boolean {
  const states = lessonStates(progress);
  return LESSONS.every((l) => states[l.key] === "done");
}

export type CompleteCheck =
  | { ok: true }
  | { ok: false; reason: "locked" | "not_started" | "too_soon" | "tasks_left" | "unknown_lesson"; waitSeconds?: number; tasks?: HandsOnCheck[] };

/** May this lesson be marked done now? Server time only. */
export function canCompleteLesson(input: {
  lessonKey: string;
  progress: LessonProgress[];
  now: Date;
  checksDone: Record<HandsOnCheck, boolean>;
}): CompleteCheck {
  const lesson = LESSONS.find((l) => l.key === input.lessonKey);
  if (!lesson) return { ok: false, reason: "unknown_lesson" };
  const state = lessonStates(input.progress)[lesson.key];
  if (state === "locked") return { ok: false, reason: "locked" };
  if (state === "done") return { ok: true };
  const row = input.progress.find((p) => p.lesson_key === lesson.key);
  if (!row) return { ok: false, reason: "not_started" };
  const elapsed = (input.now.getTime() - new Date(row.started_at).getTime()) / 1000;
  const need = lessonMinSeconds(lesson);
  if (elapsed < need) return { ok: false, reason: "too_soon", waitSeconds: Math.ceil(need - elapsed) };
  const left = lesson.checks.filter((c) => !input.checksDone[c]);
  if (left.length) return { ok: false, reason: "tasks_left", tasks: left };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Final test

export type Question = { id: string; prompt: string; options: string[]; answer: number };

export const QUESTIONS: Question[] = [
  { id: "q01", prompt: "Who is Vacantless built for?", options: ["Large property management firms with hundreds of units", "Landlords with 1 to 75 rentals who lease their own units", "Renters looking for an apartment", "Real estate agents only"], answer: 1 },
  { id: "q02", prompt: "What does the free plan include?", options: ["Unlimited rentals", "One rental", "Three rentals for 30 days", "Nothing; there is no free plan"], answer: 1 },
  { id: "q03", prompt: "What does the Operator 25 plan cost?", options: ["CA$29 a month", "CA$49 a month", "CA$79 a month", "CA$149 a month"], answer: 2 },
  { id: "q04", prompt: "A landlord on Operator 25 pays for 2 months. What is your signing bonus?", options: ["CA$79", "CA$158", "CA$50", "20% of CA$79"], answer: 1 },
  { id: "q05", prompt: "After the signing bonus, what do you earn on each payment?", options: ["10% for 6 months", "20% for the next 12 months", "20% for as long as they stay", "Nothing more"], answer: 1 },
  { id: "q06", prompt: "Which of these earns no commission?", options: ["A Landlord plan payment", "An Operator 75 plan payment", "A landlord on the free plan", "A yearly Operator 25 payment"], answer: 2 },
  { id: "q07", prompt: "A landlord cancels 40 days after their first payment. What happens to the signing bonus?", options: ["You keep it", "No bonus is owed, and any bonus paid comes off your next payout", "It is halved", "It is paid in 12 parts"], answer: 1 },
  { id: "q08", prompt: "When is the CA$50 first-landlord bonus paid?", options: ["When you pass the test", "When you sign the agreement", "When your first credited landlord's signing bonus is paid", "When a landlord signs up for free"], answer: 2 },
  { id: "q09", prompt: "When does a landlord count as yours?", options: ["When you first talk to them", "When they first create their Vacantless account through your link", "When they mention your name", "When they open your link, even if they had an account already"], answer: 1 },
  { id: "q10", prompt: "Which way of reaching landlords is NOT allowed?", options: ["Calling a landlord's published business number", "Talking to people you already know", "Replying to a landlord's rental ad on Kijiji", "Meeting landlords at a meetup"], answer: 2 },
  { id: "q11", prompt: "A landlord says no. What do you do?", options: ["Try again in a month", "Send one follow-up email", "Never contact them again", "Ask a friend to call them"], answer: 2 },
  { id: "q12", prompt: "How do you introduce yourself to a landlord?", options: ["As a Vacantless employee", "As Noam Muscovitch", "As an independent partner who earns a commission", "Without saying who you are"], answer: 2 },
  { id: "q13", prompt: "Can you send cold emails to landlords you found online?", options: ["Yes, always", "Only if Canada's anti-spam law (CASL) allows it", "Yes, if you add an unsubscribe link", "Only on weekends"], answer: 1 },
  { id: "q14", prompt: "A landlord asks if Vacantless will rent their unit in 7 days. What do you say?", options: ["Yes, guaranteed", "Explain what it does (posts, answers, books viewings) without promising a result", "Promise a refund if it doesn't", "Say most units rent in 3 days"], answer: 1 },
  { id: "q15", prompt: "Which sites does Vacantless post one rental to by itself?", options: ["Kijiji, Rentals.ca and Zumper", "Realtor.ca only", "Craigslist and Padmapper", "None; the landlord posts everything by hand"], answer: 0 },
  { id: "q16", prompt: "How does a renter book a viewing?", options: ["By calling the landlord", "They pick a time on the rental's page from the landlord's viewing times", "Vacantless phones them", "Only through Kijiji"], answer: 1 },
  { id: "q17", prompt: "What happens to the ads when a unit rents?", options: ["They stay up until they expire", "They come down", "They are moved to another unit", "The landlord must call each site"], answer: 1 },
  { id: "q18", prompt: "Which of these is part of paid plans after the lease?", options: ["Rent collection, repairs and Ontario forms", "Mortgage brokering", "Home insurance", "Legal representation at the LTB"], answer: 0 },
  { id: "q19", prompt: "How are partners paid?", options: ["Cash at the end of the year", "Monthly by Interac e-transfer, once CA$50 or more is owed", "Weekly by cheque", "In Vacantless credit only"], answer: 1 },
  { id: "q20", prompt: "Can you run paid ads that bid on the Vacantless name?", options: ["Yes", "No", "Only on Facebook", "Only with a discount code"], answer: 1 },
  { id: "q21", prompt: "What earns the CA$100 volume extra?", options: ["Any 3 new landlords", "10 or more new paying landlords in one month", "10 free sign-ups", "One Portfolio landlord"], answer: 1 },
  { id: "q22", prompt: "You may post about Vacantless in a landlord Facebook group when:", options: ["Always", "The group's rules allow it", "You use a second account", "The admin is offline"], answer: 1 },
  { id: "q23", prompt: "What does Vacantless do with an unconfirmed viewing?", options: ["Deletes it", "Flags it so the landlord knows before going over", "Charges the renter", "Nothing"], answer: 1 },
  { id: "q24", prompt: "What do you do with landlord and renter information you learn?", options: ["Keep it private and use it only to introduce Vacantless", "Share it with other partners", "Post it in groups", "Sell it"], answer: 0 },
];

/** Pick `count` distinct question ids at random. `rand` is injectable for tests. */
export function drawQuestions(count = TEST_QUESTION_COUNT, rand: () => number = Math.random): string[] {
  const ids = QUESTIONS.map((q) => q.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids.slice(0, Math.min(count, ids.length));
}

export function gradeTest(questionIds: string[], answers: Record<string, number>): { correct: number; total: number; percent: number; passed: boolean } {
  const total = questionIds.length;
  let correct = 0;
  for (const id of questionIds) {
    const q = QUESTIONS.find((x) => x.id === id);
    if (q && answers[id] === q.answer) correct++;
  }
  const percent = total ? Math.floor((correct * 100) / total) : 0;
  return { correct, total, percent, passed: total > 0 && percent >= PASS_PERCENT };
}

export type Attempt = { id: string; started_at: string; submitted_at: string | null; passed: boolean | null; score: number | null };

export type TestGate =
  | { kind: "passed" }
  | { kind: "lessons_left" }
  | { kind: "in_progress"; attemptId: string }
  | { kind: "ready"; triesLeft: number }
  | { kind: "wait"; until: Date; triesLeft: number }
  | { kind: "out_of_tries" };

export function testGate(input: { lessonsDone: boolean; attempts: Attempt[]; now: Date }): TestGate {
  if (input.attempts.some((a) => a.passed)) return { kind: "passed" };
  if (!input.lessonsDone) return { kind: "lessons_left" };
  const open = input.attempts.find(
    (a) => !a.submitted_at && input.now.getTime() - new Date(a.started_at).getTime() < TEST_TIME_LIMIT_MS,
  );
  if (open) return { kind: "in_progress", attemptId: open.id };
  // A started test counts as a try, sent or not.
  const used = input.attempts.length;
  if (used >= MAX_TEST_TRIES) return { kind: "out_of_tries" };
  const last = [...input.attempts].sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  if (last) {
    const until = new Date(new Date(last.started_at).getTime() + TEST_RETRY_WAIT_MS);
    if (until > input.now) return { kind: "wait", until, triesLeft: MAX_TEST_TRIES - used };
  }
  return { kind: "ready", triesLeft: MAX_TEST_TRIES - used };
}

/** The partner switch turns on only with a passed test and a signed agreement. */
export function shouldTurnOnPartner(input: { passed: boolean; signed: boolean }): boolean {
  return input.passed && input.signed;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
