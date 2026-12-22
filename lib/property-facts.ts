// ============================================================================
// S881m: property memory, the rule half. Everything Vacantless already holds
// about a building or a unit, turned into short facts with a source, with no
// typing and no AI: the ad, equipment, detectors, appliances, building notes,
// plans, yearly visits, seasonal steps, repairs, trades used, the lease.
// These rows are a projection: the daily sweep rewrites them, and a wrong one
// is fixed where it was typed. Bodies never carry a person's name, phone or
// email. Money is in dollars. Pure; the writer is lib/property-facts-server.
// Spec: S881 report I. Tested in scripts/test-s881m-property-facts.ts.
// ============================================================================
import { createHash } from "node:crypto";

export const FACT_SUBJECTS = [
  "heating", "cooling", "plumbing", "electrical", "appliance", "laundry", "parking", "utilities",
  "access", "safety", "structure", "rules", "amenities", "equipment", "coverage", "service",
  "seasonal", "repairs", "trade", "money", "tenancy", "leasing", "document", "other",
] as const;
export type FactSubject = (typeof FACT_SUBJECTS)[number];
export type FactAudience = "landlord" | "trade" | "tenant";
export type FactSourceKind =
  | "typed" | "listing" | "lease" | "repair_request" | "work_order" | "invoice" | "tenant_text" | "trade_message" | "email" | "system";

export type FactDraft = {
  propertyId: string | null;
  buildingKey: string | null;
  subject: string;
  body: string;
  sourceKind: FactSourceKind;
  readBy: "rule" | "ai" | "person";
  sourceTable: string | null;
  sourceId: string | null;
  sourceQuote: string | null;
  factKey: string;
  observedOn: string | null;
  confidence: number;
  audience: FactAudience;
};

type Str = string | null | undefined;
type Num = number | null | undefined;
type Bool = boolean | null | undefined;

export type FactProperty = {
  id: string; address: Str; building_key: Str; archived_at: Str; updated_on?: Str;
  heat_included: Bool; hydro_included: Bool; water_included: Bool; internet_included?: Bool; cable_included?: Bool;
  heating_type: Str; ac_type: Str; ac_notes: Str; laundry: Str; parking: Str; parking_type?: Str; parking_count?: Num;
  floor: Str; sqft: Num; structure_type: Str; smoking: Str; pets_cats?: Bool; pets_dogs?: Bool; pets_notes?: Str;
  appliances?: string[] | null; amenities?: string[] | null; flooring?: Str; renovated_year?: Num;
  has_smart_lock?: Bool; emergency_info?: Str; showing_instructions?: Str; first_occupancy_date?: Str; rent_control_exempt?: Bool;
};
export type FactEquipment = { id: string; property_id: Str; equipment_type: Str; make: Str; model: Str; serial?: Str; install_year: Num; install_date: Str; location: Str; filter_size: Str; filter_count: Num; service_life_years?: Num };
export type FactDetector = { id: string; property_id: Str; detector_type: Str; location: Str; install_year: Num; install_date: Str; quantity: Num; battery_type?: Str };
export type FactAppliance = { id: string; property_id: Str; appliance_type: Str; make: Str; model: Str; install_year: Num; purchase_date: Str; warranty_months: Num; location?: Str };
export type FactBuildingNote = { id: string; building_key: Str; label: Str; body: Str; updated_at?: Str };
export type FactCoveragePlan = { id: string; building_key: Str; provider: Str; covers: Str; renewal_on: Str };
export type FactServiceVisit = { id: string; building_key: Str; label: Str; due_month: Num; active: Bool; trade_contact_id: Str };
export type FactSeasonalStep = { id: string; property_id: Str; event_key: Str; steps: Str; updated_at?: Str };
export type FactWorkOrder = { id: string; property_id: Str; building_key: Str; category: Str; status: Str; cost_cents: Num; reported_on: Str; completed_on: Str; trade_contact_id: Str };
export type FactIncident = { id: string; property_id: Str; category: Str; submitted_at: Str };
export type FactTrade = { id: string; name: Str; trade_type: Str };
export type FactTenancy = { id: string; property_id: Str; status: Str; start_date: Str; rent_cents: Num; last_rent_increase_date: Str };
export type FactLeasedOutcome = { property_id: Str; leased_at: Str; days_on_market: Num; asking_rent_cents: Num };

export type FactSnapshot = {
  properties: FactProperty[];
  equipment: FactEquipment[];
  detectors: FactDetector[];
  appliances: FactAppliance[];
  buildingNotes: FactBuildingNote[];
  coveragePlans: FactCoveragePlan[];
  serviceVisits: FactServiceVisit[];
  seasonalSteps: FactSeasonalStep[];
  workOrders: FactWorkOrder[];
  incidents: FactIncident[];
  trades: FactTrade[];
  tenancies: FactTenancy[];
  leasedOutcomes: FactLeasedOutcome[];
};

const TRADE_SUBJECTS = new Set(["heating", "cooling", "plumbing", "electrical", "appliance", "equipment", "seasonal", "structure", "safety"]);
const TENANT_SUBJECTS = new Set(["utilities", "parking", "laundry", "rules", "amenities"]);

/** Who may be shown a fact on this subject, at the widest. Pure. */
export function defaultAudience(subject: string): FactAudience {
  const head = subject.split(":")[0];
  if (TENANT_SUBJECTS.has(head)) return "tenant";
  if (TRADE_SUBJECTS.has(head)) return "trade";
  return "landlord";
}

function words(v: Str): string {
  return (v ?? "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
}
function cap(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
function clip(s: string, n = 500): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}
function dollars(cents: number): string {
  const d = cents / 100;
  return `$${new Intl.NumberFormat("en-CA", { minimumFractionDigits: Number.isInteger(d) ? 0 : 2, maximumFractionDigits: 2 }).format(d)}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthYear(iso: Str): string | null {
  const m = /^(\d{4})-(\d{2})/.exec(iso ?? "");
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}
function day(iso: Str): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
}
function slug(v: Str): string {
  return (v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "item";
}
export function md5(v: string): string {
  return createHash("md5").update(v).digest("hex");
}
function scopeKey(propertyId: Str, buildingKey: Str): string {
  return propertyId ? propertyId : `b:${md5((buildingKey ?? "").toLowerCase())}`;
}

function draft(p: Partial<FactDraft> & Pick<FactDraft, "subject" | "body" | "factKey" | "sourceKind">): FactDraft {
  return {
    propertyId: null,
    buildingKey: null,
    readBy: "rule",
    sourceTable: null,
    sourceId: null,
    sourceQuote: null,
    observedOn: null,
    confidence: 100,
    audience: defaultAudience(p.subject),
    ...p,
    body: clip(p.body),
    factKey: p.factKey.slice(0, 240),
  };
}

const HEATING: Record<string, string> = { baseboard: "Electric baseboard heat", boiler: "Boiler heat (radiators)", radiant: "Radiant heat", forced_air: "Forced air furnace", heat_pump: "Heat pump" };
const AC: Record<string, string> = { central: "Central air", none: "No air conditioning", sleeve: "Sleeve air conditioner", window: "Window air conditioner", ductless: "Ductless air conditioner" };
const LAUNDRY: Record<string, string> = { in_suite: "Laundry in the unit", in_building: "Laundry in the building", shared: "Shared laundry", none: "No laundry on site" };
const SEASONAL: Record<string, string> = {
  "leasing.seasonal_ac_startup": "Starting the air conditioning",
  "leasing.seasonal_heat_on": "Turning the heat on",
  "leasing.seasonal_water_shutoff": "Shutting off the outside water",
  "leasing.seasonal_water_turnon": "Turning the outside water on",
};

/** Facts the landlord already typed once for the ad. Up to 12 per unit. Pure. */
export function listingFacts(p: FactProperty): FactDraft[] {
  if (p.archived_at) return [];
  const out: FactDraft[] = [];
  const add = (subject: string, body: string | null) => {
    if (!body) return;
    out.push(draft({ propertyId: p.id, buildingKey: p.building_key ?? null, subject, body, sourceKind: "listing", sourceTable: "properties", sourceId: p.id, factKey: `r:listing:${p.id}:${subject}` }));
  };
  const inc = ([["heat", p.heat_included], ["hydro", p.hydro_included], ["water", p.water_included], ["internet", p.internet_included], ["cable", p.cable_included]] as [string, Bool][]);
  const yes = inc.filter(([, v]) => v === true).map(([k]) => k);
  const no = inc.slice(0, 3).filter(([, v]) => v === false).map(([k]) => k);
  if (yes.length || no.length) {
    add("utilities", [yes.length ? `Included in the rent: ${yes.join(", ")}.` : "", no.length ? `Tenant pays: ${no.join(", ")}.` : ""].filter(Boolean).join(" "));
  }
  if (p.heating_type) add("heating", `${HEATING[p.heating_type] ?? cap(words(p.heating_type))}.`);
  if (p.ac_type || p.ac_notes) add("cooling", [p.ac_type ? `${AC[p.ac_type] ?? cap(words(p.ac_type))}.` : "", words(p.ac_notes)].filter(Boolean).join(" "));
  if (p.laundry) add("laundry", `${LAUNDRY[p.laundry] ?? cap(words(p.laundry))}.`);
  if (p.parking || (p.parking_type && p.parking_type !== "none")) {
    add("parking", `${cap(words(p.parking) || `${words(p.parking_type)} parking`)}${p.parking_count ? ` (${p.parking_count})` : ""}.`.replace(/\.\.$/, "."));
  }
  const structure = [p.structure_type ? cap(words(p.structure_type)) : "", p.floor ? `${words(p.floor)} floor`.replace(/ level floor$/i, " level") : "", p.sqft ? `about ${p.sqft} square feet` : "", p.renovated_year ? `renovated ${p.renovated_year}` : ""].filter(Boolean);
  if (structure.length) add("structure", `${structure.join(", ")}.`);
  if (p.first_occupancy_date || p.rent_control_exempt) {
    add("tenancy:rent_control", p.rent_control_exempt ? "Marked exempt from the rent increase guideline (first lived in after Nov 15, 2018)." : `First lived in ${day(p.first_occupancy_date)}.`);
  }
  const rules = [p.smoking ? cap(words(p.smoking)) : "", p.pets_cats === true || p.pets_dogs === true ? `pets welcome (${[p.pets_cats ? "cats" : "", p.pets_dogs ? "dogs" : ""].filter(Boolean).join(", ")})` : "", words(p.pets_notes)].filter(Boolean);
  if (rules.length) add("rules", `${rules.join(". ")}.`.replace(/\.\.$/, "."));
  if ((p.appliances ?? []).length) add("appliance", `In the unit: ${(p.appliances ?? []).map(words).join(", ")}.`);
  if ((p.amenities ?? []).length) add("amenities", `${(p.amenities ?? []).map(words).map(cap).join(", ")}.`);
  if (p.flooring) add("structure:flooring", `Flooring: ${words(p.flooring)}.`);
  if (p.has_smart_lock) add("access:smart_lock", "Smart lock on the door.");
  if (words(p.emergency_info)) add("safety:emergency", words(p.emergency_info));
  return out;
}

function installed(year: Num, date: Str): string {
  const y = date ? Number(String(date).slice(0, 4)) : year;
  return y ? `, installed ${y}` : "";
}

function itemFacts(s: FactSnapshot, live: Map<string, FactProperty>): FactDraft[] {
  const out: FactDraft[] = [];
  const bk = (pid: Str) => (pid ? live.get(pid)?.building_key ?? null : null);
  for (const e of s.equipment) {
    if (!e.property_id || !live.has(e.property_id)) continue;
    const name = cap(words(e.equipment_type)) || "Equipment";
    const mm = [e.make, e.model].map(words).filter(Boolean).join(" ");
    const filter = e.filter_size ? ` Filter ${words(e.filter_size)}${e.filter_count && e.filter_count > 1 ? ` x${e.filter_count}` : ""}.` : "";
    out.push(draft({ propertyId: e.property_id, buildingKey: bk(e.property_id), subject: `equipment:${slug(e.equipment_type)}`, body: `${name}${mm ? `: ${mm}` : ""}${installed(e.install_year, e.install_date)}${e.location ? `, ${words(e.location)}` : ""}.${filter}`, sourceKind: "typed", sourceTable: "unit_equipment", sourceId: e.id, factKey: `r:unit_equipment:${e.id}`, observedOn: e.install_date ?? null }));
  }
  for (const d of s.detectors) {
    if (!d.property_id || !live.has(d.property_id)) continue;
    out.push(draft({ propertyId: d.property_id, buildingKey: bk(d.property_id), subject: `safety:${slug(d.detector_type)}`, body: `${cap(words(d.detector_type)) || "Detector"}${d.quantity && d.quantity > 1 ? ` x${d.quantity}` : ""}${installed(d.install_year, d.install_date)}${d.location ? `, ${words(d.location)}` : ""}${d.battery_type ? `. Battery ${words(d.battery_type)}` : ""}.`, sourceKind: "typed", sourceTable: "unit_detectors", sourceId: d.id, factKey: `r:unit_detectors:${d.id}` }));
  }
  for (const a of s.appliances) {
    if (!a.property_id || !live.has(a.property_id)) continue;
    const mm = [a.make, a.model].map(words).filter(Boolean).join(" ");
    out.push(draft({ propertyId: a.property_id, buildingKey: bk(a.property_id), subject: `appliance:${slug(a.appliance_type)}`, body: `${cap(words(a.appliance_type)) || "Appliance"}${mm ? `: ${mm}` : ""}${installed(a.install_year, a.purchase_date)}${a.warranty_months ? `, ${a.warranty_months} month warranty` : ""}.`, sourceKind: "typed", sourceTable: "unit_appliances", sourceId: a.id, factKey: `r:unit_appliances:${a.id}` }));
  }
  for (const st of s.seasonalSteps) {
    if (!st.property_id || !live.has(st.property_id) || !words(st.steps)) continue;
    out.push(draft({ propertyId: st.property_id, buildingKey: bk(st.property_id), subject: `seasonal:${slug((st.event_key ?? "").replace("leasing.seasonal_", ""))}`, body: `${SEASONAL[st.event_key ?? ""] ?? "Seasonal step"}: ${words(st.steps)}`, sourceKind: "typed", sourceTable: "property_seasonal_steps", sourceId: st.id, factKey: `r:property_seasonal_steps:${st.id}` }));
  }
  return out;
}

function buildingFacts(s: FactSnapshot, liveBuildings: Set<string>): FactDraft[] {
  const out: FactDraft[] = [];
  const tradeName = new Map(s.trades.map((t) => [t.id, words(t.name)]));
  for (const n of s.buildingNotes) {
    if (!n.building_key || !liveBuildings.has(n.building_key) || !words(n.body)) continue;
    // Gate J: building notes often hold a lockbox or door code, so only the landlord sees them here.
    out.push(draft({ buildingKey: n.building_key, subject: `other:${slug(n.label)}`, body: `${words(n.label) ? `${cap(words(n.label))}: ` : ""}${words(n.body)}`, sourceKind: "typed", sourceTable: "building_notes", sourceId: n.id, factKey: `r:building_notes:${n.id}`, audience: "landlord" }));
  }
  for (const c of s.coveragePlans) {
    if (!c.building_key || !liveBuildings.has(c.building_key)) continue;
    // Never the account or claim number: those stay on the plan itself.
    out.push(draft({ buildingKey: c.building_key, subject: "coverage", body: `Plan with ${words(c.provider) || "a provider"}${words(c.covers) ? ` covering ${words(c.covers)}` : ""}${c.renewal_on ? `. Renews ${day(c.renewal_on)}` : ""}.`, sourceKind: "typed", sourceTable: "coverage_plans", sourceId: c.id, factKey: `r:coverage_plans:${c.id}` }));
  }
  for (const v of s.serviceVisits) {
    if (!v.building_key || !liveBuildings.has(v.building_key) || v.active === false) continue;
    const who = v.trade_contact_id ? tradeName.get(v.trade_contact_id) : null;
    out.push(draft({ buildingKey: v.building_key, subject: "service", body: `Yearly visit: ${words(v.label) || "service"}${v.due_month ? `, each ${MONTHS[v.due_month - 1]}` : ""}${who ? `, by ${who}` : ""}.`, sourceKind: "typed", sourceTable: "service_visits", sourceId: v.id, factKey: `r:service_visits:${v.id}` }));
  }
  return out;
}

const REPAIR_SUBJECT: Record<string, string> = { plumbing: "plumbing", electrical: "electrical", hvac: "heating", appliance: "appliance", doors_locks: "access", structural: "structure" };

/** "Plumbing: 3 requests or jobs since Mar 2026, last Nov 12, 2026. $1,240 spent." One line per unit and kind. Pure. */
export function repairFacts(s: FactSnapshot, live: Map<string, FactProperty>): FactDraft[] {
  type Agg = { propertyId: string | null; buildingKey: string | null; category: string; n: number; first: string; last: string; cents: number; trades: Map<string, { n: number; last: string }> };
  const aggs = new Map<string, Agg>();
  const touch = (propertyId: Str, buildingKey: Str, category: Str, when: Str, cents: Num, tradeId: Str) => {
    const cat = (category ?? "").trim() || "general";
    if (cat === "noise" || cat === "not_repair") return;
    const pid = propertyId && live.has(propertyId) ? propertyId : null;
    const bkey = pid ? live.get(pid)?.building_key ?? null : buildingKey ?? null;
    if (!pid && !bkey) return;
    const k = `${scopeKey(pid, bkey)}:${cat}`;
    const d = (when ?? "").slice(0, 10);
    const a = aggs.get(k) ?? { propertyId: pid, buildingKey: bkey, category: cat, n: 0, first: d, last: d, cents: 0, trades: new Map() };
    a.n++;
    if (d && (!a.first || d < a.first)) a.first = d;
    if (d && d > a.last) a.last = d;
    a.cents += Math.max(0, cents ?? 0);
    if (tradeId) {
      const t = a.trades.get(tradeId) ?? { n: 0, last: "" };
      t.n++;
      if (d > t.last) t.last = d;
      a.trades.set(tradeId, t);
    }
    aggs.set(k, a);
  };
  for (const w of s.workOrders) {
    if ((w.status ?? "") === "cancelled") continue;
    touch(w.property_id, w.building_key, w.category, w.completed_on ?? w.reported_on, w.cost_cents, w.trade_contact_id);
  }
  // A request that became a job is counted as the job; one that did not still counts.
  for (const r of s.incidents) touch(r.property_id, null, r.category, r.submitted_at, 0, null);
  const tradeName = new Map(s.trades.map((t) => [t.id, words(t.name)]));
  const out: FactDraft[] = [];
  for (const a of aggs.values()) {
    const label = cap(words(a.category === "hvac" ? "heating and cooling" : a.category));
    const since = monthYear(a.first);
    out.push(draft({ propertyId: a.propertyId, buildingKey: a.buildingKey, subject: `repairs:${slug(a.category)}`, body: `${label}: ${a.n} ${a.n === 1 ? "request or job" : "requests or jobs"}${since ? ` since ${since}` : ""}${a.last ? `, last ${day(a.last)}` : ""}.${a.cents > 0 ? ` ${dollars(a.cents)} spent.` : ""}`, sourceKind: "work_order", sourceTable: "work_orders", factKey: `r:repairs:${scopeKey(a.propertyId, a.buildingKey)}:${slug(a.category)}`, observedOn: a.last || null, audience: "landlord" }));
    for (const [tradeId, t] of a.trades) {
      const name = tradeName.get(tradeId);
      if (!name) continue;
      out.push(draft({ propertyId: a.propertyId, buildingKey: a.buildingKey, subject: `trade:${REPAIR_SUBJECT[a.category] ?? slug(a.category)}`, body: `${name} did ${t.n === 1 ? "the last" : `${t.n}`} ${words(a.category === "hvac" ? "heating and cooling" : a.category)} ${t.n === 1 ? "job" : "jobs"} here${t.last ? `, most recently ${day(t.last)}` : ""}.`, sourceKind: "work_order", sourceTable: "trade_contacts", sourceId: tradeId, factKey: `r:trade:${scopeKey(a.propertyId, a.buildingKey)}:${tradeId}:${slug(a.category)}`, observedOn: t.last || null, audience: "landlord" }));
    }
  }
  return out;
}

function tenancyFacts(s: FactSnapshot, live: Map<string, FactProperty>): FactDraft[] {
  const out: FactDraft[] = [];
  const byProp = new Map<string, FactTenancy[]>();
  for (const t of s.tenancies) if (t.property_id && live.has(t.property_id)) byProp.set(t.property_id, [...(byProp.get(t.property_id) ?? []), t]);
  for (const [pid, list] of byProp) {
    const cur = list.filter((t) => t.status === "active").sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? ""))[0];
    if (!cur) continue;
    const bits = [cur.start_date ? `Current lease began ${monthYear(cur.start_date)}` : "A lease is active", cur.rent_cents ? `Rent ${dollars(cur.rent_cents)}` : "", cur.last_rent_increase_date ? `Last increase ${monthYear(cur.last_rent_increase_date)}` : ""].filter(Boolean);
    const past = list.filter((t) => t.status === "ended").length;
    out.push(draft({ propertyId: pid, buildingKey: live.get(pid)?.building_key ?? null, subject: "tenancy", body: `${bits.join(". ")}.${past ? ` ${past} earlier ${past === 1 ? "lease" : "leases"} on file.` : ""}`, sourceKind: "system", sourceTable: "tenancies", sourceId: cur.id, factKey: `r:tenancy:${pid}`, observedOn: cur.start_date ?? null }));
  }
  const seen = new Set<string>();
  for (const o of [...s.leasedOutcomes].sort((a, b) => (b.leased_at ?? "").localeCompare(a.leased_at ?? ""))) {
    if (!o.property_id || !live.has(o.property_id) || seen.has(o.property_id) || o.days_on_market == null) continue;
    seen.add(o.property_id);
    out.push(draft({ propertyId: o.property_id, buildingKey: live.get(o.property_id)?.building_key ?? null, subject: "leasing", body: `Last rented in ${o.days_on_market} ${o.days_on_market === 1 ? "day" : "days"}${o.asking_rent_cents ? ` at ${dollars(o.asking_rent_cents)} asking` : ""}${o.leased_at ? ` (${monthYear(o.leased_at)})` : ""}.`, sourceKind: "system", sourceTable: "leased_outcomes", factKey: `r:leasing:${o.property_id}`, observedOn: (o.leased_at ?? "").slice(0, 10) || null }));
  }
  return out;
}

/** Every rule-read fact for one account. Same input, same keys. Pure. */
export function deriveFacts(s: FactSnapshot): FactDraft[] {
  const live = new Map(s.properties.filter((p) => !p.archived_at).map((p) => [p.id, p]));
  const liveBuildings = new Set([...live.values()].map((p) => p.building_key ?? "").filter(Boolean));
  const all = [
    ...[...live.values()].flatMap(listingFacts),
    ...itemFacts(s, live),
    ...buildingFacts(s, liveBuildings),
    ...repairFacts(s, live),
    ...tenancyFacts(s, live),
  ];
  const byKey = new Map<string, FactDraft>();
  for (const f of all) if (f.body) byKey.set(f.factKey, f);
  return [...byKey.values()];
}

/** What to write and what to take away, given the rule keys already stored. Pure. */
export function diffFacts(existingRuleKeys: readonly string[], next: readonly FactDraft[]): { upsert: FactDraft[]; removeKeys: string[] } {
  const keep = new Set(next.map((f) => f.factKey));
  return { upsert: [...next], removeKeys: existingRuleKeys.filter((k) => k.startsWith("r:") && !keep.has(k)) };
}

const CATEGORY_SUBJECTS: Record<string, string[]> = {
  plumbing: ["plumbing", "repairs:plumbing", "trade:plumbing", "utilities"],
  hvac: ["heating", "cooling", "equipment", "repairs:hvac", "trade:heating", "seasonal", "utilities", "service"],
  electrical: ["electrical", "repairs:electrical", "trade:electrical", "utilities"],
  appliance: ["appliance", "repairs:appliance", "trade:appliance", "laundry"],
  doors_locks: ["access", "repairs:doors_locks", "trade:access"],
  structural: ["structure", "repairs:structural"],
  pest: ["repairs:pest", "structure"],
};

/** The facts most useful for a job of this kind first, then the rest, newest first. Pure. */
export function rankFacts<T extends { subject: string; observedOn: string | null }>(facts: readonly T[], ctx: { category?: string | null; limit: number }): T[] {
  const want = CATEGORY_SUBJECTS[ctx.category ?? ""] ?? [];
  const score = (f: T) => {
    const i = want.findIndex((w) => f.subject === w || f.subject.startsWith(`${w}:`) || (w.includes(":") ? false : f.subject.split(":")[0] === w));
    if (i >= 0) return i;
    // S882e: what this kind of work has cost here comes right after the facts about it.
    if (ctx.category && f.subject === `money:${ctx.category}`) return want.length;
    const head = f.subject.split(":")[0];
    return head === "other" || head === "coverage" ? 50 : 100;
  };
  return [...facts].sort((a, b) => score(a) - score(b) || (b.observedOn ?? "").localeCompare(a.observedOn ?? "") || a.subject.localeCompare(b.subject)).slice(0, ctx.limit);
}

/** Where a fact came from, in a few words, for the chip beside it. Pure. */
export function factChip(f: { sourceKind: string; readBy: string; confirmedAt: string | null; sourceTable?: string | null }): string {
  if (f.readBy === "ai") return f.confirmedAt ? "Read by AI, you confirmed" : "Read by AI, not confirmed";
  switch (f.sourceKind) {
    case "listing":
      return "From your ad";
    case "lease":
      return "From the lease";
    case "work_order":
    case "repair_request":
      return "From your repairs";
    case "invoice":
      return "From an invoice";
    case "tenant_text":
      return "Tenant said";
    case "trade_message":
      return "Trade said";
    case "email":
      return "From an email";
    case "system":
      return f.sourceTable === "leased_outcomes" ? "From your leasing" : "From your records";
    default:
      return "You typed";
  }
}

/**
 * S881v: a fact a person types in the "worth remembering" box. Cleaned to one
 * line, 3 to 300 characters, or null when there is nothing to keep. Pure.
 */
export function typedFactBody(raw: unknown): string | null {
  const t = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return t.length >= 3 ? t : null;
}

/** S882e: the small text helpers above, shared with lib/property-facts-spend. */
export const factText = { words, cap, clip, dollars, monthYear, day, slug, scopeKey, draft };
