import Link from "next/link";
import { hasPhoneReplyRenter } from "@/lib/reply-kit-server";
import { answeredLeadIds } from "@/lib/lead-answered";
import { countViewingTimes } from "@/lib/viewing-times-count";
import { createClient, getRequestUser } from "@/lib/supabase/server";
import { early } from "@/lib/early";
import { getCurrentOrg } from "@/lib/org";
import {
  PIPELINE_STAGES,
  statusLabel,
  needsReply,
  needsReplyToday,
  type LeadStatus,
} from "@/lib/pipeline";
import {
  buildLaunchChecklist,
  isReplyToConfigured,
} from "@/lib/onboarding";
import { envFlagEnabled } from "@/lib/auto-listing-copy";
import { computeOnboardingState } from "@/lib/onboarding-wizard";
import { orgHasConnectedSite } from "@/lib/sites-setup";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import { distributionWizardEnabled } from "@/lib/stage-wizard-nav";
import { overListingCapNotice, listingCapForPlan } from "@/lib/billing";
import { readActiveFillPackRentals } from "@/lib/fill-pack";
import {
  SectionHeading,
  EmptyState,
  StatusChip,
  StatCard,
  PageHeader,
  leadStatusTone,
} from "@/components/ui";
import { Icons } from "@/components/icons";
import { LaunchChecklist } from "./launch-checklist";
import { loadWhoPaid, whoPaidHeadline } from "@/lib/who-paid-server";
import { loadTenantFirst } from "@/lib/tenant-first-server";
import { monthWords } from "@/lib/who-paid";
import { formatMoneyCents } from "@/lib/payments";
import { GettingStartedCard } from "./getting-started-card";
import { BookingLinkCard } from "./replies/booking-link-card";
import { BOOKING_LINK_FROM_MARKETPLACE, bookingLinkReplyText, bookingLinkUrl } from "@/lib/booking-link";
import { deriveRentIncrease, lastIncreaseUnknown } from "@/lib/rent-increase";
import { loadGuidelineLookup } from "@/lib/guideline-server";
import { RentIncreaseRow } from "@/components/rent-increase-card";
import { buildTodayLane, weekHint } from "@/lib/dashboard-today";
import { VIEWING_PRESETS, presetOpenedNotice, repeatSummary } from "@/lib/viewing-presets";
import { openLastWeekTimes, openViewingPreset } from "./availability/actions";
import { loadBuildingDays, loadLastWeekTimes } from "@/lib/last-week-times";
import { TodayLane } from "./today-lane";
import {
  resolveAssignedView,
  type AssignedView,
} from "@/lib/dashboard-assigned";
import { leaseTermShiftEnabled } from "@/lib/rent-adjustments-server";
import { listChannelTileStatuses } from "@/app/dashboard/properties/actions";
import { isHiddenForOrg } from "@/lib/posting-lanes";
import { droppedAdNotices, type DroppedAdNotice } from "@/lib/site-row-notes";
import { loadPostingCoverage } from "@/lib/posting-coverage-load";
import { needsYouNotices } from "@/lib/needs-you";
import { loadSiteWork } from "@/lib/site-work-waiting-server";
import { isSiteSigninChannel } from "@/lib/site-signin";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { hasRenterEmails, renterEmailNotices, type RenterEmailNotice } from "@/lib/renter-emails";
import { readLiveEmailSites, readRenterEmailEvents } from "@/lib/renter-emails-read";
import { portalInboxSites } from "@/lib/portal-inbox";
import { NeedsYouCards } from "./needs-you-cards";
import { ComingVacantCards } from "./coming-vacant-cards";
import { deriveComingVacant, type ComingVacant } from "@/lib/coming-vacant";
import { rentalClosesFollowUps } from "@/lib/lead-detail";
import { latestStages } from "@/lib/unit-progress-latest";
import { mismatchChip } from "@/lib/screening";
import { stageChip, STAGE_TONE_CLASS } from "@/lib/unit-progress";
import { shortAddress } from "@/lib/posting-coverage";
import { expiredDatedLines } from "@/lib/dated-lines";
import { requestNow } from "@/lib/request-time";

export const dynamic = "force-dynamic";

type LeadRow = {
  id: string;
  name: string | null;
  email: string | null;
  source: string | null;
  status: LeadStatus;
  created_at: string;
  property_id: string | null;
  qualified_out: boolean;
  qualify_out_reasons?: string[] | null;
  next_action_at?: string | null;
  property: { address: string; status?: string | null } | null;
};

const OPEN_STATUSES: LeadStatus[] = [
  "new",
  "replied",
  "contacted",
  "booked",
  "showed",
  "applied",
];

type OverviewPageProps = {
  searchParams?: Promise<{ assigned?: string | string[]; opened?: string; added?: string }>;
};

function assignedToggleClass(view: AssignedView, target: AssignedView) {
  const active = view === target;
  return `inline-flex min-w-[6.5rem] items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition ${
    active
      ? "bg-gray-900 text-white shadow-sm"
      : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
  }`;
}

export default async function OverviewPage(props: OverviewPageProps) {
  const searchParams = await props.searchParams;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;
  const onboardingWizardEnabled = envFlagEnabled(
    process.env.ONBOARDING_WIZARD_ENABLED,
  );
  const timeZone = org.booking_timezone ?? "America/Toronto";
  // S869c: the account's one booking link (app/v/[slug]).
  const bookingAppUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com").replace(/\/+$/, "");
  const bookingLink = bookingLinkUrl(bookingAppUrl, org.slug);
  const bookingLinkMarketplace = bookingLinkUrl(bookingAppUrl, org.slug, BOOKING_LINK_FROM_MARKETPLACE);
  const user = await getRequestUser();
  const { data: myAgentRows } = org
    ? await supabase
        .from("showing_agents")
        .select("id")
        .eq("user_id", user?.id ?? "00000000-0000-0000-0000-000000000000")
        .eq("organization_id", org.id)
        .eq("archived", false)
        .limit(1)
    : { data: null };
  const myAgentId: string | null =
    (myAgentRows as { id: string }[] | null)?.[0]?.id ?? null;
  const hasLinkedAgent = myAgentId != null;
  let preferred: AssignedView | null = null;
  if (hasLinkedAgent && org && user) {
    const { data: prefRows } = await supabase
      .from("user_preferences")
      .select("default_assigned_view")
      .eq("user_id", user.id)
      .eq("organization_id", org.id)
      .limit(1);
    const v = (
      prefRows as { default_assigned_view: string | null }[] | null
    )?.[0]?.default_assigned_view;
    preferred = v === "team" || v === "mine" ? v : null;
  }
  const assignedView = resolveAssignedView({
    hasLinkedAgent,
    param: searchParams?.assigned,
    preferred,
  });

  let upcomingShowingsQuery = supabase
    .from("showings")
    .select(
      "id, scheduled_at, outcome, lead:leads(id, name, email), property:properties(address)",
    )
    .eq("organization_id", org.id)
    .eq("outcome", "scheduled")
    .gte("scheduled_at", new Date().toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(5);
  if (assignedView === "mine" && myAgentId) {
    upcomingShowingsQuery = upcomingShowingsQuery.eq(
      "assigned_agent_id",
      myAgentId,
    );
  }

  let awaitingConfirmationQuery = supabase
    .from("showings")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .not("assigned_agent_id", "is", null)
    .is("confirmed_at", null)
    .gte("scheduled_at", new Date().toISOString())
    .or("outcome.is.null,outcome.eq.scheduled");
  if (assignedView === "mine" && myAgentId) {
    awaitingConfirmationQuery = awaitingConfirmationQuery.eq(
      "assigned_agent_id",
      myAgentId,
    );
  }
  const onboardingTenancyCountQuery = onboardingWizardEnabled
    ? supabase
        .from("tenancies")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id)
    : Promise.resolve({ count: 0 });
  const onboardingRowQuery = onboardingWizardEnabled
    ? supabase
        .from("organization_onboarding")
        .select("dismissed_at, rail_step_done_at")
        .eq("organization_id", org.id)
        .maybeSingle()
    : Promise.resolve({ data: null });

  // RLS admits every org the caller belongs to; selected-org filtering keeps the
  // dashboard anchored to the active client/org.
  // S839c: these do not depend on each other, so they start together here
  // and are awaited where they are used (lib/early.ts).
  const turnoverPropsEarly = early(supabase
    .from("properties")
    .select("id, address, status")
    .eq("organization_id", org.id)
    .is("archived_at", null)
    .limit(300));
  const turnoverLivePostsEarly = early(supabase
    .from("listing_posts")
    .select("property_id, url")
    .eq("organization_id", org.id)
    .eq("status", "live")
    .limit(1000));
  const overviewGuidelineEarly = early(loadGuidelineLookup(supabase));
  const byRequestRowEarly = early(supabase
    .from("organizations")
    .select("viewings_by_request")
    .eq("id", org.id)
    .maybeSingle());
  const agentCountEarly = early(supabase
    .from("showing_agents")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .eq("archived", false));
  const rentFailedCountEarly = early(supabase
    .from("tenancies")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .in("stripe_subscription_status", ["past_due", "unpaid"]));
  const siteTilesEarly = early(listChannelTileStatuses(org.id));
  const robotAccessEarly = early(readRobotPostingAccess(supabase, org.id));
  const leavingRowsEarly = early(supabase
    .from("tenancies")
    .select(
      "id, property_id, start_date, end_date, renewal_intent, move_out_date, property:properties(id, address, status, available_date, viewing_earliest_date, archived_at)",
    )
    .eq("organization_id", org.id)
    .eq("status", "active")
    .or("renewal_intent.eq.leaving,move_out_date.not.is.null"));
  const liveTextEarly = early(supabase
      .from("properties")
      .select("id, address, description")
      .eq("organization_id", org.id)
      .eq("status", "available")
      .is("archived_at", null)
      .not("description", "is", null)
      .limit(100));
  // S841b: the Today timing log on Agile (c3f647c) showed these waiting one
  // after another, about 0.6 s of the page's 1.0 s. None needs another's
  // answer, so they start here with the rest (lib/early.ts).
  const weekAgoIsoEarly = new Date(requestNow() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const weekViewingsEarly = early(Promise.all([
    supabase
      .from("showings")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .gte("created_at", weekAgoIsoEarly),
    supabase
      .from("showings")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .eq("outcome", "attended")
      .gte("scheduled_at", weekAgoIsoEarly),
  ]));
  const turnoverStagesEarly = early(turnoverPropsEarly.then(({ data }) =>
    latestStages(supabase, org.id, ((data ?? []) as { id: string }[]).map((r) => r.id)),
  ));
  const openViewingTimesEarly = early(countViewingTimes(supabase, org.id, timeZone));
  // S805: an ad a site took down while the rental is still available.
  const droppedAdsEarly = early(robotAccessEarly.then(async (access) => {
    if (!access.setup) return null;
    const coverage = await loadPostingCoverage(supabase, org.id, access.allowed);
    const gapIds = coverage.rows.filter((r) => r.missingRobot.length > 0).map((r) => r.propertyId);
    if (gapIds.length === 0) return null;
    const { data: removedPosts } = await supabase
      .from("listing_posts")
      .select("property_id, portal, status, notes, created_at")
      .eq("organization_id", org.id)
      .eq("status", "removed")
      .in("property_id", gapIds);
    return { rows: coverage.rows, posts: removedPosts ?? [] };
  }));
  const renterEmailsEarly = early(robotAccessEarly.then((access) =>
    access.setup
      ? Promise.all([readRenterEmailEvents(supabase, org.id), readLiveEmailSites(supabase, org.id)])
      : null,
  ));
  const phoneRepliesEarly = onboardingWizardEnabled ? early(hasPhoneReplyRenter(supabase, org.id)) : null;
  const [
    { data: leads },
    { count: propertyCount },
    { count: availabilityCount },
    { data: showingData },
    { data: tenancyRows },
    { data: availablePropertyRows },
    { data: workOrderRows },
    { count: pendingMessageCount },
    { count: awaitingConfirmationCount },
    { count: listingOnlineCount },
    { count: onboardingTenancyCount },
    { data: onboardingRow },
    { count: availabilityOverrideCount },
    { count: activeRentalCount },
    { count: liveRentalCount },
  ] = await Promise.all([
    supabase
      .from("leads")
      .select(
        "id, name, email, source, status, created_at, property_id, qualified_out, qualify_out_reasons, next_action_at, property:properties(address, status)",
      )
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false }),
    // Total property count — drives the "Add your first rental" checklist step.
    supabase
      .from("properties")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id),
    supabase
      .from("availability_rules")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id),
    upcomingShowingsQuery,
    // Active tenancies — feed the rent-increase rollup (N1 v1, S282). Renders
    // only when something is actionable, so a pure-leasing org never sees it
    // (conditional-visibility rule, like the Money nav).
    supabase
      .from("tenancies")
      .select("id, status, rent_cents, start_date, last_rent_increase_date, property:properties(address, rent_control_exempt)")
      .eq("organization_id", org.id)
      .eq("status", "active"),
    // Most-recent AVAILABLE property — deep-links the "Test your renter inquiry
    // page" checklist step to a public /r page that actually renders. The public
    // page 404s on draft/off-market (get_public_listing excludes them), so
    // linking the newest property of ANY status could point the step at a draft
    // (the S294 preview-broken bug). Null when nothing is live yet → the step
    // falls back to the Properties list.
    supabase
      .from("properties")
      .select("id")
      .eq("organization_id", org.id)
      .eq("status", "available")
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .limit(1),
    // Active maintenance work orders — feed the Overview "needs attention" tile
    // (work-order module Slice 3). Only open/assigned/in_progress jobs; renders
    // only when something is active (conditional-visibility rule).
    supabase
      .from("work_orders")
      .select("id, status, priority")
      .eq("organization_id", org.id)
      .in("status", ["open", "assigned", "in_progress"]),
    // Pending tenant-message drafts awaiting approval (approve-to-send drip,
    // S341). Drives a conditional Overview rollup → /dashboard/messages. Renders
    // only when something is waiting (conditional-visibility rule), so the whole
    // approval-gated drip stays invisible until a draft exists.
    supabase
      .from("pending_tenant_messages")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .eq("status", "pending"),
    // Upcoming viewings that are assigned to a showing agent but not yet confirmed
    // with the renter (the awaiting_confirmation coordination state, S440 Slice 3).
    // Drives a conditional Overview tile so the lead agent sees at a glance how
    // many routed viewings still need a confirmation — the "did anyone confirm
    // this?" oversight the Howard episode exposed. Renders only when > 0
    // (conditional-visibility rule).
    awaitingConfirmationQuery,
    // Listings actually posted to an external rental site (a live listing_posts
    // row) — completes the "Get your first listing online" checklist step. Real
    // object status, not a self-report: status='live' only.
    supabase
      .from("listing_posts")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .eq("status", "live"),
    onboardingTenancyCountQuery,
    onboardingRowQuery,
    // S702: custom-date viewing hours count as viewing times for the setup
    // checklist (Agile opens one day at a time and has no weekly rule).
    // S742g: only today or later; a past custom date is not a viewing time.
    supabase
      .from("availability_overrides")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .gte("day", new Date().toISOString().slice(0, 10)),
    // S710 audit: the Rentals tile counted archived rentals too (Agile: 12
    // shown, 7 on the Rentals page).
    supabase
      .from("properties")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .is("archived_at", null),
    // S712: rentals live on Vacantless (available, not archived). Completes the
    // "Go live" checklist step on any plan, and drives the over-the-Free-cap
    // notice after a downgrade (we never auto-take ads down).
    supabase
      .from("properties")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .eq("status", "available")
      .is("archived_at", null),
  ]);

  // Open + urgent work-order counts for the Overview tile.
  const activeWorkOrders = (workOrderRows ?? []) as {
    id: string;
    status: string;
    priority: string;
  }[];
  const urgentWorkOrders = activeWorkOrders.filter((w) => w.priority === "urgent");

  const upcomingShowings = (showingData ?? []) as unknown as {
    id: string;
    scheduled_at: string | null;
    lead: { id: string; name: string | null; email: string | null } | null;
    property: { address: string } | null;
  }[];

  // PostgREST types the embedded `property` as an array; it's a to-one relation
  // so the runtime value is a single object (or null). Cast through unknown,
  // matching the upcomingShowings projection above.
  const allLeads = (leads ?? []) as unknown as LeadRow[];
  // S740: renters the auto-reply already answered do not "need a reply".
  const answeredIds = await answeredLeadIds(
    supabase,
    org.id,
    allLeads.filter((l) => l.status === "new").map((l) => l.id),
  );
  const openLeads = allLeads.filter((l) => OPEN_STATUSES.includes(l.status));
  // S710 audit: "Open inquiries 258" counted every renter since May. The tile
  // now counts open renters who asked in the last 30 days.
  const monthAgo = requestNow() - 30 * 24 * 60 * 60 * 1000;
  const activeRecentLeads = openLeads.filter(
    (l) => new Date(l.created_at).getTime() >= monthAgo,
  );
  const weekAgo = requestNow() - 7 * 24 * 60 * 60 * 1000;
  // S712 (Codex review): Lost renters (test checks, scam holds, duplicate
  // copies) stay out of Recent inquiries, its empty state and New this week.
  const inPlayLeads = allLeads.filter((l) => l.status !== "lost");
  const newThisWeek = inPlayLeads.filter(
    (l) => new Date(l.created_at).getTime() >= weekAgo,
  );
  // S793: viewings booked and kept in the same 7 days, for the tile's hint.
  const [{ count: viewingsBookedWeek }, { count: viewingsKeptWeek }] = await weekViewingsEarly;

  // S792: the stage strip counts the last 30 days. All-time totals (109 New
  // since May) read as neglect; older renters stay in Renters.
  const recentLeads = allLeads.filter((l) => new Date(l.created_at).getTime() >= monthAgo);
  const counts: Record<string, number> = {};
  for (const stage of PIPELINE_STAGES) counts[stage] = 0;
  for (const l of recentLeads) counts[l.status] = (counts[l.status] ?? 0) + 1;

  // S792: units in a turnover, with the same stage chip the Rentals list shows.
  const { data: turnoverProps } = await turnoverPropsEarly;
  const turnoverRows = (turnoverProps ?? []) as { id: string; address: string | null; status: string | null }[];
  const turnoverStages = await turnoverStagesEarly;
  const chipNow = new Date();
  // S823b: live ads per unit, so a live unit never reads "Ready to post".
  const { data: turnoverLivePosts } = await turnoverLivePostsEarly;
  const turnoverLiveAds = new Map<string, number>();
  for (const r of (turnoverLivePosts ?? []) as { property_id: string | null; url: string | null }[]) {
    if (r.property_id && r.url?.trim()) turnoverLiveAds.set(r.property_id, (turnoverLiveAds.get(r.property_id) ?? 0) + 1);
  }
  const unitsInProgress = turnoverRows
    .map((r) => ({
      id: r.id,
      address: r.address ?? "A unit",
      chip: stageChip(turnoverStages.get(r.id), chipNow, { liveAds: turnoverLiveAds.get(r.id) ?? 0 }),
    }))
    .filter((u): u is { id: string; address: string; chip: NonNullable<ReturnType<typeof stageChip>> } => u.chip !== null);

  // S807: a unit the crew marked "Ready to post" (or "Photos are in") that is
  // still a private draft waits on whoever posts. One card each on Today.
  const readyToPostCards = turnoverRows
    .filter((r) => r.status === "draft")
    .map((r) => ({ r, latest: turnoverStages.get(r.id) }))
    .filter(({ latest }) => latest && (latest.stage === "ready_to_post" || latest.stage === "photos_in"))
    .slice(0, 5)
    .map(({ r, latest }) => ({
      key: `ready-${r.id}`,
      title: `${shortAddress(r.address ?? "A unit")} is ready to post`,
      line:
        latest!.stage === "ready_to_post"
          ? "Your crew marked it ready. Check the rent and details, then set it live."
          : "Photos are in. Add the rent and details, then set it live.",
      action: { href: `/dashboard/properties/${r.id}`, label: "Open it" },
    }));

  // Rent-increase rollup (N1 v1, S282): the only actionable statuses surface
  // here, most-urgent first. "Today" uses the org's timezone (Ontario default).
  type TenancyRow = {
    id: string;
    rent_cents: number | null;
    start_date: string | null;
    last_rent_increase_date: string | null;
    property: { address: string; rent_control_exempt: boolean | null } | null;
  };
  const today = new Date().toLocaleDateString("en-CA", { timeZone });
  const URGENCY: Record<string, number> = {
    overdue: 0,
    serve_late: 1,
    serve_window: 2,
  };
  const activeTenancyIds = ((tenancyRows ?? []) as { id: string }[]).map((t) => t.id);
  const leaseTermShiftOn = leaseTermShiftEnabled();
  const { data: confirmedRentRows } =
    leaseTermShiftOn && activeTenancyIds.length > 0
      ? await supabase
          .from("tenancy_rent_adjustments")
          .select("tenancy_id")
          .eq("organization_id", org.id)
          .in("tenancy_id", activeTenancyIds)
      : { data: [] };
  const rentConfirmedTenancyIds = new Set(
    ((confirmedRentRows ?? []) as { tenancy_id: string | null }[])
      .map((row) => row.tenancy_id)
      .filter((id): id is string => !!id),
  );
  // S466: back the guideline with the DB (0135) so the overview matches serveN1/the card.
  const overviewGuideline = await overviewGuidelineEarly;
  // S881k: one line on rent for the month, for an account with a lease.
  const rentMonth = `${today.slice(0, 7)}-01`;
  const rentHeadline =
    activeTenancyIds.length > 0
      ? whoPaidHeadline(await loadWhoPaid(supabase, org.id, rentMonth, today), monthWords(rentMonth), formatMoneyCents)
      : null;
  const rentIncreaseAlerts = ((tenancyRows ?? []) as unknown as TenancyRow[])
    .flatMap((t) => {
      if (leaseTermShiftOn && !rentConfirmedTenancyIds.has(t.id)) return [];
      if (t.rent_cents == null || !t.start_date) return [];
      // S881b: the Dates page asks for the missing date; no "serve now" here.
      if (lastIncreaseUnknown({ startDate: t.start_date, lastIncreaseDate: t.last_rent_increase_date }, today)) return [];
      const result = deriveRentIncrease(
        {
          startDate: t.start_date,
          lastIncreaseDate: t.last_rent_increase_date ?? null,
          exempt: t.property?.rent_control_exempt ?? false,
          currentRentCents: t.rent_cents,
          guideline: overviewGuideline,
        },
        today,
      );
      if (!result || !(result.status in URGENCY)) return [];
      return [{ id: t.id, label: t.property?.address ?? "Tenancy", result }];
    })
    .sort(
      (a, b) =>
        URGENCY[a.result.status] - URGENCY[b.result.status] ||
        a.result.earliestEffectiveDate.localeCompare(
          b.result.earliestEffectiveDate,
        ),
    );

  // "Today" action lane (Codex design audit #3): an action-first summary above
  // the stats, built from counts already derived here. Conditional-visibility —
  // only nonzero signals appear; an empty lane renders an "all caught up" state.
  const viewingsToday = upcomingShowings.filter(
    (s) =>
      s.scheduled_at &&
      new Date(s.scheduled_at).toLocaleDateString("en-CA", { timeZone }) ===
        today,
  ).length;
  // S740 (review item 1): live rentals with no viewing time open.
  const viewingTimesCounted = await openViewingTimesEarly;
  const openViewingTimes =
    (liveRentalCount ?? 0) > 0 ? viewingTimesCounted : 1;
  // S828c: a landlord who books each viewing themselves is not asked to open times.
  const { data: byRequestRow } = await byRequestRowEarly;
  const viewingsByRequest =
    (byRequestRow as { viewings_by_request?: boolean } | null)?.viewings_by_request === true;
  const notBookedRecent = allLeads.filter(
    (l) =>
      (l.status === "new" || l.status === "replied" || l.status === "contacted") &&
      !!l.created_at &&
      requestNow() - new Date(l.created_at).getTime() <= 14 * 24 * 60 * 60 * 1000,
  ).length;
  // S804: offer the account's own last week before the fixed presets.
  const lastWeekTimes =
    openViewingTimes === 0 ? await loadLastWeekTimes(supabase, org.id, timeZone) : [];
  const lastWeekSummary =
    lastWeekTimes.length > 0 ? repeatSummary(lastWeekTimes, await loadBuildingDays(supabase, org.id)) : null;
  const presetNotice = presetOpenedNotice(
    searchParams?.opened ?? null,
    searchParams?.added != null ? Number(searchParams.added) : null,
  );
  const { count: agentCount } = await agentCountEarly;
  const hasShowingAgents = (agentCount ?? 0) > 0;
  // S835b (REVIEW-S835 finding 5): rent debits that failed and are still unpaid.
  const { count: rentFailedCount } = await rentFailedCountEarly;
  const todayItems = buildTodayLane({
    rentPaymentsFailed: rentFailedCount ?? 0,
    noViewingTimes: openViewingTimes === 0 && !viewingsByRequest ? { waiting: notBookedRecent } : null,
    // S708: only leads from the last 14 days; older `new` leads stay in Renters.
    inquiriesNeedingReply: allLeads.filter((l) =>
      needsReplyToday(l.status, l.created_at, requestNow(), answeredIds.has(l.id)),
    ).length,
    // S702: a renter whose viewing was cancelled goes back to "contacted" with a
    // follow-up due today; without this the lane said "all caught up".
    followUpsDue: allLeads.filter(
      (l) =>
        (l.status === "contacted" || l.status === "replied") &&
        !!l.next_action_at &&
        !rentalClosesFollowUps(l.property?.status) &&
        l.next_action_at.slice(0, 10) <= today,
    ).length,
    viewingsToday,
    messagesAwaitingApproval: pendingMessageCount ?? 0,
    rentIncreasesOverdue: rentIncreaseAlerts.filter(
      (a) => a.result.status === "overdue" || a.result.status === "serve_late",
    ).length,
    urgentWorkOrders: urgentWorkOrders.length,
  });

  const checklist = buildLaunchChecklist({
    propertyCount: propertyCount ?? 0,
    listingOnlineCount: listingOnlineCount ?? 0,
    wizardEnabled: process.env.DISTRIBUTION_WIZARD_ENABLED === "1",
    // S710: dated hours count too, as in the setup checklist below.
    availabilityWindowCount: (availabilityCount ?? 0) + (availabilityOverrideCount ?? 0),
    replyToConfigured: org ? isReplyToConfigured(org) : false,
    leadCount: allLeads.length,
    // S712: "Go live" completes on the first live rental, on any plan.
    liveRentalCount: liveRentalCount ?? 0,
    firstPropertyId:
      (availablePropertyRows as { id: string }[] | null)?.[0]?.id ?? null,
  });

  // A brand-new org (nothing done yet) sees the full setup card up top — that's
  // the whole job on day one. Once setup is under way, demote it: the Overview
  // banner + "Today" lane own the first fold and the checklist becomes a slim
  // collapsible strip below, so a returning landlord lands on what needs them
  // today rather than a setup checklist (Codex QA #1).
  const setupStarted = checklist.completedCount > 0 && !checklist.allComplete;
  const showFullChecklistOnTop =
    !onboardingWizardEnabled &&
    !checklist.allComplete &&
    checklist.completedCount === 0;
  const showCompactChecklist =
    !onboardingWizardEnabled && setupStarted;
  const onboardingPostLease = onboardingWizardEnabled
    ? await orgShowsPostLease(supabase, org.id)
    : true;
  // S760: the "Connect your rental sites" step. S761: the same tile states
  // feed the "signed you out" cards above the lane.
  const siteTiles = await siteTilesEarly;
  const siteStateByChannel: Record<string, string> = {};
  for (const t of siteTiles) if (!isHiddenForOrg(t.channel, org.id)) siteStateByChannel[t.channel] = t.state;
  const onboardingHasConnectedSite = onboardingWizardEnabled ? orgHasConnectedSite(siteStateByChannel) : false;
  const robotAccess = await robotAccessEarly;
  // S770 (REVIEW-S770 section 6): units a tenant is leaving. Two sources,
  // both the tenant's own word: a recorded move-out date, or "leaving" on the
  // renewal check-in. One pure rule (lib/coming-vacant) for the card and the
  // click. Only active tenancies; the rule drops anything over 30 days past.
  const { data: leavingRows } = await leavingRowsEarly;
  const comingVacant: ComingVacant[] = [];
  for (const r of (leavingRows ?? []) as unknown as {
    id: string;
    property_id: string;
    start_date: string | null;
    end_date: string | null;
    renewal_intent: string | null;
    move_out_date: string | null;
    property: {
      id: string;
      address: string;
      status: string | null;
      available_date: string | null;
      viewing_earliest_date: string | null;
      archived_at: string | null;
    } | null;
  }[]) {
    if (!r.property || r.property.archived_at) continue;
    const cv = deriveComingVacant(
      {
        tenancyId: r.id,
        propertyId: r.property.id,
        address: r.property.address,
        startDate: r.start_date,
        endDate: r.end_date,
        renewalIntent: (r.renewal_intent as "staying" | "leaving" | "unsure" | null) ?? null,
        moveOutDate: r.move_out_date,
        propertyStatus: r.property.status,
        availableDate: r.property.available_date,
        viewingEarliestDate: r.property.viewing_earliest_date,
      },
      today,
    );
    if (cv) comingVacant.push(cv);
  }
  comingVacant.sort((a, b) => a.daysUntilVacant - b.daysUntilVacant);

  // S841d: a signed-out site earns its card only when an ad is waiting to go
  // up, change, come down or renew there (lib/site-work-waiting). Read only
  // when a site is signed out, so a normal day costs no extra question.
  const anySiteSignedOut = Object.values(siteStateByChannel).some((st) => st === "dead_session");
  const siteWork = robotAccess.setup && anySiteSignedOut ? await loadSiteWork(supabase, org.id, timeZone) : null;
  const needsYou = needsYouNotices({
    postingAllowed: robotAccess.setup,
    tileStateByChannel: siteStateByChannel,
    hiddenFor: (c) => isHiddenForOrg(c, org.id),
    nothingWaiting: (c) => (siteWork && isSiteSigninChannel(c) ? !siteWork[c].waiting : false),
  });
  // S805: an ad a site took down while the rental is still available.
  let droppedAds: DroppedAdNotice[] = [];
  const droppedAdsData = await droppedAdsEarly;
  if (droppedAdsData) {
    droppedAds = droppedAdNotices({
      rows: droppedAdsData.rows,
      posts: droppedAdsData.posts as Parameters<typeof droppedAdNotices>[0]["posts"],
      shortAddress,
      nowISO: new Date().toISOString(),
    });
  }
  // S806 (REVIEW-S805 finding 7): a site with a live ad whose renter emails
  // have never reached Vacantless.
  let renterEmailCards: RenterEmailNotice[] = [];
  let onboardingRenterEmails: boolean | undefined;
  const renterEmailData = await renterEmailsEarly;
  if (renterEmailData) {
    const [emailEvents, liveEmailSites] = renterEmailData;
    onboardingRenterEmails = hasRenterEmails(emailEvents);
    renterEmailCards = renterEmailNotices({
      liveSites: liveEmailSites,
      enabledSites: portalInboxSites().map((s) => s.key),
      events: emailEvents,
    });
  }
  // S830g: a dated line in a live rental's ad whose date has passed.
  const datedLineCards: { key: string; title: string; line: string; action: { href: string; label: string } }[] = [];
  {
    const { data: liveText } = await liveTextEarly;
    const todayKey = new Date().toLocaleDateString("en-CA", { timeZone });
    for (const r of (liveText ?? []) as { id: string; address: string | null; description: string | null }[]) {
      const stale = expiredDatedLines(r.description, todayKey);
      if (stale.length === 0) continue;
      datedLineCards.push({
        key: `dated-${r.id}`,
        title: `${shortAddress(r.address ?? "A rental")}: a date in the ad has passed`,
        line: `It still says "${stale[0].sentence}"`,
        action: { href: `/dashboard/properties/${r.id}#dated-lines`, label: "Fix it" },
      });
      if (datedLineCards.length >= 3) break;
    }
  }
  // S817d: "Answer renters from your phone" is done on the first renter saved from the phone.
  const onboardingPhoneReplies = phoneRepliesEarly ? await phoneRepliesEarly : undefined;
  const onboardingWizardState = onboardingWizardEnabled
    ? computeOnboardingState({
        // S881q: tenant-first list for an account that starts from a tenant.
        tenantFirst: org?.id
          ? await loadTenantFirst(supabase, org.id, today, {
              hasTenancy: (onboardingTenancyCount ?? 0) > 0,
              hasLiveListing: (listingOnlineCount ?? 0) > 0,
              hasLead: allLeads.length > 0,
            })
          : null,
        hasPhoneReplies: onboardingPhoneReplies,
        hasConnectedSite: onboardingHasConnectedSite,
        hasRenterEmails: onboardingRenterEmails,
        postLeaseEnabled: onboardingPostLease,
        addPropertyV2Enabled: envFlagEnabled(process.env.ADD_PROPERTY_V2_ENABLED),
        hasProperty: (propertyCount ?? 0) > 0,
        hasLiveListing: (listingOnlineCount ?? 0) > 0,
        wizardEnabled: distributionWizardEnabled(),
        // S734: the newest live rental is the one to post (null before Set Live,
        // so the step still opens the rental list until then).
        postRentalPropertyId:
          (availablePropertyRows as { id: string }[] | null)?.[0]?.id ?? null,
        // S770: "See it work" after Set Live; done on the first renter.
        hasLead: allLeads.length > 0,
        liveRentalId:
          (availablePropertyRows as { id: string }[] | null)?.[0]?.id ?? null,
        hasTenancy: (onboardingTenancyCount ?? 0) > 0,
        hasViewingTimes:
          (availabilityCount ?? 0) > 0 || (availabilityOverrideCount ?? 0) > 0,
        railStepDoneAt:
          (onboardingRow as { rail_step_done_at: string | null } | null)
            ?.rail_step_done_at ?? null,
        dismissedAt:
          (onboardingRow as { dismissed_at: string | null } | null)
            ?.dismissed_at ?? null,
      })
    : null;

  // S712: a Free org over its one-rental cap (e.g. after a downgrade).
  // S868e: live rentals with an active Fill pack do not count against Free.
  let packedLive = 0;
  if (org?.id && listingCapForPlan(org.plan) != null) {
    const packed = await readActiveFillPackRentals(supabase, org.id);
    if (packed.size > 0) {
      const { count } = await supabase
        .from("properties")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id)
        .eq("status", "available")
        .is("archived_at", null)
        .in("id", [...packed]);
      packedLive = count ?? 0;
    }
  }
  const overCapNotice = overListingCapNotice(org?.plan, Math.max(0, (liveRentalCount ?? 0) - packedLive));

  // S840 (REVIEW-S839 step G): on a phone the renter waiting for a reply sat
  // under Getting started and the site cards. When the lane has something to
  // do it now comes first, right under the title; an empty lane ("all caught
  // up" or the first-run pointer to setup) keeps its place below the cards.
  const todayLane = (
    <TodayLane
      items={todayItems}
      firstRun={showFullChecklistOnTop}
      noViewingTimesActions={
        <div>
          <p className="mb-2 text-sm text-gray-700">Open times in one tap. You can change them any time.</p>
          <div className="flex flex-wrap gap-2">
            {lastWeekSummary && (
              <form action={openLastWeekTimes}>
                <button
                  type="submit"
                  title={lastWeekSummary}
                  className="rounded-lg border border-brand bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90"
                >
                  Same as last week
                  <span className="ml-1 font-normal text-white/80">{lastWeekSummary}</span>
                </button>
              </form>
            )}
            {VIEWING_PRESETS.map((p) => (
              <form key={p.key} action={openViewingPreset}>
                <input type="hidden" name="preset" value={p.key} />
                <button
                  type="submit"
                  title={p.detail}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-900 hover:bg-gray-50"
                >
                  {p.label}
                  <span className="ml-1 font-normal text-gray-500">{p.detail}</span>
                </button>
              </form>
            ))}
            <Link
              href="/dashboard/availability"
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-brand hover:underline"
            >
              Pick my own times
            </Link>
            {hasShowingAgents && (
              <Link
                href="/dashboard/showing-agents"
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-brand hover:underline"
              >
                Have a showing agent cover them
              </Link>
            )}
          </div>
        </div>
      }
    />
  );

  return (
    <div>
      {showFullChecklistOnTop && (
        <LaunchChecklist checklist={checklist} variant="full" />
      )}

      <PageHeader
        icon={<Icons.home />}
        eyebrow="Daily work"
        title="Today"
        subtitle="What needs your attention now across your rentals, renters, and viewings."
      />

      {presetNotice && (
        <div role="status" className="mb-6 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          {presetNotice}{" "}
          <Link href="/dashboard/availability" className="font-medium underline">
            Adjust the times
          </Link>
        </div>
      )}

      {todayItems.length > 0 && todayLane}

      {onboardingWizardState && (
        <GettingStartedCard state={onboardingWizardState} />
      )}

      {overCapNotice && (
        <div
          role="status"
          className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {overCapNotice}{" "}
          <Link href="/dashboard/billing" className="font-medium underline">
            See plans
          </Link>
        </div>
      )}

      <NeedsYouCards notices={[...needsYou, ...droppedAds, ...readyToPostCards, ...datedLineCards, ...renterEmailCards]} />
      <ComingVacantCards items={comingVacant} />

      {todayItems.length === 0 && todayLane}

      {showCompactChecklist && (
        <LaunchChecklist checklist={checklist} variant="compact" />
      )}

      {/* S869c: the account's one booking link, once a rental is live. */}
      {(liveRentalCount ?? 0) > 0 && bookingLink && bookingLinkMarketplace && (
        <BookingLinkCard
          variant="short"
          url={bookingLink}
          marketplaceUrl={bookingLinkMarketplace}
          marketplaceReply={bookingLinkReplyText(bookingLinkMarketplace)}
        />
      )}

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Active renters, last 30 days"
          value={activeRecentLeads.length}
          icon={<Icons.chat className="h-4 w-4" />}
        />
        <StatCard
          label="New this week"
          value={newThisWeek.length}
          hint={weekHint(viewingsBookedWeek ?? 0, viewingsKeptWeek ?? 0)}
          icon={<Icons.bolt className="h-4 w-4" />}
        />
        <StatCard
          label="Rentals live"
          value={liveRentalCount ?? 0}
          hint={
            /* S740: "RENTALS 7" counted leased and off-market units too. */
            (activeRentalCount ?? 0) > (liveRentalCount ?? 0)
              ? `${(activeRentalCount ?? 0) - (liveRentalCount ?? 0)} not live`
              : undefined
          }
          icon={<Icons.building className="h-4 w-4" />}
        />
      </div>

      {/* S884a: the briefing and the record of what got done (lib/activity-record). */}
      <Link
        href="/dashboard/activity"
        className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-5 py-4 text-sm shadow-sm hover:bg-gray-50"
      >
        <span>
          <span className="font-semibold text-gray-900">Your briefing. </span>
          <span className="text-gray-700">What was done for you this week, and what needs you.</span>
        </span>
        <span className="shrink-0 font-medium text-brand">Open it</span>
      </Link>

      {/* S882a: one door to everything still open (lib/matters). */}
      <Link
        href="/dashboard/open"
        className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-5 py-4 text-sm shadow-sm hover:bg-gray-50"
      >
        <span>
          <span className="font-semibold text-gray-900">What&apos;s open. </span>
          <span className="text-gray-700">Repairs, rent, dates and approvals in one list.</span>
        </span>
        <span className="shrink-0 font-medium text-brand">See the list</span>
      </Link>

      {rentHeadline && (
        <Link
          href="/dashboard/rent/who-paid"
          className="mb-8 flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-5 py-4 text-sm shadow-sm hover:bg-gray-50"
        >
          <span>
            <span className="font-semibold text-gray-900">Rent. </span>
            <span className="text-gray-700">{rentHeadline}</span>
          </span>
          <span className="shrink-0 font-medium text-brand">Who paid</span>
        </Link>
      )}

      {rentIncreaseAlerts.length > 0 && (
        <>
          <SectionHeading>Rent increases due</SectionHeading>
          <div className="mb-8 grid grid-cols-1 gap-2">
            {rentIncreaseAlerts.map((a) => (
              <RentIncreaseRow
                key={a.id}
                result={a.result}
                label={a.label}
                href={`/dashboard/tenancies/${a.id}`}
              />
            ))}
          </div>
        </>
      )}

      {(pendingMessageCount ?? 0) > 0 && (
        <>
          <SectionHeading action={{ href: "/dashboard/messages", label: "Review messages" }}>
            Tenant messages
          </SectionHeading>
          <Link href="/dashboard/messages" className="mb-8 block">
            <div className="flex items-center gap-3.5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ring-1 ring-black/5"
                style={{ background: "var(--brand-gradient, var(--brand-color))" }}
              >
                <Icons.mail className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-gray-900">
                  {pendingMessageCount} tenant{" "}
                  {pendingMessageCount === 1 ? "message" : "messages"} awaiting your approval
                </p>
                <p className="mt-0.5 text-sm text-gray-500">
                  Courtesy notes we&apos;ve drafted for your tenants. Nothing sends until you review and approve it.
                </p>
              </div>
            </div>
          </Link>
        </>
      )}

      {(awaitingConfirmationCount ?? 0) > 0 && (
        <>
          <SectionHeading action={{ href: "/dashboard/showings", label: "Open Viewings" }}>
            Viewing coordination
          </SectionHeading>
          <Link href="/dashboard/showings" className="mb-8 block">
            <div className="flex items-center gap-3.5 rounded-2xl border border-amber-200 bg-amber-50/60 p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm ring-1 ring-black/5">
                <Icons.calendar className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-gray-900">
                  {awaitingConfirmationCount} assigned{" "}
                  {awaitingConfirmationCount === 1 ? "viewing is" : "viewings are"} awaiting
                  confirmation
                </p>
                <p className="mt-0.5 text-sm text-gray-500">
                  Routed to a showing agent but not yet confirmed with the renter. Open Viewings to
                  follow up, or the agent can confirm from their own link.
                </p>
              </div>
            </div>
          </Link>
        </>
      )}

      {activeWorkOrders.length > 0 && (
        <>
          <SectionHeading action={{ href: "/dashboard/maintenance", label: "Open Repairs" }}>
            Repairs
          </SectionHeading>
          <Link href="/dashboard/maintenance" className="mb-8 block">
            <div className="flex items-center gap-3.5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ring-1 ring-black/5"
                style={{ background: "var(--brand-gradient, var(--brand-color))" }}
              >
                <Icons.bolt className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-gray-900">
                  {activeWorkOrders.length} open{" "}
                  {activeWorkOrders.length === 1 ? "repair" : "repairs"}
                  {urgentWorkOrders.length > 0 && (
                    <span className="ml-2 inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-100">
                      {urgentWorkOrders.length} urgent
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-sm text-gray-500">
                  Repairs still in progress. Open Repairs to assign trades and track them to done.
                </p>
              </div>
            </div>
          </Link>
        </>
      )}

      {/* Renters by stage: suppress the whole strip until there's at least one
          lead. On a zero-data org it was 8 identical "0" tiles - a wall of
          zeros that says nothing (fresh-org audit P3). It reappears the moment
          the first inquiry lands. */}
      {unitsInProgress.length > 0 && (
        <>
          <SectionHeading action={{ href: "/dashboard/crew", label: "Unit progress" }}>
            Units being turned over
          </SectionHeading>
          <ul className="mb-8 divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
            {unitsInProgress.map((u) => (
              <li key={u.id}>
                <Link
                  href={`/dashboard/properties/${u.id}`}
                  title={u.chip.title}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 transition hover:bg-gray-50"
                >
                  <span className="min-w-0 truncate text-sm font-medium text-gray-900">{shortAddress(u.address)}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STAGE_TONE_CLASS[u.chip.tone]}`}
                  >
                    {u.chip.label}
                    {u.chip.detail ? <span className="font-normal opacity-80">· {u.chip.detail}</span> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {recentLeads.length > 0 && (
        <>
          <SectionHeading>Renters by stage, last 30 days</SectionHeading>
          <div className="mb-8 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
            {PIPELINE_STAGES.map((stage) => (
              <div
                key={stage}
                className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-center shadow-sm sm:min-w-[5rem]"
              >
                <div
                  className="text-xl font-bold tracking-tight"
                  style={{ color: "var(--brand-color)" }}
                >
                  {counts[stage]}
                </div>
                <div className="mt-0.5 text-xs text-gray-500">
                  {statusLabel(stage)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <SectionHeading action={{ href: "/dashboard/showings", label: "View all" }}>
        Upcoming viewings
      </SectionHeading>
      {hasLinkedAgent && (
        <div className="mb-3 inline-flex rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
          <Link
            href="/dashboard?assigned=mine"
            aria-current={assignedView === "mine" ? "page" : undefined}
            className={assignedToggleClass(assignedView, "mine")}
          >
            My viewings
          </Link>
          <Link
            href="/dashboard?assigned=team"
            aria-current={assignedView === "team" ? "page" : undefined}
            className={assignedToggleClass(assignedView, "team")}
          >
            Team
          </Link>
        </div>
      )}
      {upcomingShowings.length === 0 ? (
        <div className="mb-8">
          <EmptyState
            icon={<Icons.calendar />}
            title={
              assignedView === "mine"
                ? "No viewings assigned to you"
                : "No upcoming viewings"
            }
            description={
              assignedView === "mine"
                ? "No viewings are assigned to you right now."
                : openViewingTimes > 0
                  ? "Your viewing hours are set. When a renter books, the viewing shows up here."
                  : viewingsByRequest
                    ? "You book each viewing yourself. Renters send a request with the times that suit them."
                    : "Set your viewing times so renters can book their own viewings online."
            }
            cta={
              assignedView === "mine"
                ? undefined
                : openViewingTimes > 0
                  ? { href: "/dashboard/availability", label: "See viewing hours" }
                  : viewingsByRequest
                    ? undefined
                    : { href: "/dashboard/availability", label: "Set viewing times" }
            }
          />
        </div>
      ) : (
        <ul className="mb-8 divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          {upcomingShowings.map((s) => (
            <li
              key={s.id}
              className="flex items-center justify-between px-4 py-3"
            >
              <span className="text-sm text-gray-900">
                {s.lead ? (
                  <Link
                    href={`/dashboard/leads/${s.lead.id}`}
                    className="hover:underline"
                  >
                    {s.lead.name || s.lead.email || "Renter"}
                  </Link>
                ) : (
                  "Renter"
                )}
                {s.property && (
                  <span className="ml-2 text-xs text-gray-400">
                    {s.property.address}
                  </span>
                )}
              </span>
              <span className="text-xs font-medium text-gray-500">
                {s.scheduled_at
                  ? new Date(s.scheduled_at).toLocaleString("en-US", {
                      timeZone,
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZoneName: "short",
                    })
                  : "TBD"}
              </span>
            </li>
          ))}
        </ul>
      )}

      <SectionHeading action={{ href: "/dashboard/leads", label: "View all" }}>
        Recent renters
      </SectionHeading>
      {inPlayLeads.length === 0 && allLeads.length > 0 ? (
        // S712 (Codex review): every renter is Lost, so "No inquiries yet"
        // would be false.
        <EmptyState
          icon={<Icons.chat />}
          title="No open renters"
          description="Every renter so far is marked Lost. You can still see them in View all."
          cta={{ href: "/dashboard/leads", label: "See all renters" }}
        />
      ) : inPlayLeads.length === 0 ? (
        <EmptyState
          icon={<Icons.chat />}
          title="No renters yet"
          description="Put your rental's link in your ads. Every renter who asks shows up here."
          cta={{ href: "/dashboard/properties", label: "Go to your rentals" }}
        />
      ) : (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          {/* S711 audit: Lost renters (test checks, scam holds, duplicate
              copies) cluttered Today's list. Show only renters still in play. */}
          {inPlayLeads.slice(0, 8).map((l) => (
            <li key={l.id}>
              <Link
                href={`/dashboard/leads/${l.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50"
              >
                <span className="min-w-0 flex-1 text-gray-900 sm:truncate">
                  <span className="block truncate sm:inline">{l.name || l.email || "Unnamed renter"}</span>
                  {(l.property?.address || l.source) && (
                    <span className="block truncate text-xs text-gray-500 sm:ml-2 sm:inline">
                      {l.property?.address ? shortAddress(l.property.address) : ""}
                      {l.source && (
                        <span className="text-gray-400">
                          {l.property?.address ? " · " : ""}via {l.source}
                        </span>
                      )}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {l.qualified_out && (
                    <span title={mismatchChip(l.qualify_out_reasons).title} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                      Possible mismatch
                    </span>
                  )}
                  {needsReply(l.status) && !answeredIds.has(l.id) && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                      Needs reply
                    </span>
                  )}
                  <StatusChip tone={leadStatusTone(l.status)}>
                    {statusLabel(l.status)}
                  </StatusChip>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
