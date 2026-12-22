// S882e: property memory, facts that disagree, stale facts, and the gate for
// text that goes out. Run: npx tsx scripts/test-s882e-fact-conflicts.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { claimsOf, correctedLine, factDate, factTier, factsPromptText, findConflicts, outboundFacts, staleFacts, suggestKeep, topicOf, type KnownFact } from "../lib/property-facts-conflicts";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const BK = "12 elm st, toronto, on";
let n = 0;
const fact = (over: Partial<KnownFact>): KnownFact => ({
  id: `f${String(++n).padStart(3, "0")}`, propertyId: P1, buildingKey: BK, subject: "heating", body: "x", sourceKind: "typed", readBy: "rule",
  observedOn: null, confirmedAt: "2026-12-01T00:00:00Z", audience: "trade", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", supersededBy: null, dismissedAt: null, ...over,
});

// What a fact is about.
assert.equal(topicOf("equipment:furnace"), "furnace");
assert.equal(topicOf("heating:furnace"), "furnace");
assert.equal(topicOf("heating"), "heating");
assert.equal(topicOf("money:plumbing"), null);
assert.equal(topicOf("repairs:plumbing"), null);
assert.equal(topicOf("other:note"), null);
assert.deepEqual([...claimsOf("furnace", "Furnace: Lennox ML180, installed 2009, basement.").years], [2009]);
assert.deepEqual([...claimsOf("furnace", "Serial 2019884, filter 16x25x1.").years], [], "a number that is not an install year is not a claim");
assert.deepEqual([...claimsOf("heating", "Boiler heat with radiators.").types], ["boiler"]);
assert.deepEqual([...claimsOf("cooling", "No air conditioning. A window unit is allowed.").types], ["none"]);
assert.equal(claimsOf("utilities", "Included in the rent: heat, water. Tenant pays: hydro.").pays.get("hydro"), "tenant");
assert.equal(claimsOf("utilities", "Included in the rent: heat, water. Tenant pays: hydro.").pays.get("heat"), "landlord");

// 1. Two furnace install years: the typed equipment row against an AI read of a trade's email.
const ruleFurnace = fact({ subject: "equipment:furnace", body: "Furnace: Lennox ML180, installed 2009, basement.", observedOn: null });
const aiFurnace = fact({ subject: "heating:furnace", body: "The furnace was replaced in 2019.", sourceKind: "trade_message", readBy: "ai", confirmedAt: null, observedOn: "2026-12-10", audience: "landlord" });
// 2. A typed fact against a rule-read one from the ad.
const adHeat = fact({ subject: "heating", body: "Boiler heat (radiators).", sourceKind: "listing" });
const typedHeat = fact({ subject: "heating", body: "Forced air furnace, new in 2021.", readBy: "person", observedOn: "2026-12-03" });
// 3. Who pays: the ad against a confirmed lease read.
const adUtil = fact({ subject: "utilities", body: "Included in the rent: heat, water. Tenant pays: hydro.", sourceKind: "listing", audience: "tenant" });
const leaseUtil = fact({ subject: "utilities", body: "Tenant pays heat and hydro.", sourceKind: "lease", readBy: "ai", confirmedAt: "2026-12-05T00:00:00Z", audience: "landlord" });
// Not conflicts: the same year twice; another rental; a building fact against a unit fact; a replaced fact; counts.
const sameYear = fact({ subject: "equipment:water_heater", body: "Water heater installed 2015." });
const sameYear2 = fact({ subject: "plumbing:water_heater", body: "Rental water heater, installed 2015 by the gas company.", readBy: "person" });
const otherUnit = fact({ propertyId: P2, subject: "heating", body: "Electric baseboard heat." });
const buildingHeat = fact({ propertyId: null, subject: "heating", body: "Heat pump for the common hall." });
const oldHeat = fact({ subject: "heating", body: "Radiant heat.", supersededBy: "f999" });
const setAside = fact({ subject: "heating", body: "Heat pump.", dismissedAt: "2026-12-02T00:00:00Z" });
const repairs = fact({ subject: "repairs:hvac", body: "Heating and cooling: 2 requests or jobs since Mar 2026, last Nov 21, 2026." });
const all = [ruleFurnace, aiFurnace, adHeat, typedHeat, adUtil, leaseUtil, sameYear, sameYear2, otherUnit, buildingHeat, oldHeat, setAside, repairs];

const conflicts = findConflicts(all);
assert.equal(conflicts.length, 3, conflicts.map((c) => `${c.topic}:${c.a.id}/${c.b.id}`).join(" "));
const byTopic = (t: string) => conflicts.find((c) => c.topic === t)!;
assert.equal(byTopic("furnace").kind, "year");
assert.deepEqual([byTopic("furnace").a.id, byTopic("furnace").b.id].sort(), [ruleFurnace.id, aiFurnace.id].sort());
assert.equal(byTopic("heating").kind, "type");
assert.equal(byTopic("utilities").kind, "who_pays");
assert.deepEqual(findConflicts([...all].reverse()).map((c) => `${c.a.id}/${c.b.id}`), conflicts.map((c) => `${c.a.id}/${c.b.id}`), "same input, same order");

// Which side is offered first.
assert.equal(factTier(typedHeat), 3);
assert.equal(factTier(leaseUtil), 3);
assert.equal(factTier(adHeat), 2);
assert.equal(factTier(aiFurnace), 1);
// The record beats an AI read nobody confirmed, even though the AI read is newer.
assert.equal(byTopic("furnace").suggestedId, ruleFurnace.id);
assert.equal(byTopic("furnace").why, "The other one was read by AI.");
// Confirmed by a person beats the ad.
assert.equal(byTopic("heating").suggestedId, typedHeat.id);
assert.equal(byTopic("utilities").suggestedId, leaseUtil.id);
assert.equal(byTopic("utilities").why, "You confirmed this one.");
// Newer beats older inside the same level.
const r1 = fact({ subject: "equipment:boiler", body: "Boiler installed 2001.", observedOn: "2020-01-01" });
const r2 = fact({ subject: "equipment:boiler", body: "Boiler installed 2018.", observedOn: "2024-06-01" });
assert.deepEqual(suggestKeep(r1, r2), { id: r2.id, why: "This one is newer." });
assert.equal(suggestKeep({ ...r1, observedOn: null }, r2), null);
// Two person-confirmed facts are never ranked, whichever is newer.
const p1 = fact({ subject: "equipment:boiler", body: "Boiler installed 2001.", readBy: "person", observedOn: "2020-01-01" });
const p2 = fact({ subject: "equipment:boiler", body: "Boiler installed 2018.", readBy: "ai", confirmedAt: "2026-12-01T00:00:00Z", observedOn: "2026-06-01" });
assert.equal(suggestKeep(p1, p2), null);
const pair = findConflicts([p1, p2]);
assert.equal(pair.length, 1);
assert.equal(pair[0].suggestedId, null);
assert.equal(pair[0].why, null);

// B3: two real things are not a disagreement. Two fridges (2012, 2020), two air conditioners,
// and the owner's triplex with two furnaces must never show "These two disagree".
const item = (table: string, subject: string, body: string) => fact({ subject, body, sourceTable: table });
assert.deepEqual(findConflicts([item("unit_appliances", "appliance:fridge", "Fridge: Whirlpool, installed 2012."), item("unit_appliances", "appliance:fridge", "Fridge: LG, installed 2020.")]), []);
assert.deepEqual(findConflicts([item("unit_equipment", "equipment:air_conditioner", "Air conditioner, installed 2015, upper floor."), item("unit_equipment", "equipment:air_conditioner", "Air conditioner, installed 2021, main floor.")]), []);
const upperFurnace = item("unit_equipment", "equipment:furnace", "Furnace: Lennox, installed 2009, serves the upper unit.");
const lowerFurnace = item("unit_equipment", "equipment:furnace", "Furnace: Carrier, installed 2017, serves main and lower.");
assert.deepEqual(findConflicts([upperFurnace, lowerFurnace]), []);
// With two furnaces on file, a year said about "the furnace" cannot be pinned on either one: no disagreement.
const heardFurnace = fact({ subject: "heating:furnace", body: "The furnace was replaced in 2019.", sourceKind: "trade_message", readBy: "ai", confirmedAt: null });
assert.deepEqual(findConflicts([upperFurnace, lowerFurnace, heardFurnace]), []);
// With one furnace on file it still is one (the first case above), and two typed notes can still disagree.
assert.equal(findConflicts([upperFurnace, heardFurnace]).length, 1);
assert.equal(findConflicts([fact({ subject: "equipment:furnace", body: "Furnace installed 2009.", readBy: "person" }), fact({ subject: "equipment:furnace", body: "Furnace installed 2017.", readBy: "person" })]).length, 1);

// Resolution: the landlord keeps one, the other is marked replaced. The disagreement is gone
// and the replaced fact still reads as history.
const resolved = all.map((f) => (f.id === aiFurnace.id ? { ...f, supersededBy: ruleFurnace.id, updatedAt: "2026-12-03T15:00:00Z" } : f));
assert.equal(findConflicts(resolved).length, 2);
assert.ok(!findConflicts(resolved).some((c) => c.topic === "furnace"));
assert.equal(correctedLine(resolved.find((f) => f.id === aiFurnace.id)!), "You corrected this on Dec 3, 2026.");
assert.equal(correctedLine(ruleFurnace), null);
// Late evening in Toronto is still that day, not the next.
assert.equal(correctedLine({ supersededBy: "x", updatedAt: "2026-12-04T03:30:00Z" }), "You corrected this on Dec 3, 2026.");
assert.equal(factDate({ observedOn: "2026-12-03", createdAt: null }), "Dec 3, 2026");

// Stale by rule.
const stale = staleFacts(
  [
    fact({ id: "s1", readBy: "ai", confirmedAt: null, createdAt: "2026-09-01T00:00:00Z" }),
    fact({ id: "s2", readBy: "ai", confirmedAt: null, createdAt: "2026-12-01T00:00:00Z" }),
    fact({ id: "s3", readBy: "ai", confirmedAt: "2025-01-01T00:00:00Z", sourceKind: "trade_message", observedOn: "2024-06-01" }),
    fact({ id: "s4", readBy: "person", sourceKind: "typed", observedOn: "2019-01-01" }),
    fact({ id: "s5", readBy: "rule", sourceKind: "listing", observedOn: "2019-01-01" }),
    fact({ id: "s6", readBy: "ai", confirmedAt: null, createdAt: "2026-01-01T00:00:00Z", dismissedAt: "2026-02-01T00:00:00Z" }),
  ],
  "2026-12-21",
);
assert.deepEqual(stale.map((s) => s.fact.id), ["s1", "s3"]);
assert.equal(stale[0].why, "Nobody has confirmed this in two months.");

// THE PIN: nothing unconfirmed, replaced, set aside or in an open disagreement
// can reach text that goes out, and a reader never sees more than they may.
const out = outboundFacts(all, "landlord");
const outIds = new Set(out.map((f) => f.id));
assert.ok(!outIds.has(aiFurnace.id), "an unconfirmed AI read never goes out");
assert.ok(!outIds.has(oldHeat.id), "a replaced fact never goes out");
assert.ok(!outIds.has(setAside.id), "a fact set aside never goes out");
// An unconfirmed AI read never silences a confirmed fact: the typed furnace row still goes out.
assert.ok(outIds.has(ruleFurnace.id), "a confirmed fact is not held back by an unconfirmed one");
assert.deepEqual(outboundFacts([ruleFurnace, aiFurnace], "trade").map((f) => f.id), [ruleFurnace.id]);
// Two CONFIRMED facts that disagree: neither goes out until the landlord settles it.
for (const c of conflicts.filter((x) => x.a.confirmedAt && x.b.confirmedAt)) assert.ok(!outIds.has(c.a.id) && !outIds.has(c.b.id), "neither side of an open disagreement goes out");
assert.ok(!outIds.has(adHeat.id) && !outIds.has(typedHeat.id) && !outIds.has(adUtil.id) && !outIds.has(leaseUtil.id));
assert.ok(outIds.has(sameYear.id) && outIds.has(repairs.id));
assert.ok(out.every((f) => f.confirmedAt && !f.supersededBy && !f.dismissedAt));
const text = factsPromptText(all, "landlord", 50);
assert.ok(!text.includes("replaced in 2019") && !text.includes("Radiant heat") && !text.includes("Heat pump."));
assert.ok(text.includes("Water heater installed 2015."));
// Once the landlord settles it, the kept side may go out and the replaced side still may not.
const settledText = factsPromptText(resolved, "trade", 50);
assert.ok(settledText.includes("installed 2009") && !settledText.includes("replaced in 2019"));
// A trade never gets a landlord-only fact; a tenant never gets a trade one.
const landlordOnly = fact({ subject: "other:note", body: "Lockbox is behind the meter.", readBy: "person", audience: "landlord" });
const forTenant = fact({ subject: "parking", body: "One spot in the lane.", sourceKind: "listing", audience: "tenant" });
const mixed = [landlordOnly, forTenant, sameYear];
assert.deepEqual(outboundFacts(mixed, "trade").map((f) => f.id).sort(), [forTenant.id, sameYear.id].sort());
assert.deepEqual(outboundFacts(mixed, "tenant").map((f) => f.id), [forTenant.id]);
assert.ok(!factsPromptText(mixed, "trade").includes("Lockbox"));
assert.equal(factsPromptText([aiFurnace], "landlord"), "");

// Words the landlord reads.
for (const s of ["You confirmed this one.", "The other one was read by AI.", "This one is from your records.", "This one is newer.", "Nobody has confirmed this in two months.", "This is more than two years old. Check it still holds.", "You corrected this on Dec 3, 2026."]) {
  assert.deepEqual(checkPlainLanguage(s).map((x) => x.rule), [], s);
}

// The reader used by every page never returns a replaced or set-aside row, and unconfirmed only when asked.
const server = readFileSync("lib/property-facts-server.ts", "utf8");
const reader = server.slice(server.indexOf("export async function loadFactsFor"), server.indexOf("export function factsForUnit"));
assert.match(reader, /\.is\("dismissed_at", null\)\.is\("superseded_by", null\)/);
assert.match(reader, /opts\.includeUnconfirmed \|\| r\.confirmed_at != null/);
assert.match(reader, /\.in\("audience", AUDIENCE_SEES\[opts\.audience\]\)/);
// The sweep leaves a replaced rule row alone.
assert.match(server, /const upsert = diff\.upsert\.filter\(\(f\) => !replaced\.has\(f\.factKey\)\)/);
// No page that sends something asks for unconfirmed facts: only the landlord's own rental page does.
const asks = ["app", "lib", "components"].flatMap((dir) => grep(dir, /includeUnconfirmed:\s*true/));
assert.deepEqual(asks.sort(), ["app/dashboard/properties/[id]/page.tsx"], `includeUnconfirmed: true is used in: ${asks.join(", ")}`);
function grep(dir: string, re: RegExp): string[] {
  const { readdirSync } = require("node:fs") as typeof import("node:fs");
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...grep(p, re));
    else if (/\.tsx?$/.test(e.name) && re.test(readFileSync(p, "utf8"))) out.push(p);
  }
  return out;
}
// The screen: its words are plain, and the two new actions are scoped and checked.
const ui = readFileSync("components/what-we-know.tsx", "utf8");
for (const s of ["These two disagree about the furnace.", "Keep the one that is right. The other moves to earlier versions.", "Keep this one", "Save the fix", "Earlier versions", "Two facts disagree", "Replaced."]) {
  assert.deepEqual(checkPlainLanguage(s).map((x) => x.rule), [], s);
}
for (const s of ["These two disagree about the {c.topic}.", "Keep the one that is right. The other moves to earlier versions.", "Keep this one", "Save the fix", "Earlier versions", "Two facts disagree"]) assert.ok(ui.includes(s), s);
assert.ok(!/[\u2014&]/.test(ui.replace(/&rsquo;|&ldquo;|&rdquo;|&&/g, "")), "no em dash and no ampersand in the copy");
const actions = readFileSync("app/dashboard/properties/facts-actions.ts", "utf8");
const settle = actions.slice(actions.indexOf("export async function keepOneFact"), actions.indexOf("export async function fixFact"));
const fix = actions.slice(actions.indexOf("export async function fixFact"));
for (const part of [settle, fix]) {
  assert.match(part, /requireCapability\("manage_properties"/);
  assert.equal((part.match(/\.from\("property_facts"\)/g) ?? []).length - (part.match(/\.from\("property_facts"\)\.insert/g) ?? []).length, (part.match(/\.eq\("organization_id", org\.id\)/g) ?? []).length - (part.match(/from\("tenants"\)/g) ?? []).length, "every read and update carries the account");
  assert.ok(!/\.delete\(/.test(part), "nothing is deleted");
}
assert.match(settle, /\.update\(\{ superseded_by: keepId, updated_at: nowIso \}\)/);
// A failed confirm is an error, and it happens before anything is replaced: never "settled" on a half-done save.
assert.ok(settle.indexOf("confirmed_at: nowIso") < settle.indexOf("superseded_by: keepId"), "confirm first, replace second");
assert.match(settle, /if \(keepErr \|\| \(confirmed \?\? \[\]\)\.length === 0\) \{[^}]*redirect\(back\(propertyId, "error"\)\)/);
assert.equal((settle.match(/"settled"/g) ?? []).length, 1);
// The quote is shown beside Keep, so the landlord can check a proposal against what was written.
assert.match(ui, /proposed && f\.sourceQuote \? <span[^>]*>It said: &ldquo;\{f\.sourceQuote\}&rdquo;<\/span>/);
assert.match(settle, /dropErr \|\| \(dropped \?\? \[\]\)\.length === 0/);
assert.match(fix, /read_by: "person"/);
assert.match(fix, /confirmed_at: nowIso/);
assert.match(fix, /audience: personal \? "landlord" : old\.audience/);
assert.match(fix, /if \(insErr\)/);
assert.match(fix, /\.update\(\{ superseded_by: newId, updated_at: nowIso \}\)/);
assert.match(fix, /organization_id: org\.id,/);
console.log("PASS test-s882e-fact-conflicts");
