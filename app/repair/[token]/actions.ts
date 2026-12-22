"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveScheduleToken, recomputeCombinedAvailability } from "@/lib/visit-units-server";
import { timeStrToMinutes } from "@/lib/booking";
import { validateFixAnswer } from "@/lib/visit-outcome";
import { recordFixAnswer, torontoToday } from "@/lib/visit-outcome-server";
import {
  validateDayWindow,
  normalizeWindows,
  dedupeWindows,
  pickWindowsByKeys,
  isTenantScheduleLinkExpired,
  type DayWindow,
} from "@/lib/repair-scheduling";

// ============================================================================
// Public tenant pick-your-times submit (repair-scheduling Slice 3). The person
// opening the link has NO Vacantless session — the token IS the credential. We
// look the appointment (or, S864, one unit of a building visit) up by its token
// using the service-role admin client (an anon caller can't satisfy RLS) and only
// ever touch THAT one row's times. Non-destructive: the worst a token holder can do is set
// availability windows on their own appointment, which a logged-in operator then
// reconciles + confirms. No PII is written (date + minute windows only).
// ============================================================================

function path(token: string, status?: string): string {
  const base = `/repair/${encodeURIComponent(token)}`;
  return status ? `${base}?status=${status}` : base;
}

export async function submitTenantAvailability(formData: FormData) {
  const token = String(formData.get("token") ?? "").trim();
  if (!token) redirect("/repair/invalid?status=invalid");

  const admin = createAdminClient();
  if (!admin) redirect(path(token, "error"));

  // S864: the token is either a single-unit job's appointment link or one unit's
  // link on a building-wide visit (work_order_appointment_units).
  const view = await resolveScheduleToken(admin, token);
  if (!view) redirect(path(token, "invalid"));
  const r = { supplier_windows: view.supplier_windows, token_expires_at: view.token_expires_at };
  if (isTenantScheduleLinkExpired(r.token_expires_at)) redirect(path(token, "expired"));

  // Build availability from the supplier windows the tenant ticked, plus an
  // optional free-form "other time I'm free" row.
  const supplier = normalizeWindows(Array.isArray(r.supplier_windows) ? (r.supplier_windows as DayWindow[]) : []);
  const checkedKeys = formData.getAll("win").map((v) => String(v));
  const picked = pickWindowsByKeys(supplier, checkedKeys);

  // S864: up to three "times I'm free" rows (custom_date_1..3); the old single
  // row (custom_date) is still read. A malformed row with valid ticks or other
  // valid rows is skipped; a malformed row with nothing else valid is an error.
  let availability = picked;
  let badRow = false;
  for (const suffix of ["", "_1", "_2", "_3"]) {
    const customDate = String(formData.get(`custom_date${suffix}`) ?? "").trim();
    const customStart = timeStrToMinutes(String(formData.get(`custom_start${suffix}`) ?? ""));
    const customEnd = timeStrToMinutes(String(formData.get(`custom_end${suffix}`) ?? ""));
    if (customDate === "" && customStart == null && customEnd == null) continue;
    const v = validateDayWindow({ date: customDate, start_minute: customStart ?? -1, end_minute: customEnd ?? -1 });
    if (v.ok) availability = dedupeWindows([...availability, v.value]);
    else badRow = true;
  }
  if (availability.length === 0 && badRow) redirect(path(token, "badtime"));

  // S881r: a tenant who will be away can still answer "OK to go in" (or leave
  // a note) without claiming a time at home. Only a wholly empty answer is
  // sent back. Being away is not "home", so no time is recorded for them.
  const awayAnswer =
    view.kind === "unit" &&
    availability.length === 0 &&
    (String(formData.get("entry_ok") ?? "") === "yes" || String(formData.get("access_note") ?? "").trim() !== "");
  if (availability.length === 0 && !awayAnswer) redirect(path(token, "empty"));

  const nowIso = new Date().toISOString();
  if (view.kind === "unit" && view.unitId) {
    // S864: preferences, kept apart from availability and from notice.
    const entryRaw = String(formData.get("entry_ok") ?? "");
    const note = String(formData.get("access_note") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const { error } = await admin
      .from("work_order_appointment_units")
      .update({
        availability,
        answered_at: nowIso,
        entry_ok: entryRaw === "yes" ? true : entryRaw === "no" ? false : null,
        heads_up: formData.get("heads_up") === "1",
        access_note: note || null,
        updated_at: nowIso,
      })
      .eq("id", view.unitId);
    if (error) redirect(path(token, "error"));
    // The job's list becomes every time any answered unit can do; the repair job
    // matches the trade's windows against each unit on its own.
    await recomputeCombinedAvailability(admin, view.appointmentId);
  } else {
    const { error } = await admin
      .from("work_order_appointments")
      .update({ tenant_availability: availability, updated_at: nowIso })
      .eq("id", view.appointmentId);
    if (error) redirect(path(token, "error"));
  }

  redirect(path(token, "submitted"));
}

// S864: a unit answers whether a visit moved to under 24 hours away may go ahead
// at the new time. Only this unit's own row; "no" means entry only if home.
export async function answerVisitMove(formData: FormData) {
  const token = String(formData.get("token") ?? "").trim();
  const answer = String(formData.get("answer") ?? "");
  if (!token) redirect("/repair/invalid?status=invalid");
  if (answer !== "yes" && answer !== "no") redirect(path(token, "error"));
  const admin = createAdminClient();
  if (!admin) redirect(path(token, "error"));
  const view = await resolveScheduleToken(admin, token);
  if (!view || view.kind !== "unit" || !view.unitId) redirect(path(token, "invalid"));
  if (!view.unit?.move_asked_at) redirect(path(token));
  const { error } = await admin
    .from("work_order_appointment_units")
    .update({ move_answer: answer, updated_at: new Date().toISOString() })
    .eq("id", view.unitId);
  if (error) redirect(path(token, "error"));
  redirect(path(token, answer === "yes" ? "move_yes" : "move_no"));
}

// S882c: "Is it fixed?" after a job is closed. The tenant answers on the same
// link they used to pick times. Yes stamps the job as confirmed fixed. No keeps
// their words and reopens the job for the landlord. Nothing is sent from here
// and no technician is told: the landlord decides what happens next.
export async function answerFixCheck(formData: FormData) {
  const token = String(formData.get("token") ?? "").trim();
  if (!token) redirect("/repair/invalid?status=invalid");
  const check = validateFixAnswer(String(formData.get("answer") ?? ""), String(formData.get("words") ?? ""));
  if (!check.ok) redirect(path(token, check.code === "words" ? "fix_words" : "error"));
  const admin = createAdminClient();
  if (!admin) redirect(path(token, "error"));
  const result = await recordFixAnswer(admin, {
    token,
    answer: check.value.answer,
    words: check.value.words,
    today: torontoToday(),
    nowIso: new Date().toISOString(),
  });
  if (!result.ok) redirect(path(token, result.code === "invalid" ? "invalid" : result.code === "not_open" ? "fix_closed" : "error"));
  redirect(path(token, result.answer === "yes" ? "fix_yes" : "fix_no"));
}
