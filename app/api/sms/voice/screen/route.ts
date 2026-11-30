import { NextResponse, type NextRequest } from "next/server";
import { verifyTwilioSignature } from "@/lib/sms";
import { HANGUP_TWIML, screenTwiml, voiceUrl } from "@/lib/emergency-calls";
import { formParams, voiceUrls } from "@/lib/emergency-calls-server";

// S853c: the person whose phone rang for an emergency call hears who it is and
// presses 1 to take it (lib/emergency-calls). No 1: this leg hangs up, so a
// phone's voicemail never counts as taken.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function twiml(body: string, status = 200) {
  return new NextResponse(body, { status, headers: { "content-type": "text/xml; charset=utf-8" } });
}

export async function POST(req: NextRequest) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const params = await formParams(req);
  if (!token || !params) return twiml(HANGUP_TWIML, 400);
  const { base, signed } = voiceUrls(req, "/screen");
  if (!verifyTwilioSignature(token, signed, params, req.headers.get("x-twilio-signature"))) {
    return twiml(HANGUP_TWIML, 403);
  }
  const line = new URL(req.url).searchParams.get("line") || "Emergency line. Press 1 to take the call.";
  return twiml(screenTwiml({ line: line.slice(0, 300), acceptUrl: voiceUrl(base, "/screen/accept") }));
}
