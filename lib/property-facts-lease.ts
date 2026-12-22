// ============================================================================
// S882e: property memory from the lease. What the Ontario standard lease form
// says about who pays which utility, laundry, parking, storage, air
// conditioning and smoking, as facts on the rental. They land UNCONFIRMED
// (grey, with Keep, Fix and Not useful), so a lease that disagrees with the ad
// shows up as "These two disagree" instead of silently winning.
// Never a name, a rent amount, a deposit or a notice address. Pure, plus one
// small writer. Not yet called from the lease reader: see the S882e report,
// "Lead must wire". Tested in scripts/test-s882e-lease-facts.ts.
// ============================================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { carriesPersonDetail } from "./fact-extract";
import type { FactDraft } from "./property-facts";

type Form = Record<string, unknown>;
const text = (v: unknown, max = 160): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (items: string[]): string => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const sentence = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);

/** The lease form's durable facts for one rental. Same form, same keys. Pure. */
export function leaseFacts(form: unknown, at: { tenancyId: string; propertyId: string; signedOn?: string | null; blockedTokens?: readonly string[] }): FactDraft[] {
  if (!form || typeof form !== "object" || !at.tenancyId || !at.propertyId) return [];
  const f = form as Form;
  const out: FactDraft[] = [];
  const blocked = at.blockedTokens ?? [];
  const add = (subject: string, body: string) => {
    if (!body || carriesPersonDetail(body, blocked)) return;
    out.push({
      propertyId: at.propertyId, buildingKey: null, subject, body: body.slice(0, 300), sourceKind: "lease", readBy: "ai", sourceTable: "tenancies", sourceId: at.tenancyId,
      sourceQuote: null, factKey: `a:lease:${at.tenancyId}:${subject}`, observedOn: at.signedOn ?? null, confidence: 80, audience: "landlord",
    });
  };
  const who = (side: string) => ([["heat", f.heat], ["electricity", f.electricity], ["water", f.water]] as [string, unknown][]).filter(([, v]) => v === side).map(([k]) => k);
  const landlord = who("landlord");
  const tenant = who("tenant");
  if (landlord.length || tenant.length) add("utilities", [landlord.length ? `Landlord pays ${list(landlord)}.` : "", tenant.length ? `Tenant pays ${list(tenant)}.` : ""].filter(Boolean).join(" "));
  if (f.laundry === "yes") add("laundry", f.laundryCharge === "pay_per_use" ? "Laundry on site, pay per use." : f.laundryCharge === "no_charge" ? "Laundry on site at no charge." : "Laundry on site.");
  else if (f.laundry === "no") add("laundry", "No laundry on site.");
  const parking = text(f.parking);
  if (parking && !/^(no|none|n\/a)$/i.test(parking)) add("parking", sentence(`Parking in the lease: ${parking}`));
  else if (parking) add("parking", "No parking in the lease.");
  if (f.airConditioning === "yes") add("cooling", "Air conditioning is part of the lease.");
  else if (f.airConditioning === "no") add("cooling", "No air conditioning in the lease.");
  if (f.storage === "yes") add("amenities:storage", "Storage space is part of the lease.");
  const smoking = text(f.smokingRules);
  if (smoking) add("rules:smoking", sentence(`Smoking rules in the lease: ${smoking}`));
  return out;
}

/** Store lease facts as unconfirmed proposals. One a person already kept, fixed or set aside is left as it is. Never throws. */
export async function saveLeaseFacts(admin: SupabaseClient, orgId: string, facts: readonly FactDraft[]): Promise<{ ok: boolean; stored: number }> {
  if (facts.length === 0) return { ok: true, stored: 0 };
  try {
    const nowIso = new Date().toISOString();
    const { error } = await admin.from("property_facts").upsert(
      facts.map((f) => ({
        organization_id: orgId, property_id: f.propertyId, building_key: null, subject: f.subject, body: f.body, source_kind: "lease", read_by: "ai",
        source_table: f.sourceTable, source_id: f.sourceId, fact_key: f.factKey, observed_on: f.observedOn, confidence: f.confidence, audience: "landlord", updated_at: nowIso,
      })),
      { onConflict: "organization_id,fact_key", ignoreDuplicates: true },
    );
    if (error) {
      console.error("[property-facts] lease facts not saved:", error.message);
      return { ok: false, stored: 0 };
    }
    return { ok: true, stored: facts.length };
  } catch (e) {
    console.error("[property-facts] lease facts:", e instanceof Error ? e.message : e);
    return { ok: false, stored: 0 };
  }
}
