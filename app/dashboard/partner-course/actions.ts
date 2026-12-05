"use server";

// S853: partner course writes. Every rule is checked here on server time
// (lib/partner-course.ts); the tables accept writes only from the service role.

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getRequestUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentOrg } from "@/lib/org";
import {
  LESSONS,
  PARTNER_COURSE_PATH,
  QUESTIONS,
  TEST_TIME_LIMIT_MS,
  canCompleteLesson,
  drawQuestions,
  gradeTest,
  lessonStates,
  sha256,
  testGate,
} from "@/lib/partner-course";
import {
  PARTNER_AGREEMENT_VERSION,
  agreementSigningOpen,
  agreementText,
  validatePartnerSignature,
} from "@/lib/partner-agreement";
import { loadCourseState, turnOnPartnerIfReady } from "@/lib/partner-course-server";

async function context() {
  const user = await getRequestUser();
  const org = await getCurrentOrg();
  const admin = createAdminClient();
  if (!user || !org || !admin) redirect("/login");
  return { user, org, admin };
}

export async function openLesson(formData: FormData) {
  const key = String(formData.get("lesson") ?? "");
  const { user, org, admin } = await context();
  if (!LESSONS.some((l) => l.key === key)) redirect(PARTNER_COURSE_PATH);
  const state = await loadCourseState(admin, user.id, org.id);
  if (lessonStates(state.progress)[key] !== "open") redirect(PARTNER_COURSE_PATH);
  await admin
    .from("partner_course_progress")
    .upsert(
      { user_id: user.id, organization_id: org.id, lesson_key: key },
      { onConflict: "user_id,lesson_key", ignoreDuplicates: true },
    );
  redirect(`${PARTNER_COURSE_PATH}?lesson=${encodeURIComponent(key)}`);
}

export async function completeLesson(formData: FormData) {
  const key = String(formData.get("lesson") ?? "");
  const { user, org, admin } = await context();
  const state = await loadCourseState(admin, user.id, org.id);
  const check = canCompleteLesson({ lessonKey: key, progress: state.progress, now: new Date(), checksDone: state.checks });
  const back = `${PARTNER_COURSE_PATH}?lesson=${encodeURIComponent(key)}`;
  if (!check.ok) {
    redirect(`${back}&error=${check.reason}`);
  }
  await admin
    .from("partner_course_progress")
    .update({ completed_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("lesson_key", key)
    .is("completed_at", null);
  revalidatePath(PARTNER_COURSE_PATH);
  redirect(PARTNER_COURSE_PATH);
}

export async function startTest() {
  const { user, org, admin } = await context();
  const state = await loadCourseState(admin, user.id, org.id);
  const gate = testGate({ lessonsDone: state.lessonsDone, attempts: state.attempts, now: new Date() });
  if (gate.kind === "in_progress") redirect(`${PARTNER_COURSE_PATH}?test=${gate.attemptId}`);
  if (gate.kind !== "ready") redirect(PARTNER_COURSE_PATH);
  const { data, error } = await admin
    .from("partner_course_attempts")
    .insert({ user_id: user.id, organization_id: org.id, question_ids: drawQuestions() })
    .select("id")
    .single();
  if (error || !data) redirect(`${PARTNER_COURSE_PATH}?error=test_failed`);
  redirect(`${PARTNER_COURSE_PATH}?test=${(data as { id: string }).id}`);
}

export async function submitTest(formData: FormData) {
  const attemptId = String(formData.get("attempt") ?? "");
  const { user, org, admin } = await context();
  const { data } = await admin
    .from("partner_course_attempts")
    .select("id, user_id, started_at, submitted_at, question_ids")
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .maybeSingle();
  const row = data as { id: string; started_at: string; submitted_at: string | null; question_ids: string[] } | null;
  if (!row || row.submitted_at) redirect(PARTNER_COURSE_PATH);
  const late = Date.now() - new Date(row.started_at).getTime() > TEST_TIME_LIMIT_MS;
  const answers: Record<string, number> = {};
  for (const id of row.question_ids) {
    const v = formData.get(`q_${id}`);
    if (v !== null && QUESTIONS.some((q) => q.id === id)) answers[id] = Number(v);
  }
  const grade = gradeTest(row.question_ids, answers);
  const passed = grade.passed && !late;
  await admin
    .from("partner_course_attempts")
    .update({ answers, submitted_at: new Date().toISOString(), score: grade.percent, passed })
    .eq("id", row.id)
    .is("submitted_at", null);
  if (passed) {
    const state = await loadCourseState(admin, user.id, org.id);
    await turnOnPartnerIfReady(admin, { orgId: org.id, orgName: org.name, userEmail: user.email ?? null, signedName: null, state });
  }
  revalidatePath(PARTNER_COURSE_PATH);
  redirect(`${PARTNER_COURSE_PATH}?result=${row.id}${late ? "&late=1" : ""}`);
}

export async function signAgreement(formData: FormData) {
  const { user, org, admin } = await context();
  if (!agreementSigningOpen()) redirect(`${PARTNER_COURSE_PATH}?error=signing_closed`);
  const signedName = String(formData.get("signed_name") ?? "").trim();
  const consent = formData.get("consent") === "on";
  const check = validatePartnerSignature({ signedName, consent, accountName: org.name });
  if (!check.ok) redirect(`${PARTNER_COURSE_PATH}?sign_error=${check.reason}#agreement`);
  const state = await loadCourseState(admin, user.id, org.id);
  if (!state.passed) redirect(PARTNER_COURSE_PATH);
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || null;
  const { error } = await admin.from("partner_agreements").upsert(
    {
      user_id: user.id,
      organization_id: org.id,
      version: PARTNER_AGREEMENT_VERSION,
      text_sha256: sha256(agreementText()),
      signed_name: signedName.slice(0, 200),
      signer_email: user.email ?? null,
      ip,
      user_agent: (h.get("user-agent") ?? "").slice(0, 400) || null,
    },
    { onConflict: "user_id,version", ignoreDuplicates: true },
  );
  if (error) redirect(`${PARTNER_COURSE_PATH}?sign_error=failed#agreement`);
  const after = await loadCourseState(admin, user.id, org.id);
  await turnOnPartnerIfReady(admin, { orgId: org.id, orgName: org.name, userEmail: user.email ?? null, signedName, state: after });
  revalidatePath(PARTNER_COURSE_PATH);
  redirect(`${PARTNER_COURSE_PATH}?signed=1`);
}
