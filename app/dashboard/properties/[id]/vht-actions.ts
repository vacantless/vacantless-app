"use server";
// S856b: Toronto Vacant Home Tax on a rental: save the City's two numbers, and
// "I declared <year>" so the VHT reminders skip this rental for that year.
// Vacantless never files: the owner declares on the City's site.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { torontoDateHour } from "@/lib/health-digest";
import { cleanVhtNumber, vhtDeclarationGroups, vhtPeriod } from "@/lib/vacant-home-tax";

function back(id: string, r: string): string {
  return `/dashboard/properties/${id}?vht=${r}#vacant-home-tax`;
}

async function update(id: string, values: Record<string, unknown>, ok: string) {
  await requireCapability("manage_properties", back(id, "forbidden"));
  const org = await getCurrentOrg();
  if (!org || !id) redirect("/dashboard");
  const supabase = createClient();
  const { error } = await supabase
    .from("properties")
    .update(values)
    .eq("id", id)
    .eq("organization_id", org.id);
  revalidatePath(`/dashboard/properties/${id}`);
  redirect(back(id, error ? "error" : ok));
}

export async function saveVhtNumbers(formData: FormData) {
  const id = String(formData.get("property_id") ?? "");
  await update(
    id,
    {
      vht_roll_number: cleanVhtNumber(String(formData.get("roll") ?? "")),
      vht_customer_number: cleanVhtNumber(String(formData.get("customer") ?? "")),
    },
    "numbers_saved",
  );
}

/**
 * The ids of every rental this one's declaration covers, this one included:
 * the units at the same street address (S856c), split by roll number where
 * the address has more than one (S881i).
 */
async function buildingIds(id: string, orgId: string): Promise<string[]> {
  const supabase = createClient();
  const { data } = await supabase.from("properties").select("id, address, vht_roll_number").eq("organization_id", orgId);
  const rows = (data ?? []) as { id: string; address: string | null; vht_roll_number: string | null }[];
  const group = vhtDeclarationGroups(rows).find((g) => g.some((r) => r.id === id));
  return group ? group.map((r) => r.id) : [id];
}

async function updateBuilding(id: string, values: Record<string, unknown>, ok: string) {
  await requireCapability("manage_properties", back(id, "forbidden"));
  const org = await getCurrentOrg();
  if (!org || !id) redirect("/dashboard");
  const ids = await buildingIds(id, org.id);
  const supabase = createClient();
  const { error } = await supabase
    .from("properties")
    .update(values)
    .in("id", ids)
    .eq("organization_id", org.id);
  revalidatePath(`/dashboard/properties/${id}`);
  redirect(back(id, error ? "error" : ok));
}

// S856c: one declaration covers the whole property, so every unit at the same
// street address is marked together.
export async function markVhtDeclared(formData: FormData) {
  const id = String(formData.get("property_id") ?? "");
  const today = torontoDateHour(new Date()).date;
  const period = vhtPeriod(today);
  const year = Number(formData.get("year"));
  // Only the year the City is taking declarations for right now.
  if (!period || !period.open || year !== period.year) redirect(back(id, "error"));
  await updateBuilding(id, { vht_declared_year: year, vht_declared_on: today }, "declared");
}

export async function undoVhtDeclared(formData: FormData) {
  const id = String(formData.get("property_id") ?? "");
  const year = Number(formData.get("year"));
  if (!Number.isInteger(year)) redirect(back(id, "error"));
  await updateBuilding(id, { vht_declared_year: year - 1, vht_declared_on: null }, "undone");
}

// S856c: the owner files this one (a client's rental); the reminders skip it.
export async function setVhtOwnerDeclares(formData: FormData) {
  const id = String(formData.get("property_id") ?? "");
  const on = String(formData.get("on") ?? "") === "1";
  await update(id, { vht_owner_declares: on }, on ? "owner_on" : "owner_off");
}
