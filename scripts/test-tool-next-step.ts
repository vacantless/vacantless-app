// S858b: the "Done" box after a free form download, and its counts.
import { readFileSync } from "node:fs";
import { TOOL_KEYS, TOOL_NEXT_LINE, TOOL_FUNNEL_PAGES, toolReach } from "../lib/tool-next-step";
import { cleanPage } from "../lib/stranger-funnel";
import { checkPlainLanguage } from "../lib/i18n/plain-words";

let passed = 0;
let failed = 0;
const ok = (name: string, cond: boolean, d = "") => {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL ${name} ${d}`);
  }
};

ok("ten funnel pages", TOOL_FUNNEL_PAGES.length === 10);
for (const p of TOOL_FUNNEL_PAGES) ok(`cleanPage keeps ${p}`, cleanPage(p) === p);
ok("home still kept", cleanPage("home") === "home");
ok("signup still kept", cleanPage("signup") === "signup");
ok("unknown dropped", cleanPage("tool_n99") === null);
ok("non-string dropped", cleanPage(4) === null);

// the migration allows exactly these pages
const sql = readFileSync("supabase/migrations/0348_funnel_tool_pages.sql", "utf8");
for (const p of ["home", "signup", ...TOOL_FUNNEL_PAGES]) ok(`migration allows ${p}`, sql.includes(`'${p}'`));

// counting: one browser once per page, downloads separate
const reach = toolReach([
  { visitor: "a", page: "tool_n4" },
  { visitor: "a", page: "tool_n4" },
  { visitor: "b", page: "tool_n4" },
  { visitor: "a", page: "dl_n4" },
  { visitor: "c", page: "tool_n12" },
  { visitor: "c", page: "home" },
]);
const n4 = reach.find((r) => r.key === "n4")!;
ok("n4 two browsers", n4.visitors === 2);
ok("n4 one download", n4.downloads === 1);
ok("n12 one browser", reach.find((r) => r.key === "n12")!.visitors === 1);
ok("one row per tool", reach.length === TOOL_KEYS.length);

// next lines: plain language, no em dashes, no parentheses
for (const k of TOOL_KEYS) {
  const line = TOOL_NEXT_LINE[k];
  ok(`${k} line has no em dash`, !line.includes("—"));
  ok(`${k} line has no parentheses`, !/[()]/.test(line));
  const found = checkPlainLanguage(line);
  ok(`${k} line plain`, found.length === 0, JSON.stringify(found));
}

// the next lines repeat what the pages already say (no new legal claims)
const pageOf: Record<string, string> = {
  n4: "app/tools/n4/page.tsx",
  n8: "app/tools/n8/page.tsx",
  n12: "app/tools/n12/page.tsx",
  n1: "app/tools/rent-increase/page.tsx",
  lease: "app/tools/standard-lease/page.tsx",
};
const anchor: Record<string, string> = {
  n4: "file an L1",
  n8: "can't cancel an N8 by paying",
  n12: "declaration from the person moving in",
  n1: "at least 90 days before the new rent",
  lease: "within 21 days",
};
for (const k of TOOL_KEYS) {
  const src = readFileSync(pageOf[k], "utf8");
  ok(`${k} page states the same rule`, src.includes(anchor[k]) && TOOL_NEXT_LINE[k].includes(anchor[k]));
  ok(`${k} page counts the visit`, src.includes(`<VisitBeacon page="tool_${k}" />`));
}

// the Done box words pass the gate too
const done = readFileSync("components/tool-done.tsx", "utf8");
for (const t of [
  "Check every field, sign it and keep a copy.",
  "A free account keeps the rental, the tenant and the dates together.",
]) {
  ok(`done box has: ${t}`, done.includes(t));
  ok(`done box plain: ${t}`, checkPlainLanguage(t).length === 0, JSON.stringify(checkPlainLanguage(t)));
}

// each tool shows the box after the download and counts it
for (const [file, key] of [
  ["components/n4-tool.tsx", "n4"],
  ["components/n8-tool.tsx", "n8"],
  ["components/n12-tool.tsx", "n12"],
  ["components/rent-increase-tool.tsx", "n1"],
] as const) {
  const src = readFileSync(file, "utf8");
  ok(`${key} counts the download`, src.includes(`countToolDownload("${key}")`));
  ok(`${key} shows the Done box`, src.includes(`<ToolDone tool="${key}"`));
  ok(`${key} only when the form can fill`, /if \(!canFill\) return;\s*setDownloaded\(true\)/.test(src));
}

console.log(`\ntool-next-step: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
