// S879e (Fable plan item 7): a one-tap "did they come?" text to whoever showed
// the unit, about an hour after a viewing with nothing recorded. Off unless the
// account turns it on (organizations.outcome_text_enabled), once per viewing
// (showings.outcome_text_sent_at), daytime only. Attended and leased are barely
// recorded today (REVIEW-S875 finding 3), so the vacancy result line has no
// proof to show; this is the one tap that fills it. Pure.

export const OUTCOME_TEXT_AFTER_MS = 60 * 60 * 1000;
/** A viewing older than this gets no text (and a first switch-on sends no backlog). */
export const OUTCOME_TEXT_MAX_AGE_MS = 20 * 60 * 60 * 1000;
/** Texts go between 9 am and 9 pm in the account's time zone. */
export const OUTCOME_TEXT_FIRST_HOUR = 9;
export const OUTCOME_TEXT_LAST_HOUR = 21;

const OPEN_OUTCOMES = new Set<string | null>([null, "scheduled"]);

export function outcomeTextDue(input: {
  scheduledAtMs: number;
  nowMs: number;
  outcome: string | null;
  sentAt: string | null;
}): boolean {
  if (input.sentAt) return false;
  if (!OPEN_OUTCOMES.has(input.outcome)) return false;
  if (!Number.isFinite(input.scheduledAtMs)) return false;
  const age = input.nowMs - input.scheduledAtMs;
  return age >= OUTCOME_TEXT_AFTER_MS && age <= OUTCOME_TEXT_MAX_AGE_MS;
}

export function inTextHours(now: Date, timeZone: string): boolean {
  let h: number;
  try {
    h = Number(new Intl.DateTimeFormat("en-CA", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  } catch {
    h = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(now));
  }
  return h >= OUTCOME_TEXT_FIRST_HOUR && h < OUTCOME_TEXT_LAST_HOUR;
}

export type OutcomeTextTarget = { phone: string; who: "agent" | "arrival" };

/**
 * Who showed the unit: the assigned showing agent when there is one with a
 * phone; otherwise the rental's arrival phone (the number renters call when
 * they get there), then the account's. Phones arrive already normalised, or null.
 */
export function outcomeTextTarget(input: {
  agentPhone: string | null;
  agentArchived?: boolean;
  propertyArrivalPhone: string | null;
  orgArrivalPhone: string | null;
}): OutcomeTextTarget | null {
  if (input.agentPhone && !input.agentArchived) return { phone: input.agentPhone, who: "agent" };
  const arrival = input.propertyArrivalPhone || input.orgArrivalPhone;
  return arrival ? { phone: arrival, who: "arrival" } : null;
}

export function shortStreet(address: string | null | undefined): string {
  const a = (address ?? "").trim();
  if (!a) return "the rental";
  // "833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4" -> "833 Pillette Rd, Unit 3"
  const parts = a.split(",").map((s) => s.trim()).filter(Boolean);
  const unit = parts[1] && /^(unit|suite|apt|#)/i.test(parts[1]) ? `, ${parts[1]}` : "";
  return `${parts[0]}${unit}`.slice(0, 60);
}

export function firstName(name: string | null | undefined): string {
  const f = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return f && /^[\p{L}'-]{1,30}$/u.test(f) ? f : "the renter";
}

export function outcomeTextBody(input: {
  renterName: string | null;
  whenLabel: string;
  address: string | null;
  cameUrl: string;
  missedUrl: string;
}): string {
  return (
    `Did ${firstName(input.renterName)} come to the ${input.whenLabel} viewing at ${shortStreet(input.address)}? ` +
    `Came: ${input.cameUrl} Didn't come: ${input.missedUrl}`
  );
}

/** The two one-tap links. An agent's go to their own page; otherwise the viewing's outcome page. */
export function outcomeTextLinks(input: {
  appUrl: string;
  showingId: string;
  outcomeToken: string;
  agentToken: string | null;
}): { cameUrl: string; missedUrl: string } {
  if (input.agentToken) {
    const base = `${input.appUrl}/agent/${encodeURIComponent(input.agentToken)}/record?showing=${encodeURIComponent(input.showingId)}`;
    return { cameUrl: `${base}&o=attended`, missedUrl: `${base}&o=no_show` };
  }
  const base = `${input.appUrl}/showing/${encodeURIComponent(input.outcomeToken)}/record`;
  return { cameUrl: `${base}?o=attended`, missedUrl: `${base}?o=no_show` };
}

export function whenLabel(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true })
      .format(d)
      .replace(":00", "")
      .replace(" AM", " am")
      .replace(" PM", " pm");
  try {
    return fmt(timeZone);
  } catch {
    return fmt("America/Toronto");
  }
}
