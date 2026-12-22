"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { typedFactBody } from "@/lib/property-facts";
import { blockedTokensFrom, carriesPersonDetail } from "@/lib/fact-extract";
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

// S882e: two facts disagree and the landlord keeps one. The other is marked
// replaced by it: hidden from every screen and every message, still readable
// as history on the rental's page. Nothing is deleted. Keeping a line that AI
// read also confirms it, because a person just chose it.
export async function keepOneFact(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  const keepId = String(formData.get("keep_id") ?? "");
  const dropId = String(formData.get("drop_id") ?? "");
  await requireCapability("manage_properties", back(propertyId, "forbidden"));
  const org = await getCurrentOrg();
  if (!org || !keepId || !dropId || keepId === dropId) redirect(back(propertyId, "error"));
  const supabase = createClient();
  const { data: pair, error: readErr } = await supabase
    .from("property_facts")
    .select("id,confirmed_at")
    .eq("organization_id", org.id)
    .in("id", [keepId, dropId])
    .is("dismissed_at", null)
    .is("superseded_by", null);
  const found = (pair ?? []) as { id: string; confirmed_at: string | null }[];
  if (readErr || found.length !== 2) redirect(back(propertyId, "error"));
  const { data: auth } = await supabase.auth.getUser();
  const nowIso = new Date().toISOString();
  // The kept line is confirmed first. If that fails nothing has changed, and it is not reported as settled.
  if (!found.find((f) => f.id === keepId)?.confirmed_at) {
    const { data: confirmed, error: keepErr } = await supabase
      .from("property_facts")
      .update({ confirmed_at: nowIso, confirmed_by: auth.user?.id ?? null, updated_at: nowIso })
      .eq("organization_id", org.id)
      .eq("id", keepId)
      .select("id");
    if (keepErr || (confirmed ?? []).length === 0) {
      console.error("[property-facts] kept fact not confirmed:", keepErr?.message ?? "no row");
      redirect(back(propertyId, "error"));
    }
  }
  const { data: dropped, error: dropErr } = await supabase
    .from("property_facts")
    .update({ superseded_by: keepId, updated_at: nowIso })
    .eq("organization_id", org.id)
    .eq("id", dropId)
    .is("superseded_by", null)
    .select("id");
  if (dropErr || (dropped ?? []).length === 0) {
    if (dropErr) console.error("[property-facts] could not settle a disagreement:", dropErr.message);
    redirect(back(propertyId, "error"));
  }
  if (propertyId) revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(back(propertyId, "settled"));
}

// S882e: Fix. The landlord rewrites a fact in their own words. The new line is
// theirs and confirmed; the old one is marked replaced by it and kept as
// history. Works on any current fact: one read from the ad, one AI proposed,
// one typed before. The new line is shown to the same readers as the old one,
// unless it carries a name, phone or email, in which case only the landlord sees it.
export async function fixFact(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  const factId = String(formData.get("fact_id") ?? "");
  await requireCapability("manage_properties", back(propertyId, "forbidden"));
  const org = await getCurrentOrg();
  const body = typedFactBody(formData.get("body"));
  if (!org || !factId) redirect(back(propertyId, "error"));
  if (!body) redirect(back(propertyId, "empty"));
  const supabase = createClient();
  const { data: oldRow, error: readErr } = await supabase
    .from("property_facts")
    .select("id,property_id,building_key,subject,body,audience")
    .eq("organization_id", org.id)
    .eq("id", factId)
    .is("dismissed_at", null)
    .is("superseded_by", null)
    .maybeSingle();
  const old = oldRow as { id: string; property_id: string | null; building_key: string | null; subject: string; body: string; audience: string } | null;
  if (readErr || !old) redirect(back(propertyId, "error"));
  if (old.body === body) redirect(back(propertyId, "kept"));
  const { data: tenantRows, error: tenantErr } = await supabase.from("tenants").select("name").eq("organization_id", org.id).limit(2000);
  // If the names cannot be read, the safe answer is landlord only.
  const personal = !!tenantErr || carriesPersonDetail(body, blockedTokensFrom(((tenantRows ?? []) as { name: string | null }[]).map((t) => t.name)));
  const { data: auth } = await supabase.auth.getUser();
  const nowIso = new Date().toISOString();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const newId = randomUUID();
  const { error: insErr } = await supabase.from("property_facts").insert({
    id: newId,
    organization_id: org.id,
    property_id: old.property_id,
    building_key: old.building_key,
    subject: old.subject,
    body,
    source_kind: "typed",
    read_by: "person",
    source_table: "property_facts",
    source_id: old.id,
    fact_key: `p:${newId}`,
    observed_on: today,
    confidence: 100,
    audience: personal ? "landlord" : old.audience,
    confirmed_at: nowIso,
    confirmed_by: auth.user?.id ?? null,
  });
  if (insErr) {
    console.error("[property-facts] fix not saved:", insErr.message);
    redirect(back(propertyId, "error"));
  }
  const { data: replaced, error: updErr } = await supabase
    .from("property_facts")
    .update({ superseded_by: newId, updated_at: nowIso })
    .eq("organization_id", org.id)
    .eq("id", old.id)
    .is("superseded_by", null)
    .select("id");
  if (updErr || (replaced ?? []).length === 0) {
    // The old line could not be retired, so the new one is set aside: never two answers from one fix.
    const { error: undoErr } = await supabase.from("property_facts").update({ dismissed_at: nowIso, updated_at: nowIso }).eq("organization_id", org.id).eq("id", newId);
    console.error("[property-facts] fix could not replace the old fact:", updErr?.message ?? "no row", undoErr?.message ?? "");
    redirect(back(propertyId, "error"));
  }
  if (propertyId) revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(back(propertyId, "fixed"));
}
