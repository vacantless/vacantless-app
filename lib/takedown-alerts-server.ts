// S846e: the 15-minute sweep step that sends the one takedown alert
// (lib/takedown-alerts). Uses the existing "ads still up" message, so the
// landlord's switch and wording for it apply. Best-effort per item.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendOrgNotification } from "@/lib/notifications-server";
import { resolveLeadNotifyEmailsPreferMemberFallback } from "@/lib/leads-notify";
import { stillUpNoticeVars, type StillUpPost } from "@/lib/ads-still-up";
import { stillUpDashboardUrl } from "@/lib/ads-still-up-server";
import { takedownAlertDue, takedownRetryWakes, type RetryWakeRow, type TakedownAlertRow } from "@/lib/takedown-alerts";
import { triggerRentalsTakedown, triggerTakedownNow } from "@/lib/post-now";

type Row = TakedownAlertRow & {
  id: string;
  organization_id: string;
  run_id: string;
  listing_post_id: string | null;
};

export async function runTakedownAlerts(admin: SupabaseClient, now = new Date()) {
  const out = { ok: true, checked: 0, sent: 0, skipped: 0, failed: 0 };
  const { data, error } = await admin
    .from("distribution_run_items")
    .select("id, organization_id, run_id, channel, listing_post_id, publish_status, error_code, last_attempted_at, next_retry_at, landlord_notified_at")
    .eq("transport", "takedown")
    .eq("mode", "concierge")
    .is("landlord_notified_at", null)
    .in("publish_status", ["queued", "needs_operator"])
    .limit(200);
  if (error) return { ...out, ok: false, error: error.message };
  for (const r of (data ?? []) as Row[]) {
    out.checked++;
    const why = takedownAlertDue(r, now.getTime());
    if (!why) continue;
    try {
      const [{ data: run }, { data: post }, { data: org }] = await Promise.all([
        admin.from("distribution_runs").select("property_id").eq("id", r.run_id).maybeSingle(),
        r.listing_post_id
          ? admin.from("listing_posts").select("id, portal, url, status, label").eq("id", r.listing_post_id).maybeSingle()
          : Promise.resolve({ data: null }),
        admin
          .from("organizations")
          .select("id, name, brand_color, logo_url, reply_to_email, public_contact_email")
          .eq("id", r.organization_id)
          .maybeSingle(),
      ]);
      const propertyId = (run as { property_id: string | null } | null)?.property_id ?? null;
      const p = post as StillUpPost | null;
      const o = org as {
        id: string;
        name: string | null;
        brand_color: string | null;
        logo_url: string | null;
        reply_to_email: string | null;
        public_contact_email: string | null;
      } | null;
      // Already down by another route (the landlord, or a later try): stamp and move on.
      if (!propertyId || !o || !p || p.status !== "live") {
        await admin.from("distribution_run_items").update({ landlord_notified_at: now.toISOString() }).eq("id", r.id);
        out.skipped++;
        continue;
      }
      const { data: prop } = await admin
        .from("properties")
        .select("address, status, archived_at")
        .eq("id", propertyId)
        .maybeSingle();
      const pr = prop as { address: string | null; status: string | null; archived_at: string | null } | null;
      const dashboardUrl = stillUpDashboardUrl(propertyId);
      await sendOrgNotification({
        client: admin,
        org: { id: o.id, name: o.name, brand_color: o.brand_color, logo_url: o.logo_url, reply_to_email: o.reply_to_email },
        eventKey: "leasing.ads_still_up",
        vars: stillUpNoticeVars({
          orgName: o.name,
          address: pr?.address ?? null,
          status: pr?.status ?? null,
          archived: !!pr?.archived_at,
          posts: [p],
          dashboardUrl,
        }),
        operatorFallback: resolveLeadNotifyEmailsPreferMemberFallback([], [o.reply_to_email, o.public_contact_email]),
        action: { label: "Open the rental", url: dashboardUrl },
      });
      await admin.from("distribution_run_items").update({ landlord_notified_at: now.toISOString() }).eq("id", r.id);
      console.log("[takedown-alerts] sent", r.id, r.channel, why);
      out.sent++;
    } catch (e) {
      out.failed++;
      console.error("[takedown-alerts] failed", r.id, e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}

// S847a: wake the robot for a takedown retry that came due (lib/takedown-alerts
// takedownRetryWakes). Best-effort: a lost dispatch is tried again next sweep.
export async function runTakedownRetryWake(
  admin: SupabaseClient,
  now = new Date(),
  wake: { cloud: () => Promise<boolean>; home: () => Promise<boolean> } = {
    cloud: () => triggerTakedownNow(),
    home: () => triggerRentalsTakedown(),
  },
) {
  const { data, error } = await admin
    .from("distribution_run_items")
    .select("channel, publish_status, attempt_count, next_retry_at, last_attempted_at")
    .eq("transport", "takedown")
    .in("publish_status", ["queued", "submitting"])
    .limit(500);
  if (error) return { ok: false, error: error.message, cloud: false, home: false };
  const want = takedownRetryWakes((data ?? []) as RetryWakeRow[], now.getTime());
  const cloud = want.cloud ? await wake.cloud() : false;
  const home = want.home ? await wake.home() : false;
  if (want.cloud || want.home) console.log("[takedown-retry-wake]", JSON.stringify({ want, cloud, home }));
  return { ok: true, want, cloud, home };
}
