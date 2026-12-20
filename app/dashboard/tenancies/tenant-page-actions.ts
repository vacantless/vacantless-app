"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { generateTenantPageToken } from "@/lib/tenant-page";

// S878i: make the tenant page link for a lease. Every plan: the page holds
// the tenant's own rent receipts and move-in checklist. Idempotent.
export async function createTenantPage(formData: FormData) {
  const tenancyId = String(formData.get("tenancy_id") ?? "").trim();
  if (!tenancyId) redirect("/dashboard/tenancies");
  const back = `/dashboard/tenancies/${tenancyId}`;
  await requireCapability("manage_tenancies", `${back}?tenantpage=forbidden#tenant-page`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const { data } = await supabase
    .from("tenancies")
    .select("id, tenant_page_token")
    .eq("id", tenancyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!data) redirect("/dashboard/tenancies");
  if (!(data as { tenant_page_token: string | null }).tenant_page_token) {
    await supabase
      .from("tenancies")
      .update({ tenant_page_token: generateTenantPageToken() })
      .eq("id", tenancyId)
      .eq("organization_id", org.id)
      .is("tenant_page_token", null);
  }
  revalidatePath(back);
  redirect(`${back}?tenantpage=ready#tenant-page`);
}
