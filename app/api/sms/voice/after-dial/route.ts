import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyTwilioSignature } from "@/lib/sms";
import { logInboundCall } from "@/lib/sms-inbound";
import { orgForTextingNumber } from "@/lib/org-sms-numbers";
import {
  HANGUP_TWIML,
  MISSED_TWIML,
  callTaken,
  missedCallText,
  nextAfterRing,
  ringTwiml,
  voiceUrl,
} from "@/lib/emergency-calls";
import {
  alertMissedCall,
  emergencyRingTarget,
  formParams,
  pressedOneOn,
  tenantCallerLabel,
  voiceUrls,
} from "@/lib/emergency-calls-server";

// S853b/S853c: Twilio comes here when a ring for an emergency call ends.
// Taken (completed AND pressed 1): hang up. Not taken on the first phone and a
// backup is set: ring the backup. Otherwise: the caller hears to text instead,
// the call is logged on a renter's record as before, every phone that rang gets
// a text, and the account's owners and admins get an email.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function twiml(body: string, status = 200) {
  return new NextResponse(body, { status, headers: { "content-type": "text/xml; charset=utf-8" } });
}

export async function POST(req: NextRequest) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const params = await formParams(req);
  if (!token || !params) return twiml(MISSED_TWIML);
  const { base, signed } = voiceUrls(req, "/after-dial");
  if (!verifyTwilioSignature(token, signed, params, req.headers.get("x-twilio-signature"))) {
    return twiml(HANGUP_TWIML, 403);
  }

  const admin = createAdminClient();
  if (!admin) return twiml(MISSED_TWIML);
  const pressed = await pressedOneOn(admin, params.DialCallSid);
  const taken = callTaken({ dialStatus: params.DialCallStatus, pressed });
  if (taken) return twiml(HANGUP_TWIML);

  const q = new URL(req.url).searchParams;
  const step = Number(q.get("step") || "1");
  const line = q.get("line") || "";
  const orgId = await orgForTextingNumber(admin, params.To ?? "");
  if (!orgId) return twiml(MISSED_TWIML);
  const ring = await emergencyRingTarget(admin, orgId, params.To ?? null);
  if (!ring) return twiml(MISSED_TWIML);

  const next = nextAfterRing({ taken, step, backup: ring.backup, primary: ring.target });
  if (next.kind === "ring_backup" && ring.backup) {
    return twiml(
      ringTwiml({
        target: ring.backup,
        callerId: params.From || null,
        afterUrl: voiceUrl(base, "/after-dial", { step: "2", line }),
        screenUrl: voiceUrl(base, "/screen", { line }),
        sayConnecting: false,
      }),
    );
  }

  await logInboundCall(admin, { from: params.From ?? "", answered: false, voicemail: false, ownerOrgId: orgId });
  if (params.From) {
    const who = await tenantCallerLabel(admin, orgId, params.From);
    const phones = [ring.target, ...(ring.backup && step >= 2 ? [ring.backup] : [])];
    await alertMissedCall(admin, { orgId, phones, text: missedCallText({ orgName: ring.orgName, from: params.From, who }) });
  }
  return twiml(MISSED_TWIML);
}
