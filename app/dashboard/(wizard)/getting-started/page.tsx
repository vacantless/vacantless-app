import { currentUserCan } from "@/lib/membership";
import { loadTenantFirst } from "@/lib/tenant-first-server";
import Link from "next/link";
import { HelperInstallTip } from "@/components/helper-install-tip";
import { hasPhoneReplyRenter } from "@/lib/reply-kit-server";
import { listChannelTileStatuses } from "@/app/dashboard/properties/actions";
import { isHiddenForOrg } from "@/lib/posting-lanes";
import { orgHasConnectedSite } from "@/lib/sites-setup";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { hasRenterEmails } from "@/lib/renter-emails";
import { readRenterEmailEvents } from "@/lib/renter-emails-read";
import { notFound } from "next/navigation";
import { envFlagEnabled } from "@/lib/auto-listing-copy";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import {
  computeOnboardingState,
  type OnboardingWizardStep,
} from "@/lib/onboarding-wizard";
import { PageHeader } from "@/components/ui";
import { Icons } from "@/components/icons";
import { dismissGettingStarted, markRailStepHandled } from "./actions";
import { FocusActiveStep } from "./focus-step";
import { distributionWizardEnabled } from "@/lib/stage-wizard-nav";
import { teammateLimit } from "@/lib/team";
import { TRANSLATE_HINT, TRANSLATE_LANGUAGE_NAMES } from "@/lib/translate-hint";
import { HOW_TO_PATH, HOW_TO_COUNT_WORD, HOW_TO_SHOWN } from "@/lib/how-to-videos";

export const dynamic = "force-dynamic";

type OnboardingRow = {
  dismissed_at: string | null;
  rail_step_done_at: string | null;
};

type GettingStartedPageProps = {
  searchParams?: Promise<{ wizard?: string }>;
};

const FOCUS_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vl-focus-ring)] focus-visible:ring-offset-2";

function stepDomId(step: OnboardingWizardStep["key"]) {
  return step.replace(/_/g, "-");
}

export default async function GettingStartedPage(props: GettingStartedPageProps) {
  const searchParams = await props.searchParams;
  if (!envFlagEnabled(process.env.ONBOARDING_WIZARD_ENABLED)) {
    notFound();
  }

  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;

  const [
    { count: propertyCount },
    { count: liveListingCount },
    { count: tenancyCount },
    { data: onboarding },
    { count: ruleCount },
    { count: overrideCount },
  ] = await Promise.all([
      supabase
        .from("properties")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id),
      // A live ad on any rental site (object status, status='live' only).
      supabase
        .from("listing_posts")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id)
        .eq("status", "live"),
      supabase
        .from("tenancies")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id),
      supabase
        .from("organization_onboarding")
        .select("dismissed_at, rail_step_done_at")
        .eq("organization_id", org.id)
        .maybeSingle(),
      // S702: any weekly window or custom date counts as viewing times.
      supabase
        .from("availability_rules")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id),
      // S742g: a custom date in the past is not a viewing time anyone can
      // book; only today or later counts (Agile read "Done" with none open).
      supabase
        .from("availability_overrides")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.id)
        .gte("day", new Date().toISOString().slice(0, 10)),
    ]);

  const row = onboarding as OnboardingRow | null;
  const postLeaseEnabled = await orgShowsPostLease(supabase, org.id);
  // S734: the newest rental is the one to post; the step opens its sites view.
  const { data: newestRental } = await supabase
    .from("properties")
    .select("id")
    .eq("organization_id", org.id)
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // S770: "See it work" is done on the first renter; it opens the live rental's page.
  const [{ count: leadCount }, { data: liveRental }] = await Promise.all([
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("organization_id", org.id),
    supabase
      .from("properties")
      .select("id")
      .eq("organization_id", org.id)
      .eq("status", "available")
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  // S760: "Connect your rental sites" counts as done once a site is linked.
  const siteTiles = await listChannelTileStatuses(org.id);
  const tileStateByChannel: Record<string, string> = {};
  for (const t of siteTiles) if (!isHiddenForOrg(t.channel, org.id)) tileStateByChannel[t.channel] = t.state;
  // S806: "Get renter emails here" for accounts that post to Kijiji, Rentals.ca and Zumper.
  const robotAccess = await readRobotPostingAccess(supabase, org.id);
  const renterEmailsDone = robotAccess.setup
    ? hasRenterEmails(await readRenterEmailEvents(supabase, org.id))
    : undefined;
  // S817d: "Answer renters from your phone" is done on the first renter saved from the phone.
  const phoneReplies = await hasPhoneReplyRenter(supabase, org.id);
  // S881q: an account that starts from a tenant gets the tenant-first list.
  const tenantFirst = await loadTenantFirst(
    supabase,
    org.id,
    new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" }),
    { hasTenancy: (tenancyCount ?? 0) > 0, hasLiveListing: (liveListingCount ?? 0) > 0, hasLead: (leadCount ?? 0) > 0 },
  );
  const state = computeOnboardingState({
    tenantFirst,
    hasPhoneReplies: phoneReplies,
    hasConnectedSite: orgHasConnectedSite(tileStateByChannel),
    hasRenterEmails: renterEmailsDone,
    hasProperty: (propertyCount ?? 0) > 0,
    hasLiveListing: (liveListingCount ?? 0) > 0,
    wizardEnabled: distributionWizardEnabled(),
    postRentalPropertyId: (newestRental?.id as string | undefined) ?? null,
    hasTenancy: (tenancyCount ?? 0) > 0,
    hasViewingTimes: (ruleCount ?? 0) > 0 || (overrideCount ?? 0) > 0,
    hasLead: (leadCount ?? 0) > 0,
    liveRentalId: (liveRental?.id as string | undefined) ?? null,
    postLeaseEnabled,
    addPropertyV2Enabled: envFlagEnabled(process.env.ADD_PROPERTY_V2_ENABLED),
    dismissedAt: row?.dismissed_at ?? null,
    railStepDoneAt: row?.rail_step_done_at ?? null,
  });
  const activeStepId = state.nextIncompleteStep
    ? `${stepDomId(state.nextIncompleteStep.key)}-step-heading`
    : null;
  // S821b: the short path first. Until the first ad is up, the bar counts only
  // the "Start here" steps; the rest wait under "Later, when you are ready".
  const starting = !state.startComplete;
  const barDone = starting ? state.startDoneCount : state.completedCount;
  const barTotal = starting ? state.startTotalCount : state.totalCount;
  const pct = Math.round((barDone / barTotal) * 100);
  const startSteps = state.steps.filter((step) => step.group === "start");
  const laterSteps = state.steps.filter((step) => step.group === "later");
  const canInviteHelper = teammateLimit(org.plan) > 0;
  // S830d: "Have someone set it up for me" opens the team invite; only someone
  // who may invite sees it (a Teammate would land on a page with no invite box).
  const canInvite = canInviteHelper && (await currentUserCan("manage_team"));

  return (
    <div>
      <FocusActiveStep stepId={activeStepId} />
      <Link
        href="/dashboard"
        className={`mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline ${FOCUS_CLASS}`}
      >
        ← Today
      </Link>

      <PageHeader
        icon={<Icons.check />}
        eyebrow="Getting started"
        title="Set up your first rental"
        subtitle={
          postLeaseEnabled
            ? "Add the first rental, record the tenancy when you are ready, and choose how rent will be collected."
            : "Add your first rental, then put it on the rental sites."
        }
        action={
          !state.isDismissed && !state.isComplete ? (
            <form action={dismissGettingStarted}>
              <button
                type="submit"
                className={`rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 ${FOCUS_CLASS}`}
              >
                Dismiss checklist
              </button>
            </form>
          ) : null
        }
      />

      {searchParams?.wizard === "save_error" && (
        <div
          role="alert"
          aria-labelledby="wizard-error-title"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <h2 id="wizard-error-title" className="font-semibold">
            The checklist could not be updated.
          </h2>
          <p className="mt-1">
            Try the step again, or continue with the linked setup page.
          </p>
          <a href="#rent-rail-step" className={`mt-2 inline-block font-medium underline ${FOCUS_CLASS}`}>
            Go to rent collection step
          </a>
        </div>
      )}

      {searchParams?.wizard === "rail_done" && (
        <p className="mb-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Rent collection marked handled.
        </p>
      )}

      {state.isComplete && (
        <p className="mb-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Your getting-started checklist is complete.
        </p>
      )}

      {state.isDismissed && !state.isComplete && (
        <p className="mb-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
          This checklist is dismissed on Today, but you can still finish the steps here.
        </p>
      )}

      <section
        aria-labelledby="wizard-progress-title"
        className="mb-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="wizard-progress-title" className="font-semibold text-gray-900">
            Progress
          </h2>
          <span className="text-sm font-medium text-gray-500">
            {starting ? `${barDone} of ${barTotal} ${state.startGoal}` : `${barDone} of ${barTotal} done`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Getting started progress"
          aria-valuemin={0}
          aria-valuemax={barTotal}
          aria-valuenow={barDone}
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-gray-100"
        >
          <div
            className="h-full rounded-full bg-brand transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      </section>

      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">Do these first</h2>
      <ol className="space-y-4">
        {startSteps.map((step, index) => (
          <WizardStepCard key={step.key} step={step} index={index + 1} showInlineError={false} canInvite={canInvite} />
        ))}
      </ol>

      {laterSteps.length > 0 && (
        <details id="later-steps" className="mt-8" open={!starting || Boolean(searchParams?.wizard)}>
          <summary className={`cursor-pointer text-sm font-semibold uppercase tracking-wide text-gray-500 ${FOCUS_CLASS}`}>
            Later, when you are ready
          </summary>
          <p className="mb-3 mt-2 text-sm text-gray-600">
            None of these are needed to get your first renter. Come back to them any time.
          </p>
          <ol className="space-y-4">
            {laterSteps.map((step, index) => (
              <WizardStepCard
                key={step.key}
                step={step}
                index={startSteps.length + index + 1}
                showInlineError={step.key === "rent_rail" && searchParams?.wizard === "save_error"}
                canInvite={canInvite}
              />
            ))}
          </ol>
        </details>
      )}
      {/* S821g: the steps come first. On a new account four boxes sat above
          step 1 and pushed Add rental off the first screen. */}
      <div id="getting-started-more" className="mt-8">
      {canInviteHelper && starting && (
        <p className="mb-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700">
          Want help? A family member or a friend can set this up with you.{" "}
          <Link href="/dashboard/settings?tab=team" className={`font-medium text-brand hover:underline ${FOCUS_CLASS}`}>
            Invite them
          </Link>
          . They get their own sign-in.
        </p>
      )}

      {/* S821e: how to read the app in another language (lib/translate-hint). */}
      {starting && (
        <p id="translate-hint" className="mb-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700">
          <span translate="no" className="notranslate font-medium text-gray-900">
            {TRANSLATE_LANGUAGE_NAMES.join(" · ")}
          </span>
          <br />
          {TRANSLATE_HINT}
        </p>
      )}

      {/* S726: the how-to videos, for landlords who would rather watch. */}
      <div className="mb-4 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700">
        <p className="font-medium text-gray-900">Prefer to watch? {HOW_TO_COUNT_WORD} short videos, one to three minutes each.</p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
          {HOW_TO_SHOWN.map((v) => (
            <a
              key={v.n}
              href={`${HOW_TO_PATH}#video-${v.n}`}
              target="_blank"
              rel="noopener"
              className={`font-medium text-brand hover:underline ${FOCUS_CLASS}`}
            >
              {v.title}
            </a>
          ))}
        </p>
      </div>

      </div>
      <HelperInstallTip />
    </div>
  );
}

function WizardStepCard({
  step,
  index,
  showInlineError,
  canInvite,
}: {
  step: OnboardingWizardStep;
  index: number;
  showInlineError: boolean;
  canInvite: boolean;
}) {
  const isCurrent = step.status === "current";
  const isComplete = step.status === "complete";
  const domKey = stepDomId(step.key);
  const headingId = `${domKey}-step-heading`;
  const stepId = `${domKey}-step`;

  return (
    <li>
      <section
        id={stepId}
        aria-labelledby={headingId}
        aria-current={isCurrent ? "step" : undefined}
        className={`rounded-xl border bg-white p-5 shadow-sm ${
          isCurrent ? "border-brand/40 ring-1 ring-brand/20" : "border-gray-200"
        }`}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <StepMarker index={index} status={step.status} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id={headingId}
                  tabIndex={isCurrent ? -1 : undefined}
                  className={`text-base font-semibold ${
                    isComplete ? "text-gray-500" : "text-gray-900"
                  } ${FOCUS_CLASS}`}
                >
                  {step.label}
                </h2>
                {step.optional && (
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                    Optional
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm leading-relaxed text-gray-600">
                {step.description}
              </p>
              {showInlineError && (
                <p className="mt-2 text-sm font-medium text-red-700">
                  This step was not saved. Try again.
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {isComplete ? (
              <span className="rounded-full bg-green-50 px-3 py-1 text-sm font-medium text-green-700 ring-1 ring-inset ring-green-100">
                Done
              </span>
            ) : (
              <Link
                href={step.href}
                className={`inline-flex items-center justify-center rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 ${FOCUS_CLASS}`}
              >
                {step.cta}
              </Link>
            )}
            {step.helpHref && step.helpCta && (canInvite || step.key.startsWith("tf_") || step.key === "property") && !isComplete && (
              <Link
                href={step.helpHref}
                className={`inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 ${FOCUS_CLASS}`}
              >
                {step.helpCta}
              </Link>
            )}
            {step.canMarkHandled && !isComplete && (
              <form action={markRailStepHandled}>
                <button
                  type="submit"
                  className={`inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 ${FOCUS_CLASS}`}
                >
                  Mark handled
                </button>
              </form>
            )}
          </div>
        </div>
      </section>
    </li>
  );
}

function StepMarker({
  index,
  status,
}: {
  index: number;
  status: OnboardingWizardStep["status"];
}) {
  if (status === "complete") {
    return (
      <span
        aria-label={`Step ${index} complete`}
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white"
      >
        ✓
      </span>
    );
  }
  if (status === "current") {
    return (
      <span
        aria-label={`Step ${index} current`}
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-brand ring-2 ring-brand"
      >
        {index}
      </span>
    );
  }
  return (
    <span
      aria-label={`Step ${index} not started`}
      className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-sm font-medium text-gray-500"
    >
      {index}
    </span>
  );
}
