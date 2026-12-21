"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { typedFactBody } from "@/lib/property-facts";
import { randomUUID } from "node:crypto";

// S881s: a person keeps or sets aside a fact Vacantless proposed. Runs as the
// signed-in user (row security scopes it to the account). Nothing is deleted:
// a fact set aside is hidden and can never come back from a later read.

function back(propertyId: string, code: string): string {
  return propertyId ? `/dashboard/properties/${propertyId}?fact=${code}#what-we-know` : "/dashboard/properties";
}

async function setFact(formData: FormData, values: (userId: string | null, nowIso: string) => Record<string, unknown>, code: string) {
  const propertyId = String(formData.get("property_id") ?? "");
  const factId = String(formData.get("fact_id") ?? "");
  await requireCapability("manage_properties", back(propertyId, "forbidden"));
  const org = await getCurrentOrg();
  if (!org || !factId) redirect(back(propertyId, "error"));
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("property_facts")
    .update(values(auth.user?.id ?? null, new Date().toISOString()))
    .eq("organization_id", org.id)
    .eq("id", factId)
    .select("id");
  if (error || (data ?? []).length === 0) redirect(back(propertyId, "error"));
  if (propertyId) revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(back(propertyId, code));
}

export async function keepFact(formData: FormData) {
  await setFact(formData, (userId, nowIso) => ({ confirmed_at: nowIso, confirmed_by: userId, updated_at: nowIso }), "kept");
}

export async function dismissFact(formData: FormData) {
  await setFact(formData, (_userId, nowIso) => ({ dismissed_at: nowIso, updated_at: nowIso }), "dismissed");
}

// S881v: the "worth remembering" box. A person types one thing about this
// rental (the shut-off is behind the furnace; the upstairs tenant works
// nights). It is kept as theirs, shown first-hand ("You typed"), and the
// daily sweep never touches it. Only the landlord sees it.
export async function addTypedFact(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  await requireCapability("manage_properties", back(propertyId, "forbidden"));
  const org = await getCurrentOrg();
  const body = typedFactBody(formData.get("body"));
  if (!org || !propertyId) redirect(back(propertyId, "error"));
  if (!body) redirect(back(propertyId, "empty"));
  const supabase = createClient();
  const { data: rental } = await supabase.from("properties").select("id").eq("organization_id", org.id).eq("id", propertyId).maybeSingle();
  if (!rental) redirect(back(propertyId, "error"));
  const { data: auth } = await supabase.auth.getUser();
  const nowIso = new Date().toISOString();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const { error } = await supabase.from("property_facts").insert({
    organization_id: org.id,
    property_id: propertyId,
    subject: "other:note",
    body,
    source_kind: "typed",
    read_by: "person",
    fact_key: `p:${randomUUID()}`,
    observed_on: today,
    confidence: 100,
    audience: "landlord",
    confirmed_at: nowIso,
    confirmed_by: auth.user?.id ?? null,
  });
  if (error) {
    console.error("[property-facts] typed fact not saved:", error.message);
    redirect(back(propertyId, "error"));
  }
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(back(propertyId, "added"));
}
