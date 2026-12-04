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
