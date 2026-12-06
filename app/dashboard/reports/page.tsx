import { bookingLinkGroupSource } from "@/lib/booking-link";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { propertyStatusLabel } from "@/lib/pipeline";
import { PageHeader, StatCard } from "@/components/ui";
import { Icons } from "@/components/icons";
import {
  buildFunnel,
  withRentedStep,
  buildRentedSummary,
  type RentedOutcomeLite,
  buildChannelReport,
  buildPropertyReport,
  filterReportableProperties,
  buildShowingReport,
  buildLeaseTiming,
  buildFeedbackReport,
  parseWindow,
  windowStartMs,
  filterByWindow,
  WINDOW_OPTIONS,
  type LeadLite,
  type ShowingLite,
  type PropertyLite,
  type FeedbackLite,
} from "@/lib/reports";
import { buildPostingAdvice } from "@/lib/posting-advice";
import { buildRentalAdvice, type RentalLite } from "@/lib/rental-advice";
import { buildSiteCosts, buildCostAdvice, costSite, dollars, firstPaidBySite, COST_SITE_OPTIONS, type CostLite } from "@/lib/channel-costs";
import { torontoDateHour } from "@/lib/health-digest";
import { addMarketingCost, removeMarketingCost } from "./actions";
import { requestNow } from "@/lib/request-time";

export const dynamic = "force-dynamic";

function rent(cents: number | null): string {
  if (cents == null) return "-";
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}

export default async function ReportsPage(
  props: {
    searchParams: Promise<{ days?: string; cost?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;
  const window = parseWindow(searchParams.days);
  const nowMs = requestNow();
  const startMs = windowStartMs(window, nowMs);

  // Report rows are scoped to the selected org; RLS alone would include every
  // org the operator belongs to.
  const [
    { data: leadsData },
    { data: showingsData },
    { data: propsData },
    { data: feedbackData },
    { data: costsData },
    { data: rentedData },
  ] = await Promise.all([
    supabase
      .from("leads")
      .select("id, source, source_detail, status, created_at, leased_date, property_id")
      .eq("organization_id", org.id),
    supabase
      .from("showings")
      .select("id, outcome, scheduled_at, created_at, property_id")
      .eq("organization_id", org.id),
    supabase
      .from("properties")
      .select("id, address, status, rent_cents, created_at, available_since")
      .eq("organization_id", org.id),
    supabase
      .from("feedback")
      .select("rating, created_at")
      .eq("organization_id", org.id),
    // S818c: what the landlord paid each site.
    supabase
      .from("marketing_costs")
      .select("id, portal, label, amount_cents, spent_on, note")
      .eq("organization_id", org.id)
      .order("spent_on", { ascending: false }),
    // S823b: rentals marked rented (one row each time a rental is set Rented).
    supabase
      .from("leased_outcomes")
      .select("leased_at, days_on_market")
      .eq("organization_id", org.id)
      .order("leased_at", { ascending: false })
      .limit(1000),
  ]);

  // S869c: booking link renters are grouped by where the link was used.
  const allLeads = ((leadsData ?? []) as (LeadLite & { source_detail?: string | null })[]).map(
    ({ source_detail, ...l }): LeadLite => ({ ...l, source: bookingLinkGroupSource(l.source, source_detail) }),
  );
  const allShowings = (showingsData ?? []) as ShowingLite[];
  const properties = (propsData ?? []) as PropertyLite[];
  const allFeedback = (feedbackData ?? []) as FeedbackLite[];

  // Window the activity (leads + showings + feedback) by when it happened; the
  // property catalog itself isn't windowed — we report each property's activity
  // within the selected window.
  const leads = filterByWindow(allLeads, startMs);
  const showings = filterByWindow(allShowings, startMs);
  const feedback = filterByWindow(allFeedback, startMs);

  const funnel = buildFunnel(leads);
  const channels = buildChannelReport(leads);
  const advice = buildPostingAdvice(channels);
  // S727: per-rental advice uses its own two-week look-back (rentals list at
  // different times), so it reads the unwindowed leads.
  const rentalAdvice = buildRentalAdvice(properties as RentalLite[], allLeads, nowMs);
  const propertyRows = filterReportableProperties(
    buildPropertyReport(properties, leads, showings),
  );
  const showRep = buildShowingReport(showings, nowMs);
  const timing = buildLeaseTiming(leads);
  const feedbackRep = buildFeedbackReport(feedback);
  // S818c: costs in the same window as the renters they are compared with.
  type CostRow = CostLite & { id: string; note: string | null };
  const allCosts = (costsData ?? []) as CostRow[];
  const costs = startMs == null ? allCosts : allCosts.filter((c) => Date.parse(`${c.spent_on}T12:00:00Z`) >= startMs);
  const siteCosts = buildSiteCosts(channels, costs);
  // S836b: an account that books each viewing itself is judged by renters, and
  // a site paid in the last two weeks is too early to judge.
  const { data: orgFlags } = await supabase.from("organizations").select("viewings_by_request").eq("id", org.id).maybeSingle();
  const costAdvice = buildCostAdvice(siteCosts, {
    viewingsByRequest: (orgFlags as { viewings_by_request: boolean | null } | null)?.viewings_by_request === true,
    firstPaid: firstPaidBySite(allCosts),
    today: torontoDateHour(new Date(nowMs)).date,
  });
  const spentTotal = costs.reduce((n, c) => n + c.amount_cents, 0);
  const COST_FLASH: Record<string, string> = {
    saved: "Saved.",
    removed: "Removed.",
    amount: "Type the amount in dollars, for example 33.84.",
    site: "Pick the site you paid.",
    error: "Something went wrong. Please try again.",
  };
  const costFlash = searchParams.cost ? COST_FLASH[searchParams.cost] ?? null : null;

  const leasedStep = funnel[funnel.length - 1];
  const rentedSummary = buildRentedSummary((rentedData ?? []) as RentedOutcomeLite[], startMs);
  // The larger of the two: a rental marked Rented, or a renter set to Leased.
  const rentedCount = Math.max(rentedSummary.rented, leasedStep.count);
  // S824b: the funnel's last bar counts what the Rented card counts.
  const funnelShown = withRentedStep(funnel, rentedCount);

  return (
    <div>
      <PageHeader
        icon={<Icons.chart />}
        title="Reports"
        subtitle="How inquiries, viewings, and leases are trending over time."
        action={
          <div className="flex flex-wrap gap-1.5">
            {WINDOW_OPTIONS.map((opt) => {
              const active = opt.value === window;
              return (
                <Link
                  key={String(opt.value)}
                  href={`/dashboard/reports?days=${opt.value}`}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "border-transparent text-white shadow-sm"
                      : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                  }`}
                  style={
                    active
                      ? { backgroundColor: "var(--brand-color)" }
                      : undefined
                  }
                >
                  {opt.label}
                </Link>
              );
            })}
          </div>
        }
      />

      {/* S836b: the monthly account summary, the same one emailed on the 1st. */}
      <Link
        href="/dashboard/reports/summary"
        className="mb-6 flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm shadow-sm hover:bg-gray-50"
      >
        <span>
          <span className="font-semibold text-gray-900">Monthly summary</span>
          <span className="text-gray-600"> Vacancy rate, each unit, income and expenses, and where to spend.</span>
        </span>
        <span className="font-medium" style={{ color: "var(--brand-color)" }}>
          Open
        </span>
      </Link>

      {/* Headline KPIs */}
      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Inquiries"
          value={funnel[0].count}
          icon={<Icons.chat className="h-4 w-4" />}
        />
        <StatCard
          label="Rented"
          value={rentedCount}
          hint={
            rentedSummary.rented > 0
              ? `${rentedSummary.rented} ${rentedSummary.rented === 1 ? "rental" : "rentals"} marked rented`
              : `${leasedStep.ofTotal}% of inquiries`
          }
          icon={<Icons.key className="h-4 w-4" />}
        />
        <StatCard
          label="Viewing attendance"
          value={`${showRep.attendanceRate}%`}
          hint={`${showRep.attended} of ${showRep.attended + showRep.noShow} kept`}
          icon={<Icons.check className="h-4 w-4" />}
        />
        <StatCard
          label="Avg days to lease"
          value={timing.avgDays != null ? String(timing.avgDays) : rentedSummary.avgDays != null ? String(rentedSummary.avgDays) : "-"}
          hint={
            timing.avgDays != null
              ? `${timing.withDate} lease${timing.withDate === 1 ? "" : "s"}`
              : rentedSummary.avgDays != null
                ? `days on the market, ${rentedSummary.withDays} ${rentedSummary.withDays === 1 ? "rental" : "rentals"}`
                : "no dated leases yet"
          }
          icon={<Icons.clock className="h-4 w-4" />}
        />
      </div>

      {/* Funnel */}
      <Section
        title="Inquiry to lease"
        subtitle="Each inquiry is counted at the furthest stage it reached; Rented also counts rentals you marked rented. Booked means the inquiry got to the Booked stage (whether it self-booked online or you moved it there), not the number of viewings on your calendar. For actual viewings, see the Viewings section below."
      >
        {funnel[0].count === 0 ? (
          <Empty>
            Not enough data yet. This fills in as inquiries come in during this
            window.
          </Empty>
        ) : (
          <div className="space-y-2 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            {funnelShown.map((step, i) => {
              const widthPct = funnel[0].count && step.count
                ? Math.min(100, Math.max(4, Math.round((step.count / funnel[0].count) * 100)))
                : 0;
              return (
                <div key={step.key} className="flex items-end gap-3">
                  <div className="w-20 shrink-0 text-right text-sm font-medium text-gray-600">
                    {step.label}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-semibold tabular-nums text-gray-900">{step.count}</span>
                      {i > 0 && (
                        <span className="truncate text-xs text-gray-500">
                          {step.ofTotal}% of inquiries
                          {i > 1 && ` · ${step.ofPrev}% of ${funnelShown[i - 1].label.toLowerCase()}`}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-gray-100">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${widthPct}%`,
                          backgroundColor: "var(--brand-color)",
                          opacity: 1 - i * 0.13,
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* S702: where to post, from this landlord's own numbers */}
      {advice.length > 0 && (
        <Section
          title="Where to post next"
          subtitle="Advice from where your renters came from in this window."
        >
          <ul className="space-y-2">
            {advice.map((a) => (
              <li
                key={a.text}
                className={`rounded-xl border px-4 py-3 text-base ${
                  a.tone === "good"
                    ? "border-green-200 bg-green-50 text-green-900"
                    : a.tone === "fix"
                      ? "border-amber-200 bg-amber-50 text-amber-900"
                      : "border-gray-200 bg-gray-50 text-gray-800"
                }`}
              >
                {a.text}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* S727: which listed rental is lagging, from this landlord's own enquiries */}
      {rentalAdvice.length > 0 && (
        <Section
          title="Rentals that need a look"
          subtitle="From inquiries over the last two weeks, for rentals listed at least a week."
        >
          <ul className="space-y-2">
            {rentalAdvice.map((a) => (
              <li
                key={a.text}
                className={`rounded-xl border px-4 py-3 text-base ${
                  a.tone === "good"
                    ? "border-green-200 bg-green-50 text-green-900"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {a.text}{" "}
                <Link
                  href={`/dashboard/properties/${a.propertyId}`}
                  className="font-semibold underline"
                >
                  Open the rental
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* By channel */}
      <Section
        title="Where renters come from"
        subtitle="Booked, Showed and Leased here count inquiries that reached each stage, by advertising source."
      >
        {channels.length === 0 ? (
          <Empty>
            Not enough data yet. This appears once inquiries arrive in this
            window.
          </Empty>
        ) : (
          <Table head={["Source", "Inquiries", "Booked", "Showed", "Leased", "Lease rate"]}>
            {channels.map((c) => (
              <tr key={c.source} className="border-t border-gray-100">
                <Td>{c.source}</Td>
                <Td num>{c.leads}</Td>
                <Td num>{c.booked}</Td>
                <Td num>{c.showed}</Td>
                <Td num>{c.leased}</Td>
                <Td num>{c.leaseRate}%</Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {/* S818c: what each site costs you */}
      <div id="site-costs" className="scroll-mt-6">
        <Section
          title="What each site costs you"
          subtitle="Add what you paid each site, for ads or boosts, and see what each renter and booked viewing cost. Renters who opened your Vacantless page link are not counted here, because they could have come from any site."
        >
          {costFlash ? (
            <p className="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">{costFlash}</p>
          ) : null}
          {costAdvice.length > 0 ? (
            <ul className="mb-3 space-y-1.5">
              {costAdvice.map((a) => (
                <li
                  key={a.text}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    a.tone === "fix" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-green-200 bg-green-50 text-green-900"
                  }`}
                >
                  {a.text}
                </li>
              ))}
            </ul>
          ) : null}
          {siteCosts.length === 0 ? (
            <Empty>No renters from a named site in this window yet.</Empty>
          ) : (
            <Table head={["Site", "Renters", "Booked", "Showed", "Leased", "You paid", "Per renter", "Per booked viewing"]}>
              {siteCosts.map((r) => (
                <tr key={r.site} className="border-t border-gray-100">
                  <Td>{r.site}</Td>
                  <Td num>{r.renters}</Td>
                  <Td num>{r.booked}</Td>
                  <Td num>{r.showed}</Td>
                  <Td num>{r.leased}</Td>
                  <Td num>{r.spentCents > 0 ? dollars(r.spentCents) : "Free"}</Td>
                  <Td num>{r.perRenterCents != null ? dollars(r.perRenterCents) : "-"}</Td>
                  <Td num>{r.perBookedCents != null ? dollars(r.perBookedCents) : r.spentCents > 0 ? "No viewings" : "-"}</Td>
                </tr>
              ))}
            </Table>
          )}
          <form action={addMarketingCost} className="mt-4 grid grid-cols-1 gap-2 rounded-2xl border border-gray-200 bg-white p-4 sm:grid-cols-6">
            <input type="hidden" name="days" value={String(window)} />
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-gray-600">Site</span>
              <select name="portal" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" defaultValue="kijiji">
                {COST_SITE_OPTIONS.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">You paid</span>
              <input name="amount" inputMode="decimal" placeholder="33.84" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" required />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">On</span>
              <input name="spent_on" type="date" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-gray-600">Note, or the site name for Other</span>
              <input name="label" placeholder="Pillette Unit 3 ad" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </label>
            <label className="block sm:col-span-3">
              <span className="mb-1 block text-xs font-medium text-gray-600">For which rental</span>
              <select name="property_id" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" defaultValue="">
                <option value="">Whole account (not one rental)</option>
                {properties
                  .filter((pr) => pr.status === "available")
                  .concat(properties.filter((pr) => pr.status !== "available"))
                  .map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.address ?? "Rental"}
                    </option>
                  ))}
              </select>
            </label>
            <div className="sm:col-span-6">
              <button type="submit" className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white">
                Add what you paid
              </button>
              {spentTotal > 0 ? (
                <span className="ml-2 text-xs text-gray-500">{dollars(spentTotal)} paid in this window.</span>
              ) : null}
            </div>
          </form>
          {costs.length > 0 ? (
            <ul className="mt-3 divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white text-sm">
              {costs.slice(0, 20).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2">
                  <span className="text-gray-700">
                    {c.spent_on} · {costSite(c)} · {dollars(c.amount_cents)}
                    {c.note ? <span className="text-gray-400"> · {c.note}</span> : null}
                  </span>
                  <form action={removeMarketingCost}>
                    <input type="hidden" name="cost_id" value={c.id} />
                    <input type="hidden" name="days" value={String(window)} />
                    <button type="submit" className="text-xs text-gray-400 hover:text-red-600">
                      Remove
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      </div>

      {/* By rental */}
      <Section
        title="By rental"
        subtitle="Viewings counts actual viewings on the calendar; Booked and Leased count inquiries that reached that stage. Draft rentals you haven't published yet are hidden here until they go live or gather activity."
      >
        {propertyRows.length === 0 ? (
          <Empty>
            No rentals yet. Add a rental to start tracking per-rental
            performance.
          </Empty>
        ) : (
          <Table
            head={["Rental", "Rent", "Status", "Inquiries", "Viewings", "Booked", "Leased"]}
          >
            {propertyRows.map((p) => (
              <tr key={p.id} className="border-t border-gray-100">
                <Td>
                  <Link
                    href={`/dashboard/properties/${p.id}`}
                    className="font-medium text-gray-900 hover:underline"
                  >
                    {p.address}
                  </Link>
                </Td>
                <Td>{rent(p.rentCents)}</Td>
                <Td>{propertyStatusLabel(p.status)}</Td>
                <Td num>{p.leads}</Td>
                <Td num>{p.showings}</Td>
                <Td num>{p.booked}</Td>
                <Td num>{p.leased}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {/* Showings */}
      <Section
        title="Viewings"
        subtitle="Actual viewings on your calendar (booked online by renters or scheduled by you), and how they turned out."
      >
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-7">
          <Kpi label="Total" value={showRep.total} />
          <Kpi label="Attended" value={showRep.attended} />
          <Kpi label="No-show" value={showRep.noShow} />
          <Kpi label="Cancelled" value={showRep.cancelled} />
          <Kpi label="Auto-closed" value={showRep.autoClosed} />
          <Kpi label="Upcoming" value={showRep.upcoming} />
          <Kpi label="Attendance" value={`${showRep.attendanceRate}%`} />
        </div>
        {showRep.autoClosed > 0 && (
          <p className="mt-3 text-xs text-gray-400">
            Auto-closed viewings passed with no outcome recorded, so the system
            closed them. They are not counted as attended or no-show, and are left
            out of the attendance rate. A large bucket means outcomes are not being
            recorded at the viewing.
          </p>
        )}
      </Section>

      {/* Feedback */}
      <Section title="Renter feedback">
        {feedbackRep.responses === 0 ? (
          <Empty>
            No feedback yet. Requests go out automatically after a viewing is
            marked Attended (configurable in Settings).
          </Empty>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi
              label="Avg rating"
              value={feedbackRep.avgRating == null ? "-" : `${feedbackRep.avgRating}★`}
            />
            <Kpi label="Responses" value={feedbackRep.responses} />
            {([5, 4, 3, 2, 1] as const).map((star) => (
              <Kpi
                key={star}
                label={`${star}★`}
                value={feedbackRep.distribution[star - 1]}
              />
            ))}
          </div>
        )}
      </Section>

      <p className="mt-2 text-xs text-gray-400">
        Activity counted by when it happened, within the selected window.
        Inquiry and source counts reflect each inquiry&apos;s furthest stage
        reached; lost inquiries count toward total inquiries only. &ldquo;Booked&rdquo;
        in those counts is a stage in your renter list, not a calendar viewing. The
        Viewings section is the count of actual viewings.
      </p>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="text-2xl font-bold tracking-tight text-gray-900">
        {value}
      </div>
      <div className="mt-0.5 text-xs font-semibold uppercase tracking-wider text-gray-500">
        {label}
      </div>
      {sub && <div className="mt-0.5 text-xs text-gray-400">{sub}</div>}
    </div>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-8">
      <h3 className="mb-1 text-sm font-semibold uppercase tracking-wider text-gray-500">
        {title}
      </h3>
      {subtitle && <p className="mb-3 text-xs text-gray-500">{subtitle}</p>}
      {!subtitle && <div className="mb-3" />}
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-2xl border border-dashed border-gray-300 bg-white px-4 py-8 text-center text-sm text-gray-500">
      {children}
    </p>
  );
}

function Table({
  head,
  children,
}: {
  head: string[];
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wider text-gray-400">
            {head.map((h, i) => (
              <th
                key={h}
                className={`px-4 py-2.5 font-medium ${i === 0 ? "" : "text-right"}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Td({
  children,
  num,
}: {
  children: React.ReactNode;
  num?: boolean;
}) {
  return (
    <td
      className={`px-4 py-2.5 text-gray-700 ${num ? "text-right tabular-nums" : ""}`}
    >
      {children}
    </td>
  );
}
