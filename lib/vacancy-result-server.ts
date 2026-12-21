// S879e: reads for the rental page's vacancy result card (lib/vacancy-result.ts).
// Uses the signed-in person's client, so RLS keeps it to the account's own rows.
import { createClient } from "@/lib/supabase/server";
import { bookingLinkGroupSource } from "@/lib/booking-link";
import { portalLabel } from "@/lib/listing-distribution";
import { torontoToday } from "@/lib/tool-capture";
import { vacancyResult, type VacancyResult } from "@/lib/vacancy-result";

const LEASED_SHOW_DAYS = 60;

function siteName(key: string | null): string {
  if (key === "vacantless") return "Your Vacantless page";
  if (!key) return "Not known";
  return portalLabel(key);
}

export type VacancyCardData = { result: VacancyResult; leased: boolean; textOn: boolean };

export async function loadVacancyResult(input: {
  propertyId: string;
  organizationId: string;
  status: string | null;
  availableSince: string | null;
}): Promise<VacancyCardData | null> {
  if (input.status !== "available" && input.status !== "leased") return null;
  const supabase = createClient();
  const now = new Date();

  let since = input.availableSince;
  let leasedAt: string | null = null;
  if (input.status === "leased") {
    const { data: lo } = await supabase
      .from("leased_outcomes")
      .select("leased_at, available_since")
      .eq("property_id", input.propertyId)
      .order("leased_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const row = lo as { leased_at: string; available_since: string | null } | null;
    if (!row || now.getTime() - Date.parse(row.leased_at) > LEASED_SHOW_DAYS * 86_400_000) return null;
    leasedAt = row.leased_at;
    since = row.available_since ?? since;
  }

  const [leadsRes, showRes, costRes, orgRes] = await Promise.all([
    supabase.from("leads").select("source, source_detail, created_at").eq("property_id", input.propertyId),
    supabase.from("showings").select("scheduled_at, outcome").eq("property_id", input.propertyId),
    supabase.from("marketing_costs").select("portal, amount_cents, spent_on").eq("property_id", input.propertyId),
    supabase.from("organizations").select("outcome_text_enabled").eq("id", input.organizationId).maybeSingle(),
  ]);

  const result = vacancyResult({
    since,
    leasedAt,
    today: torontoToday(now),
    nowIso: now.toISOString(),
    leads: ((leadsRes.data ?? []) as { source: string | null; source_detail: string | null; created_at: string }[]).map((l) => ({
      createdAt: l.created_at,
      site: bookingLinkGroupSource(l.source, l.source_detail),
    })),
    showings: ((showRes.data ?? []) as { scheduled_at: string; outcome: string | null }[]).map((s) => ({ scheduledAt: s.scheduled_at, outcome: s.outcome })),
    costs: ((costRes.data ?? []) as { portal: string | null; amount_cents: number; spent_on: string }[]).map((c) => ({
      site: c.portal,
      amountCents: c.amount_cents,
      spentOn: c.spent_on,
    })),
    siteName,
  });
  const textOn = (orgRes.data as { outcome_text_enabled?: boolean } | null)?.outcome_text_enabled === true;
  return { result, leased: !!leasedAt, textOn };
}
