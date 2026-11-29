// S849b: REVIEW-S849 findings 5 and 7. The monthly reports use Toronto month
// edges, and an account or rental that started after the month gets no report.
// Run: npx tsx scripts/test-s849b-report-month-edges.ts
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createdAfterReportMonth, inTorontoMonth, torontoDayOf, torontoMonthBounds, torontoOffsetMinutes, torontoStamp, torontoStampOrNull } from "../lib/toronto-month";
import { reportMonthFor } from "../lib/rental-report";
import { loadRentalReport } from "../lib/rental-report-server";
import { loadAccountReport } from "../lib/account-report-server";

let p = 0, f = 0;
function ok(n: string, c: boolean, g?: unknown) { if (c) p++; else { f++; console.log("FAIL", n, JSON.stringify(g ?? "")); } }

// Bounds. Nov 1, 2026 is the day the clocks go back: midnight is still EDT.
const nov = torontoMonthBounds("2026-11-01");
ok("Nov 2026 starts 04:00Z (EDT)", nov.startIso === "2026-11-01T04:00:00.000Z", nov);
ok("Nov 2026 ends 05:00Z (EST)", nov.endIso === "2026-12-01T05:00:00.000Z", nov);
ok("YYYY-MM works too", JSON.stringify(torontoMonthBounds("2026-11")) === JSON.stringify(nov));
const mar = torontoMonthBounds("2026-03-01");
ok("Mar 2026 spans the spring change", mar.startIso === "2026-03-01T05:00:00.000Z" && mar.endIso === "2026-04-01T04:00:00.000Z", mar);
const dec = torontoMonthBounds("2026-12-01");
ok("Dec rolls into the next year", dec.startIso === nov.endIso && dec.endIso === "2027-01-01T05:00:00.000Z", dec);
const jul = torontoMonthBounds("2026-07-01");
ok("a summer month is EDT both ends", jul.startIso === "2026-07-01T04:00:00.000Z" && jul.endIso === "2026-08-01T04:00:00.000Z", jul);
ok("offsets", torontoOffsetMinutes(new Date("2026-07-15T12:00:00Z")) === -240 && torontoOffsetMinutes(new Date("2026-12-15T12:00:00Z")) === -300);
let threw = false;
try { torontoMonthBounds("nonsense"); } catch { threw = true; }
ok("bad month throws", threw);

// Events at the edges. 8 pm Toronto on Nov 30 is 01:00Z on Dec 1.
const NOV30_8PM = "2026-12-01T01:00:00+00:00";
const DEC1_0030 = "2026-12-01T05:30:00+00:00";
const OCT31_9PM = "2026-11-01T01:00:00+00:00"; // still October in Toronto
const NOV1_0030 = "2026-11-01T04:30:00+00:00";
ok("Nov 30 8 pm Toronto is November", inTorontoMonth(NOV30_8PM, "2026-11-01"));
ok("Dec 1 00:30 Toronto is not November", !inTorontoMonth(DEC1_0030, "2026-11-01"));
ok("Dec 1 00:30 Toronto is December", inTorontoMonth(DEC1_0030, "2026-12-01"));
ok("Oct 31 9 pm Toronto is not November", !inTorontoMonth(OCT31_9PM, "2026-11-01"));
ok("Nov 1 00:30 Toronto is November", inTorontoMonth(NOV1_0030, "2026-11-01"));
ok("missing or unreadable is never in the month", !inTorontoMonth(null, "2026-11-01") && !inTorontoMonth("x", "2026-11-01"));
ok("Toronto day", torontoDayOf(NOV30_8PM) === "2026-11-30" && torontoDayOf(DEC1_0030) === "2026-12-01" && torontoDayOf(OCT31_9PM) === "2026-10-31" && torontoDayOf(null) === null);
ok("stamp is Toronto wall time with its offset", torontoStamp(NOV30_8PM) === "2026-11-30T20:00:00-05:00", torontoStamp(NOV30_8PM));
ok("stamp on EDT", torontoStamp(OCT31_9PM) === "2026-10-31T21:00:00-04:00", torontoStamp(OCT31_9PM));
ok("stamp is the same instant", [NOV30_8PM, DEC1_0030, OCT31_9PM, NOV1_0030, "2026-11-01T06:30:00Z"].every((s) => new Date(torontoStamp(s)).getTime() === new Date(s).getTime()));
ok("a plain day is left alone", torontoStamp("2026-11-30") === "2026-11-30" && torontoDayOf("2026-11-30") === "2026-11-30");
ok("unreadable left alone, null stays null", torontoStamp("soon") === "soon" && torontoStampOrNull(null) === null && torontoStampOrNull(undefined) === null);

// Finding 5: started after the month ended.
const range = reportMonthFor("2026-12-01");
ok("the Dec 1 run reports November", range.monthStart === "2026-11-01" && range.monthEnd === "2026-12-01" && range.key === "2026-11");
ok("created Dec 1 9:05 am Toronto is skipped", createdAfterReportMonth("2026-12-01T14:05:00+00:00", range.monthStart));
ok("created Dec 1 00:00 Toronto is skipped", createdAfterReportMonth("2026-12-01T05:00:00+00:00", range.monthStart));
ok("created Nov 30 8 pm Toronto is kept", !createdAfterReportMonth(NOV30_8PM, range.monthStart));
ok("created Nov 30 11:59 pm Toronto is kept", !createdAfterReportMonth("2026-12-01T04:59:59+00:00", range.monthStart));
ok("an old account is kept", !createdAfterReportMonth("2025-03-04T12:00:00+00:00", range.monthStart));
ok("unknown created date is kept", !createdAfterReportMonth(null, range.monthStart) && !createdAfterReportMonth("x", range.monthStart));

// The loaders, on a pretend database that obeys eq / is / gte / lt.
type Rows = Record<string, Record<string, unknown>[]>;
const seen: string[] = [];
function fake(rows: Rows): SupabaseClient {
  const from = (table: string) => {
    let out = [...(rows[table] ?? [])];
    const q: Record<string, unknown> = {};
    const pass = () => q;
    const cmp = (v: unknown, w: unknown) => {
      const a = typeof v === "string" && /T\d\d:/.test(v) ? new Date(v).getTime() : v;
      const b = typeof w === "string" && /T\d\d:/.test(w) ? new Date(w).getTime() : w;
      return (a as number | string) < (b as number | string) ? -1 : (a as number | string) > (b as number | string) ? 1 : 0;
    };
    Object.assign(q, {
      select: pass, order: pass, limit: pass, not: pass, or: pass, neq: pass, in: pass,
      eq: (c: string, v: unknown) => { out = out.filter((r) => !(c in r) || r[c] === v); return q; },
      is: (c: string, v: unknown) => { out = out.filter((r) => (r[c] ?? null) === v); return q; },
      gte: (c: string, v: string) => { seen.push(`${table}.${c}>=${v}`); out = out.filter((r) => r[c] != null && cmp(r[c], v) >= 0); return q; },
      lt: (c: string, v: string) => { seen.push(`${table}.${c}<${v}`); out = out.filter((r) => r[c] != null && cmp(r[c], v) < 0); return q; },
      maybeSingle: async () => ({ data: out[0] ?? null, error: null }),
      then: (res: (v: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data: out, error: null }).then(res),
    });
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const PID = "p1";
const ORG = "o1";
const db: Rows = {
  properties: [{ id: PID, organization_id: ORG, address: "1 Test St, Unit 2, Toronto, ON", status: "available", available_since: "2026-10-01T04:00:00+00:00", building_key: null, archived_at: null }],
  listing_posts: [{ property_id: PID, organization_id: ORG, portal: "kijiji", status: "live", url: "https://www.kijiji.ca/v/1", created_at: "2026-10-02T15:00:00+00:00" }],
  marketing_costs: [],
  leads: [
    { id: "l0", property_id: PID, organization_id: ORG, source: "Kijiji", status: "new", created_at: OCT31_9PM, leased_date: null },
    { id: "l1", property_id: PID, organization_id: ORG, source: "Kijiji", status: "new", created_at: NOV1_0030, leased_date: null },
    { id: "l2", property_id: PID, organization_id: ORG, source: "Kijiji", status: "new", created_at: NOV30_8PM, leased_date: null },
    { id: "l3", property_id: PID, organization_id: ORG, source: "Kijiji", status: "new", created_at: DEC1_0030, leased_date: null },
  ],
  showings: [
    { property_id: PID, organization_id: ORG, scheduled_at: OCT31_9PM, outcome: "attended" },
    { property_id: PID, organization_id: ORG, scheduled_at: NOV30_8PM, outcome: "attended" },
    { property_id: PID, organization_id: ORG, scheduled_at: DEC1_0030, outcome: "attended" },
  ],
  leased_outcomes: [
    { organization_id: ORG, property_id: "gone1", address: "9 Rented St, Toronto, ON", available_since: "2026-11-10T05:00:00+00:00", leased_at: NOV30_8PM, days_on_market: 20 },
    { organization_id: ORG, property_id: "gone2", address: "8 Later St, Toronto, ON", available_since: "2026-11-10T05:00:00+00:00", leased_at: DEC1_0030, days_on_market: 21 },
    { organization_id: ORG, property_id: "gone3", address: "7 Earlier St, Toronto, ON", available_since: "2026-10-10T04:00:00+00:00", leased_at: OCT31_9PM, days_on_market: 21 },
  ],
};

async function main() {
  const prop = { id: PID, organization_id: ORG, address: "1 Test St, Unit 2, Toronto, ON", rent_cents: 200000, available_since: "2026-10-01T04:00:00+00:00", report_next_steps: null };
  const rr = await loadRentalReport(fake(db), prop, range, "2026-12-01", "Test Rentals");
  ok("rental report: November renters are the two inside Toronto November", rr.facts.rentersMonth === 2, rr.facts);
  ok("rental report: only the Nov 30 8 pm viewing counts", rr.facts.bookedMonth === 1 && rr.facts.heldMonth === 1, rr.facts);
  ok("rental report asked the database for the Toronto window", seen.includes(`showings.scheduled_at>=${nov.startIso}`) && seen.includes(`showings.scheduled_at<${nov.endIso}`), seen);
  const decRange = { monthStart: "2026-12-01", monthEnd: "2027-01-01", key: "2026-12" };
  const rd = await loadRentalReport(fake(db), prop, decRange, "2026-12-01", "Test Rentals");
  ok("rental report: December gets the Dec 1 00:30 renter and viewing only", rd.facts.rentersMonth === 1 && rd.facts.bookedMonth === 1, rd.facts);

  seen.length = 0;
  const ar = await loadAccountReport(fake(db), { id: ORG, name: "Test Rentals", plan: "free" }, range, "2026-12-01");
  ok("summary: the unit rented Nov 30 8 pm is a November rental", ar.facts.rentedMonth === 1, ar.facts);
  const rented = ar.facts.units.find((u) => u.state === "rented");
  ok("summary: it reads Rented Nov 30, the Toronto day", rented?.rentedOn === "2026-11-30" && rented.propertyId === "gone1", rented);
  const unit = ar.facts.units.find((u) => u.propertyId === PID);
  ok("summary: the unit's November renters and viewings", unit?.inquiriesMonth === 2 && unit.showingsBooked === 1, unit);
  ok("summary asked the database for the Toronto window", [`leased_outcomes.leased_at>=${nov.startIso}`, `leased_outcomes.leased_at<${nov.endIso}`, `showings.scheduled_at>=${nov.startIso}`, `showings.scheduled_at<${nov.endIso}`].every((s) => seen.includes(s)), seen);

  // Wiring: one helper, both loaders, both sweeps.
  const rs = readFileSync("lib/rental-report-server.ts", "utf8");
  const as = readFileSync("lib/account-report-server.ts", "utf8");
  ok("both loaders use the one helper", rs.includes("torontoMonthBounds(range.monthStart)") && as.includes("torontoMonthBounds(range.monthStart)"));
  ok("no UTC day slicing or day-string timestamp filters left for the month", ![rs, as].some((s) => s.includes("created_at.slice(0, 10) >= range.monthStart") || /_at", range\.month(Start|End)\)/.test(s)));
  const accRoute = readFileSync("app/api/cron/account-report/route.ts", "utf8");
  const rentRoute = readFileSync("app/api/cron/rental-report/route.ts", "utf8");
  ok("account sweep skips an account started after the month", accRoute.includes("createdAfterReportMonth(org.created_at, range.monthStart)) continue;") && /viewings_by_request, created_at"\)/.test(accRoute));
  ok("account sweep checks it before loading or claiming", accRoute.indexOf("createdAfterReportMonth(org.created_at") < accRoute.indexOf("await loadAccountReport(") && accRoute.indexOf("createdAfterReportMonth(org.created_at") < accRoute.indexOf("account_report_sent_month: range.key"));
  ok("rental sweep skips a rental or account started after the month", rentRoute.includes("createdAfterReportMonth(p.created_at, range.monthStart) || createdAfterReportMonth(org.created_at, range.monthStart)) continue;") && rentRoute.includes("rental_report_sent_month, created_at, organization:"));
  ok("rental sweep checks it before loading or claiming", rentRoute.indexOf("createdAfterReportMonth(p.created_at") < rentRoute.indexOf("await loadRentalReport(") && rentRoute.indexOf("createdAfterReportMonth(p.created_at") < rentRoute.indexOf("rental_report_sent_month: range.key"));
  ok("summary page still uses the same loader", readFileSync("app/dashboard/reports/summary/page.tsx", "utf8").includes("loadAccountReport("));
  ok("no em dash in the changed files", ![rs, as, accRoute, rentRoute, readFileSync("lib/toronto-month.ts", "utf8")].some((s) => s.includes("\u2014")));

  console.log(`s849b-report-month-edges: ${p} passed, ${f} failed`);
  if (f) process.exit(1);
}
main().catch((e) => { console.log("FAIL threw", e); process.exit(1); });
