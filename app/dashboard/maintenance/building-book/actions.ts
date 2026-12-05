"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { cleanNote } from "@/lib/building-book";
import { isWorkOrderCategory } from "@/lib/work-orders";

// S863: building book (migration 0354): how the building works, and coverage
// records. RLS keeps every write inside the caller's account; organization_id
// is set from the caller's account on insert.

const BASE = "/dashboard/maintenance/building-book";

function s(formData: FormData, name: string, max = 300): string {
  return String(formData.get(name) ?? "").trim().slice(0, max);
}

function back(building: string, msg: string, anchor = ""): never {
  revalidatePath(BASE);
  const q = new URLSearchParams();
  if (building) q.set("b", building);
  q.set("msg", msg);
  redirect(`${BASE}?${q.toString()}${anchor}`);
}

async function buildingInOrg(orgId: string, buildingKey: string): Promise<boolean> {
  if (!buildingKey) return false;
  const supabase = createClient();
  const { data } = await supabase
    .from("properties")
    .select("id")
    .eq("organization_id", orgId)
    .eq("building_key", buildingKey)
    .limit(1);
  return Boolean(data && data.length > 0);
}

export async function addBuildingNote(formData: FormData) {
  const building = s(formData, "building_key");
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const note = cleanNote(formData.get("label"), formData.get("body"));
  if (!note) back(building, "note_missing", "#notes");
  if (!(await buildingInOrg(org.id, building))) back("", "failed");

  const supabase = createClient();
  const { data: last } = await supabase
    .from("building_notes")
    .select("sort")
    .eq("organization_id", org.id)
    .eq("building_key", building)
    .order("sort", { ascending: false })
    .limit(1);
  const nextSort = Math.min(((last?.[0] as { sort?: number } | undefined)?.sort ?? -1) + 1, 32000);
  const { error } = await supabase.from("building_notes").insert({
    organization_id: org.id,
    building_key: building,
    label: note.label,
    body: note.body,
    sort: nextSort,
  });
  if (error) back(building, "failed", "#notes");
  back(building, "note_added", "#notes");
}

export async function updateBuildingNote(formData: FormData) {
  const building = s(formData, "building_key");
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const id = s(formData, "id");
  const note = cleanNote(formData.get("label"), formData.get("body"));
  if (!id || !note) back(building, "note_missing", "#notes");
  const supabase = createClient();
  const { error } = await supabase
    .from("building_notes")
    .update({ label: note.label, body: note.body, updated_at: new Date().toISOString() })
    .eq("organization_id", org.id)
    .eq("id", id);
  if (error) back(building, "failed", "#notes");
  back(building, "note_saved", "#notes");
}

export async function removeBuildingNote(formData: FormData) {
  const building = s(formData, "building_key");
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const id = s(formData, "id");
  const supabase = createClient();
  const { error } = await supabase.from("building_notes").delete().eq("organization_id", org.id).eq("id", id);
  if (error) back(building, "failed", "#notes");
  back(building, "note_removed", "#notes");
}

function parseDate(raw: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

export async function addCoveragePlan(formData: FormData) {
  const building = s(formData, "building_key");
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const provider = s(formData, "provider", 80);
  const covers = s(formData, "covers", 300);
  if (!provider || !covers) back(building, "plan_missing", "#coverage");
  // "all" = every building in the account.
  const scope = s(formData, "plan_scope") === "all" ? null : building;
  if (scope && !(await buildingInOrg(org.id, scope))) back("", "failed");
  const categories = formData
    .getAll("categories")
    .map((v) => String(v))
    .filter((v) => isWorkOrderCategory(v))
    .slice(0, 12);

  const supabase = createClient();
  const { error } = await supabase.from("coverage_plans").insert({
    organization_id: org.id,
    building_key: scope,
    provider,
    covers,
    categories,
    renewal_on: parseDate(s(formData, "renewal_on", 10)),
    claim_phone: s(formData, "claim_phone", 40) || null,
    account_number: s(formData, "account_number", 60) || null,
    notes: s(formData, "notes", 500) || null,
  });
  if (error) back(building, "failed", "#coverage");
  back(building, "plan_added", "#coverage");
}

export async function removeCoveragePlan(formData: FormData) {
  const building = s(formData, "building_key");
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const id = s(formData, "id");
  const supabase = createClient();
  const { error } = await supabase.from("coverage_plans").delete().eq("organization_id", org.id).eq("id", id);
  if (error) back(building, "failed", "#coverage");
  back(building, "plan_removed", "#coverage");
}
