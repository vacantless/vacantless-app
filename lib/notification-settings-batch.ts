// S857d: one notification_settings read per sweep, not one per account.
//
// The 15-minute sweeps used to ask for each account's setting row inside the
// account loop (about 180 reads a run with 16 accounts). This loads every row
// for the sweep's event keys in ONE query and answers from memory.
//
// Same answers as before: get() returns the row the old per-account read
// returned (or null when there is none), with the same columns. If the one
// batch read fails, get() falls back to the old per-account read, so a
// database blip never turns an "off" row into a missing (default) row.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NotificationSettingRow } from "./notifications";

const SETTING_COLUMNS = "event_key, enabled, subject_template, body_template, recipients, accent_color";

export type SettingsLookup = {
  /** True when the one batch read worked, so the map holds every row. */
  loaded: boolean;
  /** The org's row for this event key, or null when the org has none. */
  get(orgId: string, eventKey: string): Promise<NotificationSettingRow | null>;
  /**
   * True when at least one org has one of these event keys explicitly on
   * (the opt-in test, isDripEnqueueEnabled). Only meaningful when loaded.
   */
  anyEnabled(eventKeys?: string[]): boolean;
};

/** The map key for one org and event. Pure. */
export function settingsKey(orgId: string, eventKey: string): string {
  return `${orgId}|${eventKey}`;
}

type BatchRow = NotificationSettingRow & { organization_id: string };

/** Build the lookup from rows already read. Pure apart from the fallback. */
export function settingsLookupFromRows(
  rows: BatchRow[] | null,
  fallback: (orgId: string, eventKey: string) => Promise<NotificationSettingRow | null>,
): SettingsLookup {
  const loaded = rows != null;
  const map = new Map<string, NotificationSettingRow>();
  for (const r of rows ?? []) {
    const { organization_id, ...setting } = r;
    map.set(settingsKey(organization_id, r.event_key), setting as NotificationSettingRow);
  }
  return {
    loaded,
    async get(orgId, eventKey) {
      if (!loaded) return fallback(orgId, eventKey);
      return map.get(settingsKey(orgId, eventKey)) ?? null;
    },
    anyEnabled(eventKeys) {
      if (!loaded) return true;
      const keys = eventKeys ? new Set(eventKeys) : null;
      for (const s of Array.from(map.values())) {
        if (keys && !keys.has(s.event_key)) continue;
        if (s.enabled === true) return true;
      }
      return false;
    },
  };
}

/**
 * ONE query for every org's row for these event keys (optionally one org, for
 * the sweeps' ?org= test switch). Never throws.
 */
export async function loadEventSettings(
  client: SupabaseClient,
  eventKeys: string[],
  onlyOrg?: string | null,
): Promise<SettingsLookup> {
  const fallback = async (orgId: string, eventKey: string): Promise<NotificationSettingRow | null> => {
    const { data } = await client
      .from("notification_settings")
      .select(SETTING_COLUMNS)
      .eq("organization_id", orgId)
      .eq("event_key", eventKey)
      .maybeSingle();
    return (data as NotificationSettingRow | null) ?? null;
  };
  try {
    let q = client
      .from("notification_settings")
      .select(`organization_id, ${SETTING_COLUMNS}`)
      .in("event_key", eventKeys);
    if (onlyOrg) q = q.eq("organization_id", onlyOrg);
    const { data, error } = await q;
    if (error) return settingsLookupFromRows(null, fallback);
    return settingsLookupFromRows((data ?? []) as unknown as BatchRow[], fallback);
  } catch {
    return settingsLookupFromRows(null, fallback);
  }
}
