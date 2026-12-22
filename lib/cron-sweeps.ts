// S713e: the background sweeps, in one place. S857d: most run every 15
// minutes; the calendar ones in HOURLY_SWEEPS run once an hour (sweepsForTick).
// S870d: the pure date nudges among them (TWICE_DAILY_SWEEPS) run at 9 am and
// 3 pm Toronto only.
//
// GitHub's scheduler (.github/workflows/reminders.yml) was the only 15-minute
// timer, and on 2026-10-12/13 it ran hours apart (8:54 PM, 3:16 AM, 11:10 AM),
// so a renter's 2-hour viewing reminder or an approved post could sit for
// hours. The database now calls /api/cron/sweep-all every 15 minutes (pg_cron,
// migration 0245), which runs this list. GitHub stays on as a backup; every
// sweep is idempotent, so a double run is safe.
//
// Keep this list equal to the curl list in reminders.yml
// (scripts/test-sweep-timer.ts checks it).
export const SWEEP_PATHS = [
  "/api/cron/reminders",
  "/api/cron/feedback",
  "/api/cron/nurture",
  "/api/cron/leasing-snapshot",
  "/api/cron/viewing-reminder",
  "/api/cron/availability-tripwire",
  "/api/cron/availability-reopened-notify",
  "/api/cron/reschedule-nudge",
  "/api/cron/rent-increase",
  "/api/cron/compliance-calendar",
  "/api/cron/document-retention",
  "/api/cron/detector-eol",
  "/api/cron/equipment-eol",
  "/api/cron/appliance-care",
  "/api/cron/smart-lock-battery",
  "/api/cron/tenant-message-outbox",
  "/api/cron/tenancy-insurance",
  "/api/cron/violation-followup",
  "/api/cron/inspection-reminder",
  "/api/cron/appointment-reminder",
  "/api/cron/showing-outcome-nudge",
  "/api/cron/showing-confirmation-nudge",
  "/api/cron/distribution-freshness",
  "/api/cron/distribution-worker",
  "/api/cron/landlord-campaign",
  // S715: the welcome email sat 84 minutes on GitHub's scheduler.
  "/api/cron/onboarding-emails",
  // S717: team addresses back off Brevo's blocklist after a stray unsubscribe.
  "/api/cron/team-unsubscribe-guard",
  // S720: the daily health email to Noam (sends once a day, 8 AM Toronto).
  "/api/cron/health-digest",
  // S736: the founding free-period job was in the GitHub backup only; the
  // test wants both lists the same, and the job is safe to run twice.
  "/api/cron/founding-trial",
  // S736: emails a landlord once when a site signs them out (lib/signin-lost).
  "/api/cron/signin-lost",
  // S736: buys and releases texting numbers (lib/texting-numbers).
  "/api/cron/texting-numbers",
  // S737: one "your ads are live" email per rental turn (lib/posted-results-email).
  "/api/cron/posted-results-email",
  // S831: the monthly report for each advertised rental (lib/rental-report).
  "/api/cron/rental-report",
  // S836b: the monthly account summary (lib/account-report).
  "/api/cron/account-report",
  // S829c: a paid ad waiting at a site's checkout emails the landlord (lib/checkout-ready).
  "/api/cron/checkout-ready",
  // S761: posts an edited rental's new ad once the robot took the old one down.
  "/api/cron/ad-update-repost",
  // S771: a "New" renter we already answered, quiet for 3 days, becomes "Contacted".
  "/api/cron/quiet-new-leads",
  // S788d: unit progress reminders to the crew (lib/unit-progress-reminders).
  "/api/cron/unit-progress",
  // S796b: stops rent after the last payment clears (lib/stripe-rent-stop).
  "/api/cron/rent-stop",
  // S846e: one email when a robot takedown fails for good (lib/takedown-alerts).
  "/api/cron/takedown-alerts",
  // S878d: date reminders and tips for free form contacts (lib/tool-capture).
  "/api/cron/tool-followups",
  // S879e: "did they come?" text after a viewing, accounts that switch it on (lib/outcome-text).
  "/api/cron/showing-outcome-text",
  // S881m: property memory, the rule-read facts (lib/property-facts).
  "/api/cron/property-facts",
  // S882c: tells the landlord when a repair is waiting on them (lib/visit-outcome-followup).
  // Every 15 minutes: a tenant's "not fixed" goes at once, inside the account's own hours.
  "/api/cron/visit-outcome-followups",
  // S882d: tells the landlord when rent is not recorded in full (lib/late-rent).
  // Hourly: one message per account per day, sent between 9:00 and 20:00 Toronto.
  "/api/cron/late-rent",
] as const;

/**
 * S857d: the calendar sweeps run once an hour, not every 15 minutes. Each one
 * works on dates (a detector's end-of-life day, a policy's expiry, the 1st of
 * the month from 9 am, the 8 am health email, working-hours crew reminders),
 * stamps what it sent, and never needs a quarter-hour to land in its window:
 * an hourly run at :00 to :14 still lands inside every hour-wide window.
 * Everything that sends a time-sensitive message (viewing reminders, the
 * tenant outbox, posting, checkout, sign-in lost, welcome emails, rent stop,
 * takedown alerts, quiet replies) stays on every 15 minutes.
 */
export const HOURLY_SWEEPS: ReadonlySet<string> = new Set<string>([
  // S882d: a day-based notice, at most one a day per account. An hourly run
  // lands in its 9:00 to 20:00 window eleven times, so a failed send is tried
  // again within the hour. Not twice daily: that would leave one retry a day.
  "/api/cron/late-rent",
  "/api/cron/property-facts",
  "/api/cron/tool-followups",
  "/api/cron/detector-eol",
  "/api/cron/equipment-eol",
  "/api/cron/appliance-care",
  "/api/cron/smart-lock-battery",
  "/api/cron/tenancy-insurance",
  "/api/cron/inspection-reminder",
  "/api/cron/compliance-calendar",
  "/api/cron/rent-increase",
  "/api/cron/violation-followup",
  "/api/cron/founding-trial",
  "/api/cron/rental-report",
  "/api/cron/account-report",
  "/api/cron/document-retention",
  "/api/cron/landlord-campaign",
  "/api/cron/health-digest",
  "/api/cron/unit-progress",
]);

/**
 * S870d: of the hourly sweeps, the pure date nudges run twice a day. Each one
 * compares a stored date (a detector's or appliance's end-of-life day, a
 * policy's expiry, an inspection or remedy date, a lock battery's due month,
 * a seasonal calendar item) with today, emails the operator once, and stamps
 * it. None of them can owe anything sooner than "today", and in 14 days of runs
 * none of them sent a thing. They ride the :00 tick at 9 am and 3 pm Toronto:
 * 9 am is a working-hours send, and 3 pm catches a day whose 9 am tick was
 * missed. Every one stamps what it sent, so the second run sends nothing new.
 *
 * Left hourly on purpose: rent-increase, founding-trial (ends Stripe free
 * periods), landlord-campaign (hour-based gaps between steps),
 * document-retention (still draining the old proof rows in batches),
 * health-digest (8 am), the 1st-of-month reports, unit-progress.
 */
export const TWICE_DAILY_SWEEPS: ReadonlySet<string> = new Set<string>([
  // S881m: nothing in it is owed sooner than "today".
  "/api/cron/property-facts",
  "/api/cron/detector-eol",
  "/api/cron/equipment-eol",
  "/api/cron/appliance-care",
  "/api/cron/smart-lock-battery",
  "/api/cron/tenancy-insurance",
  "/api/cron/inspection-reminder",
  "/api/cron/violation-followup",
  "/api/cron/compliance-calendar",
]);

/** The Toronto hours whose :00 tick runs TWICE_DAILY_SWEEPS. */
export const TWICE_DAILY_TORONTO_HOURS: readonly number[] = [9, 15];

export type SweepCadence = "every_15_min" | "hourly" | "twice_daily";

/** How often a sweep runs. Pure. */
export function sweepCadence(path: string): SweepCadence {
  if (TWICE_DAILY_SWEEPS.has(path)) return "twice_daily";
  return HOURLY_SWEEPS.has(path) ? "hourly" : "every_15_min";
}

/** The Toronto clock hour (0 to 23) at `now`. Pure. */
export function torontoHour(now: Date): number {
  const h = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    hour: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(now)
    .find((p) => p.type === "hour")?.value;
  return Number(h ?? "-1");
}

/** S870d: is this the tick that runs the twice-daily sweeps? Pure. */
export function isTwiceDailyTick(now: Date): boolean {
  return isHourlyTick(now) && TWICE_DAILY_TORONTO_HOURS.includes(torontoHour(now));
}

/**
 * Is this the tick that runs the hourly sweeps? The database timer fires at
 * :00, :15, :30 and :45; the hourly group rides the :00 tick (minute 0 to 14).
 * Toronto is a whole number of hours from UTC, so the UTC minute is the
 * Toronto minute. Pure.
 */
export function isHourlyTick(now: Date): boolean {
  return now.getUTCMinutes() < 15;
}

/**
 * The sweeps to run on this tick, in SWEEP_PATHS order. `all` (a person's
 * manual run) runs every sweep. Running a sweep twice is safe: each one
 * stamps what it sent. Pure.
 */
export function sweepsForTick(now: Date, all = false): string[] {
  const hourly = all || isHourlyTick(now);
  const twiceDaily = all || isTwiceDailyTick(now);
  return SWEEP_PATHS.filter((p) => {
    const cadence = sweepCadence(p);
    if (cadence === "every_15_min") return true;
    if (cadence === "hourly") return hourly;
    return twiceDaily;
  });
}

export type SweepResult = {
  path: string;
  status: number | null;
  ms: number;
  error?: string;
  /** S728: what the sweep answered ("disabled" when its flag is off). */
  reason?: string | null;
  sent?: number | null;
  /** S748: the sweep's own "ok" answer. false means it hit an error even though it answered 200. */
  bodyOk?: boolean | null;
};

/** S748: a sweep slower than this is close to the 60 s platform limit. */
export const SLOW_SWEEP_MS = 40_000;

/** S748: did this sweep fail? A 200 that says ok:false is a failure too. Pure. */
export function sweepFailed(r: SweepResult): boolean {
  return r.status == null || r.status >= 400 || r.bodyOk === false;
}

/** S728: the per-path answers worth keeping on the sweep_runs row. Pure. */
export type SweepDetail = { status: number | null; reason?: string; sent?: number; ms?: number; ok?: false };
export function sweepDetails(results: SweepResult[]): Record<string, SweepDetail> {
  const out: Record<string, SweepDetail> = {};
  for (const r of results) {
    const key = r.path.replace("/api/cron/", "");
    const d: SweepDetail = { status: r.status };
    if (typeof r.reason === "string" && r.reason) d.reason = r.reason.slice(0, 160);
    else if (r.error) d.reason = r.error.slice(0, 160);
    if (typeof r.sent === "number") d.sent = r.sent;
    // S748: keep the time, so a sweep creeping toward the limit is visible.
    if (typeof r.ms === "number") d.ms = r.ms;
    if (sweepFailed(r)) d.ok = false;
    out[key] = d;
  }
  return out;
}

/** S728: sweeps a flag has switched off, from one run's details. Pure. */
export function disabledSweeps(details: Record<string, { reason?: string }> | null | undefined): string[] {
  if (!details) return [];
  return Object.entries(details)
    .filter(([, d]) => typeof d?.reason === "string" && /disabled|not_configured|not_enabled/.test(d.reason))
    .map(([k]) => k)
    .sort();
}

/** One line per sweep, for the route's JSON summary. Pure. */
export function summarizeSweeps(results: SweepResult[]): {
  ran: number;
  succeeded: number;
  failed: string[];
  slow: string[];
} {
  // S748: a sweep that answered 200 with ok:false used to count as a success,
  // so a query error inside it never reached the health email.
  const failed = results
    .filter(sweepFailed)
    .map((r) => `${r.path}:${r.status == null ? r.error ?? "error" : r.status >= 400 ? r.status : "not_ok"}`);
  const slow = results.filter((r) => r.ms >= SLOW_SWEEP_MS).map((r) => r.path);
  return { ran: results.length, succeeded: results.length - failed.length, failed, slow };
}

/** The path part of a "failed" entry ("/api/cron/x:500" -> "/api/cron/x"). Pure. */
export function failedPath(entry: string): string {
  const i = entry.indexOf(":");
  return i === -1 ? entry : entry.slice(0, i);
}

/**
 * S748: sweeps that failed in this run AND the run before. One failure can be
 * a blip (a timeout, a deploy); two in a row (30 minutes) is worth an email
 * now rather than in tomorrow's 8 AM digest. Pure.
 */
export function repeatFailures(current: string[], previous: string[] | null | undefined): string[] {
  const prev = new Set((previous ?? []).map(failedPath));
  return [...new Set(current.map(failedPath))].filter((p) => prev.has(p)).sort();
}
