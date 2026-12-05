import Link from "next/link";
import { redirect } from "next/navigation";
import { getRequestUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentOrg } from "@/lib/org";
import { PageHeader } from "@/components/ui";
import { Icons } from "@/components/icons";
import { HOW_TO_VIDEOS, howToPosterSrc, howToVideoSrc } from "@/lib/how-to-videos";
import {
  HANDS_ON_LABEL,
  HANDS_ON_LINK,
  LESSONS,
  MAX_TEST_TRIES,
  PARTNER_COURSE_PATH,
  PASS_PERCENT,
  QUESTIONS,
  TEST_QUESTION_COUNT,
  canCompleteLesson,
  lessonMinSeconds,
  lessonStates,
  testGate,
} from "@/lib/partner-course";
import { AGREEMENT_SECTIONS, AGREEMENT_TITLE, PARTNER_AGREEMENT_VERSION, agreementSigningOpen } from "@/lib/partner-agreement";
import { loadCourseState } from "@/lib/partner-course-server";
import { completeLesson, openLesson, signAgreement, startTest, submitTest } from "./actions";
import { LessonFinish, NoSkipVideo } from "./course-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Partner course - Vacantless" };

// S853: the sales partner course. Lessons in order, each with a minimum time and
// some with a task in the partner's own account, then a 15-question test (80%),
// then the Sales Partner Agreement signed on this page. Pass + sign turns on the
// account's sales_partner switch (lib/partner-course-server turnOnPartnerIfReady).

type Search = { lesson?: string; test?: string; result?: string; late?: string; error?: string; sign_error?: string; signed?: string };

const ERROR_LINE: Record<string, string> = {
  too_soon: "Not yet: the lesson's time isn't up.",
  tasks_left: "Finish the tasks in your account first.",
  locked: "Finish the lessons before this one first.",
  not_started: "Open the lesson first.",
  signing_closed: "Signing opens after the agreement's legal review. We'll email you.",
  test_failed: "The test didn't open. Try again.",
};

function Paragraphs({ lines }: { lines: string[] }) {
  const out: React.ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length) {
      out.push(
        <ul key={`u${out.length}`} className="list-disc space-y-1 pl-5">
          {bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>,
      );
      bullets = [];
    }
  };
  for (const l of lines) {
    if (l.startsWith("- ")) bullets.push(l.slice(2));
    else {
      flush();
      out.push(<p key={`p${out.length}`}>{l}</p>);
    }
  }
  flush();
  return <div className="space-y-3 text-[0.95rem] leading-relaxed text-slate-700">{out}</div>;
}

export default async function PartnerCoursePage(props: { searchParams: Promise<Search> }) {
  const searchParams = await props.searchParams;
  const user = await getRequestUser();
  const org = await getCurrentOrg();
  const admin = createAdminClient();
  if (!user) redirect(`/login?next=${encodeURIComponent(PARTNER_COURSE_PATH)}`);
  if (!org) redirect("/onboarding");
  if (!admin) return <p className="py-6 text-sm text-slate-500">The course isn&apos;t available right now.</p>;

  const state = await loadCourseState(admin, user.id, org.id);
  const states = lessonStates(state.progress);
  const now = new Date();
  const gate = testGate({ lessonsDone: state.lessonsDone, attempts: state.attempts, now });
  const doneCount = LESSONS.filter((l) => states[l.key] === "done").length;
  const error = searchParams.error ? ERROR_LINE[searchParams.error] ?? null : null;

  const lesson = LESSONS.find((l) => l.key === searchParams.lesson && states[l.key] !== "locked");
  const lessonRow = lesson ? state.progress.find((p) => p.lesson_key === lesson.key) : undefined;

  const testId = searchParams.test && gate.kind === "in_progress" && gate.attemptId === searchParams.test ? gate.attemptId : null;
  let testQuestions: { id: string; prompt: string; options: string[] }[] = [];
  if (testId) {
    const { data } = await admin.from("partner_course_attempts").select("question_ids").eq("id", testId).eq("user_id", user.id).maybeSingle();
    const ids = ((data as { question_ids: string[] } | null)?.question_ids ?? []);
    testQuestions = ids
      .map((id) => QUESTIONS.find((q) => q.id === id))
      .filter((q): q is (typeof QUESTIONS)[number] => !!q)
      .map((q) => ({ id: q.id, prompt: q.prompt, options: q.options }));
  }
  const result = searchParams.result ? state.attempts.find((a) => a.id === searchParams.result) : undefined;

  return (
    <div className="mx-auto max-w-3xl space-y-8 py-6">
      <PageHeader
        icon={<Icons.star />}
        title="Partner course"
        subtitle="Lessons in order, a short test, then your agreement. About 2 hours. Your progress is saved."
      />

      {state.isPartner && (
        <section className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          You are a Vacantless sales partner. Your links on the <Link className="underline" href="/dashboard/referrals">Referrals page</Link> earn commission.
        </section>
      )}
      {error && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>}

      {/* Lesson list */}
      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-slate-700">Lessons</h2>
          <p className="text-xs text-slate-500">
            {doneCount} of {LESSONS.length} done
          </p>
        </div>
        <ol className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {LESSONS.map((l, i) => {
            const s = states[l.key];
            return (
              <li key={l.key} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className={s === "locked" ? "text-slate-400" : "text-slate-800"}>
                  {i + 1}. {l.title}
                  <span className="ml-2 text-xs text-slate-400">{Math.ceil(lessonMinSeconds(l) / 60)} min</span>
                </span>
                {s === "done" ? (
                  <Link href={`?lesson=${l.key}`} className="text-sm text-emerald-700">Done</Link>
                ) : s === "open" ? (
                  <Link href={`?lesson=${l.key}`} className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white">
                    {state.progress.some((p) => p.lesson_key === l.key) ? "Continue" : "Begin"}
                  </Link>
                ) : (
                  <span className="text-sm text-slate-400">Locked</span>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {/* One lesson */}
      {lesson && (
        <section id="lesson" className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-bold">{lesson.title}</h2>
          {!lessonRow ? (
            <form action={openLesson}>
              <input type="hidden" name="lesson" value={lesson.key} />
              <p className="mb-3 text-sm text-slate-600">
                This lesson takes about {Math.ceil(lessonMinSeconds(lesson) / 60)} minutes. The clock runs from when you open it.
              </p>
              <button className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">Open the lesson</button>
            </form>
          ) : (
            <>
              {lesson.videos.map((n) => {
                const v = HOW_TO_VIDEOS.find((x) => x.n === n);
                return v ? <NoSkipVideo key={n} src={howToVideoSrc(n)} poster={howToPosterSrc(n)} title={v.title} /> : null;
              })}
              <Paragraphs lines={lesson.reading} />
              {lesson.checks.length > 0 && (
                <div className="space-y-1 rounded-md bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-700">Do this in your account</p>
                  <ul className="space-y-1 text-sm">
                    {lesson.checks.map((c) => (
                      <li key={c}>
                        {state.checks[c] ? "Done: " : "To do: "}
                        <Link className="underline" href={HANDS_ON_LINK[c]} target="_blank">
                          {HANDS_ON_LABEL[c]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-slate-500">Reload this page after you do it.</p>
                </div>
              )}
              {states[lesson.key] === "done" ? (
                <p className="text-sm text-emerald-700">You finished this lesson.</p>
              ) : (
                (() => {
                  const c = canCompleteLesson({ lessonKey: lesson.key, progress: state.progress, now, checksDone: state.checks });
                  const wait = !c.ok && c.reason === "too_soon" ? c.waitSeconds ?? 0 : 0;
                  const reason = !c.ok && c.reason === "tasks_left" ? "Do the tasks above first." : null;
                  return (
                    <form action={completeLesson}>
                      <input type="hidden" name="lesson" value={lesson.key} />
                      <LessonFinish waitSeconds={wait} disabledReason={reason} />
                    </form>
                  );
                })()
              )}
            </>
          )}
        </section>
      )}

      {/* Test */}
      <section id="test" className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold">Final test</h2>
        <p className="text-sm text-slate-600">
          {TEST_QUESTION_COUNT} questions, {PASS_PERCENT}% to pass, {MAX_TEST_TRIES} tries with a day between them. Questions change each try.
        </p>
        {result && result.submitted_at && (
          <p className={`rounded-md px-3 py-2 text-sm ${result.passed ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
            {result.passed
              ? `You passed with ${result.score}%.`
              : searchParams.late
                ? `Time ran out, so this try doesn't count as a pass. You scored ${result.score}%.`
                : `You scored ${result.score}%. You need ${PASS_PERCENT}%.`}
          </p>
        )}
        {testId ? (
          <form action={submitTest} className="space-y-5">
            <input type="hidden" name="attempt" value={testId} />
            {testQuestions.map((q, i) => (
              <fieldset key={q.id} className="space-y-1">
                <legend className="text-sm font-semibold text-slate-800">
                  {i + 1}. {q.prompt}
                </legend>
                {q.options.map((o, j) => (
                  <label key={j} className="flex items-start gap-2 text-sm text-slate-700">
                    <input type="radio" name={`q_${q.id}`} value={j} required className="mt-1" />
                    <span>{o}</span>
                  </label>
                ))}
              </fieldset>
            ))}
            <button className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">Send my answers</button>
          </form>
        ) : gate.kind === "passed" ? (
          <p className="text-sm text-emerald-700">Passed.</p>
        ) : gate.kind === "lessons_left" ? (
          <p className="text-sm text-slate-500">Opens when every lesson is done.</p>
        ) : gate.kind === "in_progress" ? (
          <Link href={`?test=${gate.attemptId}#test`} className="text-sm underline">Go back to your test</Link>
        ) : gate.kind === "wait" ? (
          <p className="text-sm text-slate-500">
            Next try after {gate.until.toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })}. {gate.triesLeft} left.
          </p>
        ) : gate.kind === "out_of_tries" ? (
          <p className="text-sm text-slate-500">
            No tries left. Write to <a className="underline" href="mailto:partners@vacantless.com">partners@vacantless.com</a>.
          </p>
        ) : (
          <form action={startTest}>
            <button className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">
              Take the test
            </button>
            <span className="ml-3 text-sm text-slate-500">
              {gate.triesLeft} {gate.triesLeft === 1 ? "try" : "tries"} left.
            </span>
          </form>
        )}
      </section>

      {/* Agreement */}
      <section id="agreement" className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold">{AGREEMENT_TITLE}</h2>
        {!state.passed ? (
          <p className="text-sm text-slate-500">Opens when you pass the test.</p>
        ) : (
          <>
            <div className="max-h-96 space-y-4 overflow-y-auto rounded-md border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Version {PARTNER_AGREEMENT_VERSION}</p>
              {AGREEMENT_SECTIONS.map((s) => (
                <div key={s.heading} className="space-y-2">
                  <h3 className="text-sm font-semibold">{s.heading}</h3>
                  <Paragraphs lines={s.paragraphs} />
                </div>
              ))}
            </div>
            {state.agreement ? (
              <p className="text-sm text-emerald-700">
                Signed by {state.agreement.signed_name} on{" "}
                {new Date(state.agreement.signed_at).toLocaleDateString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium" })}. A copy went to your email.
              </p>
            ) : !agreementSigningOpen() ? (
              <p className="text-sm text-slate-500">Signing opens after the agreement&apos;s legal review. We&apos;ll email you.</p>
            ) : (
              <form action={signAgreement} className="space-y-3">
                <label className="block text-sm">
                  <span className="text-slate-700">Type your full name to sign</span>
                  <input name="signed_name" required minLength={3} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" />
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="consent" required className="mt-1" />
                  <span>I have read this agreement and I sign it electronically.</span>
                </label>
                {searchParams.sign_error && <p className="text-sm text-amber-800">Type your full name and tick the box.</p>}
                <button className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">Sign</button>
              </form>
            )}
          </>
        )}
      </section>
    </div>
  );
}
