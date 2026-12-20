// S878i: the tenant page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MOVE_IN_CHECKLIST,
  checklistProgress,
  generateTenantPageToken,
  isChecklistKey,
  looksLikeTenantPageToken,
  receiptYears,
  tenantPagePath,
} from "../lib/tenant-page";

const tok = generateTenantPageToken();
assert.equal(tok.length, 32);
assert.ok(looksLikeTenantPageToken(tok));
assert.notEqual(tok, generateTenantPageToken());
assert.ok(!looksLikeTenantPageToken("short"));
assert.ok(!looksLikeTenantPageToken("' or 1=1 --" + "x".repeat(21)));
assert.equal(tenantPagePath("abc"), "/t/abc");

assert.equal(MOVE_IN_CHECKLIST.length, 9);
for (const i of MOVE_IN_CHECKLIST) assert.match(i.key, /^[a-z_]{2,40}$/, "fits the table check");
assert.ok(isChecklistKey("hydro"));
assert.ok(!isChecklistKey("anything"));
assert.deepEqual(checklistProgress(["hydro", "hydro", "keys", "bogus"]), { done: 2, total: 9 });
assert.deepEqual(receiptYears(["2026-01-01", "2025-12-01", "2026-03-01"]), [2026, 2025]);

const page = readFileSync("app/t/[token]/page.tsx", "utf8");
assert.match(page, /robots: \{ index: false/);
const action = readFileSync("app/t/[token]/actions.ts", "utf8");
assert.match(action, /isChecklistKey\(key\)/);
assert.match(action, /revalidatePath\(tenantPagePath\(token\)\);\s*redirect/, "the page shows the tick at once");
assert.match(action, /\.eq\("tenancy_id", lease\.id\)\.eq\("item_key", key\)/);
const server = readFileSync("lib/tenant-page-server.ts", "utf8");
assert.match(server, /if \(!looksLikeTenantPageToken\(token\)\) return null;/);
assert.match(server, /\.eq\("tenant_page_token", token\)/);
const receipt = readFileSync("app/t/[token]/receipt/route.ts", "utf8");
assert.match(receipt, /\.eq\("tenancy_id", lease\.id\)/);
assert.match(receipt, /note: null/, "landlord notes stay private");
const mig = readFileSync("supabase/migrations/0372_tenant_page.sql", "utf8");
assert.match(mig, /revoke all on public\.tenant_checklist from anon/);
const lp = readFileSync("app/dashboard/tenancies/[id]/page.tsx", "utf8");
assert.match(lp, /id="tenant-page"/);
assert.match(readFileSync("app/dashboard/tenancies/tenant-page-actions.ts", "utf8"), /requireCapability\("manage_tenancies"/);
console.log("PASS test-s878i-tenant-page");
