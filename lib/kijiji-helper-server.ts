import type { SupabaseClient } from "@supabase/supabase-js";
import { recordLiveAdPost } from "@/lib/marketplace-kit-server";
import { KIJIJI_HELPER_NOTE, kijijiCaptureAction, type HelperKijijiCapture } from "@/lib/kijiji-helper-kit";
import { attachAdLinkToPayRequest } from "./helper-pay-server";

// S868h: save the Kijiji ads the helper (1.3.0+) saw the landlord post after
// "Fill Kijiji for me". Same writes as "Save the link to your ad": a live
// listing_posts row, the run item follows, a stale desk request closes.
// Only rentals in this person's accounts. Returns the ad ids the helper may
// forget: saved now, or already in Vacantless.

export async function saveHelperKijijiAds(
  admin: SupabaseClient,
  orgIds: string[],
  items: HelperKijijiCapture[],
): Promise<string[]> {
  const done: string[] = [];
  if (orgIds.length === 0) return done;
  for (const item of items) {
    const { data: prop } = await admin
      .from("properties")
      .select("id, organization_id")
      .eq("id", item.propertyId)
      .maybeSingle();
    const orgId = (prop as { organization_id?: string } | null)?.organization_id;
    if (!orgId || !orgIds.includes(orgId)) continue;
    const { data: existing, error } = await admin
      .from("listing_posts")
      .select("url")
      .eq("organization_id", orgId)
      .eq("portal", "kijiji")
      .ilike("url", `%${item.adId}%`)
      .limit(5);
    if (error) continue; // kept by the helper, tried again on the next page
    if (kijijiCaptureAction(item.adId, (existing ?? []) as { url: string | null }[]) === "skip") {
      done.push(item.adId);
      continue;
    }
    const res = await recordLiveAdPost(admin, {
      orgId,
      propertyId: item.propertyId,
      portal: "kijiji",
      url: item.url,
      note: KIJIJI_HELPER_NOTE,
    });
    if (res.ok) {
      done.push(item.adId);
      // S869g: the ad's link on the pay request's audit trail (does nothing when none was paid).
      await attachAdLinkToPayRequest(admin, { organizationId: orgId, propertyId: item.propertyId, channel: "kijiji", url: item.url }).catch(() => {});
    }
  }
  return done;
}
