// S852: "Who handles what" (PLAN from S851, rules from the Abbas fee, repair and
// emergency schedule). One place for the jobs, who goes, who pays, how it is
// billed and how fast, per account with optional building overrides
// (migration 0337 repair_coverage). Pure: no Supabase or Next imports.
//
// Three readers see three cuts of the same rows:
//   the landlord   everything, editable (app/dashboard/maintenance/who-handles-what)
//   the owner      everything, read-only, through a link (app/owner/[token])
//   the tenant     who comes and how fast only, never a cost (app/report/[token]);
//                  the database function get_repair_coverage_for_report enforces it.
// Part 2 (work orders compute the owner charge into the monthly report) is not
// built here.

export const JOB_KEYS = [
  "coordination",
  "water",
  "heat",
  "power",
  "locks",
  "gas_fire",
  "routine",
  "appliances",
  "pests",
  "outdoor",
  "tenant_damage",
] as const;
export type JobKey = (typeof JOB_KEYS)[number];

export const JOB_LABELS: Record<JobKey, string> = {
  coordination: "Tenant contact, scheduling and reports",
  water: "Water leak, sewage or a toilet backing up",
  heat: "No heat",
  power: "No power or an electrical problem",
  locks: "Locked out, or the front door won't lock or close",
  gas_fire: "Gas smell, fire or smoke",
  routine: "Routine repairs and handyman work",
  appliances: "Appliances",
  pests: "Pests",
  outdoor: "Snow, salting, gutters and gardening",
  tenant_damage: "Damage caused by a tenant",
};

/** Jobs that are emergencies (lib/tenant-emergency kinds file under these). */
export const EMERGENCY_JOBS: ReadonlySet<JobKey> = new Set(["water", "heat", "power", "locks", "gas_fire"]);

/** Tenants never see the coordination row: it is about the landlord's work. */
export const TENANT_HIDDEN_JOBS: ReadonlySet<JobKey> = new Set(["coordination"]);

export const PAYERS = ["owner", "manager", "tenant"] as const;
export type Payer = (typeof PAYERS)[number];

export const BILLINGS = ["cost_plus", "at_cost", "included", "per_call", "fixed"] as const;
export type Billing = (typeof BILLINGS)[number];

/** "You" in a row means the account itself (the landlord or manager). */
export const YOU = "You";

export type CoverageJob = {
  job: JobKey;
  /** Display name of who goes: "You", a trade contact's name, or free text. */
  who: string;
  /** Set when who is one of the account's trade contacts. */
  trade_contact_id: string | null;
  payer: Payer;
  billing: Billing;
  /** Free text: "Within 2 hours, any hour". */
  response: string;
  note: string;
};

export type CoverageSettings = {
  /** false: the landlord owns and runs the rentals ("You" pays for everything). */
  managed_for_owner: boolean;
  owner_name: string;
  /** Percent of gross monthly rent, e.g. 6 or 6.5 (no fee on a vacant unit). */
  management_fee_pct: number | null;
  /** Percent added to on-site work billed at cost plus. */
  coordination_pct: number;
  /** Spend the manager may approve in an emergency without reaching the owner. */
  emergency_limit_cents: number | null;
  after_hours_fee_cents: number | null;
  business_hours: string;
};

export type Coverage = CoverageSettings & { jobs: CoverageJob[] };

export const DEFAULT_COORDINATION_PCT = 10;
export const DEFAULT_EMERGENCY_LIMIT_CENTS = 150_000;
export const DEFAULT_BUSINESS_HOURS = "8 am to 6 pm on weekdays";

const MANAGED_DEFAULTS: Record<JobKey, Omit<CoverageJob, "job" | "trade_contact_id" | "note">> = {
  coordination: { who: YOU, payer: "manager", billing: "included", response: "Same business day" },
  water: { who: "Plumber", payer: "owner", billing: "cost_plus", response: "Within 2 hours, any hour" },
  heat: { who: "Heating company", payer: "owner", billing: "cost_plus", response: "Within 4 hours, any hour" },
  power: { who: "Electrician", payer: "owner", billing: "cost_plus", response: "Within 4 hours, any hour" },
  locks: { who: "Locksmith", payer: "owner", billing: "cost_plus", response: "Within 2 hours, any hour" },
  gas_fire: { who: "911 first, then you", payer: "owner", billing: "at_cost", response: "Call 911 right away" },
  routine: { who: "Handyman", payer: "owner", billing: "cost_plus", response: "Next scheduled visit, within 7 days" },
  appliances: { who: "Appliance repair", payer: "owner", billing: "cost_plus", response: "Within 3 business days" },
  pests: { who: "Pest control", payer: "owner", billing: "cost_plus", response: "Within 7 days" },
  outdoor: { who: "Grounds contractor", payer: "owner", billing: "cost_plus", response: "On a set schedule" },
  tenant_damage: { who: "Handyman", payer: "tenant", billing: "at_cost", response: "Next scheduled visit" },
};

/** The starting rows. A self-managing landlord starts with "You" on everything. */
export function defaultCoverage(managedForOwner: boolean): Coverage {
  return {
    managed_for_owner: managedForOwner,
    owner_name: "",
    management_fee_pct: null,
    coordination_pct: DEFAULT_COORDINATION_PCT,
    emergency_limit_cents: managedForOwner ? DEFAULT_EMERGENCY_LIMIT_CENTS : null,
    after_hours_fee_cents: null,
    business_hours: DEFAULT_BUSINESS_HOURS,
    jobs: JOB_KEYS.map((job) => {
      const d = MANAGED_DEFAULTS[job];
      if (managedForOwner) return { job, trade_contact_id: null, note: "", ...d };
      return {
        job,
        who: job === "gas_fire" ? "911 first, then you" : YOU,
        trade_contact_id: null,
        payer: job === "tenant_damage" ? "tenant" : job === "coordination" ? "manager" : "owner",
        billing: job === "coordination" ? "included" : "at_cost",
        response: d.response,
        note: "",
      };
    }),
  };
}

// --- Parsing what the database or a form hands us ----------------------------

const MAX_TEXT = 120;
const clean = (v: unknown, max = MAX_TEXT) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function oneOf<T extends string>(list: readonly T[], v: unknown, fallback: T): T {
  return (list as readonly string[]).includes(String(v)) ? (v as T) : fallback;
}

/** A percent box: "6", "6.5%", " 7 " -> number; blank or out of 0..50 -> null. */
export function parsePct(v: unknown): number | null {
  const s = String(v ?? "").replace(/%/g, "").trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 50) return null;
  return Math.round(n * 100) / 100;
}

/** A dollar box: "$1,500", "1500.00" -> cents; blank or negative -> null. */
export function parseDollarsToCents(v: unknown): number | null {
  const s = String(v ?? "").replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return null;
  return Math.round(n * 100);
}

/** Rows read back from jsonb: unknown jobs dropped, every known job present once, in order. */
export function normalizeJobs(raw: unknown, managedForOwner: boolean): CoverageJob[] {
  const byJob = new Map<JobKey, CoverageJob>();
  const fallback = defaultCoverage(managedForOwner).jobs;
  if (Array.isArray(raw)) {
    for (const r of raw) {
      if (!r || typeof r !== "object") continue;
      const o = r as Record<string, unknown>;
      const job = oneOf(JOB_KEYS, o.job, "routine");
      if (o.job !== job || byJob.has(job)) continue;
      const d = fallback.find((f) => f.job === job)!;
      byJob.set(job, {
        job,
        who: clean(o.who) || d.who,
        trade_contact_id: typeof o.trade_contact_id === "string" && o.trade_contact_id ? o.trade_contact_id : null,
        payer: oneOf(PAYERS, o.payer, d.payer),
        billing: oneOf(BILLINGS, o.billing, d.billing),
        response: clean(o.response),
        note: clean(o.note, 200),
      });
    }
  }
  return JOB_KEYS.map((job) => byJob.get(job) ?? fallback.find((f) => f.job === job)!);
}

/** A repair_coverage row (or null) -> a full Coverage, defaults filled. */
export function coverageFromRow(row: Record<string, unknown> | null | undefined): Coverage {
  if (!row) return defaultCoverage(false);
  const managed = row.managed_for_owner === true;
  const pct = (v: unknown) => (v === null || v === undefined || v === "" ? null : parsePct(v));
  const cents = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  return {
    managed_for_owner: managed,
    owner_name: clean(row.owner_name),
    management_fee_pct: pct(row.management_fee_pct),
    coordination_pct: pct(row.coordination_pct) ?? DEFAULT_COORDINATION_PCT,
    emergency_limit_cents: cents(row.emergency_limit_cents),
    after_hours_fee_cents: cents(row.after_hours_fee_cents),
    business_hours: clean(row.business_hours) || DEFAULT_BUSINESS_HOURS,
    jobs: normalizeJobs(row.jobs, managed),
  };
}

/** Which saved row applies: the building's own, else the account's, else none. */
export function pickCoverageRow<T extends { building_key: string | null }>(
  rows: T[],
  buildingKey: string | null,
): T | null {
  if (buildingKey) {
    const own = rows.find((r) => r.building_key === buildingKey);
    if (own) return own;
  }
  return rows.find((r) => r.building_key === null) ?? null;
}

// --- Words ---------------------------------------------------------------------

export function money(cents: number | null): string {
  if (cents === null) return "";
  const dollars = cents / 100;
  return `$${dollars.toLocaleString("en-CA", {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function pctText(n: number | null): string {
  if (n === null) return "";
  return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}%`;
}

export function payerLabel(p: Payer, managed: boolean, ownerName = ""): string {
  if (p === "tenant") return "Tenant";
  if (p === "manager") return managed ? "Manager, in the management fee" : "You";
  return managed ? (ownerName ? `Owner (${ownerName})` : "Owner") : "You";
}

export function billingLabel(b: Billing, c: Pick<CoverageSettings, "coordination_pct" | "managed_for_owner">): string {
  switch (b) {
    case "cost_plus":
      return c.managed_for_owner ? `Invoice cost + ${pctText(c.coordination_pct)}` : "Invoice cost";
    case "at_cost":
      return "Invoice cost";
    case "included":
      return c.managed_for_owner ? "Included in the management fee" : "No charge";
    case "per_call":
      return "Per call-out";
    case "fixed":
      return "Fixed price";
  }
}

/** What the owner is billed for one invoice under a row: cost, or cost plus the coordination fee. */
export function ownerChargeCents(invoiceCents: number, billing: Billing, coordinationPct: number): number {
  if (billing === "cost_plus") return Math.round(invoiceCents * (1 + coordinationPct / 100));
  if (billing === "included") return 0;
  return invoiceCents;
}

/** The worked example under the table: "A $1,000 repair is billed as $1,100 ($1,000 + 10%)." */
export function costPlusExample(coordinationPct: number): string {
  const total = ownerChargeCents(100_000, "cost_plus", coordinationPct);
  return `A $1,000 repair invoice is billed to the owner as ${money(total)} ($1,000 + ${pctText(coordinationPct)}).`;
}

/** Who goes, as a tenant reads it: "You" becomes the account's name. */
export function whoForTenant(who: string, orgName: string): string {
  const w = who.trim();
  if (!w || w === YOU) return orgName;
  return w.replace(/\bthen you\b/i, `then ${orgName}`);
}

/** The rows a tenant sees: no coordination row, no money, "You" named. */
export function tenantRows(
  jobs: Pick<CoverageJob, "job" | "who" | "response">[],
  orgName: string,
): { label: string; who: string; when: string; emergency: boolean }[] {
  return jobs
    .filter((j) => (JOB_KEYS as readonly string[]).includes(j.job) && !TENANT_HIDDEN_JOBS.has(j.job))
    .map((j) => ({
      label: JOB_LABELS[j.job],
      who: whoForTenant(j.who, orgName),
      when: (j.response ?? "").trim(),
      emergency: EMERGENCY_JOBS.has(j.job),
    }));
}

/** The settings lines the owner reads above the table. Blank settings are left out. */
export function ownerTermsLines(c: CoverageSettings): string[] {
  if (!c.managed_for_owner) return [];
  const out: string[] = [];
  if (c.management_fee_pct !== null)
    out.push(`Management fee: ${pctText(c.management_fee_pct)} of gross monthly rent.`);
  out.push(`On-site work billed at invoice cost + ${pctText(c.coordination_pct)} coordination.`);
  if (c.emergency_limit_cents !== null)
    out.push(
      `Emergencies: the manager may approve up to ${money(c.emergency_limit_cents)} per emergency without reaching the owner, and reports it the same day.`,
    );
  if (c.after_hours_fee_cents !== null)
    out.push(`After-hours call-out (outside ${c.business_hours}): ${money(c.after_hours_fee_cents)} each.`);
  return out;
}
