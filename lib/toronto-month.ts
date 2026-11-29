// S849b: one place that decides "in this month" for the monthly reports, on
// Toronto time (REVIEW-S849 findings 5 and 7). Pure. Timestamps in the
// database are UTC instants; a renter who writes in at 8 pm Toronto on Nov 30
// is a November renter, though the UTC day is already Dec 1.

export const REPORT_TIME_ZONE = "America/Toronto";

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function wallParts(at: Date): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour"), mi: n("minute"), s: n("second") };
}

/** Minutes Toronto is from UTC at this instant: -240 on EDT, -300 on EST. */
export function torontoOffsetMinutes(at: Date): number {
  const w = wallParts(at);
  const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** The UTC instant of Toronto midnight on a calendar day. DST-safe. */
function torontoMidnightUtcMs(y: number, m: number, d: number): number {
  const wall = Date.UTC(y, m - 1, d, 0, 0, 0);
  // First guess with the winter offset, then use the offset that holds there.
  let ms = wall - torontoOffsetMinutes(new Date(wall + 5 * 3600_000)) * 60000;
  ms = wall - torontoOffsetMinutes(new Date(ms)) * 60000;
  return ms;
}

/**
 * UTC instants for a Toronto calendar month: midnight on the 1st, and midnight
 * on the next 1st (exclusive). Takes "YYYY-MM" or "YYYY-MM-01".
 */
export function torontoMonthBounds(month: string): { startIso: string; endIso: string } {
  const m = /^(\d{4})-(\d{2})/.exec(month);
  if (!m) throw new Error(`torontoMonthBounds: bad month ${month}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const nextY = mo === 12 ? y + 1 : y;
  const nextM = mo === 12 ? 1 : mo + 1;
  return {
    startIso: new Date(torontoMidnightUtcMs(y, mo, 1)).toISOString(),
    endIso: new Date(torontoMidnightUtcMs(nextY, nextM, 1)).toISOString(),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The same instant written as Toronto wall time with its offset, for example
 * "2026-11-30T20:00:00-05:00". Its first ten characters are the Toronto day,
 * and it still parses to the same instant. A plain day (YYYY-MM-DD) or
 * anything unreadable is returned unchanged.
 */
export function torontoStamp(iso: string): string {
  if (!iso || DAY_ONLY.test(iso)) return iso;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const w = wallParts(at);
  const off = torontoOffsetMinutes(at);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  return `${w.y}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}:${pad(w.s)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** torontoStamp for a value that may be missing. */
export function torontoStampOrNull(iso: string | null | undefined): string | null {
  return iso ? torontoStamp(iso) : null;
}

/** The Toronto calendar day (YYYY-MM-DD) of a timestamp, or null. */
export function torontoDayOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(torontoStamp(iso));
  return m ? m[1] : null;
}

/** True when the timestamp falls inside the Toronto month that starts on monthStart. */
export function inTorontoMonth(iso: string | null | undefined, monthStart: string): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  const b = torontoMonthBounds(monthStart);
  return t >= new Date(b.startIso).getTime() && t < new Date(b.endIso).getTime();
}

/**
 * True when an account or rental was created on or after the end of the
 * reported month (Toronto), so it did not exist in that month and gets no
 * report for it. An unknown created date is treated as old (false).
 */
export function createdAfterReportMonth(createdAt: string | null | undefined, monthStart: string): boolean {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return false;
  return t >= new Date(torontoMonthBounds(monthStart).endIso).getTime();
}
