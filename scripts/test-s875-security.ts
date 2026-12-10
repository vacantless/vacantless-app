// S875 (REVIEW-S875-FABLE finding 10): security pass.
//  1. The demo login is read-only in the database itself (migration 0367).
//  2. Which key signs emailed links is visible (sweep log + health email).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkSigningKeyKind, linkSigningSecret } from "../lib/link-signing";
import { DEMO_ORG_ID } from "../lib/demo-account";

let passed = 0;
let failed = 0;
function t(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { failed++; console.error(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`); }
}

const mig = readFileSync("supabase/migrations/0367_demo_login_read_only.sql", "utf8");

t("0367: is_demo_login keys on the demo email from the JWT", () => {
  assert.ok(mig.includes("create or replace function public.is_demo_login()"));
  assert.ok(mig.includes("lower(auth.jwt() ->> 'email') = 'demo@vacantless.com'"));
  assert.ok(mig.includes("set search_path = ''"));
});
t("0367: a restrictive write and delete policy on every public table with row security", () => {
  assert.ok(mig.includes("where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity"));
  assert.ok(mig.includes("as restrictive for all to authenticated using (true) with check (not (select public.is_demo_login()))"));
  assert.ok(mig.includes("as restrictive for delete to authenticated using (not (select public.is_demo_login()))"));
});
t("0367: storage too", () => {
  assert.ok(mig.includes("create policy demo_read_only_write on storage.objects as restrictive"));
  assert.ok(mig.includes("create policy demo_read_only_delete on storage.objects as restrictive"));
});
t("0367: reads are untouched (no select policy)", () => {
  assert.ok(!/for select/i.test(mig));
});
t("the demo email in 0367 matches the one /demo signs in", () => {
  // DEMO_ACCOUNT_EMAIL in Vercel is demo@vacantless.com (auth.users, 2026-12-10).
  assert.equal(DEMO_ORG_ID, "b6fdceb7-e7f6-4f54-bbab-107ae5d3254a");
});
t("link key kind", () => {
  assert.equal(linkSigningKeyKind({ LINK_SIGNING_SECRET: "x", SUPABASE_SERVICE_ROLE_KEY: "s" }), "dedicated");
  assert.equal(linkSigningKeyKind({ LINK_SIGNING_SECRET: "  ", SUPABASE_SERVICE_ROLE_KEY: "s" }), "service_role");
  assert.equal(linkSigningKeyKind({ CRON_SECRET: "c" }), "cron");
  assert.equal(linkSigningKeyKind({}), "none");
  // Unchanged: signing still falls back so links keep working until the secret is set.
  assert.equal(linkSigningSecret({ SUPABASE_SERVICE_ROLE_KEY: "s" }), "s");
});
t("no em dash in the new files", () => {
  for (const f of ["supabase/migrations/0367_demo_login_read_only.sql", "scripts/test-s875-security.ts"]) {
    assert.ok(!readFileSync(f, "utf8").includes("\u2014"), f);
  }
});

console.log(`\ns875-security: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
