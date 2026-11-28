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
