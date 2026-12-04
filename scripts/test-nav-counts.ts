// S858a: counts on the menu (lib/nav-counts.ts).
import { badgeText, countFromRows, countSpoken, tabTotal, titleWithCount, NO_COUNTS } from "../lib/nav-counts";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL ${name} ${detail}`);
  }
}

const now = Date.parse("2026-12-04T15:00:00Z");
const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
const hoursAhead = (h: number) => new Date(now + h * 3600_000).toISOString();

// badge text
check("0 shows nothing", badgeText(0) === null);
check("negative shows nothing", badgeText(-2) === null);
check("NaN shows nothing", badgeText(Number.NaN) === null);
check("3 shows 3", badgeText(3) === "3");
check("9 shows 9", badgeText(9) === "9");
check("10 shows 9+", badgeText(10) === "9+");

// tab title
check("adds count", titleWithCount("Rentals | Vacantless", 3) === "(3) Rentals | Vacantless");
check("replaces count", titleWithCount("(3) Rentals | Vacantless", 5) === "(5) Rentals | Vacantless");
check("replaces 9+", titleWithCount("(9+) Today", 2) === "(2) Today");
check("0 removes count", titleWithCount("(4) Today", 0) === "Today");
check("12 shows 9+", titleWithCount("Today", 12) === "(9+) Today");
check("no double prefix", titleWithCount(titleWithCount("Today", 2), 2) === "(2) Today");

// tab total leaves repairs out when the account has no Repairs menu
const c = { renters: 2, viewings: 1, repairs: 4, urgentRepairs: 1 };
check("total with repairs", tabTotal(c, true) === 7);
check("total without repairs", tabTotal(c, false) === 3);
check("no counts total 0", tabTotal(NO_COUNTS, true) === 0);

// counting
const leads = [
  { id: "a", status: "new", created_at: hoursAgo(2) }, // waiting
  { id: "b", status: "new", created_at: hoursAgo(5) }, // auto-reply went out
  { id: "c", status: "new", created_at: hoursAgo(24 * 20) }, // too old for Today
  { id: "d", status: "replied", created_at: hoursAgo(1) }, // not new
];
const showings = [
  { scheduled_at: hoursAhead(3), confirmed_at: null, outcome: "scheduled" }, // counts
  { scheduled_at: hoursAhead(30), confirmed_at: null, outcome: null }, // counts
  { scheduled_at: hoursAhead(60), confirmed_at: null, outcome: "scheduled" }, // past 48 h
  { scheduled_at: hoursAhead(4), confirmed_at: hoursAgo(1), outcome: "scheduled" }, // confirmed
  { scheduled_at: hoursAhead(4), confirmed_at: null, outcome: "cancelled" }, // cancelled
  { scheduled_at: hoursAgo(1), confirmed_at: null, outcome: "scheduled" }, // already past
];
const workOrders = [{ priority: "normal" }, { priority: "urgent" }, { priority: null }];
const agent = countFromRows({ nowMs: now, leads, answered: new Set(["b"]), confirmMode: "agent", showings, workOrders });
check("renters: only a", agent.renters === 1, JSON.stringify(agent));
check("viewings: two in 48 h", agent.viewings === 2, JSON.stringify(agent));
check("repairs: 3 open", agent.repairs === 3);
check("repairs: 1 urgent", agent.urgentRepairs === 1);
const auto = countFromRows({ nowMs: now, leads, answered: new Set(), confirmMode: "auto", showings, workOrders: [] });
check("auto mode: no viewing count", auto.viewings === 0);
check("unanswered b counts too", auto.renters === 2);
check("no repairs", auto.repairs === 0 && auto.urgentRepairs === 0);

// spoken words: no parentheses (plain-language rule)
check("spoken renters", countSpoken("renters", 1) === "1 renter waiting for a reply");
check("spoken viewings", countSpoken("viewings", 2) === "2 viewings not confirmed");
check("spoken urgent", countSpoken("repairs", 3, 1) === "3 open repairs, 1 urgent");
check("spoken zero empty", countSpoken("repairs", 0) === "");

console.log(`\nnav-counts: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
