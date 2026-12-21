// S881s: AI proposals for property memory are checked before they are kept.
// Run: npx tsx scripts/test-s881s-fact-extract.ts
import assert from "node:assert/strict";
import { blockedTokensFrom, buildFactPrompt, carriesPersonDetail, normalizeFactRead, textHash, type FactReadContext } from "../lib/fact-extract";

const P1 = "11111111-1111-1111-1111-111111111111";
const text = "Bright lower unit. Shared boiler in the basement heats both lower units; thermostat is on the main floor. Fridge, stove and dishwasher included. Call Rose at 416-555-0199 for the key. Street parking only.";
const ctx: FactReadContext = {
  text, sourceKind: "listing", sourceRef: `properties:${P1}:description`,
  units: [{ id: P1, label: "12 Elm St, Unit 3" }], trades: [{ id: "tr1", name: "Keystone Heating", type: "hvac" }],
  blockedTokens: blockedTokensFrom(["Rose Pereira", "John Sinopoli", "Test Tenant"]), defaultPropertyId: P1, defaultBuildingKey: "12 elm st",
};
const fact = (o: Record<string, unknown>) => ({ subject: "heating", item: "boiler", body: "One boiler heats both lower units.", quote: "Shared boiler in the basement heats both lower units", property_id: P1, trade_contact_id: null, observed_on: null, confidence: 90, ...o });

const good = normalizeFactRead({ facts: [fact({})] }, ctx);
assert.equal(good.length, 1);
assert.equal(good[0].subject, "heating:boiler");
assert.equal(good[0].readBy, "ai");
assert.equal(good[0].audience, "landlord", "the model never decides who sees a fact");
assert.equal(good[0].sourceQuote, "Shared boiler in the basement heats both lower units");
assert.match(good[0].factKey, new RegExp(`^a:properties:${P1}:description:[0-9a-f]{16}$`));
// The same text read twice gives the same key, so a re-run adds nothing.
assert.equal(normalizeFactRead({ facts: [fact({})] }, ctx)[0].factKey, good[0].factKey);
// Quote matching ignores case and spacing.
assert.equal(normalizeFactRead({ facts: [fact({ quote: "shared  BOILER in the basement" })] }, ctx).length, 1);

// An invented quote is dropped.
assert.equal(normalizeFactRead({ facts: [fact({ quote: "The furnace was replaced in 2019" })] }, ctx).length, 0);
// A phone number, an email or a tenant's name is dropped, in the body or the quote.
assert.equal(normalizeFactRead({ facts: [fact({ subject: "access", item: "key", body: "Key is with a neighbour.", quote: "Call Rose at 416-555-0199 for the key" })] }, ctx).length, 0);
assert.equal(normalizeFactRead({ facts: [fact({ body: "Rose controls the thermostat." })] }, ctx).length, 0);
assert.equal(normalizeFactRead({ facts: [fact({ body: "Write to super@example.com about heat." })] }, ctx).length, 0);
// A subject off the list, or one about money or people, is dropped.
assert.equal(normalizeFactRead({ facts: [fact({ subject: "gossip" })] }, ctx).length, 0);
assert.equal(normalizeFactRead({ facts: [fact({ subject: "tenancy" })] }, ctx).length, 0);
// An id that was not on the list sent falls back to the text's own unit.
assert.equal(normalizeFactRead({ facts: [fact({ property_id: "99999999-9999-9999-9999-999999999999" })] }, ctx)[0].propertyId, P1);
assert.equal(normalizeFactRead({ facts: [fact({ property_id: null })] }, { ...ctx, defaultPropertyId: null })[0].buildingKey, "12 elm st");
// At most 8, duplicates folded, confidence clamped, rubbish ignored.
const many = Array.from({ length: 12 }, (_, i) => fact({ item: `part${i}` }));
assert.equal(normalizeFactRead({ facts: many }, ctx).length, 8);
assert.equal(normalizeFactRead({ facts: [fact({}), fact({})] }, ctx).length, 1);
assert.equal(normalizeFactRead({ facts: [fact({ confidence: 900 })] }, ctx)[0].confidence, 100);
assert.deepEqual(normalizeFactRead("nonsense", ctx), []);
assert.deepEqual(normalizeFactRead({ facts: [null, 3, {}] }, ctx), []);

assert.equal(carriesPersonDetail("Parking behind the building", ctx.blockedTokens), false);
assert.equal(carriesPersonDetail("Ask john about it", ctx.blockedTokens), true);
assert.ok(!blockedTokensFrom(["Test Tenant - Unit Main"]).includes("main"));

const prompt = buildFactPrompt({ ...ctx, text: "x".repeat(9000) });
assert.equal(JSON.parse(prompt.content).text.length, 6000);
assert.ok(!JSON.parse(prompt.content).subjects.includes("tenancy"));
assert.match(prompt.system, /quote copied exactly/);
assert.equal(textHash("a"), textHash("a"));
console.log("PASS test-s881s-fact-extract");
