"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { LATE_RENT_FIRST_DAY_MAX, LATE_RENT_FIRST_DAY_MIN, LATE_RENT_SECOND_MAX, LATE_RENT_SECOND_MIN } from "@/lib/late-rent";

// S882d: the landlord's controls for late rent monitoring (lib/late-rent), on
// the Who paid page. Nothing here sends a message or touches a payment. Every
// write carries the account id and checks its error.

const BASE = "/dashboard/rent/who-paid";

function s(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function backTo(formData: FormData) {
  const month = /^\d{4}-\d{2}-01$/.test(s(formData, "month")) ? s(formData, "month") : "";
  return { month, back: (code: string) => `${BASE}?${month ? `month=${month.slice(0, 7)}&` : ""}late=${code}` };
}

async function ownLease(tenancyId: string, orgId: string): Promise<boolean> {
  if (!tenancyId) return false;
  const supabase = createClient();
  const { data, error } = await supabase.from("tenancies").select("id").eq("id", tenancyId).eq("organization_id", orgId).maybeSingle();
  return !error && !!data;
}

/** "I have this in hand": no more late rent notices for this lease this month. `on=0` takes it back. */
export async function setLateRentInHand(formData: FormData) {
  const { month, back } = backTo(formData);
  await requireCapability("manage_tenancies", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const tenancyId = s(formData, "tenancy_id");
  if (!month || !(await ownLease(tenancyId, org.id))) redirect(back("notsaved"));
  const supabase = createClient();
  if (s(formData, "on") === "0") {
    const { error } = await supabase
      .from("late_rent_notices")
      .delete()
      .eq("organization_id", org.id)
      .eq("tenancy_id", tenancyId)
      .eq("period_month", month)
      .eq("stage", "in_hand");
    if (error) {
      console.error("[late-rent] in hand not cleared:", error.message);
      redirect(back("notsaved"));
    }
    revalidatePath(BASE);
    redirect(back("inhandoff"));
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase.from("late_rent_notices").insert({
    organization_id: org.id,
    tenancy_id: tenancyId,
    period_month: month,
    stage: "in_hand",
    decided_by: user?.id ?? null,
  });
  // 23505: it was already marked. That is the result asked for.
  if (error && error.code !== "23505") {
    console.error("[late-rent] in hand not saved:", error.message);
    redirect(back("notsaved"));
  }
  revalidatePath(BASE);
  redirect(back("inhand"));
}

/** The lease switch: rent for this lease is collected outside Vacantless. */
export async function setRentCollectedOutside(formData: FormData) {
  const { back } = backTo(formData);
  await requireCapability("manage_tenancies", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const tenancyId = s(formData, "tenancy_id");
  if (!(await ownLease(tenancyId, org.id))) redirect(back("notsaved"));
  const on = s(formData, "on") === "1";
  const supabase = createClient();
  const { data, error } = await supabase
    .from("tenancies")
    .update({ rent_collected_outside: on })
    .eq("organization_id", org.id)
    .eq("id", tenancyId)
    .select("id");
  if (error || (data ?? []).length !== 1) {
    console.error("[late-rent] outside switch not saved:", error?.message ?? "no row");
    redirect(back("notsaved"));
  }
  revalidatePath(BASE);
  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(back(on ? "outside" : "outsideoff"));
}

/** The account settings: on or off, the day of the first notice, the days to the second. */
export async function saveLateRentSettings(formData: FormData) {
  const { back } = backTo(formData);
  await requireCapability("manage_settings", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const first = Number(s(formData, "first_day"));
  const second = Number(s(formData, "second_after_days"));
  if (
    !Number.isInteger(first) ||
    first < LATE_RENT_FIRST_DAY_MIN ||
    first > LATE_RENT_FIRST_DAY_MAX ||
    !Number.isInteger(second) ||
    second < LATE_RENT_SECOND_MIN ||
    second > LATE_RENT_SECOND_MAX
  ) {
    redirect(back("badday"));
  }
  const supabase = createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ late_rent_enabled: s(formData, "enabled") === "1", late_rent_first_day: first, late_rent_second_after_days: second })
    .eq("id", org.id)
    .select("id");
  if (error || (data ?? []).length !== 1) {
    console.error("[late-rent] settings not saved:", error?.message ?? "no row");
    redirect(back("notsaved"));
  }
  revalidatePath(BASE);
  redirect(back("saved"));
}
