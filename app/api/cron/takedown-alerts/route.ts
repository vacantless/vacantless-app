import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runTakedownAlerts, runTakedownRetryWake } from "@/lib/takedown-alerts-server";

// S846e: a robot takedown that failed for good, or that no robot picked up,
// emails the landlord once (lib/takedown-alerts). Safe to run twice: the
// stamp landlord_notified_at is the "once".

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
  // S847a: first wake the robot for any takedown retry that came due.
  const retryWake = await runTakedownRetryWake(admin);
  const summary = await runTakedownAlerts(admin);
  console.log("[takedown-alerts]", JSON.stringify({ ...summary, retryWake }));
  return NextResponse.json({ ...summary, retryWake }, { status: 200 });
}
