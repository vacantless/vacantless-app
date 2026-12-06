// S864: one visit for several units (item 4) + equipment label read (item 5), migration 0355.
// Run: npx tsx scripts/test-s864-visit-units-labels.ts
import { readFileSync } from "node:fs";
import {
  combinedUnitAvailability,
  unitStatus,
  unitAnswerLine,
  primaryTenant,
  UNIT_STATUS_LABEL,
  unionUnitAvailability,
} from "../lib/visit-units";
import {
  noticeCheck,
  classifyMove,
  unitFit,
  unitAccess,
  noticeText,
  daysThatWorkLine,
  tradeVisitText,
  estimateLabel,
} from "../lib/entry-notice";
import {
  labelText,
  equipmentLabelToQuery,
  equipmentLabelFromQuery,
  labelSummary,
  EQUIPMENT_SCAN_NOTE,
} from "../lib/equipment-label";
import { matchSupplierWindows } from "../lib/repair-scheduling";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}
const W = (date: string, s: number, e: number) => ({ date, start_minute: s, end_minute: e });
const j = (x: unknown) => JSON.stringify(x);
const T = "2026-12-05T12:00:00Z";

// --- combined availability
ok("no units -> []", combinedUnitAvailability([]).length === 0);
ok("no answered -> []", combinedUnitAvailability([{ availability: [W("2026-12-08", 480, 720)], answered_at: null }]).length === 0);
ok(
  "one answered -> its windows",
  j(combinedUnitAvailability([{ availability: [W("2026-12-08", 480, 720)], answered_at: T }])) === j([W("2026-12-08", 480, 720)]),
);
ok(
  "one answered merges overlapping windows and drops labels",
  j(
    combinedUnitAvailability([
      { availability: [{ ...W("2026-12-08", 480, 600), label: "Morning" }, W("2026-12-08", 540, 720)], answered_at: T },
    ]),
  ) === j([W("2026-12-08", 480, 720)]),
);
ok(
  "two units overlap",
  j(
    combinedUnitAvailability([
      { availability: [W("2026-12-08", 480, 720)], answered_at: T },
      { availability: [W("2026-12-08", 600, 900)], answered_at: T },
    ]),
  ) === j([W("2026-12-08", 600, 720)]),
);
ok(
  "unanswered unit ignored",
  j(
    combinedUnitAvailability([
      { availability: [W("2026-12-08", 480, 720)], answered_at: T },
      { availability: [W("2026-12-09", 480, 720)], answered_at: null },
    ]),
  ) === j([W("2026-12-08", 480, 720)]),
);
ok(
  "different days -> nothing in common",
  combinedUnitAvailability([
    { availability: [W("2026-12-08", 480, 720)], answered_at: T },
    { availability: [W("2026-12-09", 480, 720)], answered_at: T },
  ]).length === 0,
);
ok(
  "three units, two days, sorted",
  j(
    combinedUnitAvailability([
      { availability: [W("2026-12-09", 480, 1020), W("2026-12-08", 480, 1020)], answered_at: T },
      { availability: [W("2026-12-08", 540, 780), W("2026-12-09", 720, 960)], answered_at: T },
      { availability: [W("2026-12-08", 600, 1020), W("2026-12-09", 480, 840)], answered_at: T },
    ]),
  ) === j([W("2026-12-08", 600, 780), W("2026-12-09", 720, 840)]),
);
ok(
  "bad rows dropped, not thrown",
  j(
    combinedUnitAvailability([
      { availability: [W("2026-12-08", 480, 720), { date: "nope", start_minute: 1, end_minute: 2 }], answered_at: T },
      { availability: "garbage", answered_at: T },
    ]),
  ) === "[]",
);
ok(
  "a non-array answer of an answered unit means nothing in common",
  combinedUnitAvailability([
    { availability: [W("2026-12-08", 480, 720)], answered_at: T },
    { availability: null, answered_at: T },
  ]).length === 0,
);
// combined list feeds the existing matcher unchanged
const combined = combinedUnitAvailability([
  { availability: [W("2026-12-08", 480, 720)], answered_at: T },
  { availability: [W("2026-12-08", 480, 660)], answered_at: T },
]);
const m = matchSupplierWindows([W("2026-12-08", 480, 600), W("2026-12-08", 600, 720)], combined);
ok("matcher: morning block available", m[0].status === "available");
ok("matcher: late block partial", m[1].status === "partial");

// --- conflicting times (Noam, S864): units free at different times, no overlap
const A = { id: "a", answered_at: T, availability: [W("2026-12-08", 480, 600)] }; // Tue 8-10
const B = { id: "b", answered_at: T, availability: [W("2026-12-08", 780, 960)] }; // Tue 1-4
const C = { id: "c", answered_at: T, availability: [W("2026-12-09", 480, 720)] }; // Wed 8-12
const N = { id: "n", answered_at: null, availability: [] };
ok("conflict: no common time", combinedUnitAvailability([A, B, C]).length === 0);
ok(
  "conflict: union keeps every unit's times",
  j(unionUnitAvailability([A, B, C, N])) === j([W("2026-12-08", 480, 600), W("2026-12-08", 780, 960), W("2026-12-09", 480, 720)]),
);

// --- Fable review rules (S864): notice, access, moves, trade email
const H = 3_600_000;
const now = Date.UTC(2026, 11, 7, 12, 0); // reference "now"
ok("notice valid at 24h+", noticeCheck({ windowStartMs: now + 25 * H, startMinute: 510, endMinute: 750, nowMs: now }).valid);
ok("notice under 24h invalid", (noticeCheck({ windowStartMs: now + 5 * H, startMinute: 510, endMinute: 750, nowMs: now }) as any).reason === "under_24h");
ok("notice before 8am invalid", (noticeCheck({ windowStartMs: now + 48 * H, startMinute: 420, endMinute: 600, nowMs: now }) as any).reason === "outside_hours");
ok("notice past 8pm invalid", (noticeCheck({ windowStartMs: now + 48 * H, startMinute: 1080, endMinute: 1230, nowMs: now }) as any).reason === "outside_hours");

// Keystone: one window 8:30-12:30, units sequenced
const win = W("2026-12-08", 510, 750);
const lower = { answered_at: T, availability: [W("2026-12-08", 480, 780)] }; // home whole window
const upper = { answered_at: T, availability: [W("2026-12-08", 540, 660)] }; // part (school run)
const mainU = { answered_at: null, availability: [] }; // no answer
ok("whole -> home", unitFit(lower, win) === "whole" && unitAccess("whole", null) === "home");
ok("part is NOT access", unitFit(upper, win) === "part" && unitAccess("part", null) === "landlord");
ok("part + entry ok -> entry_ok", unitAccess("part", true) === "entry_ok");
ok("no answer is never permission", unitFit(mainU, win) === "no_answer" && unitAccess("no_answer", null) === "landlord");
ok("no answer with stale entry flag false", unitAccess("no_answer", false) === "landlord");
ok("can't make it", unitFit({ answered_at: T, availability: [W("2026-12-09", 480, 720)] }, win) === "no");

// Enercare single 4h window; tech arriving near the end still inside notice window
ok("Enercare 4h, tenant whole", unitFit({ answered_at: T, availability: [W("2026-12-08", 480, 720)] }, W("2026-12-08", 480, 720)) === "whole");

// Moves (trade late, rebooked)
const old = { date: "2026-12-08", start: 510, end: 750 };
ok("same time = same", classifyMove({ old, next: old, nextStartMs: now + 2 * H, nowMs: now }) === "same");
ok("late inside noticed window", classifyMove({ old, next: { date: "2026-12-08", start: 660, end: 750 }, nextStartMs: now + 2 * H, nowMs: now }) === "inside_notice");
ok("8:30 -> 11:00-1:00 same day (outside, <24h) asks units", classifyMove({ old, next: { date: "2026-12-08", start: 660, end: 780 }, nextStartMs: now + 2 * H, nowMs: now }) === "ask_units");
ok("rebooked next week = fresh notice", classifyMove({ old, next: { date: "2026-12-15", start: 510, end: 750 }, nextStartMs: now + 170 * H, nowMs: now }) === "fresh_notice");
ok("rebooked at 7am next week asks units", classifyMove({ old, next: { date: "2026-12-15", start: 420, end: 600 }, nextStartMs: now + 170 * H, nowMs: now }) === "ask_units");

// Notice wording: every unit gets the notice; wording by access; own unit only
const base = { orgName: "Davis Muscovitch Rentals", jobTitle: "Annual furnace maintenance", unitAddress: "506 Manning Ave Unit 2", date: "2026-12-08", start: 510, end: 750, expectedMinute: 540, firstName: "Sam" };
const nHome = noticeText({ ...base, access: "home", valid: true });
const nLand = noticeText({ ...base, access: "landlord", valid: true });
const nOk = noticeText({ ...base, access: "entry_ok", valid: true });
const nShort = noticeText({ ...base, access: "landlord", valid: false });
ok("valid notice says notice of entry", nHome.body.includes("written notice of entry") && nHome.subject.startsWith("Notice of entry"));
ok("notice has what, when, where", /What: /.test(nLand.body) && /When: .*between 8:30 AM and 12:30 PM/.test(nLand.body) && /Where: your unit at 506 Manning Ave Unit 2/.test(nLand.body));
ok("estimate is an estimate", nLand.body.includes("about 9:00 AM") && nLand.body.includes("estimate, not a set time"));
ok("landlord access: don't need to be home, landlord lets tech in", nLand.body.includes("You don't need to be home.") && nLand.body.includes("We or our superintendent will let the technician in"));
const nC = noticeText({ ...base, access: "landlord", valid: true, contactName: "Davis Muscovitch Rentals", contactPhone: "416-555-0100" });
ok("email notice has contact name and phone (LTB rule)", nC.body.includes("Contact: Davis Muscovitch Rentals, 416-555-0100"));
ok("entry ok wording", nOk.body.includes("OK to go in if you are out") && nOk.body.includes("will let the technician in"));
ok("under 24h is not called a notice", !nShort.body.includes("notice of entry") && nShort.body.includes("only go in if you are home"));
ok("no other unit named", !nLand.body.includes("Unit 1") && !nLand.body.includes("Lower"));

// S864g: trusted trade enters alone (landlord's written authorization)
const nAlone = noticeText({ ...base, access: "landlord", valid: true, tradeEntersAlone: "Keystone Mechanical" });
ok("notice names the trade entering alone", nAlone.body.includes("Keystone Mechanical may let themselves in if you are out.") && !nAlone.body.includes("superintendent"));
const nHomeAlone = noticeText({ ...base, access: "home", valid: true, tradeEntersAlone: "Keystone Mechanical" });
ok("home unit wording unchanged when trusted", nHomeAlone.body.includes("You told us you can be home then."));

// Days that work: aggregate, latest of earliest starts, no names
const d1 = { answered_at: T, availability: [W("2026-12-14", 570, 1020), W("2026-12-15", 480, 1020)] };
const d2 = { answered_at: T, availability: [W("2026-12-14", 480, 600), W("2026-12-16", 480, 600)] };
const line = daysThatWorkLine([d1, d2, { answered_at: null, availability: [] }]);
ok("days line only common days", !!line && line.includes("Dec 14") && !line.includes("Dec 15") && !line.includes("Dec 16"));
ok("days line keeps latest earliest start", !!line && line.includes("from 9:30 AM"));
ok("days line says when a unit has not answered", !!line && line.startsWith("Days that work for the units that have answered so far (2 of 3)"));
ok("days line none", daysThatWorkLine([d2, { answered_at: T, availability: [W("2026-12-20", 480, 600)] }]) === null);
ok("estimate label", estimateLabel(540) === "about 9:00 AM" && estimateLabel(null) === "");

// Trade email: one email, ordered, access per unit, no codes
const tv = tradeVisitText({
  orgName: "Davis", jobTitle: "Annual furnace maintenance", building: "506 Manning Ave", date: "2026-12-08", start: 510, end: 750,
  units: [
    { address: "Unit 2", order: 2, expectedMinute: 540, access: "landlord", mustAccess: false, note: "dog" },
    { address: "Lower", order: 1, expectedMinute: 510, access: "home", mustAccess: false, note: null },
    { address: "Unit 1", order: 3, expectedMinute: null, access: "entry_ok", mustAccess: true, note: null },
  ],
  buildingNotes: ["Thermostat: Main floor, runs the basement furnace"], scope: "Ductless unit needs a ladder", landlordPhone: "416-555-0100",
});
ok("trade email ordered", tv.body.indexOf("1. Lower") < tv.body.indexOf("2. Unit 2") && tv.body.indexOf("2. Unit 2") < tv.body.indexOf("3. Unit 1"));
ok("trade email access lines", tv.body.includes("tenant home") && tv.body.includes("landlord or super lets you in (call 416-555-0100)") && tv.body.includes("tenant OK if out; landlord or super lets you in"));
ok("trade email must reach + note + scope + notes", tv.body.includes("must reach this unit") && tv.body.includes("note: dog") && tv.body.includes("Job: Ductless") && tv.body.includes("Thermostat"));
ok("trade email one visit", tv.body.includes("One visit for all units"));
const tvAlone = tradeVisitText({
  orgName: "Davis", jobTitle: "Annual furnace maintenance", building: "506 Manning Ave", date: "2026-12-08", start: 510, end: 750,
  units: [{ address: "Unit 2", order: 1, expectedMinute: null, access: "landlord", mustAccess: false, note: null }],
  buildingNotes: [], scope: null, landlordPhone: "416-555-0100", mayEnterAlone: true,
});
ok("trusted trade email: may enter on own, no codes", tvAlone.body.includes("you may enter on your own (access from the landlord on the day, 416-555-0100)") && !/code|lockbox/i.test(tvAlone.body));
const mig7 = readFileSync("supabase/migrations/0357_trade_may_enter_alone.sql", "utf8");
ok("mig 0357 additive default off", mig7.includes("may_enter_alone boolean not null default false"));
ok("trade email has no codes", !/code|lockbox|password/i.test(tv.body));

// Keystone asks "does Monday or Tuesday work?": day-long trade windows
const mon = W("2026-12-14", 480, 1020), tue = W("2026-12-15", 480, 1020);
const uA = { answered_at: T, availability: [W("2026-12-14", 480, 1020)] }; // home all Monday
const uB = { answered_at: T, availability: [W("2026-12-14", 570, 720), W("2026-12-15", 780, 1020)] }; // Mon 9:30-12, Tue 1-5
ok("Mon: A whole, B part", unitFit(uA, mon) === "whole" && unitFit(uB, mon) === "part");
ok("Tue: A not home, B part", unitFit(uA, tue) === "no" && unitFit(uB, tue) === "part");
ok("days line for Keystone", daysThatWorkLine([uA, uB]) === "Days that work for every unit: Mon, Dec 14 (from 9:30 AM).");
const ract = readFileSync("app/repair/[token]/actions.ts", "utf8");
ok("tenant can add up to three free-time rows", ract.includes('["", "_1", "_2", "_3"]'));

// --- status + lines
ok("status answered", unitStatus({ answered_at: T, link_sent_at: null, has_email: false }) === "answered");
ok("status no email", unitStatus({ answered_at: null, link_sent_at: null, has_email: false }) === "no_email");
ok("status waiting", unitStatus({ answered_at: null, link_sent_at: T, has_email: true }) === "waiting");
ok("status not sent", unitStatus({ answered_at: null, link_sent_at: null, has_email: true }) === "not_sent");
ok("every status labelled", Object.keys(UNIT_STATUS_LABEL).length === 4);
ok("answer line", unitAnswerLine([{ answered_at: T }, { answered_at: null }, { answered_at: null }]) === "1 of 3 units answered");
ok("answer line singular", unitAnswerLine([{ answered_at: null }]) === "0 of 1 unit answered");

// --- primary tenant
type P = { name: string; is_primary?: boolean; email?: string; phone?: string };
const pt = (list: P[]) => primaryTenant<P>(list);
ok("primary wins", pt([{ name: "a", email: "a@x" }, { name: "b", is_primary: true }])!.name === "b");
ok("first with contact", pt([{ name: "a" }, { name: "b", phone: "1" }])!.name === "b");
ok("first otherwise", pt([{ name: "a" }, { name: "b" }])!.name === "a");
ok("none", pt([]) === null);

// --- equipment label
ok("labelText trims and collapses", labelText("  GSW   Water  Heater ") === "GSW Water Heater");
ok("labelText caps 80", labelText("x".repeat(200))!.length === 80);
ok("labelText empty -> null", labelText("   ") === null && labelText(5) === null);
const draft = {
  kind: "plate" as const,
  appliance_type: null,
  make: "GSW",
  model: "6G40S30",
  serial: " 1234 5678 ",
  install_year: 2014,
  warranty_months: null,
  recommended_consumables: [],
} as any;
const q = equipmentLabelToQuery(draft, "new");
ok("to query", q.eqscan === "ok" && q.eq_target === "new" && q.eq_make === "GSW" && q.eq_serial === "1234 5678" && q.eq_year === "2014");
const back = equipmentLabelFromQuery(q);
ok("round trip", !!back && back.target === "new" && back.model === "6G40S30" && back.install_year === 2014);
const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
ok("row target kept", equipmentLabelFromQuery({ ...q, eq_target: id })!.target === id);
ok("bad target refused", equipmentLabelFromQuery({ ...q, eq_target: "x'; drop" }) === null);
ok("not ok -> null", equipmentLabelFromQuery({ eqscan: "failed", eq_target: "new" }) === null);
ok("ok but empty -> null", equipmentLabelFromQuery({ eqscan: "ok", eq_target: "new" }) === null);
ok("silly year dropped", equipmentLabelFromQuery({ eqscan: "ok", eq_target: "new", eq_make: "A", eq_year: "3021" })!.install_year === null);
ok("receipt draft has no year", equipmentLabelToQuery({ ...draft, kind: "receipt" }, "new").eq_year === undefined);
ok("summary", labelSummary({ make: "GSW", model: "6G40", serial: "99" }) === "GSW · 6G40 · serial 99");
ok("summary empty", labelSummary({ make: null, model: null, serial: null }) === "");
for (const k of ["unconfigured", "empty", "failed", "badtype", "none"]) ok(`scan note ${k}`, !!EQUIPMENT_SCAN_NOTE[k]);

// --- no em dashes in new user-facing text (standing rule)
for (const f of [
  "lib/visit-units.ts",
  "lib/equipment-label.ts",
]) {
  const src = readFileSync(f, "utf8");
  ok(`no em dash in ${f}`, !src.includes("—"));
}
const eqSrc = readFileSync("app/dashboard/properties/[id]/equipment-section.tsx", "utf8");
const eqNew = eqSrc.slice(eqSrc.indexOf("/** S864: photo of the label"), eqSrc.indexOf("function installLabel"));
ok("label scan UI present", eqNew.length > 100);
ok("no em dash in label scan UI", !eqNew.includes("\u2014"));
const maint = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
ok("building panel wired", maint.includes("<BuildingVisitPanel"));
for (const f of ["app/dashboard/maintenance/building-visit-panel.tsx", "lib/entry-notice.ts", "lib/building-visit-server.ts"]) {
  ok(`no em dash in ${f}`, !readFileSync(f, "utf8").includes("\u2014"));
}


// --- migration shape
const mig0 = readFileSync("supabase/migrations/0355_building_visits.sql", "utf8") + readFileSync("supabase/migrations/0356_equipment_labels.sql", "utf8");
ok("mig: table", mig0.includes("create table if not exists public.work_order_appointment_units"));
ok("mig: rls on", mig0.includes("alter table public.work_order_appointment_units enable row level security"));
ok("mig: anon revoked", mig0.includes("revoke all on public.work_order_appointment_units from anon"));
ok("mig: one row per unit", mig0.includes("unique (appointment_id, property_id)"));
ok("mig: equipment columns", /add column if not exists make/.test(mig0) && /serial text/.test(mig0));

// --- wiring
const act = readFileSync("app/repair/[token]/actions.ts", "utf8");
ok("tenant submit recomputes for a unit", act.includes("recomputeCombinedAvailability(admin, view.appointmentId)"));
const cron = readFileSync("app/api/cron/appointment-reminder/route.ts", "utf8");
ok("reminder reaches building units", cron.includes("loadVisitUnits(admin, row.id)"));
const srv = readFileSync("lib/visit-units-server.ts", "utf8");
ok("stored list is the union", srv.includes("unionUnitAvailability((data"));
const mact = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
const panel = readFileSync("app/dashboard/maintenance/building-visit-panel.tsx", "utf8");
ok("grid shows who is home per window", panel.includes("Who is home in each of the trade"));
ok("cancel asks days again", mact.includes("cancelBuildingVisit") && mact.includes("answered_at: null"));
ok("moves clear reminders", (mact.match(/\.\.\.REMINDER_RESET/g) ?? []).length >= 2);
const bvs = readFileSync("lib/building-visit-server.ts", "utf8");
ok("notice logged per unit", bvs.includes('from("entry_notices").insert'));
ok("email notice only with consent", bvs.includes("u.email_notice_consent ? emailsOf(u) : []"));
const mig = readFileSync("supabase/migrations/0355_building_visits.sql", "utf8");
ok("mig: notice log", mig.includes("create table if not exists public.entry_notices"));
ok("mig: consent", mig.includes("email_notice_consent"));
ok("mig: no equipment in 0355", !mig.includes("unit_equipment"));

console.log(`S864 visit units + labels: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
