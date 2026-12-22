// S881m: property memory, the database half (lib/property-facts). The sweep
// rewrites the rule-read rows for one account from what the account already
// holds; the reader returns what is known about a unit or a building. Every
// query carries the account id. Every reader returns empty on an error (for
// example a deploy before migration 0375), so a page never breaks on it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { diffFacts, rankFacts, type FactAudience, type FactDraft, type FactSnapshot } from "@/lib/property-facts";
import { deriveAllFacts, type FactExpense, type SpendStats } from "@/lib/property-facts-spend";
import { blockedTokensFrom } from "@/lib/fact-extract";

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
  /** S882e: for disagreements, stale checks and history. */
  sourceQuote?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  supersededBy?: string | null;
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
export async function loadFactSnapshot(admin: SupabaseClient, orgId: string): Promise<FactSnapshot & { expenses: FactExpense[]; blockedTokens: string[]; readFailed: string[] }> {
  // S882e: a read that fails is remembered, never passed off as "no rows". The sweep
  // deletes rule rows whose source is gone, so an empty answer from a failed read
  // would delete real facts. The names of the tables that failed are returned.
  const readFailed: string[] = [];
  const t = async (table: string, cols: string): Promise<never[]> => {
    try {
      const { data, error } = await admin.from(table).select(cols).eq("organization_id", orgId).limit(5000);
      if (error || !data) {
        readFailed.push(table);
        return [];
      }
      return data as never[];
    } catch {
      readFailed.push(table);
      return [];
    }
  };
  const [properties, equipment, detectors, appliances, buildingNotes, coveragePlans, serviceVisits, seasonalSteps, workOrders, incidents, trades, tenancies, leasedOutcomes, expenses, tenantNames] = await Promise.all([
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
    // S882e: what was spent, and the tenant names a payee must never match.
    t("expenses", "id,property_id,building_key,category,amount_cents,incurred_on,merchant"),
    t("tenants", "name"),
  ]);
  return {
    properties, equipment, detectors, appliances, buildingNotes, coveragePlans, serviceVisits, seasonalSteps, workOrders,
    // A request that became a job is counted once, as the job.
    incidents: (incidents as { converted_work_order_id?: string | null }[]).filter((r) => !r.converted_work_order_id) as never[],
    trades, tenancies, leasedOutcomes,
    expenses,
    blockedTokens: blockedTokensFrom((tenantNames as { name?: string | null }[]).map((r) => r.name ?? null)),
    readFailed,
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
export async function syncDerivedFacts(admin: SupabaseClient, orgId: string): Promise<{ ok: boolean; upserted: number; removed: number; spend?: SpendStats }> {
  try {
    const { data: existing, error: readErr } = await admin
      .from("property_facts")
      .select("id,fact_key,superseded_by")
      .eq("organization_id", orgId)
      .eq("read_by", "rule")
      .limit(10000);
    if (readErr) return { ok: false, upserted: 0, removed: 0 };
    const snapshot = await loadFactSnapshot(admin, orgId);
    // S882e: if anything could not be read, nothing is written and nothing is removed.
    if (snapshot.readFailed.length > 0) {
      console.error("[property-facts] sweep skipped, could not read:", snapshot.readFailed.join(", "));
      return { ok: false, upserted: 0, removed: 0 };
    }
    // S882e: the spend facts ride along; an expense with no rental or building is counted, not guessed.
    const { facts: next, stats: spend } = deriveAllFacts(snapshot);
    const had = (existing ?? []) as { id: string; fact_key: string; superseded_by?: string | null }[];
    // S882e: a rule row the landlord replaced with a correction is left exactly as it was: never
    // rewritten (its history line keeps the day it was corrected) and never removed (removing it
    // and reading its source again would bring the corrected fact back beside the correction).
    const replaced = new Set(had.filter((r) => r.superseded_by).map((r) => r.fact_key));
    const diff = diffFacts(had.map((r) => r.fact_key), next);
    const upsert = diff.upsert.filter((f) => !replaced.has(f.factKey));
    const removeKeys = diff.removeKeys.filter((k) => !replaced.has(k));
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
    // S882e: a row about to be removed may be the one the landlord KEPT in a disagreement. The
    // facts they dropped point at it, and the database clears that pointer when the row goes,
    // which would make them current again. So those are set aside first. If that cannot be
    // done, the row is not removed on this run.
    const idByKey = new Map(had.map((r) => [r.fact_key, r.id]));
    let removed = 0;
    for (let i = 0; i < removeKeys.length; i += 200) {
      const keys = removeKeys.slice(i, i + 200);
      const ids = keys.map((k) => idByKey.get(k)).filter((v): v is string => !!v);
      if (ids.length > 0) {
        const { error: asideErr } = await admin
          .from("property_facts")
          .update({ dismissed_at: nowIso, updated_at: nowIso })
          .eq("organization_id", orgId)
          .in("superseded_by", ids)
          .is("dismissed_at", null);
        if (asideErr) {
          ok = false;
          console.error("[property-facts] could not set aside replaced facts, nothing removed:", asideErr.message);
          continue;
        }
      }
      const { error } = await admin
        .from("property_facts")
        .delete()
        .eq("organization_id", orgId)
        .eq("read_by", "rule")
        .in("fact_key", keys);
      if (error) ok = false;
      else removed += keys.length;
    }
    return { ok, upserted: upsert.length, removed, spend };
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
): Promise<{ ok: boolean; accounts: number; upserted: number; removed: number; aiCalls: number; aiProposals: number; expensesNoRental: number; billsCountedOnce: number }> {
  const out = { ok: true, accounts: 0, upserted: 0, removed: 0, aiCalls: 0, aiProposals: 0, expensesNoRental: 0, billsCountedOnce: 0 };
  let aiBudget = 20; // model calls per run, across every account
  const orgs = await rows<{ organization_id: string }>(admin.from("properties").select("organization_id").is("archived_at", null).limit(20000));
  for (const orgId of new Set(orgs.map((o) => o.organization_id))) {
    const r = await syncDerivedFacts(admin, orgId);
    out.accounts++;
    out.upserted += r.upserted;
    out.removed += r.removed;
    out.expensesNoRental += r.spend?.skippedUnscoped ?? 0;
    out.billsCountedOnce += r.spend?.mergedInvoices ?? 0;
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

const FACT_COLS = "id,property_id,building_key,subject,body,source_kind,read_by,source_table,observed_on,confirmed_at,audience,source_quote,created_at,updated_at,superseded_by";

function mapFact(r: Record<string, unknown>): FactRow {
  return {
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
    sourceQuote: (r.source_quote as string | null) ?? null,
    createdAt: (r.created_at as string | null) ?? null,
    updatedAt: (r.updated_at as string | null) ?? null,
    supersededBy: (r.superseded_by as string | null) ?? null,
  };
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
  const base = () =>
    client.from("property_facts").select(FACT_COLS).eq("organization_id", orgId).is("dismissed_at", null).is("superseded_by", null).in("audience", AUDIENCE_SEES[opts.audience]).limit(2000);
  const [a, b] = await Promise.all([
    pids.length ? rows<Record<string, never>>(base().in("property_id", pids)) : Promise.resolve([]),
    bks.length ? rows<Record<string, never>>(base().is("property_id", null).in("building_key", bks)) : Promise.resolve([]),
  ]);
  const seen = new Set<string>();
  return [...a, ...b]
    .filter((r: Record<string, unknown>) => (opts.includeUnconfirmed || r.confirmed_at != null) && !seen.has(r.id as string) && !!seen.add(r.id as string))
    .map(mapFact);
}

/** The facts for one unit (its own, then its building's), best first for this kind of job. */
export function factsForUnit(all: readonly FactRow[], propertyId: string | null, buildingKey: string | null, category: string | null, limit: number): { top: FactRow[]; total: number; all: FactRow[] } {
  const mine = all.filter((f) => (propertyId && f.propertyId === propertyId) || (!f.propertyId && buildingKey && f.buildingKey === buildingKey));
  return { top: rankFacts(mine, { category, limit }), total: mine.length, all: mine };
}

/**
 * S882e: facts on this rental or its building that were replaced by a newer
 * one. Shown to the landlord only, as history. They never come back from
 * loadFactsFor, so they can never feed a message.
 */
export async function loadFactHistory(client: SupabaseClient, orgId: string, scope: { propertyId: string; buildingKey?: string | null }): Promise<FactRow[]> {
  const base = () =>
    client.from("property_facts").select(FACT_COLS).eq("organization_id", orgId).is("dismissed_at", null).not("superseded_by", "is", null).order("updated_at", { ascending: false }).limit(20);
  const [a, b] = await Promise.all([
    rows<Record<string, unknown>>(base().eq("property_id", scope.propertyId)),
    scope.buildingKey ? rows<Record<string, unknown>>(base().is("property_id", null).eq("building_key", scope.buildingKey)) : Promise.resolve([]),
  ]);
  return [...a, ...b].map(mapFact);
}
