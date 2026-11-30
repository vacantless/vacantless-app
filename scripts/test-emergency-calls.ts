// S853b/S853c: calls to a texting number ring the emergency phone when the
// account turns it on: press 1 to take it, then the backup, then text + email
// (lib/emergency-calls.ts, 0339, 0340, app/api/sms/voice/*).
// Run: npx tsx scripts/test-emergency-calls.ts
import { readFileSync } from "node:fs";
import {
  CONNECT_TWIML,
  MISSED_TWIML,
  PRESS_SECONDS,
  RING_SECONDS,
  callTaken,
  missedCallText,
  nextAfterRing,
  pressedOne,
  ringTwiml,
  screenLine,
  screenTwiml,
  voiceUrl,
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

const base = "https://app.vacantless.com/api/sms/voice";
const t = ringTwiml({
  target: "+14165550100",
  callerId: "+16475550123",
  afterUrl: voiceUrl(base, "/after-dial", { step: "1", line: "x" }),
  screenUrl: voiceUrl(base, "/screen", { line: "x" }),
  sayConnecting: true,
});
ok("rings the target through a screened Number", t.includes(">+14165550100</Number>") && t.includes('<Number url="https://app.vacantless.com/api/sms/voice/screen?line=x"'), t);
ok("shows the caller's number", t.includes('callerId="+16475550123"'));
ok("rings for a set time", t.includes(`timeout="${RING_SECONDS}"`));
ok("comes back to after-dial with the step (XML-escaped)", t.includes("/after-dial?step=1&amp;line=x"));
ok("tells the caller 911 for gas or fire", t.includes("9 1 1"));
ok("backup ring skips the connecting line", !ringTwiml({ target: "+1", callerId: null, afterUrl: "a", screenUrl: "b", sayConnecting: false }).includes("<Say>"));
ok("no callerId when unknown", !ringTwiml({ target: "+1", callerId: null, afterUrl: "a", screenUrl: "b", sayConnecting: true }).includes("callerId"));
ok("escapes XML", ringTwiml({ target: "+1&<", callerId: null, afterUrl: "a&b", screenUrl: "c", sayConnecting: false }).includes("+1&amp;&lt;"));

// The person who picks up.
const line = screenLine({ orgName: "Abbas Husain", who: "Ethan, 18 Shorncliffe Ave" });
ok("screen line names the line and the tenant", line.includes("Emergency line for Abbas Husain") && line.includes("Ethan, 18 Shorncliffe Ave") && line.includes("Press 1"), line);
ok("screen line for an unknown caller", screenLine({ orgName: null, who: null }).includes("not a known tenant"));
const sc = screenTwiml({ line, acceptUrl: voiceUrl(base, "/screen/accept") });
ok("screen gathers one digit and hangs up otherwise", sc.includes('numDigits="1"') && sc.includes(`timeout="${PRESS_SECONDS}"`) && sc.trim().endsWith("<Hangup/></Response>"), sc);
ok("screen says it twice", (sc.match(/Press 1/g) ?? []).length === 2);
ok("only 1 counts", pressedOne("1") && pressedOne(" 1 ") && !pressedOne("2") && !pressedOne("") && !pressedOne(null));
ok("connect is an empty answer", CONNECT_TWIML.includes("<Response></Response>"));

// Taken only with completed AND pressed 1: voicemail can't swallow it.
ok("voicemail (completed, no 1) is not taken", !callTaken({ dialStatus: "completed", pressed: false }));
ok("pressed 1 and completed is taken", callTaken({ dialStatus: "completed", pressed: true }));
ok("no-answer is not taken", !callTaken({ dialStatus: "no-answer", pressed: false }));

// Backup.
ok("missed on step 1 with a backup rings it", nextAfterRing({ taken: false, step: 1, backup: "+2", primary: "+1" }).kind === "ring_backup");
ok("missed on step 2 is missed", nextAfterRing({ taken: false, step: 2, backup: "+2", primary: "+1" }).kind === "missed");
ok("no backup is missed", nextAfterRing({ taken: false, step: 1, backup: null, primary: "+1" }).kind === "missed");
ok("backup equal to primary is skipped", nextAfterRing({ taken: false, step: 1, backup: "+1", primary: "+1" }).kind === "missed");
ok("taken ends it", nextAfterRing({ taken: true, step: 1, backup: "+2", primary: "+1" }).kind === "taken");

// Missed call.
ok("missed call says text instead and 911", MISSED_TWIML.includes("text this number") && MISSED_TWIML.includes("9 1 1"));
const m = missedCallText({ orgName: "Abbas Husain", from: "+16475550123", who: "Ethan, 18 Shorncliffe Ave" });
ok("missed text names the line and caller", m.includes("Abbas Husain line") && m.includes("Ethan, 18 Shorncliffe Ave") && m.includes("+16475550123"), m);
ok("missed text fits one text", m.length <= 160, m.length);
ok("no em dashes", !/—/.test(t + sc + MISSED_TWIML + m));
ok("never rings its own texting number", emergencyTextTarget({ emergency_phone: "416-555-0100" }, "+14165550100", normalizePhoneE164) === null);

// Wiring.
const voice = readFileSync("app/api/sms/voice/route.ts", "utf8");
ok("voice route asks for the ring target", voice.includes("emergencyRingTarget(admin, ownerOrgId"));
ok("voice route still says texts-only otherwise", voice.includes("return twiml(SAY_TWIML)"));
for (const f of ["app/api/sms/voice/screen/route.ts", "app/api/sms/voice/screen/accept/route.ts", "app/api/sms/voice/after-dial/route.ts"]) {
  const src = readFileSync(f, "utf8");
  ok(`${f} checks Twilio's signature with the query`, src.includes("verifyTwilioSignature") && src.includes("voiceUrls(req,"));
}
const accept = readFileSync("app/api/sms/voice/screen/accept/route.ts", "utf8");
ok("accept records the 1", accept.includes("recordPressedOne"));
const after = readFileSync("app/api/sms/voice/after-dial/route.ts", "utf8");
ok("after-dial uses press-1, not just completed", after.includes("pressedOneOn(admin, params.DialCallSid)") && after.includes("callTaken("));
ok("after-dial logs and alerts a missed call", after.includes("logInboundCall") && after.includes("alertMissedCall("));
const server = readFileSync("lib/emergency-calls-server.ts", "utf8");
ok("ring only with the switch on", server.includes("calls_ring_emergency_phone !== true"));
ok("missed call emails owners and admins", server.includes('.eq("role", "owner_admin")') && server.includes("sendNotificationEmail("));
const m39 = readFileSync("supabase/migrations/0339_emergency_calls.sql", "utf8");
ok("0339 off by default, no drop", m39.includes("boolean not null default false") && !/\bdrop\b/i.test(m39));
const m40 = readFileSync("supabase/migrations/0340_emergency_call_screen.sql", "utf8");
ok("0340 accepts table is service-role only, no drop", m40.includes("enable row level security") && !/to authenticated/.test(m40) && !/\bdrop\b/i.test(m40));
const actions = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
ok("switch needs manage_settings", /updateEmergencyCalls[\s\S]{0,120}requireCapability\("manage_settings"/.test(actions));
ok("backup phone needs manage_settings", /updateEmergencyBackupPhone[\s\S]{0,120}requireCapability\("manage_settings"/.test(actions));

console.log(`test-emergency-calls: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
