// ============================================================================
// S878e (PLAN-S878-FABLE-INDISPENSABLE item 3): "Download everything". One zip
// with the account's rentals, tenancies, tenants and rent received as CSV
// files any spreadsheet opens. The exit door is what lets a landlord trust
// the entry. Pure: rows in, files out. The route reads the rows (RLS scoped).
// Tested in scripts/test-s878e-rent-roll-export.ts.
// ============================================================================

import type { ZipEntry } from "@/lib/zip";

export type ExportProperty = {
  id: string;
  address: string | null;
  status: string | null;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
  archived_at: string | null;
};
export type ExportTenancy = {
  id: string;
  property_id: string | null;
  status: string | null;
  start_date: string | null;
  end_date: string | null;
  rent_cents: number | null;
  deposit_cents: number | null;
  last_rent_increase_date: string | null;
};
export type ExportTenant = {
  tenancy_id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean | null;
};
export type ExportPayment = {
  tenancy_id: string;
  paid_on: string | null;
  period_month: string | null;
  amount_cents: number | null;
  method: string | null;
  source: string | null;
  reference: string | null;
  note: string | null;
};

/** One CSV cell: quoted when it holds a comma, quote or line break. Pure. */
export function cell(v: string | number | boolean | null | undefined): string {
  if (v == null) return "";
  const s = String(v);
  // A leading = + - @ would run as a formula in a spreadsheet: prefix a quote.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function dollars(cents: number | null | undefined): string {
  return cents == null ? "" : (cents / 100).toFixed(2);
}

function csv(header: string[], rows: (string | number | boolean | null | undefined)[][]): string {
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function buildExportEntries(input: {
  orgName: string;
  todayIso: string;
  properties: ExportProperty[];
  tenancies: ExportTenancy[];
  tenants: ExportTenant[];
  payments: ExportPayment[];
}): ZipEntry[] {
  const addr = new Map(input.properties.map((p) => [p.id, p.address ?? ""]));
  const tenancyAddr = new Map(input.tenancies.map((t) => [t.id, t.property_id ? (addr.get(t.property_id) ?? "") : ""]));
  const tenancyStart = new Map(input.tenancies.map((t) => [t.id, t.start_date ?? ""]));

  const rentals = csv(
    ["Address", "Status", "Rent", "Beds", "Baths", "Archived"],
    input.properties.map((p) => [p.address, p.status, dollars(p.rent_cents), p.beds, p.baths, p.archived_at ? p.archived_at.slice(0, 10) : ""]),
  );
  const tenancies = csv(
    ["Address", "Status", "Lease start", "Lease end", "Rent", "Deposit", "Last increase"],
    input.tenancies.map((t) => [
      t.property_id ? addr.get(t.property_id) : "",
      t.status,
      t.start_date,
      t.end_date,
      dollars(t.rent_cents),
      dollars(t.deposit_cents),
      t.last_rent_increase_date,
    ]),
  );
  const tenants = csv(
    ["Address", "Lease start", "Name", "Email", "Phone", "Main tenant"],
    input.tenants.map((x) => [tenancyAddr.get(x.tenancy_id), tenancyStart.get(x.tenancy_id), x.name, x.email, x.phone, x.is_primary ? "yes" : ""]),
  );
  const payments = csv(
    ["Address", "Paid on", "For month", "Amount", "Method", "Recorded by", "Reference", "Note"],
    input.payments.map((p) => [
      tenancyAddr.get(p.tenancy_id),
      p.paid_on,
      p.period_month ? p.period_month.slice(0, 7) : "",
      dollars(p.amount_cents),
      p.method,
      p.source,
      p.reference,
      p.note,
    ]),
  );
  // Same columns the rent-roll paste reads, so the file can come straight back in.
  const rentRoll = csv(
    ["Address", "Rent", "Beds", "Baths", "Tenant", "Email", "Phone", "Lease from", "Lease to", "Last increase", "Deposit"],
    input.properties
      .filter((p) => !p.archived_at)
      .map((p) => {
        const t = input.tenancies.find((x) => x.property_id === p.id && (x.status === "active" || x.status === "upcoming"));
        const main = t ? input.tenants.find((x) => x.tenancy_id === t.id && x.is_primary) ?? input.tenants.find((x) => x.tenancy_id === t.id) : undefined;
        return [
          p.address,
          dollars(t?.rent_cents ?? p.rent_cents),
          p.beds,
          p.baths,
          main?.name,
          main?.email,
          main?.phone,
          t?.start_date,
          t?.end_date,
          t?.last_rent_increase_date,
          dollars(t?.deposit_cents),
        ];
      }),
  );
  const readme = [
    `Everything in ${input.orgName}, downloaded from Vacantless on ${input.todayIso}.`,
    "",
    "rent-roll.csv: one row per rental with its current tenant. Paste it into Rentals > Add several rentals to bring it back.",
    "rentals.csv: every rental, archived ones included.",
    "tenancies.csv: every tenancy, past and present.",
    "tenants.csv: the people on each tenancy.",
    "rent-received.csv: every rent payment recorded, by hand, from the bank or by bank debit.",
    "",
    "Amounts are in Canadian dollars. Dates are year-month-day.",
  ].join("\r\n");

  return [
    { name: "README.txt", data: readme },
    { name: "rent-roll.csv", data: rentRoll },
    { name: "rentals.csv", data: rentals },
    { name: "tenancies.csv", data: tenancies },
    { name: "tenants.csv", data: tenants },
    { name: "rent-received.csv", data: payments },
  ];
}
