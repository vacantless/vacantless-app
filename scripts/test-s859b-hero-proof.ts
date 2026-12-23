// S859b: hero proof bar, two buttons, contact as a text link.
// S875 (REVIEW-S875-FABLE finding 9): the bar shows one figure, the share of
// renters who booked within an hour. The inquiry and booked-viewing counts are
// no longer headline numbers.
// Run: npx tsx scripts/test-s859b-hero-proof.ts
import { readFileSync } from "node:fs";
import { PROOF } from "../lib/proof-stats";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}

const home = readFileSync("app/page.tsx", "utf8");
const heroStart = home.indexOf("function Hero()");
const heroEnd = home.indexOf("const HERO_PROOF");
const hero = home.slice(heroStart, heroEnd);
const bar = home.slice(heroEnd, home.indexOf("function ProductPreview()"));

ok("hero renders the proof bar", hero.includes("<HeroProofBar />"));
ok("second hero paragraph is gone", !home.includes("Press Set Live and your ad goes up"));
ok("Start free is the main button", hero.includes("<PrimaryButton href=\"/signup\">{SIGNUP_LABEL}</PrimaryButton>"));
// S884q (2026-12-22): the label reads "Talk to the founder" now (CONTACT_LABEL).
// The need stays: a visible way to reach a person, as a text link.
ok("Talk to the founder is not a button in the hero", !/<SecondaryButton href=\{CONTACT_HREF\}/.test(hero));
ok("Talk to the founder stays as a text link", /<a href=\{CONTACT_HREF\}/.test(hero) && hero.includes("{CONTACT_LABEL}"));
ok("live account comes before the contact link", hero.indexOf("See a live account") < hero.indexOf("{CONTACT_LABEL}"));
ok("live account is still a plain link", /<a\s+href="https:\/\/app\.vacantless\.com\/demo"/.test(hero));
ok("bar reads its one figure from PROOF", bar.includes("PROOF.withinHour") && bar.includes("PROOF.countedOn"));
ok("booked viewings and inquiry counts are not headline numbers", !home.includes("PROOF.inquiries") && !home.includes("PROOF.viewings") && !home.includes("LEASING_PROOF_STATS") && !/viewings booked|renter inquiries/.test(home));
ok("the figure is not typed in", !home.includes(PROOF.withinHour));
ok("no hard-coded counts anywhere on the page", !/\b(348|131)\b/.test(home));
ok("bar keeps the honest label", bar.includes("Your results will vary") && bar.includes("Windsor") && bar.includes("a company our founder is a partner in"));
ok("the launch partner is never named", !/Agile/.test(home));
ok("9 in 10 is of renters who booked", bar.includes("of renters who booked"));
ok("works-with line names, no logos, renters only", bar.includes("Answers renters from Facebook Marketplace, Kijiji, Zumper and your own booking link.") && !/Stripe|Rotessa/.test(bar) && !/<img|<Image/.test(bar));
// S859f: phones see the figures before the product preview; desktop keeps the band.
ok("phones: bar before the preview", hero.indexOf("<HeroProofBar inline />") > 0 && hero.indexOf("<HeroProofBar inline />") < hero.indexOf("<ProductPreview />"));
ok("desktop: band after the grid", hero.lastIndexOf("<HeroProofBar />") > hero.indexOf("<ProductPreview />"));
ok("inline shows below lg only, band at lg and up", bar.includes("lg:hidden") && bar.includes("hidden border-t") && bar.includes("lg:block"));
ok("no em dash in the hero or bar", !(hero + bar).includes("—"));

console.log(`\ns859b-hero-proof: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
