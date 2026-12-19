// ============================================================================
// S878g (PLAN-S878-FABLE-INDISPENSABLE item 5): one year-end download.
// For a calendar year: the T776 sheet for the accountant (plans with books),
// every tenant's rent receipt (they need it for the Ontario Trillium Benefit;
// the RTA says a landlord gives one free on request), the deposit interest
// owed on each last month's rent deposit, and all rent received. Pure; the
// route only reads rows. Tested in scripts/test-s878g-year-end-pack.ts.
// ============================================================================
import type { ZipEntry } from "./zip";
import { cell, dollars } from "./export-everything";
import { DEPOSIT_SKIP_WORDS, depositInterestFor } from "./deposit-interest";
import { buildRentReceiptModel, paymentsInYear, renderRentReceiptHtml, type RentReceiptPayment } from "./rent-receipt";

export type PackTenancy = {
  id: string;
  address: string | null;
  start_date: string | null;
  end_date: string | null;
  rent_cents: number | null;
  deposit_cents: number | null;
  tenantNames: string[];
};

export type PackPayment = RentReceiptPayment & { tenancy_id: string };

export type PackLandlord = {
  name: string;
  phone: string | null;
  email: string | null;
  logoUrl: string | null;
  brandColor: string | null;
};

/** Until the end of March the pack is for last year (tax season), then this year. */
export function defaultPackYear(todayIso: string): number {
  const y = Number(todayIso.slice(0, 4));
  return Number(todayIso.slice(5, 7)) <= 3 ? y - 1 : y;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "rental";
}

export function buildYearEndPack(input: {
  year: number;
  generatedAtIso: string;
  landlord: PackLandlord;
  tenancies: readonly PackTenancy[];
  payments: readonly PackPayment[];
  guideline: (year: number) => number | null;
  /** The T776 CSV, or null when the plan does not include books. */
  t776Csv: string | null;
}): { entries: ZipEntry[]; receipts: number; depositLines: number; rentCents: number } {
  const { year } = input;
  const entries: ZipEntry[] = [];
  const byTenancy = new Map<string, PackPayment[]>();
  for (const p of input.payments) {
    const list = byTenancy.get(p.tenancy_id) ?? [];
    list.push(p);
    byTenancy.set(p.tenancy_id, list);
  }

  // Receipts: one per lease that paid rent this year.
  const used = new Set<string>();
  let receipts = 0;
  let rentCents = 0;
  const rentLines = ["Rental,Tenants,Paid on,For month,Amount,How paid,Reference,Note"];
  for (const t of [...input.tenancies].sort((a, b) => (a.address ?? "").localeCompare(b.address ?? ""))) {
    const paid = paymentsInYear([...(byTenancy.get(t.id) ?? [])].sort((a, b) => a.paid_on.localeCompare(b.paid_on)), year);
    if (paid.length === 0) continue;
    for (const p of paid) {
      rentCents += p.amount_cents;
      rentLines.push(
        [t.address, t.tenantNames.join(" & "), p.paid_on, p.period_month?.slice(0, 7) ?? "", dollars(p.amount_cents), p.method, p.reference, p.note]
          .map(cell)
          .join(","),
      );
    }
    const model = buildRentReceiptModel({
      landlordName: input.landlord.name,
      landlordPhone: input.landlord.phone,
      landlordEmail: input.landlord.email,
      landlordLogoUrl: input.landlord.logoUrl,
      brandColor: input.landlord.brandColor,
      tenantNames: t.tenantNames,
      rentalUnitAddress: t.address,
      year,
      payments: paid,
      generatedAtIso: input.generatedAtIso,
    });
    let name = `rent-receipts/${slug(`${t.address ?? "rental"} ${t.tenantNames[0] ?? ""}`)}.html`;
    for (let n = 2; used.has(name); n++) name = `rent-receipts/${slug(`${t.address ?? "rental"} ${t.tenantNames[0] ?? ""}`)}-${n}.html`;
    used.add(name);
    entries.push({ name, data: renderRentReceiptHtml(model) });
    receipts++;
  }

  // Deposit interest: every lease with a deposit, due or not, with the reason.
  let depositLines = 0;
  const dep = ["Rental,Tenants,Due on,Deposit,Guideline %,Interest,Kept to top up deposit,Pay or credit tenant,Note"];
  for (const t of [...input.tenancies].sort((a, b) => (a.address ?? "").localeCompare(b.address ?? ""))) {
    const line = depositInterestFor(
      { tenancyId: t.id, startDate: t.start_date, endDate: t.end_date, rentCents: t.rent_cents, depositCents: t.deposit_cents },
      year,
      input.guideline,
    );
    if (line.kind === "skip" && line.reason === "no_deposit") continue;
    if (line.kind === "due") {
      depositLines++;
      dep.push(
        [t.address, t.tenantNames.join(" & "), line.dueOn, dollars(line.depositCents), line.percent, dollars(line.interestCents), dollars(line.topUpCents), dollars(line.payCents), ""]
          .map(cell)
          .join(","),
      );
    } else {
      dep.push([t.address, t.tenantNames.join(" & "), line.dueOn ?? "", dollars(t.deposit_cents), "", "", "", "", DEPOSIT_SKIP_WORDS[line.reason]].map(cell).join(","));
    }
  }

  const readme = [
    `Year-end pack for ${input.landlord.name}, ${year}`,
    `Made ${input.generatedAtIso.slice(0, 10)} by Vacantless.`,
    "",
    "What is inside:",
    input.t776Csv
      ? "- t776.csv: income and expenses by T776 line, for your accountant or your tax software."
      : "- No T776 sheet: it comes with the Landlord plan and up.",
    `- rent-receipts: one receipt for each tenant who paid rent in ${year} (${receipts}). Open one, check it, then print or save as PDF and give it to the tenant. Tenants use it for the Ontario Trillium Benefit, and you must give one free if asked.`,
    "- deposit-interest.csv: interest owed this year on each last month's rent deposit, at Ontario's rent increase guideline. You may keep part of it to bring the deposit up to the current rent; the rest goes to the tenant, paid or taken off a month's rent.",
    "- rent-received.csv: every rent payment recorded this year.",
    "",
    "Only what is recorded in Vacantless is counted. Check the numbers before you file.",
  ].join("\n");

  entries.unshift({ name: "README.txt", data: readme });
  if (input.t776Csv) entries.push({ name: "t776.csv", data: input.t776Csv });
  entries.push({ name: "deposit-interest.csv", data: dep.join("\r\n") + "\r\n" });
  entries.push({ name: "rent-received.csv", data: rentLines.join("\r\n") + "\r\n" });
  return { entries, receipts, depositLines, rentCents };
}
