import { HELPER_FILL_SITES, KIT_OTHER_LINE } from "@/lib/posting-copy";
import { feedPath } from "@/lib/feed-key";
import { CREDIT_CHECK_ONE_LINE, CREDIT_CHECK_ONTARIO_LINE, LTB_CHECK_LINE } from "@/lib/credit-check";
import { safeTenancyBack } from "@/lib/rent-return";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminEmails } from "@/lib/provisioning-server";
import { channelShownFor } from "@/lib/posting-lanes";
import { isAdminEmail } from "@/lib/provisioning";
import { settingsAccountStatusToSave, siteSigninLinksOn } from "@/lib/site-signin";
import Link from "next/link";
import { headers } from "next/headers";
import { getCurrentOrg } from "@/lib/org";
import { loadOrgMailingAddress } from "@/lib/past-renters-fit-server";
import { getRoleForOrg } from "@/lib/membership";
import { canUseRenterSms, POSTING_ADDON_HREF, POSTING_ADDON_ON_SALE, PAD_PLAN_LINE, PAD_PLAN_HREF, canCollectRentByPlan } from "@/lib/billing";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { isOwnNumberSmsConfigured, isSmsConfigured } from "@/lib/sms";
import { orgHasSwitch } from "@/lib/platform-switches";
import { orgOwnSmsNumber } from "@/lib/org-sms-numbers";
import { textsSentThisMonth } from "@/lib/sms-limit";
import { textCapForPlan } from "@/lib/billing";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_BRAND_COLOR } from "@/lib/branding";
import {
  accessibleBrand,
  isBrandColorTooLight,
  brandGradientCss,
} from "@/lib/brand-theme";
import {
  updateBrandIdentity,
  updatePublicContact,
  updateDistributionChannelAccount,
  saveMessageSetup,
  requestMailAlias,
  updateOrganizationFeatureFlag,
  sendTestEmailAction,
  uploadOrgLogo,
  removeOrgLogo,
  closeAccount,
  requestTexting,
  updateScreeningLink,
  updateApplicationLink,
} from "./actions";
import { ACCOUNT_CLOSURE_MESSAGES } from "@/lib/account-closure";
import { CopyLinkButton } from "@/components/copy-link-button";
import {
  summarizeFeed,
  type FeedListingInput,
  type FeedMissingField,
} from "@/lib/listing-feed";
import { logoUploadErrorMessage } from "@/lib/logo";
import BrandColorField from "@/components/brand-color-field";
import { RenterPagePreview } from "@/components/renter-page-preview";
import { SettingsTabs, type SettingsTab } from "@/components/settings-tabs";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import { messageSetupFlash } from "@/lib/message-setup-save";
import { PageHeader, IconTile } from "@/components/ui";
import { TeamSection } from "./team-section";
import { HelperPayCard } from "./helper-pay-card";
import { loadPayApproverChoices, loadPaySettings } from "@/lib/helper-pay-server";
import { roleCan } from "@/lib/roles";
import {
  facebookOAuthConfigured,
  fbPageChannelEnabled,
  igChannelEnabledForOrg,
} from "@/lib/facebook-page-oauth";
import { FacebookPageCard, type FacebookPageCardView } from "./facebook-page-card";
import { Icons } from "@/components/icons";
import RotessaSettingsCard, {
  type RotessaAccountView,
} from "@/components/rotessa-settings-card";
import StripeConnectSettingsCard, {
  type StripeConnectAccountView,
} from "@/components/stripe-connect-settings-card";
import { encryptionConfigured } from "@/lib/crypto";
import { getStripe } from "@/lib/stripe";
import {
  CHANNEL_ACCOUNT_STATUSES,
  allChannelCapabilities,
  isChannelAccountStatus,
  type ChannelAccountStatus,
} from "@/lib/distribution-capabilities";
import {
  channelByKey,
  channelConnectionChecklistActionLabel,
  groupChannelConnectionChecklist,
  recommendedChannelConnectionChecklistAction,
  type ChannelConnectionStage,
  type ConnectChipTone,
} from "@/lib/distribution-channels";
import {
  publishChannelMeta,
} from "@/lib/distribution-publish";
import {
  distributionChannelContract,
  distributionExecutionLabel,
  distributionLaunchStateLabel,
  resolveDistributionLaunchReadiness,
  type DistributionChannelContract,
  type DistributionLaunchReadiness,
} from "@/lib/distribution-channel-contracts";
import { envFlagEnabled } from "@/lib/auto-listing-copy";
import {
  SETTINGS_ORG_FEATURES,
  envMasterForFeature,
  featureFlagOverrideForOrg,
  isFeatureEnabledForOrg,
  loadOrganizationFeatureFlags,
  planDefaultForFeature,
} from "@/lib/feature-entitlements";
import {
  mailAliasEmailFor,
  mailAliasProvisionStatusLabel,
  type MailAliasProvisionStatus,
} from "@/lib/mail-alias-provisioning";
import {
  portalRequirementActionPlanFor,
  type PortalRequirementActionPlan,
} from "@/lib/portal-requirements";
import { displayCanadianNumber } from "@/lib/texting-setup-emails";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";

export const dynamic = "force-dynamic";

// Settings is grouped into top tabs (S227 restructure; IA locked in
// VACANTLESS-SETTINGS-USABILITY-AUDIT-2026-06-17.md Section 8). S275 IA Step 3
// slimmed it: screening + building policy + the Lease Clauses tab moved to
// their point-of-use, leaving brand / comms / banking / account. The active tab
// comes from ?tab=, but each section's redirect-based save also carries the
// right tab; for the few flash params that don't (legacy rotessa/stripe
// redirects), we infer the tab from which flash is present so the user always
// lands back where they were.
/** S835a: "1 tenant" or "3 tenants" for the refused-disconnect banner. */
function liveRentCount(n: string | undefined): string {
  const count = Math.max(1, Math.floor(Number(n) || 1));
  return count === 1 ? "1 tenant" : `${count} tenants`;
}

function resolveTab(sp: Record<string, string | undefined>): SettingsTab {
  const t = sp.tab;
  if (
    t === "brand" ||
    t === "distribution" ||
    t === "comms" ||
    t === "banking" ||
    t === "account" ||
    t === "team"
  ) {
    return t;
  }
  if (sp.team) return "team";
  if (sp.distribution || sp.fb) return "distribution";
  if (sp.rotessa || sp.stripeconnect) return "banking";
  if (sp.features) return "account";
  if (sp.test || sp.sender || sp.renter || sp.sms || sp.confirm || sp.autoclose || sp.compliance) {
    return "comms";
  }
  // saved / error / logo / logoerr all belong to the brand tab.
  return "brand";
}

const ACCOUNT_STATUS_LABELS: Record<ChannelAccountStatus, string> = {
  not_started: "Not started",
  needs_setup: "Needs setup",
  submitted: "Submitted",
  accepted: "Accepted",
  paused: "Paused",
  rejected: "Rejected",
  connected: "Connected",
  needs_login: "Needs login",
  needs_payment: "Needs payment",
};

const STATUS_CHIP: Record<ConnectChipTone, string> = {
  positive: "bg-green-50 text-green-700",
  warning: "bg-amber-50 text-amber-700",
  danger: "bg-red-50 text-red-700",
  neutral: "bg-gray-100 text-gray-600",
  accent: "bg-blue-50 text-blue-700",
};

type RequirementFlagChip = {
  key: string;
  label: string;
  className: string;
};

function requirementFlagChips(
  plan: PortalRequirementActionPlan | null,
): RequirementFlagChip[] {
  const chips: RequirementFlagChip[] = [];
  if (!plan) return chips;
  if (plan.requiresAccount) {
    chips.push({
      key: "account",
      label: "Account",
      className: "bg-blue-50 text-blue-700",
    });
  }
  if (plan.requiresPayment) {
    chips.push({
      key: "payment",
      label: "Payment",
      className: "bg-amber-50 text-amber-700",
    });
  }
  if (plan.requiresProof) {
    chips.push({
      key: "proof",
      label: "Proof",
      className: "bg-emerald-50 text-emerald-700",
    });
  }
  if (plan.requiresBroker) {
    chips.push({
      key: "broker",
      label: "Broker",
      className: "bg-slate-100 text-slate-700",
    });
  }
  if (plan.requiresFeedRoute) {
    chips.push({
      key: "feed",
      label: "Feed route",
      className: "bg-cyan-50 text-cyan-700",
    });
  }
  if (plan.requiresAudience) {
    chips.push({
      key: "audience",
      label: "Audience",
      className: "bg-indigo-50 text-indigo-700",
    });
  }
  return chips;
}

type MailAliasProvisionView = {
  id: string;
  requested_alias: string;
  status: MailAliasProvisionStatus;
  provider: string;
  expected_forward_to_email: string | null;
  expected_ingest_email: string | null;
  provider_forward_readback: string[] | null;
  provider_verified_at: string | null;
  last_error: string | null;
  updated_at: string;
};

function cadInputValue(cents: number | null | undefined): string {
  return typeof cents === "number" && cents > 0 ? (cents / 100).toFixed(2) : "";
}

function stageFromLaunchReadiness(
  readiness: DistributionLaunchReadiness,
): ChannelConnectionStage {
  switch (readiness.state) {
    case "ready":
      return {
        state: "connected_ready",
        label: "Ready",
        nextActionLabel: "Launch from property",
        helper: readiness.reason,
        tone: "positive",
        canConnect: false,
        countsAsReady: true,
      };
    case "needs_authorization":
      return {
        state: "connected_needs_authorization",
        label: "Needs authorization",
        nextActionLabel: "Authorize posting",
        helper: readiness.reason,
        tone: "warning",
        canConnect: false,
        countsAsReady: false,
      };
    case "needs_spend_limit":
      return {
        state: "needs_payment_or_setup",
        label: "Needs spend limit",
        nextActionLabel: "Set spend limit",
        helper: readiness.reason,
        tone: "warning",
        canConnect: true,
        countsAsReady: false,
      };
    case "needs_account":
      return {
        state: "needs_payment_or_setup",
        label: "Needs account",
        nextActionLabel: "Connect account",
        helper: readiness.reason,
        tone: "accent",
        canConnect: true,
        countsAsReady: false,
      };
    case "needs_broker":
      return {
        state: "broker_route",
        label: "Broker route",
        nextActionLabel: "Create broker handoff",
        helper: readiness.reason,
        tone: "neutral",
        canConnect: false,
        countsAsReady: false,
      };
    case "fallback_task":
      return {
        state: "planned_or_unavailable",
        label: "Fallback task",
        nextActionLabel: "Use fallback task",
        helper: readiness.reason,
        tone: "neutral",
        canConnect: false,
        countsAsReady: false,
      };
    case "planned":
      return {
        state: "planned_or_unavailable",
        label: "Planned",
        nextActionLabel: "Wait for integration",
        helper: readiness.reason,
        tone: "neutral",
        canConnect: false,
        countsAsReady: false,
      };
  }
}

function contractBadgeLabels(contract: DistributionChannelContract): string[] {
  const labels = [distributionExecutionLabel(contract.executionKind)];
  if (contract.authorizationKind === "posting") labels.push("Authorize posting");
  if (contract.authorizationKind === "posting_and_refresh") {
    labels.push("Authorize post/refresh");
  }
  if (contract.spendKind !== "none") labels.push("Paid pass-through");
  if (contract.refreshKind === "ttl_auto") labels.push("Keep-live ready");
  if (contract.takedownKind === "api_delete") labels.push("API takedown");
  if (contract.takedownKind === "headless_delete") labels.push("Automated takedown");
  return labels;
}

export default async function SettingsPage(
  props: {
    searchParams: Promise<{
      tab?: string;
      credit?: string;
      appform?: string;
      saved?: string;
      error?: string;
      test?: string;
      to?: string;
      logo?: string;
      logoerr?: string;
      rotessa?: string;
      stripeconnect?: string;
      /** S835a: how many tenancies still collect rent, on a refused disconnect. */
      n?: string;
      back?: string; // S834a: tenancy to return to after Stripe setup
      reason?: string;
      sender?: string; // Communications → Email sender flash
      renter?: string; // Communications → Renter messages flash
      sms?: string; // Communications → Text messages flash
      confirm?: string; // Communications → Showing confirmation flash
      autoclose?: string; // Communications → Showing auto-close flash
      setup?: string; // S717: Message setup one-Save result
      compliance?: string; // Communications → Compliance calendar flash
      features?: string; // Plan & admin → Feature access flash
      close?: string; // Plan & admin → Close this account flash (S702)
      feed?: string; // Public Page & Brand → syndication contact flash
      distribution?: string; // Distribution → channel account/setup flash
      fb?: string; // Distribution → Facebook Page connect/disconnect flash (S705)
      team?: string; // S744: Team tab flash
      helpsetup?: string; // S830d: "Have someone set it up for me" from Getting started
      helper_pay?: string; // S869g: Posting -> Helper may pay approved site fees flash
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) return null;
  const currentOrgRole = await getRoleForOrg(org.id);
  const canManageOwnerSettings = currentOrgRole === "owner_admin";

  // Properties power the "View public renter page" picker — a one-click way to
  // see exactly what renters get from the shared intake URL, for ANY listing
  // (F2 fix, S225: this used to surface only the newest property).
  const supabase = createClient();
  const postLeaseEnabled = await orgShowsPostLease(supabase, org.id);
  // S732 walk-through: the Rental site accounts tab promised "we post your
  // ads for you" and showed the Kijiji paid-ad limits to an account without
  // the Posting add-on. Read the add-on once and say what applies.
  const robotPostingAccess = await readRobotPostingAccess(supabase, org.id);
  // S868g: the sender mailing address (CASL footer on renter marketing emails).
  // Read on its own so the page still loads before migration 0364.
  const mailing = await loadOrgMailingAddress(supabase, org.id);
  // Only listings that actually render a public /r page belong in the picker.
  // get_public_listing 404s 'draft' + 'off_market' (migration 0020), so a draft
  // (e.g. a freshly duplicated rental) would lead to a 404 - exclude both here.
  // 'paused'/'leased' still load a "no longer available" page, fine to preview.
  // Carry status so the picker can flag a leased/paused listing — its public
  // page LOADS but says "no longer available", so it must not read like a Live
  // rental in the picker (Codex QA re-review).
  const { data: propertyRows } = await supabase
    .from("properties")
    .select("id, address, status")
    .eq("organization_id", org.id)
    .not("status", "in", "(draft,off_market)")
    .order("created_at", { ascending: false });
  const renterPageProperties = (propertyRows ?? []) as {
    id: string;
    address: string;
    status: string;
  }[];

  // The signed-in operator's own email prefills the test-send recipient — the
  // common case is "send it to me so I can see what renters get".
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const operatorEmail = user?.email ?? "";
  const isPlatformAdmin = isAdminEmail(operatorEmail, adminEmails());
  const { data: mailAliasProvisionRows } = await supabase
    .from("org_mail_alias_provisions")
    .select(
      "id, requested_alias, status, provider, expected_forward_to_email, expected_ingest_email, provider_forward_readback, provider_verified_at, last_error, updated_at",
    )
    .eq("organization_id", org.id)
    .neq("status", "disabled")
    .order("updated_at", { ascending: false })
    .limit(1);
  const mailAliasProvision = (mailAliasProvisionRows?.[0] ??
    null) as MailAliasProvisionView | null;
  const activeMailAliasEmail = org.mail_alias
    ? mailAliasEmailFor(org.mail_alias)
    : null;

  // Rotessa rent-collection connection for the selected org. The stored key is
  // never read here — we only surface status + environment.
  const { data: rotessaRows } = await supabase
    .from("rotessa_accounts")
    .select("environment, connection_status, last_verified_at, last_error, api_key_encrypted")
    .eq("organization_id", org.id)
    .limit(1);
  const rotessaRow = rotessaRows?.[0] as
    | {
        environment: string;
        connection_status: string;
        last_verified_at: string | null;
        last_error: string | null;
        api_key_encrypted: string | null;
      }
    | undefined;
  const rotessaAccount: RotessaAccountView | null = rotessaRow
    ? {
        environment: rotessaRow.environment,
        connection_status: rotessaRow.connection_status,
        last_verified_at: rotessaRow.last_verified_at,
        last_error: rotessaRow.last_error,
        hasKey: !!rotessaRow.api_key_encrypted,
      }
    : null;
  const rotessaEncConfigured = encryptionConfigured();

  // Stripe Connect rent-collection connection for the selected org. We surface
  // only the cached status snapshot — never a secret (there isn't one).
  const { data: stripeConnectRows } = await supabase
    .from("stripe_connect_accounts")
    .select(
      "connected_account_id, country, charges_enabled, payouts_enabled, details_submitted, acss_status, ach_status, onboarding_state, last_synced_at, last_error",
    )
    .eq("organization_id", org.id)
    .limit(1);
  const stripeConnectRow = stripeConnectRows?.[0] as
    | {
        connected_account_id: string;
        country: string | null;
        charges_enabled: boolean;
        payouts_enabled: boolean;
        details_submitted: boolean;
        acss_status: string;
        ach_status: string;
        onboarding_state: string;
        last_synced_at: string | null;
        last_error: string | null;
      }
    | undefined;
  const stripeConnectAccount: StripeConnectAccountView | null = stripeConnectRow
    ? {
        connected: !!stripeConnectRow.connected_account_id,
        country: stripeConnectRow.country,
        charges_enabled: stripeConnectRow.charges_enabled,
        payouts_enabled: stripeConnectRow.payouts_enabled,
        details_submitted: stripeConnectRow.details_submitted,
        acss_status: stripeConnectRow.acss_status,
        ach_status: stripeConnectRow.ach_status,
        onboarding_state: stripeConnectRow.onboarding_state,
        last_synced_at: stripeConnectRow.last_synced_at,
        last_error: stripeConnectRow.last_error,
      }
    : null;
  const stripeConfigured = !!getStripe();

  // IA Step 3 (S275): the lease clause library moved to /dashboard/tenants/
  // lease-clauses. Its fetch + flash handling live on that page now.

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  // Absolute origin for the renter-page picker (empty -> relative path).
  const renterPageBaseUrl = host ? `${proto}://${host}` : "";

  // Listing syndication feed readiness (S242 feed completeness + operator
  // surface). Call the SAME anon get_org_listing_feed RPC the public /api/feed
  // route serves, so the readiness numbers match the live feed exactly
  // (available listings only; photos joined from property_photos).
  const { data: feedData } = await supabase.rpc("get_org_listing_feed", {
    p_org_slug: org.slug,
  });
  const feedListingsRaw =
    feedData && typeof feedData === "object" && "listings" in feedData
      ? (feedData as { listings?: unknown }).listings
      : [];
  const feedListings = (
    Array.isArray(feedListingsRaw) ? feedListingsRaw : []
  ) as FeedListingInput[];
  const feedSummary = summarizeFeed(
    {
      name: org.name,
      slug: org.slug,
      contact_phone: org.public_contact_phone,
      contact_email: org.public_contact_email,
    },
    feedListings,
  );
  // S869c: the feed URL carries its key (lib/feed-key); the slug alone is a 404.
  const feedPathWithKey = feedPath(org.slug);
  const feedUrl = feedPathWithKey ? `${renterPageBaseUrl}${feedPathWithKey}` : "";
  const FEED_MISSING_LABEL: Record<FeedMissingField, string> = {
    price: "monthly rent",
    photo: "at least one photo",
    description: "a description",
    description_short: "a longer description (50+ characters)",
    address: "the address",
  };

  const { data: distributionAccountRows } = await supabase
    .from("distribution_channel_accounts")
    .select(
      "channel, account_status, automation_authorized, feed_url, manager_url, external_account_label, contact_name, contact_email, notes, last_setup_checked_at, last_successful_publish_at, last_verification_at, spend_authorized, spend_max_cents, spend_period_max_cents, spend_authorized_at, spend_authorized_by, spend_revoked_at",
    )
    .eq("organization_id", org.id)
    .order("channel", { ascending: true });
  type DistributionAccountRow = {
    channel: string;
    account_status: string;
    automation_authorized: boolean | null;
    feed_url: string | null;
    manager_url: string | null;
    external_account_label: string | null;
    contact_name: string | null;
    contact_email: string | null;
    notes: string | null;
    last_setup_checked_at: string | null;
    last_successful_publish_at: string | null;
    last_verification_at: string | null;
    spend_authorized: boolean | null;
    spend_max_cents: number | null;
    spend_period_max_cents: number | null;
    spend_authorized_at: string | null;
    spend_authorized_by: string | null;
    spend_revoked_at: string | null;
  };
  const distributionAccountByChannel = new Map<string, DistributionAccountRow>();
  for (const row of (distributionAccountRows ?? []) as DistributionAccountRow[]) {
    distributionAccountByChannel.set(row.channel, row);
  }
  // S705: the Facebook Page card. Read capabilities on their own so the main
  // account query above keeps its shape.
  const facebookPageEnabled = facebookOAuthConfigured() && fbPageChannelEnabled();
  let facebookPageView: FacebookPageCardView | null = null;
  if (facebookPageEnabled) {
    const { data: metaRows } = await supabase
      .from("distribution_channel_accounts")
      .select("channel, account_status, external_account_label, capabilities")
      .eq("organization_id", org.id)
      .in("channel", ["facebook_feed", "instagram"]);
    type MetaRow = {
      channel: string;
      account_status: string | null;
      external_account_label: string | null;
      capabilities: Record<string, unknown> | null;
    };
    const rows = (metaRows ?? []) as MetaRow[];
    const fbRow = rows.find((r) => r.channel === "facebook_feed") ?? null;
    const igRow = rows.find((r) => r.channel === "instagram") ?? null;
    facebookPageView = {
      pageStatus: fbRow?.account_status ?? null,
      pageName: fbRow?.external_account_label ?? null,
      instagramEnabled: igChannelEnabledForOrg(org.id),
      instagramStatus: igRow?.account_status ?? null,
      instagramLabel: igRow?.external_account_label ?? null,
      instagramHasBusinessAccount:
        igRow?.capabilities?.linked_ig_business_account !== false,
    };
  }
  const distributionChannels = allChannelCapabilities().map((cap) => {
    const account = distributionAccountByChannel.get(cap.channel) ?? null;
    const accountStatus = isChannelAccountStatus(account?.account_status)
      ? account.account_status
      : null;
    const actionPlan = portalRequirementActionPlanFor(cap.channel);
    const contract = distributionChannelContract(cap.channel);
    const launchReadiness = resolveDistributionLaunchReadiness(contract, {
      accountStatus,
      automationAuthorized: account?.automation_authorized === true,
      spendAuthorized: account?.spend_authorized === true,
      spendMaxCents: account?.spend_max_cents ?? null,
      spendRevokedAt: account?.spend_revoked_at ?? null,
      feedAccepted: Boolean(account?.feed_url),
    });
    const connectionStage = stageFromLaunchReadiness(launchReadiness);
    return {
      cap,
      meta: publishChannelMeta(cap.channel),
      contract,
      launchReadiness,
      account,
      accountStatus: accountStatus ?? "not_started",
      connectionStage,
      actionPlan,
      requirementChips: requirementFlagChips(actionPlan),
      contractBadges: contractBadgeLabels(contract),
    };
  });
  const connectSummary = distributionChannels.reduce(
    (summary, { connectionStage }) => {
      if (
        connectionStage.state === "connected_ready" ||
        connectionStage.state === "always_on"
      ) {
        summary.ready += 1;
      } else if (connectionStage.state === "connected_needs_authorization") {
        summary.authorization += 1;
      } else if (connectionStage.state === "needs_sign_in") {
        summary.signIn += 1;
      } else if (connectionStage.state === "needs_payment_or_setup") {
        summary.setup += 1;
      } else {
        summary.planned += 1;
      }
      return summary;
    },
    { ready: 0, authorization: 0, signIn: 0, setup: 0, planned: 0 },
  );
  const connectionChecklistGroups = groupChannelConnectionChecklist(
    distributionChannels.map(
      ({ cap, meta, connectionStage, actionPlan, requirementChips }) => ({
        channel: cap.channel,
        label: meta.label,
        stage: connectionStage,
        actionLabel: channelConnectionChecklistActionLabel({
          stage: connectionStage,
          fallbackActionLabel: actionPlan?.primaryActionLabel,
        }),
        requirementChips,
        href: `#channel-${cap.channel}`,
      }),
    ),
  );
  const recommendedConnectionAction =
    recommendedChannelConnectionChecklistAction(connectionChecklistGroups);

  const color = org.brand_color || DEFAULT_BRAND_COLOR;
  const showingConfirmMode = org.showing_confirm_mode === "agent" ? "agent" : "auto";
  const autoReleaseHours =
    Number.isInteger(org.auto_release_unconfirmed_hours) &&
    org.auto_release_unconfirmed_hours >= 1 &&
    org.auto_release_unconfirmed_hours <= 24
      ? org.auto_release_unconfirmed_hours
      : 2;
  const autocloseFlash = searchParams.autoclose;
  const autocloseHours =
    Number.isInteger(org.showing_autoclose_after_hours) &&
    org.showing_autoclose_after_hours >= 24 &&
    org.showing_autoclose_after_hours <= 336
      ? org.showing_autoclose_after_hours
      : 48;
  // The preview mirrors what renters actually see: the dashboard header and
  // public pages use an accessibility-guardrailed (darkened-as-needed) variant
  // so white text stays readable on a pale color.
  const displayColor = accessibleBrand(color);
  // Saved brand surface for the preview card: an ombre when a second stop is
  // set, otherwise the solid (both legibility-guarded).
  const displayBg = brandGradientCss(color, org.brand_color_secondary);
  const wasDarkened = isBrandColorTooLight(color);

  const tab = resolveTab(searchParams);

  // --- Flash flags ---
  const saved = searchParams.saved === "1"; // brand identity saved
  const error = searchParams.error; // brand identity validation/save error
  const test = searchParams.test;
  const testedTo = searchParams.to;
  const logoSaved = searchParams.logo === "saved";
  const logoRemoved = searchParams.logo === "removed";
  const logoErr = searchParams.logoerr;
  const logoErrMsg =
    logoErr === "empty" || logoErr === "type" || logoErr === "size"
      ? logoUploadErrorMessage(logoErr)
      : logoErr
        ? "Something went wrong uploading your logo. Please try again."
        : null;
  const senderFlash = searchParams.sender;
  const setupFlash = messageSetupFlash(searchParams.setup);
  const renterFlash = searchParams.renter;
  const smsFlash = searchParams.sms;
  const confirmFlash = searchParams.confirm;
  const complianceFlash = searchParams.compliance;
  const featuresFlash = searchParams.features;
  const canRenterSms = canUseRenterSms(org.plan);
  const featureFlags = await loadOrganizationFeatureFlags(supabase, org.id);
  const featureControls = SETTINGS_ORG_FEATURES.map((feature) => {
    const envMaster = envMasterForFeature(feature.key);
    const envEnabled = envMaster ? envFlagEnabled(process.env[envMaster]) : null;
    return {
      ...feature,
      envMaster,
      envEnabled,
      effectiveEnabled: isFeatureEnabledForOrg(
        feature.key,
        { ...org, featureFlags },
        { env: process.env },
      ),
      override: featureFlagOverrideForOrg(feature.key, { ...org, featureFlags }),
      planDefault: planDefaultForFeature(feature.key, org.plan),
    };
  });
  // S528 honesty: the toggle is a PLAN feature, but whether texts actually go
  // out is a TRANSPORT fact (SMS_LIVE + provider creds). Read it so the UI
  // never implies texting while the account's SMS is not connected.
  // S717: an account texts when it has its own number (staff turn it on) or
  // staff put it on the shared number (Agile today).
  const smsAdmin = createAdminClient();
  const ownSmsNumber = await orgOwnSmsNumber(smsAdmin, org.id);
  const orgTexts =
    !!ownSmsNumber || (await orgHasSwitch(smsAdmin, "shared_sms_number", org.id));
  const smsTransportReady = ownSmsNumber ? isOwnNumberSmsConfigured() : isSmsConfigured();
  // S726f: texting request (0253) and this month's texts against the limit.
  const { data: smsReqRow } = smsAdmin
    ? await smsAdmin.from("organizations").select("sms_requested_at").eq("id", org.id).maybeSingle()
    : { data: null };
  const smsRequestedAt = (smsReqRow as { sms_requested_at: string | null } | null)?.sms_requested_at ?? null;
  const textsThisMonth = ownSmsNumber ? await textsSentThisMonth(smsAdmin, org.id) : 0;
  // S762: read on its own so a missing column never breaks Settings.
  let alertMobile: string | null = null;
  // The field shows only once the column exists (migration 0274), so a save never fails on it.
  let alertMobileReady = false;
  try {
    if (!smsAdmin) throw new Error("no admin");
    const { data: am, error: amErr } = await smsAdmin
      .from("organizations")
      .select("alert_mobile_e164")
      .eq("id", org.id)
      .maybeSingle();
    alertMobileReady = !amErr;
    alertMobile = ((am as { alert_mobile_e164?: string | null } | null)?.alert_mobile_e164 ?? null) || null;
  } catch {
    alertMobile = null;
  }
  // S869g: the helper Pay switch, read only on the Posting tab. Off when there is no row.
  const payAdmin = tab === "distribution" ? createAdminClient() : null;
  const [paySettings, payTeammates] = payAdmin
    ? await Promise.all([loadPaySettings(payAdmin, org.id), loadPayApproverChoices(payAdmin, org.id)])
    : [null, []];

  return (
    <div>
      <PageHeader
        icon={<Icons.settings />}
        title="Company settings"
        subtitle="Control how your brand appears to renters and how automated messages behave."
      />

      <SettingsTabs active={tab} hidden={postLeaseEnabled ? [] : ["banking"]} />

      {/* ================= Tab 1 - Public Page & Brand ================= */}
      {tab === "brand" && (
        <div className="mt-6 space-y-6">
          {saved && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Branding saved. Renter-facing pages and emails now use these details.
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error === "save"
                ? "Something went wrong saving your changes. Please try again."
                : "Some fields weren't valid. Check the brand color (a hex like #0e8c8c)."}
            </div>
          )}
          {logoSaved && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Logo updated. It now appears on your public pages and emails.
            </div>
          )}
          {logoRemoved && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
              Logo removed. Your business name shows in its place.
            </div>
          )}
          {logoErrMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {logoErrMsg}
            </div>
          )}

          <form
            action={updateBrandIdentity}
            className="grid grid-cols-1 gap-6 lg:grid-cols-3"
          >
            {/* Editable fields */}
            <div className="lg:col-span-2 rounded-2xl border border-gray-200 bg-white p-5">
              <div className="mb-4 flex items-center gap-2.5">
                <IconTile size="sm"><Icons.bolt className="h-4 w-4" /></IconTile>
                <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Brand details
                </h3>
              </div>

              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Business name
                </span>
                <input
                  name="name"
                  type="text"
                  required
                  maxLength={120}
                  defaultValue={org.name}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  Shown as the sender name and sign-off in every email to renters.
                </span>
              </label>

              <div className="mt-5">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Brand color
                </span>
                <span className="mb-2 block text-xs text-gray-400">
                  Used for the header bar, listing accents, and the email accent
                  stripe. Pick one color or a blend of two.
                </span>
                <BrandColorField
                  defaultPrimary={color}
                  defaultSecondary={org.brand_color_secondary}
                  logoUrl={org.logo_url}
                />
              </div>
            </div>

            {/* Live (saved-state) preview */}
            <div className="rounded-2xl border border-gray-200 bg-white p-5">
              <div className="mb-4 flex items-center gap-2.5">
                <IconTile size="sm"><Icons.page className="h-4 w-4" /></IconTile>
                <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Preview
                </h3>
              </div>
              <div className="overflow-hidden rounded-lg border border-gray-200">
                {/* Mini renter header - white text on the brand, exactly as renters see it */}
                <div
                  className="flex items-center gap-2 px-4 py-3 text-white"
                  style={{ background: displayBg }}
                >
                  {org.logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={org.logo_url} alt={org.name} className="max-h-7" />
                  ) : (
                    <span className="text-sm font-bold">{org.name}</span>
                  )}
                </div>
                <div className="p-4">
                  <p className="text-sm font-semibold text-gray-900">{org.name}</p>
                  <p className="mt-1 text-xs text-gray-500">
                    Hi there, thanks for your interest. Someone from our team will
                    be in touch shortly.
                  </p>
                  <span
                    className="mt-3 inline-flex rounded-lg px-3 py-1.5 text-xs font-medium text-white"
                    style={{ background: displayBg }}
                  >
                    Book a viewing
                  </span>
                </div>
              </div>
              <p className="mt-3 text-xs text-gray-400">
                Reflects your last saved branding. Save changes to update it.
              </p>
              {wasDarkened && (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  Your brand color is light, so we use a slightly darker shade
                  ({displayColor}) behind white text (your header, buttons, and
                  links) to keep it readable. Your exact color is saved.
                </p>
              )}
            </div>

            {/* Sticky save bar - stays in view while you scroll the form */}
            <div className="sticky bottom-4 lg:col-span-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white/95 px-5 py-3 shadow-lg backdrop-blur">
                <p className="text-xs text-gray-500">
                  Changes apply to your renter-facing pages and emails as soon as
                  you save.
                </p>
                <button className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white shadow-sm">
                  Save changes
                </button>
              </div>
            </div>
          </form>

          {/* Logo - uploaded to storage; sets the image on the public page + emails */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="flex items-center gap-2.5">
              <IconTile size="sm"><Icons.page className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Logo
              </h3>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Shown on your public listing pages and at the top of every email to
              renters. Use a PNG, JPG, WebP, GIF, or SVG up to 2 MB.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <div className="flex h-16 w-40 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-3">
                {org.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={org.logo_url}
                    alt={org.name}
                    className="max-h-12 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-gray-400">No logo yet</span>
                )}
              </div>

              <form
                action={uploadOrgLogo}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="file"
                  name="logo"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  required
                  className="text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand file:px-4 file:py-2 file:text-sm file:font-medium file:text-white"
                />
                <button className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                  Upload
                </button>
              </form>
            </div>

            {org.logo_url && (
              <form action={removeOrgLogo} className="mt-3">
                <button className="text-xs font-medium text-red-600 hover:text-red-700">
                  Remove logo
                </button>
              </form>
            )}
          </div>

          {/* Public renter page - see exactly what renters get from your link */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <IconTile size="sm"><Icons.page className="h-4 w-4" /></IconTile>
                <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Public renter page
                </h3>
              </div>
              <RenterPagePreview
                properties={renterPageProperties}
                baseUrl={renterPageBaseUrl}
              />
            </div>
            <p className="mt-2 text-sm text-gray-500">
              Open the live page renters see when you share a listing link - pick
              any listing to preview its branded inquiry and booking page.
            </p>
          </div>

          {/* --- Public contact details. The org phone/email renters and rental
              sites see - used on the public renter page, N1/N4 notices, receipts,
              and reminder emails - plus the private landlord account email. The
              listing-feed link and feed readiness now live on
              Settings → Rental site accounts (IA Slice 2, S604). */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2.5">
              <IconTile size="sm"><Icons.page className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Public contact details
              </h3>
              {feedSummary.orgPhoneMissing && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                  Add contact phone
                </span>
              )}
            </div>
            <p className="mt-3 text-sm text-gray-500">
              The phone and email renters see on your public listing pages and on
              rental sites. Most rental sites require a phone number before they
              will list you.
            </p>

            {searchParams.feed === "saved" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Contact details saved. Your feed contact and private landlord
                campaign email are updated.
              </div>
            )}
            {searchParams.feed === "phone" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                That phone number didn&apos;t look valid. Use a format like
                519-555-0123, or leave it blank.
              </div>
            )}
            {searchParams.feed === "email" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                The contact email must be a valid email address, or left blank.
              </div>
            )}
            {searchParams.feed === "landlord_email" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                The account email must be one valid email address, or left
                blank.
              </div>
            )}
            {searchParams.feed === "address_later" && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                Contact details saved. The mailing address saves after an update.
              </div>
            )}
            {searchParams.feed === "error" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Something went wrong saving your contact details. Please try again.
              </div>
            )}

            {/* Org public contact + private landlord account email (saved by
                updatePublicContact, which redirects back to ?tab=brand). */}
            <form
              action={updatePublicContact}
              className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2"
            >
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Contact phone
                </span>
                <input
                  id="public-contact-phone"
                  name="public_contact_phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="519-555-0123"
                  defaultValue={org.public_contact_phone ?? ""}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  Required by most rental sites. Shown on your listings there so
                  renters can reach you.
                </span>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Contact email <span className="text-gray-400">(optional)</span>
                </span>
                <input
                  id="public-contact-email"
                  name="public_contact_email"
                  type="email"
                  inputMode="email"
                  placeholder="leasing@yourcompany.com"
                  defaultValue={org.public_contact_email ?? ""}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  Leave blank to use your reply-to email.
                </span>
              </label>
              <label id="mailing-address" className="block scroll-mt-6 sm:col-span-2">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Mailing address
                </span>
                <input
                  name="mailing_address"
                  autoComplete="street-address"
                  placeholder="100 King St W, Unit 5, Toronto, Ontario"
                  defaultValue={mailing.address ?? ""}
                  disabled={!mailing.ready}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-50"
                />
                <span className="mt-1 block text-xs text-gray-500">
                  Shown at the bottom of emails you send to past renters. The law asks for it.
                </span>
              </label>
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Landlord email (account contact)
                </span>
                <input
                  name="landlord_campaign_email"
                  type="email"
                  inputMode="email"
                  placeholder="owner@yourcompany.com"
                  defaultValue={org.landlord_campaign_email ?? ""}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  Where we send news about your Vacantless account. Private, never
                  shown on your listings. Leave blank if you do not want these emails.
                </span>
              </label>
              <label className="flex items-start gap-3 sm:col-span-2">
                <input
                  type="checkbox"
                  name="browse_listed"
                  defaultChecked={org.browse_listed !== false}
                  className="mt-1 h-4 w-4 rounded border-gray-300"
                />
                <span>
                  <span className="block text-sm font-medium text-gray-700">
                    Show my rentals on vacantless.com
                  </span>
                  <span className="mt-1 block text-xs text-gray-400">
                    Renters who browse vacantless.com see your available rentals
                    and book a viewing from there. Your phone and email are never
                    shown. Rentals with no ad and no inquiry for 45 days drop off
                    by themselves.
                  </span>
                </span>
              </label>
              <div className="sm:col-span-2">
                <button className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white shadow-sm">
                  Save contact details
                </button>
              </div>
            </form>
          </div>

          {/* IA Step 3 (S275): Renter pre-screening + Building standard policy
              MOVED OUT of this tab to their point-of-use (the brand tab was
              doing 7 jobs - G6). They live where the operator actually uses
              them; these are the bridges (G7 fix). The editors are unchanged. */}
          <div className="grid gap-4 sm:grid-cols-2">
            <Link href="/dashboard/leasing/screening" className="block">
              <div className="flex h-full items-start gap-3.5 rounded-2xl border border-gray-200 bg-gray-50 p-5 transition hover:border-gray-300 hover:bg-gray-100">
                <IconTile size="sm"><Icons.users className="h-4 w-4" /></IconTile>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-gray-900">
                    Renter pre-screening{" "}
                    <span className="font-normal text-brand">→ Renters</span>
                  </h3>
                  <p className="mt-1 text-sm text-gray-500">
                    Questions you ask renters before a viewing now live under
                    Renters. Open to manage.
                  </p>
                </div>
              </div>
            </Link>
            <Link href="/dashboard/properties/standard-policy" className="block">
              <div className="flex h-full items-start gap-3.5 rounded-2xl border border-gray-200 bg-gray-50 p-5 transition hover:border-gray-300 hover:bg-gray-100">
                <IconTile size="sm"><Icons.building className="h-4 w-4" /></IconTile>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-gray-900">
                    Building standard policy{" "}
                    <span className="font-normal text-brand">→ Rentals</span>
                  </h3>
                  <p className="mt-1 text-sm text-gray-500">
                    Your building defaults (lease term, A/C, smoking, on-site
                    management) now live with your Rentals. Open to manage.
                  </p>
                </div>
              </div>
            </Link>
          </div>
        </div>
      )}

      {/* ================= Tab - Distribution ================= */}
      {tab === "brand" && (
        <>
        <div id="application-form" className="mt-6 scroll-mt-6 rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="text-base font-semibold text-gray-900">Rental application</h2>
          <p className="mt-1 text-sm text-gray-600">
            Already take applications in Buildium or another system? Paste its application link. Send application then
            emails your form with the rental&apos;s address. Applications come back there. Leave it
            blank to use the Vacantless application.
          </p>
          {searchParams.appform === "saved" && (
            <p className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">Saved.</p>
          )}
          {searchParams.appform === "bad" && (
            <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              That doesn&apos;t look like a web link. Copy it from your application settings.
            </p>
          )}
          {searchParams.appform === "error" && (
            <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Something went wrong. Please try again.
            </p>
          )}
          <form action={updateApplicationLink} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-sm font-medium text-gray-700">Application link</span>
              <input
                name="application_link_url"
                type="url"
                inputMode="url"
                placeholder="https://"
                defaultValue={org.application_link_url ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-gray-700">System name</span>
              <input
                name="application_link_name"
                placeholder="Buildium"
                defaultValue={org.application_link_name ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="sm:col-span-3">
              <button type="submit" className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white">
                Save
              </button>
              <span className="ml-2 text-xs text-gray-500">In Buildium: Leasing, Applicants, the three dots, Customize rental application, Copy permanent link.</span>
            </div>
          </form>
        </div>
        <div id="credit-check" className="mt-6 scroll-mt-6 rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="text-base font-semibold text-gray-900">Credit checks</h2>
          <p className="mt-1 text-sm text-gray-600">
            Paste the link from your credit check company, such as FrontLobby or SingleKey. Pick one applicant and
            press Ask for credit check. They get the link. Their social insurance number and
            banking details go only to that company.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600">
            <li>{CREDIT_CHECK_ONE_LINE}</li>
            <li>{CREDIT_CHECK_ONTARIO_LINE} If your company offers &quot;tenant pays&quot;, use its landlord-pays option for Ontario rentals.</li>
            <li>{LTB_CHECK_LINE} Each signed applicant on an Ontario rental has a button for it.</li>
          </ul>
          {searchParams.credit === "saved" && (
            <p className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">Saved.</p>
          )}
          {searchParams.credit === "bad" && (
            <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              That doesn&apos;t look like a web link. Copy it from your credit check company&apos;s site.
            </p>
          )}
          {searchParams.credit === "error" && (
            <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Something went wrong. Please try again.
            </p>
          )}
          <form action={updateScreeningLink} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-sm font-medium text-gray-700">Credit check link</span>
              <input
                name="screening_link_url"
                type="url"
                inputMode="url"
                placeholder="https://"
                defaultValue={org.screening_link_url ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-gray-700">Company name</span>
              <input
                name="screening_link_name"
                placeholder="FrontLobby"
                defaultValue={org.screening_link_name ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="sm:col-span-3">
              <button type="submit" className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white">
                Save
              </button>
              <span className="ml-2 text-xs text-gray-500">Leave the link blank to turn this off.</span>
            </div>
          </form>
        </div>
        </>
      )}

      {tab === "distribution" && (
        <div className="mt-6 space-y-6">
          {searchParams.distribution === "saved" && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Account settings saved.
            </div>
          )}
          {searchParams.distribution === "badchannel" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              That channel was not recognized.
            </div>
          )}
          {searchParams.distribution === "url" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Feed and portal links must start with http:// or https://.
            </div>
          )}
          {searchParams.distribution === "contact" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Partner contact email must be a single valid email address, or left blank.
            </div>
          )}
          {searchParams.distribution === "spend" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              To allow paid ads, set the most per ad to more than $0.
            </div>
          )}
          {searchParams.distribution === "error" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Something went wrong saving the channel setup. Please try again.
            </div>
          )}

          {facebookPageView && (
            <FacebookPageCard view={facebookPageView} flash={searchParams.fb} />
          )}

          {/* S702u: landlords see a plain page. The per-site control room
              below is for our team only. */}
          {!isPlatformAdmin && (
            <div id="site-accounts" className="rounded-2xl border border-gray-200 bg-white p-5">
              <h3 className="text-base font-semibold text-gray-900">Your rental site accounts</h3>
              <p className="mt-1 max-w-2xl text-sm text-gray-600">
                {/* S868j: accounts made from 2026-12-07 get no robot posting. */}
                {robotPostingAccess.setup && !robotPostingAccess.addonActive && !robotPostingAccess.legacyFreeRental
                  ? `Connect each site once so renters who write there reach you here. ${HELPER_FILL_SITES}: we fill the form, you press Post. Use the helper on a computer. ${KIT_OTHER_LINE}.`
                  : robotPostingAccess.setup
                  ? "Sign in to each site once. After that we post your ads for you as soon as they are ready. We never see your password."
                  : POSTING_ADDON_ON_SALE
                    ? "With the Posting add-on you sign in to Kijiji, Rentals.ca and Zumper once. Then we post your ads there for you. We never see your password."
                    : "Put your booking link in your Kijiji, Rentals.ca and Zumper ads. Every renter lands in your list."}
              </p>
              {robotPostingAccess.setup || POSTING_ADDON_ON_SALE ? (
                <Link
                  href={robotPostingAccess.setup ? "/dashboard/sites" : POSTING_ADDON_HREF}
                  className="mt-4 inline-block rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm"
                >
                  {robotPostingAccess.setup ? "Go to your site accounts →" : "See the Posting add-on →"}
                </Link>
              ) : null}
            </div>
          )}
          {!isPlatformAdmin &&
            robotPostingAccess.setup &&
            distributionChannels
              .filter(({ cap }) => {
                const ch = channelByKey(cap.channel);
                // S710 audit: Rentals.ca (and Marketplace) show only to the orgs we can post them for.
                if (!channelShownFor(cap.channel, org.id)) return false;
                // S711 audit: with "Sign in once" on, the sign-in page owns the
                // account. Only a site that charges keeps a card here, for its
                // paid-ad limits.
                if (siteSigninLinksOn() && !cap.requiresPayment) return false;
                return ch?.integrationStatus === "live" && ch.connectKind === "account_login";
              })
              .map(({ cap, meta, account, accountStatus }) => {
                const allowed =
                  account?.spend_authorized === true &&
                  account.spend_revoked_at == null &&
                  (account.spend_max_cents ?? 0) > 0;
                // A landlord who names an account for the first time is waiting
                // on a sign-in; we keep any status our team already set. With
                // "Sign in once" on, a Save of the paid-ad limits keeps it as is.
                const statusToSave = settingsAccountStatusToSave(
                  accountStatus,
                  siteSigninLinksOn(),
                );
                return (
                  <form
                    id={`channel-${cap.channel}`}
                    key={`site-${cap.channel}`}
                    action={updateDistributionChannelAccount}
                    className="rounded-2xl border border-gray-200 bg-white p-5"
                  >
                    <input type="hidden" name="channel" value={cap.channel} />
                    {/* Keep what is already saved; this form changes only the account and fees. */}
                    <input type="hidden" name="account_status" value={statusToSave} />
                    <input type="hidden" name="feed_url" value={account?.feed_url ?? ""} />
                    <input type="hidden" name="manager_url" value={account?.manager_url ?? ""} />
                    <input type="hidden" name="contact_name" value={account?.contact_name ?? ""} />
                    <input type="hidden" name="contact_email" value={account?.contact_email ?? ""} />
                    <input type="hidden" name="notes" value={account?.notes ?? ""} />
                    <h3 className="text-base font-semibold text-gray-900">{meta.label}</h3>
                    {siteSigninLinksOn() ? (
                      // S711: the account comes from the sign-in page; keep what is saved.
                      <input
                        type="hidden"
                        name="external_account_label"
                        value={account?.external_account_label ?? ""}
                      />
                    ) : (
                    <label className="mt-3 block max-w-md">
                      <span className="mb-1 block text-sm font-medium text-gray-700">
                        Which {meta.label} account do you use?
                      </span>
                      <input
                        name="external_account_label"
                        type="text"
                        placeholder="The email you sign in with"
                        defaultValue={account?.external_account_label ?? ""}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      />
                      <span className="mt-1 block text-xs text-gray-500">
                        Not your password. We help you sign in once, then we post for you.
                      </span>
                    </label>
                    )}
                    {cap.requiresPayment && (
                      <div className="mt-4 border-t border-gray-100 pt-4">
                        <p className="max-w-2xl text-sm text-gray-600">
                          {meta.label} charges for some ads. We stay inside the limit you set here. A paid ad still waits for you at checkout.
                        </p>
                        <label className="mt-3 flex items-start gap-3">
                          <input
                            name="spend_authorized"
                            type="checkbox"
                            value="1"
                            defaultChecked={allowed}
                            className="mt-1 h-4 w-4 rounded border-gray-300"
                          />
                          <span className="text-sm font-medium text-gray-800">Allow paid {meta.label} ads</span>
                        </label>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <label className="block">
                            <span className="mb-1 block text-xs font-medium text-gray-600">Most per ad, in dollars</span>
                            <input
                              name="spend_max_cad"
                              type="number"
                              inputMode="decimal"
                              min="0.01"
                              step="0.01"
                              placeholder="33.84"
                              defaultValue={cadInputValue(account?.spend_max_cents)}
                              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                            />
                          </label>
                          <label className="block">
                            <span className="mb-1 block text-xs font-medium text-gray-600">Most per month, in dollars</span>
                            <input
                              name="spend_period_max_cad"
                              type="number"
                              inputMode="decimal"
                              min="0.01"
                              step="0.01"
                              placeholder="No limit"
                              defaultValue={cadInputValue(account?.spend_period_max_cents)}
                              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                            />
                            <span className="mt-1 block text-xs text-gray-500">
                              Resets on the 1st of each month, Toronto time.
                            </span>
                          </label>
                        </div>
                      </div>
                    )}
                    <button
                      className="mt-4 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm"
                      type="submit"
                    >
                      Save
                    </button>
                  </form>
                );
              })}

          {isPlatformAdmin && (<>
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <IconTile size="sm"><Icons.link className="h-4 w-4" /></IconTile>
                <div>
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                    Launch setup
                  </h3>
                  <p className="mt-1 max-w-2xl text-sm text-gray-500">
                    Connect each destination once, authorize posting, and set
                    landlord pass-through limits for paid channels.
                  </p>
                  <p className="mt-1 max-w-2xl text-xs text-gray-400">
                    {connectSummary.ready} ready · {connectSummary.authorization} need authorization ·{" "}
                    {connectSummary.setup} need account/spend · {connectSummary.planned} fallback/planned
                  </p>
                </div>
              </div>
              <Link
                href="/dashboard/properties"
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                Open rentals
              </Link>
            </div>
            <div className="mt-5 border-t border-gray-100 pt-4">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Readiness checklist
                  </h4>
                  <p className="mt-1 text-sm text-gray-500">
                    Finish setup here, then launch selected listings from the property dashboard.
                  </p>
                </div>
                <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
                  {recommendedConnectionAction && (
                    <a
                      href={recommendedConnectionAction.item.href ?? undefined}
                      className="flex max-w-full min-w-0 flex-col gap-1.5 rounded-lg border border-brand/20 bg-brand/5 px-3 py-2 text-xs hover:bg-brand/10 sm:min-w-[20rem]"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="shrink-0 font-semibold text-brand">
                          Next readiness step
                        </span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-brand ring-1 ring-brand/15">
                          {recommendedConnectionAction.group.label}
                        </span>
                      </span>
                      <span className="min-w-0 truncate font-medium text-gray-800">
                        {recommendedConnectionAction.item.label}:{" "}
                        {recommendedConnectionAction.item.actionLabel}
                      </span>
                      <span className="min-w-0 truncate text-[11px] text-gray-500">
                        {recommendedConnectionAction.item.stage.label} ·{" "}
                        {recommendedConnectionAction.group.helper}
                      </span>
                      {recommendedConnectionAction.item.requirementChips.length > 0 && (
                        <span className="flex min-w-0 flex-wrap gap-1">
                          {recommendedConnectionAction.item.requirementChips.map((chip) => (
                            <span
                              key={chip.key}
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${chip.className}`}
                            >
                              {chip.label}
                            </span>
                          ))}
                        </span>
                      )}
                    </a>
                  )}
                  <span className="text-xs text-gray-400">
                    {distributionChannels.length} destinations
                  </span>
                </div>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                {connectionChecklistGroups.map((group) => (
                  <section
                    key={group.id}
                    className="min-w-0 border-l border-gray-200 pl-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h5 className="text-xs font-semibold text-gray-800">
                        {group.label}
                      </h5>
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                        {group.items.length}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-gray-400">
                      {group.helper}
                    </p>
                    <ul className="mt-3 space-y-2">
                      {group.items.map((item) => (
                        <li key={item.channel} className="min-w-0">
                          <a
                            href={item.href ?? undefined}
                            className="block min-w-0 rounded-lg px-1 py-1 hover:bg-gray-50"
                          >
                            <span className="block truncate text-xs font-medium text-gray-800">
                              {item.label}
                            </span>
                            <span
                              className={`mt-1 inline-flex max-w-full rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_CHIP[item.stage.tone]}`}
                            >
                              <span className="truncate">
                                Next: {item.actionLabel}
                              </span>
                            </span>
                            <span className="mt-1 block truncate text-[11px] text-gray-500">
                              {item.stage.label}
                            </span>
                            {item.requirementChips.length > 0 && (
                              <span className="mt-1 flex flex-wrap gap-1">
                                {item.requirementChips.slice(0, 3).map((chip) => (
                                  <span
                                    key={chip.key}
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${chip.className}`}
                                  >
                                    {chip.label}
                                  </span>
                                ))}
                              </span>
                            )}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </div>
            <div className="mt-5 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Org feed
                </span>
                {feedSummary.orgPhoneMissing && (
                  <Link
                    href="/dashboard/settings?tab=brand"
                    className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 underline"
                  >
                    Add contact phone
                  </Link>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="min-w-[16rem] flex-1 overflow-x-auto rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700">
                  {feedUrl}
                </code>
                {feedPathWithKey ? (
                  <>
                    <CopyLinkButton path={feedPathWithKey} label="Copy feed URL" />
                    <a
                      href={feedPathWithKey}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      Open feed ↗
                    </a>
                  </>
                ) : null}
              </div>

              {/* Feed readiness - what syndicates vs what's skipped and why
                  (moved here from Public page in IA Slice 2, S604). */}
              <div className="mt-4 border-t border-gray-200 pt-4">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Feed readiness
                </h4>

                {feedSummary.orgPhoneMissing && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                    Add a contact phone on{" "}
                    <Link
                      href="/dashboard/settings?tab=brand"
                      className="font-medium underline"
                    >
                      Public page → Public contact details
                    </Link>{" "}
 - aggregators require one before they accept your feed.
                  </div>
                )}

                {feedSummary.total === 0 ? (
                  <p className="mt-3 text-sm text-gray-500">
                    No Live listings yet. Set a listing to Live and it will appear
                    here once it has a rent, a photo, a description, and an
                    address.
                  </p>
                ) : (
                  <>
                    <p className="mt-3 text-sm text-gray-700">
                      <span className="font-semibold text-gray-900">
                        {feedSummary.readyCount} of {feedSummary.total}
                      </span>{" "}
                      Live{" "}
                      {feedSummary.total === 1 ? "listing is" : "listings are"}{" "}
                      ready to list on rental sites.
                    </p>
                    {feedSummary.skippedCount > 0 && (
                      <div className="mt-3">
                        <p className="text-xs font-medium text-gray-500">
                          Skipped until complete:
                        </p>
                        <ul className="mt-2 space-y-2">
                          {feedSummary.skipped.map((s) => (
                            <li
                              key={s.id}
                              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
                            >
                              <span className="font-medium text-gray-800">
                                {s.address?.trim() || "Untitled listing"}
                              </span>
                              <span className="block text-xs text-gray-500">
                                Needs:{" "}
                                {s.missing
                                  .map((m) => FEED_MISSING_LABEL[m])
                                  .join(", ")}
                                .
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                <p className="mt-3 text-xs text-gray-400">
                  Only Live listings are included. Drafts, paused, and leased
                  listings are never sent to rental sites.
                </p>
              </div>
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            {distributionChannels.map(({ cap, meta, contract, launchReadiness, account, accountStatus, connectionStage, actionPlan, requirementChips, contractBadges }) => {
              const statusId = `dist-${cap.channel}-status`;
              const feedId = `dist-${cap.channel}-feed`;
              const managerId = `dist-${cap.channel}-manager`;
              const labelId = `dist-${cap.channel}-label`;
              const contactNameId = `dist-${cap.channel}-contact-name`;
              const contactEmailId = `dist-${cap.channel}-contact-email`;
              const notesId = `dist-${cap.channel}-notes`;
              const spendAuthorized =
                account?.spend_authorized === true &&
                account.spend_revoked_at == null &&
                (account.spend_max_cents ?? 0) > 0;
              const showFeedField =
                cap.supportsFeed ||
                cap.needsOrgAccount ||
                contract.accountKind === "partner_feed";
              const showPortalFields = cap.transport !== "automatic";
              const showSpendFields = contract.spendKind !== "none";
              return (
                <form
                  id={`channel-${cap.channel}`}
                  key={cap.channel}
                  action={updateDistributionChannelAccount}
                  className="rounded-2xl border border-gray-200 bg-white p-5"
                >
                  <input type="hidden" name="channel" value={cap.channel} />
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-gray-900">
                        {meta.label}
                      </h3>
                      <p className="mt-1 text-xs text-gray-500">
                        {contract.note}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CHIP[connectionStage.tone]}`}
                    >
                      {distributionLaunchStateLabel(launchReadiness.state)}
                    </span>
                  </div>
                  <p className="mt-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-600">
                    {connectionStage.helper}
                  </p>
                  {actionPlan?.primaryActionLabel && (
                    <div className="mt-3 rounded-lg border border-gray-100 bg-white px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-semibold text-brand">
                          Next from Get online: {actionPlan.primaryActionLabel}
                        </span>
                        {requirementChips.map((chip) => (
                          <span
                            key={chip.key}
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chip.className}`}
                          >
                            {chip.label}
                          </span>
                        ))}
                      </div>
                      {actionPlan.primaryAction?.detail && (
                        <p className="mt-1 text-xs leading-relaxed text-gray-500">
                          {actionPlan.primaryAction.detail}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {contractBadges.map((badge) => (
                      <span
                        key={badge}
                        className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>

                  {launchReadiness.state !== "ready" && (
                    <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      {launchReadiness.reason}
                    </p>
                  )}

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">
                        Account status
                      </span>
                      <select
                        id={statusId}
                        name="account_status"
                        defaultValue={accountStatus}
                        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                      >
                        {CHANNEL_ACCOUNT_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {ACCOUNT_STATUS_LABELS[status]}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* S712: the fields below are reference only. Posting never reads them. */}
                    <p className="text-xs text-gray-500 sm:col-span-2">
                      For your records. We don&apos;t use these to post.
                    </p>

                    {showFeedField && (
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-gray-600">
                          Feed URL
                        </span>
                        <input
                          id={feedId}
                          name="feed_url"
                          type="url"
                          maxLength={2048}
                          placeholder={cap.channel === "org_feed" ? feedUrl : "https://..."}
                          defaultValue={
                            account?.feed_url ?? (cap.channel === "org_feed" ? feedUrl : "")
                          }
                          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                        />
                      </label>
                    )}

                    {showPortalFields && (
                      <>
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-gray-600">
                            Portal or manager URL
                          </span>
                          <input
                            id={managerId}
                            name="manager_url"
                            type="url"
                            maxLength={2048}
                            placeholder="https://..."
                            defaultValue={account?.manager_url ?? ""}
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-gray-600">
                            Account label
                          </span>
                          <input
                            id={labelId}
                            name="external_account_label"
                            maxLength={160}
                            placeholder="e.g. Main leasing account"
                            defaultValue={account?.external_account_label ?? ""}
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                          />
                        </label>
                      </>
                    )}

                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">
                        Partner contact
                      </span>
                      <input
                        id={contactNameId}
                        name="contact_name"
                        maxLength={160}
                        placeholder="Name"
                        defaultValue={account?.contact_name ?? ""}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">
                        Contact email
                      </span>
                      <input
                        id={contactEmailId}
                        name="contact_email"
                        type="email"
                        maxLength={254}
                        placeholder="partner@example.com"
                        defaultValue={account?.contact_email ?? ""}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      />
                    </label>
                  </div>

                  {showSpendFields && (
                    <div className="mt-4 border-t border-gray-100 pt-4">
                      <label className="flex items-start gap-3">
                        <input
                          name="spend_authorized"
                          type="checkbox"
                          value="1"
                          defaultChecked={spendAuthorized}
                          className="mt-1 h-4 w-4 rounded border-gray-300"
                        />
                        <span className="min-w-0 text-sm">
                          <span className="block font-medium text-gray-800">
                            Pass paid {meta.label} costs to the landlord
                          </span>
                          <span className="block text-xs text-gray-500">
                            Vacantless can only continue a paid channel inside
                            the ceiling saved here.
                          </span>
                        </span>
                      </label>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-gray-600">
                            Per-ad ceiling (CAD)
                          </span>
                          <input
                            name="spend_max_cad"
                            type="number"
                            inputMode="decimal"
                            min="0.01"
                            step="0.01"
                            placeholder="29.95"
                            defaultValue={cadInputValue(account?.spend_max_cents)}
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-gray-600">
                            Calendar-month cap (CAD)
                          </span>
                          <input
                            name="spend_period_max_cad"
                            type="number"
                            inputMode="decimal"
                            min="0.01"
                            step="0.01"
                            placeholder="No cap"
                            defaultValue={cadInputValue(account?.spend_period_max_cents)}
                            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                          />
                        </label>
                      </div>
                      {account?.spend_revoked_at && !spendAuthorized && (
                        <p className="mt-2 text-xs text-gray-400">
                          Revoked {new Date(account.spend_revoked_at).toLocaleDateString("en-CA", { timeZone: DEFAULT_TIME_ZONE })}
                        </p>
                      )}
                    </div>
                  )}

                  <label className="mt-3 block">
                    <span className="mb-1 block text-xs font-medium text-gray-600">
                      Notes
                    </span>
                    <textarea
                      id={notesId}
                      name="notes"
                      rows={3}
                      maxLength={2000}
                      placeholder="Setup notes, rejection reason, renewal terms, or handoff details."
                      defaultValue={account?.notes ?? ""}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                    />
                  </label>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-gray-400">
                      {account?.last_setup_checked_at
                        ? `Last checked ${new Date(account.last_setup_checked_at).toLocaleDateString("en-CA", { timeZone: DEFAULT_TIME_ZONE })}`
                        : "Not checked yet"}
                    </div>
                    <button
                      className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm"
                      type="submit"
                    >
                      Save setup
                    </button>
                  </div>
                </form>
              );
            })}
          </div>
          </>)}
          {paySettings ? (
            <HelperPayCard
              settings={paySettings}
              teammates={payTeammates}
              isOwner={currentOrgRole != null && roleCan(currentOrgRole, "manage_billing")}
              alertMobile={alertMobile}
              saved={searchParams.helper_pay ?? null}
            />
          ) : null}
        </div>
      )}

      {/* ================= Tab 2 - Communications ================= */}
      {tab === "comms" && (
        <div className="mt-6 space-y-6">
          <form id="message-setup" action={saveMessageSetup} className="space-y-6">
          {setupFlash && (
            <div
              className={
                setupFlash.tone === "green"
                  ? "rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"
                  : setupFlash.tone === "amber"
                    ? "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
                    : "rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              }
            >
              {setupFlash.text}
            </div>
          )}
          {/* --- Email sender --- */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="flex items-center gap-2.5">
              <IconTile size="sm"><Icons.mail className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Email sender
              </h3>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Choose where renter replies go. You can also ask us for your own
              @vacantless.com address. We tell you when it is ready.
            </p>

            {senderFlash === "saved" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Reply-to settings saved.
              </div>
            )}
            {senderFlash === "alias_paused" && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                Reply-to saved. The active Vacantless alias was paused until
                forwarding is verified again.
              </div>
            )}
            {senderFlash === "alias_requested" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Alias request saved. It will stay pending until forwarding is
                verified.
              </div>
            )}
            {senderFlash === "alias_pending" && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">
                That alias is already in progress for this account.
              </div>
            )}
            {senderFlash === "alias_already_active" && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">
                That Vacantless alias is already active for this account.
              </div>
            )}
            {senderFlash === "alias_reply_to_required" && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                Add and save a reply-to email before requesting a Vacantless
                alias.
              </div>
            )}
            {senderFlash === "alias_taken" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                That Vacantless alias is already reserved.
              </div>
            )}
            {senderFlash === "invalid" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Reply-to must be a valid email address, or left blank.
              </div>
            )}
            {senderFlash === "alias_invalid" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Mail alias must be lowercase letters, numbers, or hyphens, 2-31 characters,
                and cannot use a reserved Vacantless address.
              </div>
            )}
            {senderFlash === "error" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Something went wrong saving the reply-to. Please try again.
              </div>
            )}

            <div className="mt-4 space-y-4">
              <input type="hidden" name="has_reply_to" value="1" />
              <label className="block max-w-md">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Reply-to email
                </span>
                <input
                  name="reply_to_email"
                  type="email"
                  inputMode="email"
                  placeholder="leasing@yourcompany.com"
                  defaultValue={org.reply_to_email ?? ""}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  Where renter replies to your automated emails are delivered.
                  Leave blank to use the shared Vacantless inbox.
                </span>
              </label>
            </div>

          </div>

          {/* --- Text messages --- */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="flex items-center gap-2.5">
              <IconTile size="sm"><Icons.chat className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Text messages
              </h3>
            </div>
            {!orgTexts ? (
              <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
                {smsFlash === "requested" || (smsRequestedAt && canRenterSms) ? (
                  <>
                    <p className="font-medium text-gray-800">Texting is being set up.</p>
                    <p className="mt-1">
                      We are getting a local number for your account. This usually takes a few
                      minutes. This card will then show your number. Until then, renters get every
                      message by email.
                    </p>
                  </>
                ) : canRenterSms ? (
                  <>
                    <p className="font-medium text-gray-800">Text renters their confirmations and reminders.</p>
                    <p className="mt-1">
                      Renters who leave a phone number get texts as well as email. They get their
                      booking confirmation and a reminder on the day. If they have not confirmed,
                      they also get one the day before. They can reply to you, and can turn texts
                      off. We set up a local number for your account in about a minute.
                      Included from Landlord up, {textCapForPlan(org.plan)} texts a month for your account.
                    </p>
                    <button
                      type="submit"
                      formAction={requestTexting}
                      className="mt-3 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm hover:opacity-90"
                    >
                      Turn on texting
                    </button>
                  </>
                ) : (
                  <>
                    Texting renters comes with Landlord and up. Renters on your account get every message
                    by email.{" "}
                    <Link href="/dashboard/billing" className="font-medium underline">
                      See prices
                    </Link>
                  </>
                )}
              </div>
            ) : (
            <>

            {smsFlash === "on" && ownSmsNumber && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Texting is on. Your number is {displayCanadianNumber(ownSmsNumber)}.
              </div>
            )}
            {smsFlash === "saved" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                {smsTransportReady
                  ? "Text message setting saved."
                  : "Saved. Texts start once your account's SMS is connected - nothing is sending yet."}
              </div>
            )}
            {smsFlash === "error" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Something went wrong saving this setting. Please try again.
              </div>
            )}
            {smsFlash === "upgrade" && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                Texting renters comes with Landlord and up.{" "}
                <Link href="/dashboard/billing" className="font-medium underline">
                  Upgrade to turn it on
                </Link>
                .
              </div>
            )}
            {!canRenterSms && smsFlash !== "upgrade" && (
              <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 text-xs text-gray-500">
                Texting renters comes with Landlord and up. On your current plan we send
                confirmations and reminders by email.
              </div>
            )}

            {/* S528 honesty: when the transport isn't connected, lead with
                "not sending yet" and keep every verb conditional, so an
                operator can never read this toggle as live texting. */}
            {canRenterSms && !smsTransportReady && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                <span className="font-medium">Not sending yet.</span> Your
                account&apos;s SMS isn&apos;t connected, so no texts go out
                regardless of this setting. Your choice here is saved and takes
                effect when SMS is connected. Renters get email confirmations
                and reminders either way.
              </div>
            )}

            {canRenterSms && <input type="hidden" name="has_sms" value="1" />}
            <label className="mt-4 flex items-start gap-3">
              <input
                name="sms_enabled"
                type="checkbox"
                defaultChecked={org.sms_enabled}
                disabled={!canRenterSms}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 disabled:opacity-50"
              />
              <span className="text-sm">
                <span className="block font-medium text-gray-700">
                  Also text renters their booking confirmation and viewing
                  reminders
                </span>
                <span className="block text-xs text-gray-400">
                  {smsTransportReady ? (
                    <>
                      We text renters who leave a phone number. They get their
                      booking confirmation and a reminder on the day. If they have
                      not confirmed, we text the day before too.
                    </>
                  ) : (
                    <>
                      Once your account&apos;s SMS is connected, we&apos;ll text
                      renters who leave a phone number. They get their booking
                      confirmation and a reminder on the day. If they have not
                      confirmed, we text the day before too.
                    </>
                  )}{" "}
                  Every text includes &quot;Reply STOP to opt out,&quot; and a
                  renter who replies STOP is never texted again.
                </span>
              </span>
            </label>
            {/* S762: the landlord's own mobile, for a text when a rental site signs them out. */}
            {canRenterSms && alertMobileReady && (
              <label className="mt-4 block">
                <input type="hidden" name="has_alert_mobile" value="1" />
                <span className="block text-sm font-medium text-gray-700">
                  Your mobile, for a text when a rental site signs you out
                </span>
                <input
                  name="alert_mobile"
                  type="tel"
                  autoComplete="tel"
                  defaultValue={alertMobile ? displayCanadianNumber(alertMobile) : ""}
                  placeholder="519 555 0123"
                  className="mt-1 w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  Signed out of a rental site? We text you a link. It opens the sign-in right away.
                  Only with texting on. Leave it blank for email only.
                </span>
              </label>
            )}
            {ownSmsNumber && (
              <p className="mt-3 text-xs text-gray-500">
                Texts come from {displayCanadianNumber(ownSmsNumber)}. {textsThisMonth} of {textCapForPlan(org.plan)} texts used
                this month. Past that, renters get email only until the 1st.
              </p>
            )}

            </>
            )}
          </div>

          {/* --- Renter messages --- */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <input type="hidden" name="has_renter" value="1" />
            <div className="flex items-center gap-2.5">
              <IconTile size="sm"><Icons.chat className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Renter messages
              </h3>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Automated, branded emails that go to renters as they move through
              inquiry, viewing, and follow-up.
            </p>

            {renterFlash === "saved" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Renter message settings saved.
              </div>
            )}
            {renterFlash === "invalid" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                The send delay must be a whole number of hours (0 to 336).
              </div>
            )}
            {renterFlash === "error" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Something went wrong saving these settings. Please try again.
              </div>
            )}

            <div className="mt-5">
              <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                Post-viewing feedback
              </h4>
              <label className="flex items-start gap-3">
                <input
                  name="feedback_enabled"
                  type="checkbox"
                  defaultChecked={org.feedback_enabled}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Email a feedback request after each attended viewing
                  </span>
                  <span className="block text-xs text-gray-400">
                    Renters get a one-tap 1 to 5 star rating link once you mark their
                    viewing as Attended. Results show on the viewing and in Reports.
                  </span>
                </span>
              </label>

              <label className="mt-4 block">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Send delay (hours after the viewing)
                </span>
                <input
                  name="feedback_delay_hours"
                  type="number"
                  min={0}
                  max={336}
                  step={1}
                  defaultValue={org.feedback_delay_hours}
                  className="w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  How long to wait after the viewing time before sending. Default
                  is 2 hours.
                </span>
              </label>
            </div>

            <div className="mt-6 border-t border-gray-100 pt-5">
              <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                Automatic follow-up
              </h4>
              <label className="flex items-start gap-3">
                <input
                  name="nurture_enabled"
                  type="checkbox"
                  defaultChecked={org.nurture_enabled}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Automatically follow up with renters who haven&apos;t booked
                  </span>
                  <span className="block text-xs text-gray-400">
                    Sends a gentle, branded sequence of up to 2 reminders (around 2
                    and 5 days after the inquiry) inviting them to book a
                    viewing. It stops automatically the moment a renter books, is
                    marked lost, or moves further along.
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-6 border-t border-gray-100 pt-5">
              <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                When they arrive for a viewing
              </h4>
              <label className="block max-w-md">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Arrival phone
                </span>
                <input
                  name="showing_arrival_phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="226-778-0014"
                  defaultValue={org.showing_arrival_phone ?? ""}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-xs text-gray-400">
                  The number renters can text or call when they arrive for a
                  viewing. We put it in their booking confirmation and reminder.
                  You can add an extension (for example 226-778-0014 ext 5). Leave
                  blank to use your listing contact phone.
                </span>
              </label>
            </div>

          </div>

          {/* --- Viewing confirmation --- */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <input type="hidden" name="has_confirm" value="1" />
            <div className="flex items-center gap-2.5">
              <IconTile size="sm"><Icons.check className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Viewing confirmation
              </h3>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Choose whether booked viewings proceed automatically or stay
              visible to your team until someone confirms them.
            </p>

            {confirmFlash === "saved" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Viewing confirmation settings saved.
              </div>
            )}
            {confirmFlash === "invalid" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Pick a confirmation mode and an auto-release window from 1 to 24
                hours.
              </div>
            )}
            {confirmFlash === "error" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Something went wrong saving these settings. Please try again.
              </div>
            )}

            <fieldset className="mt-5 space-y-3">
              <legend className="text-sm font-medium text-gray-700">
                Confirmation mode
              </legend>
              <label className="flex items-start gap-3">
                <input
                  name="showing_confirm_mode"
                  type="radio"
                  value="auto"
                  defaultChecked={showingConfirmMode === "auto"}
                  className="mt-0.5 h-4 w-4 border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Auto-confirm booked viewings
                  </span>
                  <span className="block text-xs text-gray-400">
                    Renters still get the one-tap confirm links in reminders.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3">
                <input
                  name="showing_confirm_mode"
                  type="radio"
                  value="agent"
                  defaultChecked={showingConfirmMode === "agent"}
                  className="mt-0.5 h-4 w-4 border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Agent confirms before the viewing
                  </span>
                  <span className="block text-xs text-gray-400">
                    Unconfirmed viewings appear in an at-risk board on Viewings.
                  </span>
                </span>
              </label>
            </fieldset>

            <div className="mt-6 border-t border-gray-100 pt-5">
              <label className="flex items-start gap-3">
                <input
                  name="auto_release_unconfirmed_enabled"
                  type="checkbox"
                  defaultChecked={
                    showingConfirmMode === "agent" &&
                    org.auto_release_unconfirmed_enabled
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Automatically release still-unconfirmed viewings
                  </span>
                  <span className="block text-xs text-gray-400">
                    Only works when someone confirms viewings by hand. Off until
                    you turn it on.
                  </span>
                </span>
              </label>
              <label className="mt-4 block max-w-[12rem]">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Release window
                </span>
                <div className="flex items-center gap-2">
                  <input
                    name="auto_release_unconfirmed_hours"
                    type="number"
                    min={1}
                    max={24}
                    step={1}
                    defaultValue={autoReleaseHours}
                    className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                  <span className="text-sm text-gray-500">hours before</span>
                </div>
              </label>
            </div>

          </div>

          {/* S546: showing-outcome auto-close default */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <input type="hidden" name="has_autoclose" value="1" />
            <div className="flex items-center gap-2.5">
              <IconTile size="sm"><Icons.check className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Auto-close viewings with no outcome
              </h3>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              After the reminder-to-record series is spent and a viewing has still
              had no outcome recorded, close it automatically as{" "}
              <span className="font-medium text-gray-700">
                &ldquo;no outcome recorded&rdquo;
              </span>
              . This is not counted as attended or no-show and never affects your
              attendance rate. A recorded outcome later always wins.
            </p>

            {autocloseFlash === "saved" && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                Auto-close settings saved.
              </div>
            )}
            {autocloseFlash === "invalid" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Pick a grace window from 24 to 336 hours.
              </div>
            )}
            {autocloseFlash === "error" && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                Something went wrong saving these settings. Please try again.
              </div>
            )}

            <div className="mt-5">
              <label className="flex items-start gap-3">
                <input
                  name="showing_autoclose_enabled"
                  type="checkbox"
                  defaultChecked={org.showing_autoclose_enabled === true}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Automatically close viewings with no recorded outcome
                  </span>
                  <span className="block text-xs text-gray-400">
                    Off by default. Only closes viewings whose reminders are spent;
                    never touches ones older than 14 days.
                  </span>
                </span>
              </label>
              <label className="mt-4 block max-w-[14rem]">
                <span className="mb-1 block text-sm font-medium text-gray-700">
                  Grace window
                </span>
                <div className="flex items-center gap-2">
                  <input
                    name="showing_autoclose_after_hours"
                    type="number"
                    min={24}
                    max={336}
                    step={1}
                    defaultValue={autocloseHours}
                    className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                  <span className="text-sm text-gray-500">hours after the viewing</span>
                </div>
              </label>
            </div>

          </div>

          {complianceFlash === "forbidden" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Only an owner/admin can change compliance calendar reminders.
            </div>
          )}

          {canManageOwnerSettings && postLeaseEnabled && (
            <div className="rounded-2xl border border-gray-200 bg-white p-5">
              <input type="hidden" name="has_compliance" value="1" />
              <div className="flex items-center gap-2.5">
                <IconTile size="sm"><Icons.check className="h-4 w-4" /></IconTile>
                <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Compliance calendar reminders
                </h3>
              </div>
              <p className="mt-1 text-sm text-gray-500">
                Turn on the organization-level calendar for Vacant Home Tax
                deadlines, seasonal water shutoff and turn-on, winter walkways
                and ice, furnace service and filters, smoke and CO alarms, and
                rent-increase timing reminders.
              </p>

              {complianceFlash === "saved" && (
                <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                  Compliance calendar setting saved.
                </div>
              )}
              {complianceFlash === "error" && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                  Something went wrong saving this setting. Please try again.
                </div>
              )}

              <label className="mt-4 flex items-start gap-3">
                <input
                  name="compliance_calendar_enabled"
                  type="checkbox"
                  defaultChecked={org.compliance_calendar_enabled === true}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span className="text-sm">
                  <span className="block font-medium text-gray-700">
                    Enable compliance calendar reminders for this organization
                  </span>
                  <span className="block text-xs text-gray-400">
                    Tenant notes still draft for approval, landlord reminders
                    still respect Automations settings, and the global master
                    switch remains the final kill-switch.
                  </span>
                </span>
              </label>

            </div>
          )}

          <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white/95 p-4 shadow-lg backdrop-blur">
            <p className="text-sm text-gray-600">One button saves every setting above.</p>
            <button
              type="submit"
              className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white shadow-sm"
            >
              Save message setup
            </button>
          </div>
          </form>

          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="mt-6 border-t border-gray-100 pt-5 first:mt-0 first:border-t-0 first:pt-0">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Vacantless reply address
              </h4>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Active alias
                  </p>
                  <p className="mt-1 text-sm font-medium text-gray-900">
                    {activeMailAliasEmail ?? "No active Vacantless alias"}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Latest request
                  </p>
                  {mailAliasProvision ? (
                    <>
                      <p className="mt-1 text-sm font-medium text-gray-900">
                        {mailAliasEmailFor(mailAliasProvision.requested_alias)}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {mailAliasProvisionStatusLabel(mailAliasProvision.status)}
                        {mailAliasProvision.provider_verified_at
                          ? ` - verified ${new Date(
                              mailAliasProvision.provider_verified_at,
                            ).toLocaleDateString("en-CA", { timeZone: DEFAULT_TIME_ZONE })}`
                          : ""}
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-sm font-medium text-gray-900">
                      No request yet
                    </p>
                  )}
                </div>
              </div>
              {mailAliasProvision?.last_error && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                  {mailAliasProvision.last_error}
                </div>
              )}

              <form action={requestMailAlias} className="mt-4 max-w-md space-y-3">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-gray-700">
                    Requested alias
                  </span>
                  <div className="flex items-stretch">
                    <input
                      name="requested_alias"
                      type="text"
                      inputMode="text"
                      pattern="[a-z0-9][a-z0-9-]{1,30}"
                      placeholder="yourcompany"
                      defaultValue={mailAliasProvision?.requested_alias ?? org.mail_alias ?? ""}
                      className="min-w-0 flex-1 rounded-l-lg border border-gray-300 px-3 py-2 text-sm"
                    />
                    <span className="inline-flex items-center rounded-r-lg border border-l-0 border-gray-300 bg-gray-50 px-3 text-sm text-gray-500">
                      @vacantless.com
                    </span>
                  </div>
                  <span className="mt-1 block text-xs text-gray-400">
                    Lowercase letters, numbers, and hyphens only.
                  </span>
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!org.reply_to_email}
                    type="submit"
                  >
                    Request alias
                  </button>
                  <span className="text-xs text-gray-400">
                    {org.reply_to_email
                      ? `Forwarding target: ${org.reply_to_email}`
                      : "Save a reply-to first."}
                  </span>
                </div>
              </form>
            </div>

            {/* Send a test email */}
            <div className="mt-6 border-t border-gray-100 pt-5">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Send a test email
              </h4>
              <p className="mt-1 text-sm text-gray-500">
                Email yourself a copy of the renter auto-reply with your current
                branding (name, color, logo, and reply-to) so you can see exactly
                what renters receive before you share your listing link.
              </p>

              {test === "sent" && (
                <div className="mt-3 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                  Test email sent{testedTo ? ` to ${testedTo}` : ""}. Check your
                  inbox (and spam folder) to see exactly what renters receive.
                </div>
              )}
              {test === "invalid" && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                  Please enter a valid email address to send the test to.
                </div>
              )}
              {test === "nokey" && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
                  Email sending isn&apos;t connected yet, so the test couldn&apos;t
                  go out. Your branded emails will start sending automatically once
                  email is enabled on your account.
                </div>
              )}
              {test === "failed" && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                  Something went wrong sending the test email. Please try again in
                  a moment.
                </div>
              )}

              <form
                action={sendTestEmailAction}
                className="mt-4 flex flex-wrap items-end gap-3"
              >
                <label className="block flex-1 min-w-[16rem]">
                  <span className="mb-1 block text-sm font-medium text-gray-700">
                    Send to
                  </span>
                  <input
                    name="test_email"
                    type="email"
                    inputMode="email"
                    required
                    placeholder="you@yourcompany.com"
                    defaultValue={operatorEmail}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </label>
                <button className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white shadow-sm">
                  Send test email
                </button>
              </form>
              <p className="mt-3 text-xs text-gray-400">
                The test uses sample renter and listing details. Save your branding
                changes first so the test reflects them.
              </p>
            </div>
          </div>

          {/* S499b: tenant message templates moved to their point-of-use under
              Tenancies; org-level communications defaults stay here. */}
          {postLeaseEnabled && (
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <p className="text-sm text-gray-600">
              Tenant message templates now live with your tenancies.{" "}
              <Link
                href="/dashboard/tenancies/message-templates"
                className="font-medium text-brand underline"
              >
                Manage message templates
              </Link>
              .
            </p>
          </div>
          )}

          {/* S501: notification automations/templates moved to their own
              operator surface; org-level communications defaults stay here. */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <p className="text-sm text-gray-600">
              The reminders and messages you send now live in{" "}
              <Link
                href="/dashboard/automations"
                className="font-medium text-brand underline"
              >
                Messages &amp; reminders
              </Link>
              .
            </p>
          </div>

        </div>
      )}

      {/* IA Step 3 (S275): the Lease Clauses tab MOVED OUT of Settings to its
          point-of-use under Tenants → Lease clauses (set where you use them,
          G7). The clause CRUD + data fetch live on that page now. */}

      {/* ================= Tab - Banking & Rent ================= */}
      {tab === "banking" && (
        <div className="mt-6 space-y-6">
          {searchParams.rotessa === "connected" && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Rotessa connected. We verified your API key and can now schedule rent
              collection.
            </div>
          )}
          {searchParams.rotessa === "tested" && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Rotessa connection verified.
            </div>
          )}
          {searchParams.rotessa === "liverent" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Rotessa was not disconnected. Monthly rent is still collecting from{" "}
              {liveRentCount(searchParams.n)}. Open Tenants, stop the monthly rent for each one, then
              disconnect. Disconnecting first would leave the debits running with no way to stop them here.
            </div>
          )}
          {searchParams.rotessa === "disconnectcheck" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Rotessa was not disconnected. We couldn&apos;t check for rent that is still collecting. Try again.
            </div>
          )}
          {searchParams.rotessa === "disconnected" && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
              Rotessa disconnected. Your stored key was removed. Schedules already in
              Rotessa are unaffected.
            </div>
          )}
          {(searchParams.rotessa === "connfail" ||
            searchParams.rotessa === "testfail") && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              We couldn&apos;t verify the Rotessa connection. See the details below
              and check your API key and environment.
            </div>
          )}
          {searchParams.rotessa === "invalid" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              That API key didn&apos;t look valid. Paste the key from your Rotessa
              admin portal.
            </div>
          )}
          {searchParams.rotessa === "nokey" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Secure key storage isn&apos;t configured on this deployment yet
              (ROTESSA_ENC_KEY). The key wasn&apos;t saved.
            </div>
          )}
          {searchParams.rotessa === "decfail" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              We couldn&apos;t read the stored Rotessa key. Reconnect with your API
              key to fix this.
            </div>
          )}
          {(searchParams.rotessa === "saveerror" ||
            searchParams.rotessa === "norow") && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Something went wrong with the Rotessa connection. Please try again.
            </div>
          )}
          {(searchParams.rotessa === "plan" || searchParams.stripeconnect === "plan") && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {PAD_PLAN_LINE}{" "}
              <Link href={PAD_PLAN_HREF} className="font-semibold underline">
                Open Billing
              </Link>
            </div>
          )}
          {searchParams.rotessa === "notconnected" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Connect your Rotessa account below before exporting rent payments.
            </div>
          )}
          {searchParams.rotessa === "exportfail" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              We couldn&apos;t pull your Rotessa payment history just now. Check the
              connection below and try again.
            </div>
          )}

          {(searchParams.stripeconnect === "returned" ||
            searchParams.stripeconnect === "synced") && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Stripe rent collection updated. Use <strong>Refresh status</strong> below to
              pull the latest from Stripe.
              {safeTenancyBack(searchParams.back) && (
                <div className="mt-2">
                  <Link
                    href={`${safeTenancyBack(searchParams.back)}?rent=1#rent-collection`}
                    className="font-semibold text-green-900 underline"
                  >
                    Back to your tenant to send the bank link
                  </Link>
                </div>
              )}
            </div>
          )}
          {searchParams.stripeconnect === "liverent" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Stripe was not disconnected. Monthly rent is still collecting from{" "}
              {liveRentCount(searchParams.n)}. Open Tenants, stop the monthly rent for each one, then
              disconnect. Disconnecting first would leave the debits running with no way to stop them here.
            </div>
          )}
          {searchParams.stripeconnect === "disconnectcheck" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Stripe was not disconnected. We couldn&apos;t check for rent that is still collecting. Try again.
            </div>
          )}
          {searchParams.stripeconnect === "disconnected" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Stripe rent collection disconnected. Your Stripe account and any tenant
              authorizations are unaffected.
            </div>
          )}
          {searchParams.stripeconnect === "notconfigured" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Payments aren&apos;t configured on this deployment yet (STRIPE_SECRET_KEY).
            </div>
          )}
          {(searchParams.stripeconnect === "createfail" ||
            searchParams.stripeconnect === "linkfail" ||
            searchParams.stripeconnect === "syncfail" ||
            searchParams.stripeconnect === "norow") && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Something went wrong setting up Stripe rent collection. Please try again.
              {typeof searchParams.reason === "string" && searchParams.reason && (
                <div className="mt-1 font-mono text-xs text-red-700">
                  {searchParams.reason}
                </div>
              )}
            </div>
          )}

          {/* S868e: Free records rent by hand; the connect buttons are gated
              server-side too (canCollectRentByPlan). */}
          {!canCollectRentByPlan(org.plan) && searchParams.rotessa !== "plan" && searchParams.stripeconnect !== "plan" && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
              {PAD_PLAN_LINE}{" "}
              <Link href={PAD_PLAN_HREF} className="font-semibold underline">
                Open Billing
              </Link>
            </div>
          )}
          {/* S834a: Stripe first. No monthly fee and no approval wait makes it
              the quick start under 6 rentals; Rotessa is cheaper from 6. */}
          <StripeConnectSettingsCard
            account={stripeConnectAccount}
            stripeConfigured={stripeConfigured}
            back={safeTenancyBack(searchParams.back)}
          />
          <RotessaSettingsCard
            account={rotessaAccount}
            encConfigured={rotessaEncConfigured}
          />
        </div>
      )}

      {/* ================= Tab 4 - Account & Plan ================= */}
      {tab === "account" && (
        <div className="mt-6 space-y-6">
          {featuresFlash === "forbidden" && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Only an owner/admin can change feature access.
            </div>
          )}
          {/* S702: staff only. A landlord never sees raw switch names. */}
          {canManageOwnerSettings && isPlatformAdmin && (
            <div className="rounded-2xl border border-gray-200 bg-white p-5">
              <div className="flex items-center gap-2.5">
                <IconTile size="sm"><Icons.check className="h-4 w-4" /></IconTile>
                <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Account features
                </h3>
              </div>
              <p className="mt-1 text-sm text-gray-500">
                Choose which features this organization gets beyond the plan
                default. Global master switches still stay in force.
              </p>

              {featuresFlash === "saved" && (
                <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
                  Account features saved.
                </div>
              )}
              {featuresFlash === "invalid" && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                  Pick a valid feature and access setting.
                </div>
              )}
              {featuresFlash === "error" && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                  Something went wrong saving feature access. Please try again.
                </div>
              )}

              <div className="mt-4 divide-y divide-gray-100">
                {featureControls.map((feature) => (
                  <form
                    key={feature.key}
                    action={updateOrganizationFeatureFlag}
                    className="py-4 first:pt-0 last:pb-0"
                  >
                    <input type="hidden" name="feature_key" value={feature.key} />
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-semibold text-gray-900">
                            {feature.label}
                          </h4>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              feature.effectiveEnabled
                                ? "bg-green-50 text-green-700"
                                : "bg-gray-100 text-gray-600"
                            }`}
                          >
                            {feature.effectiveEnabled ? "On" : "Off"}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-gray-500">
                          {feature.description}
                        </p>
                        <p className="mt-1 text-xs text-gray-400">
                          Plan default: {feature.planDefault ? "on" : "off"}
                          {" · "}
                          {feature.envMaster
                            ? `${feature.envMaster}: ${feature.envEnabled ? "on" : "off"}`
                            : "No global switch"}
                        </p>
                      </div>

                      <fieldset className="grid min-w-[18rem] grid-cols-3 gap-2 text-sm">
                        <label className="flex items-center justify-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-gray-700">
                          <input
                            type="radio"
                            name="mode"
                            value="default"
                            defaultChecked={feature.override === null}
                            className="h-4 w-4 border-gray-300"
                          />
                          <span>Default</span>
                        </label>
                        <label className="flex items-center justify-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-gray-700">
                          <input
                            type="radio"
                            name="mode"
                            value="on"
                            defaultChecked={feature.override === true}
                            className="h-4 w-4 border-gray-300"
                          />
                          <span>On</span>
                        </label>
                        <label className="flex items-center justify-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-gray-700">
                          <input
                            type="radio"
                            name="mode"
                            value="off"
                            defaultChecked={feature.override === false}
                            className="h-4 w-4 border-gray-300"
                          />
                          <span>Off</span>
                        </label>
                      </fieldset>
                    </div>
                    <button className="mt-3 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm">
                      Save access
                    </button>
                  </form>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="mb-3 flex items-center gap-2.5">
              <IconTile size="sm"><Icons.key className="h-4 w-4" /></IconTile>
              <h3 className="text-sm font-semibold uppercase tracking-wider text-gray-500">
                Account
              </h3>
            </div>
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-gray-500">Plan</dt>
                <dd className="font-medium capitalize text-gray-900">
                  {org.plan}
                  {/* S712 new-landlord run: the plan read "Free" here with no way
                      to change it; the plan page lives under More > Your plan. */}
                  <Link
                    href="/dashboard/billing"
                    className="ml-2 text-xs font-medium normal-case text-blue-700 underline"
                  >
                    Open billing
                  </Link>
                </dd>
              </div>
              <div>
                <dt className="text-gray-500">Account ID</dt>
                <dd className="font-mono text-xs text-gray-600">{org.slug}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-gray-400">
              {org.reply_to_email
                ? `Renter replies to automated emails are delivered to ${org.reply_to_email}.`
                : "Renter replies to automated emails route to the shared Vacantless inbox."}{" "}
              Change this under{" "}
              <Link href="/dashboard/settings?tab=comms" className="font-medium underline">
                Message setup → Email sender
              </Link>
              .
            </p>
          </div>

          {canManageOwnerSettings && (
            <div id="close-account" className="scroll-mt-6 rounded-2xl border border-red-200 bg-white p-5">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-red-700">
                Close this account
              </h3>
              <p className="mt-1 text-sm text-gray-600">
                Closing takes every rental off the market. Renters can no
                longer find or book them. Nobody can sign in to{" "}
                <strong>{org.name}</strong> after that. We delete your stored
                data within 30 days. Changed your mind? Email
                hello@vacantless.com before then.
              </p>
              {searchParams.close &&
                searchParams.close in ACCOUNT_CLOSURE_MESSAGES && (
                  <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
                    {
                      ACCOUNT_CLOSURE_MESSAGES[
                        searchParams.close as keyof typeof ACCOUNT_CLOSURE_MESSAGES
                      ]
                    }
                  </div>
                )}
              <form action={closeAccount} className="mt-4 space-y-3">
                <label htmlFor="confirm_name" className="block text-sm font-medium text-gray-700">
                  Type your business name to confirm: <strong>{org.name}</strong>
                </label>
                <input
                  id="confirm_name"
                  name="confirm_name"
                  autoComplete="off"
                  required
                  className="w-full max-w-sm rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <div>
                  <button
                    type="submit"
                    className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
                  >
                    Close this account
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ================= S744: Team ================= */}
      {tab === "team" && (
        <TeamSection
          orgId={org.id}
          plan={org.plan}
          callerUserId={user?.id ?? null}
          canManage={currentOrgRole != null && roleCan(currentOrgRole, "manage_team")}
          flash={searchParams.team}
          setup={searchParams.helpsetup === "1"}
        />
      )}
    </div>
  );
}
