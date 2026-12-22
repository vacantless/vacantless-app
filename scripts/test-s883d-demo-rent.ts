// S883d: the demo account's made-up rent stays current (lib/demo-rent.ts).
// Run: npx tsx scripts/test-s883d-demo-rent.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEMO_RENT_LEASES, demoRentMonths, demoRentTopUps, type DemoRentExisting } from "../lib/demo-rent";
import { demoRentRowId, ensureDemoRent } from "../lib/demo-rent-server";
import { DEMO_ORG_ID } from "../lib/demo-account";

const [A, B, C] = DEMO_RENT_LEASES.map((l) => l.tenancyId);
const pay = (tenancy_id: string, period_month: string, amount_cents: number): DemoRentExisting => ({ tenancy_id, period_month, amount_cents });

// The seed as written on 2026-12-22.
const seed: DemoRentExisting[] = [
  pay(A, "2026-11-01", 140000), pay(B, "2026-11-01", 145000), pay(C, "2026-11-01", 145000),
  pay(A, "2026-12-01", 140000), pay(B, "2026-12-01", 100000),
];

// December, as seeded: nothing to add.
assert.deepEqual(demoRentTopUps("2026-12-22", seed), []);
assert.deepEqual(demoRentTopUps("2026-12-31", seed), []);

// January 1: December is completed, January gets its story.
const jan = demoRentTopUps("2027-01-01", seed);
assert.deepEqual(jan, [
  { slot: "this", tenancy_id: A, amount_cents: 140000, period_month: "2027-01-01", paid_on: "2027-01-01" },
  { slot: "catchup", tenancy_id: B, amount_cents: 45000, period_month: "2026-12-01", paid_on: "2026-12-20" },
  { slot: "this", tenancy_id: B, amount_cents: 100000, period_month: "2027-01-01", paid_on: "2027-01-01" },
  { slot: "catchup", tenancy_id: C, amount_cents: 145000, period_month: "2026-12-01", paid_on: "2026-12-20" },
]);
assert.deepEqual(demoRentMonths("2027-01-01"), { lastMonth: "2026-12-01", thisMonth: "2027-01-01" });
assert.equal(demoRentMonths("nope"), null);
// A visitor every day for six years: no payment is ever dated after the day it
// is written, every date is a real date, and a second look the same day adds nothing.
{
  let rows: DemoRentExisting[] = [...seed];
  for (let t = Date.UTC(2026, 11, 22); t <= Date.UTC(2032, 11, 31); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const add = demoRentTopUps(day, rows);
    for (const r of add) {
      assert.ok(r.paid_on <= day, `${r.paid_on} is not after ${day}`);
      assert.equal(new Date(`${r.paid_on}T00:00:00Z`).toISOString().slice(0, 10), r.paid_on);
      assert.ok(r.amount_cents > 0);
    }
    rows = [...rows, ...add.map((r) => pay(r.tenancy_id, r.period_month, r.amount_cents))];
    assert.deepEqual(demoRentTopUps(day, rows), []);
  }
}
// A null month counts as nothing; a timestamp month is read by its date.
assert.equal(demoRentTopUps("2026-12-22", [...seed.slice(0, 4), { tenancy_id: B, period_month: "2026-12-01T00:00:00+00:00", amount_cents: 100000 }]).length, 0);
assert.equal(demoRentTopUps("2026-12-22", [...seed, { tenancy_id: C, period_month: null, amount_cents: 5 }]).length, 0);
// One fixed id per lease, month and slot, shaped as a uuid.
{
  const ids = jan.map((r) => demoRentRowId(r));
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(demoRentRowId(jan[0]), demoRentRowId({ ...jan[0] }));
}

// Running it again adds nothing.
const afterJan = [...seed, ...jan.map((r) => pay(r.tenancy_id, r.period_month, r.amount_cents))];
assert.deepEqual(demoRentTopUps("2027-01-01", afterJan), []);
assert.deepEqual(demoRentTopUps("2027-01-31", afterJan), []);

// The story each month: one paid, one part paid, one not paid; last month whole.
const sum = (rows: DemoRentExisting[], t: string, m: string) => rows.filter((p) => p.tenancy_id === t && p.period_month === m).reduce((s, p) => s + p.amount_cents, 0);
assert.equal(sum(afterJan, A, "2027-01-01"), 140000);
assert.equal(sum(afterJan, B, "2027-01-01"), 100000);
assert.equal(sum(afterJan, C, "2027-01-01"), 0);
for (const t of [A, B, C]) assert.equal(sum(afterJan, t, "2026-12-01"), t === A ? 140000 : 145000);

// A month nobody opened the demo: only this month and last month are written, never a gap month.
const mar = demoRentTopUps("2027-03-10", afterJan);
assert.ok(mar.every((r) => r.period_month === "2027-02-01" || r.period_month === "2027-03-01"));
assert.equal(mar.filter((r) => r.period_month === "2027-02-01").reduce((s, r) => s + r.amount_cents, 0), 140000 + 145000 + 145000);

// Year turn and overpayment: never a negative or zero row.
for (const r of demoRentTopUps("2028-01-05", [pay(A, "2028-01-01", 999999)])) assert.ok(r.amount_cents > 0);
assert.ok(!demoRentTopUps("2028-01-05", [pay(A, "2028-01-01", 999999)]).some((r) => r.tenancy_id === A && r.period_month === "2028-01-01"));
// A date it cannot read writes nothing. Nothing before the first month.
assert.deepEqual(demoRentTopUps("", seed), []);
assert.deepEqual(demoRentTopUps("not-a-date", seed), []);
assert.deepEqual(demoRentTopUps("2026-10-15", []), []);
assert.ok(demoRentTopUps("2026-11-15", []).every((r) => r.period_month === "2026-11-01"));

// --- the server half: pinned to the demo account, adds only what is missing, never throws ---
type Call = { table: string; op: string; filters: Record<string, unknown>; rows?: Record<string, unknown>[]; options?: unknown };
type Stored = DemoRentExisting & { id?: string; organization_id?: string };
function fake(opts: { tenancies: string[]; payments: Stored[]; fail?: "tenancies" | "rent_payments" | "insert" | "throw" | "hang" }) {
  const calls: Call[] = [];
  const store: Stored[] = opts.payments.map((p) => ({ organization_id: DEMO_ORG_ID, ...p }));
  const client = {
    from(table: string) {
      if (opts.fail === "throw") throw new Error("boom");
      const call: Call = { table, op: "select", filters: {} };
      calls.push(call);
      const q = {
        select() { return q; },
        eq(k: string, v: unknown) { call.filters[k] = v; return q; },
        in(k: string, v: unknown) { call.filters[`in:${k}`] = v; return q; },
        gte(k: string, v: unknown) { call.filters[`gte:${k}`] = v; return q; },
        lte(k: string, v: unknown) { call.filters[`lte:${k}`] = v; return q; },
        upsert(rows: Record<string, unknown>[], options: unknown) {
          call.op = "insert"; call.rows = rows; call.options = options;
          if (opts.fail === "insert") return Promise.resolve({ error: { message: "no" } });
          // ON CONFLICT (id) DO NOTHING.
          for (const r of rows) if (!store.some((s) => s.id === r.id)) store.push(r as unknown as Stored);
          return Promise.resolve({ error: null });
        },
        then(res: (v: { data: unknown; error: unknown }) => void) {
          if (opts.fail === "hang") return; // never answers
          if (opts.fail === table) return res({ data: null, error: { message: "no" } });
          if (table === "tenancies") return res({ data: opts.tenancies.map((id) => ({ id })), error: null });
          const f = call.filters;
          res({
            data: store.filter((p) =>
              p.organization_id === f.organization_id &&
              (f["in:tenancy_id"] as string[]).includes(p.tenancy_id) &&
              (p.period_month ?? "") >= (f["gte:period_month"] as string) &&
              (p.period_month ?? "") <= (f["lte:period_month"] as string)),
            error: null,
          });
        },
      };
      return q;
    },
  };
  return { client: client as never, calls, store };
}

async function main() {
  const jan1 = Date.parse("2027-01-01T15:00:00Z");
  {
    const { client, calls } = fake({ tenancies: [A, B, C], payments: seed });
    assert.equal(await ensureDemoRent(client, jan1), 4);
    for (const c of calls.filter((x) => x.op === "select")) assert.equal(c.filters.organization_id, DEMO_ORG_ID, `${c.table} read is pinned to the demo account`);
    const ins = calls.find((c) => c.op === "insert")!;
    assert.equal(ins.table, "rent_payments");
    for (const r of ins.rows as Record<string, unknown>[]) {
      assert.equal(r.organization_id, DEMO_ORG_ID);
      assert.ok([A, B, C].includes(r.tenancy_id as string));
      assert.equal(r.note, "Demo data");
      assert.equal(r.source, "manual");
    }
  }
  // Two visitors at the same moment: the month is still paid once.
  {
    const { client, store } = fake({ tenancies: [A, B, C], payments: seed });
    await Promise.all([ensureDemoRent(client, jan1), ensureDemoRent(client, jan1), ensureDemoRent(client, jan1)]);
    const total = (t: string, m: string) => store.filter((p) => p.tenancy_id === t && p.period_month === m).reduce((s2, p) => s2 + p.amount_cents, 0);
    assert.equal(total(A, "2027-01-01"), 140000);
    assert.equal(total(B, "2027-01-01"), 100000, "part paid stays part paid");
    assert.equal(total(C, "2027-01-01"), 0);
    assert.equal(total(B, "2026-12-01"), 145000);
    assert.equal(total(C, "2026-12-01"), 145000);
    assert.equal(await ensureDemoRent(client, jan1), 0, "and a later visitor adds nothing");
  }
  // Rows from other months, or another account, are not read at all.
  {
    const { client, calls } = fake({ tenancies: [A, B, C], payments: seed });
    await ensureDemoRent(client, jan1);
    const read = calls.find((c) => c.table === "rent_payments" && c.op === "select")!;
    assert.equal(read.filters["gte:period_month"], "2026-12-01");
    assert.equal(read.filters["lte:period_month"], "2027-01-01");
    const write = calls.find((c) => c.op === "insert")!;
    assert.deepEqual(write.options, { onConflict: "id", ignoreDuplicates: true }, "add-only: an existing row is never changed");
  }
  // A database that never answers: the visitor waits no longer than the limit.
  {
    const started = Date.now();
    assert.equal(await ensureDemoRent(fake({ tenancies: [A, B, C], payments: seed, fail: "hang" }).client, jan1, 60), 0);
    assert.ok(Date.now() - started < 1000);
  }
  // Toronto's date, not UTC's: 03:00 UTC on Jan 1 is still Dec 31 in Toronto.
  {
    const { client, calls } = fake({ tenancies: [A, B, C], payments: seed });
    assert.equal(await ensureDemoRent(client, Date.parse("2027-01-01T03:00:00Z")), 0);
    assert.ok(!calls.some((c) => c.op === "insert"));
  }
  // A lease that is not in the demo account is left out.
  {
    const { client, calls } = fake({ tenancies: [A], payments: seed.filter((p) => p.tenancy_id === A) });
    assert.equal(await ensureDemoRent(client, jan1), 1);
    assert.deepEqual((calls.find((c) => c.op === "insert")!.rows as { tenancy_id: string }[]).map((r) => r.tenancy_id), [A]);
  }
  // No leases, a failed read, a failed write or a throw: adds nothing and never throws.
  assert.equal(await ensureDemoRent(fake({ tenancies: [], payments: [] }).client, jan1), 0);
  assert.equal(await ensureDemoRent(fake({ tenancies: [A], payments: [], fail: "tenancies" }).client, jan1), 0);
  {
    const { client, calls } = fake({ tenancies: [A, B, C], payments: [], fail: "rent_payments" });
    assert.equal(await ensureDemoRent(client, jan1), 0);
    assert.ok(!calls.some((c) => c.op === "insert"), "a failed read never leads to a write");
  }
  assert.equal(await ensureDemoRent(fake({ tenancies: [A, B, C], payments: seed, fail: "insert" }).client, jan1), 0);
  assert.equal(await ensureDemoRent(fake({ tenancies: [A, B, C], payments: seed, fail: "throw" }).client, jan1), 0);

  // The demo sign-in calls it after the sign-in has worked, and a returning demo visitor gets it too.
  const route = readFileSync("app/demo/route.ts", "utf8");
  assert.equal((route.match(/await ensureDemoRent\(/g) ?? []).length, 2);
  assert.ok(route.indexOf("await ensureDemoRent(admin, Date.now());") > route.indexOf("if (signInError) return home;"), "after a sign-in that worked");
  assert.match(route, /if \(start === "dashboard"\) \{[\s\S]{0,260}await ensureDemoRent\(returningAdmin, Date\.now\(\)\);[\s\S]{0,120}redirect/);
  assert.ok(route.indexOf("await ensureDemoRent(") > route.indexOf("if (isPrefetch(request.headers))"), "a prefetch never writes");
  const server = readFileSync("lib/demo-rent-server.ts", "utf8");
  assert.equal((server.match(/\.from\(/g) ?? []).length, 3);
  assert.equal((server.match(/\.eq\("organization_id", DEMO_ORG_ID\)/g) ?? []).length, 2);
  assert.equal((server.match(/organization_id: DEMO_ORG_ID,/g) ?? []).length, 1);
  assert.ok(!/\.delete\(|\.insert\(|\.rpc\(/.test(server), "it only ever adds rows");
  // The one .update( is the hash that makes the row id, not a database call.
  assert.deepEqual(server.match(/\S*\.update\(/g), ['createHash("sha256").update(']);
  assert.equal((server.match(/\.upsert\(/g) ?? []).length, 1);
  assert.match(server, /\{ onConflict: "id", ignoreDuplicates: true \}/);

  console.log("test-s883d-demo-rent: ok");
}
main().catch((e) => { console.error(e); process.exit(1); });
