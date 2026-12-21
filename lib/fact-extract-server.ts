// S881s: property memory, the AI half (server part). Reads text the account
// already holds and stores proposals as UNCONFIRMED facts (lib/fact-extract).
// OFF unless PROPERTY_MEMORY_AI=on. Each text is read once: the read is
// recorded with a hash of the text, so a second run makes no model call. The
// text itself is never stored; only the short fact and its supporting quote.
// Never throws.
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiConfigured, callClaudeText } from "@/lib/ai-call";
import { blockedTokensFrom, buildFactPrompt, normalizeFactRead, textHash, type FactReadContext } from "@/lib/fact-extract";
import type { FactSourceKind } from "@/lib/property-facts";

export function propertyMemoryAiOn(): boolean {
  return process.env.PROPERTY_MEMORY_AI === "on" && aiConfigured();
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(text.slice(a, b + 1));
  } catch {
    return null;
  }
}

/** Read one text. Returns how many proposals were stored; -1 when there was nothing to do; -2 when the model did not answer. */
export async function readFactsFromText(admin: SupabaseClient, orgId: string, ctx: FactReadContext): Promise<number> {
  try {
    const text = ctx.text.trim();
    if (text.length < 40) return -1;
    const hash = textHash(text);
    const { data: seen, error: seenErr } = await admin
      .from("property_fact_reads")
      .select("source_hash")
      .eq("organization_id", orgId)
      .eq("source_ref", ctx.sourceRef)
      .maybeSingle();
    if (seenErr) return -1;
    if ((seen as { source_hash: string } | null)?.source_hash === hash) return -1;
    const prompt = buildFactPrompt({ ...ctx, text });
    const reply = await callClaudeText({ system: prompt.system, content: prompt.content, maxTokens: 900 });
    if (reply == null) return -2; // the model did not answer: stop, try again on a later run
    const facts = normalizeFactRead(parseJson(reply), { ...ctx, text });
    const nowIso = new Date().toISOString();
    if (facts.length > 0) {
      const { error } = await admin.from("property_facts").upsert(
        facts.map((f) => ({
          organization_id: orgId,
          property_id: f.propertyId,
          building_key: f.buildingKey,
          subject: f.subject,
          body: f.body,
          source_kind: f.sourceKind,
          read_by: "ai",
          source_table: f.sourceTable,
          source_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f.sourceId ?? "") ? f.sourceId : null,
          source_quote: f.sourceQuote,
          fact_key: f.factKey,
          observed_on: f.observedOn,
          confidence: f.confidence,
          audience: "landlord",
          updated_at: nowIso,
        })),
        // A proposal a person already kept or dismissed is left exactly as it is.
        { onConflict: "organization_id,fact_key", ignoreDuplicates: true },
      );
      if (error) return -1;
    }
    await admin
      .from("property_fact_reads")
      .upsert({ organization_id: orgId, source_ref: ctx.sourceRef, source_hash: hash, facts_found: facts.length, read_at: nowIso }, { onConflict: "organization_id,source_ref" });
    return facts.length;
  } catch (e) {
    console.error("[fact-extract]", e instanceof Error ? e.message : e);
    return -1;
  }
}

type Source = { ref: string; text: string; kind: FactSourceKind; propertyId: string | null; buildingKey: string | null };

/** The stored texts worth reading for one account. Never payment notes, renter notes or messages. */
async function storedTexts(admin: SupabaseClient, orgId: string): Promise<Source[]> {
  const out: Source[] = [];
  const get = async (table: string, cols: string) => {
    try {
      const { data, error } = await admin.from(table).select(cols).eq("organization_id", orgId).limit(2000);
      return error || !data ? [] : (data as unknown as Record<string, string | null>[]);
    } catch {
      return [];
    }
  };
  const props = await get("properties", "id,building_key,archived_at,description,ac_notes,showing_instructions");
  const bk = new Map(props.map((p) => [p.id as string, p.building_key]));
  for (const p of props) {
    if (p.archived_at) continue;
    for (const col of ["description", "ac_notes", "showing_instructions"] as const) {
      if (p[col]) out.push({ ref: `properties:${p.id}:${col}`, text: p[col] as string, kind: "listing", propertyId: p.id as string, buildingKey: p.building_key });
    }
  }
  for (const w of await get("work_orders", "id,property_id,building_key,description")) {
    if (w.description) out.push({ ref: `work_orders:${w.id}:description`, text: w.description, kind: "work_order", propertyId: w.property_id, buildingKey: w.building_key ?? (w.property_id ? bk.get(w.property_id) ?? null : null) });
  }
  for (const r of await get("incident_reports", "id,property_id,description")) {
    if (r.description) out.push({ ref: `incident_reports:${r.id}:description`, text: r.description, kind: "repair_request", propertyId: r.property_id, buildingKey: r.property_id ? bk.get(r.property_id) ?? null : null });
  }
  for (const e of await get("unit_equipment", "id,property_id,notes")) {
    if (e.notes) out.push({ ref: `unit_equipment:${e.id}:notes`, text: e.notes, kind: "typed", propertyId: e.property_id, buildingKey: e.property_id ? bk.get(e.property_id) ?? null : null });
  }
  return out;
}

/** Read up to `budget` unread texts for one account. Returns calls made and proposals stored. */
export async function readStoredTexts(admin: SupabaseClient, orgId: string, budget: number): Promise<{ calls: number; proposals: number }> {
  const out = { calls: 0, proposals: 0 };
  if (!propertyMemoryAiOn() || budget <= 0) return out;
  try {
    const [units, trades, tenants] = await Promise.all([
      admin.from("properties").select("id,address").eq("organization_id", orgId).is("archived_at", null).limit(500),
      admin.from("trade_contacts").select("id,name,trade_type").eq("organization_id", orgId).limit(200),
      admin.from("tenants").select("name").eq("organization_id", orgId).limit(2000),
    ]);
    const base = {
      units: ((units.data ?? []) as { id: string; address: string | null }[]).map((u) => ({ id: u.id, label: u.address ?? "" })),
      trades: ((trades.data ?? []) as { id: string; name: string | null; trade_type: string | null }[]).map((t) => ({ id: t.id, name: t.name ?? "", type: t.trade_type })),
      blockedTokens: blockedTokensFrom(((tenants.data ?? []) as { name: string | null }[]).map((t) => t.name)),
    };
    for (const s of await storedTexts(admin, orgId)) {
      if (out.calls >= budget) break;
      const n = await readFactsFromText(admin, orgId, { ...base, text: s.text, sourceKind: s.kind, sourceRef: s.ref, defaultPropertyId: s.propertyId, defaultBuildingKey: s.buildingKey });
      if (n === -2) break;
      if (n >= 0) {
        out.calls++;
        out.proposals += n;
      }
    }
  } catch (e) {
    console.error("[fact-extract] account read failed", e instanceof Error ? e.message : e);
  }
  return out;
}
