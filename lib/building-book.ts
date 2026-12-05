// S863: the building book (migration 0354). Pure helpers for
//   1. how the building works (building_notes),
//   2. the buy-before-the-visit list (detector batteries, furnace filters),
//   3. coverage records (coverage_plans) checked on a repair job.
// No database or React here so the rules are testable.

export const BUILDING_NOTE_SUGGESTIONS: readonly string[] = [
  "Thermostat",
  "Main water shutoff",
  "Outdoor tap",
  "Furnace filter",
  "Electrical panel",
  "Gas shutoff",
  "Water heater",
];

export const NOTE_LABEL_MAX = 60;
export const NOTE_BODY_MAX = 500;

export type BuildingNote = { id?: string; label: string; body: string; sort?: number | null };

function squish(s: string | null | undefined): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

/** Clean a note from a form. Null when label or body is empty. */
export function cleanNote(label: unknown, body: unknown): { label: string; body: string } | null {
  const l = squish(String(label ?? "")).slice(0, NOTE_LABEL_MAX);
  const b = String(body ?? "").trim().slice(0, NOTE_BODY_MAX);
  if (!l || !b) return null;
  return { label: l, body: b };
}

/** Notes in reading order: sort, then as given. */
export function orderNotes<T extends BuildingNote>(notes: T[]): T[] {
  return notes
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (a.n.sort ?? 0) - (b.n.sort ?? 0) || a.i - b.i)
    .map((x) => x.n);
}

// --- 2. Buy before the visit --------------------------------------------------

export type DetectorSupply = { battery_type: string | null; battery_count: number | null; quantity: number | null };
export type EquipmentSupply = {
  equipment_type: string;
  filter_size: string | null;
  filter_count: number | null;
  quantity: number | null;
};

export type BuyLine = { kind: "filter" | "battery"; spec: string; count: number; text: string };

/** "16 X 25 x 1" and "16x25x1" are the same filter. */
function specKey(spec: string): string {
  return spec.toLowerCase().replace(/\s+/g, "").replace(/×/g, "x");
}

function qty(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** Sealed 10-year detectors take no batteries to buy. */
function isSealed(spec: string): boolean {
  return /sealed|10[\s-]*y(ea)?r|no battery|hardwired only/i.test(spec);
}

/**
 * One building's shopping list: every furnace filter and detector battery,
 * added up by size or type. Filters first, then batteries, biggest count first.
 */
export function buyBeforeVisitList(detectors: DetectorSupply[], equipment: EquipmentSupply[]): BuyLine[] {
  const filters = new Map<string, { spec: string; count: number }>();
  const batteries = new Map<string, { spec: string; count: number }>();
  for (const e of equipment) {
    if (e.equipment_type !== "furnace") continue;
    const spec = squish(e.filter_size);
    if (!spec) continue;
    const k = specKey(spec);
    const cur = filters.get(k) ?? { spec, count: 0 };
    cur.count += qty(e.filter_count) * qty(e.quantity);
    filters.set(k, cur);
  }
  for (const d of detectors) {
    const spec = squish(d.battery_type);
    if (!spec || isSealed(spec)) continue;
    const k = specKey(spec);
    const cur = batteries.get(k) ?? { spec, count: 0 };
    cur.count += qty(d.battery_count) * qty(d.quantity);
    batteries.set(k, cur);
  }
  const sortFn = (a: { spec: string; count: number }, b: { spec: string; count: number }) =>
    b.count - a.count || a.spec.localeCompare(b.spec);
  const out: BuyLine[] = [];
  for (const f of [...filters.values()].sort(sortFn)) {
    out.push({ kind: "filter", spec: f.spec, count: f.count, text: `${f.count} furnace filter${f.count === 1 ? "" : "s"}, ${f.spec}` });
  }
  for (const b of [...batteries.values()].sort(sortFn)) {
    out.push({ kind: "battery", spec: b.spec, count: b.count, text: `${b.count} ${b.spec} batter${b.count === 1 ? "y" : "ies"} for the detectors` });
  }
  return out;
}

/** The lines to add to a yearly visit's job description. Empty list = nothing. */
export function buyListForJob(lines: BuyLine[]): string {
  if (lines.length === 0) return "";
  return ["Buy before the visit:", ...lines.map((l) => `- ${l.text}`)].join("\n");
}

/** What is still missing to make the list, for the page hint. */
export function buyListGaps(detectors: DetectorSupply[], equipment: EquipmentSupply[]): { furnacesNoFilter: number; detectorsNoBattery: number } {
  return {
    furnacesNoFilter: equipment.filter((e) => e.equipment_type === "furnace" && !squish(e.filter_size)).length,
    detectorsNoBattery: detectors.filter((d) => !squish(d.battery_type)).length,
  };
}

// --- 3. Coverage records --------------------------------------------------------

export type CoveragePlan = {
  id: string;
  building_key: string | null;
  provider: string;
  covers: string;
  categories: string[] | null;
  renewal_on: string | null;
  claim_phone: string | null;
  account_number: string | null;
  notes?: string | null;
};

export type CoverageMatch = CoveragePlan & { lapsed: boolean };

/**
 * The plans that answer for a job: same building (or an account-wide plan) and
 * the job's kind (or a plan with no kinds ticked). A plan past its renewal date
 * still shows, marked lapsed, so the landlord checks before paying a trade.
 */
export function coverageForJob(
  plans: CoveragePlan[],
  job: { buildingKey: string | null; category: string | null },
  today: string,
): CoverageMatch[] {
  return plans
    .filter((p) => p.building_key == null || (job.buildingKey != null && p.building_key === job.buildingKey))
    .filter((p) => {
      const cats = p.categories ?? [];
      return cats.length === 0 || (job.category != null && cats.includes(job.category));
    })
    .map((p) => ({ ...p, lapsed: p.renewal_on != null && p.renewal_on < today }))
    .sort((a, b) => Number(a.lapsed) - Number(b.lapsed) || Number(a.building_key == null) - Number(b.building_key == null));
}

/** "Enercare covers water heater repairs. Call 1-855-... (account 123)." */
export function coverageLine(p: CoverageMatch): string {
  const parts = [`${p.provider} covers ${p.covers.replace(/\.$/, "")}.`];
  const call = squish(p.claim_phone);
  const acct = squish(p.account_number);
  if (call) parts.push(acct ? `Claim: ${call} (account ${acct}).` : `Claim: ${call}.`);
  else if (acct) parts.push(`Account ${acct}.`);
  if (p.lapsed) parts.push(`Renewal date ${p.renewal_on} has passed: check it is still active.`);
  else if (p.renewal_on) parts.push(`Renews ${p.renewal_on}.`);
  return parts.join(" ");
}

/** Plans whose renewal date falls within `days` of today (for the page). */
export function renewingSoon(plans: CoveragePlan[], today: string, days = 45): CoveragePlan[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  return plans.filter((p) => {
    if (!p.renewal_on) return false;
    const r = Date.parse(`${p.renewal_on}T00:00:00Z`);
    return r >= t && r - t <= days * 86400000;
  });
}
