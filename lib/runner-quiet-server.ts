// S871: the 15-minute timer's "home computer is quiet" email (lib/robot-heartbeat
// runnerQuietAlertDue says when). Goes to Vacantless staff only, once per quiet
// spell. The stamp is claimed BEFORE sending so two overlapping timer runs
// cannot both send. Best effort: a failure here never stops posting.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendNotificationEmail } from "@/lib/email";
import { adminEmails } from "@/lib/provisioning-server";
import { runnerQuietAlertDue, runnerQuietEmail } from "@/lib/robot-heartbeat";

export async function runRunnerQuietAlert(admin: SupabaseClient, now = new Date()): Promise<string> {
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
