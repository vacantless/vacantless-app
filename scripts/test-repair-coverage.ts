// S852 "Who handles what" (migration 0337). Run: npx tsx scripts/test-repair-coverage.ts
import { readFileSync } from "node:fs";
import {
  JOB_KEYS,
  YOU,
  billingLabel,
  costPlusExample,
  coverageFromRow,
  defaultCoverage,
  normalizeJobs,
  ownerChargeCents,
  ownerTermsLines,
  parseDollarsToCents,
  parsePct,
  payerLabel,
  pickCoverageRow,
  tenantRows,
  whoForTenant,
} from "@/lib/repair-coverage";
let p = 0, f = 0;
function ok(n: string, c: boolean, g?: unknown) { if (c) p++; else { f++; console.log("FAIL", n, JSON.stringify(g ?? "")); } }

const self = defaultCoverage(false);
ok("self-managed: every job but gas/fire is You", self.jobs.filter((j) => j.job !== "gas_fire").every((j) => j.who === YOU));
ok("self-managed: no fee, no limit", self.management_fee_pct === null && self.emergency_limit_cents === null);
ok("self-managed: tenant damage is the tenant's", self.jobs.find((j) => j.job === "tenant_damage")?.payer === "tenant");
const mgd = defaultCoverage(true);
ok("managed: $1,500 limit, 10% coordination", mgd.emergency_limit_cents === 150000 && mgd.coordination_pct === 10);
ok("managed: on-site work at cost plus, owner pays", mgd.jobs.find((j) => j.job === "routine")?.billing === "cost_plus" && mgd.jobs.find((j) => j.job === "routine")?.payer === "owner");
ok("managed: coordination is in the fee", mgd.jobs.find((j) => j.job === "coordination")?.billing === "included" && mgd.jobs.find((j) => j.job === "coordination")?.payer === "manager");
ok("every job once, in order", mgd.jobs.map((j) => j.job).join() === JOB_KEYS.join());

ok("pct", parsePct("6") === 6 && parsePct("6.5%") === 6.5 && parsePct("") === null && parsePct("51") === null && parsePct("x") === null);
ok("dollars", parseDollarsToCents("$1,500") === 150000 && parseDollarsToCents("12.5") === 1250 && parseDollarsToCents("-1") === null && parseDollarsToCents("") === null);

const jobs = normalizeJobs([{ job: "water", who: "Ace Plumbing", payer: "owner", billing: "cost_plus", response: "2 h" }, { job: "nope" }, { job: "water", who: "dup" }], true);
ok("normalize keeps known, drops unknown and duplicates", jobs.length === JOB_KEYS.length && jobs.find((j) => j.job === "water")?.who === "Ace Plumbing");
ok("normalize fills missing jobs from defaults", jobs.find((j) => j.job === "heat")?.who === "Heating company");
ok("normalize refuses a bad payer", normalizeJobs([{ job: "pests", payer: "bank" }], true).find((j) => j.job === "pests")?.payer === "owner");

const row = coverageFromRow({ managed_for_owner: true, owner_name: "Abbas", management_fee_pct: "6.00", coordination_pct: 10, emergency_limit_cents: 150000, after_hours_fee_cents: 7500, jobs: [] });
ok("row read", row.management_fee_pct === 6 && row.after_hours_fee_cents === 7500 && row.owner_name === "Abbas");
ok("no row = self-managed defaults", coverageFromRow(null).managed_for_owner === false);

const rows = [{ building_key: null, n: "acct" }, { building_key: "b1", n: "b1" }];
ok("building row wins", pickCoverageRow(rows, "b1")?.n === "b1");
ok("else the account row", pickCoverageRow(rows, "b2")?.n === "acct" && pickCoverageRow(rows, null)?.n === "acct");
ok("nothing saved, nothing", pickCoverageRow([{ building_key: "b1" }], "b2") === null);

ok("cost plus 10%", ownerChargeCents(100000, "cost_plus", 10) === 110000 && ownerChargeCents(100000, "at_cost", 10) === 100000 && ownerChargeCents(5000, "included", 10) === 0);
ok("worked example", costPlusExample(10) === "A $1,000 repair invoice is billed to the owner as $1,100 ($1,000 + 10%).", costPlusExample(10));
ok("billing words", billingLabel("cost_plus", { coordination_pct: 10, managed_for_owner: true }) === "Invoice cost + 10%" && billingLabel("cost_plus", { coordination_pct: 10, managed_for_owner: false }) === "Invoice cost");
ok("payer words", payerLabel("owner", true, "Abbas") === "Owner (Abbas)" && payerLabel("owner", false) === "You" && payerLabel("manager", true) === "Manager, in the management fee");
const terms = ownerTermsLines(row);
ok("owner terms", terms.length === 4 && terms[0] === "Management fee: 6% of gross monthly rent." && terms[2].includes("$1,500") && terms[3].includes("$75"), terms);
ok("self-managed has no owner terms", ownerTermsLines(self).length === 0);

ok("tenant sees the account name, not You", whoForTenant(YOU, "Davis Rentals") === "Davis Rentals" && whoForTenant("911 first, then you", "Davis Rentals") === "911 first, then Davis Rentals");
const tr = tenantRows(mgd.jobs, "Davis Rentals");
ok("tenant never sees the coordination row", !tr.some((r) => r.label.startsWith("Tenant contact")));
ok("tenant rows carry no money", tr.every((r) => !/\$|%|fee|cost|pay/i.test(`${r.who} ${r.when}`)), tr);

const m = readFileSync("supabase/migrations/0337_repair_coverage.sql", "utf8");
ok("migration is additive (no drop)", !/\bdrop\b/i.test(m));
ok("one row per account and per building", m.includes("on public.repair_coverage (organization_id, coalesce(building_key, ''))"));
ok("rows private by RLS", m.includes("enable row level security") && m.includes("using (organization_id in (select public.user_org_ids()))"));
const tenantFn = m.split("create or replace function public.get_repair_coverage_for_report")[1] ?? "";
ok("tenant read returns only job, who, response", tenantFn.includes("'job',      j->>'job'") && !/payer|billing|note|fee|cents|pct/.test(tenantFn.split("jsonb_agg")[1] ?? "x"));
ok("tenant read only for live tenancies", tenantFn.includes("t.status in ('active', 'upcoming')"));
ok("owner link needs a long token", m.includes("char_length(btrim(p_token)) < 24") && m.includes("char_length(owner_token) >= 24"));

const page = readFileSync("app/report/[token]/page.tsx", "utf8");
ok("repair link shows who comes", page.includes('supabase.rpc("get_repair_coverage_for_report"') && page.includes("Who comes, and how fast"));
const owner = readFileSync("app/owner/[token]/page.tsx", "utf8");
ok("owner page is not indexed", owner.includes("robots: { index: false, follow: false }") && readFileSync("app/robots.ts", "utf8").includes('"/owner"'));
const dash = readFileSync("app/dashboard/maintenance/who-handles-what/page.tsx", "utf8");
ok("owner link is a plain a, not Link", dash.includes('<a href={ownerUrl} target="_blank"'));
const actions = readFileSync("app/dashboard/maintenance/who-handles-what/actions.ts", "utf8");
ok("actions need manage_work_orders", (actions.match(/requireCapability\("manage_work_orders"/g) ?? []).length === 4);
ok("token is 32 url-safe characters", actions.includes('randomBytes(24).toString("base64url")'));
ok("repairs page links to it", readFileSync("app/dashboard/maintenance/page.tsx", "utf8").includes('href="/dashboard/maintenance/who-handles-what"'));
ok("a dead owner link says so", readFileSync("app/owner/[token]/not-found.tsx", "utf8").includes("This link is not active"));
ok("short box words", dash.includes('manager: "Manager (in fee)"') && dash.includes("`Cost + ${c.coordination_pct}%`"));
console.log(`repair-coverage: ${p} passed, ${f} failed`);
if (f) process.exit(1);
