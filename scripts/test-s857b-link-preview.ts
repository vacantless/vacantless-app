// S857b: shared links show a picture: opengraph and twitter image files, the
// twitter card, an absolute metadataBase, and the homepage words.
// Run: npx tsx scripts/test-s857b-link-preview.ts
import { readFileSync, existsSync } from "node:fs";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}
ok("opengraph-image exists", existsSync("app/opengraph-image.tsx"));
ok("twitter-image exists", existsSync("app/twitter-image.tsx"));
const og = readFileSync("app/opengraph-image.tsx", "utf8");
const tw = readFileSync("app/twitter-image.tsx", "utf8");
const page = readFileSync("app/page.tsx", "utf8");
const layout = readFileSync("app/layout.tsx", "utf8");
ok("image is 1200x630", og.includes("width: 1200, height: 630"));
ok("uses next/og", og.includes('from "next/og"'));
ok("twitter image reuses the opengraph one", tw.includes("./opengraph-image") && tw.includes("size") && tw.includes("contentType"));
ok("homepage sets the large twitter card", page.includes('twitter: { card: "summary_large_image" }'));
ok("metadataBase is the www address", layout.includes('metadataBase: new URL("https://www.vacantless.com")'));
ok("headline words match the homepage Hero", og.includes("Every renter answered") && og.includes("and booked.") && og.includes("You only show up.") && page.includes("Every renter answered and booked.") && page.includes("You only show up."));
ok("free line is one the homepage states", og.includes("Free for one rental.") && page.includes("Free for one rental."));
ok("no invented price", !/\$|CA\$|\d+ a month/.test(og));
ok("literal brand hex, no css vars", og.includes("#17362f") && og.includes("#176044") && !og.includes("var(--"));
ok("no em dashes in image files", !og.includes("—") && !tw.includes("—"));
console.log(`\ns857b-link-preview: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
