// S878i: reads for the public tenant page. Service key, but every query is
// scoped to the one lease whose tenant_page_token matches. Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { looksLikeTenantPageToken } from "./tenant-page";

export type TenantPageLease = {
  id: string;
  organization_id: string;
  status: string;
  rent_cents: number | null;
  start_date: string | null;
  end_date: string | null;
  report_token: string | null;
  address: string | null;
  emergency_info: string | null;
  org: {
    name: string;
    brand_color: string | null;
    brand_color_secondary: string | null;
    logo_url: string | null;
    public_contact_phone: string | null;
    public_contact_email: string | null;
    emergency_phone: string | null;
  };
  tenantNames: string[];
};

export async function resolveTenantPage(admin: SupabaseClient, token: string): Promise<TenantPageLease | null> {
  if (!looksLikeTenantPageToken(token)) return null;
  const { data } = await admin
    .from("tenancies")
    .select(
      "id, organization_id, status, rent_cents, start_date, end_date, report_token, property:properties(address, emergency_info), organization:organizations(name, brand_color, brand_color_secondary, logo_url, public_contact_phone, public_contact_email, emergency_phone), tenants(name, is_primary)",
    )
    .eq("tenant_page_token", token)
    .maybeSingle();
  if (!data) return null;
  const r = data as unknown as {
    id: string;
    organization_id: string;
    status: string;
    rent_cents: number | null;
    start_date: string | null;
    end_date: string | null;
    report_token: string | null;
    property: { address: string | null; emergency_info: string | null } | null;
    organization: TenantPageLease["org"] | null;
    tenants: { name: string | null; is_primary: boolean }[] | null;
  };
  if (!r.organization) return null;
  return {
    id: r.id,
    organization_id: r.organization_id,
    status: r.status,
    rent_cents: r.rent_cents,
    start_date: r.start_date,
    end_date: r.end_date,
    report_token: r.report_token,
    address: r.property?.address ?? null,
    emergency_info: r.property?.emergency_info?.trim() || null,
    org: r.organization,
    tenantNames: (r.tenants ?? [])
      .slice()
      .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
      .map((t) => (t.name ?? "").trim())
      .filter(Boolean),
  };
}
