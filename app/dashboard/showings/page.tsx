import Link from "next/link";
import { countViewingTimes } from "@/lib/viewing-times-count";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { EmptyState, PageHeader, SectionHeading } from "@/components/ui";
import { Icons } from "@/components/icons";
import {
  generateSlots,
  groupShowingsIntoBlocks,
  utcToLocalInputValue,
  type Availability,
  type ClusterCandidate,
} from "@/lib/booking";
import {
  agentDisplayLabel,
  canAssignShowing,
  deriveCoordinationStatus,
  needsConfirmation,
  orgWeekWindow,
  suggestShowingAgent,
  normalizeProductTypes,
  type AgentSuggestion,
  type SuggestCandidate,
} from "@/lib/showing-agents";
import { isAtRisk } from "@/lib/reminders";
import { getCurrentRole } from "@/lib/membership";
import { roleCan } from "@/lib/roles";
import { undeliverableSince } from "@/lib/email-delivery";
import { OutcomeSelect } from "./outcome-select";
import { AssignSelect } from "./assign-select";
import { ConfirmControl } from "./confirm-control";
import { RescheduleControl } from "./reschedule-control";
import { CancelControl } from "./cancel-control";
import {
  SuggestTimeControl,
  type SuggestTimeSlotOption,
} from "./suggest-time-control";
import {
  assignAllUnassigned,
  confirmShowingByOperator,
  nudgeRenterForConfirmation,
  releaseUnconfirmedShowingByOperator,
} from "./actions";
import { CalendarFeedLink } from "@/components/calendar-feed-link";
import { calendarFeedUrl } from "@/lib/calendar-feed-server";
import { requestNow } from "@/lib/request-time";

// S748d: how far back the Viewings page reads in full, and how many older viewings it lists.
const RECENT_WINDOW_DAYS = 8; // covers the whole org-local week used for agent load
const PAST_LIMIT = 200;

export const dynamic = "force-dynamic";

type ShowingRow = {
  id: string;
  created_at: string | null;
  scheduled_at: string | null;
  outcome: string;
  assigned_agent_id: string | null;
  confirmed_at: string | null;
  lead: { id: string; name: string | null; email: string | null } | null;
  property: { id: string; address: string; status: string | null } | null;
  feedback: { rating: number | null; comments: string | null }[] | null;
};

type EmailDeliveryEventRow = {
  email: string | null;
  event: string | null;
  occurred_at: string | null;
};

function emailKey(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase() ?? "";
  return value.includes("@") ? value : null;
}

type AgentRow = {
  id: string;
  name: string;
  tier: string | null;
  phone: string | null;
  archived: boolean;
  product_types: string[] | null;
  weekly_capacity: number | null;
};
type AgentOption = { id: string; label: string };

function Stars({ rating }: { rating: number }) {
  return (
    <span className="text-amber-500" aria-label={`${rating} out of 5 stars`}>
      {"★".repeat(rating)}
      <span className="text-gray-300">{"★".repeat(5 - rating)}</span>
    </span>
  );
}

// Format in the org's booking timezone. Without an explicit timeZone the
// server (UTC on Vercel) renders the wrong wall-clock time.
function fmt(iso: string | null, timeZone: string): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function fmtClock(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  });
}

function fmtDayShort(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export default async function ShowingsPage(
  props: {
    searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;
  const timeZone = org.booking_timezone ?? "America/Toronto";
  // S714d: the empty Upcoming box only asks for viewing hours when there are none.
  const hasViewingTimes = (await countViewingTimes(supabase, org.id, timeZone)) > 0;
  // Role-gate the write affordances so a showing_helper (server-blocked from both
  // actions) doesn't see forbidden-click controls (Codex P3).
  const role = await getCurrentRole();
  const canManageAgents = roleCan(role, "manage_settings");
  const canAssign = roleCan(role, "manage_leads");
  const canSuggestTimes = role != null && roleCan(role, "manage_showings");
  // S748d: two bounded reads instead of one unbounded one. The database
  // answers at most 1,000 rows, and the old oldest-first read lost the
  // NEWEST viewings (the upcoming ones) once an account passed that. Now:
  // everything from a week ago on, in full (upcoming plus this week's agent
  // load), and the newest PAST_LIMIT older ones for the Past list.
  const SHOWING_COLUMNS =
    "id, created_at, scheduled_at, outcome, assigned_agent_id, confirmed_at, lead:leads(id, name, email), property:properties(id, address, status), feedback(rating, comments)";
  const recentFrom = new Date(requestNow() - RECENT_WINDOW_DAYS * 86_400_000).toISOString();
  const [{ data: recentData }, { data: olderData }] = await Promise.all([
    supabase
      .from("showings")
      .select(SHOWING_COLUMNS)
      .eq("organization_id", org.id)
      .gte("scheduled_at", recentFrom)
      .order("scheduled_at", { ascending: true })
      .limit(1000),
    supabase
      .from("showings")
      .select(SHOWING_COLUMNS)
      .eq("organization_id", org.id)
      .or(`scheduled_at.lt.${recentFrom},scheduled_at.is.null`)
      .order("scheduled_at", { ascending: false, nullsFirst: false })
      .limit(PAST_LIMIT),
  ]);

  const all = [...((olderData ?? []) as unknown as ShowingRow[]).reverse(), ...((recentData ?? []) as unknown as ShowingRow[])];

  // Showing-agent roster (S436). Active agents populate the assignment picker;
  // the full map labels a row whose assigned agent has since been archived.
  const { data: agentData } = await supabase
    .from("showing_agents")
    .select("id, name, tier, phone, archived, product_types, weekly_capacity")
    .eq("organization_id", org.id)
    .order("name", { ascending: true });
  const agents = (agentData ?? []) as AgentRow[];
  const activeAgentOptions: AgentOption[] = agents
    .filter((a) => !a.archived)
    .map((a) => ({ id: a.id, label: agentDisplayLabel(a) }));
  const agentLabelById = new Map(agents.map((a) => [a.id, agentDisplayLabel(a)]));
  // Assigned-agent contact (Slice 1.5): tap-to-text / tap-to-call the person
  // running THIS viewing, so a renter's "running late" note can be relayed to
  // whoever is covering - not a hardcoded office number.
  const agentContactById = new Map(
    agents.map((a) => [a.id, { name: a.name, phone: a.phone }]),
  );
  const now = requestNow();
  const nowDate = new Date(now);
  const upcoming = all.filter(
    (s) =>
      s.outcome === "scheduled" &&
      s.scheduled_at != null &&
      new Date(s.scheduled_at).getTime() >= now,
  );
  const clusterCandidates: ClusterCandidate[] = upcoming.flatMap((s) => {
    if (!s.scheduled_at || s.property?.status === "off_market") return [];
    return [{
      id: s.id,
      address: s.property?.address ?? null,
      scheduled_at: s.scheduled_at,
    }];
  });
  const availabilityByPropertyId = new Map<string, Availability | null>();
  for (const propertyId of Array.from(
    new Set(
      upcoming
        .map((s) => s.property?.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  )) {
    const { data: avData } = await supabase.rpc("get_public_availability", {
      p_property_id: propertyId,
    });
    availabilityByPropertyId.set(propertyId, avData as Availability | null);
  }
  const slotOptionsByShowingId = new Map<string, SuggestTimeSlotOption[]>();
  for (const showing of upcoming) {
    const propertyId = showing.property?.id;
    const av = propertyId ? availabilityByPropertyId.get(propertyId) : null;
    const options = av
      ? generateSlots(
          { ...av, cluster_candidates: clusterCandidates },
          nowDate,
          {
            excludeShowingId: showing.id,
            relaxLeadForAnchoredDays: true,
          },
        )
          .flatMap((day) =>
            day.slots.map((slot) => ({
              iso: slot.iso,
              label: `${day.dayLabel} · ${slot.label}`,
            })),
          )
          .slice(0, 18)
      : [];
    slotOptionsByShowingId.set(showing.id, options);
  }
  // Oversight (Slice 2): how many UPCOMING viewings are assigned but not yet
  // confirmed with the renter - the "did the agent follow up?" gap surfaced.
  const awaitingConfirmation = upcoming.filter((s) =>
    needsConfirmation(
      deriveCoordinationStatus({
        outcome: s.outcome,
        assignedAgentId: s.assigned_agent_id,
        confirmedAt: s.confirmed_at,
      }),
    ),
  ).length;
  const showingConfirmMode = org.showing_confirm_mode === "agent" ? "agent" : "auto";
  const atRiskShowings =
    showingConfirmMode === "agent"
      ? upcoming.filter((s) =>
          isAtRisk({
            scheduledAtMs: new Date(s.scheduled_at ?? "").getTime(),
            nowMs: now,
            mode: showingConfirmMode,
            confirmed: s.confirmed_at != null,
            outcome: s.outcome,
          }),
        )
      : [];
  const atRiskEmails = Array.from(
    new Set(
      atRiskShowings
        .map((s) => emailKey(s.lead?.email))
        .filter((email): email is string => email != null),
    ),
  );
  const { data: deliveryData } =
    atRiskEmails.length > 0
      ? await supabase
          .from("email_delivery_events")
          .select("email, event, occurred_at")
          .eq("organization_id", org.id)
          .in("email", atRiskEmails)
      : { data: [] };
  const deliveryEventsByEmail = new Map<string, EmailDeliveryEventRow[]>();
  for (const event of (deliveryData ?? []) as EmailDeliveryEventRow[]) {
    const key = emailKey(event.email);
    if (!key) continue;
    const rows = deliveryEventsByEmail.get(key) ?? [];
    rows.push(event);
    deliveryEventsByEmail.set(key, rows);
  }
  const undeliverableAtRiskIds = new Set<string>();
  for (const showing of atRiskShowings) {
    const key = emailKey(showing.lead?.email);
    if (
      key &&
      undeliverableSince(deliveryEventsByEmail.get(key) ?? [], showing.created_at)
    ) {
      undeliverableAtRiskIds.add(showing.id);
    }
  }

  // Suggested agent for the next viewing (S441) — a HINT the operator taps to
  // accept, never an auto-assign. Load-balances over each agent's non-cancelled
  // viewings scheduled THIS org-local week; capacity (when set) takes priority.
  const week = orgWeekWindow(now, timeZone);
  const assignedThisWeek = new Map<string, number>();
  for (const s of all) {
    if (!s.assigned_agent_id || s.outcome === "cancelled" || !s.scheduled_at) continue;
    const t = new Date(s.scheduled_at).getTime();
    if (t >= week.startMs && t < week.endMs) {
      assignedThisWeek.set(
        s.assigned_agent_id,
        (assignedThisWeek.get(s.assigned_agent_id) ?? 0) + 1,
      );
    }
  }
  const suggestCandidates: SuggestCandidate[] = agents
    .filter((a) => !a.archived)
    .map((a) => ({
      id: a.id,
      name: a.name,
      tier: a.tier,
      productTypes: normalizeProductTypes(a.product_types),
      weeklyCapacity: a.weekly_capacity,
      assignedThisWeek: assignedThisWeek.get(a.id) ?? 0,
      archived: false,
    }));
  // No property product-type column exists yet, so productType is left unset
  // (the scorer treats every agent as a generalist). Wiring is in place for when
  // properties gain a type.
  const suggestion: AgentSuggestion | null = suggestShowingAgent(suggestCandidates);
  // "Now" as a datetime-local wall value in the org tz — the reschedule picker's
  // `min`, so an operator can't pick a past time in the UI (the action also
  // rejects it server-side).
  const nowLocalValue = utcToLocalInputValue(new Date().toISOString(), timeZone);

  // Bulk "Assign all unassigned" (S444): the one-tap companion to auto-assign.
  // Show it only when there is something to route AND a roster to route to, and
  // only to a manage_leads viewer (server-gated too). Read the post-run summary
  // the action redirects back with (?assigned / ?full) for the result banner.
  // Count with the SAME open-upcoming predicate the action uses (unassigned +
  // future + outcome null OR 'scheduled') — `upcoming` alone is scheduled-only, so
  // a legacy null-outcome open viewing would be assignable but uncounted (Codex
  // S444 P2).
  const isOpenOutcome = (o: string | null | undefined) => o == null || o === "scheduled";
  const unassignedUpcomingCount = all.filter(
    (s) =>
      !s.assigned_agent_id &&
      s.scheduled_at != null &&
      new Date(s.scheduled_at).getTime() >= now &&
      isOpenOutcome(s.outcome),
  ).length;
  const hasActiveAgents = activeAgentOptions.length > 0;
  const showBulkAssign =
    canAssign && hasActiveAgents && unassignedUpcomingCount > 0;
  const proposalParam =
    typeof searchParams?.proposal === "string" ? searchParams.proposal : null;
  const assignedParam =
    typeof searchParams?.assigned === "string" ? Number(searchParams.assigned) : null;
  const assignedShown =
    assignedParam != null && Number.isFinite(assignedParam) ? assignedParam : null;
  const fullShown =
    typeof searchParams?.full === "string" && Number.isFinite(Number(searchParams.full))
      ? Number(searchParams.full)
      : 0;
  const byRecent = (a: ShowingRow, b: ShowingRow) =>
    new Date(b.scheduled_at ?? 0).getTime() -
    new Date(a.scheduled_at ?? 0).getTime();
  // Cancelled viewings are pulled into their own group: a cancelled viewing whose
  // date is still in the future reads as misleading under a date-based "Past"
  // heading, so it never belongs there regardless of when it was scheduled.
  const cancelled = all
    .filter((s) => s.outcome === "cancelled")
    .sort(byRecent);
  // Past & closed = everything that isn't upcoming and isn't cancelled: viewings
  // that already happened (attended / no-show) plus scheduled ones whose time
  // has passed. This grouping is now genuinely "done", not just "before now".
  const past = all
    .filter((s) => !upcoming.includes(s) && s.outcome !== "cancelled")
    .sort(byRecent);

  // Route view: when clustering is on, group upcoming showings into building+day
  // blocks (2+ showings) so the agent sees what's grouped where.
  const blocks = org.clustering_enabled
    ? groupShowingsIntoBlocks(
        upcoming.map((s) => ({
          scheduled_at: s.scheduled_at,
          address: s.property?.address ?? null,
        })),
        timeZone,
      ).filter((b) => b.count >= 2)
    : [];

  return (
    <div>
      <PageHeader
        icon={<Icons.calendar />}
        eyebrow="Daily work"
        title="Viewings"
        subtitle="Viewings renters booked online, plus ones you scheduled. Mark the outcome after each one to keep your renter list accurate."
      />

      <div className="mb-6 -mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link
          href="/dashboard/availability"
          className="text-sm font-medium text-brand hover:underline"
        >
          Set viewing times →
        </Link>
        {canManageAgents && (
          <Link
            href="/dashboard/showing-agents"
            className="text-sm font-medium text-brand hover:underline"
          >
            Manage showing agents →
          </Link>
        )}
        <CalendarFeedLink url={calendarFeedUrl({ kind: "org", orgId: org.id })} />
      </div>

      {proposalParam && (
        <div className="mb-6 -mt-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
          {proposalParam === "sent"
            ? "Suggested times sent to the renter."
            : proposalParam === "taken"
              ? "One of those times is no longer available. Pick from the current open slots."
              : proposalParam === "closed"
                ? "That viewing is already closed, so it cannot be rescheduled."
                : proposalParam === "invalid"
                  ? "Pick 1-3 open times before sending a suggestion."
                  : "We could not send those suggested times. Please try again."}
        </div>
      )}

      {assignedShown != null && (
        <div className="mb-6 -mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {assignedShown === 0
            ? "No viewings were assigned."
            : `Assigned ${assignedShown} ${
                assignedShown === 1 ? "viewing" : "viewings"
              } to your showing agents.`}
          {fullShown > 0 &&
            ` ${fullShown} left unassigned, every agent was at capacity for that week.`}
        </div>
      )}

      {showBulkAssign && (
        <form action={assignAllUnassigned} className="mb-6 -mt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand/30 bg-brand/5 px-3 py-1.5 text-sm font-medium text-brand hover:bg-brand/10"
          >
            Assign {unassignedUpcomingCount} unassigned{" "}
            {unassignedUpcomingCount === 1 ? "viewing" : "viewings"}
          </button>
        </form>
      )}

      {blocks.length > 0 && (
        <div className="mb-8">
          <SectionHeading>Grouped by building</SectionHeading>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {blocks.map((b) => (
              <li
                key={b.key}
                className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <p className="text-sm font-semibold text-gray-900">
                  {b.buildingLabel}
                </p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {fmtDayShort(b.startIso, timeZone)} ·{" "}
                  {fmtClock(b.startIso, timeZone)} – {fmtClock(b.endIso, timeZone)}
                </p>
                <span className="mt-2 inline-block rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                  {b.count} viewings
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showingConfirmMode === "agent" && (
        <AtRiskBoard
          rows={atRiskShowings}
          timeZone={timeZone}
          undeliverableShowingIds={undeliverableAtRiskIds}
        />
      )}

      <Section
        title={`Upcoming (${upcoming.length})`}
        rows={upcoming}
        empty={
          <EmptyState
            icon={<Icons.calendar className="h-5 w-5" />}
            title="No upcoming viewings yet"
            description={
              hasViewingTimes
                ? "Your viewing hours are set. When a renter books, the viewing shows up here."
                : "Set your weekly availability so renters can book their own viewings online. Confirmed viewings appear here."
            }
            cta={
              hasViewingTimes
                ? { href: "/dashboard/availability", label: "See viewing hours" }
                : { href: "/dashboard/availability", label: "Set availability" }
            }
          />
        }
        timeZone={timeZone}
        agentOptions={activeAgentOptions}
        agentLabelById={agentLabelById}
        agentContactById={agentContactById}
        canAssign={canAssign}
        canSuggestTimes={canSuggestTimes}
        suggestion={suggestion}
        allowReschedule
        nowLocalValue={nowLocalValue}
        slotOptionsByShowingId={slotOptionsByShowingId}
        note={
          // S710 audit: the unconfirmed box above already lists these; the
          // note only repeats it when that box is showing them.
          canAssign &&
          awaitingConfirmation > 0 &&
          !(showingConfirmMode === "agent" && atRiskShowings.length > 0) ? (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
              {awaitingConfirmation} assigned{" "}
              {awaitingConfirmation === 1 ? "viewing is" : "viewings are"} awaiting
              confirmation with the renter.
            </p>
          ) : undefined
        }
      />
      <Section
        title="Past & closed"
        rows={past}
        empty={
          <EmptyState
            icon={<Icons.check className="h-5 w-5" />}
            title="No past viewings yet"
            description="Once renters attend, mark each outcome here (attended or no-show) to keep your renter list accurate."
          />
        }
        timeZone={timeZone}
        agentOptions={activeAgentOptions}
        agentLabelById={agentLabelById}
        agentContactById={agentContactById}
        canAssign={canAssign}
      />
      {cancelled.length > 0 && (
        <Section
          title={`Cancelled (${cancelled.length})`}
          rows={cancelled}
          timeZone={timeZone}
          agentOptions={activeAgentOptions}
          agentLabelById={agentLabelById}
          agentContactById={agentContactById}
          canAssign={canAssign}
        />
      )}
    </div>
  );
}

function AtRiskBoard({
  rows,
  timeZone,
  undeliverableShowingIds,
}: {
  rows: ShowingRow[];
  timeZone: string;
  undeliverableShowingIds: Set<string>;
}) {
  return (
    <div className="mb-8">
      <SectionHeading>Unconfirmed viewings (next 48h)</SectionHeading>
      {/* S528 send-clarity legend: say up front which buttons email people, so
          the operator never has to guess what a click sends. */}
      {rows.length > 0 && (
        <p className="mb-2 text-xs text-gray-500">
          &ldquo;Mark confirmed&rdquo; only records it, no message.
          &ldquo;Nudge renter&rdquo; emails the renter a confirm link now.
          &ldquo;Cancel and reopen time&rdquo; cancels the booking and reopens the slot.
          &ldquo;Email bouncing&rdquo; means the reminder did not reach the renter; call them.
        </p>
      )}
      {rows.length === 0 ? (
        <div className="rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-500 shadow-sm">
          No unconfirmed viewings in the next 48 hours.
        </div>
      ) : (
        <ul className="divide-y divide-amber-100 rounded-2xl border border-amber-200 bg-amber-50/60 shadow-sm">
          {rows.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-950">
                  {fmt(s.scheduled_at, timeZone)}
                </p>
                <p className="truncate text-xs text-amber-800">
                  {s.lead ? (
                    <Link
                      href={`/dashboard/leads/${s.lead.id}`}
                      className="font-medium text-amber-900 hover:underline"
                    >
                      <span translate="no" className="notranslate">{s.lead.name || s.lead.email || "Renter"}</span>
                    </Link>
                  ) : (
                    "Renter"
                  )}
                  {s.property ? <> · <span translate="no" className="notranslate">{s.property.address}</span></> : null}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {undeliverableShowingIds.has(s.id) && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700">
                    <Icons.mail className="h-3.5 w-3.5" />
                    Email bouncing - call them
                  </span>
                )}
                <form action={confirmShowingByOperator}>
                  <input type="hidden" name="id" value={s.id} />
                  <button
                    type="submit"
                    // S528: same verb as the per-row ConfirmControl; records
                    // only, sends nothing.
                    title="Records the confirmation. No message is sent."
                    className="inline-flex items-center gap-1 rounded-lg border border-green-300 bg-white px-2.5 py-1.5 text-xs font-medium text-green-700 transition hover:bg-green-50"
                  >
                    <Icons.check className="h-3.5 w-3.5" />
                    Mark confirmed
                  </button>
                </form>
                <form action={nudgeRenterForConfirmation}>
                  <input type="hidden" name="id" value={s.id} />
                  <button
                    type="submit"
                    title="Emails the renter a confirm-your-viewing link now"
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-800 transition hover:bg-amber-100"
                  >
                    <Icons.mail className="h-3.5 w-3.5" />
                    Nudge renter
                  </button>
                </form>
                <form action={releaseUnconfirmedShowingByOperator}>
                  <input type="hidden" name="id" value={s.id} />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50"
                  >
                    <Icons.calendar className="h-3.5 w-3.5" />
                    Cancel and reopen time
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Section({
  title,
  rows,
  empty,
  timeZone,
  agentOptions,
  agentLabelById,
  agentContactById,
  canAssign,
  canSuggestTimes,
  suggestion,
  allowReschedule,
  nowLocalValue,
  slotOptionsByShowingId,
  note,
}: {
  title: string;
  rows: ShowingRow[];
  empty?: React.ReactNode;
  timeZone: string;
  agentOptions: AgentOption[];
  agentLabelById: Map<string, string>;
  agentContactById: Map<string, { name: string; phone: string | null }>;
  canAssign: boolean;
  canSuggestTimes?: boolean;
  suggestion?: AgentSuggestion | null;
  allowReschedule?: boolean;
  nowLocalValue?: string;
  slotOptionsByShowingId?: Map<string, SuggestTimeSlotOption[]>;
  note?: React.ReactNode;
}) {
  return (
    <div className="mb-8">
      <SectionHeading>{title}</SectionHeading>
      {note ?? null}
      {rows.length === 0 ? (
        empty ?? null
      ) : (
        <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
          {rows.map((s) => {
            const fb = s.feedback?.[0];
            // The assignment picker offers active agents; if this viewing is
            // assigned to an agent who's since been archived, surface that agent
            // as an extra option so the row reads correctly (not "Unassigned").
            const assignedLabel = s.assigned_agent_id
              ? agentLabelById.get(s.assigned_agent_id)
              : null;
            const rowAgentOptions =
              s.assigned_agent_id &&
              !agentOptions.some((o) => o.id === s.assigned_agent_id)
                ? [
                    ...agentOptions,
                    {
                      id: s.assigned_agent_id,
                      label: `${assignedLabel ?? "Agent"} (archived)`,
                    },
                  ]
                : agentOptions;
            const contact = s.assigned_agent_id
              ? agentContactById.get(s.assigned_agent_id)
              : null;
            // tel:/sms: want just digits and a leading +; the stored phone is
            // free text so strip everything else.
            const contactDigits = contact?.phone
              ? contact.phone.replace(/[^\d+]/g, "")
              : "";
            const coordStatus = deriveCoordinationStatus({
              outcome: s.outcome,
              assignedAgentId: s.assigned_agent_id,
              confirmedAt: s.confirmed_at,
            });
            const canManageShowing = canAssignShowing(s.outcome);
            const showAssignment = Boolean(
              (canManageShowing && canAssign) ||
                (canManageShowing && !canAssign && assignedLabel),
            );
            const showConfirm =
              canAssign &&
              (coordStatus === "awaiting_confirmation" ||
                coordStatus === "confirmed");
            const showReschedule =
              allowReschedule &&
              canAssign &&
              canManageShowing &&
              Boolean(s.scheduled_at);
            const showSuggestTimes =
              allowReschedule &&
              canSuggestTimes &&
              canManageShowing &&
              Boolean(s.scheduled_at) &&
              Boolean(s.property?.id);
            const showContact = Boolean(contact && contactDigits !== "");
            const hasSecondaryActions =
              showAssignment ||
              showConfirm ||
              showReschedule ||
              showSuggestTimes ||
              showContact;
            return (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">
                    {fmt(s.scheduled_at, timeZone)}
                  </p>
                  <p className="truncate text-xs text-gray-500">
                    {s.lead ? (
                      <Link
                        href={`/dashboard/leads/${s.lead.id}`}
                        className="text-brand hover:underline"
                      >
                        <span translate="no" className="notranslate">{s.lead.name || s.lead.email || "Renter"}</span>
                      </Link>
                    ) : (
                      "Renter"
                    )}
                    {s.property ? <> · <span translate="no" className="notranslate">{s.property.address}</span></> : null}
                  </p>
                  {fb && fb.rating != null && (
                    <p className="mt-1 text-xs">
                      <Stars rating={fb.rating} />
                      {fb.comments ? (
                        <span className="ml-2 text-gray-500">“{fb.comments}”</span>
                      ) : null}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <OutcomeSelect showingId={s.id} outcome={s.outcome} />

                  <div className="hidden flex-col items-end gap-1.5 sm:flex">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {canManageShowing && canAssign && (
                        <AssignSelect
                          showingId={s.id}
                          assignedAgentId={s.assigned_agent_id}
                          agents={rowAgentOptions}
                          suggestion={
                            !s.assigned_agent_id &&
                            suggestion &&
                            rowAgentOptions.some((o) => o.id === suggestion.agentId)
                              ? suggestion
                              : null
                          }
                        />
                      )}
                      {canManageShowing && !canAssign && assignedLabel && (
                        <span className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-600">
                          {assignedLabel}
                        </span>
                      )}
                    </div>
                    {showConfirm && (
                      <ConfirmControl showingId={s.id} status={coordStatus} />
                    )}
                    {showReschedule && s.scheduled_at && (
                      <RescheduleControl
                        showingId={s.id}
                        defaultLocalValue={utcToLocalInputValue(
                          s.scheduled_at,
                          timeZone,
                        )}
                        minLocalValue={nowLocalValue ?? ""}
                      />
                    )}
                    {showReschedule && s.scheduled_at && <CancelControl showingId={s.id} />}
                    {showSuggestTimes && s.scheduled_at && s.property?.id && (
                      <SuggestTimeControl
                        showingId={s.id}
                        slots={slotOptionsByShowingId?.get(s.id) ?? []}
                      />
                    )}
                    {contact && contactDigits !== "" && (
                      <p className="text-xs text-gray-500">
                        <span translate="no" className="notranslate">{contact.name}</span>:{" "}
                        <a
                          href={`sms:${contactDigits}`}
                          className="font-medium text-brand hover:underline"
                        >
                          Text
                        </a>
                        {" · "}
                        <a
                          href={`tel:${contactDigits}`}
                          className="font-medium text-brand hover:underline"
                        >
                          Call
                        </a>
                      </p>
                    )}
                  </div>

                  {hasSecondaryActions && (
                    <details className="text-right text-xs sm:hidden">
                      <summary className="cursor-pointer list-none rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 font-medium text-gray-700">
                        More actions
                      </summary>
                      <div className="mt-2 flex flex-col items-end gap-2 rounded-xl border border-gray-200 bg-gray-50 p-2">
                        {canManageShowing && canAssign && (
                          <AssignSelect
                            showingId={s.id}
                            assignedAgentId={s.assigned_agent_id}
                            agents={rowAgentOptions}
                            suggestion={
                              !s.assigned_agent_id &&
                              suggestion &&
                              rowAgentOptions.some((o) => o.id === suggestion.agentId)
                                ? suggestion
                                : null
                            }
                            idSuffix="mobile"
                          />
                        )}
                        {canManageShowing && !canAssign && assignedLabel && (
                          <span className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600">
                            {assignedLabel}
                          </span>
                        )}
                        {showConfirm && (
                          <ConfirmControl showingId={s.id} status={coordStatus} />
                        )}
                        {showReschedule && s.scheduled_at && (
                          <RescheduleControl
                            showingId={s.id}
                            defaultLocalValue={utcToLocalInputValue(
                              s.scheduled_at,
                              timeZone,
                            )}
                            minLocalValue={nowLocalValue ?? ""}
                          />
                        )}
                        {showReschedule && s.scheduled_at && <CancelControl showingId={s.id} />}
                        {showSuggestTimes && s.scheduled_at && s.property?.id && (
                          <SuggestTimeControl
                            showingId={s.id}
                            slots={slotOptionsByShowingId?.get(s.id) ?? []}
                          />
                        )}
                        {contact && contactDigits !== "" && (
                          <p className="text-xs text-gray-500">
                            <span translate="no" className="notranslate">{contact.name}</span>:{" "}
                            <a
                              href={`sms:${contactDigits}`}
                              className="font-medium text-brand hover:underline"
                            >
                              Text
                            </a>
                            {" · "}
                            <a
                              href={`tel:${contactDigits}`}
                              className="font-medium text-brand hover:underline"
                            >
                              Call
                            </a>
                          </p>
                        )}
                      </div>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
