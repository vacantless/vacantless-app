// S882e: lease facts, unconfirmed. Run: npx tsx scripts/test-s882e-lease-facts.ts
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { leaseFacts, saveLeaseFacts } from "../lib/property-facts-lease";
import { findConflicts, outboundFacts, type KnownFact } from "../lib/property-facts-conflicts";
import { blockedTokensFrom } from "../lib/fact-extract";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

const T = "aaaaaaaa-0000-0000-0000-000000000001";
const P = "11111111-1111-1111-1111-111111111111";
const form = { heat: "landlord", water: "landlord", electricity: "tenant", gas: "no", laundry: "yes", laundryCharge: "pay_per_use", parking: "1 outdoor space, rear lot", storage: "no", airConditioning: "no", smokingRules: null, landlordLegalName: "Private Person", noticeStreetName: "Hidden St", emailAddresses: "x@example.com", nsfChargeCents: 2000 };
const at = { tenancyId: T, propertyId: P, signedOn: "2026-11-01", blockedTokens: blockedTokensFrom(["Rosalind Pereira"]) };
const facts = leaseFacts(form, at);
const body = (s: string) => facts.find((f) => f.subject === s)?.body;
assert.equal(body("utilities"), "Landlord pays heat and water. Tenant pays electricity.");
assert.equal(body("laundry"), "Laundry on site, pay per use.");
assert.equal(body("parking"), "Parking in the lease: 1 outdoor space, rear lot.");
assert.equal(body("cooling"), "No air conditioning in the lease.");
assert.equal(facts.length, 4);
// Unconfirmed, landlord only, keyed by the tenancy, nothing private.
assert.ok(facts.every((f) => f.readBy === "ai" && f.sourceKind === "lease" && f.audience === "landlord" && f.factKey === `a:lease:${T}:${f.subject}` && f.propertyId === P && f.observedOn === "2026-11-01"));
assert.ok(!/Private|Hidden|example\.com|2000|\$/.test(JSON.stringify(facts)));
for (const f of facts) {
  assert.match(f.subject, /^[a-z_]{2,24}(:[a-z0-9_]{1,40})?$/);
  assert.deepEqual(checkPlainLanguage(f.body).map((x) => x.rule), [], f.body);
}
assert.deepEqual(leaseFacts(form, at).map((f) => f.factKey), facts.map((f) => f.factKey));
assert.deepEqual(leaseFacts(null, at), []);
assert.deepEqual(leaseFacts({}, at), []);
// Free text that names a tenant or carries a phone is not kept.
assert.equal(leaseFacts({ parking: "Spot 4, ask Rosalind" }, at).length, 0);
assert.equal(leaseFacts({ smokingRules: "Call 416-555-0101 first" }, at).length, 0);
assert.equal(leaseFacts({ smokingRules: "No smoking anywhere on the property" }, at)[0].body, "Smoking rules in the lease: No smoking anywhere on the property.");
assert.equal(leaseFacts({ parking: "none" }, at)[0].body, "No parking in the lease.");

// A lease that disagrees with the ad shows as a disagreement, and the unconfirmed lease line never goes out.
const known = (id: string, subject: string, b: string, over: Partial<KnownFact>): KnownFact => ({ id, propertyId: P, buildingKey: null, subject, body: b, sourceKind: "listing", readBy: "rule", observedOn: null, confirmedAt: "2026-12-01T00:00:00Z", audience: "tenant", ...over });
const ad = known("ad", "utilities", "Included in the rent: heat, hydro, water.", {});
const lease = known("lease", "utilities", body("utilities")!, { sourceKind: "lease", readBy: "ai", confirmedAt: null, audience: "landlord" });
const c = findConflicts([ad, lease]);
assert.equal(c.length, 1);
assert.equal(c[0].kind, "who_pays");
assert.equal(c[0].suggestedId, "ad", "the unconfirmed lease read is not offered first");
// The unconfirmed lease line never goes out, and it does not hold the confirmed ad line back.
assert.deepEqual(outboundFacts([ad, lease], "tenant").map((f) => f.id), ["ad"]);
// Once the landlord keeps the lease line, the two confirmed facts disagree and neither goes out until settled.
assert.deepEqual(outboundFacts([ad, { ...lease, confirmedAt: "2026-12-05T00:00:00Z" }], "landlord"), []);

async function main() {
  const writes: unknown[] = [];
  const admin = { from: () => ({ upsert: async (rows: unknown, opts: unknown) => (writes.push([rows, opts]), { error: null }) }) } as unknown as SupabaseClient;
  assert.deepEqual(await saveLeaseFacts(admin, "org1", facts), { ok: true, stored: 4 });
  const [rows, opts] = writes[0] as [Record<string, unknown>[], { ignoreDuplicates: boolean; onConflict: string }];
  assert.ok(rows.every((r) => r.organization_id === "org1" && r.read_by === "ai" && !("confirmed_at" in r) && r.audience === "landlord"));
  assert.deepEqual(opts, { onConflict: "organization_id,fact_key", ignoreDuplicates: true });
  const failing = { from: () => ({ upsert: async () => ({ error: { message: "no" } }) }) } as unknown as SupabaseClient;
  assert.deepEqual(await saveLeaseFacts(failing, "org1", facts), { ok: false, stored: 0 });
  assert.deepEqual(await saveLeaseFacts(failing, "org1", []), { ok: true, stored: 0 });
  console.log("PASS test-s882e-lease-facts");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
