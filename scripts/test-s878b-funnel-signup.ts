// S878b: "Pressed Create login" sits between the sign-up page and a made
// account; the page name is accepted; the sign-up words fit a person with one
// condo; the homepage hero has a door to the free forms.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFunnel, cleanPage, distinctVisitors } from "../lib/stranger-funnel";
import { signupSubtitle } from "../lib/signup-copy";

assert.equal(cleanPage("signup_submit"), "signup_submit");
assert.equal(cleanPage("signup_submitx"), null);

const rows = [
  { visitor: "a", page: "signup_submit" },
  { visitor: "a", page: "signup_submit" },
  { visitor: "b", page: "signup_submit" },
];
assert.equal(distinctVisitors(rows, "signup_submit"), 2);

const withStep = buildFunnel({ homeVisitors: 10, signupVisitors: 4, signupSubmits: 2, accounts: [] });
assert.deepEqual(withStep.map((s) => s.label).slice(0, 4), [
  "Visited the homepage",
  "Opened the sign-up page",
  "Pressed Create login",
  "Made an account",
]);
assert.equal(withStep[2].keptPct, 50);
const without = buildFunnel({ homeVisitors: 10, signupVisitors: 4, accounts: [] });
assert.equal(without.some((s) => s.label === "Pressed Create login"), false);

for (const plan of [null, "starter", "rent", "growth"]) {
  const s = signupSubtitle(plan);
  assert.equal(/business/i.test(s), false, s);
  assert.match(s, /your own name is fine/);
}
assert.match(signupSubtitle(null), /^Free for one rental\./);

const signup = readFileSync("app/signup/page.tsx", "utf8");
assert.match(signup, /you@email\.com/);
assert.equal(signup.includes("you@company.com"), false);
assert.match(signup, /countSignupSubmit\(\)/);

const home = readFileSync("app/page.tsx", "utf8");
assert.match(home, /Already have a tenant\?/);
assert.match(home, /href="\/tools"/);

const lease = readFileSync("app/tools/standard-lease/pdf/route.ts", "utf8");
assert.match(lease, /await countLeaseDownload\(req\)/);

console.log("PASS test-s878b-funnel-signup");
