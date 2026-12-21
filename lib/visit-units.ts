// ============================================================================
// One visit, several units (S864, ownership item 4). PURE: no DB, no I/O.
//
// A building-wide repair job (a furnace service, a yearly visit) has no single
// tenancy, so before S864 nobody was asked for times. Now each rented unit in the
// building gets its own pick-your-times link (work_order_appointment_units, 0355)
// and keeps its own answer. The trade goes unit to unit, so units need not be
// free at the same time: each of the trade's windows is matched against each
// unit (buildingWindowMatches), and any window can be booked. In Ontario a
// landlord can enter for a repair with 24 hours' written notice, so a unit that
// is not free, or never answered, must not block the visit; the booking email is
// its notice. The landlord sees who answered, and who is free in each window.
// ============================================================================

import {
  intersectWindows,
  normalizeWindows,
  sortWindows,
  type DayWindow,
} from "./repair-scheduling";

export type UnitAnswer = {
  availability: unknown;
  answered_at: string | null;
};

/** The windows of one unit row, cleaned (invalid entries dropped). */
export function unitWindows(raw: unknown): DayWindow[] {
  return normalizeWindows(Array.isArray(raw) ? (raw as DayWindow[]) : []);
}

/**
 * The times every answered unit can do: the overlap of each answered unit's
 * windows. No answered unit gives []. One answered unit gives its own windows
 * (labels dropped, merged per date). Units with no answer are ignored.
 */
export function combinedUnitAvailability(units: ReadonlyArray<UnitAnswer>): DayWindow[] {
  const answered = units.filter((u) => !!u.answered_at).map((u) => unitWindows(u.availability));
  if (answered.length === 0) return [];
  // Start from the first unit's windows merged per date (intersecting a list with
  // itself merges overlaps and drops labels), then narrow by each next unit.
  let acc: DayWindow[] = toWindows(intersectWindows(answered[0], answered[0]));
  for (let i = 1; i < answered.length; i++) {
    if (acc.length === 0) break;
    acc = toWindows(intersectWindows(acc, answered[i]));
  }
  return sortWindows(acc);
}

/**
 * Every time at least one answered unit can do (the union, merged per date).
 * This is what is stored as the job's tenant availability on a building visit,
 * so "fill from the supplier's saved times" still finds the dates in play even
 * when the units' times do not overlap.
 */
export function unionUnitAvailability(units: ReadonlyArray<UnitAnswer>): DayWindow[] {
  const all = units.filter((u) => !!u.answered_at).flatMap((u) => unitWindows(u.availability));
  if (all.length === 0) return [];
  return sortWindows(toWindows(intersectWindows(all, all)));
}

function toWindows(list: ReadonlyArray<{ date: string; start_minute: number; end_minute: number }>): DayWindow[] {
  return list.map((w) => ({ date: w.date, start_minute: w.start_minute, end_minute: w.end_minute }));
}

export type UnitStatus = "answered" | "waiting" | "not_sent" | "no_email";

/** Where one unit stands, for the landlord's list on the repair job. */
export function unitStatus(u: {
  answered_at: string | null;
  link_sent_at: string | null;
  has_email: boolean;
}): UnitStatus {
  if (u.answered_at) return "answered";
  if (!u.has_email) return "no_email";
  if (u.link_sent_at) return "waiting";
  return "not_sent";
}

export const UNIT_STATUS_LABEL: Record<UnitStatus, string> = {
  answered: "Answered",
  waiting: "Link sent, no answer yet",
  not_sent: "Not asked yet",
  no_email: "No tenant email on file",
};

/** A short count line, e.g. "2 of 3 units answered". */
export function unitAnswerLine(units: ReadonlyArray<{ answered_at: string | null }>): string {
  const n = units.length;
  const a = units.filter((u) => !!u.answered_at).length;
  return `${a} of ${n} unit${n === 1 ? "" : "s"} answered`;
}

/** The person a reminder or notice goes to for one tenancy: the primary tenant,
 * else the first with an email or phone, else the first. */
export function primaryTenant<T extends { is_primary?: boolean | null; email?: string | null; phone?: string | null }>(
  tenants: ReadonlyArray<T>,
): T | null {
  return (
    tenants.find((t) => t.is_primary) ??
    tenants.find((t) => (t.email ?? "").trim() || (t.phone ?? "").trim()) ??
    tenants[0] ??
    null
  );
}

/**
 * S881u: the note kept when the LANDLORD records that a tenant said, by phone
 * or in person, that the trade may go in while they are out. The tenant did
 * not tick this themselves, so the record says who wrote it and when. Any
 * note the tenant left stays in front. Pure.
 */
export function landlordRecordedEntryNote(existing: string | null | undefined, today: string): string {
  const line = `Recorded by the landlord on ${today}: the tenant said it is OK to enter while they are out.`;
  const prior = (existing ?? "").replace(/\s+/g, " ").trim();
  if (prior.includes("Recorded by the landlord on")) return prior.slice(0, 500);
  return (prior ? `${prior} ${line}` : line).slice(0, 500);
}
