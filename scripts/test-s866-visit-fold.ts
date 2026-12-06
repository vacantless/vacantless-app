// S866: fold other jobs at the building into a booked visit (phase 2 item 4 of
// REVIEW-S864-SCHEDULING-ENGINE), migration 0361.
// Run: npx tsx scripts/test-s866-visit-fold.ts
import { readFileSync } from "node:fs";
import {
  foldCandidates,
  canFold,
  foldStatus,
  extraJobsForUnit,
  unitVisitTitle,
  addedJobAskText,
  tradeExtraLines,
  orderBuilding,
  type FoldOrder,
} from "../lib/visit-fold";
import { tradeVisitText } from "../lib/entry-notice";

let failed = 0;
function ok(cond: unknown, name: string) {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed++;
    console.log(`FAIL ${name}`);
  }
}

const B = "506 manning ave";
const props: Record<string, string | null> = { upper: B, lower: B, other: "59 dupont st" };
const host = { id: "host", building_key: B, trade_contact_id: "keystone" };
const o = (p: Partial<FoldOrder> & { id: string }): FoldOrder => ({
  title: p.id,
  status: "open",
  property_id: null,
  building_key: null,
  trade_contact_id: null,
  visit_appointment_id: null,
  ...p,
});
const orders = [
  o({ id: "host", building_key: B, trade_contact_id: "keystone" }),
  o({ id: "filters", building_key: B }),
  o({ id: "upper-thermostat", property_id: "upper", trade_contact_id: "keystone" }),
  o({ id: "lower-tap", property_id: "lower", trade_contact_id: "plumber" }),
  o({ id: "dupont", property_id: "other" }),
  o({ id: "done", property_id: "upper", status: "completed" }),
  o({ id: "cancelled", building_key: B, status: "cancelled" }),
  o({ id: "already", building_key: B, visit_appointment_id: "appt-2" }),
];
ok(orderBuilding(orders[2], props) === B && orderBuilding(orders[1], props) === B, "a unit job belongs to its unit's building");
const c = foldCandidates(host, orders, props);
ok(c.foldable.map((x) => x.id).join(",") === "filters,upper-thermostat", "foldable: no trade or the same trade, open, same building");
ok(c.otherTrade.map((x) => x.id).join(",") === "lower-tap", "another trade is listed apart");
ok(!c.foldable.concat(c.otherTrade).some((x) => ["host", "dupont", "done", "cancelled", "already"].includes(x.id)), "never itself, another building, closed or already on a visit");
const noTradeHost = foldCandidates({ ...host, trade_contact_id: null }, orders, props);
ok(noTradeHost.otherTrade.some((x) => x.id === "upper-thermostat") && noTradeHost.foldable.some((x) => x.id === "filters"), "visit with no trade: only jobs with no trade fold");
ok(canFold(host, orders[1], props) && !canFold(host, orders[3], props) && !canFold(host, orders[4], props), "server re-check");

ok(foldStatus({ affectedUnits: 1, unitJob: true, validNotice: true }) === "notice", "24h+: fresh notice");
ok(foldStatus({ affectedUnits: 2, unitJob: false, validNotice: false }) === "ask", "under 24h: ask, only if home or agree");
ok(foldStatus({ affectedUnits: 0, unitJob: false, validNotice: true }) === "common", "common areas: no notice");
ok(foldStatus({ affectedUnits: 0, unitJob: true, validNotice: false }) === "no_tenant", "unit with no tenant: no notice");

const folded = [
  { id: "1", title: "Replace the filter", property_id: null, enters_units: true },
  { id: "2", title: "Upper thermostat", property_id: "upper", enters_units: false },
  { id: "3", title: "Hallway light", property_id: null, enters_units: false },
];
ok(extraJobsForUnit("upper", folded).join("|") === "Replace the filter|Upper thermostat", "Upper's notice names its job and the in-unit building job");
ok(extraJobsForUnit("lower", folded).join("|") === "Replace the filter", "Lower never sees Upper's job or the hallway");
ok(unitVisitTitle("Furnace service", ["A", "B"]) === "Furnace service; also: A; B" && unitVisitTitle("Furnace service", []) === "Furnace service", "notice title");

const ask = addedJobAskText({ firstName: "Rose", hostTitle: "furnace service", addedTitle: "Upper thermostat", unitAddress: "506 Manning Ave Upper", dateLabel: "Monday, December 7", start: 510, end: 750 });
ok(ask.body.includes("not a notice of entry") && ask.body.includes("only do it if you are home or you tell us it is OK"), "under 24h: says it is not a notice and asks");
ok(!/[‒–—―]/.test(ask.subject + ask.body), "ask has no em dashes");

const lines = tradeExtraLines([
  { ...folded[0], status: "notice" },
  { ...folded[1], status: "ask", unitAddress: "506 Manning Ave Upper" },
  { ...folded[2], status: "common" },
]);
ok(lines[0].includes("every unit") && lines[1].includes("Upper") && lines[1].includes("only if the tenant") && lines[2].includes("common areas"), "trade lines say where and any condition");
const mail = tradeVisitText({
  orgName: "X", jobTitle: "Furnace service", building: "506 Manning Ave", date: "2026-12-09", start: 510, end: 750,
  units: [], buildingNotes: [], scope: null, landlordPhone: null, extraJobs: lines, updated: true,
});
ok(mail.subject.startsWith("Updated:") && mail.body.includes("Also on this visit:"), "trade email: Updated, with the added jobs");
ok(!/door code|lockbox code/i.test(mail.body), "no codes");

// Wiring.
const mig = readFileSync("supabase/migrations/0361_visit_fold_jobs.sql", "utf8");
ok(/visit_appointment_id uuid\s+references public\.work_order_appointments\(id\) on delete set null/.test(mig), "0361 links a job to a visit");
ok(/'added_ask'/.test(mig) && /'heads_up'/.test(mig), "0361 keeps every log kind and adds added_ask");
const actions = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
const fold = actions.slice(actions.indexOf("export async function foldJobIntoVisit"), actions.indexOf("export async function unfoldJobFromVisit"));
ok(fold.includes("canFold(") && fold.includes('.is("visit_appointment_id", null)') && fold.includes('.eq("organization_id", org.id)'), "fold re-checks, scoped, never steals a job on another visit");
ok(fold.indexOf(".update({") < fold.indexOf("sendVisitNotices("), "job is linked before the notice is built, so the notice names it");
ok(fold.includes('"added_ask"') && fold.includes("updated: true"), "under 24h logs added_ask; trade gets an update");
ok(/scheduled_for: w\.date \}\)\.eq\("visit_appointment_id", appointmentId\)/.test(actions), "added jobs move with the visit");
const server = readFileSync("lib/building-visit-server.ts", "utf8");
ok(server.includes("unitVisitTitle(jobTitle, extraJobsForUnit(u.property_id, folded))"), "every notice names the unit's added jobs");
const printPage = readFileSync("app/dashboard/maintenance/notices/[id]/page.tsx", "utf8");
ok(printPage.includes('n.kind !== "added_ask"'), "print page never replaces a notice with an added-job message");
const panel = readFileSync("app/dashboard/maintenance/building-visit-panel.tsx", "utf8");
ok(panel.includes("foldJobIntoVisit") && panel.includes('if (n.kind === "added_ask") continue;'), "panel: add button; notice log unchanged by asks");

console.log(failed === 0 ? "PASS all" : `FAILED ${failed}`);
if (failed) process.exit(1);
