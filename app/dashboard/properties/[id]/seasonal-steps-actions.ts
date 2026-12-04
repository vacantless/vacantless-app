"use server";

// S859c: save a rental's own steps and photos for one seasonal tenant note.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import {
  cleanPhotoIds,
  cleanSteps,
  isImageMime,
  isSeasonalStepEventKey,
} from "@/lib/seasonal-steps";

const anchor = (id: string, q: string) => `/dashboard/properties/${id}?steps=${q}#seasonal-steps`;

export async function saveSeasonalSteps(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "").trim();
  if (!propertyId) redirect("/dashboard/properties");
  await requireCapability("manage_properties", anchor(propertyId, "forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const eventKey = String(formData.get("event_key") ?? "");
  if (!isSeasonalStepEventKey(eventKey)) redirect(anchor(propertyId, "bad"));

  const supabase = createClient();
  const { data: prop } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!prop) redirect("/dashboard/properties");

  // Photos must be this rental's own image documents.
  const { data: docs } = await supabase
    .from("documents")
    .select("id, mime_type")
    .eq("organization_id", org.id)
    .eq("property_id", propertyId)
    .is("deleted_at", null);
  const allowed = new Set(
    ((docs ?? []) as Array<{ id: string; mime_type: string }>)
      .filter((d) => isImageMime(d.mime_type))
      .map((d) => d.id),
  );
  const steps = cleanSteps(formData.get("steps"));
  const photoIds = cleanPhotoIds(formData.getAll("photo_ids"), allowed);

  if (!steps && photoIds.length === 0) {
    await supabase
      .from("property_seasonal_steps")
      .delete()
      .eq("organization_id", org.id)
      .eq("property_id", propertyId)
      .eq("event_key", eventKey);
  } else {
    const { error } = await supabase.from("property_seasonal_steps").upsert(
      {
        organization_id: org.id,
        property_id: propertyId,
        event_key: eventKey,
        steps,
        photo_document_ids: photoIds,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "property_id,event_key" },
    );
    if (error) redirect(anchor(propertyId, "failed"));
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(anchor(propertyId, "saved"));
}
