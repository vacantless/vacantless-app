// ============================================================================
// S882c: contractor follow-ups. Pure decisions: plain rows and `today` in, what
// to raise with the landlord out. Nothing here sends or saves.
//
// Each follow-up has a stable key, so raising it twice is the same follow-up:
//   visit-outcome:<job>:<day>     a booked day passed with no result recorded
//   part-due:<job>:<day>          the day a part was expected has passed
//   return-visit:<job>:<day>      a return visit is still not booked
//   trade-done:<job>:<day>        the trade says done, the landlord has not confirmed
//   not-fixed:<job>:<time>        the tenant says it is not fixed
//   offer-quiet:<offer>           a trade offer with no answer
//
// `prompted` is true when that key is already stamped in the visit's history
// ({ kind: "prompted", key }) or passed in `alreadyPrompted`. A sweep emails
// only the ones not prompted, then stamps them (stampPrompted). A list page
// can show all of them: they stay until the landlord acts.
// Tested in scripts/test-s882c-followup.ts.
// ============================================================================
import {
  appendHistory,
  canRecordOutcome,
  fixCheckState,
  latestOutcome,
  outcomeEntries,
  pendingPart,
  promptedKeys,
  shortDay,
  tradeSaysDone,
} from "./visit-outcome";

/** A normal offer with no answer is raised after this many hours. Same as What's open. */
export const OFFER_QUIET_HOURS = 24;
/** An urgent one after this many. */
export const OFFER_QUIET_HOURS_URGENT = 1;
/** A return visit still not booked this many days after the last visit is raised. */
export const RETURN_VISIT_GRACE_DAYS = 2;

export type FollowJob = { id: string; title: string | null; status: string; priority?: string | null };
export type FollowAppointment = { work_order_id: string; status: string; chosen_date: string | null; history: unknown };
export type FollowDispatch = {
  id: string;
  work_order_id: string;
  dispatch_status: string;
  scheduled_for: string | null;
  offered_at: string | null;
  trade_name: string | null;
};

export type FollowUpKind = "visit_no_outcome" | "part_due" | "return_unbooked" | "trade_says_done" | "not_fixed" | "offer_no_answer";

export type FollowUp = {
  key: string;
  kind: FollowUpKind;
  workOrderId: string;
  dispatchId: string | null;
  title: string;
  /** One plain sentence or two for the landlord. */
  line: string;
  /** The day it became due, YYYY-MM-DD. */
  due: string | null;
  /** Already raised once. A sweep skips these. */
  prompted: boolean;
};

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map((n) => parseInt(n, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** The day a visit is booked for now, or null. */
export function bookedDay(appt: FollowAppointment | null | undefined, dispatch: FollowDispatch | null | undefined, jobScheduledFor?: string | null): string | null {
  if (appt && appt.status === "confirmed" && appt.chosen_date) return appt.chosen_date;
  if (dispatch && dispatch.dispatch_status === "scheduled" && dispatch.scheduled_for) return dispatch.scheduled_for;
  return jobScheduledFor ?? null;
}

export function contractorFollowUps(p: {
  jobs: readonly FollowJob[];
  appointments: readonly FollowAppointment[];
  dispatches: readonly FollowDispatch[];
  /** YYYY-MM-DD in the account's time zone. */
  today: string;
  nowMs: number;
  alreadyPrompted?: ReadonlySet<string>;
}): FollowUp[] {
  const apptByJob = new Map(p.appointments.map((a) => [a.work_order_id, a]));
  const activeByJob = new Map<string, FollowDispatch>();
  for (const d of p.dispatches) {
    if (["offered", "accepted", "quoted", "scheduled"].includes(d.dispatch_status)) activeByJob.set(d.work_order_id, d);
  }
  const out: FollowUp[] = [];
  const seen = new Set<string>();
  const push = (f: Omit<FollowUp, "prompted">, stamped: ReadonlySet<string>) => {
    if (seen.has(f.key)) return;
    seen.add(f.key);
    out.push({ ...f, prompted: stamped.has(f.key) || !!p.alreadyPrompted?.has(f.key) });
  };

  for (const job of p.jobs) {
    if (!canRecordOutcome(job.status)) continue;
    const appt = apptByJob.get(job.id) ?? null;
    const disp = activeByJob.get(job.id) ?? null;
    const history = appt?.history ?? [];
    const stamped = promptedKeys(history);
    const title = (job.title ?? "").trim() || "A repair";
    const base = { workOrderId: job.id, dispatchId: disp?.id ?? null, title };
    const booked = bookedDay(appt, disp);
    const last = latestOutcome(history);

    const fix = fixCheckState({ jobStatus: job.status, completedOn: null, history, today: p.today });
    if (fix.state === "not_fixed") {
      push({ ...base, key: `not-fixed:${job.id}:${fix.at}`, kind: "not_fixed", line: "The tenant says it is not fixed. The job is open again.", due: fix.at.slice(0, 10) }, stamped);
    }

    const saidDone = tradeSaysDone(history, job.status, { dispatchId: disp?.id ?? null, bookedDay: booked });
    if (saidDone) {
      push({ ...base, key: `trade-done:${job.id}:${saidDone.visit_date}`, kind: "trade_says_done", line: "The trade says the work is done. Confirm it to close the job.", due: saidDone.visit_date }, stamped);
    }

    // A booked day that has passed, with no result recorded for it. Raised from
    // the next morning on.
    // Not when the tenant has since said "not fixed": that visit was closed as
    // done before, and the open question is theirs.
    const answeredSince = fix.state === "not_fixed" && !!booked && fix.at.slice(0, 10) >= booked;
    if (booked && booked < p.today && !answeredSince && !outcomeEntries(history).some((e) => e.visit_date >= booked)) {
      push({ ...base, key: `visit-outcome:${job.id}:${booked}`, kind: "visit_no_outcome", line: `The visit on ${shortDay(booked)} has no result yet. Was the work done?`, due: booked }, stamped);
    }

    // Waiting on a part, the expected day has passed, and no return visit is booked.
    const part = pendingPart(history);
    if (part && part.dueOn < p.today && !booked) {
      push({ ...base, key: `part-due:${job.id}:${part.dueOn}`, kind: "part_due", line: `The part was expected ${shortDay(part.dueOn)}. Ask the trade, then book the return visit.`, due: part.dueOn }, stamped);
    }

    // The last visit did not finish it, no part date is holding it, and no
    // return visit is booked after a short wait.
    if (last && last.outcome !== "done" && !booked && !part && dayNumber(p.today) - dayNumber(last.visit_date) >= RETURN_VISIT_GRACE_DAYS) {
      const what = last.outcome === "no_show" ? `Nobody came on ${shortDay(last.visit_date)}.` : `The visit on ${shortDay(last.visit_date)} did not finish the job.`;
      push({ ...base, key: `return-visit:${job.id}:${last.visit_date}`, kind: "return_unbooked", line: `${what} No new visit is booked yet.`, due: last.visit_date }, stamped);
    }

    // An offer the trade has not answered.
    if (disp && disp.dispatch_status === "offered" && disp.offered_at) {
      const at = Date.parse(disp.offered_at);
      const hours = job.priority === "urgent" ? OFFER_QUIET_HOURS_URGENT : OFFER_QUIET_HOURS;
      if (Number.isFinite(at) && p.nowMs - at >= hours * 3_600_000) {
        const who = (disp.trade_name ?? "").trim() || "The trade";
        push({ ...base, key: `offer-quiet:${disp.id}`, kind: "offer_no_answer", line: `${who} has not answered the offer. Call them or send it to someone else.`, due: disp.offered_at.slice(0, 10) }, stamped);
      }
    }
  }
  return out;
}

/** The ones a sweep should raise now: not raised before. */
export function followUpsToRaise(list: readonly FollowUp[]): FollowUp[] {
  return list.filter((f) => !f.prompted);
}

/** The history with these keys stamped as raised. Keys already stamped are not repeated. */
export function stampPrompted(history: unknown, keys: readonly string[], nowIso: string): unknown[] {
  const have = promptedKeys(history);
  const fresh = [...new Set(keys)].filter((k) => !have.has(k));
  return fresh.length === 0 ? appendHistory(history) : appendHistory(history, ...fresh.map((key) => ({ kind: "prompted", key, at: nowIso })));
}

// --- The landlord's follow-up message (the sweep) --------------------------------

/**
 * What the sweep emails the landlord about, and no more: a booked day that
 * passed with no result, a part date that passed, and a tenant who said "not
 * fixed". The other follow-ups stay on What's open (a quiet offer already has
 * its own alert, and a trade's "done" already emails the landlord).
 */
export const SWEEP_KINDS: readonly FollowUpKind[] = ["visit_no_outcome", "part_due", "not_fixed"];

/** Local hours the sweep may send in. "Not fixed" goes at once, a little later into the evening. */
export const SWEEP_START_HOUR = 8;
export const SWEEP_END_HOUR = 20;
export const SWEEP_END_HOUR_NOT_FIXED = 21;

/** May this kind be sent at this local hour (0 to 23)? Never overnight. */
export function sweepHourOk(kind: FollowUpKind, hour: number): boolean {
  if (!SWEEP_KINDS.includes(kind)) return false;
  return hour >= SWEEP_START_HOUR && hour < (kind === "not_fixed" ? SWEEP_END_HOUR_NOT_FIXED : SWEEP_END_HOUR);
}

/** A follow-up older than this is not emailed: it stays on What's open. Keeps a first run from mailing about old jobs. */
export const SWEEP_MAX_AGE_DAYS = 14;

/** The ones to send now: the sweep's kinds, not raised before, inside their hours, and recent. */
export function followUpsForSweep(list: readonly FollowUp[], localHourNow: number, today: string): FollowUp[] {
  return followUpsToRaise(list).filter((f) => sweepHourOk(f.kind, localHourNow) && (!f.due || dayNumber(today) - dayNumber(f.due) <= SWEEP_MAX_AGE_DAYS));
}

/** The local clock hour (0 to 23) in a time zone. */
export function localHour(now: Date, tz: string | null | undefined): number {
  const h = new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(now);
  const n = parseInt(h, 10);
  return Number.isFinite(n) ? n % 24 : 0;
}

/**
 * The order accounts are worked in. Sorted by id, then the start is moved on
 * by one each quarter-hour, so when a run stops at its time budget the
 * accounts it did not reach are nearer the front next time and none is starved.
 */
export function rotateAccounts<T extends { id: string }>(accounts: readonly T[], nowMs: number): T[] {
  const sorted = [...accounts].sort((a, b) => a.id.localeCompare(b.id));
  if (sorted.length === 0) return sorted;
  const start = Math.floor(nowMs / (15 * 60_000)) % sorted.length;
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/** One message for the account: a subject, and one line per job. To the landlord only. */
export function followUpMessage(items: readonly FollowUp[]): { subject: string; itemsText: string; count: string } {
  const n = items.length;
  return {
    subject: n === 1 ? `A repair needs you: ${items[0].title}` : `${n} repairs need you`,
    itemsText: items.map((f) => `${f.title}. ${f.line}`).join("\n"),
    count: n === 1 ? "1 repair" : `${n} repairs`,
  };
}
