import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentOrg } from "@/lib/org";
import { syncDerivedFacts } from "@/lib/property-facts-server";

// S881w: property memory keeps up with the work. After a repair is added,
// changed, finished or approved, the rule-read facts for this account are
// rebuilt right away, so "What we know" shows it on the next page load
// instead of after the next sweep (9 am or 3 pm). Best effort: a failure here
// never fails the save that came before it, and the sweep catches up anyway.
export async function refreshFactsForCurrentOrg(): Promise<void> {
  try {
    const org = await getCurrentOrg();
    const admin = createAdminClient();
    if (!org || !admin) return;
    await syncDerivedFacts(admin, org.id);
  } catch (e) {
    console.error("[property-facts] refresh after a write failed:", e instanceof Error ? e.message : e);
  }
}
