"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { isChecklistKey, tenantPagePath } from "@/lib/tenant-page";
import { resolveTenantPage } from "@/lib/tenant-page-server";

// S878i: the tenant ticks or unticks a move-in checklist item. The token is
// the only credential; only that lease's checklist row is touched, and only
// for a known item key. Nothing else is written.
export async function toggleChecklistItem(formData: FormData) {
  const token = String(formData.get("token") ?? "").trim();
  const key = String(formData.get("item") ?? "").trim();
  const done = String(formData.get("done") ?? "") === "1";
  const admin = createAdminClient();
  if (!admin || !isChecklistKey(key)) redirect(tenantPagePath(token));
  const lease = await resolveTenantPage(admin, token);
  if (!lease) redirect(tenantPagePath(token));
  if (done) {
    await admin
      .from("tenant_checklist")
      .upsert({ tenancy_id: lease.id, organization_id: lease.organization_id, item_key: key }, { onConflict: "tenancy_id,item_key", ignoreDuplicates: true });
  } else {
    await admin.from("tenant_checklist").delete().eq("tenancy_id", lease.id).eq("item_key", key);
  }
  // Without this the page keeps its old ticks until a reload (seen live, S878i).
  revalidatePath(tenantPagePath(token));
  redirect(`${tenantPagePath(token)}#checklist`);
}
