// S881h: a tenant's reply by text is not filed as a new repair request.
// Run: npx tsx scripts/test-s881h-text-replies.ts
import assert from "node:assert/strict";
import { isAcknowledgement, routeTenantText, textedMessageReply } from "../lib/text-in-repairs";
import { fileTextedRepair } from "../lib/text-in-repairs-server";

for (const t of ["ok thanks", "Ok, thank you!", "thanks", "👍", "Sounds good", "great thanks", "got it", "perfect, see you then", "K", "ok and thanks", "Will do."]) {
  assert.equal(isAcknowledgement(t), true, t);
}
for (const t of ["the tap is leaking", "ok but the heat is still off", "thanks, also the door will not lock", "I am away until Jan 1, you can go in but call me first", "no", "can you come Tuesday instead", "ok thanks for fixing it but it broke again"]) {
  assert.equal(isAcknowledgement(t), false, t);
}

const r = (body: string, hasRecentOpenRequest = false, hasOpenJob = false) => routeTenantText({ body, hasRecentOpenRequest, hasOpenJob });
assert.equal(r("ok thanks", true, true), "ignore");
// A named repair or an emergency is always a new request, whatever is open.
assert.equal(r("the tap is leaking", true, true), "new_request");
assert.equal(r("I smell gas", true, true), "new_request");
// No repair words: it belongs to what is already open.
const away = "I am away until Jan 1, you can go in but call me first";
assert.equal(r(away, true, true), "add_to_open_request");
assert.equal(r(away, false, true), "message");
// Nothing open: filed under General, as before.
assert.equal(r(away), "new_request");
assert.equal(r("something is wrong in the hallway"), "new_request");
assert.equal(textedMessageReply("Maple Door Rentals"), "Thanks, your message went to Maple Door Rentals.");

type Row = Record<string, unknown>;
function fakeAdmin(tables: Record<string, Row[]>) {
  const calls: { rpc: [string, Record<string, unknown>][]; updates: { table: string; patch: Row }[] } = { rpc: [], updates: [] };
  function q(table: string) {
    let rows = [...(tables[table] ?? [])];
    let patch: Row | null = null;
    const b: Record<string, unknown> = {
      select() { return b; },
      eq(c: string, v: unknown) { rows = rows.filter((x) => x[c] === v); return b; },
      in(c: string, v: unknown[]) { rows = rows.filter((x) => v.includes(x[c])); return b; },
      is(c: string, v: unknown) { rows = rows.filter((x) => (x[c] ?? null) === v); return b; },
      order() { return b; },
      limit(n: number) { rows = rows.slice(0, n); return b; },
      update(p: Row) { patch = p; return b; },
      maybeSingle() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
      then(res: (v: unknown) => unknown) {
        if (patch) { for (const x of rows) Object.assign(x, patch); calls.updates.push({ table, patch }); }
        return Promise.resolve({ data: rows, error: null }).then(res);
      },
    };
    return b;
  }
  return { from: q, rpc: (name: string, args: Record<string, unknown>) => { calls.rpc.push([name, args]); return Promise.resolve({ data: { ok: true, report_id: "r9", organization_id: "o1" }, error: null }); }, calls };
}
const base = (extra: Record<string, Row[]> = {}) => ({
  tenants: [{ id: "t1", organization_id: "o1", tenancy_id: "ty1", name: "Pat", sms_opt_out: true, phone_e164: "+15195550100" }],
  tenancies: [{ id: "ty1", organization_id: "o1", status: "active", report_token: "tok", start_date: "2026-01-01", property_id: "p1" }],
  organizations: [{ id: "o1", name: "Maple Door Rentals", plan: "growth" }],
  incident_reports: [] as Row[],
  work_orders: [] as Row[],
  platform_switches: [] as Row[],
  ...extra,
});
const send = (admin: unknown, body: string) => fileTextedRepair(admin as never, { from: "+15195550100", body, ownerOrgId: "o1" });

(async () => {
  // "ok thanks" files nothing.
  const a = fakeAdmin(base());
  assert.deepEqual(await send(a, "ok thanks"), { handled: false, reason: "acknowledgement" });
  assert.equal(a.calls.rpc.length, 0);

  // A reply while a request from this tenant is open (two days old) adds to it.
  const open = { id: "r1", tenancy_id: "ty1", description: "No heat in the basement\n\nSent by text.", submitted_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), status: "under_review" };
  const b = fakeAdmin(base({ incident_reports: [open] }));
  const rb = await send(b, away);
  assert.deepEqual(rb, { handled: true, reportId: "r1", followOn: true, replied: false });
  assert.equal(b.calls.rpc.length, 0, "no second request");
  assert.match(String(b.calls.updates[0].patch.description), /Also texted: I am away until Jan 1/);

  // No open request, but a job is open on the unit: a message, not a repair.
  const c = fakeAdmin(base({ work_orders: [{ id: "w1", organization_id: "o1", status: "assigned", tenancy_id: null, property_id: "p1" }] }));
  await send(c, away);
  assert.equal(c.calls.rpc[0][1].p_category, "not_repair");

  // A job on another unit does not count.
  const d = fakeAdmin(base({ work_orders: [{ id: "w2", organization_id: "o1", status: "open", tenancy_id: "other", property_id: "p2" }] }));
  await send(d, away);
  assert.equal(d.calls.rpc[0][1].p_category, "general");

  // A named repair is a new request even with one open.
  const e = fakeAdmin(base({ incident_reports: [open] }));
  await send(e, "now the kitchen tap is leaking");
  assert.equal(e.calls.rpc[0][1].p_category, "plumbing");
  console.log("PASS test-s881h-text-replies");
})().catch((err) => { console.error(err); process.exit(1); });
