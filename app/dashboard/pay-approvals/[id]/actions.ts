"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getRequestUser } from "@/lib/supabase/server";
import { decidePayRequest } from "@/lib/helper-pay-server";

// S869g: Approve or Decline on the approver's page. The rules (who may, the
// spend limits, 24 hours, once) are in lib/helper-pay.ts.
export async function decideHelperPay(formData: FormData) {
  const user = await getRequestUser();
  if (!user) redirect("/login");
  const id = String(formData.get("id") ?? "");
  const approve = String(formData.get("decision") ?? "") === "approve";
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/dashboard");
  const res = await decidePayRequest({ userId: user.id, requestId: id, approve });
  revalidatePath(`/dashboard/pay-approvals/${id}`);
  redirect(`/dashboard/pay-approvals/${id}?${res.ok ? `done=${approve ? "approved" : "declined"}` : `no=${res.reason}`}`);
}
