// S853b: calls to a texting number ring the emergency phone when the account
// turns it on (lib/emergency-calls.ts, 0339, app/api/sms/voice + after-dial).
// Run: npx tsx scripts/test-emergency-calls.ts
import { readFileSync } from "node:fs";
import {
  MISSED_TWIML,
  RING_SECONDS,
  afterDialUrl,
  dialAnswered,
  missedCallText,
  ringTwiml,
} from "../lib/emergency-calls";
import { emergencyTextTarget } from "../lib/tenant-emergency";
import { normalizePhoneE164 } from "../lib/sms";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`FAIL ${name}`, extra ?? "");
  }
}

const t = ringTwiml({ target: "+14165550100", callerId: "+16475550123", afterUrl: "https://app.vacantless.com/api/sms/voice/after-dial" });
ok("rings the target", t.includes(">+14165550100</Dial>"), t);
ok("shows the caller's number", t.includes('callerId="+16475550123"'));
ok("rings for a set time", t.includes(`timeout="${RING_SECONDS}"`));
ok("comes back to after-dial", t.includes('action="https://app.vacantless.com/api/sms/voice/after-dial"'));
ok("says 911 for gas or fire", t.includes("9 1 1"));
ok("no callerId when unknown", !ringTwiml({ target: "+14165550100", callerId: null, afterUrl: "x" }).includes("callerId"));
ok("escapes XML", ringTwiml({ target: "+1&<", callerId: null, afterUrl: "a&b" }).includes("+1&amp;&lt;") );
ok("missed call says text instead and 911", MISSED_TWIML.includes("text this number") && MISSED_TWIML.includes("9 1 1"));
ok("only completed is answered", dialAnswered("completed") && !dialAnswered("no-answer") && !dialAnswered("busy") && !dialAnswered("failed") && !dialAnswered(null));
ok("after-dial url", afterDialUrl("https://app.vacantless.com/api/sms/voice/") === "https://app.vacantless.com/api/sms/voice/after-dial");
const m = missedCallText({ orgName: "Abbas Husain", from: "+16475550123", who: "Ethan, 18 Shorncliffe Ave" });
ok("missed text names the line and caller", m.includes("Abbas Husain line") && m.includes("Ethan, 18 Shorncliffe Ave") && m.includes("+16475550123"), m);
ok("missed text fits one text", m.length <= 160, m.length);
ok("no em dashes", !/—/.test(t + MISSED_TWIML + m));
// The target never rings the texting number back into itself.
ok("never rings its own texting number", emergencyTextTarget({ emergency_phone: "416-555-0100" }, "+14165550100", normalizePhoneE164) === null);

const voice = readFileSync("app/api/sms/voice/route.ts", "utf8");
ok("voice route asks for the ring target", voice.includes("emergencyRingTarget(admin, ownerOrgId"));
ok("voice route still says texts-only otherwise", voice.includes("return twiml(SAY_TWIML)"));
const after = readFileSync("app/api/sms/voice/after-dial/route.ts", "utf8");
ok("after-dial checks Twilio's signature", after.includes("verifyTwilioSignature"));
ok("after-dial hangs up on an answered call", after.includes("dialAnswered(params.DialCallStatus)"));
ok("after-dial logs and texts a missed call", after.includes("logInboundCall") && after.includes("sendSms("));
const server = readFileSync("lib/emergency-calls-server.ts", "utf8");
ok("ring only with the switch on", server.includes("calls_ring_emergency_phone !== true"));
const mig = readFileSync("supabase/migrations/0339_emergency_calls.sql", "utf8");
ok("0339 off by default, no drop", mig.includes("boolean not null default false") && !/\bdrop\b/i.test(mig));
const actions = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
ok("switch needs manage_settings", /updateEmergencyCalls[\s\S]{0,120}requireCapability\("manage_settings"/.test(actions));

console.log(`test-emergency-calls: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
