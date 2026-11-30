import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyTwilioSignature } from "@/lib/sms";
import { CONNECT_TWIML, HANGUP_TWIML, pressedOne } from "@/lib/emergency-calls";
import { formParams, recordPressedOne, voiceUrls } from "@/lib/emergency-calls-server";

// S853c: the answering person pressed a key. 1: recorded on this phone leg
// (emergency_call_accepts) and the call connects. Anything else: hang up.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function twiml(body: string, status = 200) {
  return new NextResponse(body, { status, headers: { "content-type": "text/xml; charset=utf-8" } });
}

export async function POST(req: NextRequest) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const params = await formParams(req);
  if (!token || !params) return twiml(HANGUP_TWIML, 400);
  const { signed } = voiceUrls(req, "/screen/accept");
  if (!verifyTwilioSignature(token, signed, params, req.headers.get("x-twilio-signature"))) {
    return twiml(HANGUP_TWIML, 403);
  }
  if (!pressedOne(params.Digits)) return twiml(HANGUP_TWIML);
  const admin = createAdminClient();
  if (admin) await recordPressedOne(admin, params.CallSid ?? "", null).catch(() => null);
  return twiml(CONNECT_TWIML);
}
