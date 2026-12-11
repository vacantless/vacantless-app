// Run with: npx tsx scripts/test-s845-takedown-card.ts
// S845: the ads-still-up card names why each ad is the landlord's to delete,
// shows a robot that gave up, and a second "I took it down" lands on a new URL.
import { handReason, signInFixes } from "../lib/ads-still-up";
import { readFileSync } from "node:fs";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}`);
  }
}

ok("robot tried wins over site", handReason("zumper", true).includes("robot tried"));
ok("marketplace personal profile", handReason("facebook", false).includes("personal profile"));
ok("robot site not signed in", handReason("kijiji", false).includes("not signed in"));
// S875: the robot no longer runs Rentals.ca; the landlord deletes it there.
ok("rentals.ca is yours to delete", handReason("rentals_ca", false) === "You posted this ad from your own Rentals.ca account.");
ok("S875: signing in never takes Rentals.ca down", !signInFixes("rentals_ca", true) && signInFixes("kijiji", true) && signInFixes("zumper", true) && !signInFixes("kijiji", false));
ok("other site is theirs", handReason("viewit", false).includes("do not post"));
for (const p of ["zumper", "facebook", "kijiji", "viewit"]) {
  ok(`no dash in ${p}`, !/[–—]/.test(handReason(p, false)));
}

const card = readFileSync("app/dashboard/properties/[id]/ads-still-up-card.tsx", "utf8");
ok("card no longer says 'on your own site account'", !card.includes("on your own site account"));
// S846e: the reason per row: sign in, tried 3 times, or the hand reason.
ok("card shows the reason per row", card.includes("handReason(post.portal, false)") && card.includes("Our robot tried 3 times"));
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("page passes robotStuck from needs_operator takedowns", /robotStuck=\{runItemRows[\s\S]{0,120}needs_operator/.test(page));
const action = readFileSync("app/dashboard/properties/[id]/ads-still-up-actions.ts", "utf8");
ok("redirect names the post", action.includes("?ad=down&post=${encodeURIComponent(postId)}#ads-still-up"));

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
