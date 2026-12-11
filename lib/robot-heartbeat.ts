// S859g: the robot's heartbeat rules (REVIEW-S857-TECHNICAL #7). Pure.
//
// 1. The home computer runs the Rentals.ca posts. If it is off or asleep, its
//    jobs wait in GitHub's queue and nothing says so. The health email flags
//    it when a home post has waited more than HOME_SILENT_HOURS and the home
//    computer has not run since that post was approved.
// 2. When a post is approved we ask GitHub to run the robot now (post-now). A
//    lost request meant waiting up to 3 hours for the scheduled run. The
//    15-minute timer asks again for an approval that has waited
//    NUDGE_AFTER_MINUTES, but only inside a short window, so an item that is
//    stuck for another reason (signed out) does not start a run every 15 minutes.

// S875 (AUDIT-S875-REMOVE-HOME-MAC): the home runner (Noam's Mac) is retired.
// The rules below stay as they were; the callers (runner-quiet-server, the
// health email) check HOME_RUNNER_RETIRED and skip them: no wake, no quiet
// email, no home-computer lines.
export const HOME_RUNNER_RETIRED = true;
export const HOME_LANE_CHANNELS: readonly string[] = ["rentals_ca"];
export const HOME_SILENT_HOURS = 6;
export const NUDGE_AFTER_MINUTES = 20;
export const NUDGE_UNTIL_MINUTES = 50;

export type WaitingApproval = { channel: string; approvedAt: string };

export type HomeRunnerFacts = {
  checked: boolean;
  lastSeenAt: string | null;
  waiting: WaitingApproval[];
};

function hoursBetween(a: number, b: number): number {
  return (b - a) / 3_600_000;
}

/** The problem line for the health email, or null when all is well. */
export function homeRunnerLine(facts: HomeRunnerFacts | null | undefined, now: Date): string | null {
  if (!facts?.checked) return null;
  const home = facts.waiting.filter((w) => HOME_LANE_CHANNELS.includes(w.channel));
  if (home.length === 0) return null;
  const oldest = Math.min(...home.map((w) => Date.parse(w.approvedAt)).filter((n) => Number.isFinite(n)));
  if (!Number.isFinite(oldest)) return null;
  const waitedHours = hoursBetween(oldest, now.getTime());
  if (waitedHours < HOME_SILENT_HOURS) return null;
  const seen = facts.lastSeenAt ? Date.parse(facts.lastSeenAt) : NaN;
  if (Number.isFinite(seen) && seen >= oldest) return null;
  const posts = home.length === 1 ? "1 Rentals.ca post has" : `${home.length} Rentals.ca posts have`;
  const since = Number.isFinite(seen)
    ? `The home computer last ran ${Math.round(hoursBetween(seen, now.getTime()))} hours ago.`
    : "The home computer has not checked in yet.";
  return `${posts} waited ${Math.round(waitedHours)} hours for the home computer. ${since} Check the Mac is on and awake and the GitHub runner is running.`;
}

/** True when the 15-minute timer should ask GitHub to run the robot again. */
export function shouldNudgePostNow(approvedAt: string[], now: Date): boolean {
  const t = now.getTime();
  return approvedAt.some((iso) => {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return false;
    const mins = (t - at) / 60_000;
    return mins >= NUDGE_AFTER_MINUTES && mins < NUDGE_UNTIL_MINUTES;
  });
}

// S871 (REVIEW-S870 hygiene): the home computer quiet with nothing waiting.
// Rentals.ca posts, takedowns and renewals all run there. From S871 the worker's
// home-heartbeat.yml checks in every 2 hours even on a quiet day, so 12 hours of
// silence means the Mac is off, asleep or the runner stopped. One email per
// quiet spell (worker_heartbeats.quiet_alert_sent_at), sent from the 15-minute
// timer, plus a line in the 8 AM health email while it lasts.
export const HOME_QUIET_HOURS = 12;
export const RUNBOOK_IF_AWAY = "claude/RUNBOOK-IF-NOAM-IS-AWAY.md";

export type HomeBeat = { lastSeenAt: string | null; quietAlertSentAt: string | null };

/** Whole hours since the home computer last checked in, or null if it never has. */
export function homeQuietHours(lastSeenAt: string | null | undefined, now: Date): number | null {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (!Number.isFinite(seen)) return null;
  return Math.floor(hoursBetween(seen, now.getTime()));
}

/** True when the one "home computer is quiet" email for this quiet spell is due. */
export function runnerQuietAlertDue(beat: HomeBeat | null | undefined, now: Date): boolean {
  if (!beat?.lastSeenAt) return false; // never checked in: no home computer set up
  const hours = homeQuietHours(beat.lastSeenAt, now);
  if (hours === null || hours < HOME_QUIET_HOURS) return false;
  const seen = Date.parse(beat.lastSeenAt);
  const sent = beat.quietAlertSentAt ? Date.parse(beat.quietAlertSentAt) : NaN;
  return !(Number.isFinite(sent) && sent >= seen);
}

function torontoWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-CA", {
    timeZone: "America/Toronto",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The health email line while the home computer is quiet, or null. */
export function homeQuietLine(lastSeenAt: string | null | undefined, now: Date): string | null {
  const hours = homeQuietHours(lastSeenAt, now);
  if (hours === null || hours < HOME_QUIET_HOURS || !lastSeenAt) return null;
  return `The home computer has not checked in for ${hours} hours (last ${torontoWhen(lastSeenAt)}). Rentals.ca posts, takedowns and renewals wait until it is back. Check the Mac is on and awake and the GitHub runner is running.`;
}

/** The one email to Vacantless staff when the home computer goes quiet. */
export function runnerQuietEmail(lastSeenAt: string, now: Date): { subject: string; body: string } {
  const hours = homeQuietHours(lastSeenAt, now) ?? HOME_QUIET_HOURS;
  return {
    subject: `Home computer quiet for ${hours} hours`,
    body: [
      `The home computer (the Mac that runs the GitHub runner "noam-mac") has not checked in for ${hours} hours. It last checked in ${torontoWhen(lastSeenAt)}, Toronto time.`,
      "While it is quiet, Rentals.ca posts, Rentals.ca takedowns and the free-ad renewals wait. Kijiji, Zumper, Marketplace and everything else keep running.",
      "To fix it: make sure the Mac is on, awake and online. Then open GitHub, vacantless-worker, Settings, Actions, Runners: noam-mac should say Idle. If it says Offline, open Terminal and run: cd ~/actions-runner && ./svc.sh start",
      `If Noam is away, the steps for whoever covers are in the project doc ${RUNBOOK_IF_AWAY}.`,
      "You get this email once per quiet spell. It comes again only after the computer checks in and then goes quiet again.",
    ].join("\n\n"),
  };
}

// S872: GitHub's own timer is not reliable for this repo (Dec 7: home-heartbeat
// fired once in 11 hours on a 2-hour cron; form-check ran 8 hours late on Dec 6).
// So the app's 15-minute timer (Vercel, reliable) wakes both by repository_dispatch:
// the heartbeat when the home computer is 110+ minutes late, and the form check
// once at 07:00 Toronto when the 06:23 run has not written a row. If the Mac is
// really off, the woken job just waits in GitHub's queue and the 12-hour quiet
// email still goes out, so the alert stays honest.
export const HOME_HEARTBEAT_EVENT = "home-heartbeat";
export const FORM_CHECK_EVENT = "form-check";
export const HOME_WAKE_AFTER_MINUTES = 110;

/** True when the home heartbeat is late enough that the app should wake it. */
export function homeHeartbeatWakeDue(lastSeenAt: string | null | undefined, now: Date): boolean {
  if (!lastSeenAt) return false; // never checked in: no home computer set up
  const seen = Date.parse(lastSeenAt);
  if (!Number.isFinite(seen)) return false;
  return (now.getTime() - seen) / 60_000 >= HOME_WAKE_AFTER_MINUTES;
}

/**
 * True in the one 15-minute tick from 12:00 UTC (07:00 Toronto in winter, 08:00
 * in summer) when no form check has been written since 11:00 UTC today, so the
 * catch-up run finishes before the 8 AM health email in winter.
 */
export function formCheckCatchUpDue(latestCheckedAt: string | null | undefined, now: Date): boolean {
  const h = now.getUTCHours();
  const m = now.getUTCMinutes();
  if (h !== 12 || m >= 15) return false;
  const since = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 11, 0, 0);
  const latest = latestCheckedAt ? Date.parse(latestCheckedAt) : NaN;
  return !(Number.isFinite(latest) && latest >= since);
}
