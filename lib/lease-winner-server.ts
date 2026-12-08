// S820e: mark the renter with the accepted offer Leased when their unit is marked Rented.
// S873: or the renter the landlord picked in "Who rented it?".
// Never throws: the unit's takedown must not fail because of this.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LEASE_WINNER_NOTE,
  LEASE_WINNER_PICKED_NOTE,
  resolveLeaseChoice,
  rentedPickOptions,
  type LeaseCandidate,
  type RentedPickLead,
  type RentedPickOption,
} from "@/lib/lease-winner";

export async function markLeaseWinner(args: {
  client: SupabaseClient;
  organizationId: string;
  propertyId: string;
  /** S873: "Who rented it?" (a renter id, "outside", or empty for the offer rule). */
  choice?: string | null;
}): Promise<string | null> {
  const { client, organizationId, propertyId } = args;
  try {
    const { data: leadRows } = await client
      .from("leads")
      .select("id, status")
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .not("status", "in", "(leased,lost)")
      .limit(500);
    const leads = (leadRows ?? []) as { id: string; status: string | null }[];
    if (leads.length === 0) return null;
    const ids = leads.map((l) => l.id);
    const { data: offers } = await client
      .from("application_offers")
      .select("lead_id")
      .eq("organization_id", organizationId)
      .eq("status", "accepted")
      .in("lead_id", ids);
    const offered = new Set(((offers ?? []) as { lead_id: string }[]).map((r) => r.lead_id));
    const candidates: LeaseCandidate[] = leads.map((l) => ({
      id: l.id,
      status: l.status,
      acceptedOffer: offered.has(l.id),
    }));
    const { winner, picked } = resolveLeaseChoice(args.choice, candidates);
    if (!winner) return null;
    await setLeased(client, organizationId, winner, new Date().toISOString().slice(0, 10), picked ? LEASE_WINNER_PICKED_NOTE : LEASE_WINNER_NOTE);
    return winner;
  } catch (err) {
    console.error("[lease-winner] failed", err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function setLeased(client: SupabaseClient, organizationId: string, leadId: string, leasedDate: string, note: string) {
  await client
    .from("leads")
    .update({ status: "leased", leased_date: leasedDate })
    .eq("id", leadId)
    .eq("organization_id", organizationId);
  await client.from("messages").insert({
    organization_id: organizationId,
    lead_id: leadId,
    channel: "note",
    direction: "outbound",
    body: note,
  });
}

/** S873: this rental's renters for "Who rented it?", most likely first. */
export async function loadRentedPickOptions(args: {
  client: SupabaseClient;
  organizationId: string;
  propertyId: string;
  /** On Mark as rented, Lost renters closed long ago are not offered. */
  openOnly?: boolean;
}): Promise<{ options: RentedPickOption[]; hasLeased: boolean; offerPick: string | null }> {
  const { client, organizationId, propertyId } = args;
  const empty = { options: [], hasLeased: false, offerPick: null };
  try {
    let q = client
      .from("leads")
      .select("id, name, email, source, status, created_at")
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false })
      .limit(300);
    if (args.openOnly) q = q.neq("status", "lost");
    const [{ data: leadRows }, { data: orgRow }] = await Promise.all([
      q,
      client.from("organizations").select("booking_timezone").eq("id", organizationId).maybeSingle(),
    ]);
    type Row = { id: string; name: string | null; email: string | null; source: string | null; status: string | null; created_at: string };
    const rows = (leadRows ?? []) as Row[];
    if (rows.length === 0) return empty;
    const ids = rows.map((r) => r.id);
    const [{ data: offers }, { data: views }] = await Promise.all([
      client.from("application_offers").select("lead_id").eq("organization_id", organizationId).eq("status", "accepted").in("lead_id", ids),
      client
        .from("showings")
        .select("lead_id, scheduled_at, outcome")
        .eq("organization_id", organizationId)
        .eq("property_id", propertyId)
        .in("lead_id", ids)
        .limit(1000),
    ]);
    const offered = new Set(((offers ?? []) as { lead_id: string }[]).map((r) => r.lead_id));
    const lastView = new Map<string, string>();
    for (const v of (views ?? []) as { lead_id: string; scheduled_at: string | null; outcome: string | null }[]) {
      if (!v.scheduled_at || v.outcome === "cancelled" || v.outcome === "no_show") continue;
      const prev = lastView.get(v.lead_id);
      if (!prev || prev < v.scheduled_at) lastView.set(v.lead_id, v.scheduled_at);
    }
    const leads: RentedPickLead[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      source: r.source,
      status: r.status,
      createdAt: r.created_at,
      acceptedOffer: offered.has(r.id),
      lastViewingAt: lastView.get(r.id) ?? null,
    }));
    const open = leads.filter((l) => l.acceptedOffer && l.status !== "leased" && l.status !== "lost");
    return {
      options: rentedPickOptions(leads, {
        timeZone: (orgRow as { booking_timezone: string | null } | null)?.booking_timezone || undefined,
      }),
      hasLeased: rows.some((r) => r.status === "leased"),
      offerPick: open.length === 1 ? open[0].id : null,
    };
  } catch (err) {
    console.error("[lease-winner] options failed", err instanceof Error ? err.message : String(err));
    return empty;
  }
}

/**
 * S873: on a unit already marked rented, record who rented it. Only when no
 * renter on the unit is Leased yet, and only one of this unit's renters.
 * Nobody is emailed. The leased date is the day the unit was marked rented
 * when we know it.
 */
export async function setRentedBy(args: {
  client: SupabaseClient;
  organizationId: string;
  propertyId: string;
  leadId: string;
}): Promise<boolean> {
  const { client, organizationId, propertyId, leadId } = args;
  try {
    const [{ data: lead }, { count }, { data: outcome }] = await Promise.all([
      client
        .from("leads")
        .select("id, status")
        .eq("id", leadId)
        .eq("organization_id", organizationId)
        .eq("property_id", propertyId)
        .maybeSingle(),
      client
        .from("leads")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("property_id", propertyId)
        .eq("status", "leased"),
      client
        .from("leased_outcomes")
        .select("leased_at")
        .eq("organization_id", organizationId)
        .eq("property_id", propertyId)
        .order("leased_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (!lead || (count ?? 0) > 0) return false;
    const at = (outcome as { leased_at: string | null } | null)?.leased_at;
    const date = at ? String(at).slice(0, 10) : new Date().toISOString().slice(0, 10);
    await setLeased(client, organizationId, leadId, date, LEASE_WINNER_PICKED_NOTE);
    return true;
  } catch (err) {
    console.error("[lease-winner] setRentedBy failed", err instanceof Error ? err.message : String(err));
    return false;
  }
}
