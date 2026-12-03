// S856f: the refresh email tells you to post a gone ad again, not renew it.
// Run: npx tsx scripts/test-s856f-gone-ad-wording.ts
import { buildListingHealthDigest } from "../lib/listing-health";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}
const base = { propertyId: "p1", address: "833 Pillette Rd, Unit 36", channel: "facebook", channelLabel: "Facebook Marketplace", lastPostedOn: "2026-11-20" };
const gone = buildListingHealthDigest([{ ...base, reason: "expired_or_removed" } as never], "https://app.vacantless.com", "2026-12-03T13:00:00Z");
ok("gone ad says post it again", gone.detailsText.includes("no longer up. Renewing will not bring it back: post it again"), gone.detailsText);
const old = buildListingHealthDigest([{ ...base, reason: "stale" } as never], "https://app.vacantless.com", "2026-12-03T13:00:00Z");
ok("old ad keeps the renew line", old.detailsText.includes("Facebook decides when Renew opens.") && !old.detailsText.includes("post it again"), old.detailsText);
ok("no em dashes", !gone.detailsText.includes("—"));
console.log(`\ns856f-gone-ad-wording: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
