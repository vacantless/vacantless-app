import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runLateRentSweep } from "@/lib/late-rent-server";

// S882d: late rent monitoring (lib/late-rent). Tells the LANDLORD when rent is
// not recorded in full: one message per account per day, one notice per lease,
// month and stage. Never writes to a tenant. Never starts or changes a payment.
// Safe to run every 15 minutes, twice at once, or after a restart: each notice
// is claimed in late_rent_notices before it is sent (lib/late-rent-server).
// Needs migration 0378 (applied 2026-12-22). Registered in lib/cron-sweeps as an
// hourly sweep. Off for every account until the account turns the message on.
//
// Auth: CRON_SECRET in the Authorization header only. ?org=<id> limits the run
// to one account.

export const maxDuration = 60;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, reason: "service_role_not_configured" }, { status: 200 });
  }
  const summary = await runLateRentSweep(admin, undefined, req.nextUrl.searchParams.get("org"));
  console.log("[late-rent]", JSON.stringify(summary));
  return NextResponse.json(summary, { status: 200 });
}
