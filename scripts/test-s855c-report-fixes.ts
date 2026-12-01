// S855c: monthly report fixes (Noam, 2026-12-01).
// Run: npx tsx scripts/test-s855c-report-fixes.ts
import { readFileSync } from "node:fs";
import { foldOldSources, isOldSource, OLD_SOURCES_LABEL } from "../lib/account-report";
import { rentalReportSubject } from "../lib/email";
import { CATALOG_MESSAGES as MESSAGE_CATALOG, MESSAGE_ORG_SWITCHES, catalogProblems } from "../lib/message-catalog";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.log("FAIL", name, extra ?? "");
  }
}

// 1. The report for each rental has its own switch, off by default.
const mig = readFileSync("supabase/migrations/0343_rental_report_per_rental.sql", "utf8");
ok("0343 adds the switch off by default", /rental_report_per_rental_enabled boolean not null default false/.test(mig));
ok("0343 has no drop", !/\bdrop\b/i.test(mig));
const cron = readFileSync("app/api/cron/rental-report/route.ts", "utf8");
ok("per-rental cron needs its own switch on", cron.includes("org.rental_report_per_rental_enabled !== true) continue;"));
ok("per-rental cron reads the switch", cron.includes("rental_report_enabled, rental_report_per_rental_enabled, viewings_by_request"));
ok("per-rental cron no longer runs on the summary switch alone", !cron.includes("org.rental_report_enabled === false) continue;"));
const summaryCron = readFileSync("app/api/cron/account-report/route.ts", "utf8");
ok("summary cron still runs on rental_report_enabled", summaryCron.includes("org.rental_report_enabled === false) continue;"));
ok("the switch can be turned on on Every message we send", (MESSAGE_ORG_SWITCHES as readonly string[]).includes("rental_report_per_rental_enabled"));
const row = (MESSAGE_CATALOG as readonly { id: string; control: { type: string; column?: string } }[]).find((m) => m.id === "you-rental-report-each");
ok("catalog row for each rental uses the new switch", row?.control.type === "switch" && row?.control.column === "rental_report_per_rental_enabled");
const page = readFileSync("app/dashboard/automations/every-message/page.tsx", "utf8");
ok("Every message page reads the new column", page.includes("rental_report_per_rental_enabled"));

ok("catalog has no problems", catalogProblems().length === 0, catalogProblems());

// 2. Old intake folds into one row.
ok("Tally and Calendly are old", isOldSource("Tally Form") && isOldSource("calendly") && isOldSource("Email"));
ok("live sources are not old", !isOldSource("Facebook Marketplace") && !isOldSource("Kijiji") && !isOldSource("website") && !isOldSource("Kijiji (email)") && !isOldSource(null));
const folded = foldOldSources([{ source: "Tally Form" }, { source: "Calendly" }, { source: "Kijiji" }]);
ok("folded rows", folded[0].source === OLD_SOURCES_LABEL && folded[1].source === OLD_SOURCES_LABEL && folded[2].source === "Kijiji");
const acct = readFileSync("lib/account-report.ts", "utf8");
ok("the site table uses the folded leads", acct.includes("const leadsYtd = foldOldSources("));

// 3. Sent as Vacantless, account name in the subject.
ok("subject gets the account name", rentalReportSubject("Fiona Cunningham & Jeff Gross", "Your rentals in November") === "Fiona Cunningham & Jeff Gross: Your rentals in November");
ok("no double prefix", rentalReportSubject("Agile", "Agile: x") === "Agile: x");
ok("no name, no prefix", rentalReportSubject(null, "x") === "x" && rentalReportSubject("Vacantless", "x") === "x");
const email = readFileSync("lib/email.ts", "utf8");
const fn = email.slice(email.indexOf("export async function sendRentalReportEmail"), email.indexOf("export async function sendRentalReportEmail") + 1600);
ok("report sender name is Vacantless", fn.includes('sender: { name: "Vacantless", email: DEFAULT_SENDER_EMAIL }'));
ok("report subject goes through rentalReportSubject", fn.includes("rentalReportSubject(p.org_name, p.subject)"));

console.log(`test-s855c-report-fixes: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
