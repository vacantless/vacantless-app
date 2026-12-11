// S871: the 15-minute timer's "home computer is quiet" email (lib/robot-heartbeat
// runnerQuietAlertDue says when). Goes to Vacantless staff only, once per quiet
// spell. The stamp is claimed BEFORE sending so two overlapping timer runs
// cannot both send. Best effort: a failure here never stops posting.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendNotificationEmail } from "@/lib/email";
import { adminEmails } from "@/lib/provisioning-server";
import {
  FORM_CHECK_EVENT,
  HOME_HEARTBEAT_EVENT,
  HOME_RUNNER_RETIRED,
  formCheckCatchUpDue,
  homeHeartbeatWakeDue,
  runnerQuietAlertDue,
  runnerQuietEmail,
} from "@/lib/robot-heartbeat";
import { POST_NOW_REPO } from "@/lib/post-now";
import { githubDispatchRequest } from "@/lib/site-signin-dispatch";

export async function runRunnerQuietAlert(admin: SupabaseClient, now = new Date()): Promise<string> {
  // S875: the home runner is retired; no "home computer is quiet" email.
  if (HOME_RUNNER_RETIRED) return "retired";
  const { data, error } = await admin
    .from("worker_heartbeats")
    .select("last_seen_at, quiet_alert_sent_at")
    .eq("runner", "home")
    .maybeSingle();
  if (error) return "read_failed";
  const row = data as { last_seen_at: string; quiet_alert_sent_at: string | null } | null;
  const beat = row ? { lastSeenAt: row.last_seen_at, quietAlertSentAt: row.quiet_alert_sent_at } : null;
  if (!beat || !runnerQuietAlertDue(beat, now)) return "quiet_ok";

  // Claim: only the run whose update still sees the old stamp sends.
  let claim = admin
    .from("worker_heartbeats")
    .update({ quiet_alert_sent_at: now.toISOString() })
    .eq("runner", "home")
    .eq("last_seen_at", beat.lastSeenAt);
  claim = beat.quietAlertSentAt ? claim.eq("quiet_alert_sent_at", beat.quietAlertSentAt) : claim.is("quiet_alert_sent_at", null);
  const { data: claimed, error: claimError } = await claim.select("runner");
  if (claimError || !claimed || claimed.length === 0) return "claim_lost";

  const email = runnerQuietEmail(beat.lastSeenAt!, now);
  let sent = 0;
  for (const to of adminEmails()) {
    const r = await sendNotificationEmail({
      to_email: to,
      subject: email.subject,
      body: email.body,
      org_name: "Vacantless",
      brand_color: null,
      logo_url: null,
      reply_to_email: null,
    });
    if (r.sent) sent++;
  }
  return sent > 0 ? "alert_sent" : "alert_not_delivered";
}

async function dispatch(event: string, token: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const { url, init } = githubDispatchRequest(token, event, {}, POST_NOW_REPO);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    clearTimeout(timer);
    return res.status === 204;
  } catch {
    return false;
  }
}

/**
 * S872: wake the home heartbeat and the daily form check when GitHub's own timer
 * missed them (robot-heartbeat homeHeartbeatWakeDue / formCheckCatchUpDue).
 * Returns a short status for the timer's JSON, e.g. "heartbeat_woken" or "none".
 * Best effort: never throws.
 */
export async function runWorkerWakeups(
  admin: SupabaseClient,
  now = new Date(),
  fetchImpl: typeof fetch = fetch,
  token: string | undefined = process.env.POST_NOW_GITHUB_TOKEN,
): Promise<string> {
  if (!token) return "no_token";
  const out: string[] = [];
  // S875: the home runner is retired; only the form-check catch-up remains.
  if (!HOME_RUNNER_RETIRED) try {
    const { data } = await admin
      .from("worker_heartbeats")
      .select("last_seen_at")
      .eq("runner", "home")
      .maybeSingle();
    const seen = (data as { last_seen_at: string | null } | null)?.last_seen_at ?? null;
    if (homeHeartbeatWakeDue(seen, now)) {
      out.push((await dispatch(HOME_HEARTBEAT_EVENT, token, fetchImpl)) ? "heartbeat_woken" : "heartbeat_wake_failed");
    }
  } catch {
    out.push("heartbeat_read_failed");
  }
  try {
    // Cheap guard first: the catch-up only exists in one tick a day.
    if (formCheckCatchUpDue(null, now)) {
      const { data } = await admin
        .from("form_checks")
        .select("checked_at")
        .order("checked_at", { ascending: false })
        .limit(1);
      const latest = ((data ?? []) as { checked_at: string }[])[0]?.checked_at ?? null;
      if (formCheckCatchUpDue(latest, now)) {
        out.push((await dispatch(FORM_CHECK_EVENT, token, fetchImpl)) ? "form_check_started" : "form_check_start_failed");
      }
    }
  } catch {
    out.push("form_check_read_failed");
  }
  return out.length ? out.join(",") : "none";
}
