import { readFileSync } from "node:fs";
// Demo account (S800, S883c): the demo login may read a short list of pages and write nothing.
// Run: npx tsx scripts/test-demo-account.ts
import {
  DEMO_ORG_ID,
  demoDecision,
  demoEmail,
  isDemoEmail,
  maskEmail,
  maskPhone,
  scrubContactText,
  isPrefetch,
  demoStart,
} from "../lib/demo-account";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`  ✗ ${name}`);
  }
}

const ID = "1ed3b06e-9022-43c9-9716-cbadc951140f";

// --- who is the demo login ---
ok("not configured -> no demo email", demoEmail({}) === null);
ok("blank -> no demo email", demoEmail({ DEMO_ACCOUNT_EMAIL: "  " }) === null);
ok("no @ -> no demo email", demoEmail({ DEMO_ACCOUNT_EMAIL: "demo" }) === null);
ok("configured address read lower-cased", demoEmail({ DEMO_ACCOUNT_EMAIL: " Demo@Vacantless.com " }) === "demo@vacantless.com");
ok("same address matches in any case", isDemoEmail("DEMO@vacantless.com", "demo@vacantless.com"));
ok("another login is not the demo", !isDemoEmail("noam@royallepage.ca", "demo@vacantless.com"));
ok("nothing configured -> nobody is the demo", !isDemoEmail("demo@vacantless.com", null));
ok("no login -> not the demo", !isDemoEmail(null, "demo@vacantless.com"));
ok("demo account is Lakeview Rentals", DEMO_ORG_ID === "b6fdceb7-e7f6-4f54-bbab-107ae5d3254a");

// --- writes: every non-GET is refused, on every path ---
const paths = [
  "/dashboard",
  "/dashboard/properties",
  `/dashboard/properties/${ID}`,
  `/dashboard/leads/${ID}`,
  "/dashboard/settings",
  "/dashboard/billing",
  "/api/anything",
  "/demo",
  "/",
  "/signup",
];
for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
  for (const p of paths) {
    ok(`${method} ${p} is refused`, demoDecision({ method, pathname: p }).kind === "deny");
  }
}

// --- reads: four pages open ---
for (const p of [
  "/dashboard",
  "/dashboard/",
  "/dashboard/properties",
  `/dashboard/properties/${ID}`,
  "/dashboard/leads",
  `/dashboard/leads/${ID}`,
  "/dashboard/showings",
  // S883c: three read-only management pages.
  "/dashboard/open",
  "/dashboard/open/",
  "/dashboard/rent/who-paid",
  "/dashboard/dates",
]) {
  ok(`GET ${p} is open`, demoDecision({ method: "GET", pathname: p }).kind === "allow");
  ok(`HEAD ${p} is open`, demoDecision({ method: "HEAD", pathname: p }).kind === "allow");
}

// --- reads: everything else in the account goes back to Today ---
for (const p of [
  "/dashboard/settings",
  "/dashboard/billing",
  "/dashboard/money",
  // S883c: near the three opened pages, still closed.
  "/dashboard/rent",
  "/dashboard/rent/who-paid/anything",
  "/dashboard/open/anything",
  "/dashboard/dates/anything",
  "/dashboard/expenses",
  "/dashboard/captures",
  "/dashboard/tenants",
  "/dashboard/tenancies/abc",
  "/dashboard/maintenance",
  "/dashboard/me",
  "/dashboard/admin",
  "/dashboard/properties/new",
  "/dashboard/properties/import",
  `/dashboard/properties/${ID}/edit`,
  `/dashboard/leads/${ID}/application/print`,
  "/dashboard/leads/not-an-id",
  "/dashboard/reports",
  "/dashboard/crew",
  "/dashboard/sites",
  "/onboarding",
  "/agent",
  "/admin",
]) {
  const d = demoDecision({ method: "GET", pathname: p });
  ok(`GET ${p} goes back to Today`, d.kind === "redirect" && d.to === "/dashboard");
}
// S883c: a closed account page is marked, so Today can say why; /onboarding is not an account page.
{
  const closed = demoDecision({ method: "GET", pathname: "/dashboard/maintenance" });
  ok("a closed account page is marked closed", closed.kind === "redirect" && closed.closed === true);
  const outside = demoDecision({ method: "GET", pathname: "/onboarding" });
  ok("a page outside the account is not marked", outside.kind === "redirect" && outside.closed !== true);
}
// S883c: the three opened pages still refuse every write.
for (const p of ["/dashboard/open", "/dashboard/rent/who-paid", "/dashboard/dates"]) {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    ok(`${method} ${p} is refused`, demoDecision({ method, pathname: p }).kind === "deny");
  }
}
// S883c: the rent downloads beside Who paid stay closed.
for (const p of ["/dashboard/rent/export", "/dashboard/rent/rent-roll", "/dashboard/rent/rent-roll/export", "/dashboard/rent/statement", "/dashboard/rent/statement/export", "/dashboard/rent/stripe-export"]) {
  ok(`GET ${p} stays closed`, demoDecision({ method: "GET", pathname: p }).kind === "redirect");
}
// S883c: an encoded path is judged as the page it really is.
ok("encoded closed page stays closed", demoDecision({ method: "GET", pathname: "/%64ashboard/money" }).kind === "redirect");
ok("encoded slash does not open a closed page", demoDecision({ method: "GET", pathname: "/dashboard/open%2F..%2Fmoney" }).kind === "redirect");
ok("encoded api is refused", demoDecision({ method: "GET", pathname: "/%61pi/cron/rent-stop" }).kind === "deny");
ok("a path that cannot be decoded goes back to Today", demoDecision({ method: "GET", pathname: "/dashboard/%E0%A4%A" }).kind === "redirect");
ok("encoded open page still opens", demoDecision({ method: "GET", pathname: "/dashboard/rent/who%2Dpaid" }).kind === "allow");
// S883c: the rule runs on account paths that end like an image (proxy.ts matcher).
{
  const proxySrc = readFileSync("proxy.ts", "utf8");
  for (const m of ["/dashboard/:path*", "/api/:path*", "/admin/:path*", "/agent/:path*", "/onboarding/:path*"]) {
    ok(`proxy runs on ${m}`, proxySrc.includes(`"${m}"`));
  }
  // Every link in the demo's menu is a page the demo may open.
  const layoutSrc = readFileSync("app/dashboard/layout.tsx", "utf8");
  const navBlock = /const DEMO_NAV = \[([\s\S]*?)\] as const;/.exec(layoutSrc)?.[1] ?? "";
  const hrefs = [...navBlock.matchAll(/href: "([^"]+)"/g)].map((x) => x[1]);
  ok("the demo menu has seven links", hrefs.length === 7);
  for (const h of hrefs) ok(`demo menu link ${h} opens`, demoDecision({ method: "GET", pathname: h }).kind === "allow");
  // The three opened pages and their loaders only read.
  const WRITE = /createAdminClient|\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/;
  for (const f of ["app/dashboard/open/page.tsx", "app/dashboard/dates/page.tsx", "app/dashboard/activity/page.tsx", "components/briefing/briefing.tsx", "lib/activity-record-server.ts", "lib/matters-server.ts", "lib/who-paid-server.ts", "lib/ontario-clock-server.ts", "lib/guideline-server.ts"]) {
    ok(`${f} only reads`, !WRITE.test(readFileSync(f, "utf8")));
  }
  const late = readFileSync("lib/late-rent-server.ts", "utf8");
  const view = /export async function loadLateRentView[\s\S]*?\n}\n/.exec(late)?.[0] ?? "";
  ok("loadLateRentView found", view.length > 100);
  ok("loadLateRentView only reads", !WRITE.test(view));
}
ok("GET /dashboard/activity opens (S884a)", demoDecision({ method: "GET", pathname: "/dashboard/activity" }).kind === "allow");
ok("POST /dashboard/activity is refused", demoDecision({ method: "POST", pathname: "/dashboard/activity" }).kind !== "allow");
ok("GET /api is refused", demoDecision({ method: "GET", pathname: "/api/cron/rent-stop" }).kind === "deny");
ok("GET /apiary is not the api (public page rule)", demoDecision({ method: "GET", pathname: "/apiary" }).kind === "allow");

// --- public pages stay open for a read ---
for (const p of ["/", "/pricing", "/login", "/signup", "/demo/exit", `/r/${ID}`]) {
  ok(`GET ${p} is open`, demoDecision({ method: "GET", pathname: p }).kind === "allow");
}

// --- masking: nothing of the owner's shows ---
const own = "nmuscovitch+demo724@hotmail.com";
const m = maskEmail(own) ?? "";
ok("email masked", m === "n***@example.com");
ok("masked email has no owner address", !/nmuscovitch|hotmail/i.test(m));
ok("empty email stays empty", maskEmail("") === null && maskEmail(null) === null);
ok("phone masked to last four", maskPhone("519-555-0724") === "***-***-0724");
ok("empty phone stays empty", maskPhone(null) === null);
const text = `Hi Sarah, we wrote to ${own} and ${own}. Call 519-555-0724 or (226) 555-0718 or 1-416-555-0721.`;
const scrubbed = scrubContactText(text) ?? "";
ok("scrub removes the email", !/nmuscovitch|hotmail/i.test(scrubbed));
ok("scrub removes the numbers", !/519-555-0724|226\) 555-0718|416-555-0721/.test(scrubbed));
ok("scrub keeps the sentence", scrubbed.startsWith("Hi Sarah, we wrote to"));
ok("scrub of null is null", scrubContactText(null) === null);

// --- S800b: a prefetch never signs the demo out ---
const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });
ok("Next router prefetch is a prefetch", isPrefetch(h({ "next-router-prefetch": "1" })));
ok("RSC fetch is a prefetch", isPrefetch(h({ rsc: "1" })));
ok("Purpose: prefetch is a prefetch", isPrefetch(h({ purpose: "prefetch" })));
ok("Sec-Purpose: prefetch;prerender is a prefetch", isPrefetch(h({ "sec-purpose": "prefetch;prerender" })));
ok("a plain click is not a prefetch", !isPrefetch(h({})));
{
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const layout = readFileSync("app/dashboard/layout.tsx", "utf8");
  ok("Leave the demo is not a Next Link", !/<Link[^>]*\/demo\/exit/.test(layout));
  const exit = readFileSync("app/demo/exit/route.ts", "utf8");
  ok("exit route checks for a prefetch first", exit.indexOf("isPrefetch(") > -1 && exit.indexOf("isPrefetch(") < exit.indexOf("signOut("));
  const enter = readFileSync("app/demo/route.ts", "utf8");
  ok("demo route checks for a prefetch before signing in", enter.indexOf("isPrefetch(") > -1 && enter.indexOf("isPrefetch(") < enter.indexOf("verifyOtp("));
  const home = readFileSync("app/page.tsx", "utf8");
  ok("See a live account is a plain link", /<a\s+href="https:\/\/app\.vacantless\.com\/demo"/.test(home));
  ok("no Next Link or button points at /demo anywhere on the homepage", !/(SecondaryButton|PrimaryButton|<Link)[^>]*\/demo"/.test(home));
}

// S809: no email ever goes to the demo login (it has no mailbox; alerts bounced).
{
  const mail = (require("node:fs") as typeof import("node:fs")).readFileSync("lib/email.ts", "utf8");
  const send = mail.slice(mail.indexOf("async function brevoFetch"), mail.indexOf("return fetch(BREVO_ENDPOINT"));
  ok("every send skips the demo login before it reaches Brevo", send.includes("isDemoEmail(") && send.includes("demoEmail(process.env)"));
}

// S833: a signed-in landlord pressing "See a live account" chooses; only the
// switch link signs them out, and only this browser.
{
  const cfg = "demo@vacantless.com";
  ok("no sign-in starts the demo", demoStart({ signedInEmail: null, configured: cfg, wantsSwitch: false }) === "sign_in");
  ok("demo login goes to its dashboard", demoStart({ signedInEmail: "Demo@Vacantless.com", configured: cfg, wantsSwitch: true }) === "dashboard");
  ok("a landlord is asked, not taken to their own account", demoStart({ signedInEmail: "thadmusco@gmail.com", configured: cfg, wantsSwitch: false }) === "choose");
  ok("a landlord who pressed the switch link switches", demoStart({ signedInEmail: "thadmusco@gmail.com", configured: cfg, wantsSwitch: true }) === "switch");
  const fs = require("node:fs") as typeof import("node:fs");
  const enter = fs.readFileSync("app/demo/route.ts", "utf8");
  ok("demo route no longer sends a signed-in landlord straight to /dashboard", !enter.includes("if (user) {"));
  ok("switch signs out this browser only", enter.includes('signOut({ scope: "local" })'));
  ok("prefetch check comes before the switch sign-out", enter.indexOf("isPrefetch(") > -1 && enter.indexOf("isPrefetch(") < enter.indexOf("signOut("));
  const choose = fs.readFileSync("app/demo/choose/page.tsx", "utf8");
  ok("choose page links are plain links", choose.includes('<a href="/dashboard"') && choose.includes('href="/demo?switch=1"') && !choose.includes("<Link"));
}

console.log(`\ntest-demo-account: ${passed} passed, ${failed} failed (${passed + failed} total)`);
process.exit(failed ? 1 : 0);
