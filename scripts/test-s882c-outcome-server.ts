// S882c: the database side of visit outcomes, run against an in-memory stand-in
// for the Supabase client (no network, no real data).
// Run: npx tsx scripts/test-s882c-outcome-server.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { noticedUnitIds, type NoticeLogRow } from "../lib/entry-notice";
import { followUpsForSweep, stampPrompted } from "../lib/visit-outcome-followup";
import { getNotificationEvent } from "../lib/notifications";
import { eventIsOn } from "../lib/message-catalog";
import { isQuietNotificationOrg, QUIET_NOTIFICATION_ORGANIZATION_IDS } from "../lib/quiet-orgs";
import { HISTORY_CAP, fixCheckState, fixSummary, latestOutcome, outcomeEntries, promptedKeys, tradeCarryForward, validateOutcomeInput, visitCalledOff } from "../lib/visit-outcome";
import {
  applyVisitOutcome,
  clearBookedDates,
  dispatchByToken,
  ensureFixCheckToken,
  claimFollowUps,
  releaseFollowUps,
  loadContractorFollowUps,
  loadFixCheck,
  loadTradeOutcomeView,
  markFollowUpsPrompted,
  recordFixAnswer,
  releaseVisitForEndedOffer,
} from "../lib/visit-outcome-server";

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

/** A tiny stand-in: tables of rows, the filters this code uses, and a way to fail a write. */
class FakeDb {
  tables: Record<string, Row[]> = {};
  failNext: { table: string; op: "update" | "insert" } | null = null;
  /** Every read of this table fails while set. */
  failRead: string | null = null;
  /** Runs once, just before the next update to this table lands: another writer getting in first. */
  raceBefore: { table: string; change: (rows: Row[]) => void } | null = null;
  writes: { table: string; op: string; payload: Row; hadOrgFilter: boolean }[] = [];
  /** The created_at a new entry_notices row gets (the database's now()). */
  clock = "2026-12-21T15:00:00.000Z";
  private seq = 0;
  from(table: string) {
    return new Query(this, table);
  }
  rows(table: string): Row[] {
    return (this.tables[table] ??= []);
  }
  nextId(): string {
    this.seq += 1;
    return `new-${this.seq}`;
  }
}

class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private filters: Filter[] = [];
  private op: "select" | "update" | "insert" = "select";
  private payload: Row = {};
  private orgFilter = false;
  constructor(private db: FakeDb, private table: string) {}
  select(_cols?: string) {
    return this;
  }
  update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }
  insert(payload: Row | Row[]) {
    this.op = "insert";
    this.payload = payload as Row;
    return this;
  }
  eq(col: string, val: unknown) {
    if (col === "organization_id") this.orgFilter = true;
    this.filters.push((r) => r[col] === val);
    return this;
  }
  in(col: string, vals: unknown[]) {
    this.filters.push((r) => vals.includes(r[col]));
    return this;
  }
  is(col: string, val: null) {
    this.filters.push((r) => (r[col] ?? null) === val);
    return this;
  }
  lt(col: string, val: string) {
    this.filters.push((r) => typeof r[col] === "string" && (r[col] as string) < val);
    return this;
  }
  limit(_n: number) {
    return this;
  }
  private run(): { data: Row[]; error: { message: string } | null } {
    const rows = this.db.rows(this.table);
    if (this.op === "select" && this.db.failRead === this.table) return { data: [], error: { message: "forced read failure" } };
    if (this.op !== "select") {
      this.db.writes.push({ table: this.table, op: this.op, payload: this.payload, hadOrgFilter: this.orgFilter || (Array.isArray(this.payload) ? (this.payload as Row[]).every((r) => "organization_id" in r) : "organization_id" in this.payload) });
      const f = this.db.failNext;
      if (f && f.table === this.table && f.op === this.op) {
        this.db.failNext = null;
        return { data: [], error: { message: "forced failure" } };
      }
    }
    const race = this.db.raceBefore;
    if (this.op === "update" && race && race.table === this.table) {
      this.db.raceBefore = null;
      race.change(rows);
    }
    if (this.op === "insert") {
      const made: Row[] = [];
      for (const one of Array.isArray(this.payload) ? (this.payload as Row[]) : [this.payload]) {
        const row: Row =
          this.table === "entry_notices"
            ? { id: this.db.nextId(), created_at: this.db.clock, ...one }
            : { id: this.db.nextId(), status: "collecting", chosen_date: null, chosen_start_minute: null, chosen_end_minute: null, history: [], tenant_access_token: null, token_expires_at: null, ...one };
        rows.push(row);
        made.push(row);
      }
      return { data: made, error: null };
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "update") for (const r of hit) Object.assign(r, this.payload);
    return { data: hit, error: null };
  }
  async maybeSingle() {
    const r = this.run();
    return { data: r.data[0] ?? null, error: r.error };
  }
  async single() {
    const r = this.run();
    return { data: r.data[0] ?? null, error: r.error ?? (r.data[0] ? null : { message: "no row" }) };
  }
  then<A, B>(ok?: ((v: { data: unknown; error: { message: string } | null }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, bad);
  }
}

const ORG = "org-1";
const today = "2026-12-21";
const now = "2026-12-21T15:00:00.000Z";
const far = "2027-06-01T00:00:00.000Z";

function seed(over: { job?: Row; appt?: Row | null; disp?: Row | null } = {}): { db: FakeDb; client: SupabaseClient } {
  const db = new FakeDb();
  db.tables.work_orders = [
    { id: "j1", organization_id: ORG, status: "assigned", tenancy_id: "ten-1", scheduled_for: "2026-12-20", completed_on: null, title: "No heat", priority: "normal", visit_appointment_id: null, ...over.job },
    { id: "j2", organization_id: ORG, status: "open", tenancy_id: null, scheduled_for: "2026-12-20", completed_on: null, title: "Filter", priority: "normal", visit_appointment_id: "a1" },
    { id: "jx", organization_id: "org-2", status: "assigned", tenancy_id: null, scheduled_for: "2026-12-20", completed_on: null, title: "Other account", priority: "normal", visit_appointment_id: null },
  ];
  db.tables.work_order_appointments =
    over.appt === null
      ? []
      : [{ id: "a1", organization_id: ORG, work_order_id: "j1", status: "confirmed", chosen_date: "2026-12-20", chosen_start_minute: 540, chosen_end_minute: 720, trade_confirmed_at: "x", reminder_1d_sent_at: "x", history: [{ date: "2026-12-10", replaced_at: "x" }], tenant_access_token: "tenant-tok", token_expires_at: "2026-12-25T00:00:00.000Z", tenant_availability: [{ date: "2026-12-20", start_minute: 540, end_minute: 720 }], updated_at: "2026-12-19T10:00:00.000Z", ...over.appt }];
  db.tables.work_order_dispatches =
    over.disp === null
      ? []
      : [{ id: "d1", organization_id: ORG, work_order_id: "j1", dispatch_status: "scheduled", scheduled_for: "2026-12-20", schedule_confirmed_at: "x", trade_name_snapshot: "Acme Heating", trade_access_token: "trade-tok", token_expires_at: far, offered_at: "2026-12-15T10:00:00.000Z", ...over.disp }];
  db.tables.work_order_appointment_units = [
    { id: "u1", organization_id: ORG, appointment_id: "a1", answered_at: "x", link_sent_at: "2026-12-15T10:00:00.000Z", entry_ok: true, move_answer: "yes", followup_count: 2, access_token: "unit-tok", token_expires_at: "2026-12-25T00:00:00.000Z", property: { address: "12 Elm St, Unit B" } },
    { id: "u2", organization_id: ORG, appointment_id: "a1", answered_at: null, link_sent_at: "2026-12-15T10:00:00.000Z", entry_ok: null, move_answer: null, followup_count: 1, access_token: "unit-tok-2", token_expires_at: "2026-12-25T00:00:00.000Z", property: { address: "12 Elm St, Unit C" } },
  ];
  return { db, client: db as unknown as SupabaseClient };
}
const valid = (input: Parameters<typeof validateOutcomeInput>[0], by: "landlord" | "trade" = "landlord") => {
  const v = validateOutcomeInput(input, by, today);
  assert.ok(v.ok);
  return v.value;
};
const job = (db: FakeDb, id = "j1") => db.rows("work_orders").find((r) => r.id === id)!;
const appt = (db: FakeDb) => db.rows("work_order_appointments").find((r) => r.work_order_id === "j1")!;
const disp = (db: FakeDb) => db.rows("work_order_dispatches")[0];

async function main() {
  // --- Came but not finished -----------------------------------------------------
  {
    const { db, client } = seed();
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished", note: "private", tradeNote: "bring the valve", partDueOn: "2027-01-05" }), by: "landlord", today, nowIso: now });
    assert.ok(r.ok);
    assert.equal(r.effects.closeJob, false);
    assert.equal(r.effects.tellTenantDone, false);
    assert.equal(r.visitDate, "2026-12-20");
    assert.equal(r.scheduledDispatchId, null);
    // The job stays open and is not closed; booking is open again.
    assert.equal(job(db).status, "in_progress");
    assert.equal(job(db).completed_on, null);
    assert.equal(job(db).scheduled_for, null);
    assert.equal(appt(db).status, "collecting");
    assert.equal(appt(db).chosen_date, null);
    assert.equal(appt(db).reminder_1d_sent_at, null);
    // The offer stays open and un-booked; it is not cancelled or completed.
    assert.equal(disp(db).dispatch_status, "scheduled");
    assert.equal(disp(db).scheduled_for, null);
    // Jobs folded into the visit lose the old day too. Another account's job is untouched.
    assert.equal(job(db, "j2").scheduled_for, null);
    assert.equal(job(db, "jx").scheduled_for, "2026-12-20");
    // Permission to enter is per visit: the unit's answer for the old day is cleared.
    assert.equal(db.rows("work_order_appointment_units")[0].entry_ok, null);
    assert.equal(db.rows("work_order_appointment_units")[0].answered_at, null);
    // Gate blocker 1: with link_sent_at kept and followup_count zeroed, the visit
    // follow-up sweep (lib/visit-followup-server.ts acts on units that have a
    // link_sent_at) would email every tenant "we have not heard which times
    // work". The stamp is cleared, so the tenant really is told nothing.
    for (const u of db.rows("work_order_appointment_units")) assert.equal(u.link_sent_at, null, "link_sent_at must be cleared");
    const sweep = readFileSync("lib/visit-followup-server.ts", "utf8");
    assert.match(sweep, /!units\.some\(\(u\) => !!u\.link_sent_at\)\) continue/, "the sweep skips a visit whose units have no link stamp");
    // The tenant's old times are cleared too, so the open list cannot read them as a fresh answer.
    assert.deepEqual(appt(db).tenant_availability, []);
    // The record: the visit, with its time, the part date, and the old entries kept.
    const hist = appt(db).history as unknown[];
    assert.equal(hist.length, 2);
    const e = latestOutcome(hist)!;
    assert.deepEqual({ o: e.outcome, d: e.visit_date, s: e.start, p: e.part_due_on, by: e.by, disp: e.dispatch_id, t: e.trade_name }, { o: "not_finished", d: "2026-12-20", s: 540, p: "2027-01-05", by: "landlord", disp: "d1", t: "Acme Heating" });
    // The trade's page carries it forward, without the landlord's own note.
    const view = await loadTradeOutcomeView(client, "trade-tok", today);
    assert.ok(view);
    assert.equal(view.canReport, false);
    assert.equal(view.awaitingReturn, true);
    assert.equal(view.carry.length, 1);
    assert.match(view.carry[0], /Not finished\. Part expected Jan 5\. From the landlord: bring the valve/);
    assert.ok(!view.carry[0].includes("private"));
    // Every write named the account.
    assert.ok(db.writes.length >= 5 && db.writes.every((w) => w.hadOrgFilter));
    // A second press the same day adds no second visit.
    const again = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.ok(again.ok && again.duplicate);
    assert.equal(outcomeEntries(appt(db).history).length, 1);
  }

  // --- Nobody came -------------------------------------------------------------------
  {
    const { db, client } = seed();
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "no_show" }), by: "landlord", today, nowIso: now });
    assert.ok(r.ok);
    assert.equal(job(db).status, "assigned"); // back with the landlord, not closed
    assert.equal(job(db).scheduled_for, null);
    assert.equal(appt(db).status, "collecting");
    const e = latestOutcome(appt(db).history)!;
    assert.equal(e.outcome, "no_show");
    assert.equal(e.dispatch_id, "d1"); // against that offer
    assert.equal(disp(db).dispatch_status, "scheduled");
    assert.equal(disp(db).scheduled_for, null);
    assert.deepEqual(tradeCarryForward(appt(db).history, "d1"), []);
  }

  // --- The trade reports from the job link ---------------------------------------------
  {
    const { db, client } = seed();
    const ref = await dispatchByToken(client, "trade-tok", Date.parse(now));
    assert.deepEqual(ref, { dispatchId: "d1", orgId: ORG, workOrderId: "j1", status: "scheduled", scheduledFor: "2026-12-20", expired: false });
    assert.equal(await dispatchByToken(client, "wrong"), null);
    assert.equal((await loadTradeOutcomeView(client, "trade-tok", today))!.canReport, true);
    assert.equal((await loadTradeOutcomeView(client, "trade-tok", "2026-12-19"))!.canReport, false); // before the visit day
    // A trade cannot report on someone else's offer, or with no offer id.
    const wrong = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d9" });
    assert.deepEqual(wrong, { ok: false, code: "not_booked" });
    // "Done" from the trade is a report: nothing closes, nothing is cleared.
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done", note: "replaced igniter" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    assert.ok(r.ok);
    assert.equal(r.effects.closeJob, false);
    assert.equal(r.effects.tellTenantDone, false);
    assert.equal(r.scheduledDispatchId, "d1");
    assert.equal(job(db).status, "assigned");
    assert.equal(job(db).completed_on, null);
    assert.equal(disp(db).dispatch_status, "scheduled");
    assert.equal(appt(db).status, "confirmed");
    assert.deepEqual(db.writes.map((w) => w.table), ["work_order_appointments"]);
    const view = (await loadTradeOutcomeView(client, "trade-tok", today))!;
    assert.equal(view.saidDone, true);
    assert.equal(view.canReport, false);
    // The landlord's sweep sees "confirm it", not "what happened?".
    assert.deepEqual((await loadContractorFollowUps(client, ORG, today, Date.parse(now))).map((f) => f.kind), ["trade_says_done"]);
    // Pressing again adds nothing.
    const twice = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    assert.ok(twice.ok && twice.duplicate);
    assert.equal(outcomeEntries(appt(db).history).length, 1);
  }
  {
    // The trade says not finished: applied, booking reopened, then no second report.
    const { db, client } = seed();
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished", note: "need a valve", partDueOn: "2026-12-28" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    assert.ok(r.ok);
    assert.equal(job(db).status, "in_progress");
    assert.equal(appt(db).status, "collecting");
    assert.match(tradeCarryForward(appt(db).history, "d1")[0], /Your note: need a valve/);
    const second = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    assert.deepEqual(second, { ok: false, code: "not_booked" });
    // An expired link shows nothing.
    disp(db).token_expires_at = "2026-12-01T00:00:00.000Z";
    assert.equal(await loadTradeOutcomeView(client, "trade-tok", today), null);
  }

  // --- Landlord "done", guards, failures -------------------------------------------------
  {
    const { db, client } = seed();
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }), by: "landlord", today, nowIso: now });
    assert.ok(r.ok && r.effects.closeJob && r.scheduledDispatchId === "d1" && r.tenancyId === "ten-1");
    // The record is written; closing is the caller's usual "mark complete" path.
    assert.equal(job(db).status, "assigned");
    assert.equal(latestOutcome(appt(db).history)!.outcome, "done");
  }
  {
    // No visit row yet (a date-only booking on the offer): one is made to hold the record.
    const { db, client } = seed({ appt: null });
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.ok(r.ok && r.visitDate === "2026-12-20");
    assert.equal(db.rows("work_order_appointments").length, 1);
    assert.equal(disp(db).scheduled_for, null);
  }
  {
    const { client } = seed({ job: { status: "completed" } });
    assert.deepEqual(await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now }), { ok: false, code: "closed" });
    // Another account's job is not found.
    assert.deepEqual(await applyVisitOutcome(client, { orgId: ORG, workOrderId: "jx", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now }), { ok: false, code: "notfound" });
  }
  {
    // A failed first write changes nothing and says so.
    const { db, client } = seed();
    db.failNext = { table: "work_order_appointments", op: "update" };
    const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.deepEqual(r, { ok: false, code: "save_failed" });
    assert.equal(job(db).status, "assigned");
    // A failed later write is reported, and the retry finishes without a second visit.
    db.failNext = { table: "work_order_dispatches", op: "update" };
    const r2 = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.deepEqual(r2, { ok: false, code: "save_failed" });
    const r3 = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.ok(r3.ok && r3.duplicate);
    assert.equal(disp(db).scheduled_for, null);
    assert.equal(outcomeEntries(appt(db).history).length, 1);
  }

  // --- Is it fixed? ---------------------------------------------------------------------
  {
    const { db, client } = seed({ job: { status: "completed", completed_on: "2026-12-20" } });
    const view = (await loadFixCheck(client, "tenant-tok", today))!;
    assert.deepEqual(view.check, { state: "ask" });
    assert.equal(await loadFixCheck(client, "nope", today), null);
    // Yes stamps it verified; the job stays closed.
    const yes = await recordFixAnswer(client, { token: "tenant-tok", answer: "yes", words: null, today, nowIso: now });
    assert.deepEqual(yes, { ok: true, answer: "yes", reopened: false });
    assert.equal(job(db).status, "completed");
    assert.equal((await loadFixCheck(client, "tenant-tok", today))!.check.state, "verified");
    // One answer per close.
    assert.deepEqual(await recordFixAnswer(client, { token: "tenant-tok", answer: "no", words: "x", today, nowIso: now }), { ok: false, code: "not_open" });
  }
  {
    const { db, client } = seed({ job: { status: "completed", completed_on: "2026-12-20" } });
    db.writes = [];
    // No, from one unit of a building visit: the job reopens with their words.
    const no = await recordFixAnswer(client, { token: "unit-tok", answer: "no", words: "still cold at night", today, nowIso: now });
    assert.deepEqual(no, { ok: true, answer: "no", reopened: true });
    assert.equal(job(db).status, "in_progress");
    assert.equal(job(db).completed_on, null);
    const state = fixCheckState({ jobStatus: "in_progress", completedOn: null, history: appt(db).history, today });
    // The close date that reopening clears is kept in the record.
    assert.deepEqual(state, { state: "not_fixed", at: now, words: "still cold at night", where: "12 Elm St, Unit B", wasCompletedOn: "2026-12-20" });
    // Nothing went to a trade: the offer row was never written, and the trade's page shows no tenant words.
    assert.deepEqual(db.writes.map((w) => w.table).sort(), ["work_order_appointments", "work_orders"]);
    assert.ok(db.writes.every((w) => w.hadOrgFilter));
    assert.ok(!JSON.stringify(await loadTradeOutcomeView(client, "trade-tok", today)).includes("cold"));
    assert.deepEqual((await loadContractorFollowUps(client, ORG, today, Date.parse(now))).map((f) => f.kind), ["not_fixed"]);
    // An open job is not asked.
    assert.deepEqual(await recordFixAnswer(client, { token: "tenant-tok", answer: "yes", words: null, today, nowIso: now }), { ok: false, code: "not_open" });
  }
  {
    // A failed save reports it and leaves the job closed.
    const { db, client } = seed({ job: { status: "completed", completed_on: "2026-12-20" } });
    db.failNext = { table: "work_order_appointments", op: "update" };
    assert.deepEqual(await recordFixAnswer(client, { token: "tenant-tok", answer: "no", words: "still cold", today, nowIso: now }), { ok: false, code: "save_failed" });
    assert.equal(job(db).status, "completed");
  }

  // --- Gate blocker 2: a trade cannot clear a visit that is still ahead ---------------------
  {
    const { db, client } = seed({ appt: { chosen_date: "2026-12-28" }, disp: { scheduled_for: "2026-12-28" }, job: { scheduled_for: "2026-12-28" } });
    for (const outcome of ["not_finished", "done"] as const) {
      const r = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
      assert.deepEqual(r, { ok: false, code: "not_booked" }, `a trade's ${outcome} for a future visit is refused on the server`);
    }
    assert.equal(appt(db).status, "confirmed");
    assert.equal(appt(db).chosen_date, "2026-12-28");
    assert.equal(disp(db).scheduled_for, "2026-12-28");
    assert.equal(job(db).status, "assigned");
    assert.deepEqual(db.writes, [], "nothing was written");
    // The landlord may still record it (the trade came early).
    const early = await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.ok(early.ok && early.visitDate === today);
  }
  {
    // No booked day at all (only a booked offer with no date): not the trade's to report.
    const { client } = seed({ appt: { status: "collecting", chosen_date: null }, disp: { scheduled_for: null }, job: { scheduled_for: null } });
    assert.deepEqual(await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" }), { ok: false, code: "not_booked" });
  }
  {
    // Gate: the duplicate check runs before the booked-day check, so a trade's
    // double tap (the first tap already cleared the booking) is harmless.
    const { db, client } = seed();
    const args = { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }, "trade"), by: "trade" as const, today, nowIso: now, tradeDispatchId: "d1" };
    assert.ok((await applyVisitOutcome(client, args)).ok);
    const tap2 = await applyVisitOutcome(client, args);
    assert.ok(tap2.ok && tap2.duplicate, "the second tap is the same result, not an error");
    assert.equal(outcomeEntries(appt(db).history).length, 1);
    // Much later the same press is a new report, and with nothing booked it is refused.
    const later = await applyVisitOutcome(client, { ...args, nowIso: "2026-12-21T18:00:00.000Z" });
    assert.deepEqual(later, { ok: false, code: "not_booked" });
  }

  // --- Gate blocker 3: one trade's "done" does not stick to the next trade -------------------
  {
    const { db, client } = seed();
    await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done", note: "trade A private detail" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    // The landlord cancels trade A and books trade B.
    disp(db).dispatch_status = "cancelled";
    db.rows("work_order_dispatches").push({ id: "d2", organization_id: ORG, work_order_id: "j1", dispatch_status: "scheduled", scheduled_for: "2026-12-21", trade_name_snapshot: "Pipe Pros", trade_access_token: "trade-tok-b", token_expires_at: far, offered_at: now });
    appt(db).chosen_date = "2026-12-21";
    const viewB = (await loadTradeOutcomeView(client, "trade-tok-b", today))!;
    assert.equal(viewB.saidDone, false, "trade B is not shown as having said done");
    assert.equal(viewB.canReport, true);
    // Gate: trade A's note is not shown to trade B.
    assert.ok(!JSON.stringify(viewB.carry).includes("trade A private detail"));
    assert.deepEqual((await loadContractorFollowUps(client, ORG, "2026-12-21", Date.parse(now))).map((f) => f.kind), []);
  }

  // --- Gate blocker 4: one unit's "yes" does not answer for the building ------------------------
  {
    const { db, client } = seed({ job: { status: "completed", completed_on: "2026-12-20" } });
    assert.deepEqual(await recordFixAnswer(client, { token: "unit-tok", answer: "yes", words: null, today, nowIso: now }), { ok: true, answer: "yes", reopened: false });
    const entry = (appt(db).history as Row[]).find((e) => e.kind === "fix_check")!;
    assert.equal(entry.unit_id, "u1");
    assert.equal((await loadFixCheck(client, "unit-tok", today, Date.parse(now)))!.check.state, "verified");
    assert.equal((await loadFixCheck(client, "unit-tok-2", today, Date.parse(now)))!.check.state, "ask", "unit C is still asked");
    assert.equal((await loadFixCheck(client, "tenant-tok", today, Date.parse(now)))!.check.state, "ask");
    assert.deepEqual(fixSummary({ jobStatus: "completed", completedOn: "2026-12-20", history: appt(db).history, today, unitCount: 2 }), { state: "units", yes: 1, of: 2 });
    // Unit C says no: the job reopens although unit B said yes.
    assert.deepEqual(await recordFixAnswer(client, { token: "unit-tok-2", answer: "no", words: "still dripping", today, nowIso: "2026-12-21T16:00:00.000Z" }), { ok: true, answer: "no", reopened: true });
    assert.equal(job(db).status, "in_progress");
    assert.equal(fixCheckState({ jobStatus: "in_progress", completedOn: null, history: appt(db).history, today }).state, "not_fixed");
  }
  {
    // Gate: an expired link is not asked and cannot answer; a closed job with no close date is not asked.
    const { db, client } = seed({ job: { status: "completed", completed_on: "2026-12-20" }, appt: { token_expires_at: "2026-12-21T00:00:00.000Z" } });
    assert.equal((await loadFixCheck(client, "tenant-tok", today, Date.parse(now)))!.linkExpired, true);
    assert.deepEqual(await recordFixAnswer(client, { token: "tenant-tok", answer: "no", words: "still cold", today, nowIso: now }), { ok: false, code: "not_open" });
    assert.equal(job(db).status, "completed");
    const { client: c2 } = seed({ job: { status: "completed", completed_on: null } });
    assert.deepEqual(await recordFixAnswer(c2, { token: "tenant-tok", answer: "yes", words: null, today, nowIso: now }), { ok: false, code: "not_open" });
  }

  // --- Gate: the history is read, changed and written back under a guard -------------------------
  {
    // Another writer adds an entry between this code's read and its write.
    // Without the guard the other entry would be overwritten and lost.
    const { db, client } = seed({ job: { status: "completed", completed_on: "2026-12-20" } });
    db.raceBefore = {
      table: "work_order_appointments",
      change: (rows) => {
        const r = rows.find((x) => x.id === "a1")!;
        r.history = [...(r.history as unknown[]), { kind: "prompted", key: "other-writer", at: now }];
        r.updated_at = "2026-12-21T14:59:59.000Z";
      },
    };
    assert.deepEqual(await recordFixAnswer(client, { token: "tenant-tok", answer: "yes", words: null, today, nowIso: now }), { ok: true, answer: "yes", reopened: false });
    const kinds = (appt(db).history as Row[]).map((e) => e.kind ?? "old");
    assert.deepEqual(kinds, ["old", "prompted", "fix_check"], "the other writer's entry survived and ours was added after a retry");
    assert.equal(db.writes.filter((w) => w.table === "work_order_appointments").length, 2, "one refused write, one retry");
    // Two writers in a row: it gives up and says so, rather than overwrite.
    const { db: db2, client: c2 } = seed();
    let n = 0;
    const bump = { table: "work_order_appointments", change: (rows: Row[]) => { n += 1; rows[0].updated_at = `race-${n}`; if (n < 2) db2.raceBefore = bump; } };
    db2.raceBefore = bump;
    assert.deepEqual(await applyVisitOutcome(c2, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now }), { ok: false, code: "save_failed" });
    assert.equal(outcomeEntries(appt(db2).history).length, 0);
    assert.equal(job(db2).status, "assigned");
  }

  // --- Gate blocker 6: a cancelled or declined offer does not leave a confirmed visit -------------
  {
    const { db, client } = seed();
    db.writes = [];
    const r = await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: now, reason: "offer_cancelled" });
    assert.deepEqual(r, { ok: true, toldDay: "2026-12-20" });
    // The reminder cron reads only the visit row: it must no longer be a confirmed visit.
    assert.equal(appt(db).status, "collecting");
    assert.equal(appt(db).chosen_date, null);
    assert.equal(appt(db).chosen_start_minute, null);
    assert.equal(appt(db).trade_confirmed_at, null);
    assert.equal(appt(db).reminder_1d_sent_at, null);
    const last = (appt(db).history as Row[]).at(-1)!;
    assert.deepEqual({ d: last.date, s: last.start, r: last.reason, at: last.cancelled_at }, { d: "2026-12-20", s: 540, r: "offer_cancelled", at: now });
    for (const u of db.rows("work_order_appointment_units")) assert.equal(u.link_sent_at, null);
    assert.equal(job(db, "j2").scheduled_for, null);
    // The landlord is told the day; nobody is messaged (this file cannot send, pinned in the other test).
    assert.deepEqual(visitCalledOff(appt(db).history, null), { day: "2026-12-20", at: now });
    assert.ok(db.writes.every((w) => w.hadOrgFilter));
    // Nothing confirmed: nothing to release, nothing written.
    db.writes = [];
    assert.deepEqual(await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: "2026-12-21T19:00:00.000Z", reason: "offer_declined" }), { ok: true, toldDay: null });
    assert.deepEqual(db.writes, []);
    const { client: c3 } = seed({ appt: null });
    assert.deepEqual(await releaseVisitForEndedOffer(c3, { orgId: ORG, workOrderId: "j1", nowIso: now, reason: "offer_declined" }), { ok: true, toldDay: null });
  }
  {
    const reminder = readFileSync("app/api/cron/appointment-reminder/route.ts", "utf8");
    assert.ok(reminder.includes('.eq("status", "confirmed")') || /status.*confirmed/.test(reminder), "the reminder cron only acts on confirmed visits");
    const m = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
    const part = (name: string) => m.slice(m.indexOf(`export async function ${name}(`), m.indexOf("\nexport async function ", m.indexOf(`export async function ${name}(`) + 10));
    assert.match(part("cancelDispatch"), /releaseVisitForEndedOffer\(supabase, \{[^}]*reason: "offer_cancelled" \}\)/);
    assert.match(part("cancelDispatch"), /disp=cancelled_told&told=\$\{toldDay\}/);
    assert.match(part("sendToStandin"), /releaseVisitForEndedOffer\(supabase, \{[^}]*reason: "sent_to_standin" \}\)/);
    assert.match(part("sendToStandin"), /clearBookedDates\(supabase, \{[^}]*job: true, offer: false \}\)/);
    const t = readFileSync("app/job/[token]/actions.ts", "utf8");
    const dec = t.slice(t.indexOf("export async function declineDispatch("), t.indexOf("export async function submitDispatchQuote("));
    assert.match(dec, /releaseVisitForEndedOffer\(admin, \{[^}]*reason: "offer_declined" \}\)/);
    // None of the three messages the tenant about it.
    for (const src of [part("cancelDispatch"), dec]) assert.ok(!/sendTenantMessageEmail|emailJobTenants|sendVisitMessage|\.tenant"/.test(src));
    const pg = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
    assert.match(pg, /searchParams\.disp === "cancelled_told"[\s\S]{0,120}calledOffLine\(toldDay\)/);

    // Gate: completeDispatch checks the job write before the tenant is emailed "done".
    const cd = part("completeDispatch");
    assert.ok(cd.indexOf("if (closeErr)") > 0 && cd.indexOf("if (closeErr)") < cd.indexOf('eventKey: "dispatch.completed.tenant"'));
    assert.match(cd, /if \(jobClosed && ctx\.tenantEmail\)/);
    // Gate: clearAppointment resets the reminder stamps.
    assert.match(part("clearAppointment"), /\.\.\.REMINDER_RESET,[\s\S]{0,160}\.eq\("organization_id", org\.id\)/);
    // Gate: the maintenance queries this lane touched name the account.
    for (const name of ["completeDispatch", "cancelDispatch", "clearAppointment", "setWorkOrderStatus"]) {
      assert.ok((part(name).match(/\.eq\("organization_id", (?:org|statusOrg)\.id\)/g) ?? []).length >= 1, `${name} names the account`);
    }
  }

  // --- Final gate blocker: the old notice of entry must stop counting after a release --------------
  {
    const { db, client } = seed();
    // Trade A's visit: Dec 20, 9 to 12. Each unit was emailed a valid written notice for it.
    const notice = (unit: string): Row => ({ id: `n-${unit}`, organization_id: ORG, appointment_id: "a1", unit_id: unit, property_id: `p-${unit}`, kind: "notice", valid_notice: true, method: "email", sent_to: 1, entry_date: "2026-12-20", window_start_minute: 540, window_end_minute: 720, created_at: "2026-12-18T10:00:00.000Z" });
    db.tables.entry_notices = [notice("u1"), notice("u2")];
    for (const u of db.rows("work_order_appointment_units")) u.property_id = `p-${u.id}`;
    // Trade B rebooked the same day inside the old window.
    const rebook = { date: "2026-12-20", start: 600, end: 660 };
    const log = () => db.rows("entry_notices") as unknown as NoticeLogRow[];
    assert.deepEqual(noticedUnitIds(log(), rebook).sort(), ["u1", "u2"], "before the release the old notice counts");
    db.clock = "2026-12-19T09:00:00.000Z";
    const r = await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: "2026-12-19T09:00:00.000Z", reason: "offer_cancelled" });
    assert.deepEqual(r, { ok: true, toldDay: "2026-12-20" });
    // The blocker: with no `cancel` row logged, this list would still be ["u1", "u2"].
    assert.deepEqual(noticedUnitIds(log(), rebook), [], "after the release the old notice no longer counts");
    const cancels = db.rows("entry_notices").filter((n) => n.kind === "cancel");
    assert.equal(cancels.length, 2);
    for (const c of cancels) {
      assert.deepEqual({ v: c.valid_notice, m: c.method, s: c.sent_to, o: c.organization_id, a: c.appointment_id }, { v: false, m: "none", s: 0, o: ORG, a: "a1" });
      assert.ok(typeof c.subject === "string" && typeof c.body === "string" && c.unit_id && c.property_id);
    }
    // A fresh notice sent for the new booking counts again.
    db.tables.entry_notices.push({ ...notice("u1"), id: "n-new", window_start_minute: 600, window_end_minute: 660, created_at: "2026-12-19T10:00:00.000Z" });
    assert.deepEqual(noticedUnitIds(log(), rebook), ["u1"]);
    // A failed insert is reported.
    const { db: db2, client: c2 } = seed();
    db2.failNext = { table: "entry_notices", op: "insert" };
    assert.deepEqual(await releaseVisitForEndedOffer(c2, { orgId: ORG, workOrderId: "j1", nowIso: now, reason: "offer_declined" }), { ok: false, toldDay: "2026-12-20" });
    // "Not finished" and "nobody came" void the old notice the same way: a return visit needs its own.
    const { db: db3, client: c3 } = seed();
    db3.tables.entry_notices = [notice("u1")];
    db3.clock = now;
    await applyVisitOutcome(c3, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord", today, nowIso: now });
    assert.deepEqual(noticedUnitIds(db3.rows("entry_notices") as unknown as NoticeLogRow[], { date: "2026-12-20", start: 660, end: 700 }), []);
    db3.failNext = { table: "entry_notices", op: "insert" };
    const { db: db4, client: c4 } = seed();
    db4.failNext = { table: "entry_notices", op: "insert" };
    assert.deepEqual(await applyVisitOutcome(c4, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "no_show" }), by: "landlord", today, nowIso: now }), { ok: false, code: "save_failed" });
  }
  {
    // Final gate 6: the two older history writes use the same guarded helper and the same cap.
    const m = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
    assert.ok(!m.includes(".slice(-20)"), "no history write cuts the list to 20");
    const part = (name: string, kw = "async function") => m.slice(m.indexOf(`${kw} ${name}(`), m.indexOf("\nexport async function ", m.indexOf(`${kw} ${name}(`) + 10));
    assert.match(part("applyBuildingTime"), /guardedVisitWrite<true>\(supabase, \{ orgId: org\.id, appointmentId, nowIso \}[\s\S]*appendHistory\(row\.history, \{ \.\.\.old, replaced_at: nowIso \}\)[\s\S]*if \(!moved\.ok\) return "save_failed"/);
    assert.match(part("cancelBuildingVisit", "export async function"), /guardedVisitWrite<true>\(supabase, \{ orgId: org\.id, appointmentId: appt\.id, nowIso \}[\s\S]*appendHistory\(row\.history, \{ date: c!\.chosen_date[\s\S]*if \(!dropped\.ok\) redirect/);
    assert.equal(HISTORY_CAP, 40);
  }

  // --- Round 3, fix 1: a retry after a failed unit update or void still voids the notice ----------
  {
    const notice = (unit: string): Row => ({ id: `n-${unit}`, organization_id: ORG, appointment_id: "a1", unit_id: unit, property_id: `p-${unit}`, kind: "notice", valid_notice: true, method: "email", sent_to: 1, entry_date: "2026-12-20", window_start_minute: 540, window_end_minute: 720, created_at: "2026-12-18T10:00:00.000Z" });
    const later = { date: "2026-12-20", start: 600, end: 660 };
    const args = { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "not_finished" }), by: "landlord" as const, today, nowIso: now };
    for (const failing of ["entry_notices", "work_order_appointment_units"] as const) {
      const { db, client } = seed();
      db.tables.entry_notices = [notice("u1"), notice("u2")];
      db.failNext = { table: failing, op: failing === "entry_notices" ? "insert" : "update" };
      assert.deepEqual(await applyVisitOutcome(client, args), { ok: false, code: "save_failed" });
      assert.deepEqual(noticedUnitIds(db.rows("entry_notices") as unknown as NoticeLogRow[], later).sort(), ["u1", "u2"], "the first try left the old notice counting");
      // The retry is a duplicate (the visit is already on record). It must still void.
      const retry = await applyVisitOutcome(client, args);
      assert.ok(retry.ok && retry.duplicate);
      assert.deepEqual(noticedUnitIds(db.rows("entry_notices") as unknown as NoticeLogRow[], later), [], `after the retry the old notice no longer counts (${failing} failed first)`);
      assert.equal(outcomeEntries(appt(db).history).length, 1);
      for (const u of db.rows("work_order_appointment_units")) assert.equal(u.link_sent_at, null);
      // Voiding twice is harmless: a third press adds cancel rows and changes nothing else.
      await applyVisitOutcome(client, args);
      assert.ok(db.rows("entry_notices").filter((n) => n.kind === "cancel").length >= 4);
      assert.deepEqual(noticedUnitIds(db.rows("entry_notices") as unknown as NoticeLogRow[], later), []);
      // And a fresh notice after them counts.
      db.rows("entry_notices").push({ ...notice("u1"), id: "fresh", window_start_minute: 600, window_end_minute: 660, created_at: "2026-12-22T10:00:00.000Z" });
      assert.deepEqual(noticedUnitIds(db.rows("entry_notices") as unknown as NoticeLogRow[], later), ["u1"]);
    }
  }
  // --- Round 3, fix 2: a retry of the release reaches the void -------------------------------------
  {
    const notice = (unit: string): Row => ({ id: `n-${unit}`, organization_id: ORG, appointment_id: "a1", unit_id: unit, property_id: `p-${unit}`, kind: "notice", valid_notice: true, method: "email", sent_to: 1, entry_date: "2026-12-20", window_start_minute: 540, window_end_minute: 720, created_at: "2026-12-18T10:00:00.000Z" });
    const later = { date: "2026-12-20", start: 600, end: 660 };
    const { db, client } = seed();
    db.tables.entry_notices = [notice("u1"), notice("u2")];
    db.failNext = { table: "entry_notices", op: "insert" };
    assert.deepEqual(await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: now, reason: "offer_cancelled" }), { ok: false, toldDay: "2026-12-20" });
    assert.equal(appt(db).status, "collecting"); // the visit is already released
    assert.deepEqual(noticedUnitIds(db.rows("entry_notices") as unknown as NoticeLogRow[], later).sort(), ["u1", "u2"], "the failed void left the notice counting");
    // The retry: nothing is confirmed any more, but it still reaches the void.
    const retry = await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: "2026-12-21T15:02:00.000Z", reason: "offer_cancelled" });
    assert.deepEqual(retry, { ok: true, toldDay: "2026-12-20" });
    assert.deepEqual(noticedUnitIds(db.rows("entry_notices") as unknown as NoticeLogRow[], later), [], "the retry voided the old notice");
    assert.equal((appt(db).history as Row[]).filter((e) => e.reason === "offer_cancelled").length, 1, "no second called-off entry");
    // Hours later it is not a retry: a later release with nothing confirmed touches nothing
    // (so units asked again in between keep their answers).
    db.rows("work_order_appointment_units")[0].answered_at = "new answer";
    db.writes = [];
    assert.deepEqual(await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: "2026-12-21T19:00:00.000Z", reason: "offer_declined" }), { ok: true, toldDay: null });
    assert.deepEqual(db.writes, []);
    assert.equal(db.rows("work_order_appointment_units")[0].answered_at, "new answer");
  }

  // --- Round 3: the sweep claims before it sends, and gives a claim back -----------------------------
  {
    const { db, client } = seed();
    const nowMs = Date.parse(now);
    const due = followUpsForSweep(await loadContractorFollowUps(client, ORG, today, nowMs), 10, today);
    assert.deepEqual(due.map((f) => f.key), ["visit-outcome:j1:2026-12-20"]);
    // Two runs at once: both read "not raised", the first claim wins, the second gets none.
    const first = await claimFollowUps(client, ORG, due, now);
    const second = await claimFollowUps(client, ORG, due, now);
    assert.deepEqual([first.length, second.length], [1, 0], "one run sends, the other does not");
    assert.ok(promptedKeys(appt(db).history).has("visit-outcome:j1:2026-12-20"));
    assert.deepEqual(followUpsForSweep(await loadContractorFollowUps(client, ORG, today, nowMs), 10, today), [], "claimed means not raised again");
    // A racing writer between the read and the claim: the claim re-reads and still claims once.
    const { db: db2, client: c2 } = seed();
    db2.raceBefore = { table: "work_order_appointments", change: (rows) => { rows[0].history = stampPrompted(rows[0].history, ["visit-outcome:j1:2026-12-20"], now); rows[0].updated_at = "raced"; } };
    assert.deepEqual(await claimFollowUps(c2, ORG, due, now), [], "the other runner claimed it in between");
    assert.equal((appt(db2).history as Row[]).filter((e) => e.kind === "prompted").length, 1);
    // The send reached nobody: the claim is given back and the next run raises it again.
    assert.equal(await releaseFollowUps(client, ORG, first, now), true);
    assert.ok(!promptedKeys(appt(db).history).has("visit-outcome:j1:2026-12-20"));
    assert.equal((appt(db).history as Row[]).length, 1, "only the stamp was removed");
    assert.equal(followUpsForSweep(await loadContractorFollowUps(client, ORG, today, nowMs), 10, today).length, 1);
    // A job with no visit row: the claim makes one to hold the stamp.
    const { db: db3, client: c3 } = seed({ appt: null });
    const due3 = followUpsForSweep(await loadContractorFollowUps(c3, ORG, today, nowMs), 10, today);
    assert.equal((await claimFollowUps(c3, ORG, due3, now)).length, 1);
    assert.equal(db3.rows("work_order_appointments").length, 1);
    // A failed claim write claims nothing, so nothing is sent.
    const { db: db4, client: c4 } = seed();
    db4.failNext = { table: "work_order_appointments", op: "update" };
    assert.deepEqual(await claimFollowUps(c4, ORG, due, now), []);
    assert.ok(db.writes.every((w) => w.hadOrgFilter) && db3.writes.every((w) => w.hadOrgFilter));
  }
  {
    // The route: landlord only, claim before send, release on a failed send, registered in both lists.
    const route = readFileSync("app/api/cron/visit-outcome-followups/route.ts", "utf8");
    const claimAt = route.indexOf("await claimFollowUps(");
    const sendAt = route.indexOf("await sendOrgNotification(");
    const releaseAt = route.indexOf("await releaseFollowUps(");
    assert.ok(claimAt > 0 && sendAt > claimAt && releaseAt > sendAt);
    assert.match(route, /if \(shouldRetrySend\(result\)\) \{[\s\S]{0,200}releaseFollowUps/);
    assert.match(route, /eventKey: EVENT_KEY,\s*operatorFallback,/);
    assert.ok(!/audienceEmail|sendSms|sendTenantMessageEmail|sendTradeDispatchInvite|tenant_email|trade_email/.test(route), "no tenant and no trade is contacted");
    assert.ok(!/\.update\(|\.insert\(|\.delete\(|work_order_dispatches|quote_cents/.test(route), "it writes nothing itself: no dispatch, no approval");
    assert.match(route, /if \(!isEventEnabled\(settingByOrg\.get\(org\.id\) \?\? null\)\)[\s\S]{0,160}continue;/);
    assert.ok(route.indexOf("isEventEnabled(settingByOrg") < claimAt, "an account with the message off is skipped before any claim");
    assert.match(route, /if \(dry\) \{[\s\S]{0,200}continue;/);
    assert.ok(route.indexOf("if (dry)") < claimAt);
    assert.match(route, /req\.headers\.get\("authorization"\) === `Bearer \$\{secret\}`/);
    const sweeps = readFileSync("lib/cron-sweeps.ts", "utf8");
    const yml = readFileSync(".github/workflows/reminders.yml", "utf8");
    assert.ok(sweeps.includes('"/api/cron/visit-outcome-followups",') && yml.includes("/api/cron/visit-outcome-followups"));
    // Late rent is the rent lane's to register. Whatever it has done, the two lists agree.
    assert.equal(sweeps.includes('"/api/cron/late-rent"'), yml.includes("/api/cron/late-rent"), "late rent is in both sweep lists or in neither");
    // The columns the sweep reads and writes already exist in the migrations: no migration is needed.
    const { readdirSync } = await import("node:fs");
    const mig = readdirSync("supabase/migrations").map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
    for (const col of ["history", "booking_timezone", "notification_settings", "chosen_date", "offered_at", "work_order_appointments", "public_contact_email"]) assert.ok(mig.includes(col), col);
    const ev = getNotificationEvent("dispatch.followup.operator")!;
    assert.equal(ev.audience, "operator");
    assert.equal(ev.active, true);
    assert.equal(eventIsOn(ev, null), true, "on by default");
    for (const t of ["repair_count", "items", "dashboard_url"]) assert.ok(ev.tokens.includes(t) && `${ev.defaultSubject} ${ev.defaultBody}`.includes(`{{${t}}}`), t);
    // Late rent: the event and its owner lane exist, as the rent lane's report asked.
    const rent = getNotificationEvent("leasing.landlord_rent_late")!;
    assert.deepEqual([rent.audience, rent.lane, rent.label, rent.active], ["operator", "owner", "Rent not recorded in full", true]);
  }

  // --- Round 3 gate, blocker 1: a failed read is never read as "no result yet" ------------------
  {
    // The visit has a recorded "done" (the trade's report). With the visit read failing, the old
    // code saw no history and raised "The visit on Dec 20 has no result yet."
    const { db, client } = seed();
    await applyVisitOutcome(client, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    const nowMs = Date.parse(now);
    assert.deepEqual((await loadContractorFollowUps(client, ORG, "2026-12-21", nowMs)).map((f) => f.kind), ["trade_says_done"]);
    for (const table of ["work_order_appointments", "work_order_dispatches", "work_orders"]) {
      db.failRead = table;
      await assert.rejects(() => loadContractorFollowUps(client, ORG, "2026-12-21", nowMs), /could not read/, `${table} read failure must throw, not report`);
    }
    db.failRead = null;
    // A result recorded between the load and the claim is not still claimed.
    const { db: db2, client: c2 } = seed();
    const loaded = followUpsForSweep(await loadContractorFollowUps(c2, ORG, today, nowMs), 10, today);
    assert.deepEqual(loaded.map((f) => f.key), ["visit-outcome:j1:2026-12-20"]);
    await applyVisitOutcome(c2, { orgId: ORG, workOrderId: "j1", value: valid({ outcome: "done" }, "trade"), by: "trade", today, nowIso: now, tradeDispatchId: "d1" });
    assert.deepEqual(await claimFollowUps(c2, ORG, loaded, now), [], "a visit that now has a result is not claimed");
    assert.ok(!promptedKeys(appt(db2).history).has("visit-outcome:j1:2026-12-20"));
    // Other kinds are still claimed as before.
    const { client: c3 } = seed({ job: { status: "completed", completed_on: "2026-12-20" } });
    await recordFixAnswer(c3, { token: "tenant-tok", answer: "no", words: "still cold", today, nowIso: now });
    const nf = (await loadContractorFollowUps(c3, ORG, today, nowMs)).filter((f) => f.kind === "not_fixed");
    assert.equal((await claimFollowUps(c3, ORG, nf, now)).length, 1);
  }
  {
    // Blocker 2 and item 7, in the route.
    const route = readFileSync("app/api/cron/visit-outcome-followups/route.ts", "utf8");
    assert.match(route, /summary\.ok = summary\.failed === 0 && summary\.notReached === 0;\s*return NextResponse\.json\(summary\);\s*\}\s*$/, "ok is false when a send failed or an account threw");
    assert.match(route, /\} catch \(e\) \{\s*summary\.failed\+\+;/, "a thrown account counts as failed");
    assert.match(route, /not_sent: "delivery_failed"/);
    assert.ok(route.indexOf("summary.failed++;") < route.indexOf('not_sent: "delivery_failed"'));
    assert.match(route, /const TIME_BUDGET_MS = 40_000;/);
    assert.match(route, /if \(Date\.now\(\) - startedMs > TIME_BUDGET_MS\) \{[\s\S]{0,320}break;/);
    assert.ok(route.indexOf("TIME_BUDGET_MS) {") < route.indexOf("summary.orgs++;"), "the budget is checked before an account is started");
    // A quiet account is skipped before anything is claimed, so nothing is used up silently.
    const quietAt = route.indexOf("if (isQuietNotificationOrg(org.id))");
    assert.ok(quietAt > 0 && quietAt < route.indexOf("await loadContractorFollowUps(") && quietAt < route.indexOf("await claimFollowUps("));
    // The three test accounts are quiet, and nobody else changed.
    for (const id of ["5f9cfeb8-7c80-4522-ab34-3f856d6bf994", "70408bae-f5cd-413f-ab79-479c1137f0cf", "5adae41c-a15e-4492-8e4a-a493392b0b2c"]) assert.equal(isQuietNotificationOrg(id), true, id);
    assert.equal(isQuietNotificationOrg("921f7c08-98af-428f-a238-36f4a781b0de"), false, "Agile is never quiet");
    assert.equal(new Set(QUIET_NOTIFICATION_ORGANIZATION_IDS).size, QUIET_NOTIFICATION_ORGANIZATION_IDS.length);
    // The six accounts that were quiet before S882 are still quiet. (The list is written out here:
    // a test may only read files that are in the repository, or it fails on a clean checkout.)
    for (const id of [
      "b2cb4eab-9a29-4972-8fca-564dc8ca6a61",
      "9315e41e-1c03-43e3-9c8f-78563512f302",
      "b6fdceb7-e7f6-4f54-bbab-107ae5d3254a",
      "1d6a9dde-7fd7-46ac-ad36-6823dacaa2cf",
      "ad03ea5d-17ab-4b89-b030-345af1e0479d",
      "f06d6b49-b9b3-416d-b52b-11ac11f92584",
    ]) assert.equal(isQuietNotificationOrg(id), true, `no other entry changed: ${id}`);
  }
  // --- Round 3 gate, item 4: the 15-minute retry never wipes fresh answers -----------------------
  {
    const { db, client } = seed();
    assert.deepEqual(await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: now, reason: "offer_cancelled" }), { ok: true, toldDay: "2026-12-20" });
    // Five minutes later the landlord asks the units again and one answers.
    const u = db.rows("work_order_appointment_units")[0];
    u.link_sent_at = "2026-12-21T15:05:00.000Z";
    u.answered_at = "2026-12-21T15:07:00.000Z";
    u.entry_ok = true;
    db.writes = [];
    // A second offer ends inside the 15 minutes. It is not a retry.
    assert.deepEqual(await releaseVisitForEndedOffer(client, { orgId: ORG, workOrderId: "j1", nowIso: "2026-12-21T15:10:00.000Z", reason: "offer_declined" }), { ok: true, toldDay: null }, "no old tenant-was-told day is repeated");
    assert.deepEqual(db.writes, [], "nothing was written");
    assert.equal(u.answered_at, "2026-12-21T15:07:00.000Z");
    assert.equal(u.entry_ok, true);
    assert.equal(u.link_sent_at, "2026-12-21T15:05:00.000Z");
  }

  // --- The tenant's link lasts through the window -----------------------------------------
  {
    const { db, client } = seed();
    const nowMs = Date.parse(now);
    const t = await ensureFixCheckToken(client, { orgId: ORG, workOrderId: "j1", nowMs, newToken: () => "fresh" });
    assert.equal(t, "tenant-tok"); // the same link, never a new one
    assert.equal(appt(db).token_expires_at, "2027-01-20T15:00:00.000Z"); // 30 days
    appt(db).token_expires_at = "2027-03-01T00:00:00.000Z";
    await ensureFixCheckToken(client, { orgId: ORG, workOrderId: "j1", nowMs, newToken: () => "fresh" });
    assert.equal(appt(db).token_expires_at, "2027-03-01T00:00:00.000Z"); // never shortened
    const { db: db2, client: c2 } = seed({ appt: null });
    assert.equal(await ensureFixCheckToken(c2, { orgId: ORG, workOrderId: "j1", nowMs, newToken: () => "fresh" }), "fresh");
    assert.equal(db2.rows("work_order_appointments")[0].tenant_access_token, "fresh");
  }

  // --- Follow-ups are raised once -------------------------------------------------------------
  {
    const { db, client } = seed();
    const nowMs = Date.parse(now);
    const first = await loadContractorFollowUps(client, ORG, today, nowMs);
    assert.deepEqual(first.map((f) => [f.key, f.prompted]), [["visit-outcome:j1:2026-12-20", false]]);
    assert.equal(await markFollowUpsPrompted(client, ORG, first, now), 1);
    assert.ok(promptedKeys(appt(db).history).has("visit-outcome:j1:2026-12-20"));
    const second = await loadContractorFollowUps(client, ORG, today, nowMs);
    assert.deepEqual(second.map((f) => [f.key, f.prompted]), [["visit-outcome:j1:2026-12-20", true]]);
    await markFollowUpsPrompted(client, ORG, second, now);
    assert.equal((appt(db).history as unknown[]).length, 2); // stamped once
  }

  // --- Stale booked dates (second review) --------------------------------------------------------
  {
    const { db, client } = seed();
    assert.equal(await clearBookedDates(client, { orgId: ORG, workOrderId: "j1", nowIso: now, job: true, offer: true }), true);
    assert.equal(job(db).scheduled_for, null);
    assert.equal(disp(db).scheduled_for, null);
    assert.equal(disp(db).schedule_confirmed_at, null);
    assert.equal(disp(db).dispatch_status, "scheduled");
    assert.equal(job(db, "jx").scheduled_for, "2026-12-20");
    const { db: db2, client: c2 } = seed();
    assert.equal(await clearBookedDates(c2, { orgId: ORG, workOrderId: "j1", nowIso: now, job: true, offer: false }), true);
    assert.equal(job(db2).scheduled_for, null);
    assert.equal(disp(db2).scheduled_for, "2026-12-20");
    db2.failNext = { table: "work_orders", op: "update" };
    assert.equal(await clearBookedDates(c2, { orgId: ORG, workOrderId: "j1", nowIso: now, job: true, offer: false }), false);
    // A closed or cancelled offer is not touched.
    const { db: db3, client: c3 } = seed({ disp: { dispatch_status: "completed" } });
    await clearBookedDates(c3, { orgId: ORG, workOrderId: "j1", nowIso: now, job: false, offer: true });
    assert.equal(disp(db3).scheduled_for, "2026-12-20");
  }
  const maint = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
  const fn = (name: string) => {
    const a = maint.indexOf(`export async function ${name}(`);
    assert.ok(a > 0, name);
    const b = maint.indexOf("\nexport async function ", a + 10);
    return maint.slice(a, b > 0 ? b : undefined);
  };
  // 1. Clearing a visit clears the day on the job and the open offer, and checks the result.
  assert.match(fn("clearAppointment"), /clearBookedDates\(supabase, \{[\s\S]*job: true,[\s\S]*offer: true,[\s\S]*\}\);\s*if \(!datesCleared\) redirect/);
  // 2. Cancelling a building visit clears the offer's day as well.
  assert.match(fn("cancelBuildingVisit"), /clearBookedDates\(supabase, \{ orgId: org\.id, workOrderId, nowIso, job: true, offer: true \}\);\s*if \(!visitDatesCleared\) redirect/);
  assert.match(fn("cancelBuildingVisit"), /if \(foldedErr\) redirect/);
  // 3. A cancelled offer, and a declined one, do not leave a booked day on the job.
  assert.match(fn("cancelDispatch"), /clearBookedDates\(supabase, \{[\s\S]*job: true,[\s\S]*offer: false,[\s\S]*\}\);\s*if \(!jobDateCleared\)/);
  const tradeSide = readFileSync("app/job/[token]/actions.ts", "utf8");
  const decline = tradeSide.slice(tradeSide.indexOf("export async function declineDispatch("), tradeSide.indexOf("export async function submitDispatchQuote("));
  assert.match(decline, /ref\.status === "declined"[\s\S]*clearBookedDates\(admin, \{[^}]*job: true, offer: false \}\);\s*if \(!cleared\)/);

  console.log("test-s882c-outcome-server: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
