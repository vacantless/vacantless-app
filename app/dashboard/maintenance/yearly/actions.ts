"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { isValidMonth, SERVICE_VISIT_CATEGORIES } from "@/lib/service-visits";

// S859e: add, pause and remove yearly service visits (migration 0350). The job
// itself is opened by the compliance-calendar cron about a month ahead.

const BASE = "/dashboard/maintenance/yearly";

function s(formData: FormData, name: string, max = 300): string {
  return String(formData.get(name) ?? "").trim().slice(0, max);
}

function back(msg: string): never {
  revalidatePath(BASE);
  redirect(`${BASE}?msg=${msg}`);
}

export async function addServiceVisit(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const buildingKey = s(formData, "building_key");
  const label = s(formData, "label", 80);
  const month = Number(s(formData, "due_month"));
  const categoryRaw = s(formData, "category", 40);
  const category = (SERVICE_VISIT_CATEGORIES as readonly string[]).includes(categoryRaw) ? categoryRaw : "hvac";
  const tradeId = s(formData, "trade_contact_id") || null;
  const notes = s(formData, "notes", 1000) || null;
  if (!buildingKey || !label || !isValidMonth(month)) back("missing");

  const supabase = createClient();
  const { data: prop } = await supabase
    .from("properties")
    .select("id")
    .eq("organization_id", org.id)
    .eq("building_key", buildingKey)
    .limit(1);
  if (!prop || prop.length === 0) back("failed");
  if (tradeId) {
    const { data: trade } = await supabase
      .from("trade_contacts")
      .select("id")
      .eq("organization_id", org.id)
      .eq("id", tradeId)
      .maybeSingle();
    if (!trade) back("failed");
  }

  const { error } = await supabase.from("service_visits").insert({
    organization_id: org.id,
    building_key: buildingKey,
    label,
    category,
    trade_contact_id: tradeId,
    due_month: month,
    notes,
  });
  if (error) back("failed");
  back("added");
}

export async function setServiceVisitActive(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const id = s(formData, "id");
  const active = s(formData, "active") === "yes";
  const supabase = createClient();
  const { error } = await supabase
    .from("service_visits")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("organization_id", org.id)
    .eq("id", id);
  if (error) back("failed");
  back(active ? "on" : "paused");
}

export async function removeServiceVisit(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const id = s(formData, "id");
  const supabase = createClient();
  const { error } = await supabase
    .from("service_visits")
    .delete()
    .eq("organization_id", org.id)
    .eq("id", id);
  if (error) back("failed");
  back("removed");
}
