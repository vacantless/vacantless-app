// S863: building book (migration 0354): notes, buy-before-the-visit list, coverage.
// Run: npx tsx scripts/test-s863-building-book.ts
import { readFileSync } from "node:fs";
import {
  buyBeforeVisitList,
  buyListForJob,
  buyListGaps,
  cleanNote,
  coverageForJob,
  coverageLine,
  orderNotes,
  renewingSoon,
  type CoveragePlan,
} from "../lib/building-book";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}

// --- notes
ok("cleanNote trims", JSON.stringify(cleanNote("  Thermostat ", " Main floor ")) === JSON.stringify({ label: "Thermostat", body: "Main floor" }));
ok("cleanNote empty label", cleanNote("", "x") === null);
ok("cleanNote empty body", cleanNote("x", "   ") === null);
ok("cleanNote caps label 60", cleanNote("a".repeat(90), "b")!.label.length === 60);
ok("cleanNote caps body 500", cleanNote("a", "b".repeat(900))!.body.length === 500);
const ordered = orderNotes([
  { label: "B", body: "b", sort: 2 },
  { label: "A", body: "a", sort: 0 },
  { label: "A2", body: "a2", sort: 0 },
]);
ok("orderNotes by sort then given", ordered.map((n) => n.label).join(",") === "A,A2,B");

// --- buy list
const lines = buyBeforeVisitList(
  [
    { battery_type: "AA", battery_count: 2, quantity: 3 },
    { battery_type: " aa ", battery_count: null, quantity: 1 },
    { battery_type: "9V", battery_count: 1, quantity: 1 },
    { battery_type: "Sealed 10-year", battery_count: null, quantity: 4 },
    { battery_type: null, battery_count: null, quantity: 2 },
  ],
  [
    { equipment_type: "furnace", filter_size: "16x25x1", filter_count: 1, quantity: 1 },
    { equipment_type: "furnace", filter_size: "16 X 25 X 1", filter_count: 2, quantity: 1 },
    { equipment_type: "furnace", filter_size: "20x20x1", filter_count: null, quantity: null },
    { equipment_type: "water_heater", filter_size: "16x25x1", filter_count: 5, quantity: 1 },
  ],
);
ok("filters first", lines[0].kind === "filter" && lines[1].kind === "filter");
ok("same filter merged regardless of spaces/case", lines[0].spec === "16x25x1" && lines[0].count === 3);
ok("water heater filter ignored", !lines.some((l) => l.kind === "filter" && l.count > 3));
ok("second filter size", lines[1].spec === "20x20x1" && lines[1].count === 1);
ok("singular filter text", lines[1].text === "1 furnace filter, 20x20x1");
const aa = lines.find((l) => l.kind === "battery" && l.spec === "AA");
ok("AA batteries added up (2x3 + 1)", aa?.count === 7);
ok("AA text plural", aa?.text === "7 AA batteries for the detectors");
ok("sealed detectors need no battery", !lines.some((l) => /sealed/i.test(l.spec)));
ok("9V singular", lines.find((l) => l.spec === "9V")?.text === "1 9V battery for the detectors");
ok("four lines total", lines.length === 4);
ok("empty list -> empty job text", buyListForJob([]) === "");
ok("job text has heading and dashes", buyListForJob(lines).startsWith("Buy before the visit:\n- 3 furnace filters, 16x25x1"));
const gaps = buyListGaps(
  [{ battery_type: null, battery_count: null, quantity: 1 }, { battery_type: "AA", battery_count: 1, quantity: 1 }],
  [{ equipment_type: "furnace", filter_size: "", filter_count: null, quantity: 1 }, { equipment_type: "water_heater", filter_size: null, filter_count: null, quantity: 1 }],
);
ok("gaps count furnaces only", gaps.furnacesNoFilter === 1);
ok("gaps count detectors", gaps.detectorsNoBattery === 1);

// --- coverage
const plans: CoveragePlan[] = [
  { id: "1", building_key: "506 manning", provider: "Enercare", covers: "water heater repairs.", categories: ["plumbing"], renewal_on: "2027-06-01", claim_phone: "1-855-000-0000", account_number: "A1" },
  { id: "2", building_key: null, provider: "HomeShield", covers: "furnace repairs", categories: ["hvac"], renewal_on: "2026-11-01", claim_phone: null, account_number: null },
  { id: "3", building_key: "other st", provider: "Other", covers: "everything", categories: [], renewal_on: null, claim_phone: null, account_number: null },
  { id: "4", building_key: "506 manning", provider: "AnyCo", covers: "any repair", categories: [], renewal_on: null, claim_phone: "555", account_number: null },
];
const plumb = coverageForJob(plans, { buildingKey: "506 manning", category: "plumbing" }, "2026-12-05");
ok("plumbing at 506 gets Enercare + AnyCo", plumb.map((p) => p.id).sort().join(",") === "1,4");
const hvac = coverageForJob(plans, { buildingKey: "506 manning", category: "hvac" }, "2026-12-05");
ok("hvac gets account-wide lapsed plan + AnyCo", hvac.map((p) => p.id).sort().join(",") === "2,4");
ok("lapsed sorts last", hvac[hvac.length - 1].id === "2" && hvac[hvac.length - 1].lapsed);
ok("other building plan never leaks", !coverageForJob(plans, { buildingKey: "506 manning", category: "general" }, "2026-12-05").some((p) => p.id === "3"));
ok("no building: only account-wide", coverageForJob(plans, { buildingKey: null, category: "hvac" }, "2026-12-05").map((p) => p.id).join(",") === "2");
ok(
  "line with claim and account",
  coverageLine(plumb.find((p) => p.id === "1")!) === "Enercare covers water heater repairs. Claim: 1-855-000-0000 (account A1). Renews 2027-06-01.",
);
ok("lapsed line warns", /has passed: check it is still active/.test(coverageLine(hvac.find((p) => p.id === "2")!)));
ok("renewing soon within 45 days", renewingSoon(plans, "2027-05-01").map((p) => p.id).join(",") === "1");
ok("renewing soon ignores past", renewingSoon(plans, "2026-12-05").length === 0);

// --- wiring (source checks)
const mig = readFileSync("supabase/migrations/0354_building_book.sql", "utf8");
ok("migration: RLS on building_notes", /alter table public\.building_notes enable row level security/.test(mig));
ok("migration: RLS on coverage_plans", /alter table public\.coverage_plans enable row level security/.test(mig));
ok("migration: anon revoked from both tables", (mig.match(/revoke all on public\.(building_notes|coverage_plans) from anon/g) ?? []).length === 2);
ok("migration: dispatch notes refuse expired links", /v_expires <= now\(\)/.test(mig));
ok("migration: dispatch notes return label and body only", /jsonb_build_object\('label', n\.label, 'body', n\.body\)/.test(mig));
const job = readFileSync("app/job/[token]/page.tsx", "utf8");
ok("job link calls the notes RPC", job.includes('rpc("get_building_notes_for_dispatch"'));
const crew = readFileSync("app/crew/[token]/page.tsx", "utf8");
ok("crew link shows How the buildings work", crew.includes("How the buildings work"));
const sv = readFileSync("lib/service-visits-server.ts", "utf8");
ok("yearly job gets the buy list", sv.includes("buyListForJob("));
const repairs = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
ok("repairs page links the building book", repairs.includes('href="/dashboard/maintenance/building-book"'));
ok("repairs job checks coverage", repairs.includes("coverageForJob(coveragePlans"));
const pageSrc = readFileSync("app/dashboard/maintenance/building-book/page.tsx", "utf8");
ok("no em dashes in building book copy", !/[–—]/.test(pageSrc));

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
