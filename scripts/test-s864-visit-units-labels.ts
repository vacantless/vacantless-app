// S864: one visit for several units (item 4) + equipment label read (item 5), migration 0355.
// Run: npx tsx scripts/test-s864-visit-units-labels.ts
import { readFileSync } from "node:fs";
import {
  combinedUnitAvailability,
  unitStatus,
  unitAnswerLine,
  primaryTenant,
  UNIT_STATUS_LABEL,
} from "../lib/visit-units";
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
const blockStart = maint.indexOf("S864: one visit, several units.");
ok("building panel present", blockStart > 0);
ok("no em dash in building panel", !maint.slice(blockStart, blockStart + 4000).includes("—"));

// --- migration shape
const mig = readFileSync("supabase/migrations/0355_visit_units_equipment_labels.sql", "utf8");
ok("mig: table", mig.includes("create table if not exists public.work_order_appointment_units"));
ok("mig: rls on", mig.includes("alter table public.work_order_appointment_units enable row level security"));
ok("mig: anon revoked", mig.includes("revoke all on public.work_order_appointment_units from anon"));
ok("mig: one row per unit", mig.includes("unique (appointment_id, property_id)"));
ok("mig: equipment columns", /add column if not exists make/.test(mig) && /serial text/.test(mig));

// --- wiring
const act = readFileSync("app/repair/[token]/actions.ts", "utf8");
ok("tenant submit recomputes for a unit", act.includes("recomputeCombinedAvailability(admin, view.appointmentId)"));
const cron = readFileSync("app/api/cron/appointment-reminder/route.ts", "utf8");
ok("reminder reaches building units", cron.includes("loadVisitUnits(admin, row.id)"));

console.log(`S864 visit units + labels: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
