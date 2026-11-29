// S849a: REVIEW-S849 findings 2 and 3 before the first monthly sends.
// Run: npx tsx scripts/test-s849a-report-fixes.ts
import { readFileSync } from "node:fs";
import { isFirstReplyBody, responseFacts, responseLines, type TimedLead } from "../lib/response-times";
import { buildRentalReport, publicAdUrl } from "../lib/rental-report";

let p = 0, f = 0;
function ok(n: string, c: boolean, g?: unknown) { if (c) p++; else { f++; console.log("FAIL", n, JSON.stringify(g ?? "")); } }

const L = (source: string, createdAt: string, reply: string | null): TimedLead =>
  ({ source, createdAt, firstReplyAt: reply, firstBookedAt: null, firstViewingAt: null });

// Finding 2: a Marketplace or Messenger renter with an auto-reply is not timed.
const leads = [
  L("Kijiji", "2026-11-02T10:00:00Z", "2026-11-02T10:00:02Z"),
  L("Facebook Marketplace", "2026-11-03T10:00:00Z", "2026-11-03T10:00:03Z"),
  L("Facebook Marketplace", "2026-11-04T10:00:00Z", "2026-11-04T10:00:05Z"),
  L("Messenger (screenshot)", "2026-11-05T10:00:00Z", "2026-11-05T10:00:04Z"),
  L("Facebook Marketplace", "2026-11-06T10:00:00Z", null),
];
const fx = responseFacts(leads);
ok("marketplace with a message not timed", fx.replied === 1 && fx.withinMinute === 1 && fx.notTimed === 4 && fx.notTimedMarketplace === 4, fx);
ok("median only from the timed renter", fx.medianReplySeconds === 2, fx);
const lines = responseLines(fx);
ok("reply line counts only the timed renter", lines[0] === "Response time: 1 of 5 renters got a reply from Vacantless within a minute (typically 2 seconds).", lines);
ok("the rest named as Marketplace chats, not averaged", lines[1] === "The other 4 are Marketplace chats, answered in Messenger, which Vacantless cannot time.", lines);
const allMp = responseLines(responseFacts([L("Facebook Marketplace", "2026-11-03T10:00:00Z", "2026-11-03T10:00:03Z")]));
ok("one Marketplace renter with an auto-reply: no reply line", allMp.length === 1 && allMp[0] === "This renter is a Marketplace chat, answered in Messenger, which Vacantless cannot time.", allMp);
ok("never 'All N renters got a reply' for Marketplace", !responseLines(responseFacts(leads.slice(1, 4))).join(" ").includes("got a reply"));

// Finding 2, smaller part: later automated sends are not a first reply.
ok("auto-reply is a reply", isFirstReplyBody('Auto-reply sent to a@b.c - "Thanks for your interest"'));
ok("booking confirmation is a reply", isFirstReplyBody("Booking confirmation text sent to 416-555-0100"));
ok("a hand text is a reply", isFirstReplyBody("Hi Venessa, this is Agile"));
ok("viewing reminder is not", !isFirstReplyBody("24-hour viewing reminder sent to a@b.c") && !isFirstReplyBody("same-day viewing reminder sent to a@b.c"));
ok("nurture is not", !isFirstReplyBody("Nurture email (step 1/3) sent to a@b.c"));
ok("new times notice is not", !isFirstReplyBody("Notified - new viewing times opened") && !isFirstReplyBody("Notified \u2014 new viewing times opened") && !isFirstReplyBody("Agile Real Estate Group: new viewing times just opened for 1551 Assumption St"));
ok("rented, feedback, nudge are not", !isFirstReplyBody("Rented notice sent to a@b.c") && !isFirstReplyBody("Feedback request sent to a@b.c") && !isFirstReplyBody("Operator sent a renter confirmation nudge."));
const srv = readFileSync("lib/response-times-server.ts", "utf8");
ok("server reads the body and filters by it", srv.includes('select("lead_id, created_at, body")') && srv.includes("if (isFirstReplyBody(r.body)) keepMin(firstReply"));

// Finding 3: Zumper links go to the public page.
ok("zumper manage url to public", publicAdUrl({ portal: "zumper", url: "https://www.zumper.com/manage/properties/listing/65881917" }) === "https://www.zumper.com/listings/65881917");
ok("zumper owner id with letter", publicAdUrl({ portal: "zumper", url: "https://www.zumper.com/manage/properties/listing/65446440b" }) === "https://www.zumper.com/listings/65446440b");
ok("zumper public url kept", publicAdUrl({ portal: "zumper", url: "https://www.zumper.com/listings/65881917" }) === "https://www.zumper.com/listings/65881917");
ok("zumper odd url falls back", publicAdUrl({ portal: "zumper", url: "https://www.zumper.com/x" }) === "https://www.zumper.com/x");
ok("kijiji untouched", publicAdUrl({ portal: "kijiji", url: "https://www.kijiji.ca/v-apartments/x/1746538949?a=1" }) === "https://www.kijiji.ca/v-apartments/x/1746538949?a=1");
const r = buildRentalReport({
  address: "251 Manitoba St, Suite 124, Toronto, ON", rentCents: 300000, monthStart: "2026-11-01", monthEnd: "2026-12-01", today: "2026-12-01", availableSince: "2026-10-19",
  posts: [{ portal: "zumper", status: "live", url: "https://www.zumper.com/manage/properties/listing/65881917", createdAt: "2026-11-29T13:00:00Z" }],
  costs: [], accountWideMonthCents: 0, leads: [], showings: [], nextSteps: null,
  rentalUrl: "https://app.vacantless.com/dashboard/properties/x", orgName: "Davis Muscovitch Rentals",
});
ok("report text links the public Zumper page", r.text.includes("https://www.zumper.com/listings/65881917") && !r.text.includes("/manage/"), r.text);
ok("report html links the public Zumper page", r.html.includes('href="https://www.zumper.com/listings/65881917"') && !r.html.includes("/manage/"));
ok("reuses the live check target, no copy of the pattern", readFileSync("lib/rental-report.ts", "utf8").includes('listingPostLiveCheckTarget("zumper", raw)'));
ok("account summary prints no ad links", !readFileSync("lib/account-report.ts", "utf8").includes("View the ad"));

console.log(`s849a-report-fixes: ${p} passed, ${f} failed`);
if (f) process.exit(1);
