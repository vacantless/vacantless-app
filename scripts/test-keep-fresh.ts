// S739 "Keep it fresh" card (review item 10). Run: npx tsx scripts/test-keep-fresh.ts
import { readFileSync } from "node:fs";
import { keepFreshRows, shortDate, RENEW_MANAGE_PAGE } from "@/lib/keep-fresh";
let p = 0, f = 0;
function ok(n: string, c: boolean, g?: unknown) { if (c) p++; else { f++; console.log("FAIL", n, JSON.stringify(g ?? "")); } }

const today = "2026-10-27";
const card = (key: string, label: string, lastPostedOn: string | null, status = "posted", liveUrl: string | null = "https://x") => ({ key, label, status, lastPostedOn, liveUrl });
const row = (r: ReturnType<typeof keepFreshRows>, key: string) => r.find((x) => x.key === key);

ok("short date", shortDate("2026-11-12") === "Nov 12");

// Agile's Pillette 33 on 2026-10-27: Marketplace renewed Oct 19.
const r = keepFreshRows(
  [
    card("facebook", "Facebook Marketplace", "2026-10-21"),
    card("kijiji", "Kijiji", "2026-10-12"),
    card("rentals_ca", "Rentals.ca", "2026-10-11"),
    card("zumper", "Zumper", "2026-09-06"),
    card("facebook_feed", "Facebook Page", "2026-10-27"),
    card("instagram", "Instagram", "2026-10-20"),
  ],
  { today, rentalsRobotRenews: true },
);
// S775: Facebook runs its own Renew clock; the app never counts down to it.
ok("S775/S838: marketplace day 6 gives its age, no countdown, no button", row(r, "facebook")?.line.startsWith("Posted 6 days ago. Open your Marketplace ads.") === true && !row(r, "facebook")?.line.includes("Renew opens in") && !row(r, "facebook")?.renew, row(r, "facebook"));
ok("kijiji end date", row(r, "kijiji")?.line === "Ad ends Nov 12." && !row(r, "kijiji")?.renew, row(r, "kijiji"));
ok("rentals.ca renews itself", row(r, "rentals_ca")?.line.startsWith("We renew this free ad") === true && !row(r, "rentals_ca")?.renew);
ok("zumper stays up", row(r, "zumper")?.line === "Stays up while the rental is open." && !row(r, "zumper")?.renew);
ok("page posted today", row(r, "facebook_feed")?.line === "Posted on your Page today." && !row(r, "facebook_feed")?.renew);
ok("instagram age", row(r, "instagram")?.line === "Posted 7 days ago.");

// Day 9 on Marketplace: ask to check, never claim Renew is open (S775).
const due = keepFreshRows([card("facebook", "Facebook Marketplace", "2026-10-18")], { today, rentalsRobotRenews: false });
ok("S775: marketplace day 9 asks to check, claims nothing", due[0].renew && !/renew it now|renew now|lets you renew/i.test(due[0].line), due);
// Stale even if the date says otherwise.
ok("stale always offers Renew", keepFreshRows([card("facebook", "Facebook Marketplace", "2026-10-26", "needs_refresh")], { today, rentalsRobotRenews: false })[0].renew);
// Rentals.ca without the robot.
const rc = keepFreshRows([card("rentals_ca", "Rentals.ca", "2026-10-09")], { today, rentalsRobotRenews: false });
ok("rentals.ca by hand: end date and Renew at day 18", rc[0].line === "Free ad ends Oct 30." && rc[0].renew, rc);
ok("rentals.ca by hand before day 18: no button", !keepFreshRows([card("rentals_ca", "Rentals.ca", "2026-10-20")], { today, rentalsRobotRenews: false })[0].renew);
// Stale Kijiji says renew.
ok("stale kijiji", keepFreshRows([card("kijiji", "Kijiji", "2026-09-30", "needs_refresh")], { today, rentalsRobotRenews: false })[0].line === "Ad ends Oct 31. Renew it on Kijiji.");
// Not live: left out.
ok("no link, no row", keepFreshRows([card("kijiji", "Kijiji", "2026-10-12", "posted", null), card("zumper", "Zumper", null, "not_started")], { today, rentalsRobotRenews: false }).length === 0);

const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("page renders the one card", page.includes("<KeepFreshCard") && !page.includes("<RenewAdsCard") && !page.includes("<PageWeeklyPostsCard"));
const cardSrc = readFileSync("app/dashboard/properties/[id]/keep-fresh-card.tsx", "utf8");
ok("emailed link anchor kept", cardSrc.includes('id="renew-ads"'));
ok("same actions as before", cardSrc.includes("markAdsRenewed") && cardSrc.includes("setPageWeeklyPosts") && cardSrc.includes('name="then" value="open"'));

// S740: Facebook's button opens Your listings and records nothing; Kijiji keeps renew-and-open.
ok("S740: facebook button is a link to Your listings (S805: shared link)", cardSrc.includes("<FacebookRenewLink") && cardSrc.includes('r.key === "facebook"'));
ok("S740/S775: facebook row tells where Renew is", due[0].line.includes("If Facebook shows Renew, press it"), due);
const notif = readFileSync("lib/notifications.ts", "utf8");
ok("S740/S775: email says Facebook decides, not that Renew is open", !notif.includes("Press Renew there") && !notif.includes("then Renew listing") && notif.includes("Facebook decides when Renew opens"));
ok("S775: card says check for Marketplace", cardSrc.includes("FACEBOOK_RENEW_CHECK") && !cardSrc.includes("Open my Marketplace ads"));
const pe = readFileSync("app/dashboard/properties/[id]/publish-everywhere.tsx", "utf8");
ok("S775: Get online row claims nothing", !pe.includes("Facebook lets you renew") && pe.includes("FACEBOOK_RENEW_HOW"));

// S773: the Renew box card is gone; since S772 each old ad sits on its own row
// of the Rentals list (app/dashboard/properties/page.tsx), so the rule is read there.
const listPage = readFileSync("app/dashboard/properties/page.tsx", "utf8");
ok("S740f: rentals-list row sends Facebook to Your listings, records nothing (S805: shared link)", listPage.includes('item.portal === "facebook"') && listPage.includes("FACEBOOK_RENEW_CHECK") && listPage.includes("<FacebookRenewLink"));
ok("S773: emailed #renew-ads links still land on the Rentals list", listPage.includes('<div id="renew-ads" />'));

{
  ok("S874a: Rentals.ca Renew goes to the landlord listings page", RENEW_MANAGE_PAGE.rentals_ca === "https://rentals.ca/manage/listings" && !("facebook" in RENEW_MANAGE_PAGE) && !("kijiji" in RENEW_MANAGE_PAGE));
}
console.log(`keep-fresh: ${p} passed, ${f} failed`);
if (f) process.exit(1);
