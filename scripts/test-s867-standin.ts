// S867: stand-in trade for urgent jobs (phase 2 item 5 of REVIEW-S864).
// Run: npx tsx scripts/test-s867-standin.ts
import { readFileSync } from "node:fs";
import {
  STANDIN_WAIT_MS,
  nextIsoDate,
  standinReason,
  standinLine,
  standinAlertHoursOk,
  validStandin,
  standinAlert,
} from "../lib/standin";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}${extra !== undefined ? ` ${JSON.stringify(extra)}` : ""}`);
  }
}

const now = Date.parse("2026-12-07T15:00:00Z"); // 10:00 Toronto
const today = "2026-12-07";
const offered = (minsAgo: number) => ({
  dispatch_status: "offered",
  offered_at: new Date(now - minsAgo * 60_000).toISOString(),
  proposed_date: null,
});
const base = { priority: "urgent", jobOpen: true, todayLocal: today, nowMs: now };

// Dates
ok("next day", nextIsoDate("2026-12-07") === "2026-12-08");
ok("month end", nextIsoDate("2026-12-31") === "2027-01-01");
ok("leap day", nextIsoDate("2028-02-28") === "2028-02-29");
ok("wait is an hour", STANDIN_WAIT_MS === 3_600_000);

// Reasons
ok("declined", standinReason({ ...base, latest: { dispatch_status: "declined", offered_at: null, proposed_date: null } }) === "declined");
ok("offered 59 min: wait", standinReason({ ...base, latest: offered(59) }) === null);
ok("offered 60 min: no answer", standinReason({ ...base, latest: offered(60) }) === "no_answer");
ok("offered with no time: wait", standinReason({ ...base, latest: { dispatch_status: "offered", offered_at: null, proposed_date: null } }) === null);
ok("accepted, no date: fine", standinReason({ ...base, latest: { dispatch_status: "accepted", offered_at: null, proposed_date: null } }) === null);
ok("quoted tomorrow: fine", standinReason({ ...base, latest: { dispatch_status: "quoted", offered_at: null, proposed_date: "2026-12-08" } }) === null);
ok("quoted today: fine", standinReason({ ...base, latest: { dispatch_status: "quoted", offered_at: null, proposed_date: today } }) === null);
ok("quoted in 2 days: too late", standinReason({ ...base, latest: { dispatch_status: "quoted", offered_at: null, proposed_date: "2026-12-09" } }) === "too_late");
ok("scheduled late: too late", standinReason({ ...base, latest: { dispatch_status: "scheduled", offered_at: null, proposed_date: null, scheduled_for: "2026-12-10" } }) === "too_late");
ok("scheduled tomorrow: fine", standinReason({ ...base, latest: { dispatch_status: "scheduled", offered_at: null, proposed_date: "2026-12-20", scheduled_for: "2026-12-08" } }) === null);
ok("completed: never", standinReason({ ...base, latest: { dispatch_status: "completed", offered_at: null, proposed_date: null } }) === null);
ok("cancelled: never", standinReason({ ...base, latest: { dispatch_status: "cancelled", offered_at: null, proposed_date: null } }) === null);
ok("not urgent: never", standinReason({ ...base, priority: "high", latest: { dispatch_status: "declined", offered_at: null, proposed_date: null } }) === null);
ok("closed job: never", standinReason({ ...base, jobOpen: false, latest: { dispatch_status: "declined", offered_at: null, proposed_date: null } }) === null);
ok("never sent: never", standinReason({ ...base, latest: null }) === null);

// Lines
ok("declined line", standinLine("Keystone", "declined", null) === "Keystone declined this urgent job.");
ok("no answer line", standinLine("Keystone", "no_answer", null) === "Keystone has not accepted this urgent job after an hour.");
ok("too late line", standinLine("Keystone", "too_late", { dispatch_status: "quoted", offered_at: null, proposed_date: "2026-12-10" }) === "Keystone can't come until Dec 10.");
ok("blank name", standinLine(" ", "declined", null).startsWith("The trade declined"));
const lines = [
  standinLine("Keystone", "declined", null),
  standinLine("Keystone", "no_answer", null),
  standinLine("Keystone", "too_late", { dispatch_status: "quoted", offered_at: null, proposed_date: "2026-12-10" }),
];
ok("no em dashes", lines.every((l) => !/[‒-―]/.test(l)));

// Hours (Toronto, EST in December)
ok("7:59 am: quiet", !standinAlertHoursOk(Date.parse("2026-12-07T12:59:00Z"), "America/Toronto"));
ok("8 am: ok", standinAlertHoursOk(Date.parse("2026-12-07T13:00:00Z"), "America/Toronto"));
ok("8:59 pm: ok", standinAlertHoursOk(Date.parse("2026-12-08T01:59:00Z"), "America/Toronto"));
ok("9 pm: quiet", !standinAlertHoursOk(Date.parse("2026-12-08T02:00:00Z"), "America/Toronto"));
ok("midnight: quiet", !standinAlertHoursOk(Date.parse("2026-12-07T05:00:00Z"), "America/Toronto"));

// Picking a stand-in
const trades = [
  { id: "a", email: "a@x.ca" },
  { id: "b", email: "b@x.ca" },
  { id: "c", email: null },
  { id: "d", email: "d@x.ca", archived: true },
];
ok("another trade", validStandin("a", "b", trades) === "b");
ok("not itself", validStandin("a", "a", trades) === null);
ok("needs an email", validStandin("a", "c", trades) === null);
ok("not archived", validStandin("a", "d", trades) === null);
ok("not another account's", validStandin("a", "zzz", trades) === null);
ok("blank clears", validStandin("a", "", trades) === null);

// Alert text
const al = standinAlert({ line: "Keystone declined this urgent job.", address: "506 Manning Ave", standinName: "Aviv" });
ok("alert names the stand-in", al.body === "506 Manning Ave. Keystone declined this urgent job. Open it to send it to Aviv.");
ok("alert without a stand-in", standinAlert({ line: "x.", address: null, standinName: null }).body === "x. Open it to send it to another trade.");

// Wiring
const mig = readFileSync("supabase/migrations/0362_trade_standin.sql", "utf8");
ok("migration adds the stand-in", mig.includes("standin_trade_contact_id") && mig.includes("on delete set null") && mig.includes("trade_contacts_standin_not_self"));
ok("migration adds the alert stamp", mig.includes("standin_alerted_at"));
const act = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
const fn = act.slice(act.indexOf("export async function sendToStandin("));
const fnBody = fn.slice(0, fn.indexOf("\n}\n"));
ok("action exists", fnBody.length > 0);
ok("action checks the reason again", fnBody.includes("standinReason("));
ok("action needs manage_work_orders", fnBody.includes('requireCapability("manage_work_orders"'));
ok("action cancels the open offer and tells the trade", fnBody.includes('dispatch_status: "cancelled"') && fnBody.includes('"dispatch.cancelled.trade"'));
ok("action dispatches through the normal path", fnBody.includes("await dispatchWorkOrderToTrade(fd)"));
ok("trade save validates the stand-in", act.includes("validStandin(id, s(formData, \"standin_trade_contact_id\")"));
const server = readFileSync("lib/standin-server.ts", "utf8");
ok("sweep never dispatches", !server.includes("work_order_dispatches\")\n    .insert") && !/\.insert\(/.test(server));
ok("sweep stamps before pushing", server.indexOf("standin_alerted_at: new Date") < server.indexOf("await pushToOrg("));
ok("sweep only once per dispatch", server.includes('.is("standin_alerted_at", null)'));
ok("sweep keeps daytime hours", server.includes("standinAlertHoursOk("));
const cron = readFileSync("app/api/cron/appointment-reminder/route.ts", "utf8");
ok("sweep runs in the reminder cron with its own try", cron.includes("runStandinAlertsForOrg(admin, org, { nowMs, dry })") && cron.includes("`standin:${"));
const page = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
ok("page offers one tap", page.includes("action={sendToStandin}") && page.includes("Send to {sb.standin.name}"));
ok("page has the stand-in picker", page.includes('name="standin_trade_contact_id"'));
ok("page reads the stand-in", page.includes("may_enter_alone, standin_trade_contact_id"));

console.log(`\ns867 stand-in: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
