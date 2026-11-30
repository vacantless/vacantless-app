// S853b/S853c: when an account turns on "Ring my emergency phone"
// (organizations.calls_ring_emergency_phone, 0339), a call to its texting
// number rings the emergency phone instead of hearing "this number only takes
// text messages". Pure TwiML and copy. Routes, all under app/api/sms/voice:
//   route.ts               the call comes in: ring the emergency phone (step 1)
//   screen/route.ts        the person who picks up hears who it is: press 1
//   screen/accept/route.ts they pressed 1: recorded, the call connects
//   after-dial/route.ts    the ring ended: taken, or ring the backup (step 2),
//                          or tell the caller to text and alert by text + email
// A call counts as taken only when someone pressed 1, so a phone's own
// voicemail can't swallow it (Noam, 2026-11-30). The phones dialled never
// include the texting number itself, so a call can't ring back into the line.

export const RING_SECONDS = 25;
export const PRESS_SECONDS = 8;

function xml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const OPEN = `<?xml version="1.0" encoding="UTF-8"?><Response>`;
const CLOSE = `</Response>`;

export const CONNECTING_LINE = "Connecting you now. For a gas smell or a fire, hang up and call 9 1 1.";
export const MISSED_LINE =
  "Nobody could answer. Please text this number what is happening, and we will call you back. For a gas smell or a fire, call 9 1 1.";

/** Ring one phone. The answering person hears screenUrl's message first. */
export function ringTwiml(p: {
  target: string;
  callerId: string | null;
  afterUrl: string;
  screenUrl: string;
  sayConnecting: boolean;
}): string {
  const caller = p.callerId ? ` callerId="${xml(p.callerId)}"` : "";
  return (
    OPEN +
    (p.sayConnecting ? `<Say>${xml(CONNECTING_LINE)}</Say>` : "") +
    `<Dial timeout="${RING_SECONDS}" action="${xml(p.afterUrl)}" method="POST"${caller}>` +
    `<Number url="${xml(p.screenUrl)}" method="POST">${xml(p.target)}</Number>` +
    `</Dial>` +
    CLOSE
  );
}

/** What the person who picks up hears. */
export function screenLine(p: { orgName: string | null; who: string | null }): string {
  const line = p.orgName ? `Emergency line for ${p.orgName}.` : "Emergency line.";
  const who = p.who ? ` Caller: ${p.who}.` : " The caller is not a known tenant.";
  return `${line}${who} Press 1 to take the call.`;
}

export function screenTwiml(p: { line: string; acceptUrl: string }): string {
  return (
    OPEN +
    `<Gather numDigits="1" timeout="${PRESS_SECONDS}" action="${xml(p.acceptUrl)}" method="POST">` +
    `<Say>${xml(p.line)}</Say><Pause length="1"/><Say>${xml(p.line)}</Say>` +
    `</Gather><Hangup/>` +
    CLOSE
  );
}

/** Pressed 1: an empty answer ends the message and connects the call. */
export const CONNECT_TWIML = OPEN + CLOSE;
export const HANGUP_TWIML = OPEN + `<Hangup/>` + CLOSE;
export const MISSED_TWIML = OPEN + `<Say>${xml(MISSED_LINE)}</Say><Hangup/>` + CLOSE;

export function pressedOne(digits: string | null | undefined): boolean {
  return (digits ?? "").trim() === "1";
}

/** Taken = Twilio says the leg completed AND that leg pressed 1. */
export function callTaken(p: { dialStatus: string | null | undefined; pressed: boolean }): boolean {
  return p.dialStatus === "completed" && p.pressed;
}

export type NextAfterRing = { kind: "taken" } | { kind: "ring_backup" } | { kind: "missed" };

export function nextAfterRing(p: { taken: boolean; step: number; backup: string | null; primary: string }): NextAfterRing {
  if (p.taken) return { kind: "taken" };
  if (p.step < 2 && p.backup && p.backup !== p.primary) return { kind: "ring_backup" };
  return { kind: "missed" };
}

/** The text after a missed call. */
export function missedCallText(p: { orgName: string | null; from: string; who: string | null }): string {
  const line = p.orgName ? `${p.orgName} line` : "your texting number";
  const who = p.who ? `${p.who}, ` : "";
  return `Missed call on the ${line} from ${who}${p.from}. Call them back.`;
}

/** A route URL under the voice URL, with its query. */
export function voiceUrl(base: string, path: string, params?: Record<string, string>): string {
  const u = `${base.replace(/\/+$/, "")}${path}`;
  const q = params ? new URLSearchParams(params).toString() : "";
  return q ? `${u}?${q}` : u;
}
