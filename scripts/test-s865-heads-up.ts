// S865: heads-up relay (phase 2 item 1 of REVIEW-S864-SCHEDULING-ENGINE), migration 0358.
// Run: npx tsx scripts/test-s865-heads-up.ts
import { readFileSync } from "node:fs";
import {
  headsUpCheck,
  headsUpMinutes,
  isoDateInTz,
  visitPositions,
  headsUpEmailText,
  HEADS_UP_REPEAT_MS,
} from "../lib/entry-notice";
import { visitHeadsUpSms, OPT_OUT_LINE, smsSegments } from "../lib/sms";

let failed = 0;
function ok(cond: unknown, name: string) {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed++;
    console.log(`FAIL ${name}`);
  }
}

// Toronto date: 2026-12-07 04:30 UTC is still Dec 6 in Toronto.
ok(isoDateInTz(Date.parse("2026-12-07T04:30:00Z"), "America/Toronto") === "2026-12-06", "toronto date before midnight");
ok(isoDateInTz(Date.parse("2026-12-07T05:30:00Z"), "America/Toronto") === "2026-12-07", "toronto date after midnight");
ok(isoDateInTz(Date.parse("2026-12-07T05:30:00Z"), null) === "2026-12-07", "null tz falls back to Toronto");

ok(headsUpMinutes("10") === 10 && headsUpMinutes("45") === 45, "minutes from the list kept");
ok(headsUpMinutes("7") === 20 && headsUpMinutes(null) === 20 && headsUpMinutes("abc") === 20, "anything else is 20");

const now = Date.parse("2026-12-07T14:00:00Z");
const asked = [{ heads_up: false }, { heads_up: true }];
const base = { chosenDate: "2026-12-07", todayIso: "2026-12-07", units: asked, lastHeadsUpAtMs: null, nowMs: now };
ok(headsUpCheck(base).ok, "booked today, one asked: ok");
ok(JSON.stringify(headsUpCheck({ ...base, chosenDate: null })) === '{"ok":false,"block":"not_booked"}', "not booked");
ok(JSON.stringify(headsUpCheck({ ...base, todayIso: "2026-12-06" })) === '{"ok":false,"block":"not_today"}', "day before refused");
ok(JSON.stringify(headsUpCheck({ ...base, units: [{ heads_up: false }] })) === '{"ok":false,"block":"none_asked"}', "nobody asked");
ok(JSON.stringify(headsUpCheck({ ...base, lastHeadsUpAtMs: now - 5 * 60_000 })) === '{"ok":false,"block":"recent"}', "second press in 5 min refused");
ok(headsUpCheck({ ...base, lastHeadsUpAtMs: now - HEADS_UP_REPEAT_MS }).ok, "a press 15 min later is allowed");

const pos = visitPositions([
  { id: "a", visit_order: null, address: "506 Manning Ave Upper" },
  { id: "b", visit_order: 1, address: "506 Manning Ave Lower" },
  { id: "c", visit_order: null, address: "506 Manning Ave Main" },
]);
ok(pos.get("b") === 1 && pos.get("c") === 2 && pos.get("a") === 3, "order then address");

const sms = visitHeadsUpSms({ org_name: "Davis Muscovitch Rentals", property_address: "506 Manning Ave Upper", minutes: 20, position: 2, total: 3, expected_label: "9:00 AM" });
ok(sms.includes("about 20 minutes") && sms.includes("2 of 3") && sms.includes("9:00 AM"), "sms says minutes, place and time");
ok(sms.endsWith(OPT_OUT_LINE), "sms ends with the opt-out line");
ok(!/[‒–—―]/.test(sms), "sms has no em dashes");
ok(smsSegments(sms) <= 2, "sms fits two segments");
const solo = visitHeadsUpSms({ org_name: null, property_address: null, minutes: 10, position: 1, total: 1, expected_label: null });
ok(!solo.includes("of 1") && solo.includes("Your property team") && solo.includes("your unit"), "single unit, no names: plain");
ok(!/notice/i.test(sms), "the heads-up never calls itself a notice");

const mail = headsUpEmailText({ orgName: "X", firstName: "Rose", unitAddress: "506 Manning Ave Upper", minutes: 30, position: 1, total: 2, expectedMinute: 510 });
ok(mail.subject === "On the way: about 30 minutes" && mail.body.includes("Hi Rose") && mail.body.includes("8:30 AM"), "email text");
ok(!/[‒–—―]/.test(mail.subject + mail.body), "email has no em dashes");

// Migration and wiring
const mig = readFileSync("supabase/migrations/0358_visit_heads_up.sql", "utf8");
ok(/'heads_up'/.test(mig) && /'text'/.test(mig) && /'none'/.test(mig), "0358 widens kind and method");
ok(!/drop table|delete from/i.test(mig), "0358 is additive");
const server = readFileSync("lib/visit-heads-up-server.ts", "utf8");
ok(/trade_access_token/.test(server) && /token_expires_at/.test(server) && /dispatch_status/.test(server), "trade path re-derives from the token");
const tradeActions = readFileSync("app/job/[token]/actions.ts", "utf8");
ok(!/formData\.get\("(unit|appointment|org)/.test(tradeActions), "trade form posts no ids");
const panel = readFileSync("app/dashboard/maintenance/building-visit-panel.tsx", "utf8");
ok(/kind === "heads_up"/.test(panel), "heads-ups kept out of the notice-of-entry log");

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
