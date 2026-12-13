// S870c (REVIEW-S870): the site never promises more than a landlord can install today.
// Run: npx tsx scripts/test-s870c-truthful-copy.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HELPER_FILL_LINE, KIJIJI_FILL_ON_STORE, KIT_SITES_LINE, KIT_OTHER_LINE } from "../lib/posting-copy";
import { FILL_PACK_COPY } from "../lib/fill-pack";
import { TIERS, PAID_FEATURE_GROUPS, SELF_POSTING_LINE, POSTING_ADDON_NOTE_NOT_SOLD } from "../lib/billing";
import { HOW_TO_SHOWN, HOW_TO_COUNT_WORD } from "../lib/how-to-videos";
import { helpVideosFor } from "../lib/page-help";
import { FRICTION_PAGES } from "../lib/friction-pages";
import { PROOF } from "../lib/proof-stats";

let n = 0;
const ok = (cond: boolean, msg: string) => {
  assert.ok(cond, msg);
  n++;
};
const read = (p: string) => readFileSync(p, "utf8");

// Until the Store has helper 1.3.0+, no buyer-facing line says Kijiji is filled for them.
const kijijiFill = /Kijiji: we fill|Marketplace and Kijiji: we fill|Marketplace and Kijiji forms|fills the Kijiji form|fills Kijiji's form|For Kijiji, the helper fills|We post it on every site/;
if (!KIJIJI_FILL_ON_STORE) {
  ok(!kijijiFill.test(HELPER_FILL_LINE), "helper line names Marketplace only");
  ok(KIT_SITES_LINE.startsWith("Kijiji,") && KIT_OTHER_LINE.startsWith("Kijiji and"), "Kijiji gets the kit");
  const shown = [
    FILL_PACK_COPY.body,
    ...FILL_PACK_COPY.includes,
    ...Object.values(TIERS).flatMap((t) => (t as { features?: string[] }).features ?? []),
    ...PAID_FEATURE_GROUPS.flatMap((g) => g.items),
    SELF_POSTING_LINE,
    POSTING_ADDON_NOTE_NOT_SOLD,
  ].join(" \n");
  ok(!kijijiFill.test(shown), "billing, plans and Fill pack copy");
  for (const f of [
    "app/page.tsx",
    "components/pricing-sections.tsx",
    "components/home-feature-sections.tsx",
    "app/compare/singlekey/page.tsx",
    "app/compare/showinghero/page.tsx",
    "app/realtors/page.tsx",
    "app/dashboard/settings/page.tsx",
    "app/dashboard/sites/page.tsx",
    "lib/friction-pages.ts",
    "lib/partner-course.ts",
    "messages/en.json",
    "lib/onboarding-emails.ts",
    "lib/onboarding-wizard.ts",
  ]) {
    ok(!kijijiFill.test(read(f)), `${f}: no hard-coded Kijiji fill promise`);
  }
}

// S873: helper 1.5.2 is on the Store; the copy names the four sites it fills, and only those.
if (KIJIJI_FILL_ON_STORE) {
  ok(HELPER_FILL_LINE.startsWith("Marketplace, Kijiji, Rentals.ca and Zumper: we fill the form"), "helper line names the four helper sites");
  ok(KIT_SITES_LINE === "Other sites: a ready kit to copy" && KIT_OTHER_LINE === KIT_SITES_LINE, "kit lines name other sites only");
  ok(!/Facebook Page|viewit|Craigslist/.test(HELPER_FILL_LINE), "no site the helper cannot fill");
  ok(!/\u2014/.test(HELPER_FILL_LINE + KIT_SITES_LINE + POSTING_ADDON_NOTE_NOT_SOLD), "no em dashes");
}

// Terms name today's plans and the Fill pack refund.
const terms = read("app/terms/page.tsx");
ok(!/Starter|Growth and Portfolio plans/.test(terms), "Terms: no retired plans sold");
ok(/Plans we no longer sell, such as Growth or the Posting add-on, continue/.test(terms), "Terms: legacy plans keep their terms");
ok(/Landlord and Operator plans/.test(terms) && /Fill pack/.test(terms), "Terms: current plans");
ok(/monthly or yearly/.test(terms) && /never renews/.test(terms), "Terms: yearly billing and one-time pack");
ok(/within 7 days/.test(terms), "Terms: the 7-day Fill pack refund");
ok(!/Starter CA\$29|Growth CA\$79|Portfolio CA\$149/.test(read("lib/partner-course.ts")), "partner course: current plans");

// Video 4 (robot posting) and the posting film are hidden everywhere.
ok(!HOW_TO_SHOWN.some((v) => v.n === 4), "how-to list hides video 4");
ok(HOW_TO_COUNT_WORD === "Seven", "count follows the shown list");
ok(HOW_TO_SHOWN[1]?.n === 16 && HOW_TO_SHOWN[1].title === "Post your ad", "S875i: Post your ad is second");
ok(!helpVideosFor("/dashboard/sites").some((v) => v.n === 4), "help window never opens video 4");
const posting = FRICTION_PAGES.find((f) => f.slug === "posting-everywhere")!;
ok(!!posting && posting.video === 16 && !posting.film, "posting fix page shows Post your ad, no robot film");

// Hero video and proof.
const home = read("app/page.tsx");
ok(home.includes("See it work in 37 seconds.") && home.includes("/videos/ad-short.mp4?v=s870"), "hero video re-cut and cache-busted");
ok(!/Rentals\.ca, Zumper or your own link/.test(home), "hero no longer leads with Rentals.ca");
ok(home.includes("Run 10 or more rentals?") && home.includes("Do I need Chrome?"), "operator door and Chrome question");
ok(PROOF.countedOn === "2026-12-06" && PROOF.withinHour === "More than 8 in 10", "proof recounted");

console.log(`test-s870c-truthful-copy: ${n} passed`);
