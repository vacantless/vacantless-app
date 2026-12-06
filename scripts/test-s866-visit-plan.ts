// S866: job length per unit and the fit warning (phase 2 item 3 of
// REVIEW-S864-SCHEDULING-ENGINE), migration 0360.
// Run: npx tsx scripts/test-s866-visit-plan.ts
import { readFileSync } from "node:fs";
import { planVisit, planSummary, parseJobMinutes, stopLine, type PlanUnit } from "../lib/visit-plan";
import { tradeVisitText } from "../lib/entry-notice";

let failed = 0;
function ok(cond: unknown, name: string) {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed++;
    console.log(`FAIL ${name}`);
  }
}

const D = "2026-12-09";
const W = { date: D, start_minute: 8 * 60 + 30, end_minute: 12 * 60 + 30 };
function unit(p: Partial<PlanUnit> & { id: string }): PlanUnit {
  return {
    address: `506 Manning Ave ${p.id}`,
    visit_order: null,
    expected_minute: null,
    job_minutes: null,
    answered_at: null,
    availability: [],
    entry_ok: null,
    must_access: false,
    ...p,
  };
}

ok(parseJobMinutes("45") === 45 && parseJobMinutes(" 5 ") === 5 && parseJobMinutes("480") === 480, "lengths 5 to 480 kept");
ok(parseJobMinutes("4") === null && parseJobMinutes("481") === null && parseJobMinutes("") === null && parseJobMinutes("abc") === null && parseJobMinutes(null) === null, "anything else is blank");

ok(planVisit([unit({ id: "Lower" }), unit({ id: "Upper" })], W) === null, "no lengths: no plan");

// Keystone at 506 Manning: Lower first, Upper second; Upper home only from 9:00.
const answered = "2026-12-01T12:00:00Z";
const ks = planVisit(
  [
    unit({ id: "Upper", visit_order: 2, job_minutes: 45, answered_at: answered, entry_ok: false, availability: [{ date: D, start_minute: 9 * 60, end_minute: 13 * 60 }] }),
    unit({ id: "Lower", visit_order: 1, job_minutes: 20 }),
  ],
  W,
)!;
ok(ks.stops[0].id === "Lower" && ks.stops[1].id === "Upper", "order kept");
ok(ks.stops[0].start === 510 && ks.stops[0].end === 530, "Lower 8:30 to 8:50");
ok(ks.stops[1].start === 540 && ks.stops[1].waitedFor === "tenant", "Upper waits for the tenant until 9:00");
ok(ks.fits && ks.finish === 585, "done 9:45, fits");
ok(planSummary(ks).tone === "ok" && planSummary(ks).text.includes("9:45 AM"), "summary says done about 9:45");

// Same tenant but OK to enter while out: no wait.
const ksOk = planVisit(
  [
    unit({ id: "Upper", visit_order: 2, job_minutes: 45, answered_at: answered, entry_ok: true, availability: [{ date: D, start_minute: 9 * 60, end_minute: 13 * 60 }] }),
    unit({ id: "Lower", visit_order: 1, job_minutes: 20 }),
  ],
  W,
)!;
ok(ksOk.stops[1].start === 530 && ksOk.stops[1].waitedFor === null, "OK to enter: no wait");

// Blank length takes the one above; leading blank takes the first set.
const carry = planVisit(
  [unit({ id: "A", visit_order: 1 }), unit({ id: "B", visit_order: 2, job_minutes: 60 }), unit({ id: "C", visit_order: 3 })],
  W,
)!;
ok(carry.stops.map((x) => x.minutes).join(",") === "60,60,60", "blank lengths carried");
ok(carry.guessedCount === 2 && carry.stops[0].guessed && !carry.stops[1].guessed, "guessed counted");
ok(planSummary(carry).text.includes("2 units without a job length"), "summary says lengths were carried");

// Does not fit: 3 x 90 min from 8:30 = 1:00 PM, window ends 12:30.
const over = planVisit(
  [
    unit({ id: "A", visit_order: 1, job_minutes: 90 }),
    unit({ id: "B", visit_order: 2, job_minutes: 90 }),
    unit({ id: "C", visit_order: 3, job_minutes: 90, must_access: true }),
  ],
  W,
)!;
ok(!over.fits && over.finish === 780, "runs to 1:00 PM");
ok(over.stops[2].issues.some((i) => i.kind === "past_window" && i.byMinutes === 30), "last unit 30 min past");
const os = planSummary(over);
ok(os.tone === "warn" && os.text.includes("30 minutes after") && os.text.includes("must reach") && os.text.includes("not covered by the notice"), "warning names the overrun and the must-reach unit");
ok(!/[‒–—―]/.test(os.text + over.stops.map(stopLine).join("")), "no em dashes");

// Tenant leaves before the job ends; tenant gone by the time the trade arrives.
const leaves = planVisit(
  [
    unit({ id: "A", visit_order: 1, job_minutes: 60 }),
    unit({ id: "B", visit_order: 2, job_minutes: 60, answered_at: answered, availability: [{ date: D, start_minute: 9 * 60, end_minute: 10 * 60 }] }),
    unit({ id: "C", visit_order: 3, job_minutes: 30, answered_at: answered, availability: [{ date: D, start_minute: 8 * 60 + 30, end_minute: 9 * 60 }] }),
  ],
  W,
)!;
ok(leaves.stops[1].start === 570 && leaves.stops[1].issues.some((i) => i.kind === "tenant_leaves" && i.homeUntil === 600), "B starts 9:30, tenant home only until 10:00");
ok(leaves.stops[2].issues.some((i) => i.kind === "tenant_out"), "C tenant gone by then");
ok(stopLine(leaves.stops[2]).includes("let the trade in"), "line says who lets the trade in");

// A unit not home at all in the window (and not OK): no wait, no tenant issue (entry with notice).
const out = planVisit([unit({ id: "A", job_minutes: 30, answered_at: answered, availability: [{ date: "2026-12-10", start_minute: 540, end_minute: 600 }] })], W)!;
ok(out.stops[0].start === 510 && out.stops[0].issues.length === 0, "not home that day: no wait, no issue");

// Expected time is never a wait, only a flag when the stop is well after it.
const late = planVisit(
  [unit({ id: "A", visit_order: 1, job_minutes: 90 }), unit({ id: "B", visit_order: 2, job_minutes: 30, expected_minute: 9 * 60 })],
  W,
)!;
ok(late.stops[1].start === 600 && late.stops[1].issues.some((i) => i.kind === "after_expected"), "B at 10:00 is flagged against its 9:00 expected time");
const early = planVisit([unit({ id: "A", job_minutes: 30, expected_minute: 11 * 60 })], W)!;
ok(early.stops[0].start === 510 && early.stops[0].issues.length === 0, "an expected time later than the plan does not hold the trade");

// The trade email shows the length when set.
const mail = tradeVisitText({
  orgName: "Davis Muscovitch Rentals",
  jobTitle: "Furnace service",
  building: "506 Manning Ave",
  date: D,
  start: 510,
  end: 750,
  units: [
    { address: "506 Manning Ave Lower", order: 1, expectedMinute: 510, jobMinutes: 20, access: "landlord", mustAccess: false, note: null },
    { address: "506 Manning Ave Upper", order: 2, expectedMinute: 540, jobMinutes: null, access: "home", mustAccess: true, note: null },
  ],
  buildingNotes: [],
  scope: null,
  landlordPhone: null,
});
ok(mail.body.includes("about 20 min") && !/Upper[^\n]*about \d+ min/.test(mail.body), "trade email: length only where set");

// The trade email carries the job link only when given.
const withLink = tradeVisitText({
  orgName: "X", jobTitle: "Furnace service", building: null, date: D, start: 510, end: 750,
  units: [], buildingNotes: [], scope: null, landlordPhone: null, jobUrl: "https://app.vacantless.com/job/abc",
});
ok(withLink.body.includes('press "On my way"') && withLink.body.includes("/job/abc"), "trade email: job link with On my way");
ok(!mail.body.includes("On my way"), "trade email: no link line when not dispatched");
const server = readFileSync("lib/building-visit-server.ts", "utf8");
ok(/liveTradeJobUrl[\s\S]{0,900}\.eq\("trade_contact_id", tradeContactId\)[\s\S]{0,300}\.in\("dispatch_status"/.test(server), "job link only from a live dispatch to the same trade");
ok(!/insert\(/.test(server.slice(server.indexOf("export async function liveTradeJobUrl"), server.indexOf("/** One consolidated email"))), "job link lookup never creates a dispatch");

// Wiring.
const panel = readFileSync("app/dashboard/maintenance/building-visit-panel.tsx", "utf8");
ok(panel.includes("minutes_${u.id}") && panel.includes("planVisit(planUnits, w)") && panel.includes("applyVisitPlanTimes"), "panel: length field, plan per window, use-times button");
const actions = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
ok(actions.includes("job_minutes: parseJobMinutes(") && /applyVisitPlanTimes[\s\S]{0,900}\.eq\("organization_id", org\.id\)/.test(actions), "actions: save length, use times scoped to the org");
const mig = readFileSync("supabase/migrations/0360_visit_job_minutes.sql", "utf8");
ok(/add column if not exists job_minutes smallint/.test(mig) && /between 5 and 480/.test(mig), "0360 adds job_minutes 5 to 480");
ok(readFileSync("lib/visit-units-server.ts", "utf8").includes("job_minutes"), "server rows carry job_minutes");
ok(readFileSync("app/dashboard/maintenance/page.tsx", "utf8").includes("job_minutes: u.job_minutes"), "page reads job_minutes");

console.log(failed === 0 ? "PASS all" : `FAILED ${failed}`);
if (failed) process.exit(1);
