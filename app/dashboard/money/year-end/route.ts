import { NextRequest, NextResponse } from "next/server";
import { canUseBooks } from "@/lib/billing";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { currentUserCan } from "@/lib/membership";
import { expenseToCostRow, type ExpenseRow } from "@/lib/expenses";
import type { PropertyRef, RentRow } from "@/lib/statements";
import type { WorkOrderCostRow } from "@/lib/work-orders";
import { buildT776Statement, t776ToCsv } from "@/lib/t776";
import { loadGuidelineLookup } from "@/lib/guideline-server";
import { buildYearEndPack, defaultPackYear, type PackPayment, type PackTenancy } from "@/lib/year-end-pack";
import { buildZip } from "@/lib/zip";
import { postLeaseRouteWalled } from "@/lib/post-lease-surface";

export const dynamic = "force-dynamic";

// S878g: the year-end pack (lib/year-end-pack). Reads rows through the
// signed-in session (RLS scoped) and returns one zip. Writes nothing.
// ?year=YYYY, default last year until March, then this year.

function torontoToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
}

export async function GET(req: NextRequest) {
  if (await postLeaseRouteWalled()) return new Response("Not found", { status: 404 });
  const org = await getCurrentOrg();
  if (!org) return NextResponse.redirect(new URL("/login", req.url));
  if (!(await currentUserCan("view_reports"))) {
    return new NextResponse("Ask the account owner for this download.", { status: 403 });
  }
  const today = torontoToday();
  const raw = req.nextUrl.searchParams.get("year");
  const year = raw && /^\d{4}$/.test(raw) && Number(raw) >= 2000 && Number(raw) <= 2200 ? Number(raw) : defaultPackYear(today);
  const books = canUseBooks(org);

  const supabase = createClient();
  const [ten, pay, guideline] = await Promise.all([
    supabase
      .from("tenancies")
      .select("id, start_date, end_date, rent_cents, deposit_cents, property:properties(address), tenants(name, is_primary)")
      .eq("organization_id", org.id)
      .limit(10000),
    supabase
      .from("rent_payments")
      .select("tenancy_id, amount_cents, method, paid_on, period_month, reference, note")
      .eq("organization_id", org.id)
      .gte("paid_on", `${year}-01-01`)
      .lte("paid_on", `${year}-12-31`)
      .limit(50000),
    loadGuidelineLookup(supabase),
  ]);
  if (ten.error || pay.error) return new NextResponse("The download could not be made. Try again in a minute.", { status: 500 });

  type TenRow = {
    id: string;
    start_date: string | null;
    end_date: string | null;
    rent_cents: number | null;
    deposit_cents: number | null;
    property: { address: string | null } | null;
    tenants: { name: string | null; is_primary: boolean }[] | null;
  };
  const tenancies: PackTenancy[] = ((ten.data ?? []) as unknown as TenRow[]).map((t) => ({
    id: t.id,
    address: t.property?.address ?? null,
    start_date: t.start_date,
    end_date: t.end_date,
    rent_cents: t.rent_cents,
    deposit_cents: t.deposit_cents,
    tenantNames: (t.tenants ?? [])
      .slice()
      .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
      .map((x) => (x.name ?? "").trim())
      .filter(Boolean),
  }));

  let t776Csv: string | null = null;
  if (books) {
    const [{ data: rentData }, { data: woData }, { data: expData }, { data: propData }] = await Promise.all([
      supabase.from("rent_payments").select("amount_cents, paid_on, tenancy:tenancies(property_id)")
        .eq("organization_id", org.id),
      supabase
        .from("work_orders")
        .select("property_id, building_key, category, status, cost_cents, completed_on, tenancy:tenancies(property_id)")
        .eq("organization_id", org.id),
      supabase.from("expenses").select("property_id, building_key, category, amount_cents, incurred_on")
        .eq("organization_id", org.id),
      supabase.from("properties").select("id, address, building_key")
        .eq("organization_id", org.id).order("address", { ascending: true }),
    ]);
    const properties = ((propData ?? []) as { id: string; address: string; building_key: string | null }[]).map((p) => ({
      id: p.id,
      address: p.address,
      buildingKey: p.building_key,
    })) as PropertyRef[];
    const rentRows: RentRow[] = ((rentData ?? []) as unknown as { amount_cents: number; paid_on: string | null; tenancy: { property_id: string | null } | null }[]).map(
      (r) => ({ amount_cents: r.amount_cents, paid_on: r.paid_on, property_id: r.tenancy?.property_id ?? null }),
    );
    const woRows: WorkOrderCostRow[] = (
      (woData ?? []) as unknown as (Omit<WorkOrderCostRow, "property_id"> & { property_id: string | null; tenancy: { property_id: string | null } | null })[]
    ).map((w) => ({
      property_id: w.property_id ?? w.tenancy?.property_id ?? null,
      building_key: w.building_key,
      category: w.category,
      status: w.status,
      cost_cents: w.cost_cents,
      completed_on: w.completed_on,
    }));
    const expenseRows = ((expData ?? []) as unknown as ExpenseRow[]).map((e) => expenseToCostRow(e));
    t776Csv = t776ToCsv(buildT776Statement(rentRows, [...woRows, ...expenseRows], properties, year));
  }

  const pack = buildYearEndPack({
    year,
    generatedAtIso: new Date().toISOString(),
    landlord: {
      name: org.name ?? "Your account",
      phone: org.public_contact_phone ?? null,
      email: org.public_contact_email ?? null,
      logoUrl: org.logo_url ?? null,
      brandColor: org.brand_color ?? null,
    },
    tenancies,
    payments: (pay.data ?? []) as PackPayment[],
    guideline,
    t776Csv,
  });
  const zip = buildZip(pack.entries, today);
  return new NextResponse(Buffer.from(zip), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="year-end-${year}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
