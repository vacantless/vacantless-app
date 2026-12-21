// S856b: Toronto Vacant Home Tax (VHT) on each Toronto rental.
// Pure: which year is being declared, what the tenancies on file suggest, and
// which Toronto rentals still need this year's declaration. No DB or I/O, so it
// tests with `npx tsx scripts/test-vacant-home-tax.ts`.
//
// How Toronto runs it (read 2026-12-02, toronto.ca): every residential owner
// declares each occupancy year (Jan 1 to Dec 31). The portal opened on
// 2026-11-02 for the 2026 year and closes April 30 of the next year. A property
// vacant six months or more in the year is taxed, and one with no declaration
// by the deadline is deemed vacant. Vacantless never files: the owner declares
// on the City's site (false declarations carry fines).

/** The City's Vacant Home Tax page; its "Submit Declaration" button opens the portal. */
export const VHT_PAGE_URL = "https://www.toronto.ca/VacantHomeTax";

/** The portal opens in early November; 2026 opened on Nov 2. */
export const VHT_OPENS_MONTH_DAY = "11-02";
/** Declarations are due April 30 of the year after the occupancy year. */
export const VHT_DUE_MONTH_DAY = "04-30";

export type VhtPeriod = {
  /** The occupancy year being declared. */
  year: number;
  /** YYYY-MM-DD the declaration for `year` is due. */
  due: string;
  /** true while the City's portal takes declarations for `year`. */
  open: boolean;
};

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The declaration that matters on `today` (YYYY-MM-DD, Toronto date).
 * Nov 2 to Dec 31: this year, open. Jan 1 to Apr 30: last year, open.
 * May 1 to Nov 1: this year, not open yet (last year's window has closed).
 */
export function vhtPeriod(today: string): VhtPeriod | null {
  const m = YMD.exec(today ?? "");
  if (!m) return null;
  const y = Number(m[1]);
  const md = `${m[2]}-${m[3]}`;
  if (md >= VHT_OPENS_MONTH_DAY) return { year: y, due: `${y + 1}-${VHT_DUE_MONTH_DAY}`, open: true };
  if (md <= VHT_DUE_MONTH_DAY) return { year: y - 1, due: `${y}-${VHT_DUE_MONTH_DAY}`, open: true };
  return { year: y, due: `${y + 1}-${VHT_DUE_MONTH_DAY}`, open: false };
}

/** The occupancy year a VHT reminder email is about. The "portal is open" email
 *  (anchored Nov 2) is about that same year; the 60 and 30 day emails (anchored
 *  Apr 30) are about the year before. */
export function vhtYearForReminder(eventKey: string, seasonYear: number): number {
  return eventKey === "leasing.landlord_vacant_home_tax_open" ? seasonYear : seasonYear - 1;
}

export type VhtTenancy = { start_date: string | null; end_date: string | null };

function dayMs(ymd: string): number | null {
  const m = YMD.exec(ymd ?? "");
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Days in `year` covered by at least one tenancy (overlaps counted once). */
export function occupiedDays(tenancies: readonly VhtTenancy[], year: number): number {
  const yStart = Date.UTC(year, 0, 1);
  const yEnd = Date.UTC(year, 11, 31);
  const spans: [number, number][] = [];
  for (const t of tenancies ?? []) {
    const s = t.start_date ? dayMs(t.start_date) : null;
    if (s == null) continue;
    const e = t.end_date ? dayMs(t.end_date) : null;
    const a = Math.max(s, yStart);
    const b = Math.min(e ?? yEnd, yEnd);
    if (b >= a) spans.push([a, b]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let days = 0;
  let cur: [number, number] | null = null;
  for (const sp of spans) {
    if (cur && sp[0] <= cur[1] + 86_400_000) cur[1] = Math.max(cur[1], sp[1]);
    else {
      if (cur) days += (cur[1] - cur[0]) / 86_400_000 + 1;
      cur = [sp[0], sp[1]];
    }
  }
  if (cur) days += (cur[1] - cur[0]) / 86_400_000 + 1;
  return Math.round(days);
}

export type VhtSuggestion = { kind: "occupied" | "check" | "none"; line: string };

/**
 * What the tenancies in Vacantless suggest for `year`. A suggestion only: the
 * owner checks it and declares on the City's site. Vacant means vacant six
 * months or more, so occupied needs more than half the year with a tenant.
 */
export function vhtSuggestion(tenancies: readonly VhtTenancy[], year: number): VhtSuggestion {
  const total = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
  const days = occupiedDays(tenancies, year);
  if (days === 0) {
    return { kind: "none", line: `No tenant on file in Vacantless for ${year}. Check how the home was used before you declare.` };
  }
  if (total - days < total / 2) {
    return { kind: "occupied", line: `A tenant was there ${days} of ${total} days in ${year}, so it looks like "Occupied by tenant".` };
  }
  return {
    kind: "check",
    line: `A tenant was there ${days} of ${total} days in ${year}, under half the year. Read the City's rules on vacancy and exemptions before you declare.`,
  };
}

export type VhtProperty = {
  id?: string | null;
  address?: string | null;
  vht_declared_year?: number | null;
  /** S881i: the assessment roll number, when the owner entered it. */
  vht_roll_number?: string | null;
  /** S856c: the owner files this one; never in the reminders. */
  vht_owner_declares?: boolean | null;
  archived?: boolean | null;
};

/**
 * S856c: the City takes one declaration per property, not per unit. Units of a
 * building share the street address before the first comma
 * ("506 Manning Avenue, Unit 1 (Main), Toronto" -> "506 manning avenue").
 */
export function vhtBuildingKey(address: string | null | undefined): string {
  const head = String(address ?? "").split(",")[0] ?? "";
  return head.toLowerCase().replace(/\s+/g, " ").trim();
}

/** The street part of the address, as written, for the email. */
function buildingLabel(address: string | null | undefined): string {
  return (String(address ?? "").split(",")[0] ?? "").trim() || "A rental";
}

/**
 * S881i: which rentals one declaration covers. Units at one street address
 * are one declaration (a triplex has one roll), unless they carry different
 * roll numbers: two condos in one tower are two declarations. Where an address
 * has more than one roll number, a unit with no number stands alone, so it is
 * never counted as declared on the strength of a neighbour. Pure.
 */
export function vhtDeclarationGroups<T extends VhtProperty>(properties: readonly T[]): T[][] {
  const byAddress = new Map<string, T[]>();
  for (const p of properties ?? []) {
    const k = vhtBuildingKey(p.address) || `id:${String(p.id ?? "")}`;
    byAddress.set(k, [...(byAddress.get(k) ?? []), p]);
  }
  const out: T[][] = [];
  for (const units of byAddress.values()) {
    const rolls = new Set(units.map((u) => cleanVhtNumber(u.vht_roll_number)).filter((r): r is string => !!r));
    if (rolls.size <= 1) {
      out.push(units);
      continue;
    }
    for (const roll of rolls) out.push(units.filter((u) => cleanVhtNumber(u.vht_roll_number) === roll));
    for (const u of units) if (!cleanVhtNumber(u.vht_roll_number)) out.push([u]);
  }
  return out;
}

/**
 * Buildings still to declare for `year` (the caller passes Toronto rentals
 * only). Archived rentals and ones the owner declares are left out. A building
 * counts as declared when any of its units is marked for the year. One entry
 * per building: the first unit, with how many units share it.
 */
export function undeclaredFor<T extends VhtProperty>(properties: readonly T[], year: number): (T & { units: number })[] {
  const live = (properties ?? []).filter((p) => !p.archived && !p.vht_owner_declares);
  const out: (T & { units: number })[] = [];
  for (const units of vhtDeclarationGroups(live)) {
    if (units.some((u) => (u.vht_declared_year ?? 0) >= year)) continue;
    out.push({ ...units[0], units: units.length });
  }
  return out;
}

/** "- 506 Manning Avenue: 3 units\n- 18 Shorncliffe Ave" for the reminder email. */
export function vhtPropertyList(properties: readonly (VhtProperty & { units?: number })[]): string {
  return (properties ?? [])
    .map((p) => `- ${buildingLabel(p.address)}${(p.units ?? 1) > 1 ? `: ${p.units} units` : ""}`)
    .join("\n");
}

/** Keeps digits only; the roll number has 19 to 21 digits on a Toronto bill. */
export function cleanVhtNumber(raw: string | null | undefined): string | null {
  const d = String(raw ?? "").replace(/\D/g, "").slice(0, 25);
  return d.length ? d : null;
}
