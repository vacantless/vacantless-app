// ============================================================================
// S866 (phase 2 item 3 of REVIEW-S864-SCHEDULING-ENGINE): job length per unit,
// and a warning when the visit order and the units' start times cannot fit the
// trade's window. PURE: no DB, no I/O.
//
// The trade goes unit to unit in the landlord's order. Each unit takes its job
// length. A unit waits for the tenant when the tenant gave hours inside the
// window and did not say it is OK to go in while they are out (Keystone, 506
// Manning: Upper after the school run). The expected time the landlord typed is
// not a wait (it may be stale after a reorder); a stop well after it is flagged,
// since the tenant was told that time.
// Anything that ends after the window is outside the written notice, so it is a
// warning, never something the plan quietly allows. The plan is an estimate:
// the landlord decides, the trade can still split the visit.
// ============================================================================

import { matchSupplierWindows, formatClock, type DayWindow } from "./repair-scheduling";
import { unitWindows } from "./visit-units";

export const JOB_MINUTES_MIN = 5;
export const JOB_MINUTES_MAX = 480;
/** A stop starting more than this after its expected time is flagged. */
export const LATE_SLACK_MINUTES = 15;

export type PlanUnit = {
  id: string;
  address: string | null;
  visit_order: number | null;
  expected_minute: number | null;
  job_minutes: number | null;
  answered_at: string | null;
  availability: unknown;
  entry_ok: boolean | null;
  must_access: boolean;
};

export type PlanIssue =
  | { kind: "past_window"; byMinutes: number }
  | { kind: "after_expected"; expected: number }
  | { kind: "tenant_leaves"; homeUntil: number }
  | { kind: "tenant_out" };

export type PlanStop = {
  id: string;
  address: string | null;
  position: number;
  start: number;
  end: number;
  minutes: number;
  /** The length was blank and was taken from another unit. */
  guessed: boolean;
  waitedFor: "tenant" | null;
  mustAccess: boolean;
  issues: PlanIssue[];
};

export type VisitPlan = {
  stops: PlanStop[];
  finish: number;
  windowEnd: number;
  fits: boolean;
  guessedCount: number;
};

/** A job length from a form field: whole minutes 5 to 480, else null. */
export function parseJobMinutes(raw: unknown): number | null {
  const n = parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < JOB_MINUTES_MIN || n > JOB_MINUTES_MAX) return null;
  return n;
}

function ordered<T extends { visit_order: number | null; address: string | null }>(units: T[]): T[] {
  return [...units].sort(
    (a, b) =>
      (a.visit_order ?? 99) - (b.visit_order ?? 99) ||
      (a.address ?? "").localeCompare(b.address ?? "", "en", { numeric: true }),
  );
}

/**
 * Walk the units in order through one window. Null when no unit has a job
 * length (nothing to plan). A blank length takes the length of the unit before
 * it in the order, else the first unit that has one.
 */
export function planVisit(units: PlanUnit[], w: DayWindow): VisitPlan | null {
  const list = ordered(units);
  const firstSet = list.find((u) => u.job_minutes != null)?.job_minutes ?? null;
  if (firstSet == null) return null;
  let carry = firstSet;
  let t = w.start_minute;
  let guessedCount = 0;
  const stops: PlanStop[] = [];
  list.forEach((u, i) => {
    const guessed = u.job_minutes == null;
    const minutes = u.job_minutes ?? carry;
    carry = minutes;
    if (guessed) guessedCount++;
    let start = t;
    let waitedFor: PlanStop["waitedFor"] = null;
    const issues: PlanIssue[] = [];
    // The tenant's hours inside the window, when they want to be home.
    if (u.answered_at && u.entry_ok !== true) {
      const m = matchSupplierWindows([w], unitWindows(u.availability))[0];
      const covered = m?.covered ?? [];
      const whole = m?.status === "available";
      if (!whole && covered.length > 0) {
        const seg = covered.find((c) => c.end_minute > start);
        if (!seg) {
          issues.push({ kind: "tenant_out" });
        } else {
          if (seg.start_minute > start) {
            start = seg.start_minute;
            waitedFor = "tenant";
          }
          if (start + minutes > seg.end_minute) issues.push({ kind: "tenant_leaves", homeUntil: seg.end_minute });
        }
      }
    }
    const end = start + minutes;
    if (u.expected_minute != null && start > u.expected_minute + LATE_SLACK_MINUTES) {
      issues.push({ kind: "after_expected", expected: u.expected_minute });
    }
    if (end > w.end_minute) issues.push({ kind: "past_window", byMinutes: end - w.end_minute });
    stops.push({
      id: u.id,
      address: u.address,
      position: i + 1,
      start,
      end,
      minutes,
      guessed,
      waitedFor,
      mustAccess: u.must_access,
      issues,
    });
    t = end;
  });
  return { stops, finish: t, windowEnd: w.end_minute, fits: t <= w.end_minute, guessedCount };
}

/** One line for the landlord under a window or the booked visit. */
export function planSummary(p: VisitPlan): { tone: "ok" | "warn"; text: string } {
  const guess = p.guessedCount > 0 ? ` (${p.guessedCount} unit${p.guessedCount === 1 ? "" : "s"} without a job length use the length above)` : "";
  if (p.fits) {
    return { tone: "ok", text: `In this order the trade is done about ${formatClock(p.finish)}, inside the window${guess}.` };
  }
  const over = p.finish - p.windowEnd;
  const mustLate = p.stops.filter((s) => s.mustAccess && s.issues.some((i) => i.kind === "past_window"));
  const must = mustLate.length > 0 ? ` That includes a unit you must reach (${mustLate.map((s) => s.address ?? "Unit").join(", ")}).` : "";
  return {
    tone: "warn",
    text:
      `Does not fit: in this order the trade is done about ${formatClock(p.finish)}, ${over} minutes after the window ends at ${formatClock(p.windowEnd)}.` +
      `${must} Work past the window is not covered by the notice: change the order, shorten a job, ask the trade for a longer window, or split the visit.${guess}`,
  };
}

/** Short text for one stop's issues, for the landlord. */
export function stopIssueText(i: PlanIssue): string {
  switch (i.kind) {
    case "past_window":
      return `${i.byMinutes} min past the window`;
    case "after_expected":
      return `later than its expected time, ${formatClock(i.expected)}`;
    case "tenant_leaves":
      return `tenant home only until ${formatClock(i.homeUntil)}`;
    case "tenant_out":
      return "tenant not home by then: you or the super let the trade in";
  }
}

/** "1. Lower, 8:30 to 9:15 AM" style line for one stop. */
export function stopLine(s: PlanStop): string {
  const wait = s.waitedFor === "tenant" ? ", waits for the tenant" : "";
  const len = `${s.minutes} min${s.guessed ? " (length above)" : ""}`;
  const issues = s.issues.length ? `: ${s.issues.map(stopIssueText).join("; ")}` : "";
  return `${s.position}. ${s.address ?? "Unit"}, ${formatClock(s.start)} to ${formatClock(s.end)} (${len}${wait})${issues}`;
}
