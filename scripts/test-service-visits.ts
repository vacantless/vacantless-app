// S859e: yearly service visits (window logic, job words, event, page copy).
// Run: npx tsx scripts/test-service-visits.ts
import { readFileSync } from "node:fs";
import {
  isVisitJobDue,
  visitJobDescription,
  visitJobTitle,
  visitWindow,
  SERVICE_VISIT_SUGGESTIONS,
} from "../lib/service-visits";
import { getNotificationEvent, renderNotification } from "../lib/notifications";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}
const due = (today: string, dueMonth: number, lastCreatedOn: string | null = null, active = true) =>
  isVisitJobDue({ today, dueMonth, lastCreatedOn, active }).due;

// Window: 1st of the month before to the end of the due month.
ok("Oct window opens Sep 1", visitWindow(2027, 10).open === "2027-09-01");
ok("Oct window closes Oct 31", visitWindow(2027, 10).close === "2027-10-31");
ok("Jan window opens Dec 1 prior year", visitWindow(2027, 1).open === "2026-12-01");
ok("Feb window closes Feb 28", visitWindow(2027, 2).close === "2027-02-28");
ok("Feb leap year closes Feb 29", visitWindow(2028, 2).close === "2028-02-29");

// Furnace in October.
ok("Aug 31: not yet", !due("2027-08-31", 10));
ok("Sep 1: opens", due("2027-09-01", 10));
ok("Oct 31: still opens if missed", due("2027-10-31", 10));
ok("Nov 1: closed", !due("2027-11-01", 10));
ok("added in Dec for Oct: waits", !due("2026-12-04", 10));
ok("once per season", !due("2027-09-15", 10, "2027-09-01"));
ok("last year's job does not block", due("2027-09-01", 10, "2026-09-01"));
ok("paused never opens", !due("2027-09-15", 10, null, false));
ok("bad month never opens", !due("2027-09-15", 13));
ok("bad date never opens", !due("Sept 15", 10));

// A/C in May.
ok("A/C opens Apr 1", due("2027-04-01", 5));
ok("A/C not in March", !due("2027-03-31", 5));

// January visit: window crosses the year.
ok("Jan visit opens Dec 4", due("2026-12-04", 1));
ok("Jan visit stamped Dec 1 stays done on Jan 10", !due("2027-01-10", 1, "2026-12-01"));
ok("Jan visit open in Jan", due("2027-01-10", 1, "2025-12-01"));

// Words.
ok("title", visitJobTitle(" Furnace service ", 10) === "Furnace service (yearly, October)");
const desc = visitJobDescription({ label: "Furnace service", buildingLabel: "506 Manning Ave", unitCount: 3, notes: "Filters in the basement." });
ok("description names building and units", desc.includes("506 Manning Ave (3 units)"));
ok("description keeps notes", desc.endsWith("Filters in the basement."));
ok("one unit", visitJobDescription({ label: "A/C service", buildingLabel: "X", unitCount: 1 }).includes("(1 unit)"));
ok("suggestions furnace Oct and A/C May", SERVICE_VISIT_SUGGESTIONS.some((x) => x.month === 10) && SERVICE_VISIT_SUGGESTIONS.some((x) => x.month === 5));

// Event.
const ev = getNotificationEvent("leasing.landlord_service_visit_due");
ok("event registered for the operator", !!ev && ev.audience === "operator" && ev.active);
if (ev) {
  const r = renderNotification(ev, null, {
    org_name: "Davis",
    property_address: "506 Manning Ave",
    visit_label: "Furnace service",
    building: "506 Manning Ave",
    trade_name: "Keystone Mechanical Group Inc.",
    due_month: "October",
    job_url: "https://app.vacantless.com/dashboard/maintenance#wo-1",
  });
  ok("subject renders", r.subject === "Furnace service at 506 Manning Ave: time to book it");
  ok("body has the job link", r.body.includes("#wo-1"));
  ok("body names the trade", r.body.includes("Keystone"));
  ok("no tokens left", !/\{\{/.test(r.subject + r.body));
}

// No em dashes in any new copy.
for (const f of [
  "lib/service-visits.ts",
  "lib/service-visits-server.ts",
  "app/dashboard/maintenance/yearly/page.tsx",
  "app/dashboard/maintenance/yearly/actions.ts",
  "supabase/migrations/0350_service_visits.sql",
]) {
  ok(`${f} has no em dash`, !readFileSync(f, "utf8").includes("—"));
}
ok("event copy has no em dash", !!ev && !(ev.label + ev.description + ev.defaultSubject + ev.defaultBody).includes("—"));

// Wiring.
const route = readFileSync("app/api/cron/compliance-calendar/route.ts", "utf8");
ok("cron runs the tier", route.includes("runServiceVisitTier(admin"));
ok("tier runs before the quiet return", route.indexOf("runServiceVisitTier(admin") < route.indexOf('reason: "nothing_due"'));
const notices = readFileSync("app/dashboard/maintenance/notices/page.tsx", "utf8") + readFileSync("app/dashboard/maintenance/notices/actions.ts", "utf8");
ok("notices skip past tenants (page and send)", (notices.match(/\.in\("status", \["active", "upcoming"\]\)/g) ?? []).length === 2);
const repairs = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
ok("Repairs links Yearly visits", repairs.includes('href="/dashboard/maintenance/yearly"'));
ok("job cards carry the wo- anchor", repairs.includes("id={`wo-${o.id}`}"));

console.log(`test-service-visits: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
