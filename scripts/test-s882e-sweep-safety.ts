// S882e (gate fixes): the sweep never brings a corrected fact back, and the
// reader refuses what it cannot check. Run: npx tsx scripts/test-s882e-sweep-safety.ts
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { syncDerivedFacts } from "../lib/property-facts-server";
import { blockedTokensFrom, carriesPersonDetail, isRealDate, normalizeFactRead, type FactReadContext } from "../lib/fact-extract";

const ORG = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const P1 = "11111111-1111-1111-1111-111111111111";
type Row = Record<string, unknown>;

// A stand-in database: real filters, real writes, and the live foreign key's behaviour
// (property_facts.superseded_by is ON DELETE SET NULL).
function fakeAdmin(tables: Record<string, Row[]>, fail: { table: string; op: string }[] = []) {
  const log: string[] = [];
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op = "select";
    let payload: Row | Row[] | null = null;
    const run = () => {
      const list = (tables[table] ??= []);
      if (fail.some((f) => f.table === table && f.op === op)) return { data: null, error: { message: `forced ${op} failure on ${table}` } };
      const hit = () => list.filter((r) => filters.every((f) => f(r)));
      if (op === "select") return { data: hit(), error: null };
      log.push(`${table}:${op}`);
      if (op === "upsert") {
        for (const row of payload as Row[]) {
          const old = list.find((r) => r.organization_id === row.organization_id && r.fact_key === row.fact_key);
          if (old) Object.assign(old, row);
          else list.push({ id: `new-${list.length}`, superseded_by: null, dismissed_at: null, ...row });
        }
      } else if (op === "update") {
        for (const r of hit()) Object.assign(r, payload);
      } else if (op === "delete") {
        const gone = new Set(hit().map((r) => r.id));
        tables[table] = list.filter((r) => !gone.has(r.id));
        for (const r of tables[table]) if (gone.has(r.superseded_by as string)) r.superseded_by = null; // ON DELETE SET NULL
      }
      return { data: null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      upsert: (p: Row[]) => ((op = "upsert"), (payload = p), q),
      update: (p: Row) => ((op = "update"), (payload = p), q),
      delete: () => ((op = "delete"), q),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      limit: () => q,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve().then(run).then(res, rej),
    };
    return q;
  };
  return { admin: { from } as unknown as SupabaseClient, tables: () => tables, log };
}

const prop = { id: P1, organization_id: ORG, address: "12 Elm St, Unit 1", building_key: "12 elm st", archived_at: null, heating_type: "boiler" };
const furnace = { id: "eq1", organization_id: ORG, property_id: P1, equipment_type: "furnace", make: "Lennox", model: "ML180", install_year: 2009, install_date: null, location: "basement", filter_size: null, filter_count: null };
const ruleRow = (id: string, key: string, body: string, over: Row = {}): Row => ({ id, organization_id: ORG, property_id: P1, fact_key: key, body, read_by: "rule", confirmed_at: "2026-12-01T00:00:00Z", superseded_by: null, dismissed_at: null, updated_at: "2026-12-01T00:00:00Z", ...over });
const live = (rows: Row[]) => rows.filter((r) => !r.superseded_by && !r.dismissed_at).map((r) => r.id).sort();

async function main() {
  // --- B1a: a failed read writes nothing, removes nothing, and says so -------------------------
  {
    const facts = [ruleRow("f1", `r:listing:${P1}:heating`, "Boiler heat (radiators)."), ruleRow("f2", "r:unit_equipment:eq1", "Furnace: Lennox ML180, installed 2009, basement.")];
    for (const table of ["unit_equipment", "properties", "expenses", "tenants", "work_orders"]) {
      const db = fakeAdmin({ properties: [prop], unit_equipment: [furnace], property_facts: facts.map((f) => ({ ...f })) }, [{ table, op: "select" }]);
      const r = await syncDerivedFacts(db.admin, ORG);
      assert.equal(r.ok, false, `a failed read of ${table} is not a success`);
      assert.deepEqual([r.upserted, r.removed], [0, 0]);
      assert.deepEqual(db.log, [], `nothing is written when ${table} cannot be read`);
      assert.equal(db.tables().property_facts.length, 2);
    }
    // The same data with every read working: the two rows are simply kept.
    const ok = fakeAdmin({ properties: [prop], unit_equipment: [furnace], property_facts: facts.map((f) => ({ ...f })) });
    const r = await syncDerivedFacts(ok.admin, ORG);
    assert.equal(r.ok, true);
    assert.equal(r.removed, 0);
    assert.deepEqual(live(ok.tables().property_facts), ["f1", "f2"]);
  }

  // --- B1b: a corrected rule fact never comes back --------------------------------------------
  // The landlord fixed the furnace line: f2 is replaced by the person fact p1.
  {
    const start = (): Row[] => [
      ruleRow("f2", "r:unit_equipment:eq1", "Furnace: Lennox ML180, installed 2009, basement.", { superseded_by: "p1", updated_at: "2026-12-03T15:00:00Z" }),
      { id: "p1", organization_id: ORG, property_id: P1, fact_key: "p:1", body: "Furnace: Carrier, installed 2019.", read_by: "person", confirmed_at: "2026-12-03T15:00:00Z", superseded_by: null, dismissed_at: null },
    ];
    // Source still there: the replaced row is not rewritten (its correction date holds) and not made current.
    let db = fakeAdmin({ properties: [prop], unit_equipment: [furnace], property_facts: start() });
    await syncDerivedFacts(db.admin, ORG);
    let f2 = db.tables().property_facts.find((r) => r.id === "f2")!;
    assert.equal(f2.superseded_by, "p1");
    assert.equal(f2.updated_at, "2026-12-03T15:00:00Z");
    assert.equal(db.tables().property_facts.filter((r) => r.fact_key === "r:unit_equipment:eq1").length, 1);
    // Source row removed (the furnace was taken off the equipment list): the replaced row is NOT deleted...
    db = fakeAdmin({ properties: [prop], unit_equipment: [], property_facts: start() });
    await syncDerivedFacts(db.admin, ORG);
    assert.ok(db.tables().property_facts.some((r) => r.id === "f2" && r.superseded_by === "p1"), "the replaced row stays as history");
    // ...so when the source comes back (or a failed read clears), a second sweep cannot recreate it as current.
    db.tables().unit_equipment = [furnace];
    await syncDerivedFacts(db.admin, ORG);
    await syncDerivedFacts(db.admin, ORG);
    assert.deepEqual(live(db.tables().property_facts.filter((r) => r.id === "p1" || String(r.fact_key).includes("unit_equipment"))), ["p1"], "only the correction is current");
    assert.equal(db.tables().property_facts.filter((r) => r.fact_key === "r:unit_equipment:eq1").length, 1);
  }

  // --- B1c: removing a rule row the landlord KEPT does not revive the fact they dropped ---------
  // f2 (typed furnace row) was kept over a1 (an AI read). a1.superseded_by = f2. Then the furnace row is deleted.
  {
    const start = (): Row[] => [
      ruleRow("f2", "r:unit_equipment:eq1", "Furnace: Lennox ML180, installed 2009, basement."),
      { id: "a1", organization_id: ORG, property_id: P1, fact_key: "a:note:1", body: "The furnace was replaced in 2019.", read_by: "ai", confirmed_at: null, superseded_by: "f2", dismissed_at: null },
    ];
    const db = fakeAdmin({ properties: [prop], unit_equipment: [], property_facts: start() });
    const r = await syncDerivedFacts(db.admin, ORG);
    assert.equal(r.ok, true);
    assert.equal(r.removed, 1);
    const a1 = db.tables().property_facts.find((x) => x.id === "a1")!;
    assert.equal(a1.superseded_by, null, "the database cleared the pointer, as the live foreign key does");
    assert.ok(a1.dismissed_at, "so it was set aside first and cannot come back as current");
    assert.deepEqual(live(db.tables().property_facts.filter((x) => !String(x.fact_key).startsWith("r:listing:"))), [], "neither the removed row nor the dropped one is current");
    assert.ok(db.log.indexOf("property_facts:update") < db.log.indexOf("property_facts:delete"), "set aside before the delete");
    // If setting aside fails, the row is not deleted on this run.
    const stuck = fakeAdmin({ properties: [prop], unit_equipment: [], property_facts: start() }, [{ table: "property_facts", op: "update" }]);
    const r2 = await syncDerivedFacts(stuck.admin, ORG);
    assert.equal(r2.ok, false);
    assert.equal(r2.removed, 0);
    assert.ok(stuck.tables().property_facts.some((x) => x.id === "f2"));
    assert.equal(stuck.tables().property_facts.find((x) => x.id === "a1")!.superseded_by, "f2");
  }

  // --- B5: the reader refuses what cannot be checked ---------------------------------------------
  const text = "Bright lower unit. The main water shut-off is behind the furnace in the basement. Street parking only.";
  const ctx: FactReadContext = { text, sourceKind: "listing", sourceRef: `properties:${P1}:description`, units: [{ id: P1, label: "12 Elm St" }], trades: [], blockedTokens: blockedTokensFrom(["Li Wu", "An Do"]), defaultPropertyId: P1, defaultBuildingKey: null };
  const read = (fact: Row, c: FactReadContext = ctx) => normalizeFactRead({ facts: [{ subject: "plumbing", item: "shut-off", body: "The main water shut-off is behind the furnace.", confidence: 80, ...fact }] }, c);
  assert.equal(read({ quote: "The main water shut-off is behind the furnace" }).length, 1);
  assert.equal(read({ quote: "the" }).length, 0, "the quote \"the\" proves nothing");
  assert.equal(read({ quote: "the furnace" }).length, 0, "two words");
  assert.equal(read({ quote: "is in the" }).length, 0, "three words but under 12 characters");
  assert.equal(read({ quote: "behind the furnace" }).length, 1, "three words and 12 characters or more");
  assert.equal(read({ quote: `${text} ${text}`.slice(0, 170) }).length, 0, "over 160 characters is refused, not cut");
  // Dates: only a real calendar day is kept; a bad one is dropped and the fact survives.
  assert.ok(isRealDate("2026-12-21") && isRealDate("2028-02-29"));
  for (const bad of ["2026-13-45", "2026-02-30", "2027-02-29", "2026-00-10", "0000-01-01", "26-12-21"]) assert.equal(isRealDate(bad), false, bad);
  assert.equal(read({ quote: "behind the furnace in the basement", observed_on: "2026-13-45" })[0].observedOn, null);
  assert.equal(read({ quote: "behind the furnace in the basement", observed_on: "2026-11-30" })[0].observedOn, "2026-11-30");
  // The subject of an email is never a source of quotes, and the whole body is never a quote.
  const mail: FactReadContext = { ...ctx, text: `Shut-off location confirmed today\n${text}`, quoteText: text, neverWholeText: true };
  assert.equal(read({ quote: "Shut-off location confirmed today" }, mail).length, 0);
  assert.equal(read({ quote: "behind the furnace in the basement" }, mail).length, 1);
  assert.equal(read({ quote: text }, mail).length, 0);
  // Two-letter tenant name parts are blocked when written as a name; common two-letter words are not names.
  assert.deepEqual(blockedTokensFrom(["Li Wu", "An Do"]).sort(), ["li", "wu"]);
  assert.equal(carriesPersonDetail("Li said the tap drips.", ["li", "wu"]), true);
  assert.equal(carriesPersonDetail("Ask WU about the key.", ["li", "wu"]), true);
  assert.equal(carriesPersonDetail("The line to the meter is copper.", ["li", "wu"]), false);
  assert.equal(carriesPersonDetail("The light is on a timer.", ["li", "wu"]), false, "part of a longer word is not the name");
  assert.equal(carriesPersonDetail("E-TRANSFER LI WU", ["li", "wu"], { anyCase: true }), true);
  assert.equal(read({ body: "Li says the shut-off is behind the furnace.", quote: "behind the furnace in the basement" }).length, 0);
  console.log("PASS test-s882e-sweep-safety");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
