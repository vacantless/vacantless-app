import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { currentUserCan } from "@/lib/membership";
import { fillOfficialN4, N4_TEMPLATE_VERSION } from "@/lib/n4-official-pdf";
import { snapshotToN4Fill, n4SnapshotReady, n4SnapshotOnCurrentForm, type N4Snapshot } from "@/lib/n4-snapshot";
import { postLeaseRouteWalled } from "@/lib/post-lease-surface";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

// Operator download of the official Form N4 PDF to review + serve themselves —
// the prepare-first path (design section 4): the operator gets the real
// Board-approved form BEFORE recording service, prints it, and serves the tenant.
// Guarded on manage_tenancies; RLS scopes the notice read to the caller's org.
// Filled from the IMMUTABLE snapshot frozen at prepare time. Works for a draft or
// served notice (the operator needs the PDF in hand to serve). ?notice=<id>.

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  // S712i: leasing-only wall.
  if (await postLeaseRouteWalled()) return new Response("Not found", { status: 404 });
  if (!(await currentUserCan("manage_tenancies"))) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const noticeId = req.nextUrl.searchParams.get("notice") ?? "";
  if (!noticeId) return new NextResponse("Not found", { status: 404 });

  const supabase = createClient();
  const { data } = await supabase
    .from("notices")
    .select("id, type, tenancy_id, snapshot")
    .eq("id", noticeId)
    .eq("tenancy_id", params.id)
    .maybeSingle();

  const row = data as {
    type: string | null;
    tenancy_id: string | null;
    snapshot: N4Snapshot | null;
  } | null;
  const snap = row?.snapshot ?? null;
  if (!row || row.type !== "N4" || !snap || !n4SnapshotReady(snap)) {
    return new NextResponse("Not found", { status: 404 });
  }

  // S884k: a notice prepared on an earlier Board form keeps its own form. It is
  // never filled again onto a form that did not exist on its day.
  if (!n4SnapshotOnCurrentForm(snap, N4_TEMPLATE_VERSION)) {
    return new NextResponse(
      "This notice is on the Board's earlier N4. Vacantless does not fill it again on the newer form. The copy that was served is the record.",
      { status: 409, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }

  const bytes = await fillOfficialN4(snapshotToN4Fill(snap));
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition":
        'inline; filename="Form-N4-Notice-to-End-Tenancy-Non-payment.pdf"',
      "Cache-Control": "no-store",
    },
  });
}
