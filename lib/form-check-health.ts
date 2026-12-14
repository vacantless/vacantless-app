// S862: the daily dark form check in the 8 AM health email
// (REVIEW-S857-TECHNICAL #7 item 2). Pure. The worker (src/form-check.ts) opens
// each site's post form on Noam's own account for a test rental, fills it and
// stops BEFORE Post, then saves one row per site in form_checks. A site that
// changed its form is then found here, before a landlord's post fails.
// Keep the schedule in lockstep with the worker's FORM_CHECK_SCHEDULE.

import { coverageLabel } from "@/lib/posting-coverage";

export const FORM_CHECK_SITES: Record<string, { every: string; staleHours: number }> = {
  kijiji: { every: "every day", staleHours: 30 },
  zumper: { every: "every Monday", staleHours: 8 * 24 + 6 },
};

export type FormCheckRow = {
  channel: string;
  checked_at: string;
  ok: boolean;
  outcome: string;
  filled_count: number | null;
  detail: string | null;
};

export type FormCheckFacts = { checked: boolean; rows: FormCheckRow[] };

const PLAIN: Record<string, string> = {
  needs_login: "the robot is signed out of the site",
  no_session: "there is no saved sign-in for the site",
  cloudflare: "the site showed a bot check",
  captcha: "the site asked for a captcha",
  no_form: "the post form did not open",
  review_not_reached: "the form stopped before the last step",
  no_fill: "the form opened but no field could be filled",
  no_publish_button: "the last step had no Publish button",
  landlord_setup_needed: "the site wants the account set up as a landlord",
  validation_error: "the site rejected a field",
  error: "the run crashed",
  no_item: "the test item was not picked up",
  no_output: "the run printed no result",
  submit_ready: "nothing was filled",
};

export function plainFormOutcome(outcome: string): string {
  return PLAIN[outcome] ?? outcome.replace(/_/g, " ");
}

/** Problem lines for the health email. Empty when every site's form filled on time. */
export function formCheckLines(facts: FormCheckFacts | null | undefined, now: Date): string[] {
  if (!facts?.checked) return [];
  const out: string[] = [];
  for (const [channel, site] of Object.entries(FORM_CHECK_SITES)) {
    const name = coverageLabel(channel);
    const row = facts.rows.find((r) => r.channel === channel);
    if (!row) {
      out.push(`The ${name} form check has not run yet (it runs ${site.every}). Check the form-check workflow on GitHub.`);
      continue;
    }
    if (row.outcome === "post_clicked") {
      out.push(`The ${name} form check pressed Post. It never should. Check ${name} for a new ad now and tell Claude.`);
      continue;
    }
    const hours = Math.round((now.getTime() - Date.parse(row.checked_at)) / 3_600_000);
    if (Number.isFinite(hours) && hours > site.staleHours) {
      out.push(`The ${name} form check last ran ${hours} hours ago (it runs ${site.every}). Check the form-check workflow on GitHub.`);
      continue;
    }
    // S878: no robot job to test with (no account robot-posts to this site
    // now). Not a broken form: say nothing rather than raise a false alarm.
    if (isNoTestJob(row)) continue;
    if (!row.ok) {
      const filled = typeof row.filled_count === "number" ? ` (${row.filled_count} fields filled)` : "";
      out.push(
        `The ${name} form check failed: ${plainFormOutcome(row.outcome)}${filled}. Posts to ${name} may fail the same way. The screenshots are on the form-check run on GitHub.`,
      );
    }
  }
  return out;
}

/** S878: the worker found no approved job to test this site with. */
export function isNoTestJob(row: Pick<FormCheckRow, "outcome" | "detail">): boolean {
  return row.outcome === "no_item" && row.detail === "no_approved_job";
}

/** S878: false only when an account's robot posting is switched off. */
export function robotPostsForOrg(org: { posting_autopilot?: boolean | null } | null | undefined): boolean {
  return org?.posting_autopilot !== false;
}
