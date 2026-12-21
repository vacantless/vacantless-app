// S881u: should a reminder be tried again on the next run? Yes when every
// send was tried and failed, or the send threw. No when it was delivered, or
// when nothing was tried (the event is off, or nobody is set to receive it):
// stamping those stops the same reminder being rebuilt every 15 minutes.
// Used by the reminder sweeps under app/api/cron so a reminder is never
// marked sent when nobody got it. Pure. Tested in scripts/test-s881u-notify-retry.ts.
export function shouldRetrySend(result: { delivered: boolean; attempted: number; skipped?: string | null } | null | undefined): boolean {
  if (!result) return true;
  return (result.attempted > 0 && !result.delivered) || result.skipped === "threw";
}
