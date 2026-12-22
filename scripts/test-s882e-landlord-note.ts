// S882e: a forwarded email becomes property memory, and only the fact is kept.
// Synthetic text and a stubbed model: no real mail, no model call.
// Run: npx tsx scripts/test-s882e-landlord-note.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isTrustedAutoForward, senderAuthPasses } from "../lib/email-ingest";
import { forwardedFrom, readForwardedNote, resolveScopeFromText, scopeNoteFacts, streetOf, textFromHtml, unitWordsOf, type NoteInput, type NoteUnit } from "../lib/landlord-note";

const ORG = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const U1 = "11111111-1111-1111-1111-111111111111";
const U2 = "22222222-2222-2222-2222-222222222222";
const U3 = "33333333-3333-3333-3333-333333333333";
const U4 = "44444444-4444-4444-4444-444444444444";
const FOREIGN = "99999999-9999-9999-9999-999999999999";
const BK_ELM = "12 elm st, toronto, on";
const units: NoteUnit[] = [
  { id: U1, address: "12 Elm St, Unit 1 (Lower), Toronto, ON", building_key: BK_ELM },
  { id: U2, address: "12 Elm St, Unit 2 (Upper), Toronto, ON", building_key: BK_ELM },
  { id: U3, address: "120 Elm St, Toronto, ON", building_key: "120 elm st, toronto, on" },
  { id: U4, address: "88 Oak Avenue Unit 5, Windsor, ON", building_key: "88 oak ave, windsor, on" },
];

// --- the address rule ---------------------------------------------------------
assert.deepEqual(streetOf("506 Manning Avenue, Unit 2 (Lower), Toronto, ON M6G 2V9"), { number: "506", street: "manning" });
assert.deepEqual(streetOf("1 Bloor St E, Unit 4301, Toronto, ON"), { number: "1", street: "bloor" });
assert.deepEqual(streetOf("88 Oak Avenue Unit 5, Windsor, ON"), { number: "88", street: "oak" });
assert.equal(streetOf("Main Floor"), null);
assert.deepEqual(unitWordsOf("12 Elm St, Unit 1 (Lower), Toronto, ON"), { label: "1", places: ["lower"] });
// One building, a unit word picks the rental.
assert.deepEqual(resolveScopeFromText("Re: leak at 12 Elm Street unit 2. The stack is cast iron.", units), { propertyId: U2, buildingKey: BK_ELM, by: "address" });
assert.deepEqual(resolveScopeFromText("At 12 Elm the lower tenant has no heat.", units), { propertyId: U1, buildingKey: BK_ELM, by: "address" });
// One building, no unit word: the building, not a guess at a rental.
assert.deepEqual(resolveScopeFromText("The boiler at 12 Elm St was replaced.", units), { propertyId: null, buildingKey: BK_ELM, by: "address" });
// "12 Elm" must not match "120 Elm", and "112 Elm" must not match "12 Elm".
assert.equal(resolveScopeFromText("Visit booked for 120 Elm St.", units).propertyId, U3);
assert.deepEqual(resolveScopeFromText("Visit booked for 112 Elm St.", units), { propertyId: null, buildingKey: null, by: null });
// A building with one rental is that rental.
assert.equal(resolveScopeFromText("88 Oak Ave: the panel is 100 amp.", units).propertyId, U4);
// TWO BUILDINGS MATCHING GIVES NO SCOPE.
assert.deepEqual(resolveScopeFromText("I was at 12 Elm St and then 88 Oak Avenue today. The shut-off is seized.", units), { propertyId: null, buildingKey: null, by: null, ambiguous: true });
// Two units named in one building: the building only.
assert.deepEqual(resolveScopeFromText("12 Elm St, unit 1 and unit 2 share a stack.", units), { propertyId: null, buildingKey: BK_ELM, by: "address" });
// B4: a place word picks a rental only where it is plainly about a unit.
const mb: NoteUnit[] = [
  { id: U1, address: "40 Pine Rd, Main Floor, Toronto, ON", building_key: "40 pine rd, toronto, on" },
  { id: U2, address: "40 Pine Rd, Back Unit, Toronto, ON", building_key: "40 pine rd, toronto, on" },
  { id: U3, address: "40 Pine Rd, Basement, Toronto, ON", building_key: "40 pine rd, toronto, on" },
];
const building = { propertyId: null, buildingKey: "40 pine rd, toronto, on", by: "address" };
assert.deepEqual(resolveScopeFromText("At 40 Pine Rd the main water shut-off is behind the furnace.", mb), building, "main water shut-off is not the Main unit");
assert.deepEqual(resolveScopeFromText("40 Pine Rd: quote attached, please call me back.", mb), building, "call me back is not the Back unit");
assert.deepEqual(resolveScopeFromText("40 Pine Rd. The shut-off is in the basement, back wall.", mb), building, "in the basement is not the Basement unit");
assert.deepEqual(resolveScopeFromText("40 Pine main stack needs work.", mb), building, "a place word after the address must end there");
assert.equal(resolveScopeFromText("At 40 Pine Rd the main floor has no heat.", mb).propertyId, U1);
assert.equal(resolveScopeFromText("At 40 Pine Rd the back unit has no heat.", mb).propertyId, U2);
assert.equal(resolveScopeFromText("The basement tenant at 40 Pine Rd reports a leak.", mb).propertyId, U3);
assert.equal(resolveScopeFromText("Re: 40 Pine Rd, Basement\nThe sump pump is new.", mb).propertyId, U3);
assert.equal(resolveScopeFromText("Visit at 40 Pine Road (Main): panel is 100 amp.", mb).propertyId, U1);
// No address: a tenant sender points at their own rental; an unknown sender points nowhere.
assert.deepEqual(resolveScopeFromText("The tap in the kitchen drips again.", units, [U2]), { propertyId: U2, buildingKey: BK_ELM, by: "sender" });
assert.deepEqual(resolveScopeFromText("The tap in the kitchen drips again.", units, []), { propertyId: null, buildingKey: null, by: null });
assert.deepEqual(resolveScopeFromText("The tap in the kitchen drips again.", units, [U1, U2]), { propertyId: null, buildingKey: null, by: null });
// The building from the text, the rental from the sender, when the sender lives there.
assert.equal(resolveScopeFromText("12 Elm St has no hot water.", units, [U2]).propertyId, U2);
assert.equal(resolveScopeFromText("12 Elm St has no hot water.", units, [U4]).propertyId, null);

assert.equal(forwardedFrom("FYI\n\n---------- Forwarded message ---------\nFrom: Keystone Heating <office@keystone.example>\nDate: Mon\n\nHello"), "office@keystone.example");
assert.equal(forwardedFrom("> From: tenant.one@example.com\n> Hi"), "tenant.one@example.com");
assert.equal(forwardedFrom("no header here"), null);
assert.equal(textFromHtml("<p>The shut-off is <b>behind</b> the furnace.</p><style>x{}</style>"), "The shut-off is behind the furnace.");

// --- who may be read ------------------------------------------------------------
const allow = ["landlord@example.com"];
const known = ["office@keystone.example", "tenant.one@example.com"];
assert.equal(isTrustedAutoForward("office@keystone.example", "landlord@example.com capture@in.vacantless.com", allow, known), true);
assert.equal(isTrustedAutoForward("stranger@elsewhere.example", "landlord@example.com capture@in.vacantless.com", allow, known), false, "an unknown original sender is not read");
assert.equal(isTrustedAutoForward("office@keystone.example", "someone@else.example capture@in.vacantless.com", allow, known), false, "an unconfirmed mailbox is not read");
assert.equal(isTrustedAutoForward("office@keystone.example", "", allow, known), false);
assert.equal(isTrustedAutoForward("office@keystone.example", "landlord@example.com", allow, []), false);
const pass = { dkim: "pass", dkimDomain: "keystone.example", dmarc: "none", dmarcFrom: null };
assert.equal(senderAuthPasses("office@keystone.example", pass), true);
assert.equal(senderAuthPasses("office@keystone.example", { dkim: "pass", dkimDomain: "evil.example", dmarc: "none", dmarcFrom: null }), false, "another domain's signature proves nothing");
assert.equal(senderAuthPasses("office@keystone.example", { dkim: "fail", dkimDomain: "keystone.example", dmarc: "pass", dmarcFrom: "keystone.example" }), true);
assert.equal(senderAuthPasses("office@keystone.example", { dkim: "none", dkimDomain: null, dmarc: "none", dmarcFrom: null }), false);
assert.equal(senderAuthPasses("office@mail.keystone.example", pass), true);
assert.equal(senderAuthPasses("office@keystone.example", { dkim: "pass", dkimDomain: "example", dmarc: "none", dmarcFrom: null }), false);

// --- a small stand-in for the database that records every write ---------------------
type Row = Record<string, unknown>;
type Write = { table: string; op: string; payload: unknown };
function fakeAdmin(tables: Record<string, Row[]>, failOn: { table: string; op: string } | null = null) {
  const writes: Write[] = [];
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op = "select";
    let payload: Row | Row[] | null = null;
    const run = () => {
      const list = (tables[table] ??= []);
      if (failOn && failOn.table === table && failOn.op === op) return { data: null, error: { message: "forced failure", code: "XX000" } };
      if (op === "select") return { data: list.filter((r) => filters.every((f) => f(r))), error: null };
      writes.push({ table, op, payload });
      if (op === "insert") {
        const row = payload as Row;
        if (table === "property_fact_reads" && list.some((r) => r.organization_id === row.organization_id && r.source_ref === row.source_ref)) return { data: null, error: { message: "duplicate key", code: "23505" } };
        list.push({ ...row });
      } else if (op === "upsert") {
        for (const row of payload as Row[]) if (!list.some((r) => r.organization_id === row.organization_id && r.fact_key === row.fact_key)) list.push({ ...row });
      } else if (op === "update") {
        for (const r of list.filter((x) => filters.every((f) => f(x)))) Object.assign(r, payload);
      } else if (op === "delete") {
        tables[table] = list.filter((r) => !filters.every((f) => f(r)));
      }
      return { data: null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (p: Row) => ((op = "insert"), (payload = p), q),
      upsert: (p: Row[]) => ((op = "upsert"), (payload = p), q),
      update: (p: Row) => ((op = "update"), (payload = p), q),
      delete: () => ((op = "delete"), q),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
      limit: () => q,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve().then(run).then(res, rej),
    };
    return q;
  };
  return { admin: { from } as unknown as SupabaseClient, writes, tables };
}

const seed = () => ({
  properties: [
    ...units.map((u) => ({ ...u, organization_id: ORG, archived_at: null })),
    { id: FOREIGN, address: "12 Elm St, Unit 9, Toronto, ON", building_key: BK_ELM, organization_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", archived_at: null },
  ],
  trade_contacts: [{ id: "tr1", organization_id: ORG, name: "Keystone Heating", trade_type: "hvac", email: "office@keystone.example" }],
  tenants: [{ organization_id: ORG, name: "Rosalind Pereira", email: "tenant.one@example.com", tenancy_id: "ten1" }],
  tenancies: [{ id: "ten1", organization_id: ORG, property_id: U2, status: "active" }],
  property_fact_reads: [] as Row[],
  property_facts: [] as Row[],
});

const BODY = [
  "Hi, following up on our visit to 12 Elm Street unit 2 this morning.",
  "The main water shut-off is behind the furnace in the basement, on the left wall.",
  "The boiler is a Weil-McLain installed in 2019 and the expansion tank is new.",
  "Rosalind let us in at nine. You can reach me at 416-555-0142 or office@keystone.example.",
  "The unit above has a cast iron stack that will need replacing within five years.",
  "Thanks, Keystone Heating",
].join("\n");
const SUBJECT = "Fwd: Visit summary, 12 Elm Street unit 2";
const base: NoteInput = {
  from: "landlord@example.com", xForwardedFor: "", allowlist: allow, loop: false,
  auth: { dkim: "none", dkimDomain: null, dmarc: "none", dmarcFrom: null },
  subject: SUBJECT, text: `---------- Forwarded message ---------\nFrom: Keystone Heating <office@keystone.example>\n\n${BODY}`, html: "",
};
// What the stubbed model answers. It includes things the code must refuse.
const REPLY = JSON.stringify({
  facts: [
    { subject: "plumbing", item: "shut-off", body: "The main water shut-off is behind the furnace in the basement.", quote: "The main water shut-off is behind the furnace in the basement", property_id: U1, trade_contact_id: "tr1", observed_on: null, confidence: 90 },
    { subject: "heating", item: "boiler", body: "The boiler is a Weil-McLain installed in 2019.", quote: "The boiler is a Weil-McLain installed in 2019", property_id: FOREIGN, trade_contact_id: null, observed_on: "2026-12-20", confidence: 85 },
    { subject: "access", item: null, body: "Rosalind lets trades in at nine.", quote: "Rosalind let us in at nine", property_id: U2, confidence: 70 },
    { subject: "trade", item: null, body: "Keystone Heating can be reached at 416-555-0142.", quote: "You can reach me at 416-555-0142", property_id: U2, confidence: 70 },
    { subject: "trade", item: null, body: "Write to the office address for quotes.", quote: "office@keystone.example", property_id: U2, confidence: 70 },
    { subject: "plumbing", item: "stack", body: "The stack is copper and was replaced last year.", quote: "The stack is copper and was replaced last year", property_id: U2, confidence: 70 },
  ],
});

async function main() {
  const calls: string[] = [];
  const model = async (a: { system: string; content: string }) => {
    calls.push(a.content);
    return REPLY;
  };

  // The switch is OFF by default: nothing is read, nothing is written, no call.
  delete process.env.PROPERTY_MEMORY_EMAIL;
  let db = fakeAdmin(seed());
  let r = await readForwardedNote(db.admin, ORG, base, { callModel: model, today: "2026-12-21" });
  assert.deepEqual(r, { handled: null, stored: 0, calls: 0 });
  assert.equal(db.writes.length, 0);
  assert.equal(calls.length, 0);

  process.env.PROPERTY_MEMORY_EMAIL = "on"; // this test process only

  // A hand forward from a confirmed sender is read once.
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, base, { callModel: model, today: "2026-12-21" });
  assert.deepEqual(r, { handled: "note_read", stored: 2, calls: 1 });
  assert.equal(calls.length, 1);
  const sent = JSON.parse(calls[0]) as { units: { id: string }[]; source_kind: string; text: string };
  assert.deepEqual(sent.units.map((u) => u.id), [U2], "the rule found the rental, so only it is offered");
  assert.equal(sent.source_kind, "trade_message", "the original sender is a trade of this account");
  assert.ok(!JSON.stringify(sent.units).includes(FOREIGN), "another account's rental is never offered");
  const facts = db.tables.property_facts;
  assert.equal(facts.length, 2);
  // The rule match wins over the model: the model said unit 1 and another account's rental.
  assert.ok(facts.every((f) => f.property_id === U2 && f.organization_id === ORG));
  assert.ok(facts.every((f) => f.read_by === "ai" && !("confirmed_at" in f) && f.audience === "landlord" && f.source_kind === "trade_message"), "rows land unconfirmed and landlord only");
  assert.deepEqual(facts.map((f) => f.subject).sort(), ["heating:boiler", "plumbing:shut_off"]);
  assert.equal(facts.find((f) => f.subject === "plumbing:shut_off")!.observed_on, "2026-12-21");
  assert.equal(facts.find((f) => f.subject === "heating:boiler")!.observed_on, "2026-12-20");
  // Dropped: the tenant's name, the phone, the email, and a quote that is not in the text.
  const kept = JSON.stringify(facts);
  assert.ok(!/rosalind|pereira|416-555|@keystone|copper/i.test(kept), kept);

  // NO WRITE CARRIES THE BODY, THE SUBJECT, A HEADER OR AN ADDRESS.
  const assertNoBody = (writes: Write[]) => {
    for (const w of writes) {
      const json = JSON.stringify(w.payload);
      assert.ok(!json.includes(BODY) && !json.includes(JSON.stringify(BODY).slice(1, -1)), `${w.table} ${w.op} carries the body`);
      for (const line of BODY.split("\n")) assert.ok(!json.includes(line), `${w.table} ${w.op} carries a whole line of the body`);
      assert.ok(!json.includes(SUBJECT) && !json.includes("Forwarded message") && !json.includes("landlord@example.com") && !json.includes("office@keystone.example"), `${w.table} ${w.op} carries a subject, header or address`);
      const strings: string[] = [];
      JSON.stringify(w.payload, (_k, v) => (typeof v === "string" && strings.push(v), v));
      assert.ok(strings.every((s) => s.length <= 240), `${w.table} ${w.op} has a long string`);
      for (const row of Array.isArray(w.payload) ? (w.payload as Row[]) : [w.payload as Row]) {
        for (const k of Object.keys(row ?? {})) assert.ok(!/body_text|text_body|subject_line|raw|headers|html|from_email|sender/i.test(k), `column ${k}`);
      }
    }
  };
  assertNoBody(db.writes);
  assert.deepEqual(db.writes.map((w) => `${w.table}:${w.op}`), ["property_fact_reads:insert", "property_facts:upsert", "property_fact_reads:update"]);
  const quotes = facts.map((f) => String(f.source_quote));
  assert.ok(quotes.every((q) => q.length <= 160 && BODY.includes(q)), "the quote is a real, short piece of the text");
  assert.match(String(db.tables.property_fact_reads[0].source_ref), /^note:[0-9a-f]{64}$/, "the claim is a one-way hash of the text");
  assert.ok(facts.every((f) => /^a:note:[0-9a-f]{40}$/.test(String(f.fact_key))), "the key does not depend on the message");
  assert.equal(String(db.tables.property_fact_reads[0].source_hash).length, 32);
  assert.equal(db.tables.property_fact_reads[0].facts_found, 2);

  // FORWARDING THE SAME EMAIL AGAIN, as a new message with a line added on top, creates no duplicate,
  // and a fact the landlord set aside does not come back.
  (facts.find((f) => f.subject === "plumbing:shut_off") as Row).dismissed_at = "2026-12-21T12:00:00Z";
  r = await readForwardedNote(db.admin, ORG, { ...base, text: `Sending this again.\n${base.text}` }, { callModel: model, today: "2026-12-22" });
  assert.equal(r.calls, 1);
  assert.equal(calls.length, 2);
  assert.equal(db.tables.property_facts.length, 2, "no duplicate facts");
  assert.equal(db.tables.property_facts.find((f) => f.subject === "plumbing:shut_off")!.dismissed_at, "2026-12-21T12:00:00Z", "still set aside");
  calls.length = 1;

  // A REPLAY MAKES NO CALL and adds nothing.
  r = await readForwardedNote(db.admin, ORG, base, { callModel: model, today: "2026-12-21" });
  assert.deepEqual(r, { handled: "note_duplicate", stored: 0, calls: 0 });
  assert.equal(calls.length, 1);
  assert.equal(db.tables.property_facts.length, 2);

  // AN UNKNOWN ORIGINAL SENDER IS NOT READ (auto-forward from a confirmed mailbox).
  const auto: NoteInput = { ...base, from: "stranger@elsewhere.example", xForwardedFor: "landlord@example.com u-abc@in.vacantless.com", text: BODY, auth: { dkim: "pass", dkimDomain: "elsewhere.example", dmarc: "pass", dmarcFrom: "elsewhere.example" } };
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, auto, { callModel: model });
  assert.deepEqual(r, { handled: null, stored: 0, calls: 0 });
  assert.equal(db.writes.length, 0);
  assert.equal(calls.length, 1, "no model call for an unknown sender");
  // A known trade, auto-forwarded, with proof of its From: read.
  r = await readForwardedNote(db.admin, ORG, { ...auto, from: "office@keystone.example", auth: pass }, { callModel: model, today: "2026-12-21" });
  assert.equal(r.handled, "note_read");
  assert.equal(calls.length, 2);
  assertNoBody(db.writes);
  // The same known trade with no proof of its From: not read.
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, { ...auto, from: "office@keystone.example" , auth: { dkim: "none", dkimDomain: null, dmarc: "none", dmarcFrom: null } }, { callModel: model });
  assert.equal(r.handled, null);
  assert.equal(calls.length, 2);
  // A sender nobody confirmed, and an auto-reply: not read.
  r = await readForwardedNote(db.admin, ORG, { ...base, from: "random@example.org" }, { callModel: model });
  assert.equal(r.handled, null);
  r = await readForwardedNote(db.admin, ORG, { ...base, loop: true }, { callModel: model });
  assert.equal(r.handled, null);
  r = await readForwardedNote(db.admin, ORG, { ...base, text: "Thanks!", subject: "Re" }, { callModel: model });
  assert.equal(r.handled, null);
  assert.equal(calls.length, 2);
  assert.equal(db.writes.length, 0);

  // A tenant's auto-forwarded email with no address in it lands on the tenant's own rental, landlord only.
  const tenantReply = JSON.stringify({ facts: [{ subject: "plumbing", item: "kitchen tap", body: "The kitchen tap has dripped since the fall.", quote: "kitchen tap has been dripping since the fall", property_id: null, confidence: 60 }] });
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, { ...auto, from: "tenant.one@example.com", auth: { dkim: "pass", dkimDomain: "example.com", dmarc: "none", dmarcFrom: null }, subject: "Tap", text: "Hello, the kitchen tap has been dripping since the fall and the cabinet below is damp." }, { callModel: async () => tenantReply, today: "2026-12-21" });
  assert.equal(r.handled, "note_read");
  assert.equal(db.tables.property_facts[0].property_id, U2);
  assert.equal(db.tables.property_facts[0].source_kind, "tenant_text");
  assert.equal(db.tables.property_facts[0].audience, "landlord");

  // TWO BUILDINGS IN ONE MESSAGE: nothing is kept and the model is not asked, whatever it would have said.
  const two: NoteInput = { ...base, subject: "Two visits", text: "I was at 12 Elm St and then 88 Oak Avenue today. The main shut-off valve is seized and should be replaced before winter." };
  const twoReply = (pid: string | null) => JSON.stringify({ facts: [{ subject: "plumbing", item: "shut-off", body: "The main shut-off valve is seized.", quote: "The main shut-off valve is seized", property_id: pid, confidence: 60 }] });
  for (const pid of [null, FOREIGN, U4]) {
    let asked = 0;
    db = fakeAdmin(seed());
    r = await readForwardedNote(db.admin, ORG, two, { callModel: async () => (asked++, twoReply(pid)) });
    assert.deepEqual(r, { handled: "note_nothing", stored: 0, calls: 0 });
    assert.equal(asked, 0);
    assert.equal(db.tables.property_facts.length, 0);
  }
  // No address at all and an unknown writer: the model may pick a rental, but only one that was on the list.
  const nowhere: NoteInput = { ...base, subject: "Valve", text: "Following up on the visit. The main shut-off valve is seized and should be replaced before winter." };
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, nowhere, { callModel: async () => twoReply(null) });
  assert.deepEqual(r, { handled: "note_nothing", stored: 0, calls: 1 });
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, nowhere, { callModel: async () => twoReply(FOREIGN) });
  assert.equal(db.tables.property_facts.length, 0, "an id that was not on the list is dropped");
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, nowhere, { callModel: async () => twoReply(U4) });
  assert.equal(db.tables.property_facts[0].property_id, U4);

  // B4 end to end: "main water shut-off" does not put the fact on a Main unit. It stays on the building.
  const pineSeed = () => ({ ...seed(), properties: [{ id: U1, address: "40 Pine Rd, Main Floor, Toronto, ON", building_key: "40 pine rd", organization_id: ORG, archived_at: null }, { id: U2, address: "40 Pine Rd, Back Unit, Toronto, ON", building_key: "40 pine rd", organization_id: ORG, archived_at: null }], tenants: [], tenancies: [] });
  db = fakeAdmin(pineSeed());
  r = await readForwardedNote(db.admin, ORG, { ...base, subject: "40 Pine Rd", text: "Visit done at 40 Pine Rd. The main water shut-off is behind the furnace. Please call me back about the quote." }, { callModel: async () => JSON.stringify({ facts: [{ subject: "plumbing", item: "shut-off", body: "The main water shut-off is behind the furnace.", quote: "The main water shut-off is behind the furnace", property_id: null, confidence: 80 }] }) });
  assert.equal(r.stored, 1);
  assert.equal(db.tables.property_facts[0].property_id, null);
  assert.equal(db.tables.property_facts[0].building_key, "40 pine rd");

  // B5 and the quote rules, through the note reader.
  const quoteCase = async (fact: Record<string, unknown>, text = "Visit done at 88 Oak Avenue. The electrical panel is 100 amp and the main breaker was replaced.", subject = "88 Oak Avenue panel upgrade is booked") => {
    db = fakeAdmin(seed());
    const res = await readForwardedNote(db.admin, ORG, { ...base, subject, text }, { callModel: async () => JSON.stringify({ facts: [{ subject: "electrical", item: "panel", body: "The panel is 100 amp.", property_id: null, confidence: 80, ...fact }] }) });
    return { stored: res.stored, rows: db.tables.property_facts };
  };
  assert.equal((await quoteCase({ quote: "The electrical panel is 100 amp" })).stored, 1);
  assert.equal((await quoteCase({ quote: "the" })).stored, 0, "a quote of one short word proves nothing");
  assert.equal((await quoteCase({ quote: "100 amp" })).stored, 0, "under 12 characters and 3 words");
  assert.equal((await quoteCase({ quote: "panel upgrade is booked" })).stored, 0, "a quote found only in the subject is refused");
  assert.equal((await quoteCase({ quote: "The electrical panel is 100 amp" }, "The electrical panel is 100 amp at 88 Oak Avenue.".padEnd(60, " "))).stored, 1);
  const whole = "The electrical panel at 88 Oak Avenue is rated 100 amp today.";
  assert.equal((await quoteCase({ quote: whole }, whole)).stored, 0, "a quote that is the whole body would store the body");
  const long = `At 88 Oak Avenue ${"the electrical panel is 100 amp and ".repeat(8)}that is all.`;
  assert.equal((await quoteCase({ quote: long.slice(0, 200) }, long)).stored, 0, "a quote over 160 characters is refused, not cut");
  // An impossible date is dropped, and the fact is still kept with today's date: the batch is not lost.
  const dated = await quoteCase({ quote: "The electrical panel is 100 amp", observed_on: "2026-13-45" });
  assert.equal(dated.stored, 1);
  assert.match(String(dated.rows[0].observed_on), /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(dated.rows[0].observed_on, "2026-13-45");
  // A two-letter tenant name part is blocked.
  db = fakeAdmin({ ...seed(), tenants: [{ organization_id: ORG, name: "Li Wu", email: null, tenancy_id: null }] });
  r = await readForwardedNote(db.admin, ORG, { ...base, subject: "88 Oak Avenue", text: "Visit done at 88 Oak Avenue. Li said the panel trips when the dryer and the oven run together." }, { callModel: async () => JSON.stringify({ facts: [{ subject: "electrical", item: "panel", body: "Li reports the panel trips under load.", quote: "the panel trips when the dryer and the oven run together", property_id: null, confidence: 80 }, { subject: "electrical", item: "breaker", body: "The panel trips when the dryer and oven run together.", quote: "Li said the panel trips when the dryer", property_id: null, confidence: 80 }] }) });
  assert.equal(r.stored, 0, "a fact or a quote naming Li is dropped");

  // The model does not answer: the claim is released, so forwarding it again works.
  db = fakeAdmin(seed());
  r = await readForwardedNote(db.admin, ORG, base, { callModel: async () => null });
  assert.deepEqual(r, { handled: "note_unread", stored: 0, calls: 1 });
  assert.equal(db.tables.property_fact_reads.length, 0);
  r = await readForwardedNote(db.admin, ORG, base, { callModel: model, today: "2026-12-21" });
  assert.equal(r.handled, "note_read");
  // The facts cannot be saved: said so, claim released, nothing half-kept.
  db = fakeAdmin(seed(), { table: "property_facts", op: "upsert" });
  r = await readForwardedNote(db.admin, ORG, base, { callModel: model });
  assert.equal(r.handled, "note_unread");
  assert.equal(db.tables.property_fact_reads.length, 0);
  // The claim cannot be written: the model is not called.
  const before = calls.length;
  db = fakeAdmin(seed(), { table: "property_fact_reads", op: "insert" });
  r = await readForwardedNote(db.admin, ORG, base, { callModel: model });
  assert.deepEqual(r, { handled: "note_unread", stored: 0, calls: 0 });
  assert.equal(calls.length, before);

  // scopeNoteFacts on its own.
  const d = { propertyId: U1, buildingKey: null, subject: "heating", body: "x", sourceKind: "email" as const, readBy: "ai" as const, sourceTable: "email", sourceId: null, sourceQuote: "q", factKey: "a:email:k:1", observedOn: null, confidence: 50, audience: "trade" as const };
  assert.equal(scopeNoteFacts([d], { propertyId: U2, buildingKey: BK_ELM, by: "address" }, "2026-12-21")[0].propertyId, U2);
  assert.equal(scopeNoteFacts([d], { propertyId: U2, buildingKey: BK_ELM, by: "address" }, "2026-12-21")[0].audience, "landlord");
  assert.deepEqual(scopeNoteFacts([{ ...d, propertyId: null }], { propertyId: null, buildingKey: null, by: null }, "2026-12-21"), []);
  assert.equal(scopeNoteFacts([{ ...d, propertyId: null }], { propertyId: null, buildingKey: BK_ELM, by: "address" }, "2026-12-21")[0].buildingKey, BK_ELM);
  assert.deepEqual(scopeNoteFacts([d], { propertyId: null, buildingKey: null, by: null, ambiguous: true }, "2026-12-21"), []);
  // Same rental, subject and quote give the same key whatever message carried them; another rental gives another key.
  const k = (pid: string) => scopeNoteFacts([{ ...d, factKey: `a:email:${pid}:zzz` }], { propertyId: pid, buildingKey: null, by: "address" }, "2026-12-21")[0].factKey;
  assert.equal(k(U1), scopeNoteFacts([{ ...d, factKey: "a:email:other-message:1" }], { propertyId: U1, buildingKey: null, by: "address" }, "2026-12-30")[0].factKey);
  assert.notEqual(k(U1), k(U2));

  // --- the route ------------------------------------------------------------------
  const route = readFileSync("app/api/inbound/asset/route.ts", "utf8");
  const block = route.slice(route.indexOf("S882e: a forwarded note about a rental"), route.indexOf("The composed policy decision"));
  assert.match(block, /emailMemoryOn\(\)/, "behind its own switch");
  assert.match(block, /notePick\.reason === "none"/, "only a message with no attachment");
  assert.ok(route.indexOf("parseEtransferNotification(") < route.indexOf("readForwardedNote(admin"), "an e-Transfer notice is handled first");
  assert.ok(route.indexOf("canUseCaptureEmailIn(orgPlan)") < route.indexOf("readForwardedNote(admin"), "after the plan check");
  assert.ok(route.indexOf("readForwardedNote(admin") < route.indexOf("const decision = decideIngest("), "before the old drop");
  assert.ok(!/admin\s*\.from\(/.test(block), "the route itself writes nothing for a note");
  // The body reaches exactly two places in the route: the e-Transfer parser and the note reader. Never a write.
  for (const m of route.matchAll(/payload\.(TextBody|HtmlBody|StrippedTextReply|Subject)/g)) {
    const around = route.slice(Math.max(0, (m.index ?? 0) - 700), (m.index ?? 0) + 200);
    assert.ok(/parseEtransferNotification\(\{|readForwardedNote\(admin/.test(around), `payload.${m[1]} is read outside the two body readers`);
  }
  assert.ok(!/console\.(log|warn|error)\([^)]*(TextBody|HtmlBody|Subject)/.test(route), "the body is never logged");
  const note = readFileSync("lib/landlord-note.ts", "utf8");
  assert.match(note, /process\.env\.PROPERTY_MEMORY_EMAIL === "on"/);
  assert.ok(!/console\.[a-z]+\([^)]*(input\.text|input\.subject|input\.html|reading|reply)\b/.test(note), "the reader never logs the text");
  assert.ok((note.match(/\.eq\("organization_id", orgId\)/g) ?? []).length >= 6, "every query carries the account");
  assert.ok(!/PROPERTY_MEMORY_AI|INTERAC_AUTO_FORWARD/.test(note), "the other switches are not touched");
  for (const w of [...note.matchAll(/await admin\s*\.from\("[a-z_]+"\)\s*\.(insert|upsert|update|delete)\(/g)]) assert.ok(w, "writes exist");
  assert.equal((note.match(/const \{ error[^}]*\} = await admin/g) ?? []).length, 4, "every write checks its error");
  console.log("PASS test-s882e-landlord-note");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
