// S868c: "Past renters who may fit" rules (lib/past-renters-fit.ts).
// Run: npx tsx scripts/test-s868c-past-renters-fit.ts
import { readFileSync, readdirSync } from "node:fs";
import {
  PAST_RENTER_MAX_SHOWN,
  budgetFits,
  moveInFits,
  namedThisRental,
  parseMoneyCents,
  pastRenterInviteLines,
  pastRenterInviteNote,
  pastRentersWhoFit,
  PAST_RENTER_CLOSING_LINE,
  hasTypoDomain,
  leftOutLine,
  petsFit,
  senderFooterLine,
  statedBudgetCents,
  underCap,
  withinWindow,
  type AskedRental,
  type PastLead,
  type RentalFacts,
} from "../lib/past-renters-fit";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}${extra !== undefined ? ` ${JSON.stringify(extra)}` : ""}`);
  }
}

const NOW = Date.parse("2026-12-06T15:00:00Z");
const DAY = 86400000;
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();
const dateIn = (d: number) => new Date(NOW + d * DAY).toISOString().slice(0, 10);

const rental: RentalFacts = {
  id: "r-3",
  address: "833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4",
  status: "available",
  beds: 1,
  rent_cents: 125000,
  pet_friendly: false,
  pets_cats: false,
  pets_dogs: false,
  max_occupants: 2,
  available_since: ago(20),
};
const rentals = new Map<string, AskedRental>([
  ["r-20", { id: "r-20", address: "833 Pillette Rd, Unit 20, Windsor, ON", rent_cents: 119500, beds: 1 }],
  ["r-cheap", { id: "r-cheap", address: "1551 Assumption St, Unit D", rent_cents: 99500, beds: 1 }],
  ["r-3", { id: "r-3", address: rental.address, rent_cents: 125000, beds: 1 }],
]);

let n = 0;
function lead(over: Partial<PastLead>): PastLead {
  n++;
  return {
    id: `l-${n}`,
    name: `Renter ${n}`,
    email: `renter${n}@example.com`,
    status: "contacted",
    property_id: "r-20",
    created_at: ago(30),
    leased_date: null,
    move_in: null,
    email_opt_out_at: null,
    screen_has_pets: null,
    screen_pets_detail: null,
    screen_occupants: null,
    screen_custom_answers: [],
    ...over,
  };
}
function run(leads: PastLead[], extra: Partial<Parameters<typeof pastRentersWhoFit>[0]> = {}) {
  return pastRentersWhoFit({ rental, leads, rentals, blockedEmails: new Set(), nowMs: NOW, timeZone: "America/Toronto", ...extra });
}
const ids = (r: ReturnType<typeof run>) => r.toSend.map((c) => c.leadId);

// 1. Window: 180 days.
ok("window: 179 days in", withinWindow(ago(179), NOW));
ok("window: 181 days out", !withinWindow(ago(181), NOW));
ok("window: future out", !withinWindow(new Date(NOW + DAY).toISOString(), NOW));
{
  const a = lead({ created_at: ago(10) });
  const b = lead({ created_at: ago(200) });
  ok("old inquiry not shown", JSON.stringify(ids(run([a, b]))) === JSON.stringify([a.id]));
}

// 2. Unsubscribed, blocked, no email.
{
  const a = lead({});
  const b = lead({ email_opt_out_at: ago(1) });
  const c = lead({});
  const d = lead({ email: null });
  const e = lead({ email: "not an email" });
  const r = run([a, b, c, d, e], { blockedEmails: new Set([c.email!.toUpperCase().toLowerCase()]) });
  ok("unsubscribed and blocked left out", JSON.stringify(ids(r)) === JSON.stringify([a.id]), ids(r));
  // Opt-out on an older lead with the same email still counts.
  const f1 = lead({ email: "same@example.com", created_at: ago(400), email_opt_out_at: ago(390) });
  const f2 = lead({ email: "Same@Example.com", created_at: ago(5) });
  ok("opt-out on any lead of that email counts", run([f1, f2]).toSend.length === 0);
}

// 3. Won elsewhere, or already asking about this rental.
{
  const a = lead({ status: "leased" });
  const b = lead({ status: "applied" });
  const c = lead({ leased_date: "2026-10-01" });
  const d1 = lead({ email: "won@example.com", status: "leased", created_at: ago(300) });
  const d2 = lead({ email: "won@example.com", created_at: ago(3) });
  const e = lead({ property_id: "r-3", created_at: ago(5) }); // asking now
  const f = lead({ property_id: "r-3", created_at: ago(60) }); // before it was listed again
  const g1 = lead({ email: "both@example.com", property_id: "r-20", created_at: ago(40) });
  const g2 = lead({ email: "both@example.com", property_id: "r-3", created_at: ago(2) });
  const r = ids(run([a, b, c, d1, d2, e, f, g1, g2]));
  ok("leased, applied, leased_date out", !r.includes(a.id) && !r.includes(b.id) && !r.includes(c.id));
  ok("leased on an old lead out", !r.includes(d2.id));
  ok("asking about this rental now out", !r.includes(e.id) && !r.includes(g1.id) && !r.includes(g2.id));
  ok("asked this rental before it was relisted in", r.includes(f.id), r);
  const noRelist = pastRentersWhoFit({ rental: { ...rental, available_since: null }, leads: [f], rentals, blockedEmails: new Set(), nowMs: NOW });
  ok("same rental with no relist date out", noRelist.toSend.length === 0);
}

// 4. Fit: move-in.
ok("move-in unknown fits", moveInFits(null, NOW) === null);
ok("move-in 44 days ago fits", moveInFits(dateIn(-44), NOW) === true);
ok("move-in 50 days ago out", moveInFits(dateIn(-50), NOW) === false);
ok("move-in future fits", moveInFits(dateIn(30), NOW) === true);
{
  const a = lead({ move_in: dateIn(-60) });
  const b = lead({ move_in: dateIn(10) });
  ok("stale move-in left out", JSON.stringify(ids(run([a, b]))) === JSON.stringify([b.id]));
}

// 5. Fit: budget (stated, else the rent they asked about), plus 10%.
ok("parse $1,400", parseMoneyCents("$1,400") === 140000);
ok("parse 1.3k", parseMoneyCents("1.3k") === 130000);
ok("parse junk", parseMoneyCents("ask me") === null);
ok("stated budget read", statedBudgetCents([{ prompt: "Your budget", answer: "$1,150", qtype: "text" }]) === 115000);
ok("budget +10% fits", budgetFits(114000, 125000) === true);
ok("budget over 10% out", budgetFits(110000, 125000) === false);
ok("budget unknown", budgetFits(null, 125000) === null);
{
  const cheap = lead({ property_id: "r-cheap" }); // asked about $995, this is $1,250
  const near = lead({ property_id: "r-20" }); // $1,195
  const stated = lead({ property_id: "r-cheap", screen_custom_answers: [{ prompt: "Budget", answer: "1400", qtype: "text" }] });
  const unknown = lead({ property_id: "gone" });
  const r = ids(run([cheap, near, stated, unknown]));
  ok("implied budget too low out", !r.includes(cheap.id));
  ok("implied budget near in", r.includes(near.id));
  ok("stated budget wins", r.includes(stated.id));
  ok("unknown budget in", r.includes(unknown.id));
  const beds = lead({ screen_custom_answers: [{ prompt: "Bedrooms needed", answer: "2 bedrooms" }] });
  ok("wants more bedrooms out", run([beds]).toSend.length === 0);
}

// 6. Fit: pets and people.
ok("no pets fits", petsFit({ screen_has_pets: false }, rental) === true);
ok("pets on a no-pets rental out", petsFit({ screen_has_pets: true }, rental) === false);
ok("pets unknown", petsFit({ screen_has_pets: null }, rental) === null);
ok("pets, rules unknown", petsFit({ screen_has_pets: true }, { pet_friendly: null, pets_cats: null, pets_dogs: null }) === null);
ok("dog, cats only out", petsFit({ screen_has_pets: true, screen_pets_detail: "a small dog" }, { pet_friendly: true, pets_cats: true, pets_dogs: false }) === false);
ok("cat, cats ok in", petsFit({ screen_has_pets: true, screen_pets_detail: "one cat" }, { pet_friendly: true, pets_cats: true, pets_dogs: false }) === true);
{
  const a = lead({ screen_has_pets: true });
  const b = lead({ screen_occupants: 4 });
  const c = lead({ screen_occupants: 2, screen_has_pets: false });
  ok("pets and too many people out", JSON.stringify(ids(run([a, b, c]))) === JSON.stringify([c.id]));
}

// 7. Named this unit under "Other units of interest" (and not Unit 33).
const units = (s: string) => [{ prompt: "Other Units of Interest", qtype: "units", answer: s }];
ok("names Unit 3", namedThisRental(units("833 Pillette Rd, Unit 20, 833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4"), rental.address));
ok("Unit 33 is not Unit 3", !namedThisRental(units("833 Pillette Rd, Unit 33, 833 Pillette Rd, Unit 30"), rental.address));

// 8. Ranking and cap.
{
  const many = Array.from({ length: 14 }, (_, i) => lead({ created_at: ago(i + 1) }));
  const best = lead({ created_at: ago(100), move_in: dateIn(20), screen_has_pets: false, screen_custom_answers: units("833 Pillette Rd, Unit 3") });
  const r = run([...many, best]);
  ok("cap at 10", r.toSend.length === PAST_RENTER_MAX_SHOWN, r.toSend.length);
  ok("best fit first", r.toSend[0].leadId === best.id);
  ok("reason names the unit", r.toSend[0].reason.startsWith("Said they would consider this unit"), r.toSend[0].reason);
  ok("then most recent", r.toSend[1].leadId === many[0].id && r.toSend[2].leadId === many[1].id);
  ok("one row per email", new Set(r.toSend.map((c) => c.email)).size === r.toSend.length);
  ok("asked address shown", r.toSend[1].askedAddress === "833 Pillette Rd, Unit 20, Windsor, ON");
  ok("reasons have no em dash", r.toSend.every((c) => !c.reason.includes("—")));
}

// 9. Sent once (past_renter_invites), never offered again for this rental.
{
  const a = lead({});
  const b = lead({});
  const invites = [
    { email_lower: a.email!, property_id: "r-3", sent_at: ago(20) },
    { email_lower: b.email!, property_id: "r-20", sent_at: ago(20) },
  ];
  const r = run([a, b], { invites });
  ok("sent one moves to sent", r.sent.length === 1 && r.sent[0].leadId === a.id && !!r.sent[0].sentAt);
  ok("sent for another rental 20 days ago still offered", ids(r).includes(b.id) && !ids(r).includes(a.id));
  ok("timeline note has the link", pastRenterInviteNote("x@y.com", "A", "https://app.vacantless.com/r/r-3").includes("/r/r-3"));
}

// 9b. Cap: one invite per renter per 14 days across all rentals.
{
  const a = lead({});
  const b = lead({});
  const invites = [
    { email_lower: a.email!, property_id: "r-20", sent_at: ago(3) },
    { email_lower: b.email!, property_id: "r-20", sent_at: ago(15) },
  ];
  const r = run([a, b], { invites });
  ok("capped renter not sendable", !ids(r).includes(a.id) && r.capped.length === 1 && r.capped[0].leadId === a.id);
  ok("capped note names rental and date", r.capped[0]?.cappedNote === `Sent 833 Pillette Rd, Unit 20, Windsor, ON on ${new Date(NOW - 3 * DAY).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Toronto" })}`, r.capped[0]?.cappedNote);
  ok("15 days ago is fine", ids(r).includes(b.id));
  ok("underCap blocks 3 days", !underCap(a.email!.toUpperCase(), invites, NOW));
  ok("underCap allows 15 days", underCap(b.email!, invites, NOW));
  ok("underCap allows a new renter", underCap("new@example.com", invites, NOW));
}

// 9c. Lost and screened-out renters are out (any lead with that email); no-shows stay in.
{
  const a1 = lead({ email: "lost@example.com", status: "lost", created_at: ago(300) });
  const a2 = lead({ email: "lost@example.com", created_at: ago(4) });
  const b1 = lead({ email: "screened@example.com", qualify_out_reasons: ["income"], created_at: ago(90) });
  const b2 = lead({ email: "screened@example.com", created_at: ago(4) });
  const c = lead({ qualify_out_reasons: [], property_id: "gone" });
  const d = lead({ screen_has_pets: false });
  const r = run([a1, a2, b1, b2, c, d], { noShowLeadIds: new Set([d.id]) });
  ok("lost on any lead out", !ids(r).includes(a2.id));
  ok("screened out on any lead out", !ids(r).includes(b2.id));
  ok("empty reasons stay in", ids(r).includes(c.id));
  ok("no-show stays in", ids(r).includes(d.id));
  const dr = r.toSend.find((x) => x.leadId === d.id)?.reason ?? "";
  ok("no-show reason says so", dr.includes("Missed a viewing before"), dr);
  ok("fallback reason copy", r.toSend.find((x) => x.leadId === c.id)?.reason === "Asked recently. Nothing rules them out.");
  ok("left out counts", r.leftOut.notLooking === 1 && r.leftOut.screenedOut === 1, r.leftOut);
}

// 9d. Typo domains skipped.
ok("gmail.con typo", hasTypoDomain("a@gmail.con"));
ok("gmial.com typo", hasTypoDomain("a@gmial.com"));
ok("hotmial.com typo", hasTypoDomain("a@hotmial.com"));
ok("yaho.com typo", hasTypoDomain("a@yaho.com"));
ok("gmail.com fine", !hasTypoDomain("a@gmail.com"));
ok("company domain fine", !hasTypoDomain("a@agilerealestate.ca"));
{
  const a = lead({ email: "x@gmial.com" });
  const b = lead({});
  const r = run([a, b]);
  ok("typo email not offered", !ids(r).includes(a.id) && ids(r).includes(b.id) && r.leftOut.badEmail === 1);
}

// 9e. Left-out line: counts only, biggest first.
ok(
  "left out line",
  leftOutLine({ notLooking: 5, screenedOut: 0, overBudget: 4, noFit: 0, unsubscribed: 3, badEmail: 0 }) ===
    "12 left out: 5 no longer looking, 4 over budget, 3 unsubscribed.",
);
ok("no left out line at zero", leftOutLine({ notLooking: 0, screenedOut: 0, overBudget: 0, noFit: 0, unsubscribed: 0, badEmail: 0 }) === null);
{
  const over = lead({ property_id: "r-cheap" });
  const unsub = lead({ email_opt_out_at: ago(1) });
  const r = run([over, unsub]);
  ok("over budget and unsubscribed counted", r.leftOut.overBudget === 1 && r.leftOut.unsubscribed === 1, r.leftOut);
}

// 9f. CASL footer requires a mailing address.
ok("footer null without address", senderFooterLine({ orgName: "Agile", mailingAddress: "  " }) === null);
ok(
  "footer line",
  senderFooterLine({ orgName: "Agile Real Estate Group", mailingAddress: "100 King St W, Toronto, ON.", phone: "519-555-0123", email: "a@b.com" }) ===
    "Agile Real Estate Group, 100 King St W, Toronto, ON. 519-555-0123. Sent through Vacantless.",
);
ok("footer falls back to email", senderFooterLine({ orgName: "A", mailingAddress: "1 Main St", email: "a@b.com" }) === "A, 1 Main St. a@b.com. Sent through Vacantless.");

// 10. Email copy.
{
  const { subject, lines } = pastRenterInviteLines({
    askedAddress: "833 Pillette Rd, Unit 20",
    askedAt: "2026-10-03T16:00:00Z",
    address: "833 Pillette Rd, Unit 3",
    beds: 1,
    rentCents: 125000,
    bookingUrl: "https://app.vacantless.com/r/r-3",
  });
  ok("subject", subject === "833 Pillette Rd, Unit 3 is available", subject);
  ok("asked line", lines[0] === "You asked about a rental at 833 Pillette Rd, Unit 20 on Oct 3.", lines[0]);
  ok("available line", lines[1] === "833 Pillette Rd, Unit 3 is available: 1 bedroom, $1,250 a month.", lines[1]);
  ok("book line", lines[2] === "Book a viewing: https://app.vacantless.com/r/r-3");
  ok("closing line", lines[3] === "Not looking any more? Use the unsubscribe link below." && lines[3] === PAST_RENTER_CLOSING_LINE);
  ok("no em dashes", ![subject, ...lines].some((l) => l.includes("—")));
}

// 11. Wiring: marketing kind, tap only, daytime, unsubscribe link.
const email = readFileSync("lib/email.ts", "utf8");
const act = readFileSync("app/dashboard/properties/[id]/past-renters-actions.ts", "utf8");
ok("tagged past_renter_invite", email.includes('tags: ["kind:past_renter_invite"]'));
ok("unsubscribe link in the email", /pastRenterInviteContent[\s\S]*unsubscribeFooterHtml\(renterUnsubscribeUrl\(p\.lead_id\)/.test(email));
ok("action waits for daytime", act.includes("isDaytime(new Date(), org.booking_timezone)"));
ok("action recomputes the list", act.includes("loadPastRentersWhoFit("));
ok("action records the send", act.includes("pastRenterInviteNote("));
ok("send refused without a mailing address", email.includes('if (!(p.mailing_address ?? "").trim()) return { sent: false, reason: "no_mailing_address" }'));
ok("action refuses without an address", act.includes('if (!sender.address) redirect(back(propertyId, "noaddress"))'));
ok("action fails closed without the invites table", act.includes('if (!fit.guardReady) redirect(back(propertyId, "update"))'));
const iIns = act.indexOf('.from("past_renter_invites")\n      .insert(');
const iSend = act.indexOf("await sendPastRenterInvite(");
ok("insert before send", iIns > 0 && iSend > iIns, { iIns, iSend });
ok("row deleted when the send fails", /if \(!res\.sent\) \{[\s\S]{0,200}from\("past_renter_invites"\)\.delete\(\)/.test(act));
ok("no ILIKE on notes for sent", !readFileSync("lib/past-renters-fit-server.ts", "utf8").includes(".ilike("));
ok("footer grey is #52525b", /pastRenterInviteContent[\s\S]*font-size:13px;line-height:1\.5;color:#52525b/.test(email));
const card = readFileSync("app/dashboard/properties/[id]/past-renters-card.tsx", "utf8");
ok("buttons disable while pending", (card.match(/<SubmitButton/g) ?? []).length === 2);
ok("read-only line before the update", card.includes("Sending turns on after an update."));
const mig = readFileSync("supabase/migrations/0364_past_renter_invites.sql", "utf8");
ok("migration: unique per renter per rental", mig.includes("unique (organization_id, email_lower, property_id)"));
ok("migration: RLS on", mig.includes("alter table public.past_renter_invites enable row level security"));
ok("migration: mailing_address", mig.includes("add column if not exists mailing_address text"));
const callers = (readdirSync("app", { recursive: true }) as string[])
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .filter((f) => readFileSync(`app/${f}`, "utf8").includes("sendPastRenterInvite("));
ok("only the tap action sends it", JSON.stringify(callers.map((f) => f.replace(/\\/g, "/"))) === JSON.stringify(["dashboard/properties/[id]/past-renters-actions.ts"]), callers);

console.log(`\ns868c past renters fit: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
