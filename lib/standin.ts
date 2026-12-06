// S867 (phase 2 item 5 of REVIEW-S864-SCHEDULING-ENGINE): a stand-in trade
// for an urgent job when the usual trade can't take it. Pure rules, no I/O;
// scripts/test-s867-standin.ts tests this file.
//
// Noam's choice (2026-12-06): ONE TAP, never automatic. Sending a job commits
// money, so Vacantless only offers the stand-in; the landlord presses Send.
// The usual trade has one hour to accept an urgent job.

/** How long the usual trade has to accept an urgent job. */
export const STANDIN_WAIT_MS = 60 * 60_000;

/** Phone alerts about a stand-in go out only in these local hours. */
export const STANDIN_ALERT_START_HOUR = 8;
export const STANDIN_ALERT_END_HOUR = 21;

export type StandinReason = "declined" | "no_answer" | "too_late";

export type LatestDispatch = {
  dispatch_status: string;
  offered_at: string | null;
  proposed_date: string | null;
  scheduled_for?: string | null;
};

/** ISO date one day after `iso` (YYYY-MM-DD), in plain calendar terms. */
export function nextIsoDate(iso: string): string {
  const [y, m, d] = iso.split("-").map((n) => parseInt(n, 10));
  const t = Date.UTC(y, m - 1, d) + 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Why the stand-in should be offered for this job now, or null.
 * Only urgent, open jobs. `latest` is the job's most recent dispatch (any
 * status). "Too late" is a date later than tomorrow, the same-day or
 * next-morning standard from Noam's mail.
 */
export function standinReason(p: {
  priority: string | null | undefined;
  jobOpen: boolean;
  latest: LatestDispatch | null;
  todayLocal: string;
  nowMs: number;
}): StandinReason | null {
  if (p.priority !== "urgent" || !p.jobOpen || !p.latest) return null;
  const d = p.latest;
  if (d.dispatch_status === "declined") return "declined";
  if (d.dispatch_status === "offered") {
    const at = d.offered_at ? Date.parse(d.offered_at) : NaN;
    return Number.isFinite(at) && p.nowMs - at >= STANDIN_WAIT_MS ? "no_answer" : null;
  }
  if (d.dispatch_status === "accepted" || d.dispatch_status === "quoted" || d.dispatch_status === "scheduled") {
    const date = d.dispatch_status === "scheduled" ? d.scheduled_for ?? null : d.proposed_date;
    if (date && date > nextIsoDate(p.todayLocal)) return "too_late";
  }
  return null;
}

/** "Mar 4" style label for a YYYY-MM-DD date. */
function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** One plain line saying what went wrong. */
export function standinLine(tradeName: string, reason: StandinReason, latest: LatestDispatch | null): string {
  const name = tradeName.trim() || "The trade";
  if (reason === "declined") return `${name} declined this urgent job.`;
  if (reason === "no_answer") return `${name} has not accepted this urgent job after an hour.`;
  const date = latest?.dispatch_status === "scheduled" ? latest.scheduled_for : latest?.proposed_date;
  return date ? `${name} can't come until ${shortDate(date)}.` : `${name} can't come soon enough.`;
}

/** Is it a reasonable hour to alert the landlord's phone? */
export function standinAlertHoursOk(nowMs: number, tz: string | null | undefined): boolean {
  const h =
    parseInt(
      new Date(nowMs).toLocaleString("en-US", { timeZone: tz || "America/Toronto", hour: "2-digit", hour12: false }),
      10,
    ) % 24;
  return h >= STANDIN_ALERT_START_HOUR && h < STANDIN_ALERT_END_HOUR;
}

export type StandinCandidate = { id: string; archived?: boolean | null; email?: string | null };

/**
 * The stand-in to save on a trade: another, unarchived trade of the same
 * account that has an email (a dispatch needs one). Null clears it.
 */
export function validStandin(tradeId: string, standinId: string | null | undefined, trades: readonly StandinCandidate[]): string | null {
  const id = (standinId ?? "").trim();
  if (!id || id === tradeId) return null;
  const t = trades.find((x) => x.id === id);
  if (!t || t.archived || !/@/.test(t.email ?? "")) return null;
  return id;
}

/** The phone alert text. */
export function standinAlert(p: {
  line: string;
  address: string | null;
  standinName: string | null;
}): { title: string; body: string } {
  const where = (p.address ?? "").trim();
  const next = p.standinName ? `Open it to send it to ${p.standinName}.` : "Open it to send it to another trade.";
  return {
    title: "Urgent repair needs a trade",
    body: `${where ? `${where}. ` : ""}${p.line} ${next}`,
  };
}
