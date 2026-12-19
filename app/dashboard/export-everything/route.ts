import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { currentUserCan } from "@/lib/membership";
import { buildZip } from "@/lib/zip";
import {
  buildExportEntries,
  type ExportPayment,
  type ExportProperty,
  type ExportTenancy,
  type ExportTenant,
} from "@/lib/export-everything";

export const dynamic = "force-dynamic";

// S878e: "Download everything" (lib/export-everything). Reads the account's
// rows through the signed-in session (RLS scoped) and returns one zip.
// Nothing is written anywhere.
export async function GET() {
  const org = await getCurrentOrg();
  if (!org) return NextResponse.redirect(new URL("/onboarding", process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com"));
  if (!(await currentUserCan("view_reports"))) {
    return new NextResponse("Ask the account owner for this download.", { status: 403 });
  }
  const supabase = createClient();
  const [p, t, x, pay] = await Promise.all([
    supabase
      .from("properties")
      .select("id, address, status, rent_cents, beds, baths, archived_at")
      .eq("organization_id", org.id)
      .order("address")
      .limit(5000),
    supabase
      .from("tenancies")
      .select("id, property_id, status, start_date, end_date, rent_cents, deposit_cents, last_rent_increase_date")
      .eq("organization_id", org.id)
      .order("start_date", { ascending: false })
      .limit(10000),
    supabase.from("tenants").select("tenancy_id, name, email, phone, is_primary").eq("organization_id", org.id).limit(20000),
    supabase
      .from("rent_payments")
      .select("tenancy_id, paid_on, period_month, amount_cents, method, source, reference, note")
      .eq("organization_id", org.id)
      .order("paid_on", { ascending: false })
      .limit(50000),
  ]);
  const err = p.error ?? t.error ?? x.error ?? pay.error;
  if (err) return new NextResponse("The download could not be made. Try again in a minute.", { status: 500 });

  const todayIso = new Date().toISOString().slice(0, 10);
  const entries = buildExportEntries({
    orgName: org.name ?? "Your account",
    todayIso,
    properties: (p.data ?? []) as ExportProperty[],
    tenancies: (t.data ?? []) as ExportTenancy[],
    tenants: (x.data ?? []) as ExportTenant[],
    payments: (pay.data ?? []) as ExportPayment[],
  });
  const zip = buildZip(entries, todayIso);
  const slug = (org.name ?? "vacantless").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "vacantless";
  return new NextResponse(Buffer.from(zip), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${slug}-everything-${todayIso}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
