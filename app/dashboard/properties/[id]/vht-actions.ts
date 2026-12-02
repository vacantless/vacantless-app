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
import { cleanVhtNumber, vhtPeriod } from "@/lib/vacant-home-tax";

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

export async function markVhtDeclared(formData: FormData) {
  const id = String(formData.get("property_id") ?? "");
  const today = torontoDateHour(new Date()).date;
  const period = vhtPeriod(today);
  const year = Number(formData.get("year"));
  // Only the year the City is taking declarations for right now.
  if (!period || !period.open || year !== period.year) redirect(back(id, "error"));
  await update(id, { vht_declared_year: year, vht_declared_on: today }, "declared");
}

export async function undoVhtDeclared(formData: FormData) {
  const id = String(formData.get("property_id") ?? "");
  const year = Number(formData.get("year"));
  if (!Number.isInteger(year)) redirect(back(id, "error"));
  await update(id, { vht_declared_year: year - 1, vht_declared_on: null }, "undone");
}
