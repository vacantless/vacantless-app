// S857b: pure decision for /api/health. Healthy = the database answered and
// the newest sweep ran under 30 minutes ago. Nothing here carries ids or counts.
export const SWEEP_MAX_AGE_MINUTES = 30;

export type HealthBody = {
  ok: boolean;
  db: boolean;
  sweep_age_minutes: number | null;
  checked_at: string;
};

export function healthDecision(input: {
  dbOk: boolean;
  lastSweepAt: string | null;
  now: Date;
}): { status: 200 | 503; body: HealthBody } {
  const t = input.lastSweepAt ? Date.parse(input.lastSweepAt) : NaN;
  const age = Number.isFinite(t)
    ? Math.max(0, Math.round((input.now.getTime() - t) / 60000))
    : null;
  const fresh = age !== null && age < SWEEP_MAX_AGE_MINUTES;
  const ok = input.dbOk && fresh;
  return {
    status: ok ? 200 : 503,
    body: { ok, db: input.dbOk, sweep_age_minutes: age, checked_at: input.now.toISOString() },
  };
}
