// S857d: the freshness sweep wrote a new distribution_verifications row (and a
// "stale -> stale" publish attempt) for the same ad every 15 minutes, with the
// same answer each time: 99% of 42,000 rows. Now a repeat of the run item's
// latest row only moves that row's checked_at (and next_check_at) forward; a
// new row (and attempt) is written only when the answer changes.
//
// "Same answer" is strict: every field the row records must match. Anything
// else, including a different writer or a different run item, is a change.

export type VerificationSnapshot = {
  run_item_id: string | null;
  listing_post_id: string | null;
  channel: string;
  verification_type: string;
  result: string;
  external_url: string | null;
  failure_reason: string | null;
  matched_fields: Record<string, unknown> | null;
  checked_by: string | null;
  metadata: Record<string, unknown> | null;
};

/** JSON with sorted keys, so key order never reads as a change. Pure. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`)
    .join(",")}}`;
}

/**
 * Is `next` the same answer as `prev` (the run item's latest row)? Only then
 * may the sweep update prev instead of inserting. `itemStatus` is the run
 * item's verification_status before this check: it must already equal the
 * result, so the skipped attempt would have been "X -> X", nothing happened.
 * Pure.
 */
export function isRepeatVerification(
  prev: VerificationSnapshot | null,
  next: VerificationSnapshot,
  itemStatus: string | null,
): boolean {
  if (!prev) return false;
  if (itemStatus !== next.result) return false;
  return (
    prev.run_item_id === next.run_item_id &&
    prev.listing_post_id === next.listing_post_id &&
    prev.channel === next.channel &&
    prev.verification_type === next.verification_type &&
    prev.result === next.result &&
    (prev.external_url ?? null) === (next.external_url ?? null) &&
    (prev.failure_reason ?? null) === (next.failure_reason ?? null) &&
    (prev.checked_by ?? null) === (next.checked_by ?? null) &&
    stableJson(prev.matched_fields ?? {}) === stableJson(next.matched_fields ?? {}) &&
    stableJson(prev.metadata ?? {}) === stableJson(next.metadata ?? {})
  );
}
