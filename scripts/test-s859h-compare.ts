// S859h: SingleKey and TenantCloud comparison pages. Run: npx tsx scripts/test-s859h-compare.ts
import { readFileSync } from "node:fs";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}
for (const slug of ["singlekey", "tenantcloud"]) {
  const src = readFileSync(`app/compare/${slug}/page.tsx`, "utf8");
  ok(`${slug}: uses the shared layout`, src.includes("<ComparePage"));
  ok(`${slug}: names its source and read date`, /read \$\{CHECKED\}/.test(src) && /const CHECKED = "December 4, 2026"/.test(src));
  ok(`${slug}: not-affiliated line`, src.includes("Vacantless is not affiliated with"));
  ok(`${slug}: no em dash in copy`, !src.replace(/title: "[^"]*"/g, "").includes("—"));
  ok(`${slug}: Vacantless price matches the plans`, src.includes("CA$29 a month for up to 5 rentals, CA$79 for up to 25, CA$149 for up to 75"));
  ok(`${slug}: in the sitemap`, readFileSync("app/sitemap.ts", "utf8").includes(`/compare/${slug}\``));
  ok(`${slug}: in the footer`, readFileSync("components/marketing-chrome.tsx", "utf8").includes(`href="/compare/${slug}"`));
}
const sk = readFileSync("app/compare/singlekey/page.tsx", "utf8");
ok("singlekey: says they work together", sk.includes("Use any credit check company, SingleKey included"));
ok("singlekey: report prices", sk.includes("$29.99") && sk.includes("$44.99"));
const tc = readFileSync("app/compare/tenantcloud/page.tsx", "utf8");
ok("tenantcloud: US-only bank transfer, sourced", tc.includes("U.S. bank accounts only"));
ok("tenantcloud: yearly prices", tc.includes("$12.42") && tc.includes("$16.58"));
ok("shared layout has no em dash", !readFileSync("components/compare-page.tsx", "utf8").includes("—"));
console.log(`s859h-compare: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
