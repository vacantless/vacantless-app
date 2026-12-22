// ============================================================================
// S882c: what happened at a repair visit, and whether the tenant says it is
// fixed. Pure. No database, no clock: callers pass `today`.
//
// Everything is kept in the visit's own `history` list
// (work_order_appointments.history, a jsonb array that already holds replaced
// and cancelled times), so this needs no new column:
//   { kind: "outcome", outcome: done | not_finished | no_show, ... }
//   { kind: "fix_check", answer: yes | no, words, ... }
//   { kind: "prompted", key, at }   a follow-up that was already raised once
// Older entries have no `kind`; they are kept and ignored here.
//
// Rules this file holds (tested in scripts/test-s882c-visit-outcome.ts):
//  - "Came but not finished" never closes the job and never tells the tenant
//    the work is done. It reopens booking for a return visit.
//  - A trade saying "done" closes nothing. The landlord confirms.
//  - "Nobody came" is recorded against the offer and hands the job back.
//  - A landlord's own note never reaches the trade. Tenant words never do.
//    One trade's note never reaches another trade.
//  - A tenant saying "not fixed" reopens the job for the landlord only.
// ============================================================================

export const VISIT_OUTCOMES = ["done", "not_finished", "no_show"] as const;
export type VisitOutcome = (typeof VISIT_OUTCOMES)[number];
export type OutcomeBy = "landlord" | "trade";

export const MAX_OUTCOME_NOTE_LEN = 500;
export const MAX_FIX_WORDS_LEN = 600;
export const MIN_FIX_WORDS_LEN = 3;
/** The history list is kept to this many entries, newest last. */
export const HISTORY_CAP = 40;
/** A tenant can answer "Is it fixed?" for this many days after the job closes. */
export const FIX_CHECK_DAYS = 30;

export type OutcomeEntry = {
  kind: "outcome";
  outcome: VisitOutcome;
  /** The day of the visit, YYYY-MM-DD. */
  visit_date: string;
  start: number | null;
  end: number | null;
  /** When it was recorded (ISO time). */
  at: string;
  by: OutcomeBy;
  /** Written by `by`. A landlord's note is for the landlord only. */
  note: string | null;
  /** From the landlord, for the trade to read on the return visit. */
  trade_note: string | null;
  part_due_on: string | null;
  dispatch_id: string | null;
  trade_name: string | null;
};

export type FixEntry = {
  kind: "fix_check";
  answer: "yes" | "no";
  words: string | null;
  at: string;
  /** Unit address when the answer came from one unit of a building visit. */
  where: string | null;
  /** That unit's row id on a building visit; null for a single-unit job. */
  unit_id: string | null;
  /** On a "no": the close date the job had, which reopening clears. */
  was_completed_on: string | null;
};

export type PromptEntry = { kind: "prompted"; key: string; at: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO_DATE.test(v)) return false;
  const [y, m, d] = v.split("-").map((n) => parseInt(n, 10));
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim().slice(0, max);
  return t === "" ? null : t;
}

export function isVisitOutcome(v: unknown): v is VisitOutcome {
  return typeof v === "string" && (VISIT_OUTCOMES as readonly string[]).includes(v);
}

/** The raw history list, or an empty one when the column holds anything else. */
export function historyList(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : [];
}

/** Every recorded visit outcome, oldest first. Malformed entries are skipped. */
export function outcomeEntries(raw: unknown): OutcomeEntry[] {
  const out: OutcomeEntry[] = [];
  for (const e of historyList(raw)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (o.kind !== "outcome" || !isVisitOutcome(o.outcome) || !isIsoDate(o.visit_date) || typeof o.at !== "string") continue;
    out.push({
      kind: "outcome",
      outcome: o.outcome,
      visit_date: o.visit_date,
      start: typeof o.start === "number" ? o.start : null,
      end: typeof o.end === "number" ? o.end : null,
      at: o.at,
      by: o.by === "trade" ? "trade" : "landlord",
      note: str(o.note),
      trade_note: str(o.trade_note),
      part_due_on: isIsoDate(o.part_due_on) ? o.part_due_on : null,
      dispatch_id: str(o.dispatch_id),
      trade_name: str(o.trade_name),
    });
  }
  return out;
}

export function fixEntries(raw: unknown): FixEntry[] {
  const out: FixEntry[] = [];
  for (const e of historyList(raw)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (o.kind !== "fix_check" || (o.answer !== "yes" && o.answer !== "no") || typeof o.at !== "string") continue;
    out.push({
      kind: "fix_check",
      answer: o.answer,
      words: str(o.words),
      at: o.at,
      where: str(o.where),
      unit_id: str(o.unit_id),
      was_completed_on: isIsoDate(o.was_completed_on) ? o.was_completed_on : null,
    });
  }
  return out;
}

export function promptedKeys(raw: unknown): Set<string> {
  const out = new Set<string>();
  for (const e of historyList(raw)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (o.kind === "prompted" && typeof o.key === "string") out.add(o.key);
  }
  return out;
}

/** Add entries, newest last, keeping the list to HISTORY_CAP. Never mutates. */
export function appendHistory(raw: unknown, ...entries: object[]): unknown[] {
  return [...historyList(raw), ...entries].slice(-HISTORY_CAP);
}

export function latestOutcome(raw: unknown): OutcomeEntry | null {
  const all = outcomeEntries(raw);
  return all.length > 0 ? all[all.length - 1] : null;
}

// --- Recording an outcome -----------------------------------------------------

export type OutcomeInput = {
  outcome: unknown;
  note?: unknown;
  tradeNote?: unknown;
  partDueOn?: unknown;
};

export type ValidOutcome = {
  outcome: VisitOutcome;
  note: string | null;
  tradeNote: string | null;
  partDueOn: string | null;
};

export type OutcomeValidation =
  | { ok: true; value: ValidOutcome }
  | { ok: false; code: "outcome" | "part_date" | "trade_no_show" };

/**
 * Check what was typed. A trade cannot record "nobody came" about itself. A
 * part date only belongs to "not finished", must be a real date and cannot be
 * in the past. A trade has no separate "note for the trade".
 */
export function validateOutcomeInput(input: OutcomeInput, by: OutcomeBy, today: string): OutcomeValidation {
  if (!isVisitOutcome(input.outcome)) return { ok: false, code: "outcome" };
  if (by === "trade" && input.outcome === "no_show") return { ok: false, code: "trade_no_show" };
  let partDueOn: string | null = null;
  const rawPart = typeof input.partDueOn === "string" ? input.partDueOn.trim() : "";
  if (input.outcome === "not_finished" && rawPart !== "") {
    if (!isIsoDate(rawPart) || rawPart < today) return { ok: false, code: "part_date" };
    partDueOn = rawPart;
  }
  return {
    ok: true,
    value: {
      outcome: input.outcome,
      note: clean(input.note, MAX_OUTCOME_NOTE_LEN),
      tradeNote: by === "landlord" && input.outcome === "not_finished" ? clean(input.tradeNote, MAX_OUTCOME_NOTE_LEN) : null,
      partDueOn,
    },
  };
}

/** An outcome belongs to a job that is still open. */
export function canRecordOutcome(jobStatus: string): boolean {
  return jobStatus === "open" || jobStatus === "assigned" || jobStatus === "in_progress";
}

/** The day the outcome is about: the booked day, or today when that is later or missing. */
export function outcomeVisitDate(bookedDate: string | null | undefined, today: string): string {
  return isIsoDate(bookedDate) && bookedDate <= today ? bookedDate : today;
}

export type OutcomeEffects = {
  /** Close the job (and the offer) now. */
  closeJob: boolean;
  /** The tenant may be told the work is done. Only ever true with closeJob. */
  tellTenantDone: boolean;
  /** Clear the booked time so a return visit can be booked. */
  reopenBooking: boolean;
  /** New job status, or null to leave it. */
  jobStatus: "in_progress" | null;
  /** The landlord has the next move. */
  needsLandlord: boolean;
};

/**
 * What an outcome does. The one place that decides it, so the landlord page
 * and the trade link cannot disagree.
 */
export function outcomeEffects(outcome: VisitOutcome, by: OutcomeBy, jobStatus: string): OutcomeEffects {
  if (outcome === "done") {
    // A trade's "done" is a report. The landlord confirms, then the job closes.
    const landlord = by === "landlord";
    return { closeJob: landlord, tellTenantDone: landlord, reopenBooking: false, jobStatus: null, needsLandlord: !landlord };
  }
  if (outcome === "not_finished") {
    const move = jobStatus === "open" || jobStatus === "assigned";
    return { closeJob: false, tellTenantDone: false, reopenBooking: true, jobStatus: move ? "in_progress" : null, needsLandlord: true };
  }
  return { closeJob: false, tellTenantDone: false, reopenBooking: true, jobStatus: null, needsLandlord: true };
}

export function buildOutcomeEntry(p: {
  value: ValidOutcome;
  by: OutcomeBy;
  visitDate: string;
  start?: number | null;
  end?: number | null;
  nowIso: string;
  dispatchId?: string | null;
  tradeName?: string | null;
}): OutcomeEntry {
  return {
    kind: "outcome",
    outcome: p.value.outcome,
    visit_date: p.visitDate,
    start: p.start ?? null,
    end: p.end ?? null,
    at: p.nowIso,
    by: p.by,
    note: p.value.note,
    trade_note: p.value.tradeNote,
    part_due_on: p.value.partDueOn,
    dispatch_id: p.dispatchId ?? null,
    trade_name: p.tradeName ?? null,
  };
}

// --- Reading the state back ---------------------------------------------------

/** A part the job is waiting on: the latest outcome is "not finished" with a date. */
export function pendingPart(raw: unknown): { dueOn: string; since: string } | null {
  const last = latestOutcome(raw);
  if (!last || last.outcome !== "not_finished" || !last.part_due_on) return null;
  return { dueOn: last.part_due_on, since: last.visit_date };
}

/** What is true of the job right now, so an old report is not read as a new one. */
export type JobNow = {
  /** The open offer's id, or null when no offer is open. */
  dispatchId: string | null;
  /** The day a visit is booked for now, or null. */
  bookedDay: string | null;
};

/**
 * The trade said "done" and the landlord has not confirmed. The report belongs
 * to the trade that made it and to that visit, so it is dropped when:
 *  - the open offer is a different one (another trade now has the job),
 *  - a visit is booked for a later day (the job moved on), or
 *  - the tenant has since said it is not fixed.
 */
export function tradeSaysDone(raw: unknown, jobStatus: string, now: JobNow): OutcomeEntry | null {
  const last = latestOutcome(raw);
  if (!last || last.outcome !== "done" || last.by !== "trade" || !canRecordOutcome(jobStatus)) return null;
  if ((last.dispatch_id ?? null) !== (now.dispatchId ?? null)) return null;
  if (now.bookedDay && now.bookedDay > last.visit_date) return null;
  if (fixEntries(raw).some((f) => f.answer === "no" && f.at > last.at)) return null;
  return last;
}

/** The last visit did not finish the job, so a return visit is needed. */
export function needsReturnVisit(raw: unknown, jobStatus: string): OutcomeEntry | null {
  const last = latestOutcome(raw);
  return last && last.outcome !== "done" && canRecordOutcome(jobStatus) ? last : null;
}

/** Times nobody came, per offer. */
export function noShowCount(raw: unknown, dispatchId?: string | null): number {
  return outcomeEntries(raw).filter((e) => e.outcome === "no_show" && (!dispatchId || e.dispatch_id === dispatchId)).length;
}

export function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}

const LANDLORD_OUTCOME: Record<VisitOutcome, string> = {
  done: "The work was done.",
  not_finished: "They came but did not finish.",
  no_show: "Nobody came.",
};

const TRADE_OUTCOME: Record<"done" | "not_finished", string> = {
  done: "Reported done.",
  not_finished: "Not finished.",
};

/** One visit, in the landlord's words. Short sentences, joined by spaces. */
export function landlordOutcomeLine(e: OutcomeEntry): string {
  const parts = [`${shortDay(e.visit_date)}.`];
  if (e.outcome === "done" && e.by === "trade") parts.push("The trade says the work is done.");
  else parts.push(LANDLORD_OUTCOME[e.outcome]);
  if (e.part_due_on) parts.push(`A part is expected ${shortDay(e.part_due_on)}.`);
  return parts.join(" ");
}

export type LandlordVisitLine = { line: string; note: string | null; noteFrom: "you" | "trade" | null; tradeNote: string | null };

/** Every visit so far for the landlord's job card, oldest first. */
export function landlordVisitLines(raw: unknown): LandlordVisitLine[] {
  return outcomeEntries(raw).map((e) => ({
    line: landlordOutcomeLine(e),
    note: e.note,
    noteFrom: e.note ? (e.by === "trade" ? "trade" : "you") : null,
    tradeNote: e.trade_note,
  }));
}

/**
 * What the trade is shown about earlier visits on a return visit. Only visits
 * that happened (a no-show is the landlord's record, not the trade's brief).
 * A landlord's own note is never included; `trade_note` is what they chose to
 * pass on. Tenant answers are never included. A note written by another trade
 * (an earlier offer) is never shown: `dispatchId` is the offer whose link is
 * open, and only that offer's own notes come back.
 */
export function tradeCarryForward(raw: unknown, dispatchId: string | null): string[] {
  const out: string[] = [];
  let n = 0;
  for (const e of outcomeEntries(raw)) {
    if (e.outcome === "no_show") continue;
    n += 1;
    const parts = [`Visit ${n}, ${shortDay(e.visit_date)}. ${TRADE_OUTCOME[e.outcome]}`];
    if (e.part_due_on) parts.push(`Part expected ${shortDay(e.part_due_on)}.`);
    const own = !!dispatchId && e.dispatch_id === dispatchId;
    if (e.by === "trade" && e.note && own) parts.push(`Your note: ${e.note}`);
    if (e.trade_note) parts.push(`From the landlord: ${e.trade_note}`);
    out.push(parts.join(" "));
  }
  return out;
}

// --- A visit called off because its offer ended ---------------------------------

/** A booked time that was dropped. Older entries have no `reason`. */
export type CancelEntry = { date: string; start: number | null; end: number | null; cancelled_at: string; reason: string | null };

export const OFFER_ENDED_REASONS = ["offer_cancelled", "offer_declined", "sent_to_standin"] as const;
export type OfferEndedReason = (typeof OFFER_ENDED_REASONS)[number];

export function buildOfferEndedEntry(p: { date: string; start: number | null; end: number | null; nowIso: string; reason: OfferEndedReason }): CancelEntry {
  return { date: p.date, start: p.start, end: p.end, cancelled_at: p.nowIso, reason: p.reason };
}

/**
 * A confirmed visit was dropped because the trade's offer was cancelled or
 * declined, and no visit has been booked or recorded since. The tenant was
 * told the old day and nothing told them it is off: the landlord must.
 * Returns the old day, or null.
 */
export function visitCalledOff(raw: unknown, bookedDay: string | null): { day: string; at: string } | null {
  if (bookedDay) return null;
  let found: { day: string; at: string } | null = null;
  for (const e of historyList(raw)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    if (typeof o.reason === "string" && (OFFER_ENDED_REASONS as readonly string[]).includes(o.reason) && isIsoDate(o.date) && typeof o.cancelled_at === "string") {
      found = { day: o.date, at: o.cancelled_at };
    } else if (o.kind === "outcome" && found && typeof o.at === "string" && o.at > found.at) {
      found = null;
    } else if (found && typeof o.replaced_at === "string") {
      found = null;
    }
  }
  return found;
}

/** "The tenant was told Dec 20. Let them know." */
export function calledOffLine(day: string): string {
  return `The tenant was told ${shortDay(day)}. Let them know.`;
}

export type OutcomeBanner = { tone: "amber" | "red" | "green"; lines: string[] };

/**
 * The line across the top of the landlord's job card, or null when the last
 * visit needs nothing. `bookedDay` is the day a visit is booked for now.
 */
export function landlordOutcomeBanner(p: { history: unknown; jobStatus: string; bookedDay: string | null; dispatchId: string | null }): OutcomeBanner | null {
  const booked = !!p.bookedDay;
  const fix = fixCheckState({ jobStatus: p.jobStatus, completedOn: null, history: p.history, today: "" });
  if (fix.state === "not_fixed") {
    const lines = ["The tenant says it is not fixed."];
    if (fix.words) lines.push(`They wrote: ${fix.words}`);
    lines.push("The job is open again. No trade was told.");
    if (fix.wasCompletedOn) {
      lines.push(`It was closed on ${shortDay(fix.wasCompletedOn)}.`);
      lines.push("Its cost is out of your reports until you close it again.");
    }
    return { tone: "red", lines };
  }
  const done = tradeSaysDone(p.history, p.jobStatus, { dispatchId: p.dispatchId, bookedDay: p.bookedDay });
  if (done) return { tone: "green", lines: [landlordOutcomeLine(done), "Confirm it to close the job."] };
  const off = canRecordOutcome(p.jobStatus) ? visitCalledOff(p.history, p.bookedDay) : null;
  if (off) return { tone: "red", lines: [`The visit on ${shortDay(off.day)} is off. The trade is no longer on the job.`, calledOffLine(off.day)] };
  const last = needsReturnVisit(p.history, p.jobStatus);
  if (!last) return null;
  const lines = [landlordOutcomeLine(last)];
  if (last.outcome === "no_show") {
    lines.push(booked ? "A new visit is booked." : "The job is back with you. Rebook this trade or cancel the offer.");
    return { tone: "red", lines };
  }
  lines.push("The tenant was not told the work is done.");
  lines.push(booked ? "The return visit is booked." : "Book the return visit below.");
  return { tone: "amber", lines };
}

// --- Is it fixed? -------------------------------------------------------------

export type FixCheck =
  | { state: "none" }
  | { state: "ask" }
  | { state: "verified"; at: string }
  | { state: "not_fixed"; at: string; words: string | null; where: string | null; wasCompletedOn: string | null };

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Where "Is it fixed?" stands for ONE link.
 *  - `unitId` is the unit the link belongs to on a building visit, or null for
 *    a single-unit job. A unit is judged by its own answer only: one unit's
 *    "yes" does not answer for another unit.
 *  - Closed job, no answer from this link since it closed, inside the window
 *    and with a link that has not expired: ask.
 *  - Closed job, a "yes" from this link since it closed: verified.
 *  - A closed job with no close date cannot be bounded, so it is not asked.
 *  - Open job whose latest word from any tenant is "no", with no visit result
 *    since: not fixed. Any one "no" reopens. (A "no" always reopens the job,
 *    so a closed job with an old "no" was closed again and is asked again.)
 */
export function fixCheckState(p: {
  jobStatus: string;
  completedOn: string | null;
  history: unknown;
  today: string;
  unitId?: string | null;
  linkExpired?: boolean;
}): FixCheck {
  const fixes = fixEntries(p.history);
  if (p.jobStatus === "completed") {
    if (!p.completedOn) return { state: "none" };
    const unit = p.unitId ?? null;
    const mine = fixes.filter((f) => (f.unit_id ?? null) === unit);
    const last = mine.length > 0 ? mine[mine.length - 1] : null;
    if (last && last.answer === "yes" && last.at.slice(0, 10) >= p.completedOn) return { state: "verified", at: last.at };
    if (p.linkExpired) return { state: "none" };
    return p.today <= addDaysIso(p.completedOn, FIX_CHECK_DAYS) ? { state: "ask" } : { state: "none" };
  }
  // The latest "no" that the same unit has not since taken back with a "yes".
  const lastNo =
    [...fixes].reverse().find((f, _i, all) => f.answer === "no" && !all.some((y) => y.answer === "yes" && (y.unit_id ?? null) === (f.unit_id ?? null) && y.at > f.at)) ?? null;
  // Any one "no" since the last visit result keeps the job "not fixed", even
  // when another unit answered "yes" after it.
  if (canRecordOutcome(p.jobStatus) && lastNo) {
    const lastOutcome = latestOutcome(p.history);
    if (!lastOutcome || lastOutcome.at < lastNo.at) {
      return { state: "not_fixed", at: lastNo.at, words: lastNo.words, where: lastNo.where, wasCompletedOn: lastNo.was_completed_on };
    }
  }
  return { state: "none" };
}

export type FixSummary =
  | { state: "none" }
  | { state: "waiting" }
  /** Single-unit job, the tenant said yes. */
  | { state: "verified"; at: string }
  /** Building job: how many units said yes since it closed. Never "verified" for the whole building. */
  | { state: "units"; yes: number; of: number };

/**
 * The landlord's view of a CLOSED job. A single-unit job is verified by its
 * one tenant. A building job only ever reports "1 of N units": one unit's yes
 * is not the building's.
 */
export function fixSummary(p: { jobStatus: string; completedOn: string | null; history: unknown; today: string; unitCount: number }): FixSummary {
  if (p.jobStatus !== "completed" || !p.completedOn) return { state: "none" };
  const since = fixEntries(p.history).filter((f) => f.answer === "yes" && f.at.slice(0, 10) >= (p.completedOn as string));
  const open = p.today <= addDaysIso(p.completedOn, FIX_CHECK_DAYS);
  if (p.unitCount <= 1) {
    const single = since.filter((f) => !f.unit_id);
    const any = single.length > 0 ? single[single.length - 1] : since[since.length - 1];
    if (any) return { state: "verified", at: any.at };
    return open ? { state: "waiting" } : { state: "none" };
  }
  const yes = new Set(since.map((f) => f.unit_id).filter((u): u is string => !!u)).size;
  if (yes > 0) return { state: "units", yes, of: p.unitCount };
  return open ? { state: "waiting" } : { state: "none" };
}

/** "1 of 3 units say it is fixed." */
export function fixSummaryLine(s: FixSummary): string | null {
  if (s.state === "verified") return `The tenant confirmed it is fixed on ${shortDay(s.at)}.`;
  if (s.state === "units") return `${s.yes} of ${s.of} units say it is fixed.`;
  if (s.state === "waiting") return "The tenant has not said if it is fixed.";
  return null;
}

export type FixAnswerValidation =
  | { ok: true; value: { answer: "yes" | "no"; words: string | null } }
  | { ok: false; code: "answer" | "words" };

/** "No" needs a few words, so the landlord knows what is still wrong. */
export function validateFixAnswer(answer: unknown, words: unknown): FixAnswerValidation {
  if (answer !== "yes" && answer !== "no") return { ok: false, code: "answer" };
  const w = clean(words, MAX_FIX_WORDS_LEN);
  if (answer === "no" && (!w || w.length < MIN_FIX_WORDS_LEN)) return { ok: false, code: "words" };
  return { ok: true, value: { answer, words: w } };
}

/** What a tenant's answer does to the job. "No" never reaches a trade. */
export function fixAnswerEffects(answer: "yes" | "no"): { reopenJob: boolean; tellTrade: false; needsLandlord: boolean } {
  return { reopenJob: answer === "no", tellTrade: false, needsLandlord: answer === "no" };
}

export function buildFixEntry(p: {
  answer: "yes" | "no";
  words: string | null;
  nowIso: string;
  where?: string | null;
  unitId?: string | null;
  /** The close date a "no" is about to clear, so the record keeps it. */
  wasCompletedOn?: string | null;
}): FixEntry {
  return {
    kind: "fix_check",
    answer: p.answer,
    words: p.words,
    at: p.nowIso,
    where: p.where ?? null,
    unit_id: p.unitId ?? null,
    was_completed_on: p.answer === "no" ? (p.wasCompletedOn ?? null) : null,
  };
}

/** The message switch for the tenant's "Is it fixed?" email (lib/notifications.ts). */
export const FIX_CHECK_EVENT_KEY = "dispatch.fix_check.tenant";

/**
 * Whether the tenant gets the "Is it fixed?" email when a job closes. OFF
 * until the account turns it on: it needs an explicit row with enabled true
 * (no row means off). This replaced the FIX_CHECK_IN_DONE_EMAIL env flag. The
 * page behind the link works either way, and the landlord can copy the link.
 */
export function fixCheckEmailOn(row: { enabled?: boolean | null } | null | undefined): boolean {
  return row?.enabled === true;
}

/** What the "done" choice on the landlord's card truly does about the tenant. */
export function doneChoiceHint(tellsTenant: boolean): string {
  return tellsTenant ? "Closes the job. The tenant gets the usual done email." : "Closes the job. No message goes to the tenant.";
}

export const OUTCOME_FLASH: Record<string, string> = {
  outcome_not_finished: "Saved. The job stays open and the tenant was not told it is done.",
  outcome_no_show: "Saved. The no-show is on the record and the job is back with you.",
  outcome_done: "Saved. The job is closed.",
  fix_link_ready: "The tenant's link is ready to copy.",
};

export const OUTCOME_ERROR: Record<string, string> = {
  outcome: "Choose what happened at the visit.",
  part_date: "The part date must be today or later.",
  trade_no_show: "Only the landlord can record that.",
  closed: "That job is already closed.",
  notfound: "That repair could not be found.",
  save_failed: "That did not save. Please try again.",
  forbidden: "You do not have permission to manage repairs.",
  fix_not_closed: "Close the job first. Then you can ask the tenant.",
  not_booked: "That visit is not booked.",
};
