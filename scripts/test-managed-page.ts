// S856d: the Vacantless Managed page stays unlisted until Abbas signs and the
// name licence is in place, and its terms match the Abbas agreement.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`FAIL: ${name}`);
  }
}

const page = readFileSync("app/managed/page.tsx", "utf8");
ok("page is noindex, nofollow", page.includes("robots: { index: false, follow: false }"));
ok("page has no canonical (unlisted)", !page.includes("canonical:"));
ok("fee is 7%", page.includes("7% of gross rent"));
ok("no markup on repairs", page.includes("No markup"));
ok("project fee capped at $1,000", page.includes("10%, at most $1,000"));
ok("night dispatch is $75", page.includes('"$75"'));
ok("report by the 10th", page.includes("A report by the 10th"));
ok("contact is managed@", page.includes('"managed@vacantless.com"'));
ok("separate from Royal LePage and the software", page.includes("separate from the") && page.includes("Royal LePage."));
ok("no em dashes", !page.includes("—"));

ok("not in the sitemap", !readFileSync("app/sitemap.ts", "utf8").includes("/managed"));

// No other page links to it yet.
function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(name)) out.push(p);
  }
  return out;
}
const linkers = [...walk("app", []), ...walk("components", [])]
  .filter((f) => !f.startsWith(join("app", "managed")))
  .filter((f) => /["'`]\/managed["'`#?]/.test(readFileSync(f, "utf8")));
ok(`no other page links to /managed (${linkers.join(", ") || "none"})`, linkers.length === 0);

console.log(`\nmanaged-page: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
