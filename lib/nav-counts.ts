// S858a (REVIEW-S857 quick win 2): counts on the menu.
//
// Today's "Needs you now" is only on Today. On any other page the landlord
// could not see that a renter was waiting. The menu now shows a small number
// beside Renters (waiting on a first reply), Viewings (agent mode: booked,
// not confirmed, in the next 48 hours) and Repairs (open jobs; red when one is
// urgent), and the browser tab title starts with the total, "(3) Vacantless".
//
// The numbers use the same rules as Today and Viewings, so the two never
// disagree: needsReplyToday + answeredLeadIds (lib/pipeline, lib/lead-answered),
// isAtRisk (lib/reminders), open work order statuses (app/dashboard/page.tsx).
//
// Page time: the counts are NOT read in the layout. The menu asks
// /api/nav-counts after the page shows, so no page waits on them.

import { needsReplyToday, TODAY_REPLY_WINDOW_DAYS } from "./pipeline";
import { isAtRisk } from "./reminders";
import { answeredLeadIds } from "./lead-answered";

export type NavCounts = {
  /** Renters who asked in the last 14 days and got nothing from us yet. */
  renters: number;
  /** Agent mode only: upcoming viewings in the next 48 hours not yet confirmed. */
  viewings: number;
  /** Open, assigned or in progress repair jobs. */
  repairs: number;
  /** How many of those repairs are urgent. */
  urgentRepairs: number;
};

export const NO_COUNTS: NavCounts = { renters: 0, viewings: 0, repairs: 0, urgentRepairs: 0 };

export const OPEN_WORK_ORDER_STATUSES = ["open", "assigned", "in_progress"] as const;

/** What the badge says: nothing at 0, the number up to 9, then "9+". */
export function badgeText(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 9 ? "9+" : String(Math.floor(n));
}

/** The number in the browser tab: everything that needs the landlord. */
export function tabTotal(c: NavCounts, postLease: boolean): number {
  return c.renters + c.viewings + (postLease ? c.repairs : 0);
}

const TITLE_PREFIX = /^\(\d+\+?\)\s/;

/** "(3) Rentals | Vacantless"; the old number is replaced, 0 removes it. */
export function titleWithCount(title: string, total: number): string {
  const base = title.replace(TITLE_PREFIX, "");
  const t = badgeText(total);
  return t ? `(${t}) ${base}` : base;
}

/** Words a screen reader says after the menu label. */
export function countSpoken(kind: "renters" | "viewings" | "repairs", n: number, urgent = 0): string {
  if (n <= 0) return "";
  if (kind === "renters") return n === 1 ? "1 renter waiting for a reply" : `${n} renters waiting for a reply`;
  if (kind === "viewings") return n === 1 ? "1 viewing not confirmed" : `${n} viewings not confirmed`;
  const open = n === 1 ? "1 open repair" : `${n} open repairs`;
  return urgent > 0 ? `${open}, ${urgent} urgent` : open;
}

// --- pure counting from rows (unit tested) ---------------------------------

type LeadRow = { id: string; status: string; created_at: string | null };
type ShowingRow = { scheduled_at: string | null; confirmed_at: string | null; outcome: string | null };
type WorkOrderRow = { priority: string | null };

export function countFromRows(input: {
  nowMs: number;
  leads: LeadRow[];
  answered: Set<string>;
  confirmMode: string | null | undefined;
  showings: ShowingRow[];
  workOrders: WorkOrderRow[];
}): NavCounts {
  const renters = input.leads.filter((l) =>
    needsReplyToday(l.status, l.created_at, input.nowMs, input.answered.has(l.id)),
  ).length;
  const viewings =
    input.confirmMode === "agent"
      ? input.showings.filter((s) =>
          isAtRisk({
            scheduledAtMs: new Date(s.scheduled_at ?? "").getTime(),
            nowMs: input.nowMs,
            mode: "agent",
            confirmed: s.confirmed_at != null,
            outcome: s.outcome,
          }),
        ).length
      : 0;
  const repairs = input.workOrders.length;
  const urgentRepairs = input.workOrders.filter((w) => w.priority === "urgent").length;
  return { renters, viewings, repairs, urgentRepairs };
}

// --- the loader (three small reads at once, then the answered check) ---------

type Db = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function loadNavCounts(
  supabase: unknown,
  orgId: string,
  confirmMode: string | null | undefined,
  postLease: boolean,
  nowMs = Date.now(),
): Promise<NavCounts> {
  const db = supabase as Db;
  const since = new Date(nowMs - TODAY_REPLY_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const until = new Date(nowMs + 48 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const empty = Promise.resolve({ data: [] as unknown[] });
  const [leadsRes, showingsRes, workRes] = await Promise.all([
    db
      .from("leads")
      .select("id, status, created_at")
      .eq("organization_id", orgId)
      .eq("status", "new")
      .gte("created_at", since)
      .limit(500),
    confirmMode === "agent"
      ? db
          .from("showings")
          .select("scheduled_at, confirmed_at, outcome")
          .eq("organization_id", orgId)
          .is("confirmed_at", null)
          .gt("scheduled_at", nowIso)
          .lte("scheduled_at", until)
          .limit(200)
      : empty,
    postLease
      ? db
          .from("work_orders")
          .select("priority")
          .eq("organization_id", orgId)
          .in("status", [...OPEN_WORK_ORDER_STATUSES])
          .limit(500)
      : empty,
  ]);
  const leads = ((leadsRes?.data ?? []) as LeadRow[]);
  const answered = await answeredLeadIds(supabase, orgId, leads.map((l) => l.id));
  return countFromRows({
    nowMs,
    leads,
    answered,
    confirmMode,
    showings: (showingsRes?.data ?? []) as ShowingRow[],
    workOrders: (workRes?.data ?? []) as WorkOrderRow[],
  });
}
