// S868b: a leasing-first menu. Tenants, Repairs and Money show only for an
// account that uses them (lib/nav-areas.ts). Nothing is walled.
// Run: npx tsx scripts/test-s868b-leasing-first-nav.ts
import { readFileSync, existsSync } from "node:fs";
import {
  ALL_NAV_AREAS,
  AREA_TABLES,
  NAV_AREA_FLAG_KEYS,
  loadNavAreas,
  navAreasVisible,
  navHrefHidden,
  type NavAreas,
} from "../lib/nav-areas";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.error(`FAIL: ${name}${extra !== undefined ? ` ${JSON.stringify(extra)}` : ""}`);
  }
}
const same = (a: NavAreas, b: NavAreas) => a.tenants === b.tenants && a.repairs === b.repairs && a.money === b.money;
const zeros = (): Record<string, number> =>
  Object.fromEntries([...AREA_TABLES.tenants, ...AREA_TABLES.repairs, ...AREA_TABLES.money].map((t) => [t, 0]));
// S868: Tenants always shows; a brand-new account sees Tenants only.
const NONE: NavAreas = { tenants: true, repairs: false, money: false };

// ---- 1. The pure rule -------------------------------------------------------
ok("new account sees Tenants only", same(navAreasVisible({ counts: zeros() }), NONE));
ok("a tenancy opens all three", same(navAreasVisible({ counts: { ...zeros(), tenancies: 1 } }), ALL_NAV_AREAS));
for (const t of AREA_TABLES.repairs) {
  ok(`repairs data (${t}) opens Repairs only`, same(navAreasVisible({ counts: { ...zeros(), [t]: 2 } }), { tenants: true, repairs: true, money: false }));
}
for (const t of AREA_TABLES.money) {
  ok(`money data (${t}) opens Money only`, same(navAreasVisible({ counts: { ...zeros(), [t]: 1 } }), { tenants: true, repairs: false, money: true }));
}
ok("flag turns Repairs on", navAreasVisible({ counts: zeros(), flags: [{ feature_key: NAV_AREA_FLAG_KEYS.repairs, enabled: true }] }).repairs);
ok("flag turns Tenants on", navAreasVisible({ counts: zeros(), flags: [{ feature_key: "nav_tenants", enabled: true }] }).tenants);
ok("flag turns Money on", navAreasVisible({ counts: zeros(), flags: [{ feature_key: "nav_money", enabled: true }] }).money);
ok("a flag set to off does not turn it on", !navAreasVisible({ counts: zeros(), flags: [{ feature_key: "nav_money", enabled: false }] }).money);
ok("a flag set to off does not hide data", navAreasVisible({ counts: { ...zeros(), expenses: 3 }, flags: [{ feature_key: "nav_money", enabled: false }] }).money);
ok("other flags are ignored", same(navAreasVisible({ counts: zeros(), flags: [{ feature_key: "ai_reply", enabled: true }] }), NONE));
ok("unread tenancy count shows all (fail open)", same(navAreasVisible({ counts: { ...zeros(), tenancies: null } }), ALL_NAV_AREAS));
ok("unread repairs count shows Repairs (fail open)", navAreasVisible({ counts: { ...zeros(), work_orders: null } }).repairs);
ok("missing count shows the area (fail open)", navAreasVisible({ counts: { tenancies: 0 } }).money);

// Real accounts as of 2026-12-06 (row counts read from the database).
const agile = navAreasVisible({ counts: { ...zeros(), bank_connections: 1, rotessa_accounts: 1 } });
ok("Agile: Money stays (bank and Rotessa linked)", agile.money);
ok("Agile: Repairs leaves the menu, Tenants stays", agile.tenants && !agile.repairs);
ok("rent sign-up shows Money with no data", navAreasVisible({ counts: zeros(), rentIntent: true }).money);
ok("Tenants shows with no tenancy", navAreasVisible({ counts: zeros() }).tenants);
ok("Davis Muscovitch Rentals: all three stay", same(navAreasVisible({ counts: { ...zeros(), tenancies: 6, work_orders: 1, unit_equipment: 4, expenses: 11 } }), ALL_NAV_AREAS));
ok("Abbas Husain: all three stay (11 tenancies)", same(navAreasVisible({ counts: { ...zeros(), tenancies: 11 } }), ALL_NAV_AREAS));
ok("David Harel: all three stay (4 tenancies)", same(navAreasVisible({ counts: { ...zeros(), tenancies: 4 } }), ALL_NAV_AREAS));

// Menu links
ok("hidden: Repairs link", navHrefHidden("/dashboard/maintenance", { ...ALL_NAV_AREAS, repairs: false }));
ok("hidden: Money link", navHrefHidden("/dashboard/money", { ...ALL_NAV_AREAS, money: false }));
ok("hidden: Tenants link", navHrefHidden("/dashboard/tenants", { ...ALL_NAV_AREAS, tenants: false }));
ok("never hidden: Rentals, Renters, Viewings, Today", ["/dashboard", "/dashboard/properties", "/dashboard/leads", "/dashboard/showings", "/dashboard/crew", "/dashboard/sites"].every((h) => !navHrefHidden(h, NONE)));

// ---- 2. The reader (fake client) ---------------------------------------------
type Calls = string[];
function fakeClient(counts: Record<string, number | "error" | "throw">, flags: unknown[] = [], calls: Calls = [], intent: string | null = null) {
  return {
    from(table: string) {
      return {
        select(_cols: string, _opts?: unknown) {
          return {
            eq(_c: string, _v: string) {
              calls.push(table);
              const v = counts[table] ?? 0;
              const p =
                v === "throw"
                  ? Promise.reject(new Error("down"))
                  : Promise.resolve(v === "error" ? { count: null, error: { message: "x" } } : { count: v, error: null });
              return Object.assign(p, {
                in: () => Promise.resolve({ data: flags, error: null }),
                maybeSingle: () => Promise.resolve({ data: { signup_source: intent ? { intent } : null }, error: null }),
              });
            },
          };
        },
      };
    },
  };
}

async function readerTests() {
  const calls: Calls = [];
  const all = await loadNavAreas(fakeClient({ tenancies: 2 }, [], calls), "org");
  ok("reader: tenancy means one read only", same(all, ALL_NAV_AREAS) && calls.length === 1 && calls[0] === "tenancies");
  ok("reader: new account sees Tenants only", same(await loadNavAreas(fakeClient({}), "org"), NONE));
  ok("reader: Agile shape", same(await loadNavAreas(fakeClient({ bank_connections: 1, rotessa_accounts: 1 }), "org"), { tenants: true, repairs: false, money: true }));
  ok("reader: rent sign-up shows Money", (await loadNavAreas(fakeClient({}, [], [], "rent"), "org")).money);
  ok("reader: flag row read", (await loadNavAreas(fakeClient({}, [{ feature_key: "nav_repairs", enabled: true }]), "org")).repairs);
  ok("reader: count error shows the area", (await loadNavAreas(fakeClient({ trade_contacts: "error" }), "org")).repairs);
  ok("reader: a throw shows the area", (await loadNavAreas(fakeClient({ expenses: "throw" }), "org")).money);
  ok("reader: tenancies throw shows all", same(await loadNavAreas(fakeClient({ tenancies: "throw" }), "org"), ALL_NAV_AREAS));
}

// ---- 3. Wiring ---------------------------------------------------------------
const read = (p: string) => readFileSync(p, "utf8");
const nav = read("app/dashboard/dashboard-nav.tsx");
const layout = read("app/dashboard/layout.tsx");
ok("nav: no Tenants & leases duplicate", !nav.includes('label: "Tenants & leases"'));
ok("nav: one Tenants link", (nav.match(/href: "\/dashboard\/tenants"/g) ?? []).length === 1);
ok("nav: renter tools grouped in order", /RENTER_TOOLS[^=]*= \[[\s\S]*?Quick replies[\s\S]*?Messages & reminders[\s\S]*?Phone book[\s\S]*?\];/.test(nav));
ok("nav: renter tools head the More list", /const ACCOUNT: NavItem\[\] = \[\s*\.\.\.RENTER_TOOLS,/.test(nav));
ok("nav: Unit progress still listed", nav.includes('{ href: "/dashboard/crew", label: "Unit progress" }'));
ok("nav: order leasing, Rental sites, then areas", nav.includes("const primary = [...leasing, ...(distributionWizardEnabled ? [DISTRIBUTION_WIZARD] : []), ...postLease];"));
ok("nav: areas filter the bar", nav.includes("navHrefHidden(item.href, areas)"));
ok("nav: hidden Repairs adds no badge", nav.includes("{!open && showRepairs && (") && nav.includes("tabTotal(counts, showRepairs)"));
ok("nav: defaults to showing everything", nav.includes("areas = ALL_NAV_AREAS,"));
ok("nav: menu words kept", ["Today", "Rentals", "Renters", "Viewings", "Tenants", "Repairs", "Money", "Quick replies", "Phone book", "Messages & reminders", "Rental sites"].every((w) => nav.includes(`label: "${w}"`)));
ok("layout: reads areas", layout.includes("loadNavAreas(supabase, org.id)") && layout.includes("areas={navAreas}"));
ok("layout: reads in parallel", /Promise\.all\(\[\s*listMyOrgs\(\),/.test(layout));

// Nothing walled: the pages keep their layouts as they were.
for (const section of ["tenants", "tenancies"]) {
  const p = `app/dashboard/${section}/layout.tsx`;
  ok(`open: ${section} has no guard`, existsSync(p) && !read(p).includes("loadNavAreas"));
}
for (const section of ["money", "maintenance", "expenses", "rent"]) {
  ok(`open: ${section} guard unchanged`, !read(`app/dashboard/${section}/layout.tsx`).includes("loadNavAreas"));
}
ok("post-lease wall still off", read("lib/post-lease-surface.ts").includes("return false;"));
ok("nav-areas: no em dashes", !read("lib/nav-areas.ts").includes("—"));

readerTests().then(() => {
  console.log(`\ns868b-leasing-first-nav: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
});
