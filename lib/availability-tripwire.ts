import {
  countOpenBookableSlots,
  openBookableDays,
} from "./leasing-health";

export {
  countOpenBookableSlots,
  openBookableDays,
};

export type TripwireSeverity = "ok" | "thin" | "zero";

function isTripwireSeverity(value: string | null): value is TripwireSeverity {
  return value === "ok" || value === "thin" || value === "zero";
}

export function classifyTripwire(args: {
  open: number;
  openDays: number;
  thinSlots: number;
}): TripwireSeverity {
  if (args.open < 1) return "zero";
  if (args.open < args.thinSlots || args.openDays <= 1) return "thin";
  return "ok";
}

/** While the calendar stays thin or zero, repeat the alert at most this often. */
export const REALERT_AFTER_DAYS = 7;

/** Whole days from one YYYY-MM-DD to another (local calendar dates). */
export function daysBetween(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.POSITIVE_INFINITY;
  return Math.round((b - a) / 86_400_000);
}

export function shouldAlertTripwire(args: {
  severity: TripwireSeverity;
  lastState: string | null;
  lastAlertOn: string | null;
  todayLocal: string;
}): {
  alert: boolean;
  nextLastState: TripwireSeverity;
  nextLastAlertOn: string | null;
} {
  const lastState = isTripwireSeverity(args.lastState) ? args.lastState : null;
  let alert = false;

  if (args.severity === "thin" || args.severity === "zero") {
    // S700l: turned down from daily to weekly. Agile opens viewing times one
    // day at a time on purpose, so the calendar sits at thin or zero most of
    // the week and the old rule (re-alert every day, and again on each
    // thin -> zero drop) sent this email daily, sometimes twice. Now: alert
    // when the calendar first goes thin or zero after being covered, then at
    // most once every REALERT_AFTER_DAYS while it stays that way.
    alert =
      lastState === null ||
      lastState === "ok" ||
      args.lastAlertOn === null ||
      daysBetween(args.lastAlertOn, args.todayLocal) >= REALERT_AFTER_DAYS;
  }

  return {
    alert,
    nextLastState: args.severity,
    nextLastAlertOn: alert
      ? args.todayLocal
      : args.severity === "ok"
        ? null
        : args.lastAlertOn,
  };
}

/**
 * Format the org-local open day keys ("YYYY-MM-DD") for the alert email, e.g.
 * "Fri, Oct 2" or "Fri, Oct 2 and Sat, Oct 3". Returns "none" when empty so
 * the zero case still reads as a sentence. Pure: the keys are already local
 * calendar dates, so they are formatted at noon UTC with timeZone UTC and can
 * never slip a day.
 */
export function formatOpenDayList(dayKeys: string[]): string {
  const labels = dayKeys
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .map((k) =>
      new Date(`${k}T12:00:00Z`).toLocaleDateString("en-US", {
        timeZone: "UTC",
        weekday: "short",
        month: "short",
        day: "numeric",
      }),
    );
  if (labels.length === 0) return "none";
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join("; ")} and ${labels[labels.length - 1]}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The subject headline and the one-sentence summary for the tripwire email
 * (S699). The alert fires for three different shapes (no times at all, times
 * on only one day, or very few times across several days) and one fixed
 * template could not say all three honestly, so the sentence is built here.
 */
export function describeTripwire(args: {
  open: number;
  dayKeys: string[];
  windowDays: number;
}): { headline: string; summary: string } {
  const window = `the next ${plural(args.windowDays, "day", "days")}`;
  const days = args.dayKeys.length;
  const list = formatOpenDayList(args.dayKeys);
  const times = plural(args.open, "open viewing time", "open viewing times");
  if (args.open < 1 || days === 0) {
    return {
      headline: `no viewing times renters can book in ${window}`,
      summary: `Renters cannot book a viewing on any day in ${window}. The booking page shows no times.`,
    };
  }
  if (days === 1) {
    return {
      headline: `viewings can be booked on only 1 day in ${window}`,
      summary: `Renters can book a viewing on only 1 day in ${window}: ${list} (${times}). On every other day the booking page shows no times, so a renter who needs a different day cannot book.`,
    };
  }
  return {
    headline: `only ${times} left in ${window}`,
    summary: `Renters can book only ${times} in ${window}, on ${list}.`,
  };
}

// S820c: renters are waiting and nobody can book. Noam (2026-11-19): Agile had
// 0 open times and 20 renters waiting, and the weekly alert had already gone.
// While renters keep arriving with nothing open, the alert comes back once a
// day (after 8 am local) and names them, so whoever sets viewing times sees
// the cost of waiting. Pure.
export const WAITING_ALERT_FROM_HOUR = 8;

export function shouldAlertWaiting(args: {
  severity: TripwireSeverity;
  lastAlertOn: string | null;
  todayLocal: string;
  localHour: number;
  newWaiting: number;
}): boolean {
  if (args.severity !== "zero" && args.severity !== "thin") return false;
  if (args.newWaiting <= 0) return false;
  if (args.localHour < WAITING_ALERT_FROM_HOUR) return false;
  return args.lastAlertOn !== args.todayLocal;
}

/** "3 new renters are waiting to book: Lamar, Prabhas and Gaurav." Empty when none. */
export function waitingSummary(names: string[], total: number): string {
  if (total <= 0) return "";
  const shown = names.map((n) => n.trim()).filter(Boolean).slice(0, 8);
  const more = total - shown.length;
  const list = shown.length === 0
    ? ""
    : more > 0
      ? `: ${shown.join(", ")} and ${more} more`
      : shown.length === 1
        ? `: ${shown[0]}`
        : `: ${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  const head = total === 1 ? "1 new renter is waiting to book" : `${total} new renters are waiting to book`;
  return `${head}${list}. Their reply has your booking link, but it shows no times yet.`;
}

// S856e: the alert names each building. Noam (2026-12-03): "Does the
// notification need to say which building has openings as it's by building?"
// The headline counts every building together; this block shows each one, with
// the renters waiting on it, so whoever sets viewing times knows which
// building's calendar is short. Pure.
export type BuildingOpenings = {
  label: string;
  open: number;
  dayKeys: string[];
  waitingNames: string[];
};

function joinNames(names: string[]): string {
  const shown = names.map((n) => n.trim()).filter(Boolean);
  const unnamed = names.length - shown.length;
  const all = unnamed > 0 ? [...shown, `${unnamed} more`] : shown;
  if (all.length === 0) return "";
  if (all.length === 1) return all[0];
  return `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

export function buildingOpeningsBlock(buildings: BuildingOpenings[]): string {
  if (buildings.length === 0) return "";
  const lines = [...buildings]
    .sort((a, b) => a.open - b.open || a.label.localeCompare(b.label))
    .map((b) => {
      const days = b.dayKeys.length;
      const times = `${b.open} open ${b.open === 1 ? "time" : "times"}`;
      const when =
        b.open < 1 || days === 0
          ? "no open times"
          : days === 1
            ? `only ${formatOpenDayList(b.dayKeys)} (${times})`
            : `${formatOpenDayList(b.dayKeys)} (${times})`;
      const waiting = joinNames(b.waitingNames);
      return `- ${b.label}: ${when}.${waiting ? ` Waiting: ${waiting}.` : ""}`;
    });
  return `By building:\n${lines.join("\n")}`;
}
