import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runPropertyFactsSweep } from "@/lib/property-facts-server";
import { propertyMemoryAiOn, readStoredTexts } from "@/lib/fact-extract-server";

// S881m: property memory. Rewrites the rule-read facts for every account from
// what the account already holds (lib/property-facts). No email, no AI call.
// Safe to run twice: rows are keyed, and a second run changes nothing.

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
  // S881s: the AI read of stored text runs only when PROPERTY_MEMORY_AI=on.
  const summary = await runPropertyFactsSweep(admin, propertyMemoryAiOn() ? (orgId, budget) => readStoredTexts(admin, orgId, budget) : undefined);
  console.log("[property-facts]", JSON.stringify(summary));
  return NextResponse.json(summary, { status: 200 });
}
