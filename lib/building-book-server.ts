// S863: database reads for the building book (migration 0354). Every reader
// returns empty on an error (e.g. a deploy before 0354 is applied) so a page
// that shows building notes never breaks because of them.

import type { SupabaseClient } from "@supabase/supabase-js";
import { localDateString } from "@/lib/leasing-snapshot";
import {
  buyBeforeVisitList,
  buyListGaps,
  orderNotes,
  type BuildingNote,
  type BuyLine,
  type CoveragePlan,
  type DetectorSupply,
  type EquipmentSupply,
} from "@/lib/building-book";

export type NoteRow = BuildingNote & { id: string; building_key: string };

/** Every building note in the account, grouped by building_key, in reading order. */
export async function loadBuildingNotes(
  client: SupabaseClient,
  orgId: string,
  buildingKeys?: string[],
): Promise<Map<string, NoteRow[]>> {
  const out = new Map<string, NoteRow[]>();
  if (buildingKeys && buildingKeys.length === 0) return out;
  try {
    let q = client
      .from("building_notes")
      .select("id, building_key, label, body, sort, created_at")
      .eq("organization_id", orgId)
      .order("sort", { ascending: true })
      .order("created_at", { ascending: true });
    if (buildingKeys) q = q.in("building_key", buildingKeys);
    const { data, error } = await q;
    if (error || !data) return out;
    for (const r of data as NoteRow[]) {
      const list = out.get(r.building_key) ?? [];
      list.push(r);
      out.set(r.building_key, list);
    }
    for (const [k, list] of out) out.set(k, orderNotes(list));
  } catch {
    // empty on any failure
  }
  return out;
}

export async function loadCoveragePlans(client: SupabaseClient, orgId: string): Promise<CoveragePlan[]> {
  try {
    const { data, error } = await client
      .from("coverage_plans")
      .select("id, building_key, provider, covers, categories, renewal_on, claim_phone, account_number, notes")
      .eq("organization_id", orgId)
      .order("provider", { ascending: true });
    if (error || !data) return [];
    return data as CoveragePlan[];
  } catch {
    return [];
  }
}

export type BuildingSupplies = { lines: BuyLine[]; furnacesNoFilter: number; detectorsNoBattery: number };

/** The buy-before-the-visit list per building_key, from every unit in it. */
export async function loadBuyListsByBuilding(
  client: SupabaseClient,
  orgId: string,
  properties: { id: string; building_key: string | null }[],
): Promise<Map<string, BuildingSupplies>> {
  const out = new Map<string, BuildingSupplies>();
  const buildingOf = new Map<string, string>();
  for (const p of properties) if (p.building_key) buildingOf.set(p.id, p.building_key);
  if (buildingOf.size === 0) return out;
  try {
    const [{ data: dets, error: dErr }, { data: eqs, error: eErr }] = await Promise.all([
      client
        .from("unit_detectors")
        .select("property_id, battery_type, battery_count, quantity")
        .eq("organization_id", orgId),
      client
        .from("unit_equipment")
        .select("property_id, equipment_type, filter_size, filter_count, quantity")
        .eq("organization_id", orgId),
    ]);
    if (dErr || eErr) return out;
    const detBy = new Map<string, DetectorSupply[]>();
    const eqBy = new Map<string, EquipmentSupply[]>();
    for (const d of (dets ?? []) as (DetectorSupply & { property_id: string })[]) {
      const b = buildingOf.get(d.property_id);
      if (!b) continue;
      detBy.set(b, [...(detBy.get(b) ?? []), d]);
    }
    for (const e of (eqs ?? []) as (EquipmentSupply & { property_id: string })[]) {
      const b = buildingOf.get(e.property_id);
      if (!b) continue;
      eqBy.set(b, [...(eqBy.get(b) ?? []), e]);
    }
    for (const b of new Set([...detBy.keys(), ...eqBy.keys()])) {
      const d = detBy.get(b) ?? [];
      const e = eqBy.get(b) ?? [];
      out.set(b, { lines: buyBeforeVisitList(d, e), ...buyListGaps(d, e) });
    }
  } catch {
    // empty on any failure
  }
  return out;
}

/** Today (YYYY-MM-DD) in the account's time zone, read on the server per request. */
export function bookToday(timeZone: string | null | undefined): string {
  return localDateString(Date.now(), timeZone || "America/Toronto");
}
