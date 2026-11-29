// S845: reads what lib/mark-rented needs (the robot's access and live sign-ins).
import type { SupabaseClient } from "@supabase/supabase-js";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { rentedPlan, type PaidAd, type RentedPlanLine } from "@/lib/mark-rented";
import { formatSlotLong } from "@/lib/booking";

export async function loadRentedPlan(args: {
  supabase: SupabaseClient;
  organizationId: string;
  propertyId: string;
  posts: { id: string; portal: string; status: string | null; url: string | null }[];
}): Promise<RentedPlanLine[]> {
  const { supabase, organizationId, propertyId, posts } = args;
  const [access, { data: sessions }, { data: costs }] = await Promise.all([
    readRobotPostingAccess(supabase, organizationId, { rental: propertyId }),
    supabase.from("distribution_channel_session_status").select("channel, alive").eq("organization_id", organizationId).eq("alive", true),
    // S847b: what was paid for this rental's ads, so the warning names a paid ad.
    supabase
      .from("marketing_costs")
      .select("portal, amount_cents, spent_on")
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .gte("spent_on", new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10)),
  ]);
  const paid: PaidAd[] = ((costs ?? []) as { portal: string; amount_cents: number; spent_on: string }[]).map((c) => ({
    portal: c.portal,
    amountCents: c.amount_cents,
    spentOn: c.spent_on,
  }));
  return rentedPlan({
    posts,
    aliveChannels: ((sessions ?? []) as { channel: string }[]).map((s) => s.channel),
    postingAllowed: access.allowed,
    paid,
  });
}

/** S846b: this rental's booked viewings still ahead, for the Mark as rented card. */
export async function loadRentedViewings(args: {
  supabase: SupabaseClient;
  organizationId: string;
  propertyId: string;
}): Promise<{ id: string; when: string; who: string; confirmed: boolean }[]> {
  const { supabase, organizationId, propertyId } = args;
  const [{ data: vRows }, { data: orgRow }] = await Promise.all([
    supabase
      .from("showings")
      .select("id, scheduled_at, confirmed_at, lead:leads(name, email)")
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .or("outcome.is.null,outcome.eq.scheduled")
      .gt("scheduled_at", new Date().toISOString())
      .order("scheduled_at", { ascending: true })
      .limit(50),
    supabase.from("organizations").select("booking_timezone").eq("id", organizationId).maybeSingle(),
  ]);
  const tz = (orgRow as { booking_timezone: string | null } | null)?.booking_timezone || "America/Toronto";
  type Person = { name: string | null; email: string | null };
  type VRow = { id: string; scheduled_at: string; confirmed_at: string | null; lead: Person | Person[] | null };
  return ((vRows ?? []) as VRow[]).map((v) => {
    const person = Array.isArray(v.lead) ? v.lead[0] ?? null : v.lead;
    return {
      id: v.id,
      when: formatSlotLong(v.scheduled_at, tz),
      who: person?.name?.trim() || person?.email?.trim() || "A renter",
      confirmed: v.confirmed_at != null,
    };
  });
}
