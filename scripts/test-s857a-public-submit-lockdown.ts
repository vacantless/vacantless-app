// S857a: the public renter functions (submit_public_lead, join_waitlist,
// submit_public_feedback) are called only with the service-role client, and
// 0346 revokes them from anon and authenticated with no drop anywhere.
// Run: npx tsx scripts/test-s857a-public-submit-lockdown.ts
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}

const root = process.cwd();
const FNS = ["submit_public_lead", "join_waitlist", "submit_public_feedback"];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

// Every .rpc("<fn>" call in app, lib and components: the receiver must be a
// service-role client (a variable named *admin* / *Admin*), never the cookie
// client from lib/supabase/server or the browser client.
const files = ["app", "lib", "components"].flatMap((d) => {
  try {
    return walk(join(root, d));
  } catch {
    return [];
  }
});
const calls: { file: string; fn: string; receiver: string }[] = [];
for (const f of files) {
  const src = readFileSync(f, "utf8");
  for (const fn of FNS) {
    const re = new RegExp(`([A-Za-z_$][\\w$]*)\\??\\s*\\.rpc\\(\\s*["'\`]${fn}["'\`]`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) calls.push({ file: f.slice(root.length + 1), fn, receiver: m[1] });
  }
}
for (const fn of FNS) ok(`${fn} still has a caller`, calls.some((c) => c.fn === fn), calls);
for (const c of calls) {
  ok(`${c.file} calls ${c.fn} with a service-role client`, /admin/i.test(c.receiver), c);
}

const rActions = readFileSync(join(root, "app/r/[propertyId]/actions.ts"), "utf8");
const fActions = readFileSync(join(root, "app/f/[showingId]/actions.ts"), "utf8");
ok("/r lead uses leadAdmin", rActions.includes('leadAdmin.rpc("submit_public_lead"'));
ok("/r waitlist uses waitlistAdmin", rActions.includes('waitlistAdmin?.rpc("join_waitlist"'));
ok("/f feedback uses feedbackAdmin", fActions.includes('feedbackAdmin.rpc("submit_public_feedback"'));
ok("/f no longer imports the cookie client", !fActions.includes('from "@/lib/supabase/server"'));

// The S742b limit still runs before the lead save, and now before the waitlist.
const leadLimit = rActions.indexOf("allowPublicSubmit(createAdminClient()");
ok("lead limit runs before submit_public_lead", leadLimit > 0 && leadLimit < rActions.indexOf('rpc("submit_public_lead"'));
const wlStart = rActions.indexOf("export async function joinWaitlist");
const wlBody = rActions.slice(wlStart);
ok(
  "waitlist limit runs before join_waitlist",
  wlStart > 0 && wlBody.indexOf("allowPublicSubmit(") > 0 && wlBody.indexOf("allowPublicSubmit(") < wlBody.indexOf('rpc("join_waitlist"'),
);

// Migration 0346.
const sql = readFileSync(join(root, "supabase/migrations/0346_public_submit_lockdown.sql"), "utf8");
const code = sql
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n")
  .toLowerCase();
ok("0346 has no drop", !/\bdrop\b/.test(code));
for (const fn of FNS) {
  ok(
    `0346 revokes ${fn} from public, anon, authenticated`,
    new RegExp(`revoke execute on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`).test(code),
  );
  ok(`0346 grants ${fn} to service_role`, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to service_role;`).test(code));
}
ok(
  "0346 revokes truncate, trigger, references",
  code.includes("revoke truncate, trigger, references on all tables in schema public from anon, authenticated;"),
);
ok(
  "0346 fixes organizations_guard_sales_partner search_path",
  code.includes("alter function public.organizations_guard_sales_partner() set search_path = pg_catalog, public;"),
);
ok("0346 grants nothing to anon", !/grant[^;]*\banon\b/.test(code));
ok("no em dashes in 0346", !sql.includes("—"));
ok("no em dashes in this change's comments", !rActions.includes("S857a") || !/S857a[^\n]*—/.test(rActions));

console.log(`\ns857a-public-submit-lockdown: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
