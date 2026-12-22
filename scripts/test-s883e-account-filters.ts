// S883e: money downloads and building notices name their account.
// Row rules allow every account a login belongs to, so a login in two accounts
// (an owner with two companies, a manager with several clients) got both
// accounts' rent, repairs, expenses and rentals in one year-end file.
// Each read below must carry .eq("organization_id", org.id).
// Run: npx tsx scripts/test-s883e-account-filters.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const TABLES = ["rent_payments", "expenses", "work_orders", "properties", "tenancies"];
const FILES: Record<string, number> = {
  "app/dashboard/money/year-end/route.ts": 6,
  "app/dashboard/money/tax-package/export/route.ts": 4,
  "app/dashboard/money/accountant-package/export/route.ts": 5,
  "app/dashboard/money/income-statement/export/route.ts": 4,
  "app/dashboard/rent/statement/export/route.ts": 4,
  "app/dashboard/rent/rent-roll/export/route.ts": 4,
  "app/dashboard/maintenance/notices/actions.ts": 2,
};

/** Every `.from("<table>").select(...)` in a file, with the calls chained after it. */
function reads(src: string): { table: string; chain: string; line: number }[] {
  const out: { table: string; chain: string; line: number }[] = [];
  const re = new RegExp(`\\.from\\("(${TABLES.join("|")})"\\)\\s*\\.select\\(`, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const close = (from: number) => {
      let i = from;
      for (let depth = 1; depth > 0; i++) depth += src[i] === "(" ? 1 : src[i] === ")" ? -1 : 0;
      return i;
    };
    let end = close(m.index + m[0].length);
    const start = end;
    for (let next = /^(?:\s|\/\/[^\n]*\n)*\.\w+\(/.exec(src.slice(end)); next; next = /^(?:\s|\/\/[^\n]*\n)*\.\w+\(/.exec(src.slice(end))) {
      end = close(end + next[0].length);
    }
    out.push({ table: m[1], chain: src.slice(start, end), line: src.slice(0, m.index).split("\n").length });
  }
  return out;
}

for (const [file, expected] of Object.entries(FILES)) {
  const found = reads(readFileSync(file, "utf8"));
  assert.equal(found.length, expected, `${file}: ${found.length} reads found, ${expected} expected (a new read must be added here)`);
  for (const r of found) {
    assert.ok(r.chain.includes('.eq("organization_id", org.id)'), `${file}:${r.line} reads ${r.table} without naming the account`);
  }
}

// Splitting a bank deposit across leases offers this account's leases only.
const expenses = readFileSync("app/dashboard/expenses/actions.ts", "utf8");
assert.match(expenses, /\.from\("tenancies"\)\s*\.select\("id, rent_cents"\)\s*\.eq\("organization_id", org\.id\)\s*\.eq\("status", "active"\)/);

// The reader itself: a filtered read passes, an unfiltered one is caught.
assert.equal(reads('x.from("expenses").select("a, b(c)").eq("organization_id", org.id).order("a")')[0].chain.includes("org.id"), true);
assert.equal(reads('x.from("expenses").select("a")\n  // note\n  .eq("organization_id", org.id)')[0].chain.includes("org.id"), true);
assert.equal(reads('x.from("expenses").select("a").order("a"); y.eq("organization_id", org.id)')[0].chain.includes("org.id"), false);

console.log("test-s883e-account-filters: ok");
