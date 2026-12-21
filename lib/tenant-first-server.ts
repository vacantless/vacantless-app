// S881q: the facts behind the tenant-first checklist (lib/onboarding-wizard
// TenantFirstFacts). Reads through the signed-in client; every query carries
// the account id. Writes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { lastIncreaseUnknown } from "@/lib/rent-increase";
import { startsFromTenant, type TenantFirstFacts } from "@/lib/onboarding-wizard";
import { isRentIntent } from "@/lib/onboarding-email-send";

type Lease = {
  id: string;
  start_date: string | null;
  rent_cents: number | null;
  last_rent_increase_date: string | null;
  tenant_page_token: string | null;
  rotessa_customer_id: string | null;
  stripe_subscription_status: string | null;
  created_at: string | null;
};

/** Pure half, for the test. */
export function tenantFirstFacts(leases: readonly Lease[], hasConfirmedMailbox: boolean, today: string): TenantFirstFacts {
  const sorted = [...leases].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  return {
    datesComplete:
      leases.length > 0 &&
      leases.every(
        (l) => !!l.start_date && l.rent_cents != null && l.rent_cents > 0 && !lastIncreaseUnknown({ startDate: l.start_date, lastIncreaseDate: l.last_rent_increase_date }, today),
      ),
    rentAuto:
      hasConfirmedMailbox ||
      leases.some((l) => !!l.rotessa_customer_id || ["active", "trialing"].includes(l.stripe_subscription_status ?? "")),
    tenantPage: leases.some((l) => !!l.tenant_page_token),
    firstTenancyId: sorted[0]?.id ?? null,
  };
}

export async function loadTenantFirstFacts(supabase: SupabaseClient, orgId: string, today: string): Promise<TenantFirstFacts> {
  const [{ data: leases }, { data: addr }, { data: senders }] = await Promise.all([
    supabase
      .from("tenancies")
      .select("id,start_date,rent_cents,last_rent_increase_date,tenant_page_token,rotessa_customer_id,stripe_subscription_status,created_at")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .limit(2000),
    supabase.from("org_ingest_addresses").select("id").eq("organization_id", orgId).eq("channel", "email").eq("active", true).limit(1),
    supabase.from("org_ingest_senders").select("id").eq("organization_id", orgId).eq("channel", "email").not("verified_at", "is", null).limit(1),
  ]);
  return tenantFirstFacts((leases ?? []) as Lease[], (addr ?? []).length > 0 && (senders ?? []).length > 0, today);
}

/**
 * The tenant-first facts when this account starts from a tenant, else null
 * (the leasing checklist). One place, so Today and the checklist page agree.
 */
export async function loadTenantFirst(
  supabase: SupabaseClient,
  orgId: string,
  today: string,
  p: { hasTenancy: boolean; hasLiveListing: boolean; hasLead: boolean },
): Promise<TenantFirstFacts | null> {
  const { data: org } = await supabase.from("organizations").select("signup_source").eq("id", orgId).maybeSingle();
  const rentIntent = isRentIntent((org as { signup_source: unknown } | null)?.signup_source);
  if (!startsFromTenant({ rentIntent, ...p })) return null;
  return loadTenantFirstFacts(supabase, orgId, today);
}
