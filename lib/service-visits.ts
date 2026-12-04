// S859e: yearly service visits per building (furnace in the fall, A/C in the
// spring). Pure: when a visit's job is due to be opened, and the words for it.
//
// A visit has a due month. Its window opens on the 1st of the month before and
// closes at the end of the due month. Inside the window, if no job was opened
// since the window opened, the cron opens one repair job for the visit's trade
// and emails the landlord. A visit added after its window closed waits for next
// year, so adding "furnace in October" in December does not open a job.

export const SERVICE_VISIT_CATEGORIES = ["hvac", "plumbing", "electrical", "general"] as const;
export type ServiceVisitCategory = (typeof SERVICE_VISIT_CATEGORIES)[number];

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export const SERVICE_VISIT_SUGGESTIONS: readonly { label: string; month: number; category: ServiceVisitCategory }[] = [
  { label: "Furnace service", month: 10, category: "hvac" },
  { label: "A/C service", month: 5, category: "hvac" },
];

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The window for a visit due in `dueMonth` of `dueYear`: the 1st of the month before to the end of the due month. */
export function visitWindow(dueYear: number, dueMonth: number): { open: string; close: string } {
  const openYear = dueMonth === 1 ? dueYear - 1 : dueYear;
  const openMonth = dueMonth === 1 ? 12 : dueMonth - 1;
  return {
    open: `${openYear}-${pad(openMonth)}-01`,
    close: `${dueYear}-${pad(dueMonth)}-${pad(lastDayOfMonth(dueYear, dueMonth))}`,
  };
}

export function isValidMonth(m: unknown): m is number {
  return typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= 12;
}

/**
 * Should the cron open this year's job now? `today` and `lastCreatedOn` are
 * YYYY-MM-DD in the landlord's time zone.
 */
export function isVisitJobDue(input: {
  today: string;
  dueMonth: number;
  lastCreatedOn: string | null;
  active: boolean;
}): { due: boolean; window: { open: string; close: string } | null } {
  if (!input.active || !isValidMonth(input.dueMonth)) return { due: false, window: null };
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(input.today);
  if (!m) return { due: false, window: null };
  const year = Number(m[1]);
  // The window this date can fall in: this year's, or next year's for a January visit.
  for (const dueYear of [year, year + 1]) {
    const w = visitWindow(dueYear, input.dueMonth);
    if (input.today >= w.open && input.today <= w.close) {
      const already = input.lastCreatedOn != null && input.lastCreatedOn >= w.open;
      return { due: !already, window: w };
    }
  }
  return { due: false, window: null };
}

export function visitJobTitle(label: string, dueMonth: number): string {
  return `${label.trim()} (yearly, ${MONTH_NAMES[dueMonth - 1]})`;
}

export function visitJobDescription(input: {
  label: string;
  buildingLabel: string;
  unitCount: number;
  notes?: string | null;
}): string {
  const units = input.unitCount === 1 ? "1 unit" : `${input.unitCount} units`;
  const lines = [
    `Yearly ${input.label.trim().toLowerCase()} at ${input.buildingLabel} (${units}).`,
    "Please pick a date and time. We will send the tenants written notice before the visit.",
  ];
  const n = (input.notes ?? "").trim();
  if (n) lines.push(n);
  return lines.join("\n\n");
}
