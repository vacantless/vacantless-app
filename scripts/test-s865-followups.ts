// S865: building-visit follow-ups (phase 2 item 2 of REVIEW-S864-SCHEDULING-ENGINE), migration 0359.
// Run: npx tsx scripts/test-s865-followups.ts
import { readFileSync } from "node:fs";
import {
  followupDue,
  followupHoursOk,
  bestWindowBlockers,
  followupEmailText,
  blockerEmailText,
  FOLLOWUP_AFTER_MS,
} from "../lib/entry-notice";
import { MESSAGE_ORG_SWITCHES, CATALOG_MESSAGES } from "../lib/message-catalog";

let failed = 0;
function ok(cond: unknown, name: string) {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed++;
    console.log(`FAIL ${name}`);
  }
}
const H = 3_600_000;
const now = Date.parse("2026-12-08T15:00:00Z"); // 10 am Toronto

// --- hours
ok(followupHoursOk(Date.parse("2026-12-08T14:00:00Z"), "America/Toronto"), "9 am Toronto is ok");
ok(!followupHoursOk(Date.parse("2026-12-08T13:59:00Z"), "America/Toronto"), "8:59 am is not");
ok(followupHoursOk(Date.parse("2026-12-09T00:59:00Z"), "America/Toronto"), "7:59 pm is ok");
ok(!followupHoursOk(Date.parse("2026-12-09T01:00:00Z"), "America/Toronto"), "8 pm is not");

// --- followupDue
const sent = (h: number) => new Date(now - h * H).toISOString();
const base = { answered_at: null, link_sent_at: sent(49), followup_count: 0, followup_last_at: null };
ok(followupDue(base, now), "49h after the link, no answer: due");
ok(!followupDue({ ...base, link_sent_at: sent(47) }, now), "47h: not yet");
ok(!followupDue({ ...base, answered_at: sent(1) }, now), "answered: never");
ok(!followupDue({ ...base, link_sent_at: null }, now), "no link sent: never");
ok(!followupDue({ ...base, followup_count: 1, followup_last_at: sent(10) }, now), "second waits 48h after the first");
ok(followupDue({ ...base, link_sent_at: sent(100), followup_count: 1, followup_last_at: sent(48) }, now), "second after 48h");
ok(!followupDue({ ...base, link_sent_at: sent(500), followup_count: 2, followup_last_at: sent(200) }, now), "never a third");
ok(FOLLOWUP_AFTER_MS === 48 * H, "48 hours");

// --- bestWindowBlockers
const W = (date: string, s: number, e: number) => ({ date, start_minute: s, end_minute: e });
const startMs = (w: { date: string; start_minute: number }) => Date.parse(`${w.date}T00:00:00-05:00`) + w.start_minute * 60_000;
const ans = new Date(now - H).toISOString();
const win = W("2026-12-11", 510, 750); // Fri 8:30 to 12:30
const win2 = W("2026-12-12", 510, 750);
const home = (id: string, date = "2026-12-11") => ({ id, answered_at: ans, availability: [W(date, 480, 780)], entry_ok: false as boolean | null });
const away = (id: string, entry: boolean | null = false) => ({ id, answered_at: ans, availability: [W("2026-12-15", 480, 780)], entry_ok: entry });
const noAns = (id: string) => ({ id, answered_at: null, availability: [], entry_ok: null });

let p = bestWindowBlockers([home("a"), home("b"), away("c")], [win], startMs, now);
ok(p && p.blockers.join() === "c" && p.ok === 2 && p.key === "2026-12-11|510|750", "one unit blocks: ask it");
p = bestWindowBlockers([home("a"), home("b"), away("c", true)], [win], startMs, now);
ok(p === null, "the away unit said OK to enter: nobody to ask");
p = bestWindowBlockers([home("a"), away("b"), away("c")], [win], startMs, now);
ok(p === null, "2 of 3 block: don't push that window on them");
p = bestWindowBlockers([home("a"), home("b"), away("c"), noAns("d")], [win], startMs, now);
ok(p && p.blockers.join() === "c", "no-answer units are never blockers (they get reminders)");
p = bestWindowBlockers([home("a"), home("b"), home("c", "2026-12-12"), away("d")], [win, win2], startMs, now);
ok(p && p.window.date === "2026-12-11" && p.blockers.join() === "c,d", "best window = most covered");
const soon = W("2026-12-09", 510, 750); // under 48h ahead
p = bestWindowBlockers([home("a", "2026-12-09"), home("b", "2026-12-09"), away("c")], [soon], startMs, now);
ok(p === null, "a window under 48 hours away is never asked about");
// partial availability is never "ok"
const part = { id: "p", answered_at: ans, availability: [W("2026-12-11", 600, 660)], entry_ok: null };
p = bestWindowBlockers([home("a"), home("b"), part], [win], startMs, now);
ok(p && p.blockers.join() === "p", "home for part of it still blocks");

// --- texts
const f1 = followupEmailText({ firstName: "Rose", jobTitle: "furnace service", unitAddress: "506 Manning Ave Upper", nth: 1 });
const f2 = followupEmailText({ firstName: "Rose", jobTitle: "furnace service", unitAddress: null, nth: 2 });
ok(f1.subject.startsWith("Reminder") && f2.subject.startsWith("Last reminder"), "reminder subjects");
const b = blockerEmailText({ firstName: "Tom", jobTitle: "furnace service", unitAddress: "506 Manning Ave Main", window: win, dateLabel: "Fri, Dec 11" });
ok(b.body.includes("8:30 AM to 12:30 PM") && /Nothing is booked yet/.test(b.body), "blocker text says the window and that nothing is booked");
ok(!/Upper|Lower/.test(b.body), "blocker text names no other unit");
ok(!/[‒-―]/.test(f1.body + f2.body + b.body + b.subject), "no em dashes");

// --- wiring
const mig = readFileSync("supabase/migrations/0359_visit_followups.sql", "utf8");
ok(/followup_count/.test(mig) && /blocker_asked_key/.test(mig) && /visit_followup_enabled boolean not null default true/.test(mig), "0359 columns");
ok(!/drop table|delete from|drop column/i.test(mig), "0359 is additive");
ok((MESSAGE_ORG_SWITCHES as readonly string[]).includes("visit_followup_enabled"), "switch on Every message we send");
const row = CATALOG_MESSAGES.find((m) => m.id === "tenant-building-visit-followup");
ok(row && row.control.type === "switch", "catalog row is a switch");
const cron = readFileSync("app/api/cron/appointment-reminder/route.ts", "utf8");
ok(/runVisitFollowupsForOrg/.test(cron) && /visit_followup_enabled/.test(cron), "the sweep runs the follow-ups");
const srv = readFileSync("lib/visit-followup-server.ts", "utf8");
ok(/\.is\("chosen_date", null\)/.test(srv) && /visit_followup_enabled === false/.test(srv) && /followupHoursOk/.test(srv), "only unbooked visits, switch and hours respected");
const acts = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
ok(/followup_count: 0,/.test(acts), "a cancelled visit resets the follow-ups");
const page = readFileSync("app/dashboard/automations/every-message/page.tsx", "utf8");
ok(/visit_followup_enabled/.test(page), "the page reads the switch");

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
