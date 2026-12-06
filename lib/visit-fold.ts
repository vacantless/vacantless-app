// ============================================================================
// S866 (phase 2 item 4 of REVIEW-S864-SCHEDULING-ENGINE): fold other jobs at
// the building into a booked building visit (filters, batteries, a detector
// test, a small repair in one unit). How Noam already works: a second job the
// same morning while the trade or the furnace room is already there. PURE.
//
// Notice rules (the S864 rules, applied to added work):
// - A written notice must say why we enter. Work added inside a unit changes
//   that, so every unit the added job goes into gets a fresh notice for the
//   whole visit that names the added job, when it is still 24 hours or more
//   before the window (and the window is inside 8 am to 8 pm).
// - Under 24 hours, the added job is only done in a unit if the tenant is home
//   or agrees: the unit is told and asked; "OK to enter if out" given for the
//   first job does not stretch to the new one.
// - A building-wide job that stays in common areas needs no unit notice.
// - A job for a unit with no tenant needs no notice.
// Only jobs with no trade yet, or the same trade as the visit, can be folded:
// another trade is a different booking.
// ============================================================================

import { formatClock } from "./repair-scheduling";

export const FOLDABLE_STATUSES = ["open", "assigned", "in_progress"] as const;

export type FoldOrder = {
  id: string;
  title: string;
  status: string;
  property_id: string | null;
  building_key: string | null;
  trade_contact_id: string | null;
  visit_appointment_id?: string | null;
};

export type FoldStatus = "notice" | "ask" | "common" | "no_tenant";

/** The building a work order belongs to: its own key, else its unit's. */
export function orderBuilding(o: FoldOrder, propertyBuilding: Record<string, string | null>): string | null {
  if (o.building_key) return o.building_key;
  if (o.property_id) return propertyBuilding[o.property_id] ?? null;
  return null;
}

export type FoldCandidates<T extends FoldOrder = FoldOrder> = { foldable: T[]; otherTrade: T[] };

/** Open jobs at the same building that could go on this visit. */
export function foldCandidates<T extends FoldOrder>(
  host: { id: string; building_key: string; trade_contact_id: string | null },
  orders: ReadonlyArray<T>,
  propertyBuilding: Record<string, string | null>,
): FoldCandidates<T> {
  const foldable: T[] = [];
  const otherTrade: T[] = [];
  for (const o of orders) {
    if (o.id === host.id) continue;
    if (!(FOLDABLE_STATUSES as readonly string[]).includes(o.status)) continue;
    if (o.visit_appointment_id) continue;
    if (orderBuilding(o, propertyBuilding) !== host.building_key) continue;
    if (o.trade_contact_id && host.trade_contact_id && o.trade_contact_id !== host.trade_contact_id) otherTrade.push(o);
    else if (o.trade_contact_id && !host.trade_contact_id) otherTrade.push(o);
    else foldable.push(o);
  }
  return { foldable, otherTrade };
}

/** Whether a job can be folded into this visit (server re-check). */
export function canFold(
  host: { id: string; building_key: string; trade_contact_id: string | null },
  o: FoldOrder,
  propertyBuilding: Record<string, string | null>,
): boolean {
  const c = foldCandidates(host, [o], propertyBuilding);
  return c.foldable.length === 1;
}

/** Which kind of message the units the added job goes into get. */
export function foldStatus(p: { affectedUnits: number; unitJob: boolean; validNotice: boolean }): FoldStatus {
  if (p.affectedUnits === 0) return p.unitJob ? "no_tenant" : "common";
  return p.validNotice ? "notice" : "ask";
}

export const FOLD_STATUS_LABEL: Record<FoldStatus, string> = {
  notice: "the unit got a fresh notice that names it",
  ask: "under 24 hours: only if the tenant is home or agrees",
  common: "common areas, no unit notice",
  no_tenant: "no tenant in that unit, no notice needed",
};

export type FoldedJob = { id: string; title: string; property_id: string | null; enters_units: boolean };

/** The added jobs that go into one unit: its own jobs, and building-wide jobs
 * that go into the units. Never another unit's job. */
export function extraJobsForUnit(propertyId: string, folded: ReadonlyArray<FoldedJob>): string[] {
  return folded
    .filter((f) => f.property_id === propertyId || (f.property_id == null && f.enters_units))
    .map((f) => f.title.trim())
    .filter(Boolean);
}

/** The visit title one unit's notice uses: "Furnace service; also: Replace the filter". */
export function unitVisitTitle(hostTitle: string, extras: ReadonlyArray<string>): string {
  return extras.length ? `${hostTitle}; also: ${extras.join("; ")}` : hostTitle;
}

/** Under 24 hours: tell the unit about the added job and ask for its OK. */
export function addedJobAskText(p: {
  firstName: string;
  hostTitle: string;
  addedTitle: string;
  unitAddress: string | null;
  dateLabel: string;
  start: number;
  end: number;
}): { subject: string; body: string } {
  const body =
    `Hi ${p.firstName},\n\nDuring the ${p.hostTitle} visit ${p.dateLabel} between ${formatClock(p.start)} and ${formatClock(p.end)}, ` +
    `we would also like the technician to do this${p.unitAddress ? ` at ${p.unitAddress}` : ""}: ${p.addedTitle}.\n\n` +
    `That is less than 24 hours away, so it is not a notice of entry for this extra work. ` +
    `We will only do it if you are home or you tell us it is OK. Reply to this email to say yes or no.`;
  return { subject: `Also during the visit: ${p.addedTitle}`, body: body.replace(/[‒-―]/g, "-") };
}

/** Lines for the trade email: "Also on this visit:". */
export function tradeExtraLines(
  folded: ReadonlyArray<FoldedJob & { status?: FoldStatus | null; unitAddress?: string | null }>,
): string[] {
  return folded.map((f) => {
    const where = f.property_id ? f.unitAddress ?? "one unit" : f.enters_units ? "every unit" : "common areas";
    const ask = f.status === "ask" ? " (only if the tenant is home or agrees; the landlord will confirm)" : "";
    return `- ${f.title.trim()}, ${where}${ask}`;
  });
}
