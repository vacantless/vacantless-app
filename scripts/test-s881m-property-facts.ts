// S881m: property memory, rule half. Run: npx tsx scripts/test-s881m-property-facts.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FACT_SUBJECTS, defaultAudience, deriveFacts, diffFacts, factChip, listingFacts, rankFacts, type FactProperty, type FactSnapshot } from "../lib/property-facts";

const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const BK = "12 elm st, toronto, on";
const unit = (over: Partial<FactProperty>): FactProperty => ({
  id: P1, address: "12 Elm St, Unit 1, Toronto, ON", building_key: BK, archived_at: null,
  heat_included: null, hydro_included: null, water_included: null, heating_type: null, ac_type: null, ac_notes: null,
  laundry: null, parking: null, floor: null, sqft: null, structure_type: null, smoking: null, ...over,
});
const empty: FactSnapshot = { properties: [], equipment: [], detectors: [], appliances: [], buildingNotes: [], coveragePlans: [], serviceVisits: [], seasonalSteps: [], workOrders: [], incidents: [], trades: [], tenancies: [], leasedOutcomes: [] };

// A bare unit says nothing; an archived one is skipped.
assert.deepEqual(listingFacts(unit({})), []);
assert.deepEqual(listingFacts(unit({ heating_type: "boiler", archived_at: "2026-01-01" })), []);

const full = unit({
  heat_included: true, hydro_included: false, water_included: true, heating_type: "boiler", ac_type: "window", ac_notes: "Tenant supplies the unit.",
  laundry: "shared", parking: "1 spot included", floor: "Lower", sqft: 650, structure_type: "freehold", smoking: "non_smoking",
  pets_cats: true, appliances: ["fridge", "stove"], has_smart_lock: true, emergency_info: "Water shutoff is behind the furnace.",
});
const lf = listingFacts(full);
const by = (s: string) => lf.find((f) => f.subject === s)?.body;
assert.equal(by("utilities"), "Included in the rent: heat, water. Tenant pays: hydro.");
assert.equal(by("heating"), "Boiler heat (radiators).");
assert.equal(by("cooling"), "Window air conditioner. Tenant supplies the unit.");
assert.equal(by("laundry"), "Shared laundry.");
assert.equal(by("parking"), "1 spot included.");
assert.equal(by("structure"), "Freehold, Lower floor, about 650 square feet.");
assert.equal(by("rules"), "Non smoking. pets welcome (cats).");
assert.equal(by("appliance"), "In the unit: fridge, stove.");
assert.equal(by("safety:emergency"), "Water shutoff is behind the furnace.");
assert.ok(lf.every((f) => f.sourceKind === "listing" && f.readBy === "rule" && f.factKey === `r:listing:${P1}:${f.subject}`));
assert.ok(lf.every((f) => /^[a-z_]{2,24}(:[a-z0-9_]{1,40})?$/.test(f.subject)), "subjects fit the table's check");
assert.ok(lf.every((f) => (FACT_SUBJECTS as readonly string[]).includes(f.subject.split(":")[0])));

const snap: FactSnapshot = {
  ...empty,
  properties: [full, unit({ id: P2, address: "12 Elm St, Unit 2, Toronto, ON" })],
  equipment: [{ id: "e1", property_id: P1, equipment_type: "furnace", make: "Lennox", model: "ML180", install_year: 2009, install_date: null, location: "basement", filter_size: "16x25x1", filter_count: 2 }],
  detectors: [{ id: "d1", property_id: P1, detector_type: "smoke_co", location: "hall", install_year: 2022, install_date: null, quantity: 2, battery_type: "9V" }],
  buildingNotes: [{ id: "n1", building_key: BK, label: "heat", body: "One boiler heats both lower units. The main floor has the thermostat." }],
  coveragePlans: [{ id: "c1", building_key: BK, provider: "Enercare", covers: "boiler", renewal_on: "2027-06-01" }],
  serviceVisits: [{ id: "v1", building_key: BK, label: "Boiler service", due_month: 10, active: true, trade_contact_id: "tr1" }],
  seasonalSteps: [{ id: "s1", property_id: P1, event_key: "leasing.seasonal_water_shutoff", steps: "Close the valve by the meter, then open the outside tap." }],
  trades: [{ id: "tr1", name: "Keystone Heating", trade_type: "hvac" }],
  workOrders: [
    { id: "w1", property_id: P1, building_key: BK, category: "plumbing", status: "completed", cost_cents: 42000, reported_on: "2026-03-02", completed_on: "2026-03-05", trade_contact_id: null },
    { id: "w2", property_id: P1, building_key: BK, category: "plumbing", status: "completed", cost_cents: 82000, reported_on: "2026-11-10", completed_on: "2026-11-12", trade_contact_id: null },
    { id: "w3", property_id: P1, building_key: BK, category: "hvac", status: "completed", cost_cents: 18000, reported_on: "2026-11-20", completed_on: "2026-11-21", trade_contact_id: "tr1" },
    { id: "w4", property_id: P1, building_key: BK, category: "plumbing", status: "cancelled", cost_cents: 99900, reported_on: "2026-12-01", completed_on: null, trade_contact_id: null },
  ],
  incidents: [{ id: "i1", property_id: P1, category: "plumbing", submitted_at: "2026-12-10T14:00:00Z" }, { id: "i2", property_id: P1, category: "noise", submitted_at: "2026-12-11T14:00:00Z" }],
  tenancies: [
    { id: "t1", property_id: P1, status: "active", start_date: "2021-03-01", rent_cents: 195000, last_rent_increase_date: "2026-01-01" },
    { id: "t0", property_id: P1, status: "ended", start_date: "2018-01-01", rent_cents: 150000, last_rent_increase_date: null },
  ],
  leasedOutcomes: [{ property_id: P1, leased_at: "2021-02-10T00:00:00Z", days_on_market: 12, asking_rent_cents: 185000 }],
};
const facts = deriveFacts(snap);
const body = (key: string) => facts.find((f) => f.factKey === key)?.body;
assert.equal(body("r:unit_equipment:e1"), "Furnace: Lennox ML180, installed 2009, basement. Filter 16x25x1 x2.");
assert.equal(body("r:unit_detectors:d1"), "Smoke co x2, installed 2022, hall. Battery 9V.");
assert.equal(body("r:building_notes:n1"), "Heat: One boiler heats both lower units. The main floor has the thermostat.");
assert.equal(body("r:coverage_plans:c1"), "Plan with Enercare covering boiler. Renews Jun 1, 2027.");
assert.equal(body("r:service_visits:v1"), "Yearly visit: Boiler service, each Oct, by Keystone Heating.");
assert.equal(body("r:property_seasonal_steps:s1"), "Shutting off the outside water: Close the valve by the meter, then open the outside tap.");
// Repairs are counted per unit and kind; a cancelled job and a noise message are not repairs.
assert.equal(body(`r:repairs:${P1}:plumbing`), "Plumbing: 3 requests or jobs since Mar 2026, last Dec 10, 2026. $1,240 spent.");
assert.equal(body(`r:repairs:${P1}:hvac`), "Heating and cooling: 1 request or job since Nov 2026, last Nov 21, 2026. $180 spent.");
assert.equal(body(`r:trade:${P1}:tr1:hvac`), "Keystone Heating did the last heating and cooling job here, most recently Nov 21, 2026.");
assert.ok(!facts.some((f) => f.factKey.includes(":noise")));
// The lease line carries no name.
assert.equal(body(`r:tenancy:${P1}`), "Current lease began Mar 2021. Rent $1,950. Last increase Jan 2026. 1 earlier lease on file.");
assert.equal(body(`r:leasing:${P1}`), "Last rented in 12 days at $1,850 asking (Feb 2021).");
// Same input, same keys; all keys fit; every body fits the table.
assert.deepEqual(deriveFacts(snap).map((f) => f.factKey).sort(), facts.map((f) => f.factKey).sort());
assert.equal(new Set(facts.map((f) => f.factKey)).size, facts.length);
assert.ok(facts.every((f) => f.factKey.length <= 240 && f.body.length >= 1 && f.body.length <= 500));
// A very long note is cut to fit.
assert.ok(deriveFacts({ ...snap, buildingNotes: [{ id: "n9", building_key: BK, label: "x", body: "a ".repeat(600) }] }).find((f) => f.factKey === "r:building_notes:n9")!.body.length <= 500);
// Rows for an archived or unknown unit are left out.
assert.ok(!deriveFacts({ ...snap, equipment: [{ ...snap.equipment[0], property_id: "zzz" }] }).some((f) => f.factKey === "r:unit_equipment:e1"));

// Who may see what.
assert.equal(defaultAudience("utilities"), "tenant");
assert.equal(defaultAudience("equipment:furnace"), "trade");
assert.equal(defaultAudience("tenancy"), "landlord");
assert.equal(facts.find((f) => f.factKey === "r:coverage_plans:c1")!.audience, "landlord");
// Gate J: building notes can hold a door or lockbox code, so they stay with the landlord.
assert.equal(facts.find((f) => f.factKey === "r:building_notes:n1")!.audience, "landlord");

// The sweep takes away rule rows that are no longer produced, and never an AI or typed row.
const d = diffFacts(["r:unit_equipment:gone", "a:email:abc:123", "r:unit_equipment:e1"], facts);
assert.deepEqual(d.removeKeys, ["r:unit_equipment:gone"]);
assert.equal(d.upsert.length, facts.length);

// For a heating job the heating facts come first.
const top = rankFacts(facts, { category: "hvac", limit: 5 }).map((f) => f.subject.split(":")[0]);
assert.equal(top[0], "heating");
assert.ok(top.includes("equipment") && top.includes("cooling"));
assert.equal(rankFacts(facts, { category: "plumbing", limit: 1 })[0].subject, "repairs:plumbing");
assert.equal(rankFacts(facts, { limit: 3 }).length, 3);

assert.equal(factChip({ sourceKind: "listing", readBy: "rule", confirmedAt: "x" }), "From your ad");
assert.equal(factChip({ sourceKind: "email", readBy: "ai", confirmedAt: null }), "Read by AI, not confirmed");
assert.equal(factChip({ sourceKind: "typed", readBy: "rule", confirmedAt: "x" }), "You typed");

const mig = readFileSync("supabase/migrations/0375_property_facts.sql", "utf8");
assert.match(mig, /create unique index if not exists property_facts_key_uq\s+on public\.property_facts \(organization_id, fact_key\)/);
assert.match(mig, /organization_id in \(select public\.user_org_ids\(\)\)/);
assert.match(mig, /revoke all on public\.property_facts from anon/);
const server = readFileSync("lib/property-facts-server.ts", "utf8");
assert.match(server, /onConflict: "organization_id,fact_key"/);
assert.ok(!/dismissed_at:/.test(server.slice(server.indexOf("function toRow"), server.indexOf("export async function syncDerivedFacts"))), "a re-run never un-dismisses a row");
assert.match(server, /\.delete\(\)\s*\.eq\("organization_id", orgId\)\s*\.eq\("read_by", "rule"\)/, "only rule rows are ever removed");
assert.ok((server.match(/\.eq\("organization_id", orgId\)/g) ?? []).length >= 4, "every query carries the account");
assert.match(server, /opts\.includeUnconfirmed \|\| r\.confirmed_at != null/);
console.log("PASS test-s881m-property-facts");
