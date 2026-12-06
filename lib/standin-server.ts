// ============================================================================
// S867: stand-in trade alerts, run inside the repair-visit reminder sweep
// (app/api/cron/appointment-reminder, every 15 minutes). For each open urgent
// job whose latest dispatch needs a stand-in (lib/standin.ts standinReason),
// the landlord's devices get ONE phone alert per dispatch, in daytime hours.
// It never sends the job anywhere: the landlord taps Send on the Repairs page.
// Service-role client; every read is scoped by the org it ran under.
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { pushToOrg } from "@/lib/push-server";
import { pushPayload } from "@/lib/push";
import { isActiveStatus } from "@/lib/work-orders";
import { isoDateInTz } from "@/lib/entry-notice";
import { standinReason, standinLine, standinAlert, standinAlertHoursOk } from "@/lib/standin";

export type StandinOrg = { id: string; booking_timezone: string | null };
export type StandinSummary = { alerted: number; details: Record<string, unknown>[] };

type WoRow = {
  id: string;
  title: string | null;
  status: string;
  priority: string;
  building_key: string | null;
  property: { address: string | null } | null;
};
type DispRow = {
  id: string;
  work_order_id: string;
  trade_contact_id: string | null;
  trade_name_snapshot: string | null;
  dispatch_status: string;
  offered_at: string | null;
  proposed_date: string | null;
  scheduled_for: string | null;
  standin_alerted_at: string | null;
};

export async function runStandinAlertsForOrg(
  db: SupabaseClient,
  org: StandinOrg,
  opts: { nowMs: number; dry: boolean },
): Promise<StandinSummary> {
  const out: StandinSummary = { alerted: 0, details: [] };
  if (!standinAlertHoursOk(opts.nowMs, org.booking_timezone)) return out;

  const { data: woData } = await db
    .from("work_orders")
    .select("id, title, status, priority, building_key, property:properties(address)")
    .eq("organization_id", org.id)
    .eq("priority", "urgent");
  const wos = ((woData ?? []) as unknown as WoRow[]).filter((w) => isActiveStatus(w.status));
  if (wos.length === 0) return out;

  const { data: dData } = await db
    .from("work_order_dispatches")
    .select("id, work_order_id, trade_contact_id, trade_name_snapshot, dispatch_status, offered_at, proposed_date, scheduled_for, standin_alerted_at")
    .eq("organization_id", org.id)
    .in("work_order_id", wos.map((w) => w.id))
    .order("offered_at", { ascending: false });
  const latestByWo = new Map<string, DispRow>();
  for (const d of (dData ?? []) as DispRow[]) if (!latestByWo.has(d.work_order_id)) latestByWo.set(d.work_order_id, d);

  const todayLocal = isoDateInTz(opts.nowMs, org.booking_timezone);
  for (const w of wos) {
    const latest = latestByWo.get(w.id) ?? null;
    if (!latest || latest.standin_alerted_at) continue;
    const reason = standinReason({ priority: w.priority, jobOpen: true, latest, todayLocal, nowMs: opts.nowMs });
    if (!reason) continue;

    let standinName: string | null = null;
    if (latest.trade_contact_id) {
      const { data: t } = await db
        .from("trade_contacts")
        .select("standin:standin_trade_contact_id(name, archived, email)")
        .eq("id", latest.trade_contact_id)
        .eq("organization_id", org.id)
        .maybeSingle();
      const s = (t as unknown as { standin: { name: string; archived: boolean; email: string | null } | null } | null)?.standin;
      if (s && !s.archived && /@/.test(s.email ?? "")) standinName = s.name;
    }

    const text = standinAlert({
      line: standinLine(latest.trade_name_snapshot ?? "", reason, latest),
      address: w.property?.address ?? w.building_key,
      standinName,
    });
    out.details.push({ work_order: w.id, reason, standin: !!standinName });
    if (opts.dry) continue;

    // Stamp first so a slow push can never double-alert on the next sweep.
    const { data: stamped } = await db
      .from("work_order_dispatches")
      .update({ standin_alerted_at: new Date(opts.nowMs).toISOString() })
      .eq("id", latest.id)
      .is("standin_alerted_at", null)
      .select("id");
    if (!stamped || stamped.length === 0) continue;
    await pushToOrg(
      org.id,
      "emergency",
      { ...pushPayload({ kind: "emergency", title: text.title, body: text.body, url: `/dashboard/maintenance#wo-${w.id}` }), tag: `standin-${latest.id}` },
      { admin: db },
    ).catch(() => undefined);
    out.alerted++;
  }
  return out;
}
