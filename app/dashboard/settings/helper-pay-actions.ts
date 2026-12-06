"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getRequestUser } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { savePaySettings } from "@/lib/helper-pay-server";

// S869g: "Helper may pay approved site fees". Owner only (manage_billing).
export async function updateHelperPaySettings(formData: FormData) {
  await requireCapability("manage_billing", "/dashboard/settings?tab=distribution&helper_pay=owner#helper-pay");
  const [user, org] = await Promise.all([getRequestUser(), getCurrentOrg()]);
  if (!user || !org) redirect("/login");
  const on = (name: string) => String(formData.get(name) ?? "") === "1";
  const res = await savePaySettings({
    userId: user.id,
    organizationId: org.id,
    enabled: on("enabled"),
    approverUserIds: formData.getAll("approver").map(String),
    notifyEmail: on("notify_email"),
    notifyPush: on("notify_push"),
    notifySms: on("notify_sms"),
    smsQuietHours: on("sms_quiet_hours"),
  });
  revalidatePath("/dashboard/settings");
  redirect(`/dashboard/settings?tab=distribution&helper_pay=${res.ok ? "saved" : (res.reason ?? "save_failed")}#helper-pay`);
}
