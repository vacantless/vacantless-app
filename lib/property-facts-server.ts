// S881m: property memory, the database half (lib/property-facts). The sweep
// rewrites the rule-read rows for one account from what the account already
// holds; the reader returns what is known about a unit or a building. Every
// query carries the account id. Every reader returns empty on an error (for
// example a deploy before migration 0375), so a page never breaks on it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { deriveFacts, diffFacts, rankFacts, type FactAudience, type FactDraft, type FactSnapshot } from "@/lib/property-facts";

export type FactRow = {
  id: string;
  propertyId: string | null;
  buildingKey: string | null;
  subject: string;
  body: string;
  sourceKind: string;
  readBy: string;
  sourceTable: string | null;
  observedOn: string | null;
  confirmedAt: string | null;
  audience: FactAudience;
};

async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  try {
    const { data, error } = await q;
    return error || !data ? [] : (data as T[]);
  } catch {
    return [];
  }
}

/** Everything the rule sweep reads for one account. */
export async function loadFactSnapshot(admin: SupabaseClient, orgId: string): Promise<FactSnapshot> {
  const t = (table: string, cols: string) => rows<never>(admin.from(table).select(cols).eq("organization_id", orgId).limit(5000));
  const [properties, equipment, detectors, appliances, buildingNotes, coveragePlans, serviceVisits, seasonalSteps, workOrders, incidents, trades, tenancies, leasedOutcomes] = await Promise.all([
    t("properties", "id,address,building_key,archived_at,heat_included,hydro_included,water_included,internet_included,cable_included,heating_type,ac_type,ac_notes,laundry,parking,parking_type,parking_count,floor,sqft,structure_type,smoking,pets_cats,pets_dogs,pets_notes,appliances,amenities,flooring,renovated_year,has_smart_lock,emergency_info,first_occupancy_date,rent_control_exempt"),
    t("unit_equipment", "id,property_id,equipment_type,make,model,install_year,install_date,location,filter_size,filter_count"),
    t("unit_detectors", "id,property_id,detector_type,location,install_year,install_date,quantity,battery_type"),
    t("unit_appliances", "id,property_id,appliance_type,make,model,install_year,purchase_date,warranty_months"),
    t("building_notes", "id,building_key,label,body"),
    t("coverage_plans", "id,building_key,provider,covers,renewal_on"),
    t("service_visits", "id,building_key,label,due_month,active,trade_contact_id"),
    t("property_seasonal_steps", "id,property_id,event_key,steps"),
    t("work_orders", "id,property_id,building_key,category,status,cost_cents,reported_on,completed_on,trade_contact_id"),
    t("incident_reports", "id,property_id,category,submitted_at,converted_work_order_id"),
    t("trade_contacts", "id,name,trade_type"),
    t("tenancies", "id,property_id,status,start_date,rent_cents,last_rent_increase_date"),
    t("leased_outcomes", "property_id,leased_at,days_on_market,asking_rent_cents"),
  ]);
  return {
    properties, equipment, detectors, appliances, buildingNotes, coveragePlans, serviceVisits, seasonalSteps, workOrders,
    // A request that became a job is counted once, as the job.
    incidents: (incidents as { converted_work_order_id?: string | null }[]).filter((r) => !r.converted_work_order_id) as never[],
    trades, tenancies, leasedOutcomes,
  };
}

function toRow(orgId: string, f: FactDraft, nowIso: string) {
  return {
    organization_id: orgId,
    property_id: f.propertyId,
    building_key: f.buildingKey,
    subject: f.subject,
    body: f.body,
    source_kind: f.sourceKind,
    read_by: f.readBy,
    source_table: f.sourceTable,
    // Only real ids go in the uuid column; the fact key already names the source.
    source_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f.sourceId ?? "") ? f.sourceId : null,
    fact_key: f.factKey,
    observed_on: f.observedOn,
    confidence: f.confidence,
    audience: f.audience,
    confirmed_at: nowIso,
    updated_at: nowIso,
  };
}

/**
 * Rewrite the rule-read facts for one account. Rows a person dismissed stay
 * dismissed (the upsert never touches dismissed_at). Rows read by AI or typed
 * by a person are never touched. Safe to run twice.
 */
export async function syncDerivedFacts(admin: SupabaseClient, orgId: string): Promise<{ ok: boolean; upserted: number; removed: number }> {
  try {
    const { data: existing, error: readErr } = await admin
      .from("property_facts")
      .select("fact_key")
      .eq("organization_id", orgId)
      .eq("read_by", "rule")
      .limit(10000);
    if (readErr) return { ok: false, upserted: 0, removed: 0 };
    const next = deriveFacts(await loadFactSnapshot(admin, orgId));
    const { upsert, removeKeys } = diffFacts(((existing ?? []) as { fact_key: string }[]).map((r) => r.fact_key), next);
    const nowIso = new Date().toISOString();
    let ok = true;
    for (let i = 0; i < upsert.length; i += 200) {
      const { error } = await admin
        .from("property_facts")
        .upsert(upsert.slice(i, i + 200).map((f) => toRow(orgId, f, nowIso)), { onConflict: "organization_id,fact_key" });
      if (error) {
        ok = false;
        console.error("[property-facts] upsert failed:", error.message);
      }
    }
    for (let i = 0; i < removeKeys.length; i += 200) {
      const { error } = await admin
        .from("property_facts")
        .delete()
        .eq("organization_id", orgId)
        .eq("read_by", "rule")
        .in("fact_key", removeKeys.slice(i, i + 200));
      if (error) ok = false;
    }
    return { ok, upserted: upsert.length, removed: removeKeys.length };
  } catch (e) {
    console.error("[property-facts]", e instanceof Error ? e.message : e);
    return { ok: false, upserted: 0, removed: 0 };
  }
}

/** Every account with a rental, one after another. */
export async function runPropertyFactsSweep(
  admin: SupabaseClient,
  /** S881s: reads stored text with AI when switched on; given a budget of calls, returns what it used. */
  readTexts?: (orgId: string, budget: number) => Promise<{ calls: number; proposals: number }>,
): Promise<{ ok: boolean; accounts: number; upserted: number; removed: number; aiCalls: number; aiProposals: number }> {
  const out = { ok: true, accounts: 0, upserted: 0, removed: 0, aiCalls: 0, aiProposals: 0 };
  let aiBudget = 20; // model calls per run, across every account
  const orgs = await rows<{ organization_id: string }>(admin.from("properties").select("organization_id").is("archived_at", null).limit(20000));
  for (const orgId of new Set(orgs.map((o) => o.organization_id))) {
    const r = await syncDerivedFacts(admin, orgId);
    out.accounts++;
    out.upserted += r.upserted;
    out.removed += r.removed;
    if (!r.ok) out.ok = false;
    if (readTexts && r.ok && aiBudget > 0) {
      const ai = await readTexts(orgId, aiBudget);
      aiBudget -= ai.calls;
      out.aiCalls += ai.calls;
      out.aiProposals += ai.proposals;
    }
  }
  return out;
}

const AUDIENCE_SEES: Record<FactAudience, FactAudience[]> = {
  landlord: ["landlord", "trade", "tenant"],
  trade: ["trade", "tenant"],
  tenant: ["tenant"],
};

/**
 * What is known about these units and buildings, for one reader. Unconfirmed
 * rows come back only when asked for, and must never feed a message that goes
 * out. Reads through the client given (the signed-in session on a page).
 */
export async function loadFactsFor(
  client: SupabaseClient,
  orgId: string,
  scope: { propertyIds?: string[]; buildingKeys?: string[] },
  opts: { audience: FactAudience; includeUnconfirmed?: boolean },
): Promise<FactRow[]> {
  const pids = (scope.propertyIds ?? []).filter(Boolean);
  const bks = (scope.buildingKeys ?? []).filter(Boolean);
  if (pids.length === 0 && bks.length === 0) return [];
  const cols = "id,property_id,building_key,subject,body,source_kind,read_by,source_table,observed_on,confirmed_at,audience";
  const base = () =>
    client.from("property_facts").select(cols).eq("organization_id", orgId).is("dismissed_at", null).is("superseded_by", null).in("audience", AUDIENCE_SEES[opts.audience]).limit(2000);
  const [a, b] = await Promise.all([
    pids.length ? rows<Record<string, never>>(base().in("property_id", pids)) : Promise.resolve([]),
    bks.length ? rows<Record<string, never>>(base().is("property_id", null).in("building_key", bks)) : Promise.resolve([]),
  ]);
  const seen = new Set<string>();
  return [...a, ...b]
    .filter((r: Record<string, unknown>) => (opts.includeUnconfirmed || r.confirmed_at != null) && !seen.has(r.id as string) && !!seen.add(r.id as string))
    .map((r: Record<string, unknown>) => ({
      id: r.id as string,
      propertyId: (r.property_id as string | null) ?? null,
      buildingKey: (r.building_key as string | null) ?? null,
      subject: r.subject as string,
      body: r.body as string,
      sourceKind: r.source_kind as string,
      readBy: r.read_by as string,
      sourceTable: (r.source_table as string | null) ?? null,
      observedOn: (r.observed_on as string | null) ?? null,
      confirmedAt: (r.confirmed_at as string | null) ?? null,
      audience: r.audience as FactAudience,
    }));
}

/** The facts for one unit (its own, then its building's), best first for this kind of job. */
export function factsForUnit(all: readonly FactRow[], propertyId: string | null, buildingKey: string | null, category: string | null, limit: number): { top: FactRow[]; total: number } {
  const mine = all.filter((f) => (propertyId && f.propertyId === propertyId) || (!f.propertyId && buildingKey && f.buildingKey === buildingKey));
  return { top: rankFacts(mine, { category, limit }), total: mine.length };
}
