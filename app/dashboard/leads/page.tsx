import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import {
  PIPELINE_STAGES,
  PIPELINE_SEGMENTS,
  statusLabel,
  statusDescription,
  isLeadStatus,
  isPipelineSegment,
  stagesForSegment,
  type LeadStatus,
  type PipelineSegmentKey,
} from "@/lib/pipeline";
import {
  isScreenFilter,
  matchesScreenFilter,
  type ScreenFilter,
} from "@/lib/screening";
import { PageHeader, EmptyState } from "@/components/ui";
import { Icons } from "@/components/icons";
import { TriageQueue } from "./triage-queue";
import { isChatPlaceholder } from "@/lib/chat-leads";
import { answeredLeadIds } from "@/lib/lead-answered";
import { ScreenshotLeadCard } from "./screenshot-lead-card";
import { openFollowUpDate } from "@/lib/lead-detail";
import { cleanSearch, renterSearchOr, withSearch } from "./list-search";
import { ListSearchBox, NoSearchMatch } from "../properties/list-search-box";

export const dynamic = "force-dynamic";

type LeadRow = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  source_detail?: string | null;
  status: LeadStatus;
  notes: string | null;
  created_at: string;
  next_action_at: string | null;
  qualified_out: boolean;
  qualify_out_reasons?: string[] | null;
  property_id: string | null;
  property: { address: string; status?: string | null } | null;
};

export default async function LeadsPage(
  props: {
    searchParams: Promise<{
      status?: string;
      segment?: string;
      screen?: string;
      property?: string;
      screenshot?: string;
      /** S840: "1" shows every renter in every group. */
      all?: string;
      /** S857c: search by name, phone or email. */
      q?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;

  // S857c: the search runs in the database, inside the selected org only.
  const q = cleanSearch(searchParams.q);
  const leadsQuery = supabase
    .from("leads")
    .select(
      "id, name, email, phone, source, source_detail, status, notes, created_at, next_action_at, qualified_out, qualify_out_reasons, property_id, property:properties(address, status)",
    )
    .eq("organization_id", org.id);
  const { data } = await (q ? leadsQuery.or(renterSearchOr(q)) : leadsQuery)
    .order("created_at", { ascending: false });

  // S792: a follow-up on a rented or off-market rental no longer asks for you.
  const all = ((data ?? []) as unknown as LeadRow[]).map((l) => ({
    ...l,
    next_action_at: openFollowUpDate(l.next_action_at, l.property?.status),
  }));
  // S740: renters the auto-reply already answered are not "Needs a reply".
  const answered = await answeredLeadIds(
    supabase,
    org.id,
    all.filter((l) => l.status === "new").map((l) => l.id),
  );
  // Every chip and Show all link keeps the search (S857c).
  const leadsHref = (
    status: LeadStatus | null,
    seg: PipelineSegmentKey | null,
    scr: ScreenFilter | null,
    property: string | null,
  ) => withSearch(buildLeadsHref(status, seg, scr, property), q);
  const timeZone = org.booking_timezone ?? "America/Toronto";
  const today = new Date().toLocaleDateString("en-CA", { timeZone });
  const filter =
    searchParams.status && isLeadStatus(searchParams.status)
      ? searchParams.status
      : null;
  // Primary filter = a task segment (a group of stages). The raw per-stage
  // `status` filter (advanced) takes precedence when both are present.
  const segment: PipelineSegmentKey | null =
    searchParams.segment && isPipelineSegment(searchParams.segment)
      ? searchParams.segment
      : null;
  const screen: ScreenFilter | null = isScreenFilter(searchParams.screen)
    ? searchParams.screen
    : null;

  // Per-rental scope: deep-links from a rental's lifecycle rail land here
  // filtered to that one unit. The stage + screening chips then count and
  // filter WITHIN the unit, so the queue reads as "this rental's inquiries".
  const propertyId =
    typeof searchParams.property === "string" && searchParams.property
      ? searchParams.property
      : null;
  const propertyAddress = propertyId
    ? (all.find((l) => l.property_id === propertyId)?.property?.address ??
        null)
    : null;
  const scoped = propertyId
    ? all.filter((l) => l.property_id === propertyId)
    : all;

  // Stage/segment and screening filters are orthogonal — apply both, within
  // scope. A raw stage `status` wins over a `segment` when both are set.
  const segmentStages = segment ? stagesForSegment(segment) : null;
  const rows = scoped.filter(
    (l) =>
      (filter
        ? l.status === filter
        : segmentStages
          ? segmentStages.includes(l.status)
          : true) &&
      matchesScreenFilter(l.qualified_out, screen),
  );

  // The screening filter row only appears once the (scoped) set actually has
  // flagged leads — orgs that never enabled screening never see the cue.
  const { data: openRentals } = await supabase
    .from("properties")
    .select("id, address")
    .eq("organization_id", org.id)
    .is("archived_at", null)
    .in("status", ["available", "draft"])
    .order("address")
    .limit(60);
  const screenshotRentals = ((openRentals ?? []) as { id: string; address: string | null }[]).map((r) => ({
    id: r.id,
    address: r.address ?? "Rental",
  }));

  const mismatchCount = scoped.filter((l) => l.qualified_out).length;
  const fitCount = scoped.length - mismatchCount;
  const showScreenFilter = mismatchCount > 0;

  return (
    <div>
      <PageHeader
        icon={<Icons.chat />}
        eyebrow="Renters"
        title="Renters"
        subtitle="Every renter who has asked about one of your rentals."
        action={
          <div className="flex gap-4 text-sm">
            <Link href="/dashboard/leasing/screening" className="font-medium text-brand hover:underline">
              Questions for renters
            </Link>
            <Link href="/dashboard/reports" className="font-medium text-brand hover:underline">
              Reports
            </Link>
          </div>
        }
      />

      <ScreenshotLeadCard
        rentals={screenshotRentals}
        notice={
          searchParams.screenshot === "need_contact"
            ? "Add a phone or an email so you can reach the renter."
            : searchParams.screenshot === "failed"
              ? "We could not save that renter. Try again."
              : null
        }
      />

      <ListSearchBox
        action="/dashboard/leads"
        q={q}
        label="Search renters"
        placeholder="Search a name, phone or email"
        keep={{ status: filter, segment, screen, property: propertyId }}
      />

      {propertyId && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/20 bg-brand/5 px-4 py-3 text-sm">
          <span className="text-gray-700">
            Showing inquiries for{" "}
            <span className="font-semibold text-gray-900">
              {propertyAddress ?? "this rental"}
            </span>
          </span>
          <Link
            href={withSearch("/dashboard/leads", q)}
            className="shrink-0 font-medium text-brand hover:underline"
          >
            Show all rentals
          </Link>
        </div>
      )}

      {/* Primary filter: plain task segments (ESL Slice 6). */}
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <FilterChip
          label={`All (${scoped.length})`}
          href={leadsHref(null, null, screen, propertyId)}
          active={!filter && !segment}
        />
        {PIPELINE_SEGMENTS.map((seg) => {
          const n = scoped.filter((l) =>
            (seg.stages as readonly string[]).includes(l.status),
          ).length;
          return (
            <FilterChip
              key={seg.key}
              label={`${seg.label} (${n})`}
              href={leadsHref(null, seg.key, screen, propertyId)}
              active={!filter && segment === seg.key}
            />
          );
        })}
      </div>

      {/* S792: one "More filters" control holds the exact stages, the screening
          filter and the stage meanings, so the first renter sits higher. */}
      <details className="mb-5 text-sm" open={!!filter || !!screen}>
        <summary className="cursor-pointer text-xs font-medium text-gray-500 hover:text-gray-700">
          More filters{filter || screen ? ", on" : ""}
        </summary>
        <p className="mt-3 text-xs font-medium uppercase tracking-wider text-gray-400">Every stage</p>
        <div className="mb-4 mt-2 flex flex-wrap gap-2">
          {PIPELINE_STAGES.map((s) => {
            const n = scoped.filter((l) => l.status === s).length;
            return (
              <FilterChip
                key={s}
                label={`${statusLabel(s)} (${n})`}
                href={leadsHref(s, null, screen, propertyId)}
                active={filter === s}
              />
            );
          })}
        </div>

      {showScreenFilter && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-xs font-medium uppercase tracking-wider text-gray-400">
            Screening
          </span>
          <FilterChip
            label="All fits"
            href={leadsHref(filter, segment, null, propertyId)}
            active={!screen}
          />
          <FilterChip
            label={`Good fits (${fitCount})`}
            href={leadsHref(filter, segment, "ok", propertyId)}
            active={screen === "ok"}
          />
          <FilterChip
            label={`Possible mismatch (${mismatchCount})`}
            href={leadsHref(filter, segment, "out", propertyId)}
            active={screen === "out"}
          />
          <Link
            href="/dashboard/leasing/screening"
            className="ml-1 text-xs font-medium text-brand hover:underline"
          >
            Questions for renters →
          </Link>
        </div>
      )}

        <p className="text-xs font-medium uppercase tracking-wider text-gray-400">What the stages mean</p>
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 rounded-2xl border border-gray-200 bg-gray-50 p-3 sm:grid-cols-2">
          {PIPELINE_STAGES.map((s) => (
            <div key={s} className="flex gap-2">
              <dt className="shrink-0 font-medium text-gray-700">
                {statusLabel(s)}:
              </dt>
              <dd className="text-gray-500">{statusDescription(s)}</dd>
            </div>
          ))}
        </dl>
      </details>

      {rows.length === 0 ? (
        q ? (
          <NoSearchMatch what="renters" q={q} clearHref={buildLeadsHref(filter, segment, screen, propertyId)} />
        ) : all.length === 0 ? (
          <EmptyState
            icon={<Icons.chat />}
            title="No inquiries yet"
            description="Put your rental's link in your ads. Every renter who asks shows up here."
            cta={{ href: "/dashboard/properties", label: "Go to your rentals" }}
          />
        ) : (
          <EmptyState
            icon={<Icons.chat />}
            title="No inquiries match these filters"
            description="Try another filter above, or clear them to see every inquiry."
          />
        )
      ) : (
        <TriageQueue
          rows={rows.map((l) => ({ ...l, answered: answered.has(l.id), chatOnly: isChatPlaceholder(l) }))}
          today={today}
          timeZone={timeZone}
          showAll={searchParams.all === "1"}
          allHref={withAll(leadsHref(filter, segment, screen, propertyId))}
        />
      )}
    </div>
  );
}

/**
 * Build a /dashboard/leads URL preserving whichever of the orthogonal filters
 * (stage + screening) you are NOT currently changing, so clicking a screening
 * chip keeps the active stage and vice-versa. The per-rental scope always rides
 * along — switching stage/screening chips stays within the same unit.
 */
function buildLeadsHref(
  status: LeadStatus | null,
  segment: PipelineSegmentKey | null,
  screen: ScreenFilter | null,
  property: string | null,
): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (segment) params.set("segment", segment);
  if (screen) params.set("screen", screen);
  if (property) params.set("property", property);
  const qs = params.toString();
  return qs ? `/dashboard/leads?${qs}` : "/dashboard/leads";
}

/** S840: the same list with every row shown. */
function withAll(href: string): string {
  return href.includes("?") ? `${href}&all=1` : `${href}?all=1`;
}

function FilterChip({
  label,
  href,
  active,
}: {
  label: string;
  href: string;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      className={`rounded-full border px-3 py-1 font-medium transition ${
        active
          ? "border-transparent bg-brand text-white"
          : "border-gray-300 bg-white text-gray-600 hover:bg-gray-50"
      }`}
    >
      {label}
    </Link>
  );
}
