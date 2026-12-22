// ============================================================================
// S882c: the database side of visit outcomes and "Is it fixed?".
// Rules live in lib/visit-outcome.ts (pure, tested). This file only reads and
// writes. Every query carries organization_id; every write checks { error }.
//
// The same functions serve the landlord (the signed-in client, under row
// security) and the two public links (the service client, after the token has
// been matched to exactly one row). Nothing here sends a message.
// ============================================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  appendHistory,
  buildFixEntry,
  buildOutcomeEntry,
  canRecordOutcome,
  fixAnswerEffects,
  fixCheckState,
  latestOutcome,
  outcomeEffects,
  outcomeVisitDate,
  tradeCarryForward,
  tradeSaysDone,
  buildOfferEndedEntry,
  visitCalledOff,
  outcomeEntries,
  promptedKeys,
  historyList,
  FIX_CHECK_DAYS,
  type FixCheck,
  type OfferEndedReason,
  type OutcomeBy,
  type OutcomeEffects,
  type ValidOutcome,
  type VisitOutcome,
} from "@/lib/visit-outcome";
import { isTenantScheduleLinkExpired } from "@/lib/repair-scheduling";
import {
  contractorFollowUps,
  stampPrompted,
  type FollowAppointment,
  type FollowDispatch,
  type FollowJob,
  type FollowUp,
} from "@/lib/visit-outcome-followup";

const ACTIVE_DISPATCH = ["offered", "accepted", "quoted", "scheduled"];

/** A repeat of the same result inside this window is one result, not two visits. */
export const DUPLICATE_WINDOW_MS = 15 * 60_000;

const REMINDER_RESET = {
  reminder_1d_sent_at: null,
  reminder_sameday_sent_at: null,
  reminder_1d_sms_sent_at: null,
  reminder_sameday_sms_sent_at: null,
};

/** Today in Toronto, YYYY-MM-DD. */
export function torontoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

type ApptRow = {
  id: string;
  status: string;
  chosen_date: string | null;
  chosen_start_minute: number | null;
  chosen_end_minute: number | null;
  history: unknown;
  updated_at: string | null;
};

const APPT_SELECT = "id, status, chosen_date, chosen_start_minute, chosen_end_minute, history, updated_at";

/**
 * Change a visit row from what it holds NOW. The history list is read, added
 * to and written back, so two writers could each drop the other's entry. The
 * write is guarded on the `updated_at` that was read and must change exactly
 * one row; when it changes none, someone else wrote first, so the row is read
 * again and the decision is made again, once. `decide` returns the fields to
 * write (or null to write nothing) and whatever the caller wants back.
 */
export async function guardedVisitWrite<T>(
  db: SupabaseClient,
  p: { orgId: string; appointmentId: string; nowIso: string },
  decide: (row: ApptRow) => { payload: Record<string, unknown> | null; result: T },
): Promise<{ ok: true; result: T } | { ok: false }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await db
      .from("work_order_appointments")
      .select(APPT_SELECT)
      .eq("organization_id", p.orgId)
      .eq("id", p.appointmentId)
      .maybeSingle();
    if (error || !data) return { ok: false };
    const row = data as ApptRow;
    const { payload, result } = decide(row);
    if (!payload) return { ok: true, result };
    const base = db
      .from("work_order_appointments")
      .update({ ...payload, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("id", row.id);
    const guarded = row.updated_at == null ? base.is("updated_at", null) : base.eq("updated_at", row.updated_at);
    const { data: changed, error: writeErr } = await guarded.select("id");
    if (writeErr) return { ok: false };
    if (Array.isArray(changed) && changed.length === 1) return { ok: true, result };
    // Nobody's row changed: another write landed between the read and this one. Read again.
  }
  return { ok: false };
}

/** Units of a building visit lose their answer for a day that is no longer booked.
 * `link_sent_at` goes too: with it left set, the visit follow-up sweep would
 * email every unit "we have not heard which times work" although nobody asked
 * them again. The landlord asks again when the new visit is arranged. */
const UNIT_RESET = {
  answered_at: null,
  entry_ok: null,
  link_sent_at: null,
  move_asked_at: null,
  move_answer: null,
  followup_count: 0,
  followup_last_at: null,
  blocker_asked_key: null,
  blocker_asked_at: null,
};

/**
 * Void the written notices of entry already given for this visit. A notice
 * counts for a later booking until a `cancel` row is logged after it
 * (noticedUnitIds in lib/entry-notice.ts). When a booked time is dropped
 * without the usual cancel message (an ended offer, a visit that did not
 * finish), nothing logs that row, so a visit rebooked on the same day inside
 * the old window would still read the old notice as valid and tell the next
 * trade it may enter. This logs one `cancel` row per unit. It is a record
 * only: method "none", sent to nobody. Returns false when a read or the
 * insert failed.
 */
export async function voidUnitNotices(db: SupabaseClient, p: { orgId: string; appointmentId: string; why: string }): Promise<boolean> {
  const { data, error } = await db
    .from("work_order_appointment_units")
    .select("id, property_id")
    .eq("organization_id", p.orgId)
    .eq("appointment_id", p.appointmentId);
  if (error) return false;
  const units = (data ?? []) as { id: string; property_id: string | null }[];
  if (units.length === 0) return true;
  const { error: insErr } = await db.from("entry_notices").insert(
    units.map((u) => ({
      organization_id: p.orgId,
      appointment_id: p.appointmentId,
      unit_id: u.id,
      property_id: u.property_id,
      kind: "cancel",
      valid_notice: false,
      method: "none",
      sent_to: 0,
      subject: "Visit time dropped",
      body: `${p.why} No message was sent to the tenant. Earlier notices for this visit no longer count.`,
    })),
  );
  return !insErr;
}

export type ApplyOutcomeResult =
  | {
      ok: true;
      outcome: VisitOutcome;
      effects: OutcomeEffects;
      visitDate: string;
      tenancyId: string | null;
      /** The offer that was booked, when there is one the landlord can now complete. */
      scheduledDispatchId: string | null;
      /** True when the same result was already on record and nothing was added. */
      duplicate: boolean;
    }
  | { ok: false; code: "notfound" | "closed" | "not_booked" | "save_failed" };

/**
 * Record what happened at a visit and apply it.
 *  - done by the landlord: the record only; the caller then closes the job
 *    through the usual "mark complete" path.
 *  - done by the trade: the record only. Nothing closes.
 *  - not finished, nobody came: the record, then the booked time is cleared
 *    (visit, job, offer, and jobs folded into the visit) so a new visit can be
 *    booked. Units of a building visit lose their answer for the old day:
 *    permission to enter is given per visit and is not carried forward.
 * A trade can only report on its own booked offer (`tradeDispatchId`), and
 * only for a visit whose booked day has come: a trade cannot clear a visit
 * that is still ahead. That is checked here, not only on the page.
 */
export async function applyVisitOutcome(
  db: SupabaseClient,
  p: { orgId: string; workOrderId: string; value: ValidOutcome; by: OutcomeBy; today: string; nowIso: string; tradeDispatchId?: string | null },
): Promise<ApplyOutcomeResult> {
  const { data: jobRow, error: jobErr } = await db
    .from("work_orders")
    .select("id, status, tenancy_id, scheduled_for")
    .eq("organization_id", p.orgId)
    .eq("id", p.workOrderId)
    .maybeSingle();
  if (jobErr || !jobRow) return { ok: false, code: "notfound" };
  const job = jobRow as { id: string; status: string; tenancy_id: string | null; scheduled_for: string | null };
  if (!canRecordOutcome(job.status)) return { ok: false, code: "closed" };

  const { data: dispRows, error: dispErr } = await db
    .from("work_order_dispatches")
    .select("id, dispatch_status, scheduled_for, trade_name_snapshot")
    .eq("organization_id", p.orgId)
    .eq("work_order_id", job.id)
    .in("dispatch_status", ACTIVE_DISPATCH);
  if (dispErr) return { ok: false, code: "save_failed" };
  const disp = ((dispRows ?? []) as { id: string; dispatch_status: string; scheduled_for: string | null; trade_name_snapshot: string | null }[])[0] ?? null;
  if (p.by === "trade") {
    if (!p.tradeDispatchId || !disp || disp.id !== p.tradeDispatchId || disp.dispatch_status !== "scheduled") return { ok: false, code: "not_booked" };
  }

  // The visit row holds the history. Create it on first use.
  let appointmentId: string | null = null;
  {
    const { data, error } = await db
      .from("work_order_appointments")
      .select("id")
      .eq("organization_id", p.orgId)
      .eq("work_order_id", job.id)
      .maybeSingle();
    if (error) return { ok: false, code: "save_failed" };
    appointmentId = (data as { id: string } | null)?.id ?? null;
  }
  if (!appointmentId) {
    const { data, error } = await db
      .from("work_order_appointments")
      .insert({ organization_id: p.orgId, work_order_id: job.id })
      .select("id")
      .single();
    if (error || !data) return { ok: false, code: "save_failed" };
    appointmentId = (data as { id: string }).id;
  }

  const scheduledDispatchId = disp && disp.dispatch_status === "scheduled" ? disp.id : null;
  type Decided = { stop: "not_booked" } | { stop: null; visitDate: string; duplicate: boolean };
  const effects = outcomeEffects(p.value.outcome, p.by, job.status);
  const wrote = await guardedVisitWrite<Decided>(db, { orgId: p.orgId, appointmentId, nowIso: p.nowIso }, (appt) => {
    const apptBooked = appt.status === "confirmed" && !!appt.chosen_date;
    const bookedDate = apptBooked ? appt.chosen_date : disp?.dispatch_status === "scheduled" ? disp.scheduled_for : job.scheduled_for;
    const visitDate = outcomeVisitDate(bookedDate, p.today);

    // The same press twice (a double tap, a retry after a failed later write)
    // must not add a second visit to the record. "Done" repeats are the same
    // report. For the others the booked time is already cleared by the first
    // press, so a repeat is the same result again within a few minutes with
    // no visit time booked in between. (A day left on the offer or the job by
    // a failed later write does not count: the retry clears it.)
    // This runs BEFORE the booked-day check below, so a trade's double tap,
    // which arrives after the first tap cleared the booking, is harmless.
    const last = latestOutcome(appt.history);
    const sameAgain = !!last && last.outcome === p.value.outcome && last.by === p.by;
    const soon = !!last && Math.abs(Date.parse(p.nowIso) - Date.parse(last.at)) <= DUPLICATE_WINDOW_MS;
    const duplicate = sameAgain && (p.value.outcome === "done" ? last!.visit_date === visitDate && (last!.dispatch_id ?? null) === (disp?.id ?? null) : !apptBooked && soon);

    // A trade reports on a visit whose day has come. No booked day, or a day
    // still ahead, is not theirs to report on (or to clear).
    if (!duplicate && p.by === "trade" && (!bookedDate || bookedDate > p.today)) return { payload: null, result: { stop: "not_booked" } };

    const history = duplicate
      ? null
      : appendHistory(
          appt.history,
          buildOutcomeEntry({
            value: p.value,
            by: p.by,
            visitDate,
            start: apptBooked ? appt.chosen_start_minute : null,
            end: apptBooked ? appt.chosen_end_minute : null,
            nowIso: p.nowIso,
            dispatchId: disp?.id ?? null,
            tradeName: disp?.trade_name_snapshot ?? null,
          }),
        );
    const result: Decided = { stop: null, visitDate, duplicate };
    if (!effects.reopenBooking) return { payload: history ? { history } : null, result };
    // Not finished, or nobody came: record it and clear the booked time.
    return {
      payload: {
        ...(history ? { history } : {}),
        chosen_date: null,
        chosen_start_minute: null,
        chosen_end_minute: null,
        status: "collecting",
        trade_confirmed_at: null,
        // The tenant's times were for the old day. Kept, they would read as
        // "the tenant has answered" for a visit nobody has asked about yet.
        tenant_availability: [],
        ...REMINDER_RESET,
      },
      result,
    };
  });
  if (!wrote.ok) return { ok: false, code: "save_failed" };
  if (wrote.result.stop) return { ok: false, code: wrote.result.stop };
  const { visitDate, duplicate } = wrote.result;

  if (!effects.reopenBooking) {
    return { ok: true, outcome: p.value.outcome, effects, visitDate, tenancyId: job.tenancy_id, scheduledDispatchId, duplicate };
  }

  {
    const { error } = await db
      .from("work_orders")
      .update({ scheduled_for: null, ...(effects.jobStatus ? { status: effects.jobStatus } : {}), updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("id", job.id);
    if (error) return { ok: false, code: "save_failed" };
  }
  {
    // Jobs folded into this visit are rebooked with it.
    const { error } = await db
      .from("work_orders")
      .update({ scheduled_for: null, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("visit_appointment_id", appointmentId);
    if (error) return { ok: false, code: "save_failed" };
  }
  if (disp) {
    // The offer stays open and un-booked. Nothing is sent to the trade here;
    // the landlord rebooks, or cancels the offer with the usual button.
    const { error } = await db
      .from("work_order_dispatches")
      .update({ scheduled_for: null, schedule_confirmed_at: null, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("id", disp.id);
    if (error) return { ok: false, code: "save_failed" };
  }
  {
    const { error } = await db
      .from("work_order_appointment_units")
      .update({ ...UNIT_RESET, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("appointment_id", appointmentId);
    if (error) return { ok: false, code: "save_failed" };
  }
  // The notice given for that visit is used up: a return visit needs its own.
  // This runs on a repeat too. A repeat is often the retry after a unit update
  // or this very insert failed; skipping it there would leave the old notice
  // counting. Voiding twice is harmless: a second cancel row changes nothing.
  {
    const voided = await voidUnitNotices(db, { orgId: p.orgId, appointmentId, why: p.value.outcome === "no_show" ? "Nobody came to the booked visit." : "The booked visit did not finish the job." });
    if (!voided) return { ok: false, code: "save_failed" };
  }
  return { ok: true, outcome: p.value.outcome, effects, visitDate, tenancyId: job.tenancy_id, scheduledDispatchId: null, duplicate };
}

// --- A confirmed visit whose offer ended ----------------------------------------

/**
 * The trade's offer was cancelled or declined (or the job was sent to the
 * stand-in). If a visit time was confirmed with that trade it must not stay
 * confirmed: the reminder cron reads only the visit row and would remind the
 * tenant of a visit with no trade. This drops the time (kept in the history
 * with why), resets the reminder stamps, clears the units' answers and link
 * stamps, and clears the day on jobs folded into the visit.
 *
 * It messages NOBODY. It returns the day the tenant had been told, so the
 * caller can tell the landlord "The tenant was told <day>. Let them know."
 * A job that only rides on another job's building visit is left alone: that
 * visit belongs to the other job.
 */
export async function releaseVisitForEndedOffer(
  db: SupabaseClient,
  p: { orgId: string; workOrderId: string; nowIso: string; reason: OfferEndedReason },
): Promise<{ ok: boolean; toldDay: string | null }> {
  const { data, error } = await db
    .from("work_order_appointments")
    .select("id")
    .eq("organization_id", p.orgId)
    .eq("work_order_id", p.workOrderId)
    .maybeSingle();
  if (error) return { ok: false, toldDay: null };
  const appointmentId = (data as { id: string } | null)?.id ?? null;
  if (!appointmentId) return { ok: true, toldDay: null };

  let retryOfCallOffAt: string | null = null;
  const wrote = await guardedVisitWrite<string | null>(db, { orgId: p.orgId, appointmentId, nowIso: p.nowIso }, (appt) => {
    retryOfCallOffAt = null;
    if (appt.status !== "confirmed" || !appt.chosen_date) {
      // Nothing is confirmed now. If this visit was called off a few minutes
      // ago, this is the retry after a later step failed (the unit reset or
      // the notice void): carry on to those steps instead of stopping here,
      // or the old notice would go on counting. Each step is safe to repeat.
      const off = visitCalledOff(appt.history, null);
      const retry = !!off && Math.abs(Date.parse(p.nowIso) - Date.parse(off.at)) <= DUPLICATE_WINDOW_MS;
      if (retry) retryOfCallOffAt = off!.at;
      return { payload: null, result: retry ? off!.day : null };
    }
    return {
      payload: {
        chosen_date: null,
        chosen_start_minute: null,
        chosen_end_minute: null,
        status: "collecting",
        trade_confirmed_at: null,
        // The tenant's times were for the old day. Kept, they would read as
        // "the tenant has answered" for a visit nobody has asked about yet.
        tenant_availability: [],
        ...REMINDER_RESET,
        history: appendHistory(
          appt.history,
          buildOfferEndedEntry({ date: appt.chosen_date, start: appt.chosen_start_minute, end: appt.chosen_end_minute, nowIso: p.nowIso, reason: p.reason }),
        ),
      },
      result: appt.chosen_date,
    };
  });
  if (!wrote.ok) return { ok: false, toldDay: null };
  if (!wrote.result) return { ok: true, toldDay: null };
  if (retryOfCallOffAt) {
    // Not a retry after all when a unit was asked again since the call-off: a
    // second offer ending inside the window must not wipe fresh answers or
    // repeat the old "the tenant was told" day.
    const { data: unitRows, error: unitReadErr } = await db
      .from("work_order_appointment_units")
      .select("link_sent_at")
      .eq("organization_id", p.orgId)
      .eq("appointment_id", appointmentId);
    if (unitReadErr) return { ok: false, toldDay: null };
    const callOffAt = retryOfCallOffAt as string;
    const askedSince = ((unitRows ?? []) as { link_sent_at: string | null }[]).some((u) => !!u.link_sent_at && u.link_sent_at > callOffAt);
    if (askedSince) return { ok: true, toldDay: null };
  }
  let ok = true;
  {
    const { error: unitErr } = await db
      .from("work_order_appointment_units")
      .update({ ...UNIT_RESET, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("appointment_id", appointmentId);
    if (unitErr) ok = false;
  }
  {
    const { error: foldErr } = await db
      .from("work_orders")
      .update({ scheduled_for: null, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("visit_appointment_id", appointmentId);
    if (foldErr) ok = false;
  }
  // The old written notice must stop counting, or a visit rebooked on the same
  // day inside the old window would tell the next trade the unit has notice.
  if (!(await voidUnitNotices(db, { orgId: p.orgId, appointmentId, why: "The trade's offer ended, so the booked visit is off." }))) ok = false;
  return { ok, toldDay: wrote.result };
}

// --- Stale booked dates (S882c, second review) --------------------------------

/**
 * When a visit is cleared or cancelled, or an offer is cancelled or declined,
 * the booked day must not stay behind on the job or on the open offer, or the
 * job still looks booked. Clears work_orders.scheduled_for (`job`) and the
 * open offer's scheduled_for (`offer`). Returns false when a write failed.
 */
export async function clearBookedDates(
  db: SupabaseClient,
  p: { orgId: string; workOrderId: string; nowIso: string; job: boolean; offer: boolean },
): Promise<boolean> {
  let ok = true;
  if (p.job) {
    const { error } = await db
      .from("work_orders")
      .update({ scheduled_for: null, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("id", p.workOrderId);
    if (error) ok = false;
  }
  if (p.offer) {
    const { error } = await db
      .from("work_order_dispatches")
      .update({ scheduled_for: null, schedule_confirmed_at: null, updated_at: p.nowIso })
      .eq("organization_id", p.orgId)
      .eq("work_order_id", p.workOrderId)
      .in("dispatch_status", ACTIVE_DISPATCH);
    if (error) ok = false;
  }
  return ok;
}

// --- The trade's job link -----------------------------------------------------

export type TradeDispatchRef = {
  dispatchId: string;
  orgId: string;
  workOrderId: string;
  status: string;
  scheduledFor: string | null;
  expired: boolean;
};

/** The one offer a job link points at, or null. */
export async function dispatchByToken(admin: SupabaseClient, token: string, nowMs: number = Date.now()): Promise<TradeDispatchRef | null> {
  if (!token) return null;
  const { data, error } = await admin
    .from("work_order_dispatches")
    .select("id, organization_id, work_order_id, dispatch_status, scheduled_for, token_expires_at")
    .eq("trade_access_token", token)
    .maybeSingle();
  if (error || !data) return null;
  const d = data as { id: string; organization_id: string; work_order_id: string; dispatch_status: string; scheduled_for: string | null; token_expires_at: string | null };
  const exp = d.token_expires_at ? Date.parse(d.token_expires_at) : NaN;
  return {
    dispatchId: d.id,
    orgId: d.organization_id,
    workOrderId: d.work_order_id,
    status: d.dispatch_status,
    scheduledFor: d.scheduled_for,
    expired: Number.isFinite(exp) ? exp <= nowMs : true,
  };
}

export type TradeOutcomeView = {
  /** The trade can report how the visit went now. */
  canReport: boolean;
  /** The trade already said the work is done. */
  saidDone: boolean;
  /** An earlier visit did not finish the job and no new time is booked. */
  awaitingReturn: boolean;
  /** Earlier visits, safe for the trade to read. */
  carry: string[];
};

/** What the trade's page shows about visits so far. Null when the link matches nothing. */
export async function loadTradeOutcomeView(admin: SupabaseClient, token: string, today: string): Promise<TradeOutcomeView | null> {
  const ref = await dispatchByToken(admin, token);
  if (!ref || ref.expired) return null;
  const [{ data: appt }, { data: job }] = await Promise.all([
    admin
      .from("work_order_appointments")
      .select("status, chosen_date, history")
      .eq("organization_id", ref.orgId)
      .eq("work_order_id", ref.workOrderId)
      .maybeSingle(),
    admin.from("work_orders").select("status").eq("organization_id", ref.orgId).eq("id", ref.workOrderId).maybeSingle(),
  ]);
  const a = appt as { status: string; chosen_date: string | null; history: unknown } | null;
  const jobStatus = (job as { status: string } | null)?.status ?? "";
  const history = a?.history ?? [];
  const booked = a && a.status === "confirmed" && a.chosen_date ? a.chosen_date : ref.scheduledFor;
  const saidDone = !!tradeSaysDone(history, jobStatus, { dispatchId: ref.dispatchId, bookedDay: booked ?? null });
  const last = latestOutcome(history);
  const open = canRecordOutcome(jobStatus) && ref.status === "scheduled";
  return {
    canReport: open && !!booked && booked <= today && !saidDone,
    saidDone,
    awaitingReturn: open && !booked && !!last && last.outcome !== "done",
    carry: tradeCarryForward(history, ref.dispatchId),
  };
}

// --- The tenant's "Is it fixed?" ----------------------------------------------

export type FixCheckView = {
  orgId: string;
  appointmentId: string;
  workOrderId: string;
  jobStatus: string;
  completedOn: string | null;
  history: unknown;
  /** The unit's row id when the link is one unit of a building visit. */
  unitId: string | null;
  /** That unit's address. */
  where: string | null;
  /** The link's own expiry has passed. */
  linkExpired: boolean;
  check: FixCheck;
};

/**
 * Match a tenant link (/repair/<token>) to its job and say where "Is it
 * fixed?" stands FOR THAT LINK. The link is the same one the tenant used to
 * pick times: a single-unit job's link, or one unit's link on a building
 * visit. A unit is judged by its own answer; an expired link is not asked.
 */
export async function loadFixCheck(admin: SupabaseClient, token: string, today: string, nowMs: number = Date.now()): Promise<FixCheckView | null> {
  if (!token) return null;
  let appointmentId: string | null = null;
  let orgId: string | null = null;
  let unitId: string | null = null;
  let where: string | null = null;
  let expiresAt: string | null = null;
  {
    const { data } = await admin.from("work_order_appointments").select("id, organization_id, token_expires_at").eq("tenant_access_token", token).maybeSingle();
    if (data) {
      const a = data as { id: string; organization_id: string; token_expires_at: string | null };
      appointmentId = a.id;
      orgId = a.organization_id;
      expiresAt = a.token_expires_at;
    }
  }
  if (!appointmentId) {
    const { data } = await admin
      .from("work_order_appointment_units")
      .select("id, appointment_id, organization_id, token_expires_at, property:properties(address)")
      .eq("access_token", token)
      .maybeSingle();
    if (!data) return null;
    const u = data as unknown as {
      id: string;
      appointment_id: string;
      organization_id: string;
      token_expires_at: string | null;
      property: { address: string | null } | { address: string | null }[] | null;
    };
    appointmentId = u.appointment_id;
    orgId = u.organization_id;
    unitId = u.id;
    expiresAt = u.token_expires_at;
    const prop = Array.isArray(u.property) ? u.property[0] : u.property;
    where = prop?.address ?? null;
  }
  if (!appointmentId || !orgId) return null;
  const { data: appt } = await admin
    .from("work_order_appointments")
    .select("id, work_order_id, history")
    .eq("organization_id", orgId)
    .eq("id", appointmentId)
    .maybeSingle();
  if (!appt) return null;
  const a = appt as { id: string; work_order_id: string; history: unknown };
  const { data: job } = await admin
    .from("work_orders")
    .select("id, status, completed_on")
    .eq("organization_id", orgId)
    .eq("id", a.work_order_id)
    .maybeSingle();
  if (!job) return null;
  const j = job as { id: string; status: string; completed_on: string | null };
  const linkExpired = isTenantScheduleLinkExpired(expiresAt, new Date(nowMs));
  return {
    orgId,
    appointmentId: a.id,
    workOrderId: j.id,
    jobStatus: j.status,
    completedOn: j.completed_on,
    history: a.history,
    unitId,
    where,
    linkExpired,
    check: fixCheckState({ jobStatus: j.status, completedOn: j.completed_on, history: a.history, today, unitId, linkExpired }),
  };
}

export type FixAnswerResult =
  | { ok: true; answer: "yes" | "no"; reopened: boolean }
  | { ok: false; code: "invalid" | "not_open" | "save_failed" };

/**
 * Save the tenant's answer. Only while the question is open for this link
 * (the job is closed, this link has not answered since, the window is open and
 * the link has not expired). "Yes" stamps it for this unit. "No" keeps their
 * words and the close date, and reopens the job for the landlord. No trade is
 * told and nothing is sent.
 */
export async function recordFixAnswer(
  admin: SupabaseClient,
  p: { token: string; answer: "yes" | "no"; words: string | null; today: string; nowIso: string },
): Promise<FixAnswerResult> {
  const nowMs = Date.parse(p.nowIso);
  const view = await loadFixCheck(admin, p.token, p.today, Number.isFinite(nowMs) ? nowMs : Date.now());
  if (!view) return { ok: false, code: "invalid" };
  if (view.check.state !== "ask") return { ok: false, code: "not_open" };
  const effects = fixAnswerEffects(p.answer);
  const wrote = await guardedVisitWrite<boolean>(admin, { orgId: view.orgId, appointmentId: view.appointmentId, nowIso: p.nowIso }, (appt) => {
    // Decided again on the row as it is now: a second tap, or another unit's
    // answer landing first, must not be lost or doubled.
    const still = fixCheckState({ jobStatus: view.jobStatus, completedOn: view.completedOn, history: appt.history, today: p.today, unitId: view.unitId, linkExpired: view.linkExpired });
    if (still.state !== "ask") return { payload: null, result: false };
    return {
      payload: {
        history: appendHistory(
          appt.history,
          buildFixEntry({ answer: p.answer, words: p.words, nowIso: p.nowIso, where: view.where, unitId: view.unitId, wasCompletedOn: view.completedOn }),
        ),
      },
      result: true,
    };
  });
  if (!wrote.ok) return { ok: false, code: "save_failed" };
  if (!wrote.result) return { ok: false, code: "not_open" };
  if (effects.reopenJob) {
    const { error } = await admin
      .from("work_orders")
      .update({ status: "in_progress", completed_on: null, updated_at: p.nowIso })
      .eq("organization_id", view.orgId)
      .eq("id", view.workOrderId)
      .eq("status", "completed");
    if (error) return { ok: false, code: "save_failed" };
  }
  return { ok: true, answer: p.answer, reopened: effects.reopenJob };
}

/**
 * Make sure a closed job has a tenant link that lasts through the "Is it
 * fixed?" window. Returns the link's token, or null when the job has no
 * visit row and none could be made. Never shortens a link's life. Unit links
 * of a building visit are stretched to the same day.
 */
export async function ensureFixCheckToken(
  db: SupabaseClient,
  p: { orgId: string; workOrderId: string; nowMs: number; newToken: () => string },
): Promise<string | null> {
  const until = new Date(p.nowMs + FIX_CHECK_DAYS * 86_400_000).toISOString();
  const nowIso = new Date(p.nowMs).toISOString();
  const { data, error } = await db
    .from("work_order_appointments")
    .select("id, tenant_access_token, token_expires_at")
    .eq("organization_id", p.orgId)
    .eq("work_order_id", p.workOrderId)
    .maybeSingle();
  if (error) return null;
  const row = data as { id: string; tenant_access_token: string | null; token_expires_at: string | null } | null;
  if (!row) {
    const token = p.newToken();
    const { error: insErr } = await db
      .from("work_order_appointments")
      .insert({ organization_id: p.orgId, work_order_id: p.workOrderId, tenant_access_token: token, token_expires_at: until });
    return insErr ? null : token;
  }
  {
    const { error: unitErr } = await db
      .from("work_order_appointment_units")
      .update({ token_expires_at: until, updated_at: nowIso })
      .eq("organization_id", p.orgId)
      .eq("appointment_id", row.id)
      .lt("token_expires_at", until);
    if (unitErr) return null;
  }
  const token = row.tenant_access_token ?? p.newToken();
  const keep = row.tenant_access_token && row.token_expires_at && Date.parse(row.token_expires_at) >= Date.parse(until);
  if (keep) return token;
  // Only the link fields change here, not the history, so no history guard is needed.
  const { error: updErr } = await db
    .from("work_order_appointments")
    .update({ tenant_access_token: token, token_expires_at: until })
    .eq("organization_id", p.orgId)
    .eq("id", row.id);
  return updErr ? null : token;
}

// --- Follow-ups (for the lead's sweep and the open list) ----------------------

/**
 * Read one account's open jobs and decide the follow-ups. Reads only.
 * THROWS when any of its reads fails. A failed visit read would otherwise
 * look like "no result recorded" and raise "the visit has no result yet" for a
 * visit that has one. Callers treat a throw as "this account was not checked".
 */
export async function loadContractorFollowUps(db: SupabaseClient, orgId: string, today: string, nowMs: number): Promise<FollowUp[]> {
  const { data: jobData, error: jobErr } = await db
    .from("work_orders")
    .select("id, title, status, priority")
    .eq("organization_id", orgId)
    .in("status", ["open", "assigned", "in_progress"])
    .limit(1000);
  if (jobErr) throw new Error(`follow-ups: could not read jobs: ${jobErr.message}`);
  const jobs = (jobData ?? []) as FollowJob[];
  if (jobs.length === 0) return [];
  const ids = jobs.map((j) => j.id);
  const [apptRes, dispRes] = await Promise.all([
    db.from("work_order_appointments").select("work_order_id, status, chosen_date, history").eq("organization_id", orgId).in("work_order_id", ids),
    db
      .from("work_order_dispatches")
      .select("id, work_order_id, dispatch_status, scheduled_for, offered_at, trade_name:trade_name_snapshot")
      .eq("organization_id", orgId)
      .in("work_order_id", ids)
      .in("dispatch_status", ACTIVE_DISPATCH),
  ]);
  if (apptRes.error) throw new Error(`follow-ups: could not read visits: ${apptRes.error.message}`);
  if (dispRes.error) throw new Error(`follow-ups: could not read offers: ${dispRes.error.message}`);
  return contractorFollowUps({
    jobs,
    appointments: (apptRes.data ?? []) as FollowAppointment[],
    dispatches: (dispRes.data ?? []) as unknown as FollowDispatch[],
    today,
    nowMs,
  });
}

/**
 * Claim follow-ups before a sweep sends them. Each key is stamped in the
 * visit's history under the updated_at guard, and only the keys THIS call
 * newly stamped come back. Two runs at once: the second re-reads, finds the
 * keys stamped, and gets none, so one message goes. A job with no visit row
 * gets one (it only holds the stamp). A failed write claims nothing for that
 * job.
 */
export async function claimFollowUps(db: SupabaseClient, orgId: string, raise: readonly FollowUp[], nowIso: string): Promise<FollowUp[]> {
  const byJob = new Map<string, FollowUp[]>();
  for (const f of raise) byJob.set(f.workOrderId, [...(byJob.get(f.workOrderId) ?? []), f]);
  const claimed: FollowUp[] = [];
  for (const [workOrderId, list] of byJob) {
    const keys = list.map((f) => f.key);
    const { data, error } = await db
      .from("work_order_appointments")
      .select("id")
      .eq("organization_id", orgId)
      .eq("work_order_id", workOrderId)
      .maybeSingle();
    if (error) continue;
    let appointmentId = (data as { id: string } | null)?.id ?? null;
    if (!appointmentId) {
      // The unique index on work_order_id lets one runner make the row; the other's insert fails and claims nothing.
      const { data: made, error: insErr } = await db
        .from("work_order_appointments")
        .insert({ organization_id: orgId, work_order_id: workOrderId, history: stampPrompted([], keys, nowIso) })
        .select("id")
        .single();
      if (!insErr && made) claimed.push(...list);
      continue;
    }
    const wrote = await guardedVisitWrite<string[]>(db, { orgId, appointmentId, nowIso }, (appt) => {
      const have = promptedKeys(appt.history);
      // Decided again on the row as it is now. A result recorded between the
      // load and this claim means "the visit has no result yet" is no longer
      // true, so that key is dropped, not claimed and not sent.
      const results = outcomeEntries(appt.history);
      const stale = new Set(list.filter((f) => f.kind === "visit_no_outcome" && !!f.due && results.some((e) => e.visit_date >= (f.due as string))).map((f) => f.key));
      const fresh = keys.filter((k) => !have.has(k) && !stale.has(k));
      return { payload: fresh.length > 0 ? { history: stampPrompted(appt.history, fresh, nowIso) } : null, result: fresh };
    });
    if (wrote.ok) claimed.push(...list.filter((f) => wrote.result.includes(f.key)));
  }
  return claimed;
}

/**
 * Give claims back after a send that reached nobody, so the next run tries
 * again. Removes only these keys' stamps. Returns false when a write failed
 * (the items then stay stamped and are not raised again by the sweep; they
 * still show on What's open).
 */
export async function releaseFollowUps(db: SupabaseClient, orgId: string, claimed: readonly FollowUp[], nowIso: string): Promise<boolean> {
  const byJob = new Map<string, string[]>();
  for (const f of claimed) byJob.set(f.workOrderId, [...(byJob.get(f.workOrderId) ?? []), f.key]);
  let ok = true;
  for (const [workOrderId, keys] of byJob) {
    const { data, error } = await db
      .from("work_order_appointments")
      .select("id")
      .eq("organization_id", orgId)
      .eq("work_order_id", workOrderId)
      .maybeSingle();
    const appointmentId = (data as { id: string } | null)?.id ?? null;
    if (error || !appointmentId) {
      ok = false;
      continue;
    }
    const drop = new Set(keys);
    const wrote = await guardedVisitWrite<true>(db, { orgId, appointmentId, nowIso }, (appt) => ({
      payload: {
        history: historyList(appt.history).filter((e) => !(e && typeof e === "object" && (e as { kind?: string }).kind === "prompted" && drop.has(String((e as { key?: unknown }).key)))),
      },
      result: true,
    }));
    if (!wrote.ok) ok = false;
  }
  return ok;
}

/**
 * Stamp follow-ups as raised, so a sweep raises each one once. A job with no
 * visit row gets one (it only holds the stamp). Returns how many jobs were
 * stamped; a failed write is skipped and reported by the count.
 */
export async function markFollowUpsPrompted(db: SupabaseClient, orgId: string, raised: readonly FollowUp[], nowIso: string): Promise<number> {
  const byJob = new Map<string, string[]>();
  for (const f of raised) byJob.set(f.workOrderId, [...(byJob.get(f.workOrderId) ?? []), f.key]);
  let done = 0;
  for (const [workOrderId, keys] of byJob) {
    const { data, error } = await db
      .from("work_order_appointments")
      .select("id, history")
      .eq("organization_id", orgId)
      .eq("work_order_id", workOrderId)
      .maybeSingle();
    if (error) continue;
    const row = data as { id: string; history: unknown } | null;
    if (!row) {
      const { error: insErr } = await db
        .from("work_order_appointments")
        .insert({ organization_id: orgId, work_order_id: workOrderId, history: stampPrompted([], keys, nowIso) });
      if (!insErr) done += 1;
      continue;
    }
    const wrote = await guardedVisitWrite<true>(db, { orgId, appointmentId: row.id, nowIso }, (appt) => ({
      payload: { history: stampPrompted(appt.history, keys, nowIso) },
      result: true,
    }));
    if (wrote.ok) done += 1;
  }
  return done;
}
