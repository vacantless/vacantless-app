// S846e (REVIEW-S846-TAKEDOWN-FABLE): when a robot takedown fails for good,
// or no robot picks it up, the landlord is emailed once ("ads still up",
// naming that ad). Before this a failed takedown told nobody (Unit 9). Pure.

export const NO_PICKUP_MS: Record<string, number> = {
  kijiji: 6 * 60 * 60_000,
  zumper: 6 * 60 * 60_000,
  // The home runner wakes on the press but may be asleep; its daily run is 9:17 am.
  rentals_ca: 26 * 60 * 60_000,
};

export type TakedownAlertRow = {
  channel: string;
  publish_status: string | null;
  error_code: string | null;
  last_attempted_at: string | null;
  next_retry_at: string | null;
  landlord_notified_at: string | null;
};

/** Why this takedown should email the landlord now, or null. */
export function takedownAlertDue(r: TakedownAlertRow, nowMs: number): "failed" | "no_pickup" | null {
  if (r.landlord_notified_at) return null;
  if (r.publish_status === "needs_operator" && r.error_code === "takedown_failed") return "failed";
  if (r.publish_status !== "queued") return null;
  const wait = NO_PICKUP_MS[r.channel];
  if (!wait) return null;
  // A retry waiting for its time is the robot working, not a missed pickup.
  const since = Date.parse(r.next_retry_at ?? r.last_attempted_at ?? "");
  if (!Number.isFinite(since)) return null;
  return nowMs - since >= wait ? "no_pickup" : null;
}

// S847a: a takedown try that failed sets next_retry_at (10 min, then 3 h), but
// nothing started a robot run when that time came: the retry waited for the
// 3-hourly takedown-sites schedule (251 Manitoba Kijiji, 2026-11-28: due 4:46 pm,
// next run 7:37 pm). The 15-minute sweep now wakes the robot for a due retry.
// Only retries due in the last 2 hours, so an item the robot keeps skipping
// cannot wake it forever; not while a try on that runner is in flight.
export const RETRY_WAKE_WINDOW_MS = 2 * 60 * 60_000;
export const RETRY_IN_FLIGHT_MS = 30 * 60_000;
const CLOUD_TAKEDOWN = new Set(["kijiji", "zumper"]);
const HOME_TAKEDOWN = new Set(["rentals_ca"]);

export type RetryWakeRow = {
  channel: string;
  publish_status: string | null;
  attempt_count: number | null;
  next_retry_at: string | null;
  last_attempted_at: string | null;
};

/** Which robot runners a due takedown retry should wake now. */
export function takedownRetryWakes(rows: RetryWakeRow[], nowMs: number): { cloud: boolean; home: boolean } {
  const busy = (set: Set<string>) =>
    rows.some((r) => {
      if (!set.has(r.channel) || r.publish_status !== "submitting") return false;
      const t = Date.parse(r.last_attempted_at ?? "");
      return Number.isFinite(t) && nowMs - t < RETRY_IN_FLIGHT_MS;
    });
  const due = (set: Set<string>) =>
    rows.some((r) => {
      if (!set.has(r.channel) || r.publish_status !== "queued") return false;
      if ((r.attempt_count ?? 0) < 1) return false;
      const t = Date.parse(r.next_retry_at ?? "");
      return Number.isFinite(t) && t <= nowMs && nowMs - t < RETRY_WAKE_WINDOW_MS;
    });
  return {
    cloud: due(CLOUD_TAKEDOWN) && !busy(CLOUD_TAKEDOWN),
    home: due(HOME_TAKEDOWN) && !busy(HOME_TAKEDOWN),
  };
}
