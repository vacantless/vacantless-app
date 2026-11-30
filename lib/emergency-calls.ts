// S853b: when an account turns on "Calls ring my emergency phone"
// (organizations.calls_ring_emergency_phone, 0339), a call to its texting
// number rings the emergency phone instead of hearing "this number only takes
// text messages". Pure TwiML and copy; the routes are app/api/sms/voice and
// app/api/sms/voice/after-dial. The phone dialled is emergencyTextTarget
// (lib/tenant-emergency), which never returns the texting number itself, so a
// call can't ring back into the same line.

export const RING_SECONDS = 25;

function xml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const CONNECTING_LINE = "Connecting you now. For a gas smell or a fire, hang up and call 9 1 1.";
export const MISSED_LINE =
  "Nobody could answer. Please text this number what is happening, and we will call you back. For a gas smell or a fire, call 9 1 1.";

/** Ring the emergency phone, showing the caller's own number. */
export function ringTwiml(p: { target: string; callerId: string | null; afterUrl: string }): string {
  const caller = p.callerId ? ` callerId="${xml(p.callerId)}"` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    `<Say>${xml(CONNECTING_LINE)}</Say>` +
    `<Dial timeout="${RING_SECONDS}" action="${xml(p.afterUrl)}" method="POST"${caller}>${xml(p.target)}</Dial>` +
    `</Response>`
  );
}

export const MISSED_TWIML = `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xml(MISSED_LINE)}</Say><Hangup/></Response>`;
export const HANGUP_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/** Twilio's DialCallStatus: only "completed" means someone picked up. */
export function dialAnswered(status: string | null | undefined): boolean {
  return status === "completed";
}

/** The text to the emergency phone after a missed call. */
export function missedCallText(p: { orgName: string | null; from: string; who: string | null }): string {
  const line = p.orgName ? `${p.orgName} line` : "Your texting number";
  const who = p.who ? `${p.who}, ` : "";
  return `Missed call on the ${line} from ${who}${p.from}. Call them back.`;
}

/** The after-dial URL, next to the voice URL Twilio signed. */
export function afterDialUrl(voiceUrl: string): string {
  return `${voiceUrl.replace(/\/+$/, "")}/after-dial`;
}
