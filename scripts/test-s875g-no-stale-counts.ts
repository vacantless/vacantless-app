// S875g: the 348 inquiries / 131 viewings counts are off every public page.
// Run: npx tsx scripts/test-s875g-no-stale-counts.ts
import { readFileSync } from "node:fs";
import { LEASING_PROOF_STATS, POSTING_OFFER_PROOF, PROOF } from "../lib/proof-stats";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL: ${name}`);
  }
}

const COUNT = /\b(348|131)\b/;
const pages = [
  "app/page.tsx",
  "app/about/page.tsx",
  "app/realtors/page.tsx",
  "app/compare/showinghero/page.tsx",
  "app/compare/singlekey/page.tsx",
  "app/compare/tenantcloud/page.tsx",
  "components/compare-page.tsx",
  "components/marketing-chrome.tsx",
];
for (const f of pages) ok(`${f}: no typed count`, !COUNT.test(readFileSync(f, "utf8")));

ok("PROOF has no inquiry or viewing count", !("inquiries" in PROOF) && !("viewings" in PROOF));
ok("stats carry no count", LEASING_PROOF_STATS.every((s) => !COUNT.test(s.value) && !COUNT.test(s.label) && !/^\d+$/.test(s.value)));
ok("stats keep the within-an-hour line", LEASING_PROOF_STATS.length === 1 && LEASING_PROOF_STATS[0].value === PROOF.withinHour && LEASING_PROOF_STATS[0].label.includes(PROOF.countedOn));
ok("posting proof carries no count", !COUNT.test(POSTING_OFFER_PROOF) && POSTING_OFFER_PROOF.includes(PROOF.withinHour) && POSTING_OFFER_PROOF.includes("a company our founder is a partner in"));
const about = readFileSync("app/about/page.tsx", "utf8");
ok("about no longer says 'the numbers'", !about.includes("the numbers are the reason"));
const all = [readFileSync("lib/proof-stats.ts", "utf8"), about, readFileSync("components/marketing-chrome.tsx", "utf8")].join("\n");
ok("no em dash in changed copy", !all.includes("\u2014"));

console.log(`s875g-no-stale-counts: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
