import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendSms, verifyTwilioSignature } from "@/lib/sms";
import { logInboundCall } from "@/lib/sms-inbound";
import { orgForTextingNumber } from "@/lib/org-sms-numbers";
import { HANGUP_TWIML, MISSED_TWIML, dialAnswered, missedCallText } from "@/lib/emergency-calls";
import { emergencyRingTarget, tenantCallerLabel } from "@/lib/emergency-calls-server";

// S853b: Twilio comes here when a call that rang the emergency phone ends
// (the <Dial action> from app/api/sms/voice). Answered: hang up. Not answered:
// the caller hears to text instead, the call is logged on a renter's record as
// before, and the emergency phone gets a text with who called.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function twiml(body: string, status = 200) {
  return new NextResponse(body, { status, headers: { "content-type": "text/xml; charset=utf-8" } });
}

export async function POST(req: NextRequest) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token) return twiml(MISSED_TWIML);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return twiml(HANGUP_TWIML, 400);
  }
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) params[k] = typeof v === "string" ? v : "";

  const proto = req.headers.get("x-forwarded-proto") ?? "https";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const url = process.env.TWILIO_VOICE_URL
    ? `${process.env.TWILIO_VOICE_URL.replace(/\/+$/, "")}/after-dial`
    : `${proto}://${host}${new URL(req.url).pathname}`;
  if (!verifyTwilioSignature(token, url, params, req.headers.get("x-twilio-signature"))) {
    return twiml(HANGUP_TWIML, 403);
  }

  if (dialAnswered(params.DialCallStatus)) return twiml(HANGUP_TWIML);

  const admin = createAdminClient();
  if (!admin) return twiml(MISSED_TWIML);
  const orgId = await orgForTextingNumber(admin, params.To ?? "");
  if (orgId) {
    await logInboundCall(admin, { from: params.From ?? "", answered: false, voicemail: false, ownerOrgId: orgId });
    const ring = await emergencyRingTarget(admin, orgId, params.To ?? null);
    if (ring && params.From) {
      const who = await tenantCallerLabel(admin, orgId, params.From);
      await sendSms({
        to: ring.target,
        body: missedCallText({ orgName: ring.orgName, from: params.From, who }),
        organizationId: orgId,
      }).catch(() => null);
    }
  }
  return twiml(MISSED_TWIML);
}
