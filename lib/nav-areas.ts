// S868b: a leasing-first menu. Tenants, Repairs and Money show in the menu only
// for an account that uses them. Nothing is walled: every page still opens by
// its address and from in-app links (a Repairs button on a rental, the Create
// tenancy step on a renter). This file only decides what the menu lists.
//
// S868 (Noam, 2026-12-06): Tenants always shows, because adding a tenant is the
// way into the year-round side. Repairs and Money show when ANY of these is true:
//   1. the account has at least one tenancy (all three show);
//   2. the account has data in that area (AREA_TABLES below);
//   3. an organization_feature_flags row turns it on (NAV_AREA_FLAG_KEYS);
//   4. Money only: the account signed up to collect rent (signup_source.intent
//      "rent"), since that sign-up lands on Money.
// A count that could not be read counts as "has data", so a slow or failed
// read never hides a screen someone relies on.

export const NAV_AREAS = ["tenants", "repairs", "money"] as const;
export type NavArea = (typeof NAV_AREAS)[number];
export type NavAreas = Record<NavArea, boolean>;

export const ALL_NAV_AREAS: NavAreas = { tenants: true, repairs: true, money: true };

/** Menu link for each area (app/dashboard/dashboard-nav.tsx). */
export const NAV_AREA_HREF: Record<NavArea, string> = {
  tenants: "/dashboard/tenants",
  repairs: "/dashboard/maintenance",
  money: "/dashboard/money",
};

/** Tables whose rows mean the account uses the area. */
export const AREA_TABLES = {
  tenants: ["tenancies"],
  repairs: [
    "work_orders",
    "trade_contacts",
    "building_notes",
    "unit_equipment",
    "unit_detectors",
    "unit_appliances",
    // S868f: each has organization_id (checked in the database 2026-12-06).
    "service_visits",
    "repair_coverage",
    "coverage_plans",
    "incident_reports",
  ],
  money: ["expenses", "bank_connections", "rent_payments", "stripe_connect_accounts", "rotessa_accounts"],
} as const satisfies Record<NavArea, readonly string[]>;

/** organization_feature_flags.feature_key that turns an area on for one account. */
export const NAV_AREA_FLAG_KEYS: Record<NavArea, string> = {
  tenants: "nav_tenants",
  repairs: "nav_repairs",
  money: "nav_money",
};

export type NavAreaFlagRow = { feature_key: string | null; enabled: boolean | null };

export type NavAreaFacts = {
  /** Row count per table. null or missing = not read (treated as has data). */
  counts: Record<string, number | null | undefined>;
  flags?: readonly NavAreaFlagRow[] | null;
  /** S868: signed up through "Start collecting rent" (signup_source.intent = "rent"). */
  rentIntent?: boolean;
};

function hasRows(n: number | null | undefined): boolean {
  return n == null || n > 0;
}

/** The pure rule: which areas the menu lists for this account. */
export function navAreasVisible(facts: NavAreaFacts): NavAreas {
  const tenancies = facts.counts.tenancies;
  // A tenancy (or an unread tenancy count) opens all three.
  if (hasRows(tenancies)) return { ...ALL_NAV_AREAS };
  const flagOn = new Set(
    (facts.flags ?? []).filter((f) => f.enabled === true && f.feature_key).map((f) => f.feature_key as string),
  );
  const out = { ...ALL_NAV_AREAS };
  for (const area of NAV_AREAS) {
    const tables: readonly string[] = AREA_TABLES[area];
    out[area] = flagOn.has(NAV_AREA_FLAG_KEYS[area]) || tables.some((t) => hasRows(facts.counts[t]));
  }
  out.tenants = true;
  if (facts.rentIntent) out.money = true;
  return out;
}

/** True when a menu link belongs to an area this account does not use. */
export function navHrefHidden(href: string, areas: NavAreas): boolean {
  return NAV_AREAS.some((a) => NAV_AREA_HREF[a] === href && !areas[a]);
}

// ---- Database reads (kept apart from the rule above) ------------------------

type CountResult = { count: number | null; error: unknown };
type FlagResult = { data: unknown; error: unknown };
// Narrow shape of the Supabase client this needs, so the rule stays testable.
type NavAreasClient = {
  from: (table: string) => {
    select: (
      cols: string,
      opts?: { count?: "exact"; head?: boolean },
    ) => {
      eq: (col: string, val: string) => PromiseLike<CountResult> & {
        in: (col: string, vals: string[]) => PromiseLike<FlagResult>;
      };
    };
  };
};

async function countRows(client: NavAreasClient, table: string, orgId: string): Promise<number | null> {
  try {
    const r = await client.from(table).select("id", { count: "exact", head: true }).eq("organization_id", orgId);
    return r.error ? null : (r.count ?? 0);
  } catch {
    return null;
  }
}

/** Reads the facts for one account and applies the rule. Never throws. */
export async function loadNavAreas(client: unknown, orgId: string): Promise<NavAreas> {
  const c = client as NavAreasClient;
  try {
    const tenancies = await countRows(c, "tenancies", orgId);
    // Most paying accounts have a tenancy: one read and done.
    if (hasRows(tenancies)) return { ...ALL_NAV_AREAS };
    const tables = [...AREA_TABLES.repairs, ...AREA_TABLES.money];
    const [orgRes, flagRes, ...counts] = await Promise.all([
      (c as unknown as {
        from: (t: string) => {
          select: (cols: string) => { eq: (col: string, v: string) => { maybeSingle: () => PromiseLike<FlagResult> } };
        };
      })
        .from("organizations")
        .select("signup_source")
        .eq("id", orgId)
        .maybeSingle()
        .then(
          (r) => r,
          () => ({ data: null, error: true }),
        ),
      c
        .from("organization_feature_flags")
        .select("feature_key, enabled")
        .eq("organization_id", orgId)
        .in("feature_key", Object.values(NAV_AREA_FLAG_KEYS))
        .then(
          (r) => r,
          () => ({ data: null, error: true }),
        ),
      ...tables.map((t) => countRows(c, t, orgId)),
    ]);
    const facts: NavAreaFacts = {
      counts: Object.fromEntries([["tenancies", tenancies], ...tables.map((t, i) => [t, counts[i]])]),
      flags: flagRes.error ? [] : ((flagRes.data as NavAreaFlagRow[] | null) ?? []),
      // An unread sign-up source shows Money, like an unread count.
      rentIntent: orgRes.error
        ? true
        : ((orgRes.data as { signup_source?: { intent?: string } | null } | null)?.signup_source?.intent === "rent"),
    };
    return navAreasVisible(facts);
  } catch {
    return { ...ALL_NAV_AREAS };
  }
}
