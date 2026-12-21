// S879e (Fable plan item 7): one line per vacancy, from the rental's own
// records since it came up for rent: renters, viewings, who came, days, leased,
// and renters and money by site. It is the proof an operator buys on. Pure:
// the card passes the rows in. Sites are named the same way as the monthly
// report (lib/rental-report.ts).
import { portalLabel } from "./listing-distribution";

export type VacancyLead = { createdAt: string; site: string | null };
export type VacancyShowing = { scheduledAt: string; outcome: string | null };
export type VacancyCost = { site: string | null; amountCents: number; spentOn: string };

export type VacancyResultInput = {
  /** When this vacancy started (YYYY-MM-DD or ISO); null = unknown, count everything. */
  since: string | null;
  /** When it was leased (ISO), if it was. */
  leasedAt: string | null;
  /** Today, YYYY-MM-DD (account time). */
  today: string;
  /** Now, ISO, to tell past viewings from coming ones. */
  nowIso: string;
  leads: readonly VacancyLead[];
  showings: readonly VacancyShowing[];
  costs: readonly VacancyCost[];
  siteName: (key: string | null) => string;
};

export type VacancySiteRow = { site: string; renters: number; spentCents: number };

export type VacancyResult = {
  renters: number;
  viewings: number;
  came: number;
  noShow: number;
  /** Past viewings with nothing recorded (auto-closed counts here too). */
  notRecorded: number;
  upcoming: number;
  days: number | null;
  leased: boolean;
  spentCents: number;
  bySite: VacancySiteRow[];
  /** The one line, e.g. "Since Dec 1: 12 renters, 5 viewings, 3 came, 1 no-show. 20 days. $54 spent." */
  line: string;
  /** A nudge when outcomes are missing, else null. */
  gap: string | null;
};

const day = (s: string) => s.slice(0, 10);

function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${day(b)}T00:00:00Z`) - Date.parse(`${day(a)}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function dollarsShort(cents: number): string {
  const c = Math.round(Math.max(0, cents));
  const whole = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = c % 100;
  return rest === 0 ? `$${whole}` : `$${whole}.${String(rest).padStart(2, "0")}`;
}

function monthDay(iso: string): string {
  const d = new Date(`${day(iso)}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }).format(d);
}

export function vacancyResult(input: VacancyResultInput): VacancyResult {
  const since = input.since ? day(input.since) : null;
  const end = input.leasedAt ? day(input.leasedAt) : input.today;
  const inWindow = (d: string) => (!since || day(d) >= since) && day(d) <= end;

  const leads = input.leads.filter((l) => inWindow(l.createdAt));
  // Viewings still to come count while the rental is open; once leased, only up to that day.
  const showings = input.showings.filter(
    (s) => (!since || day(s.scheduledAt) >= since) && (!input.leasedAt || day(s.scheduledAt) <= end) && s.outcome !== "cancelled",
  );
  const past = showings.filter((s) => s.scheduledAt <= input.nowIso);
  const came = past.filter((s) => s.outcome === "attended").length;
  const noShow = past.filter((s) => s.outcome === "no_show").length;
  const notRecorded = past.length - came - noShow;
  const upcoming = showings.length - past.length;
  const costs = input.costs.filter((c) => inWindow(c.spentOn));
  const spentCents = costs.reduce((s, c) => s + Math.max(0, c.amountCents), 0);
  const days = since ? daysBetween(since, end) : null;

  const sites = new Map<string, VacancySiteRow>();
  const row = (key: string | null) => {
    const name = input.siteName(key);
    if (!sites.has(name)) sites.set(name, { site: name, renters: 0, spentCents: 0 });
    return sites.get(name)!;
  };
  for (const l of leads) row(l.site).renters++;
  for (const c of costs) row(c.site).spentCents += Math.max(0, c.amountCents);
  const bySite = [...sites.values()].sort((a, b) => b.renters - a.renters || b.spentCents - a.spentCents || a.site.localeCompare(b.site));

  const parts = [plural(leads.length, "renter", "renters"), plural(showings.length, "viewing", "viewings")];
  if (past.length > 0) parts.push(`${came} came`);
  if (noShow > 0) parts.push(plural(noShow, "no-show", "no-shows"));
  if (upcoming > 0) parts.push(`${upcoming} still to come`);
  const head = since ? `Since ${monthDay(since)}: ` : "So far: ";
  const tail: string[] = [];
  if (input.leasedAt) tail.push(days != null ? `Leased ${monthDay(input.leasedAt)}, after ${plural(days, "day", "days")}.` : `Leased ${monthDay(input.leasedAt)}.`);
  else if (days != null) tail.push(`${plural(days, "day", "days")} on the market.`);
  tail.push(spentCents > 0 ? `${dollarsShort(spentCents)} spent on ads.` : "Nothing spent on ads.");
  const line = `${head}${parts.join(", ")}. ${tail.join(" ")}`;

  const gap =
    notRecorded > 0
      ? `${plural(notRecorded, "past viewing has", "past viewings have")} no answer to "did they come?". Record ${notRecorded === 1 ? "it" : "them"} under Viewings, or turn on the text that asks for you.`
      : null;

  return { renters: leads.length, viewings: showings.length, came, noShow, notRecorded, upcoming, days, leased: !!input.leasedAt, spentCents, bySite, line, gap };
}

/**
 * S879f: renters carry the site's own name ("Kijiji", "Facebook Marketplace",
 * "website"); ad costs carry its key ("kijiji"). Both land on one name, the
 * same one the monthly report uses. Seen live: 22 renters all under "Other".
 */
export function siteName(raw: string | null): string {
  const v = (raw ?? "").trim();
  if (!v) return "Not known";
  const low = v.toLowerCase();
  if (low === "website" || low === "vacantless") return "Your Vacantless page";
  const label = portalLabel(low);
  return label !== "Other" ? label : v;
}
