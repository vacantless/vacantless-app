// S853: server side of the partner course (rules in lib/partner-course.ts).
// Reads use the service role scoped by user_id / organization_id; the course
// tables have no insert or update policy, so only this file writes them.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type Attempt,
  type HandsOnCheck,
  type LessonProgress,
  allLessonsDone,
  shouldTurnOnPartner,
  partnerPlanUpgrade,
  PARTNER_FREE_PLAN,
  PARTNER_PLAN_SHOWN,
} from "@/lib/partner-course";
import { AGREEMENT_SECTIONS, AGREEMENT_TITLE, PARTNER_AGREEMENT_VERSION } from "@/lib/partner-agreement";
import { sendNotificationEmail } from "@/lib/email";

export type SignedAgreement = { version: string; signed_name: string; signed_at: string };

export type CourseState = {
  progress: LessonProgress[];
  attempts: Attempt[];
  agreement: SignedAgreement | null;
  checks: Record<HandsOnCheck, boolean>;
  lessonsDone: boolean;
  passed: boolean;
  isPartner: boolean;
};

async function countRows(admin: SupabaseClient, table: string, filter: (q: any) => any): Promise<number> {
  const { count } = await filter(admin.from(table).select("id", { count: "exact", head: true }));
  return count ?? 0;
}

export async function loadHandsOnChecks(admin: SupabaseClient, orgId: string): Promise<Record<HandsOnCheck, boolean>> {
  const [rentals, times, viewings, links] = await Promise.all([
    countRows(admin, "properties", (q) => q.eq("organization_id", orgId).is("archived_at", null)),
    countRows(admin, "availability_rules", (q) => q.eq("organization_id", orgId)),
    countRows(admin, "showings", (q) => q.eq("organization_id", orgId)),
    countRows(admin, "org_invites", (q) => q.eq("referred_by_org_id", orgId).eq("source", "referral")),
  ]);
  return {
    has_rental: rentals > 0,
    viewing_times: times > 0,
    test_viewing: viewings > 0,
    referral_link: links > 0,
  };
}

export async function loadCourseState(admin: SupabaseClient, userId: string, orgId: string): Promise<CourseState> {
  const [p, a, g, o, checks] = await Promise.all([
    admin.from("partner_course_progress").select("lesson_key, started_at, completed_at").eq("user_id", userId),
    admin
      .from("partner_course_attempts")
      .select("id, started_at, submitted_at, passed, score")
      .eq("user_id", userId)
      .order("started_at", { ascending: false }),
    admin
      .from("partner_agreements")
      .select("version, signed_name, signed_at")
      .eq("user_id", userId)
      .eq("version", PARTNER_AGREEMENT_VERSION)
      .maybeSingle(),
    admin.from("organizations").select("sales_partner").eq("id", orgId).maybeSingle(),
    loadHandsOnChecks(admin, orgId),
  ]);
  const progress = (p.data as LessonProgress[] | null) ?? [];
  const attempts = (a.data as Attempt[] | null) ?? [];
  return {
    progress,
    attempts,
    agreement: (g.data as SignedAgreement | null) ?? null,
    checks,
    lessonsDone: allLessonsDone(progress),
    passed: attempts.some((x) => x.passed === true),
    isPartner: (o.data as { sales_partner: boolean | null } | null)?.sales_partner === true,
  };
}

/** The partner notice goes to Noam's Vacantless inbox. */
export const PARTNER_NOTICE_EMAIL = "noam@vacantless.com";

/**
 * Turn on organizations.sales_partner when the test is passed and the agreement
 * signed, then email Noam and the partner. Idempotent: does nothing once on.
 */
export async function turnOnPartnerIfReady(
  admin: SupabaseClient,
  input: { orgId: string; orgName: string | null; userEmail: string | null; signedName: string | null; state: CourseState },
): Promise<boolean> {
  const { state } = input;
  if (state.isPartner) return false;
  if (!shouldTurnOnPartner({ passed: state.passed, signed: !!state.agreement })) return false;
  const { error } = await admin.from("organizations").update({ sales_partner: true }).eq("id", input.orgId);
  if (error) {
    console.error("[partner-course] turn on failed", error.message);
    return false;
  }
  // S855: Growth free while a partner, no card. Only a free account moves up
  // (partnerPlanUpgrade); the eq("plan", "free") guard keeps a paying account
  // that changed in between untouched.
  const { data: planRow } = await admin.from("organizations").select("plan").eq("id", input.orgId).maybeSingle();
  if (partnerPlanUpgrade((planRow as { plan: string | null } | null)?.plan) === PARTNER_FREE_PLAN) {
    const { error: planErr } = await admin
      .from("organizations")
      .update({ plan: PARTNER_FREE_PLAN })
      .eq("id", input.orgId)
      .eq("plan", "free");
    if (planErr) console.error("[partner-course] partner plan failed", planErr.message);
  }
  const name = input.signedName ?? state.agreement?.signed_name ?? "A partner";
  const best = state.attempts.reduce((m, x) => Math.max(m, x.score ?? 0), 0);
  await Promise.allSettled([
    sendNotificationEmail({
      to_email: PARTNER_NOTICE_EMAIL,
      subject: `New sales partner: ${name}`,
      body: `${name} (${input.userEmail ?? "no email"}) passed the partner course with ${best}% and signed the Sales Partner Agreement, version ${PARTNER_AGREEMENT_VERSION}.\n\nTheir account "${input.orgName ?? ""}" is now a sales partner: their referral links earn commission, not the referral credit, and their own account is on Growth free (no card). Add them to the payout log.`,
      org_name: "Vacantless",
      brand_color: null,
      logo_url: null,
      reply_to_email: null,
    } as Parameters<typeof sendNotificationEmail>[0]),
    input.userEmail
      ? sendNotificationEmail({
          to_email: input.userEmail,
          subject: "You are a Vacantless sales partner",
          body: `You passed the course and signed the agreement. Your sign-up links on the Referrals page now earn commission, and your own account is on ${PARTNER_PLAN_SHOWN} free while you are a partner, with no card.\n\nYour signed copy of the ${AGREEMENT_TITLE} (version ${PARTNER_AGREEMENT_VERSION}), signed by ${name}:\n\n${AGREEMENT_SECTIONS.map((s) => `${s.heading}\n${s.paragraphs.join("\n")}`).join("\n\n")}\n\nQuestions: partners@vacantless.com`,
          action_label: "Open your Referrals page",
          action_url: "https://app.vacantless.com/dashboard/referrals",
          org_name: "Vacantless",
          brand_color: null,
          logo_url: null,
          reply_to_email: "partners@vacantless.com",
        } as Parameters<typeof sendNotificationEmail>[0])
      : Promise.resolve(),
  ]);
  return true;
}

export type PartnerProgressRow = {
  user_id: string;
  email: string | null;
  org_name: string | null;
  lessons_done: number;
  tries: number;
  best_score: number | null;
  passed_at: string | null;
  signed_at: string | null;
  is_partner: boolean;
};

/** For the admin console: everyone who has opened the course. */
export async function loadPartnerProgress(admin: SupabaseClient): Promise<PartnerProgressRow[]> {
  const [p, a, g] = await Promise.all([
    admin.from("partner_course_progress").select("user_id, organization_id, completed_at"),
    admin.from("partner_course_attempts").select("user_id, score, passed, submitted_at"),
    admin.from("partner_agreements").select("user_id, signed_at"),
  ]);
  const prog = (p.data as Array<{ user_id: string; organization_id: string; completed_at: string | null }> | null) ?? [];
  const tries = (a.data as Array<{ user_id: string; score: number | null; passed: boolean | null; submitted_at: string | null }> | null) ?? [];
  const signs = (g.data as Array<{ user_id: string; signed_at: string }> | null) ?? [];
  const users = new Map<string, string>();
  for (const r of prog) users.set(r.user_id, r.organization_id);
  if (!users.size) return [];
  const orgIds = Array.from(new Set(users.values()));
  const { data: orgs } = await admin.from("organizations").select("id, name, sales_partner").in("id", orgIds);
  const orgMap = new Map(((orgs as Array<{ id: string; name: string | null; sales_partner: boolean }> | null) ?? []).map((o) => [o.id, o]));
  const rows: PartnerProgressRow[] = [];
  for (const [userId, orgId] of Array.from(users.entries())) {
    const { data: u } = await admin.auth.admin.getUserById(userId);
    const mine = tries.filter((t) => t.user_id === userId);
    const pass = mine.find((t) => t.passed);
    rows.push({
      user_id: userId,
      email: u?.user?.email ?? null,
      org_name: orgMap.get(orgId)?.name ?? null,
      lessons_done: prog.filter((r) => r.user_id === userId && r.completed_at).length,
      tries: mine.length,
      best_score: mine.length ? Math.max(...mine.map((t) => t.score ?? 0)) : null,
      passed_at: pass?.submitted_at ?? null,
      signed_at: signs.find((s) => s.user_id === userId)?.signed_at ?? null,
      is_partner: orgMap.get(orgId)?.sales_partner === true,
    });
  }
  return rows.sort((x, y) => (y.passed_at ?? "").localeCompare(x.passed_at ?? "") || y.lessons_done - x.lessons_done);
}
