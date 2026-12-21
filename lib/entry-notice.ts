// ============================================================================
// Building visits: notice of entry, access per unit, moves, the trade email
// (S864, after Fable's review of REVIEW-S864-SCHEDULING-ENGINE). PURE.
//
// Rules (Ontario RTA s.26/s.27, from Fable's review, to be confirmed by a
// paralegal before go-live):
// - Every unit gets the written notice every time. What a tenant told us
//   (home / OK to enter if out / no answer) changes only the wording, the
//   trade's access line and the landlord's view. "OK to enter" is never
//   treated as the notice and not answering is never permission.
// - A notice is valid only if sent 24 hours or more before the window starts
//   and the window is inside 8 am to 8 pm. A booking under 24 hours is still
//   allowed (consent or emergency); it is logged as information, not notice.
// - Partial availability is never access for the whole window.
// - A move inside the noticed window needs nothing new. A move outside it,
//   24 hours or more ahead, gets a fresh notice. Under 24 hours, each unit is
//   asked to say yes; a unit that does not say yes is "only if home".
// ============================================================================

import { matchSupplierWindows, formatClock, type DayWindow } from "./repair-scheduling";
import { unitWindows } from "./visit-units";

export const NOTICE_EARLIEST_MINUTE = 8 * 60; // 8 am
export const NOTICE_LATEST_MINUTE = 20 * 60; // 8 pm
export const NOTICE_LEAD_MS = 24 * 3_600_000;

export type NoticeCheck = { valid: true } | { valid: false; reason: "under_24h" | "outside_hours" };

/** Whether a notice sent at nowMs for this window is a valid written notice. */
export function noticeCheck(p: { windowStartMs: number; startMinute: number; endMinute: number; nowMs: number }): NoticeCheck {
  if (p.startMinute < NOTICE_EARLIEST_MINUTE || p.endMinute > NOTICE_LATEST_MINUTE) {
    return { valid: false, reason: "outside_hours" };
  }
  if (p.windowStartMs - p.nowMs < NOTICE_LEAD_MS) return { valid: false, reason: "under_24h" };
  return { valid: true };
}

export const NOTICE_REASON_TEXT: Record<"under_24h" | "outside_hours", string> = {
  under_24h: "less than 24 hours ahead, so it is not a valid notice of entry: go in only if the tenant is home or agrees, or in an emergency",
  outside_hours: "outside 8 am to 8 pm, so it is not a valid notice of entry: go in only if the tenant is home or agrees, or in an emergency",
};

export type UnitFit = "whole" | "part" | "no" | "no_answer";

/** How one unit fits one window: free the whole window, part of it, not at all,
 * or has not answered. */
export function unitFit(u: { answered_at: string | null; availability: unknown }, w: DayWindow): UnitFit {
  if (!u.answered_at) return "no_answer";
  const m = matchSupplierWindows([w], unitWindows(u.availability))[0];
  if (!m) return "no";
  return m.status === "available" ? "whole" : m.status === "partial" ? "part" : "no";
}

export type UnitAccess = "home" | "entry_ok" | "landlord";

/** The trade's access line for one unit: tenant home for the whole window;
 * else tenant said OK to enter while out; else the landlord arranges entry. */
export function unitAccess(fit: UnitFit, entryOk: boolean | null): UnitAccess {
  if (fit === "whole") return "home";
  if (entryOk) return "entry_ok";
  return "landlord";
}

export const UNIT_FIT_LABEL: Record<UnitFit, string> = {
  whole: "Home the whole window",
  part: "Home for part of it",
  no: "Not home",
  no_answer: "No answer",
};

export type MoveKind = "same" | "inside_notice" | "fresh_notice" | "ask_units";

/** What a change of visit time needs. */
export function classifyMove(p: {
  old: { date: string; start: number; end: number } | null;
  next: { date: string; start: number; end: number };
  nextStartMs: number;
  nowMs: number;
}): MoveKind {
  const o = p.old;
  if (o && o.date === p.next.date && o.start === p.next.start && o.end === p.next.end) return "same";
  if (o && o.date === p.next.date && p.next.start >= o.start && p.next.end <= o.end) return "inside_notice";
  if (p.nextStartMs - p.nowMs >= NOTICE_LEAD_MS && p.next.start >= NOTICE_EARLIEST_MINUTE && p.next.end <= NOTICE_LATEST_MINUTE) {
    return "fresh_notice";
  }
  return "ask_units";
}

function dateLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

/** "about 9:00 AM" or "" */
export function estimateLabel(minute: number | null): string {
  if (minute == null) return "";
  return `about ${formatClock(minute)}`;
}

export type NoticeInput = {
  orgName: string;
  jobTitle: string;
  unitAddress: string | null;
  date: string;
  start: number;
  end: number;
  expectedMinute: number | null;
  access: UnitAccess;
  valid: boolean;
  firstName: string;
  /** LTB email service: a contact name and phone must be on the notice. */
  contactName?: string | null;
  contactPhone?: string | null;
  /** S864g: the trade's name when the landlord authorized it to enter alone. */
  tradeEntersAlone?: string | null;
};

/** The email (or printed) text for one unit. Only this unit's address and
 * expected time; never another unit or tenant. */
export function noticeText(n: NoticeInput): { subject: string; body: string } {
  const where = n.unitAddress ? ` at ${n.unitAddress}` : "";
  const when = `${dateLabel(n.date)}, between ${formatClock(n.start)} and ${formatClock(n.end)}`;
  const est = n.expectedMinute != null ? ` The technician expects to reach your unit ${estimateLabel(n.expectedMinute)}; that is an estimate, not a set time.` : "";
  const head = n.valid
    ? `This is your written notice of entry.`
    : `This is to let you know about a visit.`;
  const letIn = n.tradeEntersAlone
    ? `${n.tradeEntersAlone} may let themselves in if you are out.`
    : `We or our superintendent will let the technician in.`;
  const accessLine =
    n.access === "home"
      ? `You told us you can be home then. Thank you.`
      : n.access === "entry_ok"
        ? `You told us it is OK to go in if you are out, so you don't need to be home. ${letIn}`
        : n.valid
          ? `You don't need to be home. ${letIn}`
          : `We will only go in if you are home or agree, unless it is an emergency.`;
  const subject = `${n.valid ? "Notice of entry" : "Visit"}: ${n.jobTitle}, ${dateLabel(n.date)}`;
  const body =
    `Hi ${n.firstName},\n\n${head}\n\n` +
    `What: ${n.jobTitle}\nWhen: ${when}\nWhere: your unit${where}\n\n` +
    `${accessLine}${est}\n\n` +
    `If there is anything the technician should know (a pet, an alarm, where something is), reply to this email.\n\n` +
    `Contact: ${[n.contactName || n.orgName, n.contactPhone].filter(Boolean).join(", ")}`;
  return { subject, body };
}

/** Days every answered unit can do, as one line for the landlord to send the
 * trade. Aggregate only: no unit or tenant named. For each date that every
 * answered unit gave, the start is the latest of the units' earliest starts. */
export function daysThatWorkLine(units: ReadonlyArray<{ answered_at: string | null; availability: unknown }>): string | null {
  const answered = units.filter((u) => !!u.answered_at).map((u) => unitWindows(u.availability));
  if (answered.length === 0) return null;
  const perUnit = answered.map((ws) => {
    const m = new Map<string, number>();
    for (const w of ws) m.set(w.date, Math.min(m.get(w.date) ?? 1440, w.start_minute));
    return m;
  });
  const dates = [...perUnit[0].keys()].filter((d) => perUnit.every((m) => m.has(d))).sort();
  if (dates.length === 0) return null;
  const parts = dates.map((d) => {
    const from = Math.max(...perUnit.map((m) => m.get(d) as number));
    const label = new Date(`${d}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    return from > NOTICE_EARLIEST_MINUTE ? `${label} (from ${estimateLabel(from).replace("about ", "")})` : label;
  });
  const waiting = units.length - answered.length;
  if (waiting > 0) {
    return `Days that work for the units that have answered so far (${answered.length} of ${units.length}): ${parts.join(", ")}.`;
  }
  return `Days that work for every unit: ${parts.join(", ")}.`;
}

export type TradeUnitLine = {
  address: string | null;
  order: number | null;
  expectedMinute: number | null;
  /** S866: minutes the trade needs at this unit, when the landlord set it. */
  jobMinutes?: number | null;
  access: UnitAccess;
  mustAccess: boolean;
  note: string | null;
  /**
   * S881c: what allows going in while the tenant is out. "notice": a valid
   * written notice covers this window. "consent": the tenant said yes.
   * "none": neither, so the trade is told to go in only if the tenant is home,
   * whatever the trade is otherwise allowed. Left out = "notice" (older callers).
   */
  entry?: EntryBasis;
};

export type EntryBasis = "notice" | "consent" | "none";

/**
 * S881c: the basis for entering one unit while the tenant is out. A tenant
 * asked about a moved time who has not said yes has not agreed to it, even if
 * they agreed to the old time. Pure.
 */
export function entryBasis(p: {
  validNoticeCoversWindow: boolean;
  entryOk: boolean | null;
  moveAskedAt: string | null;
  moveAnswer: "yes" | "no" | null;
}): EntryBasis {
  if (p.validNoticeCoversWindow) return "notice";
  if (p.moveAskedAt) return p.moveAnswer === "yes" ? "consent" : "none";
  return p.entryOk ? "consent" : "none";
}

export type NoticeLogRow = {
  unit_id: string | null;
  kind: string | null;
  valid_notice: boolean | null;
  method: string | null;
  sent_to: number | null;
  entry_date: string | null;
  window_start_minute: number | null;
  window_end_minute: number | null;
  created_at: string | null;
};

/**
 * S881c: the units with a delivered, valid written notice covering this
 * window. Counts only a notice that was emailed to at least one tenant, sent
 * after the visit was last cancelled, for this date, whose window holds the
 * whole visit window. Pure.
 */
export function noticedUnitIds(log: readonly NoticeLogRow[], w: { date: string; start: number; end: number }): string[] {
  const lastCancel = log.reduce((max, n) => (n.kind === "cancel" && (n.created_at ?? "") > max ? (n.created_at as string) : max), "");
  const out = new Set<string>();
  for (const n of log) {
    if (!n.unit_id || n.valid_notice !== true) continue;
    if (n.method !== "email" || !((n.sent_to ?? 0) > 0)) continue;
    if ((n.created_at ?? "") <= lastCancel) continue;
    if (n.entry_date !== w.date || n.window_start_minute == null || n.window_end_minute == null) continue;
    if (n.window_start_minute <= w.start && n.window_end_minute >= w.end) out.add(n.unit_id);
  }
  return [...out];
}

/** One consolidated email body to the trade. No lockbox or door codes: the
 * landlord gives those on the day. */
export function tradeVisitText(p: {
  orgName: string;
  jobTitle: string;
  building: string | null;
  date: string;
  start: number;
  end: number;
  units: TradeUnitLine[];
  buildingNotes: string[];
  scope: string | null;
  landlordPhone: string | null;
  /** S864g: the landlord authorized this trade to enter on its own. */
  mayEnterAlone?: boolean;
  /** S866: the trade's job page, when the job was sent to the trade through
   * Vacantless, so it can press "On my way" itself. */
  jobUrl?: string | null;
  /** S866: other jobs added to this visit, as "- title, where" lines. */
  extraJobs?: string[];
  /** S866: a change to a visit already confirmed with the trade. */
  updated?: boolean;
}): { subject: string; body: string } {
  const ordered = [...p.units].sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || (a.address ?? "").localeCompare(b.address ?? ""));
  const accessText: Record<UnitAccess, string> = {
    home: "tenant home",
    entry_ok: p.mayEnterAlone
      ? `tenant OK if out; you may enter on your own (access from the landlord on the day${p.landlordPhone ? `, ${p.landlordPhone}` : ""})`
      : `tenant OK if out; landlord or super lets you in${p.landlordPhone ? ` (call ${p.landlordPhone})` : ""}`,
    landlord: p.mayEnterAlone
      ? `tenant may be out; you may enter on your own (access from the landlord on the day${p.landlordPhone ? `, ${p.landlordPhone}` : ""})`
      : `landlord or super lets you in${p.landlordPhone ? ` (call ${p.landlordPhone})` : ""}`,
  };
  // S881c: no valid notice and no yes from the tenant means nobody goes in
  // while the tenant is out. The tenant was told the same thing.
  const noBasis = `go in only if the tenant is home; there is no notice or tenant OK for this unit${p.landlordPhone ? ` (questions: ${p.landlordPhone})` : ""}`;
  const lines = ordered.map((u, i) => {
    const bits = [`${u.order ?? i + 1}. ${u.address ?? "Unit"}`];
    if (u.expectedMinute != null) bits.push(estimateLabel(u.expectedMinute));
    if (u.jobMinutes != null) bits.push(`about ${u.jobMinutes} min`);
    bits.push(u.access !== "home" && u.entry === "none" ? noBasis : accessText[u.access]);
    if (u.mustAccess) bits.push("must reach this unit");
    if (u.note) bits.push(`note: ${u.note}`);
    return bits.join(", ");
  });
  const subject = `${p.updated ? "Updated" : "Confirmed"}: ${p.jobTitle}${p.building ? `, ${p.building}` : ""}, ${dateLabel(p.date)}`;
  const body = [
    `Confirming ${p.jobTitle}${p.building ? ` at ${p.building}` : ""}.`,
    `When: ${dateLabel(p.date)}, between ${formatClock(p.start)} and ${formatClock(p.end)}. One visit for all units.`,
    ``,
    `Units, in order:`,
    ...lines,
    ...(p.scope ? [``, `Job: ${p.scope}`] : []),
    ...(p.extraJobs && p.extraJobs.length ? [``, `Also on this visit:`, ...p.extraJobs] : []),
    ...(p.buildingNotes.length ? [``, `How the building works:`, ...p.buildingNotes.map((n) => `- ${n}`)] : []),
    ...(p.jobUrl
      ? [``, `On the day, press "On my way" on your job page and the tenants who asked get a heads-up: ${p.jobUrl}`]
      : []),
    ``,
    `If you are running late or need to change the time, reply to this email${p.landlordPhone ? ` or call ${p.landlordPhone}` : ""}.`,
    ``,
    p.orgName,
  ].join("\n");
  return { subject, body };
}

// ---------------------------------------------------------------------------
// S865 (phase 2 item 1): heads-up relay. On the visit day the landlord, or the
// trade on its job link, presses "on the way"; every unit that ticked "text me
// before the technician arrives" is told. It is a courtesy, never a notice.
// ---------------------------------------------------------------------------

export const HEADS_UP_MINUTES = [10, 20, 30, 45, 60] as const;
/** A second press inside this many minutes is refused (no double texts). */
export const HEADS_UP_REPEAT_MS = 15 * 60_000;

/** YYYY-MM-DD for nowMs in a time zone. */
export function isoDateInTz(nowMs: number, tz: string | null | undefined): string {
  return new Date(nowMs).toLocaleDateString("en-CA", { timeZone: tz || "America/Toronto" });
}

/** Minutes to say, clamped to the offered list (default 20). */
export function headsUpMinutes(raw: unknown): number {
  const n = parseInt(String(raw ?? ""), 10);
  return (HEADS_UP_MINUTES as readonly number[]).includes(n) ? n : 20;
}

export type HeadsUpBlock = "not_booked" | "not_today" | "none_asked" | "recent";

/** Whether "on the way" can go now: a booked visit, today, a unit that asked,
 * and no heads-up in the last 15 minutes. */
export function headsUpCheck(p: {
  chosenDate: string | null;
  todayIso: string;
  units: { heads_up: boolean }[];
  lastHeadsUpAtMs: number | null;
  nowMs: number;
}): { ok: true } | { ok: false; block: HeadsUpBlock } {
  if (!p.chosenDate) return { ok: false, block: "not_booked" };
  if (p.chosenDate !== p.todayIso) return { ok: false, block: "not_today" };
  if (!p.units.some((u) => u.heads_up)) return { ok: false, block: "none_asked" };
  if (p.lastHeadsUpAtMs != null && p.nowMs - p.lastHeadsUpAtMs < HEADS_UP_REPEAT_MS) return { ok: false, block: "recent" };
  return { ok: true };
}

/** Position of each unit in the visit (1-based), by visit_order then address,
 * matching the order the trade email lists them. */
export function visitPositions<T extends { id: string; visit_order: number | null; address: string | null }>(units: T[]): Map<string, number> {
  const sorted = [...units].sort(
    (a, b) =>
      (a.visit_order ?? 99) - (b.visit_order ?? 99) ||
      (a.address ?? "").localeCompare(b.address ?? "", "en", { numeric: true }),
  );
  return new Map(sorted.map((u, i) => [u.id, i + 1]));
}

/** The email version (used when a unit has no textable phone). */
export function headsUpEmailText(p: {
  orgName: string;
  firstName: string;
  unitAddress: string | null;
  minutes: number;
  position: number | null;
  total: number;
  expectedMinute: number | null;
}): { subject: string; body: string } {
  const exp = p.expectedMinute != null ? formatClock(p.expectedMinute) : null;
  const order =
    p.position != null && p.total > 1
      ? ` Your unit is ${p.position} of ${p.total}${exp ? `, expected around ${exp}` : ""}.`
      : exp
        ? ` Expected at your unit around ${exp}.`
        : "";
  const body =
    `Hi ${p.firstName},\n\nYou asked for a heads-up before the technician arrives. ` +
    `They are about ${p.minutes} minutes from the building${p.unitAddress ? ` for the visit at ${p.unitAddress}` : ""}.${order}\n\n` +
    `Reply to this email if anything has changed.`;
  return { subject: `On the way: about ${p.minutes} minutes`, body: body.replace(/[\u2012-\u2015]/g, "-") };
}

// ---------------------------------------------------------------------------
// S865 (phase 2 item 2): automatic follow-ups before a building visit is booked.
// 1. A unit that has not answered its link 2 days after it was sent gets one
//    reminder, and a second 2 days later. Never more than 2.
// 2. Once the trade's windows are in, the best window is the one where the
//    most units are home the whole time or said OK to enter while out. Units
//    that answered but block it are asked once for that window: can they be
//    home, or is it OK to go in while they're out? Asking never counts as a
//    yes; only their answer on the link does.
// Only between 9 am and 8 pm local, and never once the visit is booked.
// ---------------------------------------------------------------------------

export const FOLLOWUP_AFTER_MS = 48 * 3_600_000;
export const FOLLOWUP_MAX = 2;
/** The window asked about must start at least this far ahead. */
export const BLOCKER_LEAD_MS = 48 * 3_600_000;

export function followupHoursOk(nowMs: number, tz: string | null | undefined): boolean {
  const h = parseInt(
    new Date(nowMs).toLocaleString("en-US", { timeZone: tz || "America/Toronto", hour: "2-digit", hour12: false }),
    10,
  ) % 24;
  return h >= 9 && h < 20;
}

/** Whether an unanswered unit is due a reminder now. */
export function followupDue(
  u: { answered_at: string | null; link_sent_at: string | null; followup_count: number; followup_last_at: string | null },
  nowMs: number,
): boolean {
  if (u.answered_at || !u.link_sent_at) return false;
  if (u.followup_count >= FOLLOWUP_MAX) return false;
  const since = Math.max(Date.parse(u.link_sent_at), u.followup_last_at ? Date.parse(u.followup_last_at) : 0);
  return nowMs - since >= FOLLOWUP_AFTER_MS;
}

export type BlockerPick = { window: DayWindow; key: string; ok: number; blockers: string[] };

/**
 * The best of the trade's windows (most units covered: home the whole window,
 * or said OK to enter while out; then fewest unanswered; then earliest) among
 * windows starting at least 48 hours ahead, and the answered units that block
 * it. Null when there is no such window or nobody answered is blocking.
 * Asks only when blockers are at most half the units (at least 1), so a
 * window most units can't do is never pushed on them.
 */
export function bestWindowBlockers(
  units: { id: string; answered_at: string | null; availability: unknown; entry_ok: boolean | null }[],
  windows: DayWindow[],
  startMsOf: (w: DayWindow) => number,
  nowMs: number,
): BlockerPick | null {
  let best: (BlockerPick & { noAnswer: number; startMs: number }) | null = null;
  for (const w of windows) {
    const startMs = startMsOf(w);
    if (startMs - nowMs < BLOCKER_LEAD_MS) continue;
    let ok = 0;
    let noAnswer = 0;
    const blockers: string[] = [];
    for (const u of units) {
      const fit = unitFit(u, w);
      if (fit === "no_answer") noAnswer++;
      else if (fit === "whole" || u.entry_ok === true) ok++;
      else blockers.push(u.id);
    }
    const cand = { window: w, key: `${w.date}|${w.start_minute}|${w.end_minute}`, ok, blockers, noAnswer, startMs };
    if (
      !best ||
      cand.ok > best.ok ||
      (cand.ok === best.ok && cand.noAnswer < best.noAnswer) ||
      (cand.ok === best.ok && cand.noAnswer === best.noAnswer && cand.startMs < best.startMs)
    ) {
      best = cand;
    }
  }
  if (!best || best.blockers.length === 0) return null;
  if (best.blockers.length > Math.max(1, Math.floor(units.length / 2))) return null;
  return { window: best.window, key: best.key, ok: best.ok, blockers: best.blockers };
}

export function followupEmailText(p: { firstName: string; jobTitle: string; unitAddress: string | null; nth: number }): { subject: string; body: string } {
  const body =
    `Hi ${p.firstName},\n\nWe're still arranging ${p.jobTitle}${p.unitAddress ? ` at ${p.unitAddress}` : ""}. ` +
    `The technician does every unit on one visit, and we haven't heard which times work for you yet.\n\n` +
    `Please pick the times you can be home on the page below. It takes a minute.`;
  return { subject: p.nth > 1 ? "Last reminder: when can you be home for the visit?" : "Reminder: when can you be home for the visit?", body };
}

export function blockerEmailText(p: {
  firstName: string;
  jobTitle: string;
  unitAddress: string | null;
  window: DayWindow;
  dateLabel: string;
}): { subject: string; body: string } {
  const when = `${p.dateLabel}, ${formatClock(p.window.start_minute)} to ${formatClock(p.window.end_minute)}`;
  const body =
    `Hi ${p.firstName},\n\nThe technician can do ${p.jobTitle}${p.unitAddress ? ` at ${p.unitAddress}` : ""} on ${when}. ` +
    `Most units in the building can make that time.\n\n` +
    `Could you be home then, or is it OK for the technician to go in while you're out? ` +
    `Either way, please update your times on the page below. If neither works, just leave your times as they are and we'll look for another day.\n\n` +
    `Nothing is booked yet. You'll get a written notice once it is.`;
  return { subject: `Can the visit be ${p.dateLabel}?`, body };
}
