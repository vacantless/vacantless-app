// S882e: property memory, what has been spent. Run: npx tsx scripts/test-s882e-spend-facts.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankFacts, type FactProperty, type FactSnapshot } from "../lib/property-facts";
import { comparePayees, deriveAllFacts, safePayee, spendEntries, spendFacts, type FactExpense, type SpendInput } from "../lib/property-facts-spend";
import { blockedTokensFrom } from "../lib/fact-extract";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const P9 = "99999999-9999-9999-9999-999999999999";
const BK = "12 elm st, toronto, on";
const unit = (over: Partial<FactProperty>): FactProperty => ({
  id: P1, address: "12 Elm St, Unit 1, Toronto, ON", building_key: BK, archived_at: null,
  heat_included: null, hydro_included: null, water_included: null, heating_type: null, ac_type: null, ac_notes: null,
  laundry: null, parking: null, floor: null, sqft: null, structure_type: null, smoking: null, ...over,
});
const wo = (id: string, category: string, cost: number, reported: string, done: string | null, trade: string | null, over: object = {}) => ({ id, property_id: P1, building_key: BK, category, status: "completed", cost_cents: cost, reported_on: reported, completed_on: done, trade_contact_id: trade, ...over });
const ex = (id: string, over: Partial<FactExpense>): FactExpense => ({ id, property_id: null, building_key: null, category: "maintenance", amount_cents: 0, incurred_on: null, merchant: null, ...over });

const input: SpendInput = {
  properties: [unit({}), unit({ id: P2, address: "12 Elm St, Unit 2, Toronto, ON" }), unit({ id: P9, address: "9 Old Rd", building_key: "9 old rd", archived_at: "2026-01-01" })],
  trades: [{ id: "tr1", name: "Keystone Plumbing", trade_type: "plumbing" }, { id: "tr2", name: "Rose Pereira", trade_type: "general" }],
  workOrders: [
    wo("w1", "plumbing", 42000, "2026-03-02", "2026-03-05", "tr1"),
    wo("w2", "plumbing", 62000, "2026-06-10", "2026-06-12", "tr1"),
    wo("w3", "plumbing", 20000, "2026-11-10", "2026-11-12", "tr1"),
    wo("w4", "plumbing", 99900, "2026-12-01", null, null, { status: "cancelled" }),
    wo("w5", "hvac", 18000, "2026-11-20", "2026-11-21", null),
    wo("w6", "general", 30000, "2026-10-01", "2026-10-02", "tr2"),
    wo("w7", "electrical", 0, "2026-10-01", "2026-10-02", null),
  ],
  expenses: [
    // The same bill as w3: same amount, same unit, a week later. Counted once.
    ex("e1", { property_id: P1, amount_cents: 20000, incurred_on: "2026-11-19", merchant: "KEYSTONE PLUMBING INC" }),
    // A bank line that names no rental, for a job with no trade on it: nothing ties them, so it is not folded in.
    // It is left out like any expense with no rental, so the job is still counted once.
    ex("e2", { amount_cents: 18000, incurred_on: "2026-11-25", merchant: "Northwind Heating" }),
    // Same amount as w1 but nine months later: a different bill.
    ex("e3", { property_id: P1, amount_cents: 42000, incurred_on: "2026-12-15", merchant: "Handy Co" }),
    ex("e4", { property_id: P1, category: "utilities", amount_cents: 9050, incurred_on: "2026-10-03", merchant: "Enbridge Gas" }),
    ex("e5", { property_id: P1, category: "utilities", amount_cents: 11025, incurred_on: "2026-11-03", merchant: "Enbridge Gas" }),
    ex("e6", { building_key: BK, category: "insurance", amount_cents: 140000, incurred_on: "2026-05-01", merchant: "Maple Mutual" }),
    // No rental and no building: left out and counted.
    ex("e7", { category: "mortgage", amount_cents: 250000, incurred_on: "2026-11-01", merchant: "Big Bank" }),
    ex("e8", { category: "mortgage", amount_cents: 250000, incurred_on: "2026-12-01", merchant: "Big Bank" }),
    // An archived rental is not written about.
    ex("e9", { property_id: P9, category: "utilities", amount_cents: 5000, incurred_on: "2026-11-01", merchant: "Hydro" }),
    // A refund sent to a tenant must not put the tenant's name in a fact.
    ex("e10", { property_id: P2, category: "other", amount_cents: 15000, incurred_on: "2026-09-01", merchant: "e-Transfer to John Sinopoli" }),
    ex("e11", { property_id: P1, category: "utilities", amount_cents: 0, incurred_on: "2026-11-03", merchant: "Zero" }),
  ],
  blockedTokens: blockedTokensFrom(["Rose Pereira", "John Sinopoli"]),
};

const { facts, stats } = spendFacts(input);
const body = (key: string) => facts.find((f) => f.factKey === key)?.body;

// Three plumbing jobs, the duplicated invoice counted once: 420 + 620 + 200.
assert.equal(body(`r:spend:${P1}:plumbing`), "Plumbing: 3 jobs with a cost since Mar 2026, $1,240 in total. Last Nov 12, 2026 by Keystone Plumbing.");
assert.equal(stats.mergedInvoices, 1, "e1 is folded into its job: same amount, same rental, same payee");
assert.equal(spendEntries(input).entries.filter((e) => e.category === "plumbing").reduce((s, e) => s + e.cents, 0), 124000);
assert.equal(body(`r:spend:${P1}:hvac`), "Heating and cooling: 1 job with a cost on Nov 21, 2026, $180.");
// The later bill of the same amount is its own line, under its own kind.
assert.equal(body(`r:spend:${P1}:maintenance`), "Maintenance: 1 bill on Dec 15, 2026, $420, paid to Handy Co.");
assert.equal(body(`r:spend:${P1}:utilities`), "Utilities: 2 bills since Oct 2026, $200.75 in total. Last Nov 3, 2026, paid to Enbridge Gas.");
// A building bill sits on the building.
const ins = facts.find((f) => f.subject === "money:insurance")!;
assert.equal(ins.propertyId, null);
assert.equal(ins.buildingKey, BK);
assert.equal(ins.body, "Insurance: 1 bill on May 1, 2026, $1,400, paid to Maple Mutual.");
// What one trade charged each time.
const price = facts.find((f) => f.factKey.startsWith(`r:spend:${P1}:plumbing:`))!;
assert.equal(price.body, "Keystone Plumbing: 3 paid plumbing jobs here since Mar 2026. $200 to $620 each, $1,240 in total.");
assert.equal(facts.find((f) => f.factKey.startsWith(`r:spend:${P1}:utilities:`))!.body, "Enbridge Gas: 2 utilities bills here since Oct 2026. $90.50 to $110.25 each, $200.75 in total.");
// Expenses with no rental and no building are not guessed onto one.
assert.equal(stats.skippedUnscoped, 3);
assert.equal(stats.skippedUnscopedCents, 518000);
assert.ok(!facts.some((f) => f.subject === "money:mortgage"));
// Archived rentals, cancelled jobs and zero amounts never appear.
assert.ok(!facts.some((f) => f.propertyId === P9 || /999|Zero|Hydro\b/.test(f.body)));
// No tenant name in any body: the payee is simply not named.
assert.equal(body(`r:spend:${P2}:other`), "Other costs: 1 bill on Sep 1, 2026, $150.");
assert.equal(body(`r:spend:${P1}:general`), "General: 1 job with a cost on Oct 2, 2026, $300.");
for (const f of facts) assert.ok(!/rose|pereira|john|sinopoli/i.test(f.body), f.body);
assert.equal(safePayee("Call 416-555-0199", []), null);
assert.equal(safePayee("pay@example.com", []), null);
assert.equal(safePayee("Keystone Plumbing", ["rose"]), "Keystone Plumbing");
// Shape: landlord only, rule read, subjects and keys fit the table, money in dollars, plain copy.
for (const f of facts) {
  assert.equal(f.audience, "landlord");
  assert.equal(f.readBy, "rule");
  assert.match(f.subject, /^[a-z_]{2,24}(:[a-z0-9_]{1,40})?$/);
  assert.ok(f.factKey.startsWith("r:spend:") && f.factKey.length <= 240 && f.body.length <= 500);
  assert.ok(!/cents|\d{4,}00\b/.test(f.body), f.body);
  assert.deepEqual(checkPlainLanguage(f.body).map((x) => x.rule), [], f.body);
}
assert.equal(new Set(facts.map((f) => f.factKey)).size, facts.length);
assert.deepEqual(spendFacts(input).facts.map((f) => f.factKey).sort(), facts.map((f) => f.factKey).sort());

// --- when two records are the same bill, and when they are not -----------------------
const one = (workOrders: SpendInput["workOrders"], expenses: FactExpense[]) => spendFacts({ ...input, workOrders, expenses });
const cents = (workOrders: SpendInput["workOrders"], expenses: FactExpense[]) => spendEntries({ ...input, workOrders, expenses }).entries.reduce((sum, e) => sum + e.cents, 0);
assert.equal(comparePayees("Keystone Plumbing", "KEYSTONE PLUMBING INC"), "same");
assert.equal(comparePayees("Keystone Plumbing", "THE HOME DEPOT #7012"), "differ");
assert.equal(comparePayees("Keystone Plumbing", null), "unknown");
assert.equal(comparePayees("ABC Plumbing", "XYZ Plumbing"), "differ", "a shared trade word is not a shared name");
// HST: the trade's bill for the job cost plus 13% on the same rental is the same bill; the paid amount is used.
const hst = one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { property_id: P1, amount_cents: 11300, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]);
assert.equal(hst.facts.length, 1);
assert.equal(hst.facts[0].body, "Plumbing: 1 job with a cost on Mar 5, 2026, $113 by Keystone Plumbing.");
// B2: a $100 job in Unit 1 never absorbs a $100 expense filed on Unit 2, even from the same trade.
const cross = one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { property_id: P2, amount_cents: 10000, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]);
assert.equal(cross.stats.mergedInvoices, 0);
assert.equal(cross.stats.possibleDuplicates, 0);
assert.equal(cross.facts.find((f) => f.propertyId === P2)!.body, "Maintenance: 1 bill on Mar 8, 2026, $100, paid to Keystone Plumbing.");
assert.equal(cents([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { property_id: P2, amount_cents: 10000, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]), 20000);
// B2: a Keystone job never absorbs a Home Depot bill of the same amount.
const depot = one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { property_id: P1, amount_cents: 10000, incurred_on: "2026-03-08", merchant: "THE HOME DEPOT #7012" })]);
assert.equal(depot.stats.mergedInvoices, 0);
assert.equal(depot.stats.possibleDuplicates, 0, "a different payee is a different bill, with no doubt about it");
assert.equal(depot.facts.length, 2);
// Two separate $113 visits a week apart: a job with no trade on it and a bill with nothing tying it to that job.
// They are NOT merged. Both are counted, and the bill line says it may be a job already counted.
const visits = one([wo("w1", "plumbing", 11300, "2026-03-02", "2026-03-05", null)], [ex("h1", { property_id: P1, amount_cents: 11300, incurred_on: "2026-03-12", merchant: "Pipe Co" })]);
assert.equal(visits.stats.mergedInvoices, 0);
assert.equal(visits.stats.possibleDuplicates, 1);
assert.equal(cents([wo("w1", "plumbing", 11300, "2026-03-02", "2026-03-05", null)], [ex("h1", { property_id: P1, amount_cents: 11300, incurred_on: "2026-03-12", merchant: "Pipe Co" })]), 22600);
assert.equal(visits.facts.find((f) => f.subject === "money:maintenance")!.body, "Maintenance: 1 bill on Mar 12, 2026, $113, paid to Pipe Co. 1 bill may be a job already counted.");
assert.equal(visits.facts.find((f) => f.subject === "money:plumbing")!.body, "Plumbing: 1 job with a cost on Mar 5, 2026, $113.");
// One $200 bill covering two $100 jobs in the same rental is counted once.
const twoJobs = [wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1"), wo("w2", "electrical", 10000, "2026-03-03", "2026-03-06", "tr1")];
const covering = [ex("h1", { property_id: P1, amount_cents: 20000, incurred_on: "2026-03-10", merchant: "Keystone Plumbing" })];
assert.equal(cents(twoJobs, covering), 20000);
assert.equal(one(twoJobs, covering).stats.mergedInvoices, 1);
assert.ok(!one(twoJobs, covering).facts.some((f) => f.subject === "money:maintenance"));
// The same $200 bill with HST on it (226) is still counted once, at what was paid.
assert.equal(cents(twoJobs, [ex("h1", { property_id: P1, amount_cents: 22600, incurred_on: "2026-03-10", merchant: "Keystone Plumbing" })]), 22600);
// A $200 bill from someone else does not cover Keystone's two jobs.
assert.equal(cents(twoJobs, [ex("h1", { property_id: P1, amount_cents: 20000, incurred_on: "2026-03-10", merchant: "THE HOME DEPOT #7012" })]), 40000);
// A bill that names no place is folded in only on a payee tie, and never by the tax match.
assert.equal(one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { amount_cents: 10000, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]).stats.mergedInvoices, 1);
assert.equal(one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { amount_cents: 11300, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]).stats.mergedInvoices, 0);
assert.equal(one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", null)], [ex("h1", { amount_cents: 10000, incurred_on: "2026-03-08" })]).stats.mergedInvoices, 0);
// Never across buildings.
assert.equal(one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1")], [ex("h1", { building_key: "77 other st", amount_cents: 10000, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]).stats.mergedInvoices, 0);
// One bill can settle only one job.
assert.equal(one([wo("w1", "plumbing", 10000, "2026-03-02", "2026-03-05", "tr1"), wo("w2", "plumbing", 10000, "2026-03-03", "2026-03-06", "tr1")], [ex("h1", { property_id: P1, amount_cents: 10000, incurred_on: "2026-03-08", merchant: "Keystone Plumbing" })]).facts[0].body, "Plumbing: 2 jobs with a cost since Mar 2026, $200 in total. Last Mar 6, 2026 by Keystone Plumbing.");
// A two-letter tenant name part in a bank line, in capitals, is still kept out.
assert.equal(safePayee("E-TRANSFER LI WU", blockedTokensFrom(["Li Wu"])), null);
assert.equal(safePayee("Go Green Lawn Care", blockedTokensFrom(["Go Do"])), "Go Green Lawn Care");

// With the rest of the rule facts: the repairs line stops repeating the dollars.
const empty: FactSnapshot = { properties: [], equipment: [], detectors: [], appliances: [], buildingNotes: [], coveragePlans: [], serviceVisits: [], seasonalSteps: [], workOrders: [], incidents: [], trades: [], tenancies: [], leasedOutcomes: [] };
const all = deriveAllFacts({ ...empty, properties: input.properties, workOrders: input.workOrders, trades: input.trades, expenses: input.expenses, blockedTokens: input.blockedTokens });
const allBody = (key: string) => all.facts.find((f) => f.factKey === key)?.body;
assert.equal(allBody(`r:repairs:${P1}:plumbing`), "Plumbing: 3 requests or jobs since Mar 2026, last Nov 12, 2026.");
assert.equal(allBody(`r:spend:${P1}:plumbing`), "Plumbing: 3 jobs with a cost since Mar 2026, $1,240 in total. Last Nov 12, 2026 by Keystone Plumbing.");
assert.equal(allBody(`r:repairs:${P1}:electrical`), "Electrical: 1 request or job since Oct 2026, last Oct 2, 2026.");
assert.equal(new Set(all.facts.map((f) => f.factKey)).size, all.facts.length);
// With no expenses given the function still works (a deploy before the loader changes).
assert.ok(deriveAllFacts({ ...empty, properties: input.properties, workOrders: input.workOrders, trades: input.trades }).facts.length > 0);
// For a plumbing job, what plumbing has cost comes right after the plumbing facts.
const ranked = rankFacts(all.facts.filter((f) => f.propertyId === P1), { category: "plumbing", limit: 4 }).map((f) => f.subject);
assert.ok(ranked.indexOf("money:plumbing") > ranked.indexOf("repairs:plumbing") && ranked.includes("money:plumbing"), ranked.join(","));

const server = readFileSync("lib/property-facts-server.ts", "utf8");
assert.match(server, /deriveAllFacts\(snapshot\)/);
assert.match(server, /t\("expenses", "id,property_id,building_key,category,amount_cents,incurred_on,merchant"\)/);
assert.ok(!/tenants", "name,/.test(server), "tenant names are loaded only to keep them out");
console.log("PASS test-s882e-spend-facts");
