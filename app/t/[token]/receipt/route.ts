import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildRentReceiptModel, renderRentReceiptHtml, type RentReceiptPayment } from "@/lib/rent-receipt";
import { resolveTenantPage } from "@/lib/tenant-page-server";

export const dynamic = "force-dynamic";

// S878i: the tenant's own yearly rent receipt from their tenant page. Same
// receipt the landlord prints (lib/rent-receipt), read for the one lease the
// token matches. ?year=YYYY.
export async function GET(req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const admin = createAdminClient();
  if (!admin) return new NextResponse("Not found", { status: 404 });
  const lease = await resolveTenantPage(admin, token);
  if (!lease) return new NextResponse("Not found", { status: 404 });
  const raw = req.nextUrl.searchParams.get("year") ?? "";
  if (!/^\d{4}$/.test(raw)) return new NextResponse("Pick a year", { status: 400 });
  const year = Number(raw);
  const { data } = await admin
    .from("rent_payments")
    .select("amount_cents, method, paid_on, period_month, reference, note")
    .eq("tenancy_id", lease.id)
    .gte("paid_on", `${year}-01-01`)
    .lte("paid_on", `${year}-12-31`)
    .order("paid_on", { ascending: true });
  // The landlord's own notes stay with the landlord.
  const payments = ((data ?? []) as RentReceiptPayment[]).map((p) => ({ ...p, note: null }));
  const model = buildRentReceiptModel({
    landlordName: lease.org.name,
    landlordPhone: lease.org.public_contact_phone,
    landlordEmail: lease.org.public_contact_email,
    landlordLogoUrl: lease.org.logo_url,
    brandColor: lease.org.brand_color,
    tenantNames: lease.tenantNames,
    rentalUnitAddress: lease.address,
    year,
    payments,
    generatedAtIso: new Date().toISOString(),
  });
  return new NextResponse(renderRentReceiptHtml(model), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
