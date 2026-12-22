// S882d: late rent monitoring, the sweep. Claim first, send once, give the
// claim back when the send failed. Runs against an in-memory stand-in for the
// database: nothing real is read, written or sent.
// Run: npx tsx scripts/test-s882d-late-rent-sweep.ts
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LATE_RENT_BUDGET_MS, lateRentCanSend, lateRentMessageOn, loadRentHistory, ownerFallback, realLateRentDeps, runLateRentForOrg, runLateRentSweep, loadLateRentSettings, loadLateRentView, type LateRentDeps, type LateRentOrg, type LateRentSendResult } from "../lib/late-rent-server";
import { LATE_RENT_DEFAULTS, lateRentMessage } from "../lib/late-rent";
import { loadWhoPaid } from "../lib/who-paid-server";

type Row = Record<string, unknown>;
type Fail = { table: string; op: string; code?: string };

/** The few query shapes the late rent code uses, over arrays. */
class FakeDb {
  tables: Record<string, Row[]> = {};
  missing = new Set<string>();
  missingColumns = new Set<string>(); // "table.column"
  fails: Fail[] = [];
  writes: { table: string; op: string }[] = [];
  from(table: string) {
    return new Query(this, table);
  }
}
class Query {
  private op = "select";
  private payload: Row | null = null;
  private tests: ((r: Row) => boolean)[] = [];
  private cols = "";
  private single = false;
  private columnsUsed: string[] = [];
  constructor(private db: FakeDb, private table: string) {}
  select(cols = "*") {
    this.cols = cols;
    return this;
  }
  insert(row: Row) {
    this.op = "insert";
    this.payload = row;
    return this;
  }
  update(row: Row) {
    this.op = "update";
    this.payload = row;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  private where(col: string, test: (v: unknown) => boolean) {
    this.columnsUsed.push(col);
    this.tests.push((r) => test(r[col]));
    return this;
  }
  eq(col: string, v: unknown) {
    return this.where(col, (x) => x === v);
  }
  in(col: string, vs: unknown[]) {
    return this.where(col, (x) => vs.includes(x));
  }
  is(col: string, v: null) {
    return this.where(col, (x) => (x ?? null) === v);
  }
  lt(col: string, v: string) {
    return this.where(col, (x) => typeof x === "string" && x < v);
  }
  gte(col: string, v: string) {
    return this.where(col, (x) => typeof x === "string" && x >= v);
  }
  or() {
    return this; // the ledger read's month filter; the picture filters by month itself
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  private window: [number, number] | null = null;
  range(from: number, to: number) {
    this.window = [from, to];
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  then<T>(resolve: (v: { data: unknown; error: { code: string; message: string } | null }) => T) {
    return Promise.resolve(this.run()).then(resolve);
  }
  private run(): { data: unknown; error: { code: string; message: string } | null } {
    const db = this.db;
    if (db.missing.has(this.table)) return { data: null, error: { code: "42P01", message: `relation ${this.table} does not exist` } };
    const usedCols = [...this.columnsUsed, ...this.cols.split(",").map((c) => c.trim()), ...Object.keys(this.payload ?? {})];
    for (const c of usedCols) if (db.missingColumns.has(`${this.table}.${c}`)) return { data: null, error: { code: "42703", message: `column ${c} does not exist` } };
    const fi = db.fails.findIndex((f) => f.table === this.table && f.op === this.op);
    if (fi >= 0) {
      const f = db.fails.splice(fi, 1)[0];
      return { data: null, error: { code: f.code ?? "XX000", message: "made to fail" } };
    }
    const rows = (db.tables[this.table] ??= []);
    const hit = (r: Row) => this.tests.every((t) => t(r));
    if (this.op === "select") {
      const all = rows.filter(hit);
      const found = this.window ? all.slice(this.window[0], this.window[1] + 1) : all;
      return { data: this.single ? (found[0] ?? null) : found, error: null };
    }
    db.writes.push({ table: this.table, op: this.op });
    if (this.op === "insert") {
      const row = { ...(this.payload as Row) };
      if (this.table === "late_rent_notices") {
        const same = rows.some((r) => ["organization_id", "tenancy_id", "period_month", "stage"].every((k) => r[k] === row[k]));
        if (same) return { data: null, error: { code: "23505", message: "duplicate key" } };
        row.sent_at ??= null;
        row.send_started_at ??= null;
      }
      rows.push(row);
      return { data: [row], error: null };
    }
    if (this.op === "update") {
      const found = rows.filter(hit);
      for (const r of found) Object.assign(r, this.payload);
      return { data: found, error: null };
    }
    const gone = rows.filter(hit);
    db.tables[this.table] = rows.filter((r) => !hit(r));
    return { data: gone, error: null };
  }
}

const ORG: LateRentOrg = { id: "org1", name: "Elm Rentals", brand_color: null, logo_url: null, reply_to_email: null, public_contact_email: null };
const lease = (id: string, address: string, over: Row = {}): Row => ({
  id, organization_id: "org1", status: "active", start_date: "2025-06-01", end_date: null, move_out_date: null, rent_cents: 125000,
  rotessa_customer_id: null, stripe_subscription_status: null, rent_collected_outside: false, deposit_cents: null, property: { address }, tenants: [{ name: "Ava Lee", is_primary: true }], ...over,
});
const paidRow = (tenancyId: string, month: string, cents = 125000): Row => ({
  id: `pay-${tenancyId}-${month}`, organization_id: "org1", tenancy_id: tenancyId, amount_cents: cents, period_month: month, paid_on: month, source: "manual", method: "e_transfer",
});
function world(): FakeDb {
  const db = new FakeDb();
  db.tables.organizations = [{ ...ORG, closed_at: null, late_rent_enabled: true, late_rent_first_day: 3, late_rent_second_after_days: 4 }];
  db.tables.tenancies = [
    lease("t1", "12 Elm St, Unit 1"),
    lease("t2", "12 Elm St, Unit 2"),
    lease("t3", "12 Elm St, Unit 3", { rent_collected_outside: true }),
    lease("t4", "12 Elm St, Unit 4"),
  ];
  // December was paid by everyone; January only by Unit 4.
  db.tables.rent_payments = [paidRow("t1", "2026-12-01"), paidRow("t2", "2026-12-01"), paidRow("t4", "2026-12-01"), paidRow("t4", "2027-01-01")];
  db.tables.tenancy_nsf_charges = [];
  db.tables.etransfer_captures = [];
  db.tables.bank_transactions = [];
  db.tables.late_rent_notices = [];
  // This account turned late rent emails on. Without this row nothing is ever sent (opt-in).
  db.tables.notification_settings = [{ organization_id: "org1", event_key: "leasing.landlord_rent_late", enabled: true }];
  return db;
}
type Sent = { subject: string; body: string; path: string };
function deps(at: string, o: { result?: LateRentSendResult; canSend?: boolean; during?: () => Promise<void>; throws?: boolean } = {}) {
  const sent: Sent[] = [];
  const pushed: Sent[] = [];
  let clock = Date.parse(at);
  const d: LateRentDeps = {
    now: () => clock,
    canSend: async () => o.canSend ?? true,
    send: async (_org, message: ReturnType<typeof lateRentMessage>) => {
      if (o.during) await o.during();
      if (o.throws) throw new Error("mail is down");
      const result = o.result ?? { delivered: true, attempted: 1 };
      if (result.delivered) sent.push(message);
      return result;
    },
    push: async (_org, message) => {
      pushed.push(message);
    },
  };
  return { d, sent, pushed, setClock: (iso: string) => (clock = Date.parse(iso)) };
}
const admin = (db: FakeDb) => db as unknown as SupabaseClient;
const notices = (db: FakeDb) => db.tables.late_rent_notices;
// 10:00 in Toronto on January 3, 2027 (winter: UTC-5).
const JAN3_10AM = "2027-01-03T15:00:00Z";

async function main() {
  // ---- One message for the account, listing every late lease ----------------
  {
    const db = world();
    const { d, sent, pushed } = deps(JAN3_10AM);
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, d);
    assert.equal(r.why, "sent");
    assert.equal(r.sent, 2);
    assert.equal(r.errors, 0);
    assert.equal(sent.length, 1, "one message for the account");
    assert.equal(sent[0].subject, "Rent not recorded in full for 2 leases");
    assert.ok(sent[0].body.includes("12 Elm St, Unit 1, Ava Lee: $1,250 is not recorded as paid."));
    assert.ok(sent[0].body.includes("12 Elm St, Unit 2, Ava Lee: $1,250 is not recorded as paid."));
    assert.ok(!sent[0].body.includes("Unit 3"), "the outside lease is silent");
    assert.ok(!sent[0].body.includes("Unit 4"), "the paid lease is silent");
    assert.equal(sent[0].path, "/dashboard/rent/who-paid?month=2027-01");
    assert.equal(pushed.length, 1, "the phone alert follows a delivered email");
    assert.equal(notices(db).length, 2);
    assert.ok(notices(db).every((n) => n.stage === "first" && n.period_month === "2027-01-01" && typeof n.sent_at === "string"));
    assert.ok(notices(db).every((n) => typeof n.send_started_at === "string"), "the send was marked as started before it went");
    // Only its own table was written.
    assert.ok(db.writes.every((w) => w.table === "late_rent_notices"), JSON.stringify(db.writes));

    // ---- Duplicate runs: 15 minutes later, and again, send nothing ----------
    const again = deps("2027-01-03T15:15:00Z");
    const r2 = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, again.d);
    assert.equal(r2.why, "already_sent_today");
    assert.equal(again.sent.length, 0);
    // The next day: still nothing (the reminder is not due until the 7th).
    const jan4 = deps("2027-01-04T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, jan4.d)).why, "nothing_due");
    assert.equal(jan4.sent.length, 0);
    assert.equal(notices(db).length, 2);

    // ---- The reminder on the 7th, only for what is still owing --------------
    db.tables.rent_payments.push(paidRow("t2", "2027-01-01"));
    const jan7 = deps("2027-01-07T15:00:00Z");
    const r7 = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, jan7.d);
    assert.equal(r7.why, "sent");
    assert.equal(jan7.sent.length, 1);
    assert.equal(jan7.sent[0].subject, "Reminder: rent still not recorded in full: 12 Elm St, Unit 1, Ava Lee");
    assert.ok(!jan7.sent[0].body.includes("Unit 2"), "the lease that paid is not in the reminder");
    assert.equal(notices(db).filter((n) => n.stage === "second").length, 1);
    // And never a third.
    const jan20 = deps("2027-01-20T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, jan20.d)).why, "nothing_due");
    assert.equal(jan20.sent.length, 0);
    // The page reads the same marks back in plain words.
    const picture = await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-20");
    const view = await loadLateRentView(admin(db), "org1", picture, "2027-01-20");
    assert.equal(view.ready, true);
    assert.equal(view.decisions.find((x) => x.tenancyId === "t1")?.words, "You were told on Jan 3 and Jan 7. No more notices are sent this month.");
    assert.equal(view.decisions.find((x) => x.tenancyId === "t2")?.words, "You were told on Jan 3.");
    assert.equal(view.decisions.find((x) => x.tenancyId === "t3")?.reason, "outside");
  }

  // ---- Two runs at the same moment: one message ------------------------------
  {
    const db = world();
    let inner: Awaited<ReturnType<typeof runLateRentForOrg>> | null = null;
    const second = deps(JAN3_10AM);
    const first = deps(JAN3_10AM, {
      during: async () => {
        inner = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, second.d);
      },
    });
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, first.d);
    assert.equal(r.why, "sent");
    // The second run arrives while the first is sending: the send-started mark already stops it.
    assert.equal((inner as unknown as { why: string }).why, "already_sent_today");
    assert.equal(first.sent.length + second.sent.length, 1, "exactly one message");
    assert.equal(notices(db).length, 2);
    // Truly side by side.
    const db2 = world();
    const a = deps(JAN3_10AM);
    const b = deps(JAN3_10AM);
    const both = await Promise.all([runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, a.d), runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, b.d)]);
    assert.equal(a.sent.length + b.sent.length, 1, "exactly one message side by side");
    assert.equal(both.filter((x) => x.why === "sent").length, 1);
    assert.ok(both.some((x) => x.why === "another_run_has_it" || x.why === "already_sent_today"));
    assert.equal(notices(db2).length, 2);
  }

  // ---- A failed send: nothing is marked told, and the next run tries again ---
  {
    const db = world();
    const bad = deps(JAN3_10AM, { result: { delivered: false, attempted: 1 } });
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, bad.d);
    assert.equal(r.why, "send_failed");
    assert.equal(r.released, 2);
    assert.equal(r.errors, 1);
    assert.equal(notices(db).length, 0, "the claims were given back");
    assert.equal(bad.pushed.length, 0, "no phone alert for a failed email");
    const view = await loadLateRentView(admin(db), "org1", await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-03"), "2027-01-03");
    assert.ok(!/You were told/.test(view.decisions.find((x) => x.tenancyId === "t1")?.words ?? ""), "the page does not say told");
    const good = deps("2027-01-03T15:15:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, good.d)).why, "sent");
    assert.equal(good.sent.length, 1);
    // A send that throws is the same.
    const db2 = world();
    const thrown = deps(JAN3_10AM, { throws: true });
    const rt = await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, thrown.d);
    assert.equal(rt.why, "send_failed");
    assert.equal(notices(db2).length, 0);
    // Nobody to send to: not an error, and still not marked told.
    const db3 = world();
    const nobody = deps(JAN3_10AM, { result: { delivered: false, attempted: 0, skipped: "no_recipients" } });
    const rn = await runLateRentForOrg(admin(db3), ORG, LATE_RENT_DEFAULTS, nobody.d);
    assert.equal(rn.why, "not_sent_no_recipients");
    assert.equal(rn.errors, 0);
    assert.equal(notices(db3).length, 0);
  }

  // ---- The message switched off: no claim, no send ---------------------------
  {
    const db = world();
    const off = deps(JAN3_10AM, { canSend: false });
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, off.d);
    assert.equal(r.why, "message_off");
    assert.equal(off.sent.length, 0);
    assert.equal(db.writes.length, 0);
    // The account switch off: not even a read of the ledger.
    const r2 = await runLateRentForOrg(admin(db), ORG, { ...LATE_RENT_DEFAULTS, enabled: false }, deps(JAN3_10AM).d);
    assert.equal(r2.why, "off");
  }

  // ---- After a restart: a claim with no send behind it ------------------------
  {
    const db = world();
    // A run claimed Unit 1 five minutes ago and has not stamped it: leave it alone.
    notices(db).push({ organization_id: "org1", tenancy_id: "t1", period_month: "2027-01-01", stage: "first", claim_token: "old", claimed_at: "2027-01-03T14:55:00Z", sent_at: null });
    const soon = deps(JAN3_10AM);
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, soon.d)).why, "another_run_has_it");
    assert.equal(soon.sent.length, 0);
    // 40 minutes on, that run is plainly dead: take the claim over and send.
    const later = deps("2027-01-03T15:35:00Z");
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, later.d);
    assert.equal(r.why, "sent");
    assert.equal(later.sent.length, 1);
    assert.equal(notices(db).length, 2);
    assert.ok(notices(db).every((n) => typeof n.sent_at === "string" && n.claim_token !== "old"));
  }

  // ---- Writes are checked ------------------------------------------------------
  {
    // The claim cannot be written: nothing is sent.
    const db = world();
    db.fails.push({ table: "late_rent_notices", op: "insert" });
    const x = deps(JAN3_10AM);
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d);
    assert.equal(r.why, "claim_failed");
    assert.equal(r.errors, 1);
    assert.equal(x.sent.length, 0);
    // The send-started mark cannot be written: the claims go back and nothing is sent.
    const db2 = world();
    db2.fails.push({ table: "late_rent_notices", op: "update" });
    const y = deps(JAN3_10AM);
    const r2 = await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, y.d);
    assert.equal(r2.why, "claim_failed");
    assert.equal(y.sent.length, 0);
    assert.equal(notices(db2).length, 0);
    // The email goes, then the sent stamp fails. It is reported, and it is NEVER sent again by itself.
    const db5 = world();
    const w = deps(JAN3_10AM, {
      during: async () => {
        db5.fails.push({ table: "late_rent_notices", op: "update" });
      },
    });
    const r5 = await runLateRentForOrg(admin(db5), ORG, LATE_RENT_DEFAULTS, w.d);
    assert.equal(r5.why, "sent");
    assert.equal(r5.errors, 1);
    assert.equal(w.sent.length, 1);
    assert.ok(notices(db5).every((n) => n.sent_at === null && typeof n.send_started_at === "string"));
    for (const at of ["2027-01-03T15:45:00Z", "2027-01-04T14:00:00Z"]) {
      const later = deps(at);
      const rl = await runLateRentForOrg(admin(db5), ORG, LATE_RENT_DEFAULTS, later.d);
      assert.equal(later.sent.length, 0, `${at}: a claim whose send began is not sent again`);
      assert.equal(rl.needsLook, 2, `${at}: it is counted as needing a look`);
    }
    const sweepLook = await runLateRentSweep(admin(db5), deps("2027-01-04T14:00:00Z").d);
    assert.equal(sweepLook.needsLook, 2);
    assert.equal(sweepLook.ok, false, "the sweep says a person must look");
    // Gate round 4, item 8: after 24 hours it no longer fails the sweep, and it is still never sent again.
    for (const at of ["2027-01-04T16:00:00Z", "2027-01-05T15:00:00Z", "2027-01-06T15:00:00Z"]) {
      const later = deps(at);
      const sw = await runLateRentSweep(admin(db5), later.d);
      assert.equal(sw.needsLook, 0, at);
      assert.equal(sw.ok, true, `${at}: one unconfirmed send does not keep the sweep failed`);
      assert.equal(later.sent.length, 0, `${at}: and it is not sent again`);
    }
    // The page says the notice went out and was not confirmed.
    const view5 = await loadLateRentView(admin(db5), "org1", await loadWhoPaid(admin(db5), "org1", "2027-01-01", "2027-01-04"), "2027-01-04");
    assert.equal(view5.decisions.find((x) => x.tenancyId === "t1")?.words, "A notice went out on Jan 3. It was not confirmed. A reminder follows on Jan 7 if rent is still not recorded.");
    assert.equal(view5.sending, true, "registered, table present, turned on, account not quiet");
    assert.equal(view5.settings.enabled, true);
    // The message switched off for the account: no promise on the page.
    db5.tables.notification_settings = [{ organization_id: "org1", event_key: "leasing.landlord_rent_late", enabled: false }];
    const viewOff = await loadLateRentView(admin(db5), "org1", await loadWhoPaid(admin(db5), "org1", "2027-01-01", "2027-01-04"), "2027-01-04");
    assert.equal(viewOff.sending, false);
    assert.equal(viewOff.decisions.find((x) => x.tenancyId === "t1")?.words, "A notice went out on Jan 3. It was not confirmed.");
    // A quiet account: no promise either.
    const quietId = "9315e41e-1c03-43e3-9c8f-78563512f302";
    assert.equal((await loadLateRentView(admin(db5), quietId, await loadWhoPaid(admin(db5), quietId, "2027-01-01", "2027-01-04"), "2027-01-04")).sending, false);
    // The give-back fails after a bad send: reported too.
    const db3 = world();
    db3.fails.push({ table: "late_rent_notices", op: "delete" });
    const z = deps(JAN3_10AM, { result: { delivered: false, attempted: 1 } });
    const r3 = await runLateRentForOrg(admin(db3), ORG, LATE_RENT_DEFAULTS, z.d);
    assert.equal(r3.errors, 2);
  }

  // ---- Hours and days -----------------------------------------------------------
  {
    const db = world();
    // 07:00 Toronto on the 3rd: too early in the day.
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, deps("2027-01-03T12:00:00Z").d)).why, "quiet_hours");
    // 02:00 UTC on the 3rd is 21:00 on the 2nd in Toronto.
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, deps("2027-01-03T02:00:00Z").d)).why, "quiet_hours");
    // 10:00 Toronto on the 2nd: before the first day.
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, deps("2027-01-02T15:00:00Z").d)).why, "before_first_day");
    // Dec 31 and Jan 1: nothing, with December paid.
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, deps("2026-12-31T15:00:00Z").d)).why, "before_monitoring");
    // Round 4: the day the sweep is registered, Dec 22, with December unpaid by everyone: nothing is read, claimed or sent.
    const dbDec = world();
    dbDec.tables.rent_payments = [paidRow("t1", "2026-11-01"), paidRow("t2", "2026-11-01")];
    const firstRun = deps("2026-12-22T15:00:00Z");
    const fr = await runLateRentSweep(admin(dbDec), firstRun.d);
    assert.equal(firstRun.sent.length, 0, "no December notice on first registration");
    assert.equal(fr.sent, 0);
    assert.equal(fr.ok, true);
    assert.equal(dbDec.writes.length, 0);
    // A quiet account is skipped before anything is read or claimed.
    const dbQ = world();
    const quiet = { ...ORG, id: "9315e41e-1c03-43e3-9c8f-78563512f302" };
    for (const table of ["tenancies", "rent_payments"]) for (const r of dbQ.tables[table]) r.organization_id = quiet.id;
    const q = deps(JAN3_10AM);
    let asked = 0;
    const rq = await runLateRentForOrg(admin(dbQ), quiet, LATE_RENT_DEFAULTS, { ...q.d, canSend: async () => { asked++; return true; } });
    assert.equal(rq.why, "quiet_account");
    assert.equal(q.sent.length, 0);
    assert.equal(asked, 0, "not even the message switch is read");
    assert.equal(dbQ.writes.length, 0);
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, deps("2027-01-01T15:00:00Z").d)).why, "before_first_day");
    assert.equal(db.writes.length, 0);
    // An account that chose the 5th hears on the 5th.
    const five = { ...LATE_RENT_DEFAULTS, firstDay: 5 };
    assert.equal((await runLateRentForOrg(admin(db), ORG, five, deps("2027-01-04T15:00:00Z").d)).why, "before_first_day");
    assert.equal((await runLateRentForOrg(admin(db), ORG, five, deps("2027-01-05T15:00:00Z").d)).why, "sent");
  }

  // ---- "I have this in hand" and a lease that starts on the 15th -----------------
  {
    const db = world();
    notices(db).push({ organization_id: "org1", tenancy_id: "t1", period_month: "2027-01-01", stage: "in_hand", claim_token: null, claimed_at: "2027-01-02T15:00:00Z", sent_at: null });
    db.tables.tenancies.push(lease("t5", "12 Elm St, Unit 5", { start_date: "2027-01-15", status: "upcoming" }));
    const x = deps(JAN3_10AM);
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d);
    assert.equal(r.sent, 1);
    assert.ok(x.sent[0].body.includes("Unit 2") && !x.sent[0].body.includes("Unit 1") && !x.sent[0].body.includes("Unit 5"));
    // Later in the month the new lease is still not called late.
    const y = deps("2027-01-20T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, y.d)).why, "sent");
    assert.equal(y.sent.length, 1);
    assert.ok(y.sent[0].subject.startsWith("Reminder:") && y.sent[0].body.includes("Unit 2"));
    assert.ok(!y.sent[0].body.includes("Unit 1") && !y.sent[0].body.includes("Unit 5"), "in hand and new leases stay out of the reminder");
  }

  // ---- A held e-Transfer holds the notice back ----------------------------------
  {
    const db = world();
    db.tables.rent_payments.push(paidRow("t2", "2027-01-01"));
    db.tables.etransfer_captures.push({ id: "w1", organization_id: "org1", counterparty_name: "Ava Lee", amount_cents: 125000, txn_date: "2027-01-02", suggested_tenancy_id: null, status: "pending", direction: "received" });
    const x = deps(JAN3_10AM);
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d)).why, "nothing_due");
    const y = deps("2027-01-07T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, y.d)).why, "sent");
    assert.ok(y.sent[0].body.includes("$1,250 is not recorded as paid. An e-Transfer of $1,250 is waiting for you."));
  }

  // ---- The whole sweep ------------------------------------------------------------
  {
    const db = world();
    db.tables.organizations.push({ ...ORG, id: "org2", name: "Closed Co", closed_at: "2026-11-01T00:00:00Z", late_rent_enabled: true, late_rent_first_day: 3, late_rent_second_after_days: 4 });
    db.tables.organizations.push({ ...ORG, id: "org3", name: "Off Co", closed_at: null, late_rent_enabled: false, late_rent_first_day: 3, late_rent_second_after_days: 4 });
    db.tables.tenancies.push({ ...lease("c1", "1 Closed Rd"), organization_id: "org2" }, { ...lease("o1", "1 Off Rd"), organization_id: "org3" });
    const x = deps(JAN3_10AM);
    const s = await runLateRentSweep(admin(db), x.d);
    assert.equal(s.ok, true);
    assert.equal(s.sent, 1, "one account got one message");
    assert.equal(s.leases, 2);
    assert.equal(s.accounts, 2, "the closed account is skipped");
    assert.equal(x.sent.length, 1);
    assert.ok(notices(db).every((n) => n.organization_id === "org1"), "the account that switched it off has no marks");
    // Run it again at once: nothing more.
    const s2 = await runLateRentSweep(admin(db), x.d);
    assert.equal(s2.sent, 0);
    assert.equal(x.sent.length, 1);
    // A failed send makes the sweep not ok.
    const db2 = world();
    const bad = deps(JAN3_10AM, { result: { delivered: false, attempted: 1 } });
    const sb = await runLateRentSweep(admin(db2), bad.d);
    assert.equal(sb.ok, false);
    assert.equal(sb.errors, 1);
    // At night the sweep does nothing at all.
    const night = await runLateRentSweep(admin(world()), deps("2027-01-03T08:00:00Z").d);
    assert.equal(night.reason, "quiet_hours");
    // One account only.
    const db4 = world();
    const only = await runLateRentSweep(admin(db4), deps(JAN3_10AM).d, "org-none");
    assert.equal(only.reason, "nothing_due");
  }

  // ---- Before migration 0378 is applied -----------------------------------------
  {
    const db = world();
    db.missing.add("late_rent_notices");
    db.missingColumns.add("tenancies.rent_collected_outside");
    for (const c of ["late_rent_enabled", "late_rent_first_day", "late_rent_second_after_days"]) db.missingColumns.add(`organizations.${c}`);
    const x = deps(JAN3_10AM);
    const s = await runLateRentSweep(admin(db), x.d);
    assert.equal(s.ok, false);
    assert.equal(s.reason, "migration_0378_not_applied");
    assert.equal(x.sent.length, 0, "nothing is sent without the table");
    // Who paid still loads, with no lease marked outside.
    const picture = await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-03");
    assert.equal(picture.lines.length, 4);
    assert.equal(picture.counts.outside, 0);
    assert.equal(picture.counts.late, 2);
    assert.equal(picture.counts.not_recorded, 1, "the lease with nothing ever recorded is not called unpaid");
    assert.equal(picture.failed, false, "a missing column is not a failed read");
    // The page gets defaults and "not ready", so it hides the new controls.
    const set = await loadLateRentSettings(admin(db), "org1");
    assert.deepEqual(set, { settings: LATE_RENT_DEFAULTS, ready: false });
    const view = await loadLateRentView(admin(db), "org1", picture, "2027-01-03");
    assert.equal(view.ready, false);
    assert.deepEqual(view.decisions, []);
    assert.equal(db.writes.length, 0);
  }

  // ---- Lead review 1: a read that fails sends nothing ------------------------------
  {
    for (const table of ["rent_payments", "tenancies", "tenancy_nsf_charges", "etransfer_captures", "bank_transactions"]) {
      const db = world();
      // The marks read comes first; every later read of this table fails once.
      db.fails.push({ table, op: "select" });
      const x = deps(JAN3_10AM);
      const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d);
      assert.equal(r.why, "records_not_read", table);
      assert.equal(r.errors, 1, table);
      assert.equal(x.sent.length, 0, `${table}: nothing is sent`);
      assert.equal(db.writes.length, 0, `${table}: nothing is claimed`);
    }
    const db = world();
    db.fails.push({ table: "rent_payments", op: "select" });
    const picture = await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-03");
    assert.equal(picture.failed, true);
    assert.equal((await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-03")).failed, false, "the next read is fine");
    // The outside read failing for another reason than a missing column is a failed read too.
    const db2 = world();
    db2.fails.push({ table: "tenancies", op: "select" }, { table: "tenancies", op: "select" });
    assert.equal((await loadWhoPaid(admin(db2), "org1", "2027-01-01", "2027-01-03")).failed, true);
    // The page view marks every lease as not checked.
    const db3 = world();
    const good = await loadWhoPaid(admin(db3), "org1", "2027-01-01", "2027-01-03");
    db3.fails.push({ table: "bank_transactions", op: "select" });
    const view = await loadLateRentView(admin(db3), "org1", good, "2027-01-03");
    assert.ok(view.decisions.length > 0 && view.decisions.every((d) => d.reason === "not_read"));
    // And the whole sweep reports it.
    const db4 = world();
    db4.fails.push({ table: "rent_payments", op: "select" });
    const s = await runLateRentSweep(admin(db4), deps(JAN3_10AM).d);
    assert.equal(s.ok, false);
    assert.equal(s.sent, 0);
  }

  // ---- Lead reviews 2 and 3 through the real read -----------------------------------
  {
    const db = world();
    db.tables.tenancies = [
      lease("t1", "12 Elm St, Unit 1", { move_out_date: "2026-12-20" }),
      lease("t2", "12 Elm St, Unit 2", { move_out_date: "2027-01-31", deposit_cents: 125000 }),
      lease("t4", "12 Elm St, Unit 4", { move_out_date: "2027-01-31", deposit_cents: 100000 }),
    ];
    db.tables.rent_payments = [paidRow("t1", "2026-12-01"), paidRow("t2", "2026-12-01"), paidRow("t4", "2026-12-01")];
    const picture = await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-10");
    assert.deepEqual(picture.lines.map((l) => [l.tenancyId, l.status, l.owingCents]), [["t4", "late", 25000], ["t1", "move_out_passed", 0], ["t2", "deposit", 0]]);
    const x = deps("2027-01-10T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d)).why, "nothing_due");
    assert.equal(x.sent.length, 0, "no notice in a last month");
  }

  // ---- A run that dies after "send started" is never taken over -----------------
  {
    const db = world();
    notices(db).push({ organization_id: "org1", tenancy_id: "t1", period_month: "2027-01-01", stage: "first", claim_token: "dead", claimed_at: "2027-01-03T14:00:00Z", send_started_at: "2027-01-03T14:00:01Z", sent_at: null });
    const x = deps(JAN3_10AM);
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d);
    assert.equal(x.sent.length, 0, "nothing more goes out that day");
    assert.equal(r.needsLook, 1);
    assert.equal(notices(db).find((n) => n.tenancy_id === "t1")?.claim_token, "dead", "the claim was not taken over");
  }

  // ---- A lease that never recorded rent here gets no notice (gate 1) -------------
  {
    const db = world();
    db.tables.rent_payments = [paidRow("t2", "2026-12-01")];
    const x = deps(JAN3_10AM);
    const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d);
    assert.equal(r.sent, 1);
    assert.ok(x.sent[0].body.includes("Unit 2") && !x.sent[0].body.includes("Unit 1") && !x.sent[0].body.includes("Unit 4"), x.sent[0].body);
    assert.ok(!/\bow(ing|es|ed)\b/i.test(x.sent[0].body), "the notice does not say owing");
    const view = await loadLateRentView(admin(db), "org1", await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-10"), "2027-01-10");
    assert.equal(view.decisions.find((d) => d.tenancyId === "t1")?.words, "Rent is not being recorded here.");
    // The ledger read failing sends nothing.
    const db2 = world();
    const x2 = deps(JAN3_10AM);
    db2.fails.push({ table: "rent_payments", op: "select" }, { table: "rent_payments", op: "select" }, { table: "rent_payments", op: "select" });
    assert.equal((await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, x2.d)).why, "records_not_read");
    assert.equal(x2.sent.length, 0);
  }

  // ---- Paging, and the time budget -------------------------------------------------
  {
    const db = world();
    // 2,500 leases of accounts that no longer exist sit before the real ones.
    db.tables.tenancies = [...Array.from({ length: 2500 }, (_, i) => ({ ...lease(`f${i}`, "Gone"), organization_id: `gone${i % 7}` })), ...db.tables.tenancies];
    const x = deps(JAN3_10AM);
    const s = await runLateRentSweep(admin(db), x.d);
    assert.equal(s.sent, 1, "the account on the third page is still found");
    // The ledger is read in pages too.
    const db2 = world();
    db2.tables.rent_payments = Array.from({ length: 2300 }, (_, i) => ({ ...paidRow("t1", "2026-12-01"), id: `h${i}` }));
    assert.equal((await loadRentHistory(admin(db2), "org1"))?.length, 2300);
    // After 40 seconds no new account is started.
    const db3 = world();
    for (const id of ["org2", "org3"]) {
      db3.tables.organizations.push({ ...ORG, id, closed_at: null, late_rent_enabled: true, late_rent_first_day: 3, late_rent_second_after_days: 4 });
      db3.tables.tenancies.push({ ...lease(`${id}-a`, "5 Slow St"), organization_id: id });
      db3.tables.rent_payments.push({ ...paidRow(`${id}-a`, "2026-12-01"), organization_id: id, id: `pay-${id}` });
    }
    const slow = deps(JAN3_10AM);
    let sends = 0;
    const base = Date.parse(JAN3_10AM);
    const slowDeps = { ...slow.d, now: () => base + sends * (LATE_RENT_BUDGET_MS + 1000), send: async (o: LateRentOrg, m: Parameters<LateRentDeps["send"]>[1]) => { sends++; return slow.d.send(o, m); } };
    const sb = await runLateRentSweep(admin(db3), slowDeps);
    assert.equal(sb.stoppedEarly, true);
    // Gate round 4, item 7: out of time is not ok, and it says how many accounts were not reached.
    assert.equal(sb.ok, false);
    assert.equal(sb.reason, "out_of_time");
    assert.equal(sb.notReached, 2);
    // The start rotates by the hour, so the same accounts are not always the ones left out.
    const firstOf = async (at: string) => {
      const dbR = world();
      for (const id of ["org2", "org3"]) {
        dbR.tables.organizations.push({ ...ORG, id, closed_at: null, late_rent_enabled: true, late_rent_first_day: 3, late_rent_second_after_days: 4 });
        dbR.tables.tenancies.push({ ...lease(`${id}-a`, "5 Slow St"), organization_id: id });
      }
      const seen: string[] = [];
      const dr = deps(at);
      await runLateRentSweep(admin(dbR), { ...dr.d, canSend: async (o) => { seen.push(o.id); return false; } });
      return seen;
    };
    const h1 = await firstOf("2027-01-03T15:00:00Z");
    const h2 = await firstOf("2027-01-03T16:00:00Z");
    const h3 = await firstOf("2027-01-03T17:00:00Z");
    assert.deepEqual([...h1].sort(), ["org1", "org2", "org3"]);
    assert.equal(new Set([h1[0], h2[0], h3[0]]).size, 3, "a different account goes first each hour");
    assert.equal(sends, 1, "one account was done, then the run stopped starting new ones");
    assert.equal(sb.accounts, 1);
  }

  // ---- Round 3: the answer on a returned payment is read from its note -------------
  {
    const db = world();
    db.tables.tenancies = [lease("t1", "12 Elm St, Unit 1")];
    db.tables.rent_payments = [{ ...paidRow("t1", "2026-12-01"), paid_on: "2026-12-28" }, { ...paidRow("t1", "2027-01-01"), paid_on: "2027-01-02" }];
    const ret: Row = { id: "r1", organization_id: "org1", tenancy_id: "t1", incurred_on: "2027-01-06", note: "NSF cheque", source: "manual", external_ref: null };
    db.tables.tenancy_nsf_charges = [ret];
    const jan = () => loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-07");
    const asked = (await jan()).lines[0];
    assert.equal(asked.status, "return_unclear");
    assert.equal(asked.unknownReturns[0].id, "r1", "the page has the row id for the two buttons");
    ret.note = "NSF cheque [period: 2026-12]";
    assert.equal((await jan()).lines[0].status, "paid");
    const dec = (await loadWhoPaid(admin(db), "org1", "2026-12-01", "2027-01-07")).lines[0];
    assert.equal(dec.status, "returned", "December shows the payment that came back");
    ret.note = "NSF cheque [period: 2027-01]";
    assert.equal((await jan()).lines[0].returns[0].note, "NSF cheque. Counted for January 2027.", "the page never shows the raw marker");
    // A landlord's own note, or a marker for some other month, ties nothing.
    for (const own of ["Bounced. For March 2025.", "NSF cheque [period: 2025-03]"]) {
      ret.note = own;
      assert.equal((await jan()).lines[0].status, "return_unclear", own);
    }
    ret.note = "NSF cheque [period: 2027-01]";
    assert.equal((await jan()).lines[0].status, "returned");
    // Still unclear on Jan 13: one notice, with the question, and no figure stated as fact.
    ret.note = "NSF cheque";
    const x = deps("2027-01-13T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d)).why, "sent");
    assert.ok(x.sent[0].body.includes("A payment came back. Was it this month's or last month's?"));
    assert.ok(!/is not recorded as paid\.|is owing/.test(x.sent[0].body.split("\n\n")[1]));
  }

  // ---- Gate round 4, item 5: late rent emails are OPT-IN ---------------------------
  {
    const db = world();
    db.tables.notification_settings = [];
    // No settings row: off. Nothing is read from the ledger, claimed or sent, on any day.
    assert.equal(await lateRentMessageOn(admin(db), "org1"), false);
    assert.equal(await lateRentCanSend(admin(db), "org1"), false);
    for (const at of [JAN3_10AM, "2027-01-07T15:00:00Z", "2027-01-14T15:00:00Z", "2027-02-03T15:00:00Z"]) {
      const sent: unknown[] = [];
      const real = realLateRentDeps(admin(db));
      const r = await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, { ...real, now: () => Date.parse(at), send: async (_o, m) => { sent.push(m); return { delivered: true, attempted: 1 }; } });
      assert.equal(r.why, "message_off", at);
      assert.equal(sent.length, 0, at);
    }
    assert.equal(db.writes.length, 0);
    // The page says it is off and promises nothing.
    const offView = await loadLateRentView(admin(db), "org1", await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-02"), "2027-01-02");
    assert.equal(offView.ready, true);
    assert.equal(offView.settings.enabled, false);
    assert.equal(offView.sending, false);
    assert.ok(offView.decisions.every((x) => x.words == null || !/You are told|on its way|follows on/.test(x.words)));
    assert.equal(offView.decisions.find((x) => x.tenancyId === "t1")?.reason, "off");
    // A row that says off is off. A row that says on is on.
    db.tables.notification_settings = [{ organization_id: "org1", event_key: "leasing.landlord_rent_late", enabled: false }];
    assert.equal(await lateRentMessageOn(admin(db), "org1"), false);
    db.tables.notification_settings = [{ organization_id: "org1", event_key: "leasing.landlord_rent_late", enabled: true }];
    assert.equal(await lateRentMessageOn(admin(db), "org1"), true);
    const onView = await loadLateRentView(admin(db), "org1", await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-02"), "2027-01-02");
    assert.equal(onView.sending, true);
    assert.equal(onView.decisions.find((x) => x.tenancyId === "t1")?.words, "You are told on Jan 3 if rent is still not recorded.");
    // Another account's row does not turn this one on.
    db.tables.notification_settings = [{ organization_id: "org9", event_key: "leasing.landlord_rent_late", enabled: true }];
    assert.equal(await lateRentMessageOn(admin(db), "org1"), false);
    // Both are needed: the message on, and the account column not switched off.
    db.tables.notification_settings = [{ organization_id: "org1", event_key: "leasing.landlord_rent_late", enabled: true }];
    Object.assign(db.tables.organizations[0], { late_rent_enabled: false });
    const colOff = await loadLateRentView(admin(db), "org1", await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-02"), "2027-01-02");
    assert.equal(colOff.settings.enabled, false);
    assert.equal(colOff.sending, false);
    const sweepOff = deps(JAN3_10AM);
    assert.equal((await runLateRentSweep(admin(db), sweepOff.d)).sent, 0);
    assert.equal(sweepOff.sent.length, 0);
    // A failed read of the switch is off, never on.
    const db2 = world();
    db2.fails.push({ table: "notification_settings", op: "select" });
    assert.equal(await lateRentMessageOn(admin(db2), "org1"), false);
  }

  // ---- Gate round 4, item 6: the owners could not be read ---------------------------
  {
    const db = world();
    db.tables.memberships = [];
    db.fails.push({ table: "memberships", op: "select" });
    assert.equal(await ownerFallback(admin(db), ORG), null, "no fallback to any other address");
    db.fails.push({ table: "memberships", op: "select" });
    const real = realLateRentDeps(admin(db));
    const r = await runLateRentForOrg(admin(db), { ...ORG, public_contact_email: "public@example.com" }, LATE_RENT_DEFAULTS, { ...real, now: () => Date.parse(JAN3_10AM) });
    assert.equal(r.why, "send_failed");
    assert.equal(r.errors, 1, "the account is counted as failed");
    assert.equal(notices(db).length, 0, "and nothing reads as told");
  }

  // ---- Gate round 4, item 1 through the real read: the first payment is for a later month ----
  {
    const db = world();
    db.tables.tenancies = [lease("t1", "12 Elm St, Unit 1", { rent_cents: 410000 })];
    db.tables.rent_payments = [{ ...paidRow("t1", "2027-02-01", 410000), paid_on: "2027-01-25", source: "etransfer" }];
    const jan = await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-25");
    assert.equal(jan.lines[0].status, "not_recorded");
    assert.equal(jan.owingCents, 0);
    const x = deps("2027-01-25T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d)).why, "nothing_due");
    assert.equal(x.sent.length, 0, "January is not called late on the day February is paid");
    // Feb 3, with February only part paid: one notice, about February only.
    db.tables.rent_payments[0].amount_cents = 200000;
    const y = deps("2027-02-03T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, y.d)).why, "sent");
    assert.ok(y.sent[0].body.includes("$2,000 came in. $2,100 is not recorded as paid."));
    assert.ok(!y.sent[0].body.includes("Last month"), y.sent[0].body);
    // Item 3: a bank debit set up in January, first debit in February: nothing on Jan 14.
    const db2 = world();
    db2.tables.tenancies = [lease("t1", "12 Elm St, Unit 1", { rotessa_customer_id: "cus_1" })];
    db2.tables.rent_payments = [];
    const z = deps("2027-01-14T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, z.d)).why, "nothing_due");
    assert.equal(z.sent.length, 0);
    // Item 2: a return a person typed on a lease with no payments: nothing, and never "owing".
    db2.tables.tenancies = [lease("t1", "12 Elm St, Unit 1")];
    db2.tables.tenancy_nsf_charges = [{ id: "r1", organization_id: "org1", tenancy_id: "t1", incurred_on: "2027-01-05", note: null, source: "manual", external_ref: null }];
    const w = deps("2027-01-14T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, w.d)).why, "nothing_due");
    assert.equal(w.sent.length, 0);
  }

  // ---- Final gate B through the real read: the first payment has no month set ------
  {
    const db = world();
    db.tables.tenancies = [lease("t1", "12 Elm St, Unit 1", { rent_cents: 200000 })];
    db.tables.rent_payments = [{ ...paidRow("t1", "2027-01-01", 200000), period_month: null, paid_on: "2027-01-25", created_at: "2027-01-10T15:00:00Z" }];
    const jan = await loadWhoPaid(admin(db), "org1", "2027-01-01", "2027-01-25");
    assert.equal(jan.lines[0].status, "not_recorded", "money with no month set proves nothing about January");
    assert.deepEqual(jan.unassigned.map((u) => u.amountCents), [200000], "and it is still shown as money with no month set");
    const x = deps("2027-01-25T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db), ORG, LATE_RENT_DEFAULTS, x.d)).why, "nothing_due");
    assert.equal(x.sent.length, 0);
    // Final gate, item 5 through the real read: history typed in today holds the notice for a day.
    const db2 = world();
    db2.tables.tenancies = [lease("t1", "12 Elm St, Unit 1")];
    db2.tables.rent_payments = ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"].map((m) => ({ ...paidRow("t1", m), created_at: "2027-01-20T15:30:00Z" }));
    const typed = deps("2027-01-20T16:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, typed.d)).why, "nothing_due");
    assert.equal(typed.sent.length, 0, "no January notice on the day the history is typed in");
    const next = deps("2027-01-22T15:00:00Z");
    assert.equal((await runLateRentForOrg(admin(db2), ORG, LATE_RENT_DEFAULTS, next.d)).why, "sent");
  }

  // ---- Stored settings are read and cleaned ---------------------------------------
  {
    const db = world();
    Object.assign(db.tables.organizations[0], { late_rent_first_day: 6, late_rent_second_after_days: 2, late_rent_enabled: false });
    assert.deepEqual(await loadLateRentSettings(admin(db), "org1"), { settings: { enabled: false, firstDay: 6, secondAfterDays: 2 }, ready: true });
  }

  console.log("test-s882d-late-rent-sweep: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
