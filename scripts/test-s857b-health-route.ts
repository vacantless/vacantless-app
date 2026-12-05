// S857b: /api/health answers 200 or 503 with no sensitive fields, and the
// middleware lets it through signed out.
// Run: npx tsx scripts/test-s857b-health-route.ts
import { readFileSync, existsSync } from "node:fs";
import { healthDecision } from "../app/api/health/logic";
import { canonicalRedirect } from "../lib/canonical-host";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}
const now = new Date("2026-12-03T15:00:00Z");

ok("route file exists", existsSync("app/api/health/route.ts"));
const route = readFileSync("app/api/health/route.ts", "utf8");
ok("route is force-dynamic", route.includes('dynamic = "force-dynamic"'));
ok("route sends no-store", route.includes("no-store"));
ok("route has a db timeout", /DB_TIMEOUT_MS = [1-5]000/.test(route));
ok("route reads sweep_runs ran_at", route.includes('"sweep_runs"') && route.includes('"ran_at"'));
ok("route has no auth call", !/auth\.getUser|getSession/.test(route));

const fresh = healthDecision({ dbOk: true, lastSweepAt: "2026-12-03T14:50:00Z", now });
ok("fresh sweep is 200", fresh.status === 200 && fresh.body.ok === true && fresh.body.sweep_age_minutes === 10, fresh);
const stale = healthDecision({ dbOk: true, lastSweepAt: "2026-12-03T14:20:00Z", now });
ok("stale sweep (40 min) is 503", stale.status === 503 && stale.body.ok === false && stale.body.db === true, stale);
const edge = healthDecision({ dbOk: true, lastSweepAt: "2026-12-03T14:30:00Z", now });
ok("exactly 30 minutes is 503", edge.status === 503, edge);
const none = healthDecision({ dbOk: true, lastSweepAt: null, now });
ok("no sweep row is 503", none.status === 503 && none.body.sweep_age_minutes === null, none);
const down = healthDecision({ dbOk: false, lastSweepAt: null, now });
ok("db down is 503", down.status === 503 && down.body.db === false, down);
for (const d of [fresh, stale, none, down]) {
  ok("only the four public fields", Object.keys(d.body).sort().join() === "checked_at,db,ok,sweep_age_minutes", d.body);
}

// middleware: not protected, not redirected to another host
const mw = readFileSync("lib/supabase/middleware.ts", "utf8");
ok("middleware protects only dashboard and onboarding", mw.includes('path.startsWith("/dashboard") || path.startsWith("/onboarding")') && !mw.includes("/api/health"));
for (const host of ["app.vacantless.com", "www.vacantless.com", "vacantless.com", "x.vercel.app"]) {
  const t = canonicalRedirect({ host, method: "GET", pathname: "/api/health", search: "", canonicalHost: "app.vacantless.com" });
  ok(`no host redirect on ${host}`, !t, t);
}
const matcher = readFileSync("proxy.ts", "utf8") /* S861: Next 16 renamed middleware.ts to proxy.ts */;
ok("matcher does not exclude api/health from running harmlessly", !matcher.includes("api/health"));

ok("no em dashes", !route.includes("—") && !readFileSync("app/api/health/logic.ts", "utf8").includes("—"));
console.log(`\ns857b-health-route: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
