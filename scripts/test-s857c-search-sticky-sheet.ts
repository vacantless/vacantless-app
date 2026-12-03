// S857c (REVIEW-S857-UI-DESIGN quick wins 1, 6, 7): search on Renters and
// Rentals, the menu stays on screen, and the phone More opens a bottom sheet.
// Run: npx tsx scripts/test-s857c-search-sticky-sheet.ts
import { readFileSync } from "node:fs";
import {
  cleanSearch,
  digitsPattern,
  likePattern,
  orValue,
  rentalSearchOr,
  renterSearchOr,
  withSearch,
} from "../app/dashboard/leads/list-search";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}
const read = (f: string) => readFileSync(f, "utf8");

// --- 1. The search helpers -------------------------------------------------
ok("q trimmed and squeezed", cleanSearch("  Jane   Doe ") === "Jane Doe");
ok("q not a string is empty", cleanSearch(undefined) === "" && cleanSearch(["a"]) === "");
ok("q capped", cleanSearch("x".repeat(500)).length === 80);
ok("% and _ are literal", likePattern("50%_off") === "%50\\%\\_off%", likePattern("50%_off"));
ok("backslash is literal", likePattern("a\\b") === "%a\\\\b%", likePattern("a\\b"));
ok("or value quoted, quote and backslash escaped", orValue('a"b\\c') === '"a\\"b\\\\c"', orValue('a"b\\c'));
ok("comma cannot end the value", renterSearchOr("Doe, Jane").startsWith('name.ilike."%Doe, Jane%",'), renterSearchOr("Doe, Jane"));
ok("renters match name, email and phone", /^name\.ilike\.".*",email\.ilike\.".*",phone\.ilike\."/.test(renterSearchOr("jane")));
ok("a name adds no digit match", renterSearchOr("jane").split(",").length === 3, renterSearchOr("jane"));
ok("digits only compare for phones", digitsPattern("(416) 555-12") === "%4%1%6%5%5%5%1%2%", digitsPattern("(416) 555-12"));
ok("digit match added for a number", renterSearchOr("416-555").includes('phone.ilike."%4%1%6%5%5%5%"'), renterSearchOr("416-555"));
ok("two digits are not a phone search", digitsPattern("41") === null);
ok("words with digits are not a phone search", digitsPattern("unit 305") === null);
ok("rentals match address and building", rentalSearchOr("elm") === 'address.ilike."%elm%",building_key.ilike."%elm%"', rentalSearchOr("elm"));
ok("withSearch adds q", withSearch("/dashboard/leads?status=new", "a b") === "/dashboard/leads?status=new&q=a%20b");
ok("withSearch leaves a link alone with no q", withSearch("/dashboard/leads", "") === "/dashboard/leads");

// --- 1. The pages filter in the database, inside the selected org ----------
const leads = read("app/dashboard/leads/page.tsx");
ok("renters: query scoped to the org before the search", /from\("leads"\)\s*\.select\([\s\S]*?\)\s*\.eq\("organization_id", org\.id\);/.test(leads));
ok("renters: search runs in the database", leads.includes("await (q ? leadsQuery.or(renterSearchOr(q)) : leadsQuery)"));
ok("renters: q read from the address bar", leads.includes("const q = cleanSearch(searchParams.q);"));
ok("renters: box keeps the other filters", leads.includes("keep={{ status: filter, segment, screen, property: propertyId }}"));
ok("renters: chips and Show all keep the search", leads.includes(") => withSearch(buildLeadsHref(status, seg, scr, property), q);"));
ok("renters: no-match line with a clear link", leads.includes('<NoSearchMatch what="renters" q={q} clearHref={buildLeadsHref(filter, segment, screen, propertyId)} />'));
ok("renters: no new sign-in check", !leads.includes("auth.getUser"));

const props = read("app/dashboard/properties/page.tsx");
ok("rentals: query scoped to the org before the search", /const propertiesQuery = supabase\s*\.from\("properties"\)\s*\.select\([^)]*\)\s*\.eq\("organization_id", org\.id\);/.test(props));
ok("rentals: search runs in the database", props.includes("(q ? propertiesQuery.or(rentalSearchOr(q)) : propertiesQuery)"));
ok("rentals: box keeps the Archived view", props.includes('keep={{ view: archivedView ? "archived" : null }}'));
ok("rentals: Active and Archived keep the search", props.includes('href={withSearch("/dashboard/properties", q)}') && props.includes('href={withSearch("/dashboard/properties?view=archived", q)}'));
ok("rentals: no-match line", props.includes('what="rentals"'));
ok("rentals: an empty search does not open Add a rental", props.includes('const listed = allRows.length > 0 || q !== "";') && !props.includes("allRows.length === 0"));
ok("rentals: no new sign-in check", !props.includes("auth.getUser"));

const box = read("app/dashboard/properties/list-search-box.tsx");
ok("box is a GET form named q", box.includes('method="get"') && box.includes('name="q"'));
ok("box text is 16px so a phone does not zoom", box.includes("text-base"));
ok("no-match wording", box.includes('{`No ${what} match "${q}". `}') && box.includes("Clear search"));

// --- 2. The menu stays on screen --------------------------------------------
const layout = read("app/dashboard/layout.tsx");
ok("header is sticky at the top", /<header\s+className="sticky top-0 z-30 /.test(layout) && !/<header\s+className="relative/.test(layout));
ok("header has its own background", /<header[\s\S]{0,200}style=\{\{ background: brandGradient \}\}/.test(layout));
ok("header is short on a phone", layout.includes("min-h-14") && layout.includes("lg:min-h-16") && !layout.includes("px-6 py-4"));
ok("body no longer blocks sticking", layout.includes("@supports (overflow: clip) { html, body { overflow-x: clip; } }"));
ok("a #section jump clears the menu", layout.includes("html { scroll-padding-top: 5rem; }"));
ok("page keeps room for the phone bar", layout.includes("pb-28 pt-8 lg:pb-8"));
const tabs = read("app/dashboard/properties/[id]/tabbed-sections.tsx");
ok("rental tabs stick under the menu", /role="tablist"[\s\S]{0,120}className="sticky top-14 z-20[^"]*lg:top-16/.test(tabs));
ok("rental tabs have a background", /role="tablist"[\s\S]{0,200}bg-slate-50\/95/.test(tabs));
const settingsTabs = read("components/settings-tabs.tsx");
ok("settings tabs sit under the menu, not on it", settingsTabs.includes("sticky top-14 z-20") && settingsTabs.includes("lg:top-16") && !settingsTabs.includes("sticky top-0"));

// --- 3. Phone More is a bottom sheet ----------------------------------------
const nav = read("app/dashboard/dashboard-nav.tsx");
ok("More no longer scrolls to the top", !nav.includes("scrollTo"));
ok("no dropdown under the header", !nav.includes("absolute left-0 right-0 top-full"));
const sheet = nav.slice(nav.indexOf("function PhoneMoreSheet("));
ok("sheet is a modal dialog", sheet.includes('role="dialog"') && sheet.includes('aria-modal="true"'));
ok("sheet slides up from the bottom", sheet.includes("bottom-0") && sheet.includes("translate-y-full") && sheet.includes("rounded-t-2xl"));
ok("sheet sits over the page and the bar", sheet.includes("fixed inset-0 z-50") && sheet.includes("createPortal("));
ok("dim backdrop closes", /onClick=\{onClose\}[\s\S]{0,120}bg-black\/40/.test(sheet));
ok("Escape closes", sheet.includes('e.key === "Escape"'));
ok("focus kept inside", sheet.includes('e.key !== "Tab"') && sheet.includes("first.focus()") && sheet.includes("last.focus()"));
ok("focus goes back to the opener", sheet.includes("opener?.focus({ preventScroll: true })"));
ok("page behind held still", sheet.includes('root.style.overflow = "hidden"') && sheet.includes("root.style.overflow = overflowBefore"));
ok("a link tap closes", (sheet.match(/onClick=\{onClose\}/g) ?? []).length >= 4);
ok("Quick replies first", sheet.indexOf("{quick && (") > 0 && sheet.indexOf("{quick && (") < sheet.indexOf("Daily work") && sheet.includes('item.href === "/dashboard/replies"'));
ok("sheet is phone only", sheet.includes("lg:hidden"));
ok("both phone buttons open the sheet", (nav.match(/aria-haspopup="dialog"/g) ?? []).length === 2);
ok("menu words unchanged", ["Today", "Rentals", "Renters", "Viewings", "Repairs", "Money", "Quick replies"].every((w) => nav.includes(`label: "${w}"`)));
ok("desktop More unchanged", nav.includes('aria-haspopup="menu"') && nav.includes('className="hidden items-center gap-1 text-sm lg:flex"'));

// --- No em dashes in what S857c added ----------------------------------------
ok("no em dash in the new files", ![read("app/dashboard/leads/list-search.ts"), box, sheet].some((t) => t.includes("\u2014")));

console.log(`\ns857c-search-sticky-sheet: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
