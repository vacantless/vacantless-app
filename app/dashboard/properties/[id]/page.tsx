import { buildSiteCopyKits, type SiteCopyKit } from "@/lib/site-copy-kits";
import { factsForUnit, loadFactHistory, loadFactsFor } from "@/lib/property-facts-server";
import { WhatWeKnow } from "@/components/what-we-know";
import { addTypedFact, dismissFact, fixFact, keepFact, keepOneFact } from "@/app/dashboard/properties/facts-actions";
import { ownAccountGate } from "@/lib/own-account-gate";
import { buildSiteRowNotes } from "@/lib/site-row-notes";
import { loadPostingCoverage } from "@/lib/posting-coverage-load";
import { GROUP_SIZE_MAX, accountGroupRule } from "@/lib/group-viewing";
import { latestStages } from "@/lib/unit-progress-latest";
import { stageChip, STAGE_TONE_CLASS } from "@/lib/unit-progress";
import { loadMadeRoom, loadRentalsSlotChoice, madeRoomLine, slotIsStuck } from "@/lib/rentals-slots";
import { captureNote, paidPressedAt } from "@/lib/paid-capture-note";
import { siteRenters, siteRowFacts } from "@/lib/site-row-facts";
import Link from "next/link";
import { demoEmail, isDemoEmail } from "@/lib/demo-account";
import { buildAdPreview } from "@/lib/ad-preview";
import { showRelistButton } from "@/lib/relist-visibility";
import { countViewingTimes } from "@/lib/viewing-times-count";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import { distributionWizardEnabled } from "@/lib/stage-wizard-nav";
import { showOnlyProvenChannelsEnabled } from "@/lib/channel-provenness";
import { loadShownChannelKeys } from "./provenness-load";
import { adUpdateNotice, adUpdatePlanFromParam } from "@/lib/ad-edits-follow";
import { isHiddenForOrg, isRobotPostedChannel, ROBOT_RETIRED_CHANNELS, robotRunsChannel, withoutHiddenChannels } from "@/lib/posting-lanes";
import { loadQuestionSheet } from "@/lib/question-sheet-load";
import { questionSheetFieldFacts } from "@/lib/question-sheet";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { early } from "@/lib/early";
import { rentalHasViewingTimes } from "@/lib/rental-viewing-times";
import { getCurrentOrg } from "@/lib/org";
import { getRoleForOrg } from "@/lib/membership";
import { roleCan } from "@/lib/roles";
import { getStripe } from "@/lib/stripe";
import { readActiveFillPackRentals, readLatestFillPack, fillPacksReady } from "@/lib/fill-pack";
import { FillPackBuy, FillPackStatus } from "@/components/fill-pack-card";
import { statusLabel, type LeadStatus } from "@/lib/pipeline";
import { groupRenterRows } from "@/lib/renter-rows";
import {
  PROPERTY_STATUSES,
  propertyStatusLabel,
  propertyStatusHelp,
  propertyStatusBadge,
  isPublicBookable,
  isPubliclyVisible,
  normalizePropertyStatus,
} from "@/lib/listing-state";
import {
  PageHeader,
  StatusChip,
  leadStatusTone,
  EmptyState,
  IconTile,
  PRIMARY_ACTION_CLASS,
  SECONDARY_ACTION_CLASS,
} from "@/components/ui";
import { Icons } from "@/components/icons";
import { DescriptionGuide } from "@/components/description-guide";
import {
  updateProperty,
  relistLeasedProperty,
  duplicateProperty,
  fillFromSisterUnit,
  blastPriceDrop,
  savePhotoFolderAndPull,
  switchPhotoTouchUp,
  fixDatedLine,
  fixPriceInText,
} from "../actions";
import { expiredDatedLines } from "@/lib/dated-lines";
import { priceTextMismatches } from "@/lib/listing-price-text";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { drivePullLine, photoSourceOf, pullResultFromParam, pullsFrom } from "@/lib/drive-import";
import {
  buildAllListingCopy,
  COPY_PORTAL_KEYS,
  copyPortalLabel,
  buildRenterMessageReply,
  type CopyPortalKey,
} from "@/lib/listing-copy";
import { ListingCopyCard } from "./listing-copy-card";
import { MessageReplyCard } from "./message-reply-card";
import { KeepFreshCard } from "./keep-fresh-card";
import { CopyCheckCard } from "./copy-check-card";
import { copyCheckLinks } from "@/lib/copy-check";
import { keepFreshRows } from "@/lib/keep-fresh";
import { MarketingKitCard } from "./marketing-kit-card";
import { PostedResultsCard } from "./posted-results-card";
import { RenterSourcesCard } from "./renter-sources-card";
import { PastRentersCard } from "./past-renters-card";
import { loadOrgMailingAddress, loadPastRentersWhoFit } from "@/lib/past-renters-fit-server";
import { emptyLeftOut } from "@/lib/past-renters-fit";
import { createAdminClient } from "@/lib/supabase/admin";
import { MonthlyReportCard } from "./monthly-report-card";
import { VacantHomeTaxCard } from "./vht-card";
import { renterSourcesForRental } from "@/lib/renter-sources";
import { bookingLinkGroupSource } from "@/lib/booking-link";
import { postedResultsNextSteps, postedResultsSites } from "@/lib/posted-results";
import { VideoAdCard } from "./video-ad-card";
import { publicAddressLabel } from "@/lib/address-privacy";
import { buildMarketingKit, qrFilename } from "@/lib/listing-marketing";
import { qrSvg } from "@/lib/qr-svg";
import { loadReservedListingPostIds } from "@/lib/listing-post-reservations";
import { PhotoManager } from "./photo-manager";
import { PhotoUploadLink, PhotoUploadModal } from "./photo-upload-modal";
import { buildShareReadiness } from "@/lib/share-readiness";
import {
  buildListingPacketReadiness,
  type ListingPacketFieldFacts,
  type ListingPacketMissingField,
} from "@/lib/listing-packet-readiness";
import {
  portalRequirementsFor,
  type PortalRequirementChannelKey,
} from "@/lib/portal-requirements";
import { MIN_DESCRIPTION_CHARS } from "@/lib/listing-feed";
import { feedSignal } from "@/lib/rental-readiness";
import { networkFeedLive } from "@/lib/network-feed-live";
import {
  sortPhotos,
  uploadErrorMessage,
} from "@/lib/photos";
import { importUrlErrorMessage } from "@/lib/image-url-import";
import { dropboxImportErrorMessage } from "@/lib/dropbox-import";
import {
  photoCapForPlan,
  listingCapForPlan,
  freeCapLine,
  FREE_CAP_BILLING_HREF,
  hasEntitlement,
  storageUpsellNote,
  canUseListingMarketing,
  canUseWaitlist,
  conciergeMonthlyCap,
  conciergeUsedLeaseUps,
  POSTING_ADDON_NOTE,
  POSTING_ADDON_ON_SALE,
} from "@/lib/billing";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { WaitlistCard, type WaitlistEntryView } from "./waitlist-card";
import { matchesVacancy } from "@/lib/waitlist";
import { CopyLink } from "./copy-link";
import {
  countEligible,
  blastOfferable,
  formatMoney,
  formatRentLabel,
} from "@/lib/price-drop";
import {
  vacancyStripModel,
} from "@/lib/vacancy-cost";
import { demandCheck, daysSince, type DemandCheck } from "@/lib/demand-check";
import { needsSisterFill, sameBuilding, type UnitFacts } from "@/lib/sister-unit-fill";
import { unitJourney } from "@/lib/unit-journey";
import {
  APPLIANCE_KEYS,
  APPLIANCE_LABELS,
  EXPOSURE_OPTIONS,
  EXPOSURE_LABELS,
  EXPOSURE_VIEW_MAX,
  FLOORING_OPTIONS,
  FLOORING_LABELS,
  NEARBY_MAX,
  appliancesLabel,
  parkingFeeLabel,
} from "@/lib/listing-details";
import { UnitJourneyLine } from "@/components/unit-journey-line";
import { MarkRentedCard } from "./mark-rented-card";
import { RentedByCard } from "./rented-by-card";
import {
  LAUNDRY_OPTIONS,
  laundryLabel,
  DOG_SIZE_OPTIONS,
  dogSizeLabel,
  AC_TYPE_OPTIONS,
  acTypeLabel,
  SMOKING_OPTIONS,
  smokingLabel,
  LEASE_TERM_OPTIONS,
  leaseTermLabel,
  UNIT_TYPE_OPTIONS,
  unitTypeLabel,
  FOR_RENT_BY_OPTIONS,
  forRentByLabel,
  STRUCTURE_TYPE_OPTIONS,
  structureTypeLabel,
  smartLockLabel,
  HEATING_TYPE_OPTIONS,
  HEATING_TYPE_LABELS,
  PARKING_TYPE_OPTIONS,
  PARKING_TYPE_LABELS,
  AMENITY_KEYS,
  AMENITY_LABELS,
  normalizeAmenities,
} from "@/lib/property-features";
import {
  resolveEffectiveFeatures,
  resolveBuildingProfile,
  policyProfileFromRow,
  POLICY_PROFILE_COLUMNS,
  type PolicyProfile,
} from "@/lib/policy-profile";
import {
  isPortalKey,
  listingPostErrorMessage,
  buildTrackedLink,
  countLeadsByPost,
  reservableTrackerId,
  type PortalKey,
  type ListingPostStatus,
} from "@/lib/listing-distribution";
import { leadAttributionTrackedCopyEnabled } from "@/lib/lead-attribution";
import {
  deriveRentalLifecycle,
  LIFECYCLE_STEPS,
  type LifecycleStep,
} from "@/lib/rental-lifecycle";
import { deriveNextAction } from "@/lib/rental-next-action";
import { NextActionCard } from "./next-action-card";
import { AdsStillUpCard } from "./ads-still-up-card";
import { adsStillUp, isUnavailableStatus, rentalsCaCapNote, statusPhrase as adsStatusPhrase } from "@/lib/ads-still-up";
import { CollapsibleSection } from "./collapsible-section";
import { TabbedSections, TabPanel } from "./tabbed-sections";
import { DemandCheckPanel } from "./demand-check-panel";
import { VacancyResultCard } from "./vacancy-result-card";
import { Suspense } from "react";
import {
  DISTRIBUTION_CHANNELS,
  CHANNEL_COST_CENTS,
  computeChannelStatus,
} from "@/lib/distribution-channels";
import {
  buildRunSteps,
  type RunItemStatus,
} from "@/lib/distribution-run";
import {
  distributionLifecycleAttention,
  runItemHasFreshnessState,
  runItemNeedsRefresh,
} from "@/lib/distribution-freshness";
import {
  normalizePublishChannel,
  normalizePublishMode,
  normalizePublishStatus,
  publishChannelChoices,
  publishChannelMeta,
  publishModeLabel,
  publishStatusFromLegacyStatus,
  canRequestConcierge,
  publishStatusLabel,
  publishStatusTone,
} from "@/lib/distribution-publish";
import {
  DistributeTab,
  type DistributeChannelCard,
  type DistributePostRow,
  type DistributeRunNotice,
  type GetOnlineBasics,
  type LaunchRunData,
  type ReplyInputs,
  type PartnerAccountView,
} from "./distribute-tab";
import { normalizePartnerStatus } from "@/lib/distribution-partner";
import type { RunItemView } from "./distribute-tab";
import {
  type ChannelAccountStatus,
} from "@/lib/distribution-capabilities";
import {
  isCopilotSupportedKey,
  resolvePublishMode,
  type PublishChannelInput,
} from "@/lib/publish-everywhere";
import {
  facebookOAuthConfigured,
  fbPageChannelEnabled,
  igChannelEnabledForOrg,
} from "@/lib/facebook-page-oauth";
import {
  distributionChannelContract,
  distributionExecutionLabel,
  resolveDistributionKeepLiveAction,
} from "@/lib/distribution-channel-contracts";
import { authorizedInstantPublishDestinations } from "@/lib/auto-distribution";
import { ConfirmPublishButton } from "./confirm-publish-button";
import { DetectorsSection, type DetectorView } from "./detectors-section";
import { computeEolDate, detectorStatus, type DetectorType } from "@/lib/detector-eol";
import { EquipmentSection, type EquipmentView } from "./equipment-section";
import { equipmentLabelFromQuery, EQUIPMENT_SCAN_NOTE } from "@/lib/equipment-label";
import { SeasonalStepsSection, type SeasonalStepsView, type StepPhotoOption } from "./seasonal-steps-section";
import { isImageMime } from "@/lib/seasonal-steps";
import {
  computeEolDate as computeEquipmentEol,
  equipmentStatusFor,
  type EquipmentType,
} from "@/lib/equipment-eol";
import {
  AppliancesSection,
  type ApplianceView,
  type ConsumableView,
  type ApplianceReceiptView,
} from "./appliances-section";
import {
  PropertyDocumentsSection,
  type PropertyDocumentView,
} from "./documents-section";
import {
  warrantyExpiryDate,
  warrantyStatusFor,
  appliancePurchaseAnchor,
  consumableNextDue,
  consumableStatusFor,
  type ApplianceType,
} from "@/lib/appliance-care";
import {
  createDocumentDownloadUrls,
  listDocumentsForProperty,
} from "@/lib/documents-server";
import {
  appliancePrefillFromQuery,
  pendingDocIdFromQuery,
  scanExpensePrefillFromQuery,
} from "@/lib/asset-capture";
import { localDateString } from "@/lib/leasing-snapshot";
import {
  marketplaceKitAgents,
  marketplaceKitFacts,
  marketplaceKitPhotoUrls,
  marketplacePhoneKitPath,
} from "@/lib/marketplace-kit";
import { phoneKitSecret, signPhoneKitToken } from "@/lib/marketplace-phone-link";
import {
  buildMarketplaceHelperKit,
  marketplaceEditUrl,
  marketplaceItemIdFrom,
  marketplaceUpdateKit,
} from "@/lib/marketplace-helper";
import { MarketplaceUpdateButton } from "@/components/marketplace-update-button";
import { brokerageCardEnabled, brokerageRouteFor } from "@/lib/brokerage-request";
import type { BrokerageRequestCardData } from "./brokerage-request-card";
import type { MarketplaceKitData } from "./marketplace-row";
import type { KijijiKitData } from "./kijiji-row";
import { buildKijijiHelperKit, kijijiCopyDetails } from "@/lib/kijiji-helper-kit";
import { buildSiteHelperKit } from "@/lib/site-helper-kit";
import { readIngestAddress } from "@/lib/ingest-address-server";
import type { AddressDisplayMode } from "@/lib/address-privacy";
import { shareLinkStatus } from "@/lib/documents";
import { requestNow } from "@/lib/request-time";

export const dynamic = "force-dynamic";
// S789b: "Save and pull photos" fetches a Drive folder, which can take a little while.
export const maxDuration = 60;

function packetHasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function packetHasPositiveNumber(value: number | null | undefined): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isPortalRequirementChannelKey(
  channel: string,
): channel is PortalRequirementChannelKey {
  return portalRequirementsFor(channel) != null;
}

const DETAIL_TAB_IDS = [
  "setup",
  "market",
  "distribute",
  "assets",
  "inquiries",
] as const;

type DetailTabId = (typeof DETAIL_TAB_IDS)[number];

function detailTabFromParam(tab: string | undefined): DetailTabId | null {
  return DETAIL_TAB_IDS.includes(tab as DetailTabId)
    ? (tab as DetailTabId)
    : null;
}

// Inherit-hint helpers for the per-unit tri-state utilities/pets selects (0050).
// The empty option reads "Your usual: <building-effective value>" (S799b;
// it read "Inherit (...)", which a new landlord could not parse).
function boolToSelect(v: boolean | null | undefined): string {
  return v == null ? "" : v ? "true" : "false";
}
function utilInheritWord(v: boolean | null | undefined): string {
  return v == null ? "not set" : v ? "included" : "tenant pays";
}
function petInheritWord(v: boolean | null | undefined): string {
  return v == null ? "not set" : v ? "welcome" : "not welcome";
}

type Property = {
  id: string;
  organization_id: string;
  address: string;
  address_display_mode: AddressDisplayMode;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
  parking: string | null;
  description: string | null;
  showing_instructions: string | null;
  showing_arrival_phone: string | null;
  renter_arrival_note: string | null;
  emergency_info?: string | null;
  emergency_phone?: string | null;
  viewing_earliest_date: string | null;
  viewing_lead_hours: number | null;
  viewing_requires_confirmation: boolean | null;
  viewing_group_size: number | null;
  status: string;
  available_since: string | null;
  price_drop_pending_cents: number | null;
  available_date: string | null;
  virtual_tour_url: string | null;
  sqft: number | null;
  sqft_estimated: boolean | null;
  floor: string | null;
  // Kijiji autopilot field map (S550): unit_type is nullable (falls back to
  // apartment downstream); for_rent_by is NOT NULL default 'owner'.
  unit_type: string | null;
  for_rent_by: string | null;
  structure_type: string | null;
  laundry: string | null;
  air_conditioning: boolean;
  balcony: boolean;
  furnished: boolean;
  // Utilities + pets are now inheritable (0050); null = inherit building/org.
  pet_friendly: boolean | null;
  pets_cats: boolean | null;
  pets_dogs: boolean | null;
  pets_dog_size: string | null;
  pets_notes: string | null;
  heat_included: boolean | null;
  hydro_included: boolean | null;
  water_included: boolean | null;
  has_smart_lock: boolean;
  photos_ready: boolean;
  // Saved by the add form; editable in "Rent terms and parking" (S712).
  heating_type: string | null;
  parking_type: string | null;
  parking_count: number | null;
  security_deposit_cents: number | null;
  income_requirement: string | null;
  video_url: string | null;
  amenities: string[] | null;
  // S808 (0303): vacancy-schedule facts.
  internet_included: boolean | null;
  renovated_year: number | null;
  nearby: string | null;
  exposure: string[] | null;
  exposure_view: string | null;
  parking_fee_cents: number | null;
  appliances: string[] | null;
  flooring: string | null;
  max_occupants: number | null;
  // Standard-policy per-unit overrides (0048); null = inherit org profile.
  lease_term: string | null;
  smoking: string | null;
  ac_type: string | null;
  ac_notes: string | null;
  on_site_management: boolean | null;
  // Generated building identity (0049); resolves the per-building override.
  building_key: string | null;
};

type LeadRow = {
  id: string;
  name: string | null;
  email: string | null;
  phone?: string | null;
  status: LeadStatus;
  price_drop_notified_cents: number | null;
  listing_post_id: string | null;
  created_at: string;
  /** S734: which site the renter came from (lib/renter-sources). */
  source: string | null;
  /** S869c: tells the booking link apart (lib/booking-link). */
  source_detail?: string | null;
  leased_date: string | null;
};

type ListingPostRow = {
  id: string;
  portal: PortalKey;
  label: string | null;
  url: string | null;
  status: ListingPostStatus;
  posted_on: string | null;
  created_at: string;
  notes: string | null;
  /** S846e: when the ad came down (0330 trigger). */
  down_at?: string | null;
};

type PhotoRow = {
  id: string;
  url: string;
  sort_order: number;
  is_cover: boolean;
  building_photo?: boolean | null;
  copied_from?: string | null;
};

function currentUtcMonthWindow(now: Date): { startIso: string; endIso: string } {
  const period = now.toISOString().slice(0, 7); // YYYY-MM (UTC), matching lease_ocr_usage.
  const [year, month] = period.split("-").map((part) => Number(part));
  return {
    startIso: new Date(Date.UTC(year, month - 1, 1)).toISOString(),
    endIso: new Date(Date.UTC(year, month, 1)).toISOString(),
  };
}

const RELIST_ONE_TAP_FALLBACK_ANCHOR = "distribute";
const RELIST_PAID_SITE_KEYS = new Set(["viewit", "rentfaster"]);

function relistDistributeHref(propertyId: string, anchor: string): string {
  return `/dashboard/properties/${encodeURIComponent(
    propertyId,
  )}?tab=distribute#${anchor}`;
}

function relistConfirmHref(propertyId: string): string {
  return `/dashboard/properties/${encodeURIComponent(propertyId)}?relist=confirm`;
}

function relistPublishInputForCard(
  card: DistributeChannelCard,
  copilotEnabled: boolean,
): PublishChannelInput {
  const channel = card.channel;
  return {
    key: channel.key,
    integrationStatus: channel.integrationStatus,
    connectKind: channel.connectKind,
    mode: channel.mode,
    hasFee: RELIST_PAID_SITE_KEYS.has(channel.key),
    connectedAuthorized:
      card.facebookPage?.automationAuthorized === true ||
      card.instagramAccount?.automationAuthorized === true,
    feedAccepted:
      // S700 (dress rehearsal F17): a rental being IN our own feed is not the
      // site accepting the feed. inFeed flips true the moment the rental goes
      // live, which turned Rentals.ca and Zumper "Instant" for every org with
      // no partner accepted (none has, as of 2026-10-05). Only acceptance counts.
      card.partner?.status === "accepted",
    copilotSupported: copilotEnabled && isCopilotSupportedKey(channel.key),
    robotReady: card.robotReady === true,
  };
}

function relistNeedsOperatorStep(
  channelKey: string,
  runItemByChannel: Map<string, RunItemView>,
): boolean {
  const item = runItemByChannel.get(channelKey);
  if (item == null) return true;
  if (item.publishStatus === "live" || item.externalUrl) return false;
  return !(
    item.mode === "concierge" &&
    (item.publishStatus === "queued" ||
      item.publishStatus === "submitting" ||
      item.publishStatus === "submitted")
  );
}

function relistFocusAnchor({
  channelCards,
  runItems,
  copilotEnabled,
}: {
  channelCards: DistributeChannelCard[];
  runItems: RunItemView[];
  copilotEnabled: boolean;
}): string {
  const runItemByChannel = new Map(runItems.map((item) => [item.channel, item]));
  const forYouRows = channelCards
    .map((card) => {
      const { bucket } = resolvePublishMode(
        relistPublishInputForCard(card, copilotEnabled),
      );
      return {
        key: card.channel.key,
        bucket,
        stale:
          card.status.value === "needs_refresh" ||
          runItemByChannel.get(card.channel.key)?.staleRefresh === true,
      };
    })
    .filter((row) => row.bucket === "for_you");

  const staleRows = forYouRows.filter((row) => row.stale);
  if (staleRows.length === 1) return `for-you-${staleRows[0].key}`;

  const outstandingRows = forYouRows.filter((row) =>
    relistNeedsOperatorStep(row.key, runItemByChannel),
  );
  if (outstandingRows.length === 1) return `for-you-${outstandingRows[0].key}`;

  return RELIST_ONE_TAP_FALLBACK_ANCHOR;
}

type SyndicationBlockerSummary = {
  chip: string;
  body: string;
};

function channelList(labels: string[]) {
  if (labels.length <= 1) return labels[0] ?? "";
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels[0]}, ${labels[1]}, and ${labels.length - 2} more`;
}

function buildSyndicationBlockerSummary({
  channelCards,
  runItems,
  accountStatuses,
}: {
  channelCards: DistributeChannelCard[];
  runItems: RunItemView[];
  accountStatuses: Map<string, string | null | undefined>;
}): SyndicationBlockerSummary | null {
  const labelByKey = new Map(
    channelCards.map((card) => [card.channel.key as string, card.channel.label]),
  );
  const payment = new Map<string, string>();
  // S784: held by the landlord's own monthly or per-ad fee limit, not by a site fee.
  const feeLimit = new Map<string, string>();
  const login = new Map<string, string>();
  const proof = new Map<string, string>();
  const refresh = new Map<string, string>();
  // S740 (review item 4): the header said "3 need refresh" while the Keep it
  // fresh card said "1 ad to renew". A live ad to renew and a gone ad to post
  // again are different jobs; the header now counts them apart, and its renew
  // count is the card's (live ads due, by the same status).
  const repost = new Map<string, string>();
  // S785: the site's free ads are all in use (Rentals.ca free plan).
  const slotsFull = new Map<string, string>();
  // S785: the landlord chose an ad to switch off; this one posts after.
  const slotWait = new Map<string, string>();
  // S785e: that switch stopped (an expired sign-in); the row offers to try again.
  const slotStuck = new Map<string, string>();
  // S786: "I paid" pressed; not a payment to ask for again.
  const savingPaid = new Set<string>();
  const labelFor = (key: string, fallback?: string | null) =>
    fallback || labelByKey.get(key) || key;

  for (const card of channelCards) {
    const label = labelFor(card.channel.key);
    const accountStatus = accountStatuses.get(card.channel.key);
    if (accountStatus === "needs_payment") payment.set(card.channel.key, label);
    if (accountStatus === "needs_login") login.set(card.channel.key, label);
    if (card.status.value === "problem") proof.set(card.channel.key, label);
    if (card.status.value === "needs_refresh") {
      if (card.status.liveUrl) refresh.set(card.channel.key, label);
      else repost.set(card.channel.key, label);
    }
  }

  for (const item of runItems) {
    const label = labelFor(item.channel, item.channelLabel);
    if (item.errorCode === "free_limit_reached" && item.publishStatus === "needs_operator") {
      slotsFull.set(item.channel, label);
    }
    if (item.errorCode === "waiting_for_free_slot") {
      if (slotIsStuck(item.errorMessage)) slotStuck.set(item.channel, label);
      else slotWait.set(item.channel, label);
    }
    if (item.errorCode === "spend_period_cap" || item.errorCode === "spend_per_ad_cap") {
      feeLimit.set(item.channel, label);
    } else if (
      item.publishStatus === "needs_payment" &&
      paidPressedAt(item.notes) != null &&
      !captureNote(item.errorMessage)
    ) {
      // S786: the landlord said they paid; the row says the link is being saved.
      savingPaid.add(item.channel);
    } else if (item.publishStatus === "needs_payment") payment.set(item.channel, label);
    // S710 audit: a run item left at needs_login from before the site was
    // signed in again kept saying "Sign in to Kijiji" on Agile's Bruce 303
    // while the account read connected. The account is the truth for sign-in.
    if (
      item.publishStatus === "needs_login" &&
      accountStatuses.get(item.channel) !== "connected"
    ) {
      login.set(item.channel, label);
    }
    if (item.liveWithoutUrl) proof.set(item.channel, label);
    if (item.staleRefresh && !refresh.has(item.channel)) repost.set(item.channel, label);
  }

  const summary = (
    labels: string[],
    chipOne: string,
    chipMany: string,
    bodyOne: (label: string) => string,
    bodyMany: (list: string) => string,
  ) =>
    labels.length === 0
      ? null
      : {
          chip: `${labels.length} ${labels.length === 1 ? chipOne : chipMany}`,
          body:
            labels.length === 1
              ? bodyOne(labels[0])
              : bodyMany(channelList(labels)),
        };

  for (const key of feeLimit.keys()) payment.delete(key);
  for (const key of savingPaid) payment.delete(key);
  for (const key of [...slotWait.keys(), ...slotStuck.keys()]) {
    repost.delete(key);
    refresh.delete(key);
  }

  return (
    summary(
      [...slotsFull.values()],
      "site with free ads full",
      "sites with free ads full",
      (label) => `${label}'s free ads are all in use. Pick an ad to switch off below. This one goes up in its place.`,
      (list) => `${list} have all their free ads in use. Pick an ad to switch off below.`,
    ) ??
    summary(
      [...slotStuck.values()],
      "switch stopped",
      "switches stopped",
      (label) => `The ${label} switch stopped. Sign in to ${label} again, then press Try the switch again below.`,
      (list) => `The switches on ${list} stopped. Sign in again, then press Try the switch again below.`,
    ) ??
    summary(
      [...slotWait.values()],
      "site making room",
      "sites making room",
      (label) => `Switching another ${label} ad off to make room. This one posts by itself after.`,
      (list) => `Switching other ads off on ${list} to make room. These post by themselves after.`,
    ) ??
    summary(
      [...feeLimit.values()],
      "over your fee limit",
      "over your fee limit",
      (label) => `${label} would go over a fee limit you set. Raise it in Settings to post it.`,
      (list) => `${list} would go over fee limits you set. Raise them in Settings to post them.`,
    ) ??
    summary(
      [...payment.values()],
      "needs payment",
      "need payment",
      (label) => `${label} needs payment before you can post it.`,
      (list) => `${list} need payment before you can post them.`,
    ) ??
    summary(
      [...login.values()],
      "needs sign-in",
      "need sign-in",
      (label) => `Sign in to ${label} once so we can post your ad.`,
      (list) => `Sign in to ${list} once so we can post your ad.`,
    ) ??
    summary(
      [...proof.values()],
      "needs the ad link",
      "need the ad link",
      (label) => `${label} needs the link to your ad before it counts as live.`,
      (list) => `${list} need the link to your ad before they count as live.`,
    ) ??
    summary(
      [...refresh.values()],
      "needs refresh",
      "need refresh",
      // S699: a live ad that is due a refresh still counts as live; the old
      // "before it counts as live" contradicted "4 ads live" on the same card.
      (label) => `${label} is due a renew.`,
      (list) => `${list} are due a renew.`,
    ) ??
    summary(
      [...repost.values()],
      "needs a repost",
      "need a repost",
      (label) => `${label} is no longer up. Post it again when you want it back.`,
      (list) => `${list} are no longer up. Post them again when you want them back.`,
    )
  );
}

type SyndicationPacketFieldTarget =
  | { tab: "setup" | "market"; hash: string }
  | { href: string };

const SYNDICATION_PACKET_FIELD_TARGETS: Partial<
  Record<ListingPacketMissingField["field"], SyndicationPacketFieldTarget>
> = {
  title: { tab: "setup", hash: "#rental-details" },
  address: { tab: "setup", hash: "#rental-details" },
  unit_number: { tab: "setup", hash: "#rental-details" },
  rent: { tab: "setup", hash: "#rental-details" },
  beds_baths: { tab: "setup", hash: "#rental-details" },
  photos: { tab: "market", hash: "#property-photos" },
  description: { tab: "setup", hash: "#listing-description" },
  property_type: { tab: "setup", hash: "#property-unit-type" },
  // S700g (stranger test 2): land on the field, not the top of Settings.
  contact_phone: { href: "/dashboard/settings?tab=brand#public-contact-phone" },
  contact_email: { href: "/dashboard/settings?tab=brand#public-contact-email" },
  availability_date: { tab: "setup", hash: "#property-available-date" },
  lease_term: { tab: "setup", hash: "#rental-details" },
  utilities: { tab: "setup", hash: "#rental-details" },
  parking: { tab: "setup", hash: "#property-parking" },
  amenities: { tab: "setup", hash: "#rental-details" },
  pets: { tab: "setup", hash: "#property-pets" },
  laundry: { tab: "setup", hash: "#property-laundry" },
  air_conditioning: { tab: "setup", hash: "#rental-details" },
  furnished: { tab: "setup", hash: "#rental-details" },
  square_footage: { tab: "setup", hash: "#property-sqft" },
  virtual_tour: { tab: "setup", hash: "#virtual_tour_url" },
  floorplans: { tab: "market", hash: "#property-photos" },
  video: { tab: "setup", hash: "#virtual_tour_url" },
};

function syndicationPacketTargetHref(
  encodedPropertyId: string,
  target: SyndicationPacketFieldTarget,
) {
  if ("href" in target) return target.href;
  return `/dashboard/properties/${encodedPropertyId}?tab=${target.tab}${target.hash}`;
}

function SyndicationFirstCard({
  propertyId,
  linkIsLive,
  setupOutstanding,
  hasPhotos,
  liveOutsideCount,
  postHistoryCount,
  totalInquiryCount,
  blockerSummary,
  listingPacketMissingCount,
  listingPacketReadyChannelCount,
  listingPacketChannelCount,
  firstListingPacketMissingField,
  firstListingPacketMissingLabel,
  listingPacketMissingLabels = [],
  robotPostingAllowed = false,
  renewDueKeys = [],
}: {
  propertyId: string;
  robotPostingAllowed?: boolean;
  /** S770: a "due a renew" header points at the one site row that renews. */
  renewDueKeys?: readonly string[];
  linkIsLive: boolean;
  setupOutstanding: number;
  hasPhotos: boolean;
  liveOutsideCount: number;
  postHistoryCount: number;
  totalInquiryCount: number;
  blockerSummary: SyndicationBlockerSummary | null;
  listingPacketMissingCount: number;
  listingPacketReadyChannelCount: number;
  listingPacketChannelCount: number;
  firstListingPacketMissingField: ListingPacketMissingField["field"] | null;
  firstListingPacketMissingLabel: string | null;
  /** S700g: every missing detail, so the card names them all at once. */
  listingPacketMissingLabels?: string[];
}) {
  const encodedPropertyId = encodeURIComponent(propertyId);
  const distributeHref = `/dashboard/properties/${encodedPropertyId}?tab=distribute#distribute-header`;
  const hasPostHistory = postHistoryCount > 0;
  const needsListingWork = setupOutstanding > 0 || !hasPhotos;
  const packetBlocked = listingPacketMissingCount > 0;
  const firstListingPacketTarget = firstListingPacketMissingField
    ? SYNDICATION_PACKET_FIELD_TARGETS[firstListingPacketMissingField] ?? null
    : null;
  const firstMissingHref =
    packetBlocked && firstListingPacketTarget
      ? syndicationPacketTargetHref(encodedPropertyId, firstListingPacketTarget)
      : distributeHref;
  const packetActionLabel =
    firstListingPacketMissingField === "property_type"
      ? "Choose property type"
      : firstListingPacketMissingLabel
        ? `Add ${firstListingPacketMissingLabel.toLowerCase()}`
        : "Post";
  const expiredOnly =
    linkIsLive && hasPostHistory && liveOutsideCount === 0 && !needsListingWork;
  const status = packetBlocked
    ? `Your Vacantless page is ${linkIsLive ? "live" : "not live"}. Your listing needs ${listingPacketMissingCount} ${
        listingPacketMissingCount === 1 ? "detail" : "details"
      } for the rental sites.`
    : !linkIsLive
    ? setupOutstanding > 0
      ? `${setupOutstanding} ${
          setupOutstanding === 1 ? "detail" : "details"
        } before syndication.`
      : "Ready to turn on your Vacantless page."
    : liveOutsideCount > 0
      ? `Your Vacantless page is live, plus ${liveOutsideCount} rental ${
          liveOutsideCount === 1 ? "site" : "sites"
        }.`
      : "Your Vacantless page is live. No rental sites are live yet.";
  // S700g (stranger test 2): this card used to name only the first missing
  // detail, so photo, then phone, then square footage surfaced one at a time.
  const body = packetBlocked
    ? listingPacketMissingLabels.length > 1
      ? `Still needed: ${listingPacketMissingLabels
          .map((l) => l.toLowerCase())
          .join(", ")}. Posting opens once these are in.`
      : `Begin with ${
          firstListingPacketMissingLabel?.toLowerCase() ?? "the missing detail"
        }. Posting opens once your listing is ready.`
    : !linkIsLive
    ? setupOutstanding > 0
      ? "Post shows what your listing still needs. It then opens only the sites that need your sign-in or the link to your ad."
      : "Turn on your Vacantless page. Then finish only the sites that need your sign-in or the link to your ad."
    : needsListingWork
      ? "Post shows what your listing still needs. It then opens only the steps that need your sign-in or the link to your ad."
    : expiredOnly
      ? "An older ad on a rental site is down. Post it again to put it back up."
      : liveOutsideCount > 0
        ? `${totalInquiryCount} ${
            totalInquiryCount === 1 ? "renter has" : "renters have"
          } come in for this rental so far.`
        : "Some rental sites still need this ad.";
  // S770: "due a renew" sends the landlord to the site's own row, where the
  // Renew button now is, not to the top of the tab.
  const renewRowHref =
    renewDueKeys.length === 1
      ? `/dashboard/properties/${encodedPropertyId}?tab=distribute#for-you-${renewDueKeys[0]}`
      : null;
  const actionHref = packetBlocked
    ? firstMissingHref
    : renewRowHref && blockerSummary?.chip.includes("refresh")
      ? renewRowHref
      : distributeHref;
  const actionLabel = !linkIsLive
    ? packetBlocked
      ? packetActionLabel
      : "Post"
    : packetBlocked || needsListingWork
      ? packetBlocked
        ? packetActionLabel
        : "Post"
    : expiredOnly
      ? "Refresh or repost"
      : liveOutsideCount > 0
        ? "See your sites"
        : "Post rental sites";
  const outsideLabel =
    liveOutsideCount > 0
      ? `${liveOutsideCount} rental ${liveOutsideCount === 1 ? "site" : "sites"} live`
      : hasPostHistory
        ? "Ads on rental sites need refresh"
        : "No rental sites live";
  const attentionLabel = packetBlocked
    ? `${listingPacketMissingCount} listing ${
        listingPacketMissingCount === 1 ? "detail" : "details"
      } missing`
    : needsListingWork
    ? !hasPhotos
      ? "Photos missing"
      : "Your listing is missing details"
    : blockerSummary?.chip ?? outsideLabel;
  const missingBasicsLabel =
    packetBlocked
      ? `${listingPacketReadyChannelCount}/${listingPacketChannelCount} sites ready`
      : setupOutstanding > 0
      ? `${setupOutstanding} ${
          setupOutstanding === 1 ? "detail" : "details"
        } missing`
      : hasPhotos
        ? "Your listing is ready"
        : "Photos missing";
  const renterPageLabel = linkIsLive ? "Your Vacantless page is live" : "Your Vacantless page is not live";
  const outsideAdsLabel =
    liveOutsideCount > 0
      ? `${liveOutsideCount} ${
          liveOutsideCount === 1 ? "ad" : "ads"
        } live on rental sites`
      : "Not on any rental site";

  return (
    <section className="mb-4 rounded-2xl border border-slate-900 bg-slate-950 p-4 text-white shadow-sm sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">
            Post
          </p>
          <h3 className="mt-1 text-xl font-semibold tracking-tight">
            {status}
          </h3>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300">
            {body}
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
            {/* S700 (dress rehearsal F8): the headline already says when the
                page is not live; the chip only repeats it. Show it when live. */}
            {linkIsLive ? (
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-slate-100">
                {renterPageLabel}
              </span>
            ) : null}
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-slate-100">
              {missingBasicsLabel}
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-slate-100">
              {outsideAdsLabel}
            </span>
          </div>
          {blockerSummary ? (
            <p className="mt-2 max-w-3xl text-sm font-semibold leading-relaxed text-white">
              {blockerSummary.body}
            </p>
          ) : null}
          {/* S700 (dress rehearsal F11): explain sign-in and fees when they
              are next, not while the customer is still filling in the listing. */}
          {!packetBlocked ? (
            <p className="mt-2 max-w-3xl text-xs leading-relaxed text-slate-400">
              {robotPostingAllowed
                ? "We post your ad on each site as soon as it is ready."
                : POSTING_ADDON_ON_SALE
                  ? "Your Facebook Page posts from here, free. The Marketplace kit gives you the ad to paste. With the Posting add-on we post Kijiji, Rentals.ca and Zumper for you."
                  : "Your Facebook Page posts from here, free. The Marketplace kit gives you the ad to paste. On Kijiji, Rentals.ca and Zumper, put your booking link in your own ad."}
            </p>
          ) : null}
        </div>
        <div className="flex w-full flex-col items-start gap-2 sm:w-auto sm:shrink-0 sm:items-end">
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-slate-100">
            {attentionLabel}
          </span>
          <Link
            href={actionHref}
            className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm hover:bg-slate-100 sm:w-auto"
          >
            {actionLabel} →
          </Link>
        </div>
      </div>
    </section>
  );
}

export default async function PropertyDetailPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{
      ad?: string;
      pageposts?: string;
      tab?: string;
      saved?: string;
      created?: string;
      // One-click Publish (B1): published=1 confirms the rental went Live;
      // publish=needs means the basics required to share aren't set yet.
      published?: string;
      /** S734: we deleted the Facebook Page post when the rental left the market. */
      fbdown?: string;
      /** S845: just marked rented from the rental page. */
      rented?: string;
      rented_by?: string;
      /** S761: sites updating after an edit ("rentals_ca,zumper,hand:kijiji"). */
      adupdate?: string;
      dated?: string; // S830g: dated-line fix result
      pricetext?: string; // S847b: rent in the ad text (1 = changed on save, fixed, gone, error)
      publish?: string;
      blasted?: string;
      post?: string;
      pn?: string; // post-submit nonce that remounts the add-post form (form reset)
      mkt?: string; // S712: result of "Email them these steps" (Marketplace kit)
      report?: string; // S831: monthly report note / send result
      vht?: string; // S856b: Vacant Home Tax save / declared result
      brk?: string; // S735: result of the Realtor.ca request form
      posterr?: string;
      photos?: string;
      waitlist?: string;
      /** S868c: result of "Past renters who may fit" sends. */
      pastrenters?: string;
      /** S807: result of "Fill from a unit in this building" (count, 0 or error). */
      filled?: string;
      photoskipped?: string;
      /** S789b: the photo folder pull outcome. */
      folder?: string;
      photoerr?: string;
      photosource?: string;
      duplicated?: string;
      imported?: string;
      dist?: string;
      run?: string;
      runerr?: string;
      tourerr?: string;
      videoerr?: string;
      docs?: string;
      steps?: string;
      // Relist-over-active-tenancy confirmation (S447 Codex P2).
      relist?: string;
      relisted?: string;
      tenancy?: string;
      // Equipment label read (S864): outcome + prefill (target = "new" or a row id).
      eqscan?: string;
      eq_target?: string;
      eq_make?: string;
      eq_model?: string;
      eq_serial?: string;
      eq_year?: string;
      // Appliance plate/receipt scan (S364): outcome + extracted prefill fields.
      scan?: string;
      sc_type?: string;
      sc_make?: string;
      sc_model?: string;
      sc_serial?: string;
      sc_year?: string;
      sc_warranty?: string;
      sc_clabel?: string;
      sc_cmonths?: string;
      // Receipt-scan expense fields (S366) + the log-as-expense outcome.
      sc_merchant?: string;
      sc_pdate?: string;
      sc_total?: string;
      scanexp?: string;
      /** S824f: the arrival note was refused because it read like a code. */
      arrival?: string;
      /** S868e: Fill pack result (paid, cancel, extended, active, ...). */
      fillpack?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const supabase = createClient();
  const { data: property } = await supabase
    .from("properties")
    .select(
      "id, organization_id, address, address_display_mode, rent_cents, beds, baths, parking, description, showing_instructions, showing_arrival_phone, renter_arrival_note, emergency_info, emergency_phone, viewing_earliest_date, viewing_lead_hours, viewing_requires_confirmation, viewing_group_size, status, available_since, price_drop_pending_cents, available_date, virtual_tour_url, sqft, sqft_estimated, floor, unit_type, for_rent_by, structure_type, laundry, air_conditioning, balcony, furnished, pet_friendly, pets_cats, pets_dogs, pets_dog_size, pets_notes, heat_included, hydro_included, water_included, has_smart_lock, photos_ready, lease_term, smoking, ac_type, ac_notes, on_site_management, building_key, heating_type, parking_type, parking_count, security_deposit_cents, income_requirement, video_url, amenities, archived_at, photo_source_url, internet_included, renovated_year, nearby, exposure, exposure_view, parking_fee_cents, appliances, flooring, max_occupants",
    )
    .eq("id", params.id)
    .maybeSingle();

  if (!property) {
    // S828: an emailed "Open your rental" opened on a phone signed in to the
    // demo account (Lakeview) showed a bare "not found". Say which login this
    // is and offer the right one, then come back here.
    const {
      data: { user: viewer },
    } = await supabase.auth.getUser();
    if (!viewer) notFound();
    const viewerIsDemo = isDemoEmail(viewer.email, demoEmail(process.env));
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h1 className="text-base font-semibold text-gray-900">This rental is in another account</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-700">
          {viewerIsDemo
            ? "This is the demo account. Your own rentals do not open here."
            : `You are signed in as ${viewer.email ?? "another account"}. This rental is not in that account, or it was deleted.`}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <form action="/auth/signout" method="post">
            <input type="hidden" name="next" value={`/dashboard/properties/${params.id}?tab=distribute`} />
            <button type="submit" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm">
              {viewerIsDemo ? "Leave the demo and sign in" : "Sign in with another account"}
            </button>
          </form>
          <Link href="/dashboard/properties" className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700">
            Go to my rentals
          </Link>
        </div>
      </div>
    );
  }
  const p = property as Property;
  // S879c: a record from another account of this login opens in its own account.
  const ownGate = await ownAccountGate(p.organization_id);
  if (ownGate) return ownGate;
  // S839c: these do not depend on each other, so they start together here
  // and are awaited where they are used (lib/early.ts).
  const touchRowsEarly = early(supabase
    .from("property_photos")
    .select("touched_up")
    .eq("property_id", params.id)
    .not("original_url", "is", null));
  const propertyRoleEarly = early(getRoleForOrg(p.organization_id));
  const leadsEarly = early(supabase
    .from("leads")
    .select(
      "id, name, email, phone, status, price_drop_notified_cents, listing_post_id, created_at, source, source_detail, leased_date",
    )
    .eq("property_id", p.id)
    .order("created_at", { ascending: false }));
  const postsEarly = early(supabase
    .from("listing_posts")
    .select("id, portal, label, url, status, posted_on, created_at, notes, down_at")
    .eq("property_id", p.id)
    .order("created_at", { ascending: true }));
  const rentalsCaLiveElsewhereEarly = early(supabase
    .from("listing_posts")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", p.organization_id)
    .eq("portal", "rentals_ca")
    .eq("status", "live")
    .neq("property_id", p.id));
  const slotRunsEarly = early(supabase
    .from("distribution_runs")
    .select("id")
    .eq("organization_id", p.organization_id)
    .eq("property_id", p.id));
  const photosEarly = early(supabase
    .from("property_photos")
    .select("id, url, sort_order, is_cover, building_photo, copied_from, quality_flag")
    .eq("property_id", p.id));
  const availabilityOrgEarly = early(getCurrentOrg());
  const tenancyRowsEarly = early(supabase
    .from("tenancies")
    .select("id, status")
    .eq("property_id", p.id)
    .order("start_date", { ascending: false }));
  const orgTenancyCountEarly = early(supabase
    .from("tenancies")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", p.organization_id));
  const detectorRowsEarly = early(supabase
    .from("unit_detectors")
    .select(
      "id, detector_type, location, install_date, install_year, service_life_years, quantity, notes, battery_type, battery_count",
    )
    .eq("property_id", params.id)
    .order("created_at", { ascending: true }));
  const equipmentRowsEarly = early(supabase
    .from("unit_equipment")
    .select(
      "id, equipment_type, location, install_date, install_year, service_life_years, quantity, notes, filter_size, filter_count, make, model, serial",
    )
    .eq("property_id", params.id)
    .order("created_at", { ascending: true }));
  // S859c: this rental's own steps and photos for the seasonal tenant notes.
  const seasonalStepsEarly = early(supabase
    .from("property_seasonal_steps")
    .select("event_key, steps, photo_document_ids")
    .eq("property_id", params.id));
  const applianceRowsEarly = early(supabase
    .from("unit_appliances")
    .select(
      "id, appliance_type, make, model, serial, location, purchase_date, install_year, quantity, " +
        "warranty_months, notes",
    )
    .eq("property_id", params.id)
    .order("created_at", { ascending: true }));
  const waitlistRowsEarly = early(supabase
    .from("waitlist_entries")
    .select(
      "id, name, email, phone, beds_min, max_rent_cents, move_in_by, message, notes, source, status, created_at, last_notified_at, property_id, last_notified_property_id",
    )
    .or(`property_id.eq.${p.id},property_id.is.null`)
    .order("created_at", { ascending: true }));
  const partnerRowsEarly = early(supabase
    .from("distribution_partner_accounts")
    .select(
      "channel, status, feed_url, partner_contact, submitted_on, accepted_on, last_checked_on, notes",
    )
    .eq("organization_id", p.organization_id));
  const channelAccountRowsEarly = early(supabase
    .from("distribution_channel_accounts")
    .select(
      "channel, account_status, feed_url, external_account_label, transport, capabilities, automation_authorized, auto_submit_allowed, spend_authorized, spend_max_cents, spend_revoked_at",
    )
    .eq("organization_id", p.organization_id));
  const activeRunRowEarly = early(supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", p.id)
    .eq("status", "active")
    .limit(1)
    .maybeSingle());
  const autoAcctRowsEarly = early(supabase
    .from("distribution_channel_accounts")
    .select("channel")
    .eq("organization_id", p.organization_id)
    .eq("automation_authorized", true));
  // S840 (REVIEW-S839 H): the next questions waited on each other for 650 to
  // 1,180 ms on Agile (timing log). None needs another's answer, so they start
  // here too; the two that do depend (slot wait -> slot choice, robot access
  // -> coverage) run as one chain each, alongside the rest.
  const earlyArchived = Boolean((property as { archived_at?: string | null }).archived_at);
  const latestStagesEarly = early(
    earlyArchived ? Promise.resolve(undefined) : latestStages(supabase, p.organization_id, [p.id]).then((m) => m.get(p.id)),
  );
  const slotChoiceEarly = early(
    slotRunsEarly.then(async ({ data: runs }) => {
      const runIds = ((runs ?? []) as { id: string }[]).map((r) => r.id);
      const { data: waitItem } = await supabase
        .from("distribution_run_items")
        .select("id")
        .eq("organization_id", p.organization_id)
        .in("run_id", runIds.length > 0 ? runIds : ["00000000-0000-0000-0000-000000000000"])
        .eq("channel", "rentals_ca")
        .eq("publish_status", "needs_operator")
        .eq("error_code", "free_limit_reached")
        .limit(1)
        .maybeSingle();
      return waitItem ? loadRentalsSlotChoice(supabase, p.organization_id, p.id) : null;
    }),
  );
  const madeRoomEarly = early(loadMadeRoom(supabase, p.organization_id));
  const viewingCountEarly = early(
    getCurrentOrg().then((o) => (o ? countViewingTimes(supabase, o.id, o.booking_timezone || undefined) : 0)),
  );
  const byRequestEarly = early(
    getCurrentOrg().then(async (o) =>
      o ? (await supabase.from("organizations").select("viewings_by_request").eq("id", o.id).maybeSingle()).data : null,
    ),
  );
  const hasViewingTimesEarly = early(
    isPublicBookable(normalizePropertyStatus(p.status)) ? rentalHasViewingTimes(supabase, p.id) : Promise.resolve(true),
  );
  const showPostLeaseEarly = early(getCurrentOrg().then((o) => (o ? orgShowsPostLease(supabase, o.id) : true)));
  const robotAccessEarly = early(getCurrentOrg().then((o) => readRobotPostingAccess(supabase, o?.id, { rental: p.id })));
  const earlySiteNotesOpen = p.status === "available" && !earlyArchived;
  const coverageEarly = early(
    robotAccessEarly.then((a) => (earlySiteNotesOpen ? loadPostingCoverage(supabase, p.organization_id, a.allowed) : null)),
  );
  const bookingCfgEarly = early(
    getCurrentOrg().then(async (o) =>
      o
        ? (await supabase
            .from("organizations")
            .select("booking_lead_hours, booking_requires_confirmation, allow_double_booking")
            .eq("id", o.id)
            .maybeSingle()).data
        : null,
    ),
  );
  // S840 (REVIEW-S839 H): the same for the assets, documents, marketing and
  // sites steps (+250 to 300 ms and +300 to 500 ms on Agile). Each waits only
  // on the early answer it needs; the page awaits each where it used to ask.
  const noIds = ["00000000-0000-0000-0000-000000000000"];
  const earlyApplianceIds = applianceRowsEarly.then(({ data }) => ((data ?? []) as unknown as { id: string }[]).map((r) => r.id));
  const consumablesEarly = early(
    earlyApplianceIds.then((ids) =>
      supabase
        .from("appliance_consumables")
        .select("id, appliance_id, label, interval_months, anchor_date, notes")
        .in("appliance_id", ids.length > 0 ? ids : noIds)
        .order("created_at", { ascending: true }),
    ),
  );
  const receiptsEarly = early(
    earlyApplianceIds.then((ids) =>
      supabase
        .from("documents")
        .select("id, appliance_id, title, mime_type, storage_path, created_at")
        .in("appliance_id", ids.length > 0 ? ids : noIds)
        .is("deleted_at", null)
        .order("created_at", { ascending: true }),
    ),
  );
  const propertyDocsEarly = early(
    propertyRoleEarly.then((role) =>
      role != null && roleCan(role, "manage_tenancies") ? listDocumentsForProperty(supabase, p.organization_id, p.id) : [],
    ),
  );
  const shareRowsEarly = early(
    propertyDocsEarly.then((rows) => {
      const ids = rows.map((d) => d.id);
      return supabase
        .from("document_share_links")
        .select("id, document_id, token, expires_at, revoked_at")
        .in("document_id", ids.length > 0 ? ids : noIds)
        .order("created_at", { ascending: false });
    }),
  );
  const buildingPolicyEarly = early(
    getCurrentOrg().then(async (o) =>
      o && p.building_key
        ? (await supabase
            .from("org_building_policies")
            .select(POLICY_PROFILE_COLUMNS)
            .eq("organization_id", o.id)
            .eq("building_key", p.building_key)
            .maybeSingle()).data
        : null,
    ),
  );
  const agentRowsEarly = early(
    getCurrentOrg().then(async (o) => ({
      data: o ? (await supabase.from("showing_agents").select("id, name, email, archived").eq("organization_id", o.id)).data : null,
    })),
  );
  const sisterRowsEarly = early((async () => ({
    data:
      p.status === "draft"
        ? (await supabase
            .from("properties")
            .select("id, address, rent_cents")
            .eq("organization_id", p.organization_id)
            .is("archived_at", null)
            .neq("id", p.id)
            .not("rent_cents", "is", null)
            .limit(500)).data
        : null,
  }))());
  const earlySince14 = new Date(requestNow() - 14 * 86_400_000).toISOString();
  const earlySince7 = new Date(requestNow() - 7 * 86_400_000).toISOString();
  const demandCountsEarly = early(
    Promise.all([
      supabase.from("leads").select("id", { count: "exact", head: true }).eq("property_id", p.id).gte("created_at", earlySince14),
      supabase.from("leads").select("id", { count: "exact", head: true }).eq("property_id", p.id).gte("created_at", earlySince7),
      supabase.from("showings").select("id", { count: "exact", head: true }).eq("property_id", p.id).gte("created_at", earlySince14),
    ]),
  );
  // S868e: ids, not a count, so rentals with an active Fill pack drop out.
  const otherLiveCountEarly = early(
    supabase
      .from("properties")
      .select("id")
      .eq("organization_id", p.organization_id)
      .eq("status", "available")
      .is("archived_at", null)
      .neq("id", p.id),
  );
  // S868e: the Fill pack (lib/fill-pack). Every read fails closed to "no pack".
  const fillPackEarly = Promise.all([
    readActiveFillPackRentals(supabase, p.organization_id),
    readLatestFillPack(supabase, p.organization_id, p.id),
    fillPacksReady(supabase),
  ]);
  const reservedPostIdsEarly = early(
    postsEarly.then(({ data }) =>
      loadReservedListingPostIds((data ?? []) as ListingPostRow[], async (draftIds) => {
        const { data: refRows } = await supabase
          .from("distribution_run_items")
          .select("listing_post_id")
          .in("listing_post_id", draftIds);
        return ((refRows ?? []) as { listing_post_id: string | null }[]).map((ref) => ref.listing_post_id);
      }),
    ),
  );
  const weeklyPostsEarly = early(
    getCurrentOrg().then(async (o) => {
      if (!o?.id) return { data: null, error: null };
      const r = await supabase.from("organizations").select("page_weekly_posts").eq("id", o.id).maybeSingle();
      return { data: r.data, error: r.error };
    }),
  );
  const runItemsEarly = early(
    activeRunRowEarly.then(async ({ data }) => ({
      data: data
        ? (await supabase
            .from("distribution_run_items")
            .select(
              "id, channel, status, publish_status, mode, blockers, external_url, notes, listing_post_id, operator_action_url, error_message, error_code, audit_message, transport, verification_status, proof_url, concierge_requested_at, operator_submit_approved_at, stale_after, external_expires_at, last_verified_at, attempt_count, next_retry_at",
            )
            .eq("run_id", (data as { id: string }).id)
            .order("created_at", { ascending: true })).data
        : null,
    })),
  );
  const liveFactsEarly = early(
    slotRunsEarly.then(({ data }) => {
      const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
      return supabase
        .from("distribution_run_items")
        .select("channel, external_expires_at, last_verified_at, verification_status, updated_at")
        .in("run_id", ids.length > 0 ? ids : noIds)
        .eq("publish_status", "live")
        .order("updated_at", { ascending: false });
    }),
  );
  const nowMs = requestNow();
  // S790a: the unit's latest unit progress stage, shown as a chip in the header.
  const unitArchived = Boolean((property as { archived_at?: string | null }).archived_at);
  const latestUnitStage = await latestStagesEarly;
  // S789e: how many photos have a touched-up and an original copy, and which shows now.
  const { data: touchRows } = await touchRowsEarly;
  const touchedNow = ((touchRows ?? []) as Array<{ touched_up: boolean }>).filter((r) => r.touched_up).length;
  const originalsNow = ((touchRows ?? []) as Array<{ touched_up: boolean }>).length - touchedNow;
  // S480: this page is scoped to ONE property = ONE org; every distribution
  // account/proof read is filtered to THIS property's org (KI744 / Codex fold).
  const propertyOrgId = p.organization_id;
  const propertyRole = await propertyRoleEarly;
  const canManagePropertyDocuments =
    propertyRole != null && roleCan(propertyRole, "manage_tenancies");
  // S868e: Fill pack. Buying is owner-only (manage_billing), like every
  // payment; the free extension needs manage_properties.
  const canBuyPacks = propertyRole != null && roleCan(propertyRole, "manage_billing");
  const canEditPacks = propertyRole != null && roleCan(propertyRole, "manage_properties");
  const stripeReadyForPacks = getStripe() != null;

  const { data: leads } = await leadsEarly;
  const leadRows = (leads ?? []) as LeadRow[];
  const renterGroups = groupRenterRows(leadRows);
  // S734 (review item 3): which site brought each renter, on the rental.
  const renterSources = renterSourcesForRental(
    leadRows.map((l) => ({
      id: l.id,
      source: bookingLinkGroupSource(l.source, l.source_detail),
      status: l.status,
      created_at: l.created_at,
      leased_date: l.leased_date,
      property_id: p.id,
    })),
  );

  const { data: posts } = await postsEarly;
  const postRows = (posts ?? []) as ListingPostRow[];
  const liveListingPostCount = postRows.filter(
    (row) => row.status === "live" && Boolean(row.url?.trim()),
  ).length;
  // S823b: a live ad outranks a before-posting crew tap on the chip.
  const unitStage = unitArchived ? null : stageChip(latestUnitStage, new Date(nowMs), { liveAds: liveListingPostCount, leased: p.status === "leased" });
  const postCounts = countLeadsByPost(leadRows);

  // S723: Rentals.ca free accounts show 3 ads at a time; warn before a 4th.
  const { count: rentalsCaLiveElsewhere } = await rentalsCaLiveElsewhereEarly;
  const rentalsCaNote = rentalsCaCapNote(rentalsCaLiveElsewhere ?? 0);
  const capNotes: Record<string, string> = rentalsCaNote ? { rentals_ca: rentalsCaNote } : {};
  // S785: when the Rentals.ca free ads are full, offer to switch the weakest off.
  // S840: the slot choice and the live-ad facts read these runs in their own chains.
  await slotRunsEarly;
  const rentalsSlotChoice = await slotChoiceEarly;
  // S786: this rental gave its Rentals.ca slot to another; say so on the row.
  const madeRoom = await madeRoomEarly;
  const madeRoomFor = madeRoom.get(p.id) ?? null;
  const roomNotes: Record<string, string> = madeRoomFor ? { rentals_ca: madeRoomLine(madeRoomFor) } : {};

  const { data: photos } = await photosEarly;
  const photoRows = sortPhotos((photos ?? []) as PhotoRow[]);

  // Org-wide weekly viewing windows — one signal in the share-readiness check
  // below ("can a renter actually self-book a viewing once they land?").
  // S710: weekly windows OR dated hours still to come (lib/viewing-times-count).
  const availabilityOrg = await availabilityOrgEarly;
  const availabilityCount = await viewingCountEarly;
  // S828c: a landlord who books each viewing themselves has nothing to set.
  const byRequestRow = await byRequestEarly;
  const viewingsByRequest =
    (byRequestRow as { viewings_by_request?: boolean } | null)?.viewings_by_request === true;

  // The unit's tenancy (active preferred, else most recent) — lets the
  // lifecycle rail's Lease/Tenanted steps deep-link into THIS unit's tenancy
  // rather than the cross-unit hub (S282, IA G8 fix).
  const { data: tenancyRows } = await tenancyRowsEarly;
  // Prefer an active tenancy, then an upcoming one, else the most recent (ended).
  // An active/upcoming tenancy is what makes the Lease/Tenanted steps true — so
  // the rail can never say "not tenanted" while an active tenancy exists.
  const tenancyList =
    (tenancyRows as { id: string; status: string }[] | null) ?? [];
  const chosenTenancy =
    tenancyList.find((t) => t.status === "active") ??
    tenancyList.find((t) => t.status === "upcoming") ??
    tenancyList[0] ??
    null;
  const tenancyId = chosenTenancy?.id ?? null;
  const tenancyStatus =
    (chosenTenancy?.status as "upcoming" | "active" | "ended" | undefined) ??
    null;

  // S808: an account with no tenancies anywhere in Vacantless ends the progress
  // line at Rented (lib/unit-journey tracksTenancies).
  const { count: orgTenancyCount } = await orgTenancyCountEarly;
  const tracksTenancies = tenancyList.length > 0 || (orgTenancyCount ?? 0) > 0;

  const eligibleCount = countEligible(leadRows, p.rent_cents);
  const showBlastCard = blastOfferable(
    p.price_drop_pending_cents,
    p.rent_cents,
    eligibleCount,
  );
  const blastedCount =
    searchParams.blasted != null ? Number(searchParams.blasted) : null;

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const publicUrl = host ? `${proto}://${host}/r/${p.id}` : `/r/${p.id}`;

  // Split "the /r page loads" from "this is safe to promote". Leased/paused
  // pages intentionally load as unavailable, but only available rentals can take
  // inquiries/bookings and therefore get copyable links, QR codes, or tracked
  // posting URLs.
  const normalizedStatus = normalizePropertyStatus(p.status);
  // S700 (dress rehearsal F9): the draft banner used to list rent, beds/baths
  // and photos even after they were done. Read what is actually missing.
  const draftMissing: string[] = [];
  if (!(typeof p.rent_cents === "number" && p.rent_cents > 0)) draftMissing.push("the rent");
  if (p.beds == null || p.baths == null) draftMissing.push("the bed and bath count");
  // S710 audit: Set Live only needs address, rent, beds and baths
  // (publishProperty). A photo is recommended, never required, so it is not
  // listed as "still needed" here.
  const draftNeedsPhoto = photoRows.length === 0;
  const publicPageIsBookable = isPublicBookable(normalizedStatus);
  const publicPageIsVisible = isPubliclyVisible(normalizedStatus);
  const publicPageShowsUnavailable =
    publicPageIsVisible && !publicPageIsBookable;
  const linkIsLive = publicPageIsBookable;
  // S743: the renter reply says "pick a viewing time" only when there is one.
  const hasViewingTimes = await hasViewingTimesEarly;
  const promotionGuard = linkIsLive
    ? null
    : normalizedStatus === "leased"
      ? {
          title: "This rental is rented.",
          intro:
            "Keep this wording for reference or relisting; relist the rental as Live before you post it again.",
          body:
            "The copy below leaves out your public listing link. The rental cannot take inquiries or viewing bookings while it is rented.",
          kitBody:
            "Relist it as Live before sharing a public link, QR code, or bundled channel copy.",
          missingLinkText:
            "Relist this rental as Live before adding a public listing link.",
          copyFallbackCta:
            "This rental is rented and is not accepting inquiries.",
          postingBody:
            "Past post history can stay here for reporting. Tracked sharing is off while the rental is rented.",
        }
      : normalizedStatus === "paused"
        ? {
            title: "This rental is paused.",
            intro:
              "Keep this wording ready; set the rental Live again before you post it.",
            body:
              "The copy below does not include your public listing link, and the rental can't take inquiries or viewing bookings while it is paused.",
            kitBody:
              "Set it Live again before sharing a public link, QR code, or bundled channel copy.",
            missingLinkText:
              "Set this paused rental Live again before adding a public listing link.",
            copyFallbackCta:
              "This rental is paused and is not accepting inquiries right now.",
            postingBody:
              "Past post history can stay here for reporting, but tracked sharing is off while the rental is paused.",
          }
        : {
            title: "This rental isn't live yet.",
            intro:
              "Prepare it now; use Set Live at the top of the page before you post it.",
            body:
              "You can prepare and copy this wording now, but it doesn't include your public listing link and the rental can't take inquiries - use Set Live at the top of the page before you post it anywhere.",
            kitBody:
              "Use Set Live at the top of the page to get your public link and QR code; the channel wording below is ready to prepare now.",
            missingLinkText:
              "Set this rental Live to include your public listing link.",
            copyFallbackCta: "Contact us for availability details.",
            postingBody:
              "Set this rental Live before posting or sharing your inquiry link.",
          };

  // Ready-to-paste per-channel listing copy, built from this unit's real fields.
  // Omit the public link entirely for a non-bookable rental so the generated copy
  // never embeds a dead or unavailable URL; closed statuses get a safe fallback
  // line that does not invite bookings.
  const org = await getCurrentOrg();
  // S868c: past renters who may fit, only while the booking page is live.
  const pastRentersEarly = early(
    org && linkIsLive
      ? loadPastRentersWhoFit({
          client: supabase,
          admin: createAdminClient(),
          orgId: org.id,
          rental: {
            id: p.id,
            address: p.address,
            status: p.status,
            beds: p.beds,
            rent_cents: p.rent_cents,
            pet_friendly: p.pet_friendly,
            pets_cats: p.pets_cats,
            pets_dogs: p.pets_dogs,
            max_occupants: p.max_occupants,
            available_since: p.available_since,
          },
          timeZone: org.booking_timezone,
        })
      : Promise.resolve({ toSend: [], sent: [], capped: [], leftOut: emptyLeftOut(), guardReady: false }),
  );
  // S868g: the CASL mailing address; sends are refused without one.
  const pastRenterSenderEarly = early(
    org && linkIsLive ? loadOrgMailingAddress(supabase, org.id) : Promise.resolve({ ready: false, address: null }),
  );
  const showPostLease = await showPostLeaseEarly;
  // S881m: property memory for this unit and its building.
  // S882e: with the facts the landlord replaced, kept as history. Both reads run together.
  const [factRows, factHistory] = org
    ? await Promise.all([
        loadFactsFor(supabase, org.id, { propertyIds: [p.id], buildingKeys: p.building_key ? [p.building_key] : [] }, { audience: "landlord", includeUnconfirmed: true }),
        loadFactHistory(supabase, org.id, { propertyId: p.id, buildingKey: p.building_key }),
      ])
    : [[], []];
  const knownFacts = factsForUnit(factRows, p.id, p.building_key, null, 40);
  const factsToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  // S713: Kijiji, Rentals.ca and Zumper are the paid Posting add-on. Without
  // it their rows show the add-on note instead of a post or sign-in button.
  const robotPostingAccess = await robotAccessEarly;
  // S805: per-site notes for the Get online rows: a paid or full site is the
  // landlord's choice, and a site that took the ad down says so.
  const siteNotesOpen = p.status === "available" && !(p as { archived_at?: string | null }).archived_at;
  const siteNotesCoverage = await coverageEarly;
  const kijijiPriceCents = CHANNEL_COST_CENTS.kijiji ?? null;
  const siteNotes = buildSiteRowNotes({
    posts: postRows,
    optional: siteNotesCoverage?.rows.find((r) => r.propertyId === p.id)?.optional ?? [],
    priceByChannel: kijijiPriceCents ? { kijiji: `$${(kijijiPriceCents / 100).toFixed(2)}` } : {},
    rentalAvailable: siteNotesOpen,
    nowISO: new Date().toISOString(),
  });
  // S724 (V251-24): the account's viewing notice, for this rental's "blank =
  // account setting" hints.
  const bookingCfg = await bookingCfgEarly;
  const accountLeadHours = (bookingCfg?.booking_lead_hours as number | null | undefined) ?? 0;
  const accountConfirms = bookingCfg?.booking_requires_confirmation === true;
  const accountOpenHouse = (bookingCfg as { allow_double_booking?: boolean } | null)?.allow_double_booking === true;
  // Detector inventory (S359): this unit's logged smoke/CO detectors + each one's
  // computed end-of-life date + status (against the org-local "today"). Shaped
  // here so the section component stays presentational. RLS scopes the read.
  const { data: detectorRows } = await detectorRowsEarly;
  const detectorToday = localDateString(
    requestNow(),
    org?.booking_timezone || "America/Toronto",
  );
  const detectorViews: DetectorView[] = ((detectorRows ?? []) as any[]).map((r) => {
    const input = {
      detector_type: r.detector_type as DetectorType,
      install_date: r.install_date ?? null,
      install_year: r.install_year ?? null,
      service_life_years: r.service_life_years ?? null,
    };
    const eolDate = computeEolDate(input);
    return {
      id: r.id,
      detector_type: r.detector_type as DetectorType,
      location: r.location ?? null,
      install_date: r.install_date ?? null,
      install_year: r.install_year ?? null,
      service_life_years: r.service_life_years ?? null,
      quantity: r.quantity ?? 1,
      notes: r.notes ?? null,
      battery_type: r.battery_type ?? null,
      battery_count: r.battery_count ?? null,
      eolDate,
      status: detectorStatus(eolDate, detectorToday),
    };
  });
  const detectorAttention = detectorViews.filter(
    (d) => d.status === "overdue" || d.status === "due_soon",
  ).length;

  // Major-equipment inventory (S361): this unit's logged water heaters / furnaces
  // + each one's computed end-of-life date + status (against the org-local
  // "today", using the per-type lead window). Shaped here so the section
  // component stays presentational. RLS scopes the read.
  const { data: seasonalStepRows } = await seasonalStepsEarly;
  const seasonalStepViews: SeasonalStepsView[] = ((seasonalStepRows ?? []) as Array<{
    event_key: string;
    steps: string | null;
    photo_document_ids: string[] | null;
  }>).map((r) => ({ eventKey: r.event_key, steps: r.steps, photoDocumentIds: r.photo_document_ids ?? [] }));
  const { data: equipmentRows } = await equipmentRowsEarly;
  const equipmentViews: EquipmentView[] = ((equipmentRows ?? []) as any[]).map((r) => {
    const input = {
      equipment_type: r.equipment_type as EquipmentType,
      install_date: r.install_date ?? null,
      install_year: r.install_year ?? null,
      service_life_years: r.service_life_years ?? null,
    };
    return {
      id: r.id,
      equipment_type: r.equipment_type as EquipmentType,
      location: r.location ?? null,
      install_date: r.install_date ?? null,
      install_year: r.install_year ?? null,
      service_life_years: r.service_life_years ?? null,
      quantity: r.quantity ?? 1,
      notes: r.notes ?? null,
      filter_size: r.filter_size ?? null,
      filter_count: r.filter_count ?? null,
      make: r.make ?? null,
      model: r.model ?? null,
      serial: r.serial ?? null,
      eolDate: computeEquipmentEol(input),
      status: equipmentStatusFor(input, detectorToday),
    };
  });
  const equipmentAttention = equipmentViews.filter(
    (d) => d.status === "overdue" || d.status === "due_soon",
  ).length;

  // Appliance inventory (S362): this unit's logged appliances + each one's
  // warranty-expiry date + status (against the org-local "today"). Shaped here so
  // the section stays presentational. RLS scopes the read. S389: recurring
  // consumables moved to their own child table (appliance_consumables) and are
  // attached below.
  const { data: applianceRows } = await applianceRowsEarly;
  const applianceViews: ApplianceView[] = ((applianceRows ?? []) as any[]).map((r) => {
    const input = {
      purchase_date: r.purchase_date ?? null,
      install_year: r.install_year ?? null,
      warranty_months: r.warranty_months ?? null,
    };
    return {
      id: r.id,
      appliance_type: r.appliance_type as ApplianceType,
      make: r.make ?? null,
      model: r.model ?? null,
      serial: r.serial ?? null,
      location: r.location ?? null,
      purchase_date: r.purchase_date ?? null,
      install_year: r.install_year ?? null,
      quantity: r.quantity ?? 1,
      warranty_months: r.warranty_months ?? null,
      notes: r.notes ?? null,
      warrantyExpiry: warrantyExpiryDate(input),
      warrantyStatus: warrantyStatusFor(input, detectorToday),
      consumables: [] as ConsumableView[],
      receipts: [] as ApplianceReceiptView[],
    };
  });

  // Consumables (S389): each appliance's recurring consumables live in the child
  // table (appliance_consumables, 0096). One query for all of this unit's
  // appliances; compute each row's next-due (falling back to the appliance's
  // purchase anchor) + status, then attach to its appliance view.
  if (applianceViews.length > 0) {
    const applianceById = new Map(applianceViews.map((a) => [a.id, a]));
    const { data: consumableRows } = await consumablesEarly;
    for (const c of (consumableRows ?? []) as any[]) {
      const appliance = applianceById.get(c.appliance_id);
      if (!appliance) continue;
      const fallbackAnchor = appliancePurchaseAnchor({
        purchase_date: appliance.purchase_date,
        install_year: appliance.install_year,
      });
      const cInput = {
        interval_months: c.interval_months ?? null,
        anchor_date: c.anchor_date ?? null,
      };
      appliance.consumables.push({
        id: c.id,
        label: c.label ?? "",
        interval_months: c.interval_months ?? null,
        anchor_date: c.anchor_date ?? null,
        notes: c.notes ?? null,
        due: consumableNextDue(cInput, fallbackAnchor),
        status: consumableStatusFor(cInput, fallbackAnchor, detectorToday),
      });
    }
  }

  // Receipts (S363): the purchase proof for each appliance lives in the document
  // vault (documents.appliance_id, 0083) — the private bucket, so each row needs a
  // short-lived SIGNED URL minted server-side. One query for all of this unit's
  // appliances, one batched signed-URL mint, then attach to each appliance view.
  if (applianceViews.length > 0) {
    const { data: receiptRows } = await receiptsEarly;
    const receipts = (receiptRows ?? []) as {
      id: string;
      appliance_id: string | null;
      title: string;
      mime_type: string;
      storage_path: string;
      created_at: string;
    }[];
    if (receipts.length > 0) {
      const signed = await createDocumentDownloadUrls(
        supabase,
        receipts.map((r) => r.storage_path),
      );
      const urlByPath = new Map<string, string | null>();
      if (signed.ok) {
        for (const u of signed.urls) urlByPath.set(u.path, u.signedUrl);
      }
      const byAppliance = new Map<string, ApplianceReceiptView[]>();
      for (const r of receipts) {
        if (!r.appliance_id) continue;
        const list = byAppliance.get(r.appliance_id) ?? [];
        list.push({
          id: r.id,
          title: r.title,
          mime_type: r.mime_type,
          signedUrl: urlByPath.get(r.storage_path) ?? null,
        });
        byAppliance.set(r.appliance_id, list);
      }
      for (const a of applianceViews) {
        a.receipts = byAppliance.get(a.id) ?? [];
      }
    }
  }

  let propertyDocuments: PropertyDocumentView[] = [];
  let stepPhotoOptions: StepPhotoOption[] = [];
  if (canManagePropertyDocuments) {
    const propertyDocRows = await propertyDocsEarly;
    stepPhotoOptions = propertyDocRows
      .filter((d) => isImageMime(d.mime_type))
      .map((d) => ({ id: d.id, title: d.title }));

    const workOrderIds = Array.from(
      new Set(
        propertyDocRows
          .map((d) => d.work_order_id)
          .filter((id): id is string => !!id),
      ),
    );
    const workOrderTitleById = new Map<string, string>();
    if (workOrderIds.length > 0) {
      const { data: workOrderRows } = await supabase
        .from("work_orders")
        .select("id, title")
        .eq("organization_id", propertyOrgId)
        .in("id", workOrderIds);
      for (const row of (workOrderRows ?? []) as {
        id: string;
        title: string | null;
      }[]) {
        workOrderTitleById.set(row.id, row.title ?? "Work order");
      }
    }

    const { data: shareRows } = await shareRowsEarly;
    const sharesByDoc = new Map<
      string,
      {
        id: string;
        token: string;
        status: "active" | "expired" | "revoked";
        expires_at: string | null;
      }[]
    >();
    const nowForShares = new Date();
    for (const r of (shareRows ?? []) as {
      id: string;
      document_id: string;
      token: string;
      expires_at: string | null;
      revoked_at: string | null;
    }[]) {
      const links = sharesByDoc.get(r.document_id) ?? [];
      links.push({
        id: r.id,
        token: r.token,
        status: shareLinkStatus(r, nowForShares),
        expires_at: r.expires_at,
      });
      sharesByDoc.set(r.document_id, links);
    }

    const docSigned = await createDocumentDownloadUrls(
      supabase,
      propertyDocRows.map((d) => d.storage_path),
    );
    const urlByPath = new Map<string, string | null>();
    if (docSigned.ok) {
      for (const u of docSigned.urls) urlByPath.set(u.path, u.signedUrl);
    }

    propertyDocuments = propertyDocRows.map((d) => ({
      id: d.id,
      title: d.title,
      doc_type: d.doc_type,
      size_bytes: d.size_bytes,
      created_at: d.created_at,
      signedUrl: urlByPath.get(d.storage_path) ?? null,
      workOrderTitle: d.work_order_id
        ? workOrderTitleById.get(d.work_order_id) ?? "Work order"
        : null,
      shareLinks: sharesByDoc.get(d.id) ?? [],
    }));
  }

  const applianceAttention = applianceViews.filter(
    (d) =>
      d.warrantyStatus === "overdue" ||
      d.warrantyStatus === "due_soon" ||
      d.consumables.some((c) => c.status === "overdue" || c.status === "due_soon"),
  ).length;

  // Standard-policy profile (0048 org defaults + 0049 per-building override):
  // resolve the building override AHEAD of the org default, then merge that UNDER
  // this unit's own values so the listing copy + per-portal fill sheets inherit
  // lease term / smoking / A/C type / on-site management without re-keying
  // (precedence: unit > building > org). The public /r page + syndication feed
  // apply the SAME merge server-side in get_public_listing / get_org_listing_feed.
  // `inheritedPolicy` records which fields came from the profile (vs the unit) so
  // the fill sheet labels them.
  // S808: one row mapper for every policy column (lib/policy-profile).
  const orgProfile: PolicyProfile | null = org ? policyProfileFromRow(org as unknown as Record<string, unknown>) : null;
  let buildingProfile: PolicyProfile | null = null;
  if (org && p.building_key) {
    const bp = await buildingPolicyEarly;
    buildingProfile = policyProfileFromRow(bp as Record<string, unknown> | null);
  }
  // Building-over-org resolved into a single profile (forward-compat path).
  const policyProfile: PolicyProfile | null =
    orgProfile || buildingProfile
      ? resolveBuildingProfile(buildingProfile, orgProfile)
      : null;
  const { features: effectiveFeatures, inherited: inheritedPolicy } =
    resolveEffectiveFeatures(
      {
        available_date: p.available_date,
        sqft: p.sqft,
        floor: p.floor,
        parking: p.parking,
        laundry: p.laundry,
        air_conditioning: p.air_conditioning,
        balcony: p.balcony,
        furnished: p.furnished,
        pet_friendly: p.pet_friendly,
        pets_cats: p.pets_cats,
        pets_dogs: p.pets_dogs,
        pets_dog_size: p.pets_dog_size,
        pets_notes: p.pets_notes,
        heat_included: p.heat_included,
        hydro_included: p.hydro_included,
        water_included: p.water_included,
        has_smart_lock: p.has_smart_lock,
        lease_term: p.lease_term,
        smoking: p.smoking,
        ac_type: p.ac_type,
        on_site_management: p.on_site_management,
        heating_type: p.heating_type,
        security_deposit_cents: p.security_deposit_cents,
        parking_type: p.parking_type,
        parking_count: p.parking_count,
        // S808 (0303).
        internet_included: p.internet_included,
        amenities: p.amenities,
        renovated_year: p.renovated_year,
        nearby: p.nearby,
        exposure: p.exposure,
        exposure_view: p.exposure_view,
        parking_fee_cents: p.parking_fee_cents,
        appliances: p.appliances,
        flooring: p.flooring,
        max_occupants: p.max_occupants,
      },
      policyProfile,
    );
  const inheritedPolicyFields = [...inheritedPolicy];

  // The per-rental photo allowance is plan-scoped (Premium gets more); the
  // upsell note drives the soft "more room on a higher plan" badge.
  const photoCap = photoCapForPlan(org?.plan ?? null);
  const storageUpsell = storageUpsellNote(org?.plan ?? null, photoRows.length);
  const trackedUrlByPortal =
    leadAttributionTrackedCopyEnabled() && linkIsLive
      ? (Object.fromEntries(
          COPY_PORTAL_KEYS.flatMap((portal): Array<[CopyPortalKey, string]> => {
            if (portal === "generic") return [];
            if (portal === "facebook") {
              // Marketplace renters usually retype the link, so keep Facebook copy on
              // the short bare URL. Slice A covers its referrer signal.
              return [];
            }
            if (!isPortalKey(portal)) return [];
            const id = reservableTrackerId(postRows, portal);
            return id ? [[portal, buildTrackedLink(publicUrl, id)]] : [];
          }),
        ) as Partial<Record<CopyPortalKey, string>>)
      : undefined;
  const copyTabs = buildAllListingCopy({
    businessName: org?.name ?? null,
    address: p.address,
    rentCents: p.rent_cents,
    beds: p.beds,
    baths: p.baths,
    description: p.description,
    publicUrl: linkIsLive ? publicUrl : null,
    trackedUrlByPortal,
    fallbackCta: promotionGuard?.copyFallbackCta,
    features: effectiveFeatures,
  }).map((c) => ({
    key: c.portal,
    label: copyPortalLabel(c.portal),
    title: c.title,
    body: c.body,
  }));
  // S724 (V251-29): the ad's facts for the approval box, from the same
  // effective values (unit, then building, then account) the robot posts.
  const adPreview = buildAdPreview({
    title: copyTabs.find((t) => t.key === "generic")?.title ?? null,
    rentCents: p.rent_cents,
    beds: p.beds,
    baths: p.baths,
    description: p.description,
    photoCount: photoRows.length,
    features: effectiveFeatures,
    viewing: {
      earliestDate: p.viewing_earliest_date,
      leadHours: p.viewing_lead_hours ?? accountLeadHours,
      confirms: p.viewing_requires_confirmation ?? accountConfirms,
    },
  });
  // S700i (stranger test 2): the ad wording card showed LinkedIn, WhatsApp and
  // Snapchat tabs although none of them can be posted to yet. Show only copy
  // for sites with a working path (plus the generic master copy). copyTabs
  // itself stays complete for the marketing kit and fill sheets.
  const plannedOnlyCopyKeys = new Set(
    DISTRIBUTION_CHANNELS.filter((ch) => ch.copyKey)
      .map((ch) => ch.copyKey as string)
      .filter((key) =>
        DISTRIBUTION_CHANNELS.filter((ch) => ch.copyKey === key).every(
          // Facebook Marketplace is "planned" as an integration but is a
          // working self-post site (selfPost), so its wording stays.
          (ch) => ch.integrationStatus === "planned" && !ch.selfPost,
        ),
      ),
  );
  const shownCopyTabs = copyTabs.filter((t) => !plannedOnlyCopyKeys.has(t.key));

  // --- S712: Facebook Marketplace kit (every org; its own team posts it) ----
  let marketplaceKit: MarketplaceKitData | null = null;
  const fbCopy = copyTabs.find((t) => t.key === "facebook");
  if (linkIsLive && fbCopy && org) {
    const { data: agentRows } = await agentRowsEarly;
    // S736: one facts builder for every kit page.
    const facts = marketplaceKitFacts(p);
    // S736 (review item 9): the phone half. A signed no-sign-in link to the
    // kit on the landlord's phone, shown as a code to scan, and the photo
    // links the phone saves through its share sheet.
    const phoneToken = signPhoneKitToken({ propertyId: p.id, orgId: org.id, nowMs: requestNow() }, phoneKitSecret());
    const phoneUrl = phoneToken
      ? `${process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com"}${marketplacePhoneKitPath(phoneToken)}`
      : null;
    const mkt = String(searchParams.mkt ?? "");
    marketplaceKit = {
      adText: fbCopy.body,
      facts,
      photosHref: `/dashboard/properties/${p.id}/marketplace-photos`,
      photoCount: photoRows.length,
      photoUrls: marketplaceKitPhotoUrls(
        photoRows.map((ph) => ph.url),
        process.env.NEXT_PUBLIC_SUPABASE_URL,
      ),
      phoneUrl,
      phoneQrSvg: phoneUrl ? await qrSvg(phoneUrl, { width: 132 }) : null,
      renterReply: buildRenterMessageReply({ publicUrl, phone: org.public_contact_phone ?? null, hasViewingTimes }),
      agents: marketplaceKitAgents(
        (agentRows ?? []) as { id: string; name: string | null; email: string | null; archived: boolean | null }[],
      ),
      sendNotice:
        mkt === "sent" || mkt === "notsent" || mkt === "noagent" || mkt === "pick" || mkt === "mailed" || mkt === "mailfail"
          ? mkt
          : null,
      // S735: what the Chrome helper fills into Marketplace's form, photos included.
      helperKit: buildMarketplaceHelperKit({
        propertyId: p.id,
        address: p.address,
        rentCents: p.rent_cents,
        beds: p.beds,
        baths: p.baths,
        sqft: p.sqft,
        unitType: p.unit_type,
        description: fbCopy.body,
        availableDate: p.available_date,
        laundry: p.laundry,
        parkingType: p.parking_type,
        parkingCount: p.parking_count,
        parkingText: p.parking,
        airConditioning: p.air_conditioning,
        acType: p.ac_type,
        heatingType: p.heating_type,
        photoUrls: photoRows.map((row) => row.url),
        publicUrl,
      }),
    };
  }
  // --- S868h: "Fill Kijiji for me" (no Posting add-on; the landlord posts) --
  // With the add-on the robot posts Kijiji and this kit is never built.
  let kijijiKit: KijijiKitData | null = null;
  const kijijiCopy = copyTabs.find((t) => t.key === "kijiji");
  if (linkIsLive && kijijiCopy && !robotPostingAccess.allowed) {
    const helperKit = buildKijijiHelperKit({
      propertyId: p.id,
      address: p.address,
      rentCents: p.rent_cents,
      beds: p.beds,
      baths: p.baths,
      title: kijijiCopy.title,
      description: kijijiCopy.body,
      features: effectiveFeatures,
      unitType: p.unit_type,
      forRentBy: p.for_rent_by,
      virtualTourUrl: p.virtual_tour_url,
      photoUrls: photoRows.map((row) => row.url),
      publicUrl,
      todayIso: new Date().toLocaleDateString("en-CA", { timeZone: org?.booking_timezone || DEFAULT_TIME_ZONE }),
    });
    kijijiKit = {
      helperKit,
      details: kijijiCopyDetails(helperKit),
      photosHref: `/dashboard/properties/${p.id}/marketplace-photos`,
      photoCount: photoRows.length,
    };
  }
  // --- S869f: copy kits for the sites a landlord posts on themselves -------
  // Only for an account without robot posting; with it nothing changes.
  // S875: an account with robot posting also gets the kit for a site the robot
  // no longer runs (Rentals.ca), and only that one, so it can post it itself.
  const siteKits: SiteCopyKit[] = (
    linkIsLive
      ? buildSiteCopyKits({
          propertyId: p.id,
          businessName: org?.name ?? null,
          address: p.address,
          rentCents: p.rent_cents,
          beds: p.beds,
          baths: p.baths,
          description: p.description,
          features: effectiveFeatures,
          publicUrl,
          posts: postRows,
          trackedLinks: leadAttributionTrackedCopyEnabled(),
          photoCount: photoRows.length,
        })
      : []
  ).filter((k) => !robotPostingAccess.allowed || ROBOT_RETIRED_CHANNELS.includes(k.key));
  // --- S872: "Fill Rentals.ca for me" / "Fill Zumper for me" (helper 1.4.0+) --
  // Same accounts as the copy kits. The helper fills the site's own form on the
  // landlord's account; the landlord picks the plan and presses Publish.
  if (siteKits.some((k) => k.key === "rentals_ca" || k.key === "zumper")) {
    const leadEmail = (org?.id ? await readIngestAddress(supabase, org.id) : null) || org?.public_contact_email || null;
    const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: org?.booking_timezone || DEFAULT_TIME_ZONE });
    for (const kit of siteKits) {
      if (kit.key !== "rentals_ca" && kit.key !== "zumper") continue;
      kit.helperKit = buildSiteHelperKit(kit.key, {
        propertyId: p.id,
        address: p.address,
        rentCents: p.rent_cents,
        beds: p.beds,
        baths: p.baths,
        title: kit.fields.find((x) => x.id === "title")?.value ?? "",
        description: kit.fields.find((x) => x.id === "description")?.value ?? "",
        features: effectiveFeatures,
        unitType: p.unit_type,
        photoUrls: photoRows.map((row) => row.url),
        todayIso,
        contactEmail: leadEmail,
        contactPhone: org?.public_contact_phone ?? null,
      });
    }
  }
  // --- S735: Realtor.ca through a partner agent (request, never a tile) ----
  // S747: hidden unless BROKERAGE_CARD_ENABLED=1 (Noam, 2026-11-03: keep the
  // brokerage out of view for now; no request was ever made).
  let brokerage: BrokerageRequestCardData | null = null;
  if (org && normalizedStatus !== "leased" && brokerageCardEnabled()) {
    const { data: brkRows } = await supabase
      .from("brokerage_requests")
      .select("created_at, contact_phone, contact_email, status")
      .eq("property_id", p.id)
      .eq("organization_id", org.id)
      .neq("status", "closed")
      .order("created_at", { ascending: false })
      .limit(1);
    const brkRow = ((brkRows ?? []) as { created_at: string; contact_phone: string | null; contact_email: string | null }[])[0] ?? null;
    const {
      data: { user: brkUser },
    } = await supabase.auth.getUser();
    const brk = String(searchParams.brk ?? "");
    brokerage = {
      route: brokerageRouteFor(p.address),
      existing: brkRow
        ? { createdAt: brkRow.created_at, contactPhone: brkRow.contact_phone, contactEmail: brkRow.contact_email }
        : null,
      contactPhone: org.public_contact_phone ?? null,
      contactEmail: brkUser?.email ?? org.public_contact_email ?? null,
      notice: brk === "sent" || brk === "contact" || brk === "email" || brk === "error" ? brk : null,
    };
  }
  // The channel copy is only as good as the description it's built from. Flag a
  // thin/empty one so the card can nudge the operator into the Description Helper
  // instead of shipping a field-summary ad.
  const descriptionThin = (p.description ?? "").trim().length < 40;

  // --- Marketing kit (S388, Tier A) ---------------------------------------
  // The paid promotion PACKAGE: bundle the per-channel copy + the public landing
  // link + a QR + a where-to-post checklist. Gated on listing_marketing (Growth+)
  // — the card renders a locked upsell for ungated plans, so we always build the
  // kit (cheap, pure) and let the entitlement decide what the card reveals.
  const marketingEnabled = canUseListingMarketing(org?.plan ?? null);
  // S807: a draft (often one Narayan added from his crew link) can fill its
  // empty facts from a sister unit in the same building (lib/sister-unit-fill).
  let sisterUnits: Array<{ id: string; address: string }> = [];
  if (p.status === "draft" && needsSisterFill(p as unknown as UnitFacts)) {
    const { data: sib } = await sisterRowsEarly;
    sisterUnits = ((sib ?? []) as Array<{ id: string; address: string | null }>)
      .filter((r) => sameBuilding(r.address, p.address))
      .map((r) => ({ id: r.id, address: r.address ?? "" }))
      .sort((a, b) => a.address.localeCompare(b.address, undefined, { numeric: true }));
  }

  // S807: the demand check replaces "Suggested market rent" (CMHC averages for
  // three areas only, read low for a vacant unit). It reads this rental's own
  // renters and booked viewings, so it works in every city (lib/demand-check).
  let demand: DemandCheck | null = null;
  if (p.status === "available") {
    const demandCounts = await demandCountsEarly;
    const [r14, r7, b14] = demandCounts;
    demand = demandCheck({
      daysLive: daysSince(p.available_since ?? null),
      renters14: r14.count ?? 0,
      renters7: r7.count ?? 0,
      booked14: b14.count ?? 0,
      // S831: an account that books each viewing itself has no open times on purpose.
      openTimes: viewingsByRequest ? null : availabilityOrg ? availabilityCount ?? 0 : null,
    });
  }

  // --- Waiting list (S457): this property's + any org-wide entries. RLS scopes
  // the read to the org; the entitlement gates the operator surface (the public
  // join still captures for ungated plans). matchingCount powers the notify CTA.
  const pastRenters = await pastRentersEarly;
  const pastRenterSender = await pastRenterSenderEarly;
  const waitlistEnabled = canUseWaitlist(org?.plan ?? null);
  const { data: waitlistRows } = await waitlistRowsEarly;
  const waitlistEntries = (waitlistRows ?? []) as (WaitlistEntryView & {
    property_id: string | null;
    last_notified_property_id: string | null;
  })[];
  const waitlistMatchingCount = waitlistEntries.filter((e) =>
    matchesVacancy(
      {
        status: e.status,
        property_id: e.property_id,
        beds_min: e.beds_min,
        max_rent_cents: e.max_rent_cents,
        move_in_by: e.move_in_by,
        last_notified_property_id: e.last_notified_property_id,
      },
      {
        id: p.id,
        status: p.status,
        beds: p.beds,
        rent_cents: p.rent_cents,
        available_date: p.available_date,
      },
    ),
  ).length;

  const marketingLandingUrl = linkIsLive ? publicUrl : null;
  const marketingKit = buildMarketingKit({
    businessName: org?.name ?? null,
    address: p.address,
    landingUrl: marketingLandingUrl,
    missingLinkText: promotionGuard?.missingLinkText,
    channels: copyTabs,
  });
  // The QR encodes the public landing link; skip generation when unentitled or
  // not Live (no link to encode). qrSvg never throws (returns null on failure).
  const marketingQrSvg =
    marketingEnabled && marketingLandingUrl
      ? await qrSvg(marketingLandingUrl)
      : null;
  const marketingQrFilename = qrFilename(p.address);
  // Slice A2: the same aggregator-feed status the rentals list shows, surfaced
  // in the kit so the landlord sees this rental is already syndicating (or why
  // not). Reuses feedSignal — one source of truth. Only when entitled.
  const feedSignalResult = feedSignal({
    status: p.status,
    rentCents: p.rent_cents,
    beds: p.beds,
    baths: typeof p.baths === "number" ? p.baths : null,
    address: p.address,
    description: p.description,
    photoCount: photoRows.length,
    availabilityWindowCount: 0,
  });
  const marketingFeedSignal = marketingEnabled ? feedSignalResult : null;
  // S712: ready is not sent. Only claim the feed when a partner can take it
  // (the same NETWORK_FEED_TOKEN gate the publish lane and feed route use).
  const marketingFeedLive = networkFeedLive();
  const marketingFeedStatus = marketingFeedSignal
    ? {
        inFeed: marketingFeedLive && marketingFeedSignal.ok,
        hint: marketingFeedLive
          ? marketingFeedSignal.hint
          : "No partner site takes our listings yet. Post it yourself for now.",
      }
    : null;
  // Feed status for the Distribute channel cards is shown regardless of the
  // marketing-kit entitlement, so a free-plan operator still learns WHY a Live
  // listing is (or isn't) in the aggregator feed (S447 Codex P3).
  const distributeFeedStatus = {
    inFeed: feedSignalResult.ok,
    hint: feedSignalResult.hint,
  };

  // Share-readiness checklist (QA Should-Fix #5): before the operator pastes
  // the public link onto Kijiji/Facebook, surface what's in place and what's
  // still missing. Shown for the states where you'd be prepping/sharing a unit
  // (Draft / Live / Paused); a retired (Off market) or Leased unit is past this.
  const showReadiness =
    p.status === "draft" || p.status === "available" || p.status === "paused";
  const readiness = buildShareReadiness({
    status: p.status,
    rentCents: p.rent_cents,
    beds: p.beds,
    baths: p.baths,
    address: p.address,
    photoCount: photoRows.length,
    availabilityWindowCount: availabilityCount ?? 0,
    replyToEmail: org?.reply_to_email ?? null,
    viewingsByRequest,
  });
  const publishPlanCap = listingCapForPlan(org?.plan);
  const [packedRentals, latestFillPack, fillPacksOn] = await fillPackEarly;
  const thisRentalPacked = packedRentals.has(p.id);
  let otherLiveListingCount = 0;
  if (!linkIsLive && publishPlanCap != null && !thisRentalPacked) {
    const { data: otherLive } = await otherLiveCountEarly;
    otherLiveListingCount = ((otherLive ?? []) as { id: string }[]).filter((r) => !packedRentals.has(r.id)).length;
  }
  const readinessBlockerLabels = (opts?: { includeLive?: boolean }) =>
    readiness.checks
      .filter((check) => check.required && !check.ok)
      .filter((check) => opts?.includeLive || check.key !== "live")
      .map((check) => {
        if (check.key === "live") return "Set the Vacantless public page Live.";
        if (check.key === "address") return "Add the rental address.";
        if (check.key === "rent") return "Set the monthly rent.";
        if (check.key === "beds_baths") return "Add beds and baths.";
        return check.hint;
      });
  const canPublishFromStatus =
    normalizedStatus === "draft" ||
    normalizedStatus === "paused" ||
    normalizedStatus === "off_market";
  const publicPageBlockers = readinessBlockerLabels({ includeLive: false });
  if (!linkIsLive && !canPublishFromStatus) {
    publicPageBlockers.unshift(
      normalizedStatus === "leased"
        ? "Leased rentals must be explicitly relisted before publishing."
        : "This rental cannot be published from its current status.",
    );
  }
  const freeCapFull = !linkIsLive && publishPlanCap != null && otherLiveListingCount >= publishPlanCap;
  if (freeCapFull) {
    publicPageBlockers.push(
      freeCapLine(),
    );
  }

  // Fold the per-channel copy + the where-posted tracker + share-readiness into
  // one channel-card model. Pure lib (lib/distribution-channels) decides the
  // status; here we just gather the inputs it needs. No new tables/actions.
  const distributeToday = detectorToday; // org-tz "today", already computed above
  // Listing-level, channel-agnostic blockers surfaced on every card. "live" is
  // injected by computeChannelStatus itself; viewing_times + reply_to are soft
  // recommendations, not per-channel blockers.
  const channelBlockers: string[] = [];
  for (const c of readiness.checks) {
    if (c.ok || c.key === "live") continue;
    if (c.key === "photos") channelBlockers.push("Add at least one photo");
    else if (c.key === "rent") channelBlockers.push("Set the monthly rent");
    else if (c.key === "beds_baths") channelBlockers.push("Add beds and baths");
    else if (c.key === "address") channelBlockers.push("Add the address");
  }
  // Reserved-but-unposted trackers (distribution hardening #2): a co-pilot
  // reservation is a draft listing_posts row with no url, referenced by a run
  // item. Hide those from the where-posted tracker (the ready ?p= link shows in
  // the co-pilot panel instead); a manually-created url-less draft that no run
  // item references still shows.
  // S681: the SAME rule now decides hardDeletable in properties/actions.ts and
  // the Delete control on the list page. Keep all three on
  // lib/listing-post-reservations so they can never drift again.
  const reservedPlumbingPostIds = await reservedPostIdsEarly;
  const postsByPortal = new Map<PortalKey, ListingPostRow[]>();
  for (const post of postRows) {
    if (reservedPlumbingPostIds.has(post.id)) continue;
    const arr = postsByPortal.get(post.portal) ?? [];
    arr.push(post);
    postsByPortal.set(post.portal, arr);
  }
  const toDistributePost = (post: ListingPostRow): DistributePostRow => ({
    id: post.id,
    status: post.status,
    label: post.label,
    url: post.url,
    posted_on: post.posted_on,
    notes: post.notes,
    trackedUrl: linkIsLive ? buildTrackedLink(publicUrl, post.id) : null,
    inquiryCount: postCounts.get(post.id) ?? 0,
  });
  const copyByKey = new Map(copyTabs.map((t) => [t.key, t]));
  // Org-level feed-partner accounts (Slice 3), keyed by channel.
  const { data: partnerRows } = await partnerRowsEarly;
  const partnerByChannel = new Map<string, PartnerAccountView>();
  for (const row of (partnerRows ?? []) as Array<{
    channel: string;
    status: string;
    feed_url: string | null;
    partner_contact: string | null;
    submitted_on: string | null;
    accepted_on: string | null;
    last_checked_on: string | null;
    notes: string | null;
  }>) {
    partnerByChannel.set(row.channel, {
      status: normalizePartnerStatus(row.status),
      feedUrl: row.feed_url,
      partnerContact: row.partner_contact,
      submittedOn: row.submitted_on,
      acceptedOn: row.accepted_on,
      lastCheckedOn: row.last_checked_on,
      notes: row.notes,
    });
  }
  // S480: org channel-account setup rows. Readiness hydrates from these first,
  // then falls back to the existing feed-partner accounts (0106) so a channel is
  // "ready" if its partner route is already accepted, even before a new channel
  // account is recorded.
  const { data: channelAccountRows } = await channelAccountRowsEarly;
  const channelAccountByKey = new Map<
    string,
    {
      status: string;
      feedUrl: string | null;
      externalAccountLabel: string | null;
      transport: string | null;
      capabilities: Record<string, unknown>;
      automationAuthorized: boolean;
      autoSubmitAllowed: boolean;
      spendAuthorized: boolean;
      spendMaxCents: number | null;
      spendRevokedAt: string | null;
    }
  >();
  for (const row of (channelAccountRows ?? []) as Array<{
    channel: string;
    account_status: string;
    feed_url: string | null;
    external_account_label: string | null;
    transport: string | null;
    capabilities: Record<string, unknown> | null;
    automation_authorized: boolean | null;
    auto_submit_allowed: boolean | null;
    spend_authorized: boolean | null;
    spend_max_cents: number | null;
    spend_revoked_at: string | null;
  }>) {
    channelAccountByKey.set(row.channel, {
      status: row.account_status,
      feedUrl: row.feed_url,
      externalAccountLabel: row.external_account_label,
      transport: row.transport,
      capabilities: row.capabilities ?? {},
      automationAuthorized: row.automation_authorized === true,
      autoSubmitAllowed: row.auto_submit_allowed === true,
      spendAuthorized: row.spend_authorized === true,
      spendMaxCents: row.spend_max_cents,
      spendRevokedAt: row.spend_revoked_at,
    });
  }
  const instantPublishDestinations = authorizedInstantPublishDestinations({
    organizationId: propertyOrgId,
    accountRows: (channelAccountRows ?? []) as Array<{
      channel: string | null;
      account_status: string | null;
      automation_authorized: boolean | null;
    }>,
  });
  const facebookPageEnabled =
    facebookOAuthConfigured() && fbPageChannelEnabled();
  // S702i: read on its own so the page still loads before migration 0233.
  let pageWeeklyPostsOn = false;
  if (org?.id) {
    const { data: pw, error: pwErr } = await weeklyPostsEarly;
    pageWeeklyPostsOn =
      !pwErr && (pw as { page_weekly_posts?: boolean } | null)?.page_weekly_posts === true;
  }
  const instagramGraphEnabled =
    facebookPageEnabled && igChannelEnabledForOrg(propertyOrgId);
  const accountStatusForChannel = (key: string): ChannelAccountStatus | null => {
    const acct = channelAccountByKey.get(key);
    if (acct) return acct.status as ChannelAccountStatus;
    const partner = partnerByChannel.get(key);
    // partner status values (not_started/submitted/accepted/rejected/paused) are
    // a subset of the channel-account statuses.
    return partner ? (partner.status as ChannelAccountStatus) : null;
  };
  const distributeChannelCards: DistributeChannelCard[] =
    DISTRIBUTION_CHANNELS.map((channel) => {
      const rawPosts = postsByPortal.get(channel.key) ?? [];
      const posts = rawPosts.map(toDistributePost);
      const status = computeChannelStatus({
        linkIsLive,
        blockers: channelBlockers,
        // S702f/g: a blank posted date ages from the day the ad was saved,
        // the same rule the daily snapshot uses.
        posts: posts.map((p, i) => ({
          status: p.status,
          url: p.url,
          posted_on:
            p.posted_on ??
            (rawPosts[i]?.created_at ? rawPosts[i].created_at.slice(0, 10) : null),
          inquiryCount: p.inquiryCount,
        })),
        today: distributeToday,
        // S699: each site's own refresh window.
        channel: channel.key,
      });
      const copyTab = channel.copyKey ? copyByKey.get(channel.copyKey) : null;
      return {
        channel,
        status,
        copy: copyTab ? { title: copyTab.title, body: copyTab.body } : null,
        feed: channel.feedEligible
          ? { inFeed: distributeFeedStatus.inFeed, hint: distributeFeedStatus.hint }
          : null,
        partner: channel.feedEligible
          ? partnerByChannel.get(channel.key) ?? null
          : null,
        facebookPage:
          channel.key === "facebook_feed"
            ? {
                enabled: facebookPageEnabled,
                accountStatus:
                  (channelAccountByKey.get(channel.key)?.status as ChannelAccountStatus | undefined) ??
                  null,
                pageName: channelAccountByKey.get(channel.key)?.externalAccountLabel ?? null,
                automationAuthorized:
                  channelAccountByKey.get(channel.key)?.automationAuthorized ??
                  false,
              }
            : null,
        instagramAccount:
          channel.key === "instagram"
            ? {
                enabled: instagramGraphEnabled,
                accountStatus:
                  (channelAccountByKey.get(channel.key)?.status as ChannelAccountStatus | undefined) ??
                  null,
                automationAuthorized:
                  channelAccountByKey.get(channel.key)?.automationAuthorized === true,
                label: channelAccountByKey.get(channel.key)?.externalAccountLabel ?? null,
                pageName:
                  typeof channelAccountByKey.get(channel.key)?.capabilities.page_name === "string"
                    ? (channelAccountByKey.get(channel.key)?.capabilities.page_name as string)
                    : null,
                hasLinkedBusinessAccount:
                  channelAccountByKey.get(channel.key)?.capabilities.linked_ig_business_account !==
                  false,
              }
            : null,
        // S702w: our worker posts these on the landlord's own account once
        // the org has authorized it, whatever account_status reads.
        robotReady:
          robotRunsChannel(channel.key) && // S875: not Rentals.ca
          channelAccountByKey.get(channel.key)?.automationAuthorized === true,
        posts,
      };
    });
  const distributeOtherPosts = (postsByPortal.get("other") ?? []).map(
    toDistributePost,
  );
  // SHOW_ONLY_PROVEN_CHANNELS (S696). Dark by default. When on, the publish
  // surface lists only channels that have placed an ad for a customer; when off
  // or unmeasurable it is null and every channel renders as before. Display
  // only: distributeChannelCards itself is untouched, so posting, connecting
  // and the proof grid all keep working for every channel.
  // S702v: Marketplace is listed only for orgs that post it by hand today.
  // S704: Rentals.ca was hidden here too; S717 shows it to every org (home runner).
  const shownChannelKeysBeforeSkip = withoutHiddenChannels(
    showOnlyProvenChannelsEnabled() ? await loadShownChannelKeys(distributeToday) : null,
    distributeChannelCards.map((card) => card.channel.key as string),
    org?.id,
  );
  // S770 (REVIEW-S770 section 3 item 3): the landlord said they have no
  // Facebook Page, so its row leaves this rental's site list too. A connected
  // Page wins over the stamp, as on the sites page.
  const facebookPageSkipped =
    Boolean(org?.facebook_page_skipped_at) &&
    channelAccountByKey.get("facebook_feed")?.status !== "connected";
  const shownChannelKeys = facebookPageSkipped
    ? (shownChannelKeysBeforeSkip ?? distributeChannelCards.map((card) => card.channel.key as string)).filter(
        (k) => k !== "facebook_feed",
      )
    : shownChannelKeysBeforeSkip;
  // Slice 1 (S488): fold the where-posted grid's per-channel status into the
  // command center so a run row shows ONE merged status. computeChannelStatus
  // already derives needs_refresh (a live ad gone stale/expired) and problem (a
  // row marked live with no ad URL) from listing_posts; expose them by channel
  // key for the run items below. Pure data-shaping — no schema change.
  const channelStatusValueByKey = new Map(
    distributeChannelCards.map(
      (c) => [c.channel.key as string, c.status.value] as const,
    ),
  );

  // --- One-click publish run (S467, built on S412 run primitives) ----------
  const networkFeedEnabled = Boolean(process.env.NETWORK_FEED_TOKEN?.trim());
  const publishChannelMetas = publishChannelChoices({
    includeNetworkFeed: networkFeedEnabled,
  });
  const defaultLaunchPortalChannels = publishChannelMetas
    .filter((meta) => meta.defaultSelected)
    .map((meta) => meta.key)
    .filter(isPortalRequirementChannelKey);
  const { data: activeRunRow } = await activeRunRowEarly;
  const activeRun = activeRunRow ? { id: activeRunRow.id as string } : null;
  type RunItemRow = {
    id: string;
    channel: string;
    status: RunItemStatus;
    publish_status: string | null;
    mode: string | null;
    blockers: unknown;
    external_url: string | null;
    notes: string | null;
    listing_post_id: string | null;
    operator_action_url: string | null;
    error_message: string | null;
    error_code: string | null;
    audit_message: string | null;
    transport: string | null;
    verification_status: string | null;
    proof_url: string | null;
    concierge_requested_at: string | null;
    operator_submit_approved_at: string | null;
    stale_after: string | null;
    external_expires_at: string | null;
    last_verified_at: string | null;
    attempt_count?: number | null;
    next_retry_at?: string | null;
  };
  let runItemRows: RunItemRow[] = [];
  if (activeRun) {
    const { data: ri } = await runItemsEarly;
    runItemRows = (ri ?? []) as RunItemRow[];
  }
  // S786c: one line under each live site: its renters, days left, last seen live.
  // S786d: a live ad can sit on an older run, so read each site's latest live record on any run for this rental.
  const { data: liveFactData } = await liveFactsEarly;
  // S787: an old ad can stay "live" in a record the checker has since marked stale (expired). Prefer a record verified live.
  type LiveFact = { external_expires_at: string | null; last_verified_at: string | null; verification_status: string | null };
  const liveFactByChannel = new Map<string, LiveFact>();
  for (const r of (liveFactData ?? []) as (LiveFact & { channel: string })[]) {
    const have = liveFactByChannel.get(r.channel);
    if (!have || (have.verification_status !== "verified_live" && r.verification_status === "verified_live")) {
      liveFactByChannel.set(r.channel, r);
    }
  }
  const siteFactsNow = new Date();
  const liveChannels = new Set<string>([
    ...postRows.filter((r) => r.status === "live").map((r) => String(r.portal)),
    ...runItemRows.filter((r) => r.publish_status === "live").map((r) => r.channel),
  ]);
  const siteFacts: Record<string, string> = {};
  for (const ch of liveChannels) {
    const live = liveFactByChannel.get(ch) ?? runItemRows.find((r) => r.channel === ch && r.publish_status === "live") ?? null;
    const { renters, booked } = siteRenters(renterSources.rows, ch);
    const line = siteRowFacts({
      renters,
      booked,
      expiresAt: live?.external_expires_at ?? null,
      verifiedAt: live?.verification_status === "verified_live" ? live.last_verified_at : null,
      now: siteFactsNow,
    });
    if (line) siteFacts[ch] = line;
  }
  const { data: autoAcctRows } = await autoAcctRowsEarly;
  const autopilotChannels = new Set(
    ((autoAcctRows ?? []) as { channel: string }[]).map((r) => r.channel),
  );
  const channelLabelByKey = new Map<string, string>(
    DISTRIBUTION_CHANNELS.map((c) => [c.key, c.label]),
  );
  channelLabelByKey.set("other", "Other");
  const blockersFromRow = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  const conciergeEnabled = hasEntitlement(org?.plan, "listing_marketing");
  const conciergeDeskEnabled =
    conciergeEnabled && process.env.CONCIERGE_DESK_ENABLED === "true";
  let conciergeOverrideCap: number | null = null;
  let conciergePackQuantity = 0;
  if (conciergeDeskEnabled) {
    const { data: conciergeOrg } = await supabase
      .from("organizations")
      .select("concierge_leaseup_cap_override")
      .eq("id", propertyOrgId)
      .maybeSingle();
    conciergeOverrideCap =
      (
        conciergeOrg as
          | { concierge_leaseup_cap_override?: number | null }
          | null
      )?.concierge_leaseup_cap_override ?? null;
    const period = new Date(nowMs).toISOString().slice(0, 7);
    const { data: packRows } = await supabase
      .from("concierge_pack_purchases")
      .select("quantity")
      .eq("organization_id", propertyOrgId)
      .eq("period", period);
    conciergePackQuantity = (
      (packRows ?? []) as { quantity: number | null }[]
    ).reduce(
      (sum, row) => sum + Math.max(0, Math.floor(row.quantity ?? 0)),
      0,
    );
  }
  const conciergeUsage = {
    used: 0,
    included: conciergeMonthlyCap(org?.plan, {
      overrideCap: conciergeOverrideCap,
      packs: conciergePackQuantity,
    }),
  };
  if (conciergeDeskEnabled) {
    const { startIso, endIso } = currentUtcMonthWindow(new Date(nowMs));
    const { data: conciergeRows, error: conciergeRowsError } = await supabase
      .from("distribution_run_items")
      .select("run_id")
      .eq("organization_id", propertyOrgId)
      .gte("concierge_requested_at", startIso)
      .lt("concierge_requested_at", endIso);
    const runIds = Array.from(
      new Set(
        ((conciergeRows ?? []) as { run_id: string | null }[])
          .map((row) => row.run_id)
          .filter((runId): runId is string => Boolean(runId)),
      ),
    );
    if (!conciergeRowsError && runIds.length > 0) {
      const { data: runRows, error: runRowsError } = await supabase
        .from("distribution_runs")
        .select("property_id")
        .eq("organization_id", propertyOrgId)
        .in("id", runIds);
      if (!runRowsError) {
        conciergeUsage.used = conciergeUsedLeaseUps(
          ((runRows ?? []) as { property_id: string | null }[]).map((row) => ({
            propertyId: row.property_id,
          })),
        );
      }
    }
  }
  const lifecycleNowISO = new Date(nowMs).toISOString();
  const runItems: RunItemView[] = runItemRows.map((r) => {
    const publishKey = normalizePublishChannel(r.channel);
    const meta = publishKey ? publishChannelMeta(publishKey) : null;
    const contract = publishKey ? distributionChannelContract(publishKey) : null;
    const channelAccount = channelAccountByKey.get(r.channel) ?? null;
    const publishStatus = normalizePublishStatus(
      r.publish_status ?? publishStatusFromLegacyStatus(r.status),
    );
    const mode = normalizePublishMode(r.mode ?? meta?.mode);
    const channelLabel = meta?.label ?? channelLabelByKey.get(r.channel) ?? r.channel;
    const liveWithoutUrl = channelStatusValueByKey.get(r.channel) === "problem";
    // S699: for an outside rental site the freshness sweep never opens the
    // site (it only re-applies the age rule), so its saved "stale" flag could
    // disagree with the channel card ("4 ads live" next to "4 need refresh").
    // The card's status (per-site rule + the live check) is the one source.
    const portalChannel = isPortalKey(r.channel);
    const freshnessVerificationStatus = portalChannel ? null : r.verification_status;
    const freshnessStaleAfter = portalChannel ? null : r.stale_after;
    const staleRefresh = runItemHasFreshnessState({
      verificationStatus: freshnessVerificationStatus,
      staleAfter: freshnessStaleAfter,
    })
      ? runItemNeedsRefresh({
          verificationStatus: freshnessVerificationStatus,
          staleAfter: freshnessStaleAfter,
          nowISO: lifecycleNowISO,
        })
      : channelStatusValueByKey.get(r.channel) === "needs_refresh";
    const lifecycleAttention = distributionLifecycleAttention({
      channel: r.channel,
      channelLabel,
      propertyStatus: normalizedStatus,
      publishStatus,
      transport: r.transport,
      verificationStatus: freshnessVerificationStatus,
      staleAfter: freshnessStaleAfter,
      externalExpiresAt: r.external_expires_at,
      externalUrl: r.external_url,
      proofUrl: r.proof_url,
      liveWithoutUrl,
      nowISO: lifecycleNowISO,
    });
    return {
      id: r.id,
      channel: r.channel,
      channelLabel,
      status: r.status,
      publishStatus,
      statusLabel: publishStatusLabel(publishStatus),
      statusTone: publishStatusTone(publishStatus),
      mode,
      modeLabel: contract
        ? distributionExecutionLabel(contract.executionKind)
        : publishModeLabel(mode),
      blockers: blockersFromRow(r.blockers),
      operatorActionUrl: r.operator_action_url,
      auditMessage: r.audit_message,
      errorMessage: r.error_message,
      errorCode: r.error_code,
      externalUrl: r.external_url,
      trackedUrl:
        linkIsLive && r.listing_post_id
          ? buildTrackedLink(publicUrl, r.listing_post_id)
          : null,
      notes: r.notes,
      transport: r.transport,
      verificationStatus: r.verification_status,
      proofUrl: r.proof_url,
      conciergeRequestedAt: r.concierge_requested_at,
      lifecycleAttention,
      keepLiveAction: contract
        ? resolveDistributionKeepLiveAction({
            contract,
            account: {
              accountStatus: accountStatusForChannel(publishKey ?? r.channel),
              automationAuthorized:
                channelAccount?.automationAuthorized === true,
              autoSubmitAllowed: channelAccount?.autoSubmitAllowed === true,
              spendAuthorized: channelAccount?.spendAuthorized === true,
              spendMaxCents: channelAccount?.spendMaxCents ?? null,
              spendRevokedAt: channelAccount?.spendRevokedAt ?? null,
              feedAccepted: Boolean(channelAccount?.feedUrl),
            },
            attention: lifecycleAttention,
          })
        : null,
      steps: buildRunSteps(r.channel),
      // S754: a robot site is sold by the Posting add-on on any plan (S734),
      // so a Free account with Posting sees "Post it for me" too.
      canConcierge:
        (conciergeEnabled || (robotRunsChannel(r.channel) && robotPostingAccess.allowed)) &&
        canRequestConcierge(publishStatus, mode),
      canAutopilot:
        r.transport !== "takedown" &&
        autopilotChannels.has(r.channel) &&
        publishStatus === "needs_operator",
      autopilotApproved: r.operator_submit_approved_at != null,
      canRelistRadarAutoRefresh:
        r.channel === "kijiji" &&
        channelAccount?.status === "connected" &&
        channelAccount.automationAuthorized === true,
      relistRadarAutoRefreshOn: channelAccount?.autoSubmitAllowed === true,
      // S543: explicit item freshness state wins; only older rows without it
      // fall back to the where-posted tracker's coarse posted_on age.
      staleRefresh,
      liveWithoutUrl,
    };
  });
  // Distribution Lane B: the RECO referral firewall. Realtor.ca's "dispatch a
  // network agent" option stays dark until a RECO referral agreement + partner
  // brokerage are in place. Mirrors the REFERRALS_ENABLED "1" idiom.
  const launchRun: LaunchRunData = {
    items: runItems,
    conciergeDeskEnabled,
    conciergeUsage,
  };
  const syndicationBlockerSummary = buildSyndicationBlockerSummary({
    channelCards: distributeChannelCards.filter(
      (card) => !isHiddenForOrg(card.channel.key, org?.id),
    ),
    runItems: runItems.filter((item) => !isHiddenForOrg(item.channel, org?.id)),
    accountStatuses: new Map(
      distributeChannelCards.map((card) => [
        card.channel.key,
        accountStatusForChannel(card.channel.key),
      ]),
    ),
  });
  // S770 (REVIEW-S770 section 3 item 2): the renew that used to live only
  // under More. Computed once here; the Marketplace row and the header read it.
  const keepFreshRowList = keepFreshRows(
    distributeChannelCards.map((c) => ({
      key: c.channel.key,
      label: c.channel.label,
      status: c.status.value,
      lastPostedOn: c.status.lastPostedOn,
      liveUrl: c.status.liveUrl,
    })),
    {
      today: distributeToday,
      // S875: Rentals.ca left the robot; the landlord renews (Renew on Rentals.ca).
      rentalsRobotRenews: false,
    },
  );
  const renewDueKeys = keepFreshRowList.filter((r) => r.renew).map((r) => r.key);
  const distributeRunNotice: DistributeRunNotice | null =
    // S713: a robot site was asked for without the Posting add-on.
    (searchParams.run === "postingaddon" || searchParams.dist === "posting_addon"
      ? {
          tone: "warning",
          title: POSTING_ADDON_NOTE,
          // S868f: name Billing only while Posting is on sale.
          body: POSTING_ADDON_ON_SALE
            ? "We post to Kijiji, Rentals.ca and Zumper for you. Add it on the Billing page."
            : "Put your booking link in your Kijiji, Rentals.ca and Zumper ads.",
        }
      : searchParams.dist === "channel_auto_on"
      ? {
          tone: "success",
          title: "Auto-posting authorized.",
          body:
            "This account gets a post when you post this listing and approve the sites.",
        }
      : searchParams.dist === "channel_auto_off"
        ? {
            tone: "info",
            title: "Auto-posting turned off.",
            body:
              "The account stays connected. Vacantless will not post there for you.",
          }
        : searchParams.dist === "channel_auto_connectfirst"
          ? {
              tone: "warning",
              title: "Connect the account first.",
              body:
                "Auto-posting can only be authorized after the Facebook Page or Instagram account is connected.",
            }
          : searchParams.dist === "channel_auto_badchannel"
            ? {
                tone: "warning",
                title: "This site cannot be auto-posted.",
                body:
                  "Only Facebook Page feed and Instagram can use this authorization.",
              }
            : searchParams.dist === "channel_auto_error"
              ? {
                  tone: "danger",
                  title: "Auto-posting was not saved.",
                  body: "Refresh the site row and try the authorization again.",
                }
              : searchParams.dist === "autopilot_spend_auth"
                ? {
                    tone: "warning",
                    title: "Spend authorization needed.",
                    body:
                      "Set a standing limit for site fees in Settings. Then approve this prepared post again.",
                  }
              : searchParams.dist === "autopilot_spend_cap"
                ? {
                    tone: "warning",
                    title: "Over your fee limit.",
                    body:
                      "This post would go over a fee limit you set. The post shows the limit. Raise it in Settings, then approve again.",
                  }
              : searchParams.dist === "slot_switch_queued"
                ? {
                    tone: "success",
                    title: "Switching that ad off.",
                    body:
                      "We take the chosen ad off Rentals.ca, then post this one in its place.",
                  }
              : searchParams.dist === "slot_switch_failed"
                ? {
                    tone: "danger",
                    title: "Could not switch that ad off.",
                    body:
                      "Check that Rentals.ca is still signed in, then try again.",
                  }
              : searchParams.dist === "slot_done_by_hand"
                ? {
                    tone: "success",
                    title: "Thanks. Posting this one now.",
                    body:
                      "We marked the other ad as off Rentals.ca. The robot now posts this one in its place. This page updates by itself.",
                  }
              : searchParams.dist === "paid_noted"
                ? {
                    tone: "success",
                    title: "Thanks. Saving the link from Kijiji.",
                    body:
                      "We are reading your Kijiji ads for the new one. It usually takes a few minutes. This page updates by itself.",
                  }
              : searchParams.dist === "paid_stale"
                ? {
                    tone: "warning",
                    title: "That ad is not waiting for payment any more.",
                    body: "Look at the site's row below for where it is now.",
                  }
              : searchParams.dist === "slot_switch_stale"
                ? {
                    tone: "warning",
                    title: "That choice is out of date.",
                    body: "The ads changed since this page loaded. Look at the list again and pick one.",
                  }
              : searchParams.dist === "already_posted"
                ? {
                    tone: "warning",
                    title: "Already posted, awaiting confirmation.",
                    body:
                      "An ad from a previous submit is already live for this listing. Confirm it or take it down before submitting again.",
                  }
              : searchParams.dist === "radar_auto_on"
      ? {
          tone: "success",
          title: "Hands-off refreshes are on.",
          body:
            "Kijiji refreshes can run on the free path. Paid sites still need your approval.",
        }
      : searchParams.dist === "radar_auto_off"
        ? {
            tone: "info",
            title: "Hands-off refreshes are off.",
            body:
              "Keep live reminders will email before the next free Kijiji refresh cycle.",
          }
        : searchParams.dist === "radar_setup"
          ? {
              tone: "warning",
              title: "Kijiji needs setup first.",
              body:
                "Connect and authorize the Kijiji worker account before turning on hands-off refreshes.",
            }
          : searchParams.dist === "radar_toggle_error"
            ? {
                tone: "danger",
                title: "Refresh setting was not saved.",
                body: "Try again from the Kijiji site row.",
              }
            : searchParams.dist === "radar_badchannel"
              ? {
                  tone: "warning",
                  title: "Hands-off refresh is free Kijiji only.",
                  body:
                    "Paid portals and unsupported sites still use the normal approval flow.",
                }
              : searchParams.dist === "takedown_removed"
      ? {
          tone: "success",
          title: "Ad removal recorded.",
          body:
            "The external ad is marked removed in Vacantless and the take-down task is closed.",
        }
      : searchParams.dist === "takedown_failed"
        ? {
            tone: "danger",
            title: "Ad removal was not recorded.",
            body:
              "Refresh the checklist and confirm this is still an open take-down task before trying again.",
          }
        : searchParams.run === "concierge"
      ? {
          tone: "success",
          title: "We'll post this for you.",
          body:
            "Vacantless posts this site for you and updates this page when it is done.",
        }
      : searchParams.run === "conciergeupgrade"
        ? {
            tone: "warning",
            title: "Done-for-you posting comes with Landlord and up.",
            body:
              "Pick Starter or above on Billing to hand posting to our desk.",
          }
        : searchParams.run === "conciergeineligible"
          ? {
              tone: "warning",
              title: "This site is not ready for the desk.",
              body:
                "Choose an eligible manual site before handing it to Vacantless.",
            }
          : searchParams.run === "conciergeatcap"
            ? {
                tone: "info",
                title: "Included desk capacity used.",
                body: `You've used all ${conciergeUsage.used} of ${conciergeUsage.included} included done-for-you lease-ups this month. Expanded capacity is coming soon.`,
                showConciergeActions: conciergeDeskEnabled,
              }
            : searchParams.run === "packsuccess"
              ? {
                  tone: "success",
                  title: "Pack checkout complete.",
                  body:
                    "Your extra done-for-you lease-ups are being added. Refresh if the balance has not updated yet.",
                }
              : searchParams.run === "packcancel"
                ? {
                    tone: "warning",
                    title: "Pack checkout canceled.",
                    body: "No charge was made.",
                  }
                : searchParams.runerr === "packdisabled"
                  ? {
                      tone: "warning",
                      title: "Desk capacity is not live yet.",
                      body:
                        "Concierge pack checkout will appear when the desk is enabled.",
                    }
                  : searchParams.runerr === "packcheckout"
                    ? {
                        tone: "danger",
                        title: "Pack checkout failed.",
                        body:
                          "Something went wrong starting checkout - try again.",
                      }
                    : searchParams.runerr === "claimfailed"
                      ? {
                          tone: "danger",
                          title: "Desk handoff failed.",
                          body:
                            "Something went wrong asking us to post this. Try again.",
                        }
                      : null);
  const replyInputs: ReplyInputs = {
    address: p.address,
    bookingUrl: linkIsLive ? publicUrl : null,
    rentLabel: formatRentLabel(p.rent_cents),
  };
  const getOnlineBasics: GetOnlineBasics = {
    address: p.address,
    addressDisplayMode: p.address_display_mode,
    rentCents: p.rent_cents,
    beds: p.beds,
    baths: p.baths,
    parking: p.parking,
    description: p.description,
    showingInstructions: p.showing_instructions,
    showingArrivalPhone: p.showing_arrival_phone,
    status: p.status,
    availableDate: p.available_date,
    virtualTourUrl: p.virtual_tour_url,
    sqft: p.sqft,
    floor: p.floor,
    unitType: p.unit_type,
    forRentBy: p.for_rent_by,
    structureType: p.structure_type,
    laundry: p.laundry,
    airConditioning: p.air_conditioning,
    balcony: p.balcony,
    furnished: p.furnished,
    petsCats: p.pets_cats,
    petsDogs: p.pets_dogs,
    petsDogSize: p.pets_dog_size,
    petsNotes: p.pets_notes,
    heatIncluded: p.heat_included,
    hydroIncluded: p.hydro_included,
    waterIncluded: p.water_included,
    hasSmartLock: p.has_smart_lock,
    photosReady: p.photos_ready,
    leaseTerm: p.lease_term,
    smoking: p.smoking,
    acType: p.ac_type,
    onSiteManagement: p.on_site_management,
  };
  const listingPacketFacts: ListingPacketFieldFacts = {
    title: packetHasText(p.address) || packetHasText(p.description),
    address: packetHasText(p.address),
    rent: packetHasPositiveNumber(p.rent_cents),
    beds_baths: p.beds != null && p.baths != null,
    photos: photoRows.length > 0,
    description:
      typeof p.description === "string" &&
      p.description.trim().length >= MIN_DESCRIPTION_CHARS,
    property_type: packetHasText(p.unit_type) || packetHasText(p.structure_type),
    contact_phone: packetHasText(org?.public_contact_phone),
    contact_email: packetHasText(org?.public_contact_email ?? org?.reply_to_email),
    availability_date: packetHasText(p.available_date),
    lease_term: packetHasText(effectiveFeatures.lease_term ?? p.lease_term),
    utilities:
      effectiveFeatures.heat_included != null ||
      effectiveFeatures.hydro_included != null ||
      effectiveFeatures.water_included != null,
    parking: packetHasText(p.parking),
    amenities:
      packetHasText(p.laundry) ||
      packetHasText(effectiveFeatures.ac_type ?? p.ac_type) ||
      p.air_conditioning === true ||
      p.balcony === true ||
      p.has_smart_lock === true,
    pets:
      effectiveFeatures.pets_cats != null ||
      effectiveFeatures.pets_dogs != null ||
      packetHasText(effectiveFeatures.pets_dog_size ?? p.pets_dog_size) ||
      packetHasText(p.pets_notes),
    laundry: packetHasText(p.laundry),
    air_conditioning:
      p.air_conditioning === true ||
      packetHasText(effectiveFeatures.ac_type ?? p.ac_type),
    furnished: typeof p.furnished === "boolean",
    square_footage: packetHasPositiveNumber(p.sqft),
    virtual_tour: packetHasText(p.virtual_tour_url),
    post_caption: packetHasText(p.description) || packetHasText(p.address),
    tracked_link: linkIsLive,
  };
  const activeLaunchPortalChannels = activeRun
    ? runItems
        .map((item) => item.channel)
        .filter(isPortalRequirementChannelKey)
    : [];
  // S724 (V251-27): a site the robot can post for this account counts from the
  // start, so its required details (pet policy for Rentals.ca) show up before
  // the landlord signs in and adds it, not after.
  const robotPortalChannels = robotPostingAccess.allowed
    ? (shownChannelKeys ?? distributeChannelCards.map((card) => card.channel.key as string))
        .filter((key) => robotRunsChannel(key))
        .filter(isPortalRequirementChannelKey)
    : [];
  // S733: without the Posting add-on the robot sites are not something this
  // landlord can post, so they do not count toward "N/M sites ready" or the
  // details the listing "needs" (a Free org read "1/2 sites ready" because
  // Kijiji was in the default set).
  const postableByThisOrg = (key: string) =>
    !isRobotPostedChannel(key) || (robotPostingAccess.allowed && robotRunsChannel(key));
  const packetChannelsAll = Array.from(
    new Set([
      ...(activeLaunchPortalChannels.length > 0
        ? activeLaunchPortalChannels
        : defaultLaunchPortalChannels),
      ...robotPortalChannels,
    ]),
  );
  const packetChannelsPostable = packetChannelsAll.filter(postableByThisOrg);
  // An empty list means "every site" to buildListingPacketReadiness, so fall
  // back to the default sites this org can post rather than to all of them.
  const listingPacketChannels =
    packetChannelsPostable.length > 0
      ? packetChannelsPostable
      : defaultLaunchPortalChannels.filter(postableByThisOrg).length > 0
        ? defaultLaunchPortalChannels.filter(postableByThisOrg)
        : packetChannelsAll;
  // S692 (SPEC-S688 Slice 2 section 4.1): once the question sheet exists
  // (wizard flag on AND migration 0226 applied), the packet facts the sheet can
  // answer come from the sheet's own held-rules, so the card and the sheet
  // never disagree. Before 0226 the loader answers column_missing and the S691
  // facts above stand. Measured 2026-09-07 against live data: every Agile unit
  // has unit_type null (structure_type only), so the day 0226 lands their cards
  // read "property type missing" until the sheet is answered once per unit (or
  // unit_type is set in bulk); recorded in STATUS-S692 as a decision for that day.
  let sheetAwareFacts: ListingPacketFieldFacts = listingPacketFacts;
  if (org && distributionWizardEnabled()) {
    const loadedSheet = await loadQuestionSheet(supabase, {
      propertyId: p.id,
      org,
      callerCanEditOrg: false,
      channels: listingPacketChannels,
    });
    if (loadedSheet.available) {
      sheetAwareFacts = {
        ...listingPacketFacts,
        ...questionSheetFieldFacts(loadedSheet.input),
      };
    }
  }
  const listingPacketReadiness = buildListingPacketReadiness({
    channels: listingPacketChannels,
    fieldFacts: sheetAwareFacts,
  });
  // Status-aware guardrail for the share tools (S226 QA-audit): warn the
  // operator before they hand out a link that won't behave the way they expect.
  //   available           -> fully bookable, no notice
  //   paused / leased      -> /r LOADS but says "not available" (caution)
  //   draft / off_market   -> /r 404s, the link is broken (warning)
  const shareNotice = publicPageIsBookable
    ? null
    : publicPageIsVisible
      ? {
          tone: "caution" as const,
          text:
            normalizedStatus === "leased"
              ? "This rental is marked Leased. The link still works, but anyone who opens it is told the unit is no longer available, they can't inquire or book a viewing."
              : "This rental is Paused. The link still works, but anyone who opens it is told the unit isn't currently available, they can't inquire or book a viewing.",
        }
      : {
          tone: "warning" as const,
          text: `This rental is a ${propertyStatusLabel(
            p.status,
          )}. Anyone you share the link with now will see a "not found" page.`,
        };

  // Lifecycle rail (IA Step 4 slice 1): derive where this unit sits, empty ->
  // leased, from data already fetched above. Pure — see lib/rental-lifecycle.
  // S807: the one progress line (lib/unit-journey), top of the page. Renters
  // and viewings count from when the rental last went live.
  const liveSinceMs = p.available_since ? Date.parse(p.available_since) : NaN;
  const sinceLive = leadRows.filter((l) => !Number.isFinite(liveSinceMs) || Date.parse(l.created_at) >= liveSinceMs);
  const journey = unitArchived
    ? null
    : unitJourney({
        status: p.status,
        // Same 60-day window as the stage chip: an old tap is not today's state.
        crewStage: unitStage ? latestUnitStage?.stage ?? null : null,
        photoCount: photoRows.length,
        hasBasics: (p.rent_cents ?? 0) > 0 && p.beds != null && p.baths != null,
        liveAdCount: liveListingPostCount,
        renters: sinceLive.length,
        viewings: sinceLive.filter((l) => l.status === "booked" || l.status === "showed" || l.status === "applied" || l.status === "leased").length,
        tenancy: tenancyStatus === "active" || tenancyStatus === "upcoming" ? tenancyStatus : null,
        tracksTenancies,
        openTimes: availabilityOrg ? availabilityCount ?? 0 : null,
        viewingsByRequest,
      });

  const lifecycle = deriveRentalLifecycle(p.id, {
    propertyStatus: normalizedStatus,
    hasRent: (p.rent_cents ?? 0) > 0,
    bedsSet: p.beds != null,
    bathsSet: p.baths != null,
    photoCount: photoRows.length,
    listingPostCount: postRows.length,
    liveListingPostCount,
    hasAvailability: (availabilityCount ?? 0) > 0 || viewingsByRequest,
    leadStatuses: leadRows.map((l) => l.status),
    tenancyId,
    tenancyStatus,
  });

  // Forward-derivation (IA Step 4 slice 3): the PRE-FILLED next action for the
  // current step. The setup/market cascade reflects which fields were inherited
  // from the building/org policy profile — the four 0048/0049 fields come from
  // resolveEffectiveFeatures' inherited set; the 0050 utilities/pets fields it
  // doesn't track, so derive their provenance here (unit value unset + an
  // effective value present = inherited). Pure logic in lib/rental-next-action.
  const inheritedNext = new Set<string>(inheritedPolicyFields);
  const markInherit = (
    key: string,
    unitVal: boolean | null | undefined,
    effVal: boolean | null | undefined,
  ) => {
    if (
      (unitVal === null || unitVal === undefined) &&
      effVal !== null &&
      effVal !== undefined
    )
      inheritedNext.add(key);
  };
  markInherit("heat_included", p.heat_included, effectiveFeatures.heat_included);
  markInherit("hydro_included", p.hydro_included, effectiveFeatures.hydro_included);
  markInherit("water_included", p.water_included, effectiveFeatures.water_included);
  const catsInherited =
    (p.pets_cats === null || p.pets_cats === undefined) &&
    effectiveFeatures.pets_cats != null;
  const dogsInherited =
    (p.pets_dogs === null || p.pets_dogs === undefined) &&
    effectiveFeatures.pets_dogs != null;
  if (catsInherited || dogsInherited) inheritedNext.add("pets");

  const stepClarityLiveEnabled =
    process.env.STEP_CLARITY_LIVE_ENABLED === "true";
  const publishEverywhereEnabled =
    process.env.PUBLISH_EVERYWHERE_ENABLED === "true";
  const publishEverywhereCopilotEnabled =
    process.env.PUBLISH_EVERYWHERE_COPILOT_ENABLED === "true";
  const relistOneTapEnabled =
    process.env.RELIST_ONE_TAP_ENABLED === "true";
  const relistAnchor = publishEverywhereEnabled
    ? relistFocusAnchor({
        channelCards: distributeChannelCards,
        runItems,
        copilotEnabled: publishEverywhereCopilotEnabled,
      })
    : RELIST_ONE_TAP_FALLBACK_ANCHOR;
  // S847c: the relist confirm says "active tenancy" only when one is on file.
  let relistHasTenancy = false;
  if (searchParams.relist === "confirm") {
    const { count } = await supabase
      .from("tenancies")
      .select("id", { count: "exact", head: true })
      .eq("property_id", p.id)
      .in("status", ["active", "upcoming"]);
    relistHasTenancy = (count ?? 0) > 0;
  }
  const relistCtaHref =
    normalizedStatus === "leased"
      ? relistConfirmHref(p.id)
      : relistDistributeHref(p.id, relistAnchor);
  // S714d: not on a rental that went live in the last week (lib/relist-visibility).
  const showRelistOneTap = showRelistButton({
    enabled: relistOneTapEnabled,
    leased: normalizedStatus === "leased",
    bookable: publicPageIsBookable,
    missingRequired: listingPacketReadiness.missingRequired.length,
    availableSince: p.available_since,
  });
  const nextAction = deriveNextAction({
    propertyId: p.id,
    currentStep: lifecycle.currentStep,
    hasRent: (p.rent_cents ?? 0) > 0,
    bedsSet: p.beds != null,
    bathsSet: p.baths != null,
    effective: {
      lease_term: effectiveFeatures.lease_term,
      smoking: effectiveFeatures.smoking,
      ac_type: effectiveFeatures.ac_type,
      on_site_management: effectiveFeatures.on_site_management,
      heat_included: effectiveFeatures.heat_included,
      hydro_included: effectiveFeatures.hydro_included,
      water_included: effectiveFeatures.water_included,
      pets_cats: effectiveFeatures.pets_cats,
      pets_dogs: effectiveFeatures.pets_dogs,
    },
    inherited: inheritedNext,
    isLive: publicPageIsBookable,
    stepClarityLiveEnabled,
    photoCount: photoRows.length,
    channelCount: copyTabs.length,
    linkIsLive: publicPageIsBookable,
    listingPostCount: postRows.length,
    liveListingPostCount,
    hasAvailability: (availabilityCount ?? 0) > 0 || viewingsByRequest,
    openInquiryCount: leadRows.filter(
      (l) =>
        l.status === "new" || l.status === "replied" || l.status === "contacted",
    ).length,
    applicantCount: leadRows.filter((l) => l.status === "applied").length,
  });

  // Slice 2 (S280): collapse the page down to the rail. The three on-page rail
  // steps each become a <details> section; open the one at the frontier so the
  // operator lands on the step they're working, the rest collapsed. The header
  // status mirrors the matching rail step's detail line for cohesion.
  const currentStep = lifecycle.currentStep;
  const currentIdx =
    currentStep == null
      ? LIFECYCLE_STEPS.length
      : LIFECYCLE_STEPS.indexOf(currentStep);
  const setUpOpen = currentStep === "set_up";
  const marketOpen = currentStep === "market";
  const inquiriesOpen = currentIdx >= LIFECYCLE_STEPS.indexOf("inquiries");
  const stepOf = (k: LifecycleStep) =>
    lifecycle.steps.find((s) => s.step === k);
  const setUpStep = stepOf("set_up");
  const marketStep = stepOf("market");
  // Default tab mirrors the prior default-open logic for the collapsibles.
  // Explicit tab links win so "Get online" never lands on the asset binder first.
  const requestedTab = detailTabFromParam(searchParams.tab);
  const defaultTab =
    requestedTab ??
    (setUpOpen
      ? "setup"
      : marketOpen
        ? "market"
        : inquiriesOpen
          ? "inquiries"
          : "market");
  const setupOutstandingCount = readiness.checks.filter(
    (check) => check.required && check.key !== "live" && !check.ok,
  ).length;
  const setupReady = setupOutstandingCount === 0;
  const hasListingPhotos = photoRows.length > 0;
  const vacancyModel = vacancyStripModel(
    [
      {
        id: p.id,
        status: p.status,
        availableSince: p.available_since,
        rentCents: p.rent_cents,
      },
    ],
    nowMs,
  );
  const vacancyUnit = vacancyModel.units[0] ?? null;
  const vacancyLostLabel = formatMoney(vacancyUnit?.lostCents ?? null);

  return (
    <div>
      <Link
        href="/dashboard/properties"
        className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
      >
        ← Rentals
      </Link>

      {(isUnavailableStatus(p.status) || !!(p as { archived_at?: string | null }).archived_at) && (
        <AdsStillUpCard
          propertyId={p.id}
          statusPhrase={adsStatusPhrase(p.status, !!(p as { archived_at?: string | null }).archived_at)}
          posts={adsStillUp(postRows)}
          justMarked={searchParams.ad === "down" || searchParams.rented === "1"}
          facebookTakenDown={searchParams.fbdown === "1"}
          robotPending={runItemRows
            .filter((r) => r.transport === "takedown" && (r.publish_status === "queued" || r.publish_status === "submitting"))
            .map((r) => r.channel)}
          robotStuck={runItemRows
            .filter((r) => r.transport === "takedown" && r.publish_status === "needs_operator" && r.error_code !== "takedown_needs_signin")
            .map((r) => r.channel)}
          robotNeedsSignin={runItemRows
            .filter((r) => r.transport === "takedown" && r.publish_status === "needs_operator" && r.error_code === "takedown_needs_signin")
            .map((r) => r.channel)}
          robotTries={Object.fromEntries(
            runItemRows
              .filter((r) => r.transport === "takedown" && r.publish_status === "queued" && (r.attempt_count ?? 0) > 0)
              .map((r) => [r.channel, r.attempt_count ?? 0]),
          )}
          recentlyDown={postRows
            .filter((x) => x.status === "removed" && !!x.down_at && requestNow() - Date.parse(x.down_at) < 7 * 24 * 60 * 60_000)
            .map((x) => ({ id: x.id, portal: x.portal, downAt: x.down_at as string }))}
          timeZone={org?.booking_timezone ?? "America/Toronto"}
          robotAllowed={robotPostingAccess.allowed}
        />
      )}

      {searchParams.saved && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          Changes saved.
          {/* S761: what the edit does to the ads that are up. */}
          {(() => {
            const plan = adUpdatePlanFromParam(searchParams.adupdate);
            // S764: the live Marketplace ad gets the helper's update button
            // (or its edit page link) instead of "Edit the ad there".
            const fbPost = postRows.find((row) => row.portal === "facebook" && row.status === "live");
            const fbItemId = marketplaceItemIdFrom(fbPost?.url);
            const fbEditUrl = marketplaceEditUrl(fbItemId);
            const fbUpdateKit =
              marketplaceKit?.helperKit && fbItemId ? marketplaceUpdateKit(marketplaceKit.helperKit, fbItemId) : null;
            const fbByHand = plan.byHand.some((b) => b.portal === "facebook");
            const showFbUpdate = fbByHand && fbEditUrl != null && fbUpdateKit != null;
            const notice = adUpdateNotice(plan, showFbUpdate ? ["facebook"] : []);
            return (
              <>
                {notice ? <> {notice}</> : null}
                {showFbUpdate ? <MarketplaceUpdateButton kit={fbUpdateKit!} editUrl={fbEditUrl!} /> : null}
              </>
            );
          })()}
        </p>
      )}

      {searchParams.created && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          Rental saved.
        </p>
      )}

      {/* S830g: a dated line in the ad whose date has passed (lib/dated-lines). */}
      {p.status === "available" &&
        (() => {
          const today = new Date().toLocaleDateString("en-CA", { timeZone: DEFAULT_TIME_ZONE });
          const stale = expiredDatedLines(p.description, today).slice(0, 3);
          if (stale.length === 0) return null;
          return (
            <div id="dated-lines" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-semibold">Your ad has a date that has passed</p>
              <ul className="mt-2 space-y-2">
                {stale.map((line) => (
                  <li key={line.sentence} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span>&ldquo;{line.sentence}&rdquo;</span>
                    <form action={fixDatedLine}>
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="sentence" value={line.sentence} />
                      <button className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90">
                        {line.replacement ? `Change to "${line.replacement}"` : "Remove this line"}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-amber-800">Your ads update the same way as when you save an edit.</p>
            </div>
          );
        })()}
      {/* S847b: the ad text names a rent other than the rent box (lib/listing-price-text). */}
      {!earlyArchived &&
        (() => {
          const wrong = priceTextMismatches(p.description, p.rent_cents);
          if (wrong.length === 0) return null;
          const rent = formatMoney(p.rent_cents);
          return (
            <div id="price-text" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-semibold">Your ad text says {wrong.join(" and ")}, but the rent is {rent}</p>
              <p className="mt-1">Renters read the text. Fix it before the ad goes out again.</p>
              <form action={fixPriceInText} className="mt-2">
                <input type="hidden" name="id" value={p.id} />
                <button className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90">
                  Change it to {rent} in the text
                </button>
              </form>
              <p className="mt-2 text-xs text-amber-800">Your ads update the same way as when you save an edit.</p>
            </div>
          );
        })()}
      {searchParams.pricetext === "1" && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          We also changed the rent in your ad text to {formatMoney(p.rent_cents)}.
        </p>
      )}
      {searchParams.pricetext === "fixed" && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          Your ad text now says {formatMoney(p.rent_cents)}.
        </p>
      )}
      {searchParams.pricetext === "error" && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">The change was not saved. Try again.</p>
      )}
      {searchParams.dated === "gone" && (
        <p className="mb-4 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm text-gray-700">That line is no longer in the ad.</p>
      )}
      {searchParams.dated === "error" && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">The change was not saved. Try again.</p>
      )}

      {/* S734: after Set Live or Post everywhere, show every live ad with its
          link, the booking link, what happens next and the free sites still
          to add (lib/posted-results). Replaces the one green line. */}
      {searchParams.published && (
        <PostedResultsCard
          publicUrl={publicUrl}
          sites={postedResultsSites(postRows)}
          nextSteps={postedResultsNextSteps({
            propertyId: p.id,
            liveKeys: postedResultsSites(postRows).map((site) => site.key),
            facebookPageConnected:
              channelAccountByKey.get("facebook_feed")?.status === "connected",
            robotPostingAllowed: robotPostingAccess.allowed,
            marketplaceKitAvailable: marketplaceKit != null,
          })}
        />
      )}

      {/* Publish blocked because the basics required to share aren't set yet. */}
      {searchParams.publish === "needs" && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          <strong>Almost there.</strong> Add the rent and the bed and bath count
          on the Unit details tab, then use Set Live again.
        </p>
      )}

      {/* Publish blocked by the plan's live-listing allowance (Free = 1). */}
      {/* S767: shown before Set Live too, not only after a refused publish. */}
      {(searchParams.publish === "plan" || freeCapFull) && !thisRentalPacked && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          <p>
            {freeCapLine()}{" "}
            <Link href={FREE_CAP_BILLING_HREF} className="font-semibold underline">
              See Billing
            </Link>
          </p>
          {/* S868e: or a Fill pack for just this rental, paid at Set Live. */}
          {fillPacksOn && stripeReadyForPacks && canBuyPacks && (
            <FillPackBuy propertyId={p.id} />
          )}
        </div>
      )}
      <FillPackStatus
        propertyId={p.id}
        pack={latestFillPack}
        flash={typeof searchParams.fillpack === "string" ? searchParams.fillpack : null}
        canExtend={canEditPacks}
      />

      {/* Relist blocked: the unit is still leased with an active tenancy, so a
          routine edit did NOT put it back on the market. Confirm explicitly. */}
      {searchParams.relist === "confirm" && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {/* S847c: the Relist button always lands here on a rented rental, so
              say "active tenancy" only when one is on file (251 Manitoba had none). */}
          {relistHasTenancy ? (
            <>
              <strong>This unit still has an active tenancy.</strong> It was left as
              Leased, so it isn&apos;t back on the market. Relisting shows it as
              available to rent while the current tenancy is still on file. Only do
              this if the unit is genuinely turning over.
            </>
          ) : (
            <>
              <strong>Put this rental back on the market?</strong> It goes Live at{" "}
              {formatMoney(p.rent_cents) ?? "its rent"} and we post it to your connected sites
              again. A site that charges asks you at its checkout.
            </>
          )}
          <div className="mt-2 flex items-center gap-3">
            <form action={relistLeasedProperty}>
              <input type="hidden" name="id" value={p.id} />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90"
              >
                {relistHasTenancy ? "Relist anyway" : "Yes, relist it"}
              </button>
            </form>
            <Link
              href={`/dashboard/properties/${p.id}`}
              className="font-semibold underline"
            >
              Keep it leased
            </Link>
          </div>
        </div>
      )}

      {searchParams.relisted === "vacant" ? (
        // S770 (REVIEW-S770 section 6): the one click from Today's coming-vacant card.
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          <p>
            <strong>Relisted.</strong> Available {p.available_date ?? "on the move-out day"}; renters can
            book viewings from {p.viewing_earliest_date ?? "today"}. Your sites post it the same way Set Live does.
          </p>
          {searchParams.tenancy ? (
            <p className="mt-1">
              Tell the tenant viewings are coming:{" "}
              <Link
                href={`/dashboard/tenancies/${encodeURIComponent(searchParams.tenancy)}#renewal`}
                className="font-semibold underline"
              >
                email them from the Tenants page
              </Link>
              .
            </p>
          ) : null}
        </div>
      ) : searchParams.relisted ? (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          <strong>Relisted.</strong> This rental is Live again and open to
          renters.
        </p>
      ) : null}

      {/* From-scratch draft banner (M8): a quick-add lands as a private Draft,
          but only ?duplicated / ?imported got an explanatory banner. Explain the
          Draft state + how to publish for a plain quick-add too. */}
      {normalizedStatus === "draft" &&
        !searchParams.duplicated &&
        !searchParams.imported &&
        searchParams.publish !== "needs" && (
          <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">
            <strong>This rental is a private draft.</strong> Renters can&apos;t
            see it yet.{" "}
            {draftMissing.length > 0 ? (
              <>Still needed: {draftMissing.join(", ")}. Then press </>
            ) : (
              <>When you&apos;re ready, press </>
            )}
            <strong>Set Live</strong> at the top of this page.
            {draftMissing.length === 0 && draftNeedsPhoto && (
              <> Add a photo first if you can. Renters ask about rentals with photos far more often.</>
            )}
          </p>
        )}

      {searchParams.duplicated && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          Copied from another rental
          {Number(searchParams.duplicated) > 0
            ? `, including ${searchParams.duplicated} ${
                Number(searchParams.duplicated) === 1 ? "photo" : "photos"
              }`
            : ""}
          . Update the address and rent below, then set it Live when
          you&apos;re ready. It&apos;s saved as a Draft for now, so renters
          can&apos;t see it.
        </p>
      )}

      {/* photoerr also carries duplicate-copy outcomes; render them as scoped warnings, not upload failures. */}
      {(searchParams.photoerr === "copy0" ||
        searchParams.photoerr === "copypartial") && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          {searchParams.photoerr === "copy0"
            ? `No photos copied from the source rental${
                Number(searchParams.photosource) > 0
                  ? `, which had ${searchParams.photosource} ${
                      searchParams.photosource === "1" ? "photo" : "photos"
                    }`
                  : ""
              }. Add or repair photos before publishing.`
            : `Only ${searchParams.duplicated ?? "some"} of ${
                searchParams.photosource ?? "the source"
              } photos copied. Review the photo set before publishing.`}
        </p>
      )}

      {searchParams.imported && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          Prefilled{" "}
          {Number(searchParams.imported) > 0
            ? `${searchParams.imported} ${
                Number(searchParams.imported) === 1 ? "field" : "fields"
              } `
            : ""}
          from your pasted listing. Review everything below, especially the
          address, rent, and pet policy, then set it Live when it&apos;s right.
          It&apos;s saved as a Draft for now, so renters can&apos;t see it yet.
        </p>
      )}

      {/* Close the onboarding loop (S247): a paste from MLS / realtor.ca brings
          the text but never the photos, and portals like Kijiji and Facebook
          need photos to perform. Right after an import, point the operator
          straight at the photo uploader. */}
      {searchParams.imported && photoRows.length === 0 && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          <strong>Next: add photos.</strong> Your pasted listing didn&apos;t
          include any, and listings with photos get far more inquiries on
          Kijiji, Facebook, and Zumper.{" "}
          <PhotoUploadLink className="font-medium underline">
            Add photos →
          </PhotoUploadLink>
        </p>
      )}

      {blastedCount != null && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          {blastedCount > 0
            ? `Price-drop alert sent to ${blastedCount} ${
                blastedCount === 1 ? "renter" : "renters"
              }.`
            : "No renters were eligible for a price-drop alert."}
        </p>
      )}

      {searchParams.post && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          {searchParams.post === "added"
            ? "Saved. This site now shows as Live below."
            : searchParams.post === "removed"
              ? "Listing post removed."
              : searchParams.post === "renewed"
                ? "Marked as renewed today. We will remind you again when it gets old."
                : "Listing post saved."}
        </p>
      )}

      {searchParams.posterr && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {listingPostErrorMessage(searchParams.posterr)}
        </p>
      )}

      {searchParams.photos && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          {searchParams.photos === "cover"
            ? "Cover photo updated."
            : searchParams.photos === "order"
              ? "Photo order updated."
              : searchParams.photos === "removed"
                ? "Photo removed."
                : `${searchParams.photos} ${
                    searchParams.photos === "1" ? "photo" : "photos"
                  } added.`}
          {searchParams.photoskipped && Number(searchParams.photoskipped) > 0
            ? ` ${searchParams.photoskipped} ${
                searchParams.photoskipped === "1" ? "item" : "items"
              } couldn't be imported, make sure links are direct, public images and any Dropbox folder is shared so anyone with the link can view.`
            : ""}
        </p>
      )}

      {/* Upload/import photoerr values stay here; duplicate-copy outcomes render in the amber banner above. */}
      {searchParams.photoerr &&
        searchParams.photoerr !== "copy0" &&
        searchParams.photoerr !== "copypartial" && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {searchParams.photoerr === "type" ||
          searchParams.photoerr === "size" ||
          searchParams.photoerr === "empty"
            ? uploadErrorMessage(searchParams.photoerr)
            : searchParams.photoerr.startsWith("url")
              ? importUrlErrorMessage(searchParams.photoerr)
              : searchParams.photoerr.startsWith("dropbox")
              ? dropboxImportErrorMessage(searchParams.photoerr)
              : searchParams.photoerr === "max"
                ? `You can add up to ${photoCap} photos per rental.`
                : searchParams.photoerr === "none"
                  ? "Please choose at least one photo to upload."
                  : "Sorry, the upload didn't go through. Please try again."}
        </p>
      )}

      <PageHeader
        icon={<Icons.building />}
        eyebrow="Rental"
        title={p.address}
        titleNoTranslate
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${propertyStatusBadge(p.status).className}`}
            >
              {propertyStatusBadge(p.status).label}
            </span>
            {unitStage ? (
              <Link
                href="/dashboard/crew"
                title={`${unitStage.title} Open Unit progress.`}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition hover:opacity-80 ${STAGE_TONE_CLASS[unitStage.tone]}`}
              >
                {unitStage.label}
                {unitStage.detail ? <span className="font-normal opacity-80">· {unitStage.detail}</span> : null}
              </Link>
            ) : null}
            {p.rent_cents ? (
              <span className="text-sm text-gray-500">
                ${(p.rent_cents / 100).toLocaleString()}/mo
              </span>
            ) : null}
            {/* One-click Publish (B1): the whole app says "set it Live" - this
                is the primary action that does it, so the operator never has to
                hunt for the Status dropdown. Shown only when the rental isn't
                already public and isn't leased. */}
            {!publicPageIsBookable && normalizedStatus !== "leased" && (
              <ConfirmPublishButton
                id="publish-action"
                propertyId={p.id}
                label={
                  normalizedStatus === "paused" ? "Set Live again" : "Set Live"
                }
                className={PRIMARY_ACTION_CLASS}
                style={{ backgroundColor: "var(--brand-color)" }}
                destinations={instantPublishDestinations}
                address={p.address}
              />
            )}
            {/* S762 (REVIEW-S761 item 4): on a live rental the robot renews and
                re-posts, so Relist moved under More on the Get online tab. */}
            {showRelistOneTap && normalizedStatus === "leased" && (
              <Link
                href={relistCtaHref}
                className={PRIMARY_ACTION_CLASS}
                style={{ backgroundColor: "var(--brand-color)" }}
              >
                Relist / refresh this ad
              </Link>
            )}
            <form action={duplicateProperty}>
              <input type="hidden" name="id" value={p.id} />
              <button
                type="submit"
                title="Duplicate this property"
                className={SECONDARY_ACTION_CLASS}
              >
                Duplicate
              </button>
            </form>
          </div>
        }
      />

      {/* S881m: what Vacantless already knows about this unit, from the ad, the equipment list, repairs and the building notes. */}
      <div className="mt-4">
        <WhatWeKnow facts={knownFacts.top} total={knownFacts.total} propertyId={p.id} keep={keepFact} dismiss={dismissFact} add={addTypedFact} all={knownFacts.all} history={factHistory} resolve={keepOneFact} fix={fixFact} today={factsToday} />
      </div>

      {journey && <UnitJourneyLine journey={journey} />}

      {p.status === "available" && !unitArchived && (
        <MarkRentedCard
          propertyId={p.id}
          organizationId={p.organization_id}
          posts={postRows}
          crewMarked={!!journey?.gap?.includes("marked it rented")}
        />
      )}

      {searchParams.rented_by === "1" && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-900">
          Saved. That renter is marked Rented.
        </p>
      )}
      {searchParams.rented_by === "0" && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Not saved. Another renter on this rental is already marked Rented.
        </p>
      )}
      {p.status === "leased" && !unitArchived && (
        <RentedByCard propertyId={p.id} organizationId={p.organization_id} />
      )}

      {/* S810: the demand check sits under the progress line, so how the ad
          is doing is read next to where the rental is (was in the Details tab). */}
      {demand && (
        <div className="mb-4">
          <DemandCheckPanel check={demand} />
        </div>
      )}

      {/* S879e (Fable item 7): renters, viewings, who came, days and spend for this vacancy. */}
      {!unitArchived && (
        <Suspense fallback={null}>
          <div className="mb-4 empty:hidden">
            <VacancyResultCard
              propertyId={p.id}
              status={p.status}
              availableSince={p.available_since}
              organizationId={p.organization_id}
            />
          </div>
        </Suspense>
      )}

      {searchParams.filled != null && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
          {searchParams.filled === "error"
            ? "That did not save. Try again."
            : searchParams.filled === "0"
              ? "This unit already had every detail the other one has."
              : `Filled ${searchParams.filled} details from the other unit. Check the rent and description before posting.`}
        </p>
      )}
      {sisterUnits.length > 0 && (
        <form
          action={fillFromSisterUnit}
          className="mb-4 flex flex-wrap items-end gap-2 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
        >
          <input type="hidden" name="id" value={p.id} />
          <div className="min-w-0 flex-1">
            <label htmlFor="sister-source" className="block text-sm font-semibold text-gray-900">
              Fill from a unit in this building
            </label>
            <p className="text-xs text-gray-500">
              Copies rent, beds, size, description and building details into the empty fields only. Floor, balcony, date and photos stay this unit&apos;s.
            </p>
            <select id="sister-source" name="source_id" className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm sm:w-80">
              {sisterUnits.map((u) => (
                <option key={u.id} value={u.id}>{u.address}</option>
              ))}
            </select>
          </div>
          <button type="submit" className={SECONDARY_ACTION_CLASS}>Fill it in</button>
        </form>
      )}

      {/* S710 audit: a draft, paused or leased rental showed four status
          messages that disagreed. Rental sites only matter once the rental
          is live, so this card shows only then; the draft banner above is
          the one status line before that. */}
      {/* S761 (REVIEW-S761 item 4): once the rental is up on at least one
          rental site with nothing in the way, the Get online tab's own
          "On N of M sites" card and the site rows are the status. A second
          box above them said the same thing in other words. */}
      {publicPageIsBookable &&
        !(
          liveListingPostCount > 0 &&
          syndicationBlockerSummary == null &&
          listingPacketReadiness.missingRequired.length === 0 &&
          setupOutstandingCount === 0 &&
          hasListingPhotos
        ) && (
        <SyndicationFirstCard
          propertyId={p.id}
          robotPostingAllowed={robotPostingAccess.allowed}
          linkIsLive={publicPageIsBookable}
          setupOutstanding={setupOutstandingCount}
          hasPhotos={hasListingPhotos}
          liveOutsideCount={liveListingPostCount}
          postHistoryCount={postRows.length}
          totalInquiryCount={leadRows.length}
          blockerSummary={syndicationBlockerSummary}
          renewDueKeys={renewDueKeys}
          listingPacketMissingCount={listingPacketReadiness.missingRequired.length}
          listingPacketReadyChannelCount={listingPacketReadiness.readyChannelCount}
          listingPacketChannelCount={listingPacketReadiness.channelCount}
          firstListingPacketMissingField={
            listingPacketReadiness.missingRequired[0]?.field ?? null
          }
          firstListingPacketMissingLabel={
            listingPacketReadiness.missingRequired[0]?.label ?? null
          }
          listingPacketMissingLabels={listingPacketReadiness.missingRequired.map(
            (m) => m.label,
          )}
        />
      )}

      {/* S734 (review item 3): which site each renter came from, here on the
          rental, not only on Reports. */}
      <RenterSourcesCard sources={renterSources} />

      {/* S868c: earlier renters who may fit this rental; sent only on a tap. */}
      {linkIsLive ? (
        <PastRentersCard
          propertyId={p.id}
          toSend={pastRenters.toSend}
          sent={pastRenters.sent}
          capped={pastRenters.capped}
          leftOut={pastRenters.leftOut}
          guardReady={pastRenters.guardReady && pastRenterSender.ready}
          hasMailingAddress={!!pastRenterSender.address}
          timeZone={org?.booking_timezone || "America/Toronto"}
          flash={searchParams.pastrenters}
        />
      ) : null}

      {/* S831: the monthly report (next steps note, send to me now). */}
      <MonthlyReportCard propertyId={p.id} result={searchParams.report} />

      {/* S856b: Toronto Vacant Home Tax (Toronto rentals only). */}
      <VacantHomeTaxCard propertyId={p.id} address={p.address} result={searchParams.vht} />

      <PhotoUploadModal
        propertyId={p.id}
        initialPhotos={photoRows}
        photoCap={photoCap}
        storageUpsell={storageUpsell}
      />

      {/* S789b: the unit's photo folder. Google Drive (and Dropbox, S791b) pull in on their own when the crew taps Photos are in. */}
      {(() => {
        const folderUrl = (property as { photo_source_url?: string | null }).photo_source_url ?? "";
        const source = photoSourceOf(folderUrl);
        const f = searchParams.folder ?? "";
        const pulled = pullResultFromParam(f);
        const outcome = pulled?.ok
          ? drivePullLine(pulled, "rental")
          : /^originals_\d+$/.test(f)
            ? `Showing the originals for ${f.slice(10)} photos.`
            : /^touched_\d+$/.test(f)
              ? `Showing the touched-up copies for ${f.slice(8)} photos.`
          : f === "saved"
            ? "Folder link saved."
            : f === "cleared"
              ? "Folder link taken off."
              : pulled
                ? drivePullLine(pulled)
                : "";
        return (
          <div id="photo-folder" className="mb-6 rounded-2xl border border-gray-200 bg-white p-5">
            <h3 className="text-sm font-semibold text-gray-900">Photo folder</h3>
            {/* S806 (REVIEW-S805 finding 15): one line; the rest folds. */}
            <p className="mt-1 text-xs text-gray-600">
              Photos in Google Drive or Dropbox? Paste the folder link and we pull them in.
            </p>
            <details className="mt-1 text-xs text-gray-500">
              <summary className="cursor-pointer">More</summary>
              <p className="mt-1">
                Share the folder so anyone with the link can view. When your crew taps Photos are in, new photos pull in too. A link to another kind of folder is kept here for you to open.
              </p>
            </details>
            {outcome && <p className="mt-2 rounded-lg bg-gray-50 p-2 text-xs text-gray-800">{outcome}</p>}
            <form action={savePhotoFolderAndPull} className="mt-3 flex flex-wrap items-center gap-2">
              <input type="hidden" name="property_id" value={p.id} />
              <input
                type="url"
                name="photo_folder_url"
                defaultValue={folderUrl}
                placeholder="https://drive.google.com/drive/folders/..."
                aria-label="Photo folder link"
                className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
              />
              <button type="submit" className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                {pullsFrom(source) || !folderUrl ? "Save and pull photos" : "Save"}
              </button>
              {folderUrl && !pullsFrom(source) && (
                <a href={folderUrl} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand">
                  Open the folder
                </a>
              )}
              {/* S803: a rental that already has its photos links the folder without copying them again. */}
              {!folderUrl && photoRows.length > 0 && (
                <label className="flex w-full items-center gap-2 text-xs text-gray-700">
                  <input type="checkbox" name="already_here" defaultChecked />
                  These photos are already on this rental. Only pull photos added to the folder later.
                </label>
              )}
              {(pullsFrom(source) || !folderUrl) && (
                <label className="flex w-full items-center gap-2 text-xs text-gray-700">
                  <input type="checkbox" name="touch_up" defaultChecked />
                  Touch up the photos this folder brings in: brighter and clearer. The originals are kept. Photos you upload have their own Brighten switch.
                </label>
              )}
            </form>
            {(touchedNow > 0 || originalsNow > 0) && (
              <form action={switchPhotoTouchUp} className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-700">
                <input type="hidden" name="property_id" value={p.id} />
                <input type="hidden" name="to" value={touchedNow > 0 ? "originals" : "touched"} />
                <span>
                  {touchedNow > 0
                    ? `${touchedNow} photo${touchedNow === 1 ? " is" : "s are"} touched up.`
                    : `${originalsNow} photo${originalsNow === 1 ? " shows its" : "s show their"} original.`}
                </span>
                <button type="submit" className="rounded-lg border border-gray-300 px-2 py-1 font-medium text-gray-700 hover:bg-gray-50">
                  {touchedNow > 0 ? "Use the originals" : "Use the touched-up copies"}
                </button>
              </form>
            )}
          </div>
        );
      })()}

      <TabbedSections initialTab={defaultTab}>

      <TabPanel
        tabId="setup"
        label="Edit listing"
        anchorId="rental-details"
        done={setUpStep?.state === "done"}
      >

      <form
        action={updateProperty}
        className="mb-8 space-y-5"
      >
        <input type="hidden" name="id" value={p.id} />

        <section className="rounded-2xl border border-brand/20 bg-brand/[0.03] p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">
                {setupReady ? "The basics are done" : "Finish the simple listing first"}
              </h3>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-gray-600">
                To get online, this rental only needs the basics below. The
                longer optional sections stay available when you want a richer ad.
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                setupReady
                  ? "bg-green-50 text-green-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              {setupReady
                ? "Basics ready"
                : `${setupOutstandingCount} ${
                    setupOutstandingCount === 1 ? "detail" : "details"
                  } left`}
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <a
              href="#property-rent"
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm hover:border-gray-300"
            >
              <p className="text-sm font-semibold text-gray-900">
                1. Rent, beds, baths
              </p>
              <p className="mt-1 text-xs text-gray-600">
                {setupReady
                  ? "The renter facts are filled in."
                  : "Fill the missing renter facts in The unit."}
              </p>
            </a>
            <a
              href="#listing-description"
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm hover:border-gray-300"
            >
              <p className="text-sm font-semibold text-gray-900">
                2. Listing description
              </p>
              <p className="mt-1 text-xs text-gray-600">
                Review the ad text in plain English before posting.
              </p>
            </a>
            <PhotoUploadLink
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm hover:border-gray-300"
            >
              <p className="text-sm font-semibold text-gray-900">
                3. Photos
              </p>
              <p className="mt-1 text-xs text-gray-600">
                {hasListingPhotos
                  ? "Photos are already added."
                  : "Add photos next; they make the ad much stronger."}
              </p>
            </PhotoUploadLink>
          </div>
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h3 className="mb-4 text-sm font-semibold text-gray-900">
            The unit
          </h3>
        <div>
          <label
            htmlFor="property-address"
            className="mb-1 block text-xs font-medium text-gray-600"
          >
            Address
          </label>
          <input
            id="property-address"
            name="address"
            required
            defaultValue={p.address}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <div className="w-32">
            <label
              htmlFor="property-rent"
              className="mb-1 block text-xs font-medium text-gray-600"
            >
              Rent ($/mo)
            </label>
            <input
              id="property-rent"
              name="rent"
              type="number"
              step="0.01"
              defaultValue={p.rent_cents != null ? p.rent_cents / 100 : ""}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="w-20">
            <label
              htmlFor="property-beds"
              className="mb-1 block text-xs font-medium text-gray-600"
            >
              Beds
            </label>
            <input
              id="property-beds"
              name="beds"
              type="number"
              step="1"
              defaultValue={p.beds ?? ""}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="w-20">
            <label
              htmlFor="property-baths"
              className="mb-1 block text-xs font-medium text-gray-600"
            >
              Baths
            </label>
            <input
              id="property-baths"
              name="baths"
              type="number"
              step="0.5"
              defaultValue={p.baths ?? ""}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="w-40">
            <label
              htmlFor="property-parking"
              className="mb-1 block text-xs font-medium text-gray-600"
            >
              Parking notes
            </label>
            <input
              id="property-parking"
              name="parking"
              defaultValue={p.parking ?? ""}
              // S724 (V251-07): the structured type and count live further down;
              // this box is only extra notes, so say what is already set.
              placeholder={
                p.parking_count != null && p.parking_count > 0
                  ? `${p.parking_count} set below`
                  : p.parking_type
                    ? "Set below"
                    : "1 spot"
              }
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="w-40">
            <label
              htmlFor="property-status"
              className="mb-1 block text-xs font-medium text-gray-600"
            >
              Status
            </label>
            <select
              id="property-status"
              name="status"
              defaultValue={p.status}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {PROPERTY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {propertyStatusLabel(s)}
                </option>
              ))}
            </select>
            {p.status === "available" && (
              <p className="mt-1 text-xs text-amber-800">
                Marking it rented takes your ads down. Waiting renters get the rented notice.
              </p>
            )}
          </div>
        </div>
        <details className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-500">
          <summary className="cursor-pointer font-medium text-gray-600">
            What each status means
          </summary>
          <ul className="mt-2 space-y-1.5">
            {PROPERTY_STATUSES.map((s) => (
              <li key={s} className="flex items-start gap-2">
                <span
                  className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 font-medium ${propertyStatusBadge(s).className}`}
                >
                  {propertyStatusLabel(s)}
                </span>
                <span>{propertyStatusHelp(s)}</span>
              </li>
            ))}
          </ul>
        </details>
        <div className="border-t border-gray-100 pt-4">
          <label
            htmlFor="address_display_mode"
            className="mb-1 block text-xs font-medium text-gray-600"
          >
            Public address display
          </label>
          <select
            id="address_display_mode"
            name="address_display_mode"
            defaultValue={p.address_display_mode ?? "full"}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm sm:w-72"
          >
            <option value="full">Full address</option>
            <option value="hide_unit">Hide unit number</option>
            <option value="approximate">Approximate (street + city only)</option>
          </select>
          <p className="mt-1 text-xs text-gray-500">
            Rental sites like Kijiji and Zumper still get the full address.
            They need it to post your ad.
          </p>
        </div>
        </section>

        {/* S724 (V251-24): viewing rules for this rental (an occupied unit needs
            24 hours' notice to the tenant, and often a later first date). */}
        <details
          className="rounded-2xl border border-gray-200 bg-white shadow-sm"
          open={Boolean(p.viewing_earliest_date || p.viewing_lead_hours != null || p.viewing_requires_confirmation != null || p.viewing_group_size != null)}
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">
                Viewing rules for this rental
              </h3>
              <p className="mt-1 text-xs text-gray-500">
                Optional. Use these when a tenant still lives there, or for group viewings.
              </p>
            </div>
            <span className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700">
              Open
            </span>
          </summary>
          <div className="grid gap-4 border-t border-gray-100 px-5 py-4 sm:grid-cols-3">
            <input type="hidden" name="viewing_rules_present" value="1" />
            <label className="block text-xs font-medium text-gray-600">
              No viewings before
              <input
                type="date"
                name="viewing_earliest_date"
                defaultValue={p.viewing_earliest_date ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <span className="mt-1 block font-normal text-gray-400">Blank: any day you have open</span>
            </label>
            <label className="block text-xs font-medium text-gray-600">
              Hours of notice
              <input
                type="number"
                name="viewing_lead_hours"
                min={0}
                max={336}
                defaultValue={p.viewing_lead_hours ?? ""}
                placeholder={String(accountLeadHours)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <span className="mt-1 block font-normal text-gray-400">
                Blank: your usual {accountLeadHours} hours. A tenant still living there needs 24.
              </span>
            </label>
            <label className="block text-xs font-medium text-gray-600">
              Confirm each viewing
              <select
                name="viewing_requires_confirmation"
                defaultValue={p.viewing_requires_confirmation == null ? "" : String(p.viewing_requires_confirmation)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              >
                <option value="">{accountConfirms ? "Your usual: yes" : "Your usual: no"}</option>
                <option value="true">Yes, I confirm each one</option>
                <option value="false">No, booked times are final</option>
              </select>
              <span className="mt-1 block font-normal text-gray-400">Renters are told you will confirm.</span>
            </label>
            {/* S775: group viewings. Several renters at one time, so a no-show costs nothing. */}
            <label className="block text-xs font-medium text-gray-600">
              Renters per viewing time
              <input
                type="number"
                name="viewing_group_size"
                min={1}
                max={GROUP_SIZE_MAX}
                defaultValue={p.viewing_group_size ?? ""}
                placeholder={accountOpenHouse ? "No limit" : "1"}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <span className="mt-1 block font-normal text-gray-400">
                {accountGroupRule(accountOpenHouse)}. Set 4 for a group viewing: a no-show costs you nothing.
              </span>
            </label>
          </div>
        </details>

        <details
          id="showing-access"
          open={searchParams.arrival === "code"}
          className="rounded-2xl border border-gray-200 bg-white shadow-sm scroll-mt-6"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">
                Showing instructions
              </h3>
              <p className="mt-1 text-xs text-gray-500">
                Access notes for the showing agent, and how renters get in.
              </p>
            </div>
            <span className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700">
              Open
            </span>
          </summary>
        <div className="border-t border-gray-100 px-5 py-4">
          <label
            htmlFor="property-showing-instructions"
            className="mb-1 block text-xs font-medium text-gray-600"
          >
            Showing &amp; access instructions{" "}
            <span className="font-normal text-gray-400">(shared with the assigned agent)</span>
          </label>
          <textarea
            id="property-showing-instructions"
            name="showing_instructions"
            defaultValue={p.showing_instructions ?? ""}
            rows={3}
            placeholder="e.g. Lockbox on the gas meter, code 4821. Buzz unit 20 to be let in. Park in visitor spots out front."
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-gray-500">
            Only shown to a showing agent you assign a viewing to, on their private link. Not shown
            to renters.
          </p>
          <label
            htmlFor="property-showing-arrival-phone"
            className="mb-1 mt-4 block text-xs font-medium text-gray-600"
          >
            Arrival contact phone{" "}
            <span className="font-normal text-gray-400">
              (overrides your default arrival phone for this building)
            </span>
          </label>
          <input
            id="property-showing-arrival-phone"
            name="showing_arrival_phone"
            type="tel"
            inputMode="tel"
            defaultValue={p.showing_arrival_phone ?? ""}
            placeholder="e.g. 226-778-0014"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-gray-500">
            The number renters text or call when they arrive for a viewing at this building. You
            can add an extension (for example 226-778-0014 ext 5). Leave blank to use your default
            arrival phone from Settings.
          </p>
        </div>
        {/* S824f: what renters who book are told about getting in. Never a code. */}
        <div className="border-t border-gray-100 px-5 py-4">
          <label htmlFor="property-renter-arrival-note" className="mb-1 block text-xs font-medium text-gray-600">
            Arrival note for renters
          </label>
          {searchParams.arrival === "code" ? (
            <p role="alert" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              That looks like a door or lockbox code, so it was not saved. Renters see this note. Put codes in the
              agent box above.
            </p>
          ) : null}
          <textarea
            id="property-renter-arrival-note"
            name="renter_arrival_note"
            defaultValue={p.renter_arrival_note ?? ""}
            rows={2}
            maxLength={300}
            placeholder="e.g. Buzz 20 at the front door. Park in the visitor spots."
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-gray-500">
            Renters who book see it in their confirmation, reminders and day-of texts. Keep codes out of it.
          </p>
          <label className="mt-2 flex items-center gap-2 text-xs text-gray-700">
            <input type="checkbox" name="renter_arrival_note_building" value="yes" />
            Use this note for the other units at this address too
          </label>
        </div>
        </details>

        {/* S776 (0281): what a tenant needs in an emergency, on their repair link. */}
        <details className="rounded-2xl border border-gray-200 bg-white shadow-sm scroll-mt-6" id="emergency-info">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">Emergency info for tenants</h3>
              <p className="mt-1 text-xs text-gray-500">
                {p.emergency_info || p.emergency_phone
                  ? "Set"
                  : "Optional: shut-offs, and who gets the emergency call."}
              </p>
            </div>
            <span className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700">
              Open
            </span>
          </summary>
          <div className="border-t border-gray-100 px-5 py-4">
            <textarea
              id="property-emergency-info"
              name="emergency_info"
              defaultValue={p.emergency_info ?? ""}
              rows={3}
              maxLength={1000}
              placeholder="e.g. Water shut-off: basement, behind the furnace, red handle. Breaker panel: laundry room."
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-gray-500">
              Only this rental&apos;s tenants see it. It shows on their repair link in an
              emergency.
            </p>
            <label
              htmlFor="property-emergency-phone"
              className="mb-1 mt-4 block text-xs font-medium text-gray-600"
            >
              Emergency phone for this rental
            </label>
            <input
              id="property-emergency-phone"
              name="emergency_phone"
              type="tel"
              inputMode="tel"
              maxLength={40}
              defaultValue={p.emergency_phone ?? ""}
              placeholder="e.g. the super's mobile, 226-778-0014"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-gray-500">
              Emergency texts for this rental go here. Tenants see it as the number to call. Leave
              blank to use your Emergency phone on Maintenance.
            </p>
          </div>
        </details>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h3 className="mb-4 text-sm font-semibold text-gray-900">
            Listing description
          </h3>
        <div id="listing-description" className="scroll-mt-6">
        <DescriptionGuide
          defaultValue={p.description ?? ""}
          facts={{
            beds: p.beds,
            baths: p.baths,
            sqft: p.sqft,
            floor: p.floor,
            parking: p.parking,
            laundry: p.laundry,
            air_conditioning: p.air_conditioning,
            balcony: p.balcony,
            furnished: p.furnished,
            // Effective (inherited) utilities/pets so the description helper
            // reflects the unit's resolved policy, not a bare unset.
            pet_friendly: effectiveFeatures.pet_friendly,
            pets_cats: effectiveFeatures.pets_cats,
            pets_dogs: effectiveFeatures.pets_dogs,
            pets_dog_size: effectiveFeatures.pets_dog_size,
            pets_notes: p.pets_notes,
            heat_included: effectiveFeatures.heat_included,
            hydro_included: effectiveFeatures.hydro_included,
            water_included: effectiveFeatures.water_included,
            available_date: p.available_date,
            rent_cents: p.rent_cents,
          }}
        />
        </div>
        </section>

        <details
          open={Boolean(searchParams.tourerr || searchParams.videoerr)}
          className="rounded-2xl border border-gray-200 bg-white shadow-sm"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">
                More details for your ads
              </h3>
              {/* S700 (dress rehearsal F13): square footage lives here and some
                  sites will not take the ad without it, so do not call it optional. */}
              <p className="mt-1 text-xs text-gray-500">
                Some rental sites need square footage. Add it here with unit
                type, available date, pets, utilities and amenities.
              </p>
            </div>
            <span className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700">
              Open
            </span>
          </summary>
          <div className="space-y-4 border-t border-gray-100 px-5 py-4">

        {/* --- Virtual tour / video link (item S) --- */}
        <div>
          <label
            htmlFor="virtual_tour_url"
            className="mb-1 block text-xs font-semibold uppercase tracking-wider text-gray-500"
          >
            Virtual tour / video URL{" "}
            <span className="font-normal normal-case tracking-normal text-gray-400">
              (optional)
            </span>
          </label>
          <input
            id="virtual_tour_url"
            name="virtual_tour_url"
            type="url"
            inputMode="url"
            defaultValue={p.virtual_tour_url ?? ""}
            placeholder="https://youriguide.com/… · YouTube · Vimeo · Matterport"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          {searchParams.tourerr === "host" ? (
            <p className="mt-1 text-xs text-amber-700">
              That link isn&apos;t from a supported tour host, so it wasn&apos;t
              saved. Use an iGUIDE, Matterport, YouTube, or Vimeo link.
            </p>
          ) : (
            <p className="mt-1 text-xs text-gray-400">
              Paste an iGUIDE, Matterport, YouTube, or Vimeo link. It embeds on
              your listing page and rides along to the portals.
            </p>
          )}
        </div>

        {/* --- Video link (S712: saved by the add form, now editable) --- */}
        <div>
          <label
            htmlFor="property-video-url"
            className="mb-1 block text-xs font-semibold uppercase tracking-wider text-gray-500"
          >
            Video link{" "}
            <span className="font-normal normal-case tracking-normal text-gray-400">
              (optional)
            </span>
          </label>
          <input
            id="property-video-url"
            name="video_url"
            type="url"
            inputMode="url"
            defaultValue={p.video_url ?? ""}
            placeholder="https://youtube.com/..."
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          {searchParams.videoerr === "host" ? (
            <p className="mt-1 text-xs text-amber-700">
              We could not save that video link. Use a YouTube, Vimeo, iGUIDE or Matterport link.
            </p>
          ) : (
            <p className="mt-1 text-xs text-gray-400">
              Renters see this link on your listing page.
            </p>
          )}
        </div>

        {/* --- Rent terms and parking (S712) --- */}
        <fieldset className="border-t border-gray-100 pt-4">
          <legend className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Rent terms and parking
          </legend>
          <div className="flex flex-wrap gap-4">
            <div className="w-40">
              <label
                htmlFor="property-security-deposit"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Security deposit in dollars
              </label>
              <input
                id="property-security-deposit"
                name="security_deposit"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                defaultValue={
                  p.security_deposit_cents != null
                    ? String(p.security_deposit_cents / 100)
                    : ""
                }
                placeholder="1250"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="w-64">
              <label
                htmlFor="property-income-requirement"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Income requirement
              </label>
              <input
                id="property-income-requirement"
                name="income_requirement"
                defaultValue={p.income_requirement ?? ""}
                placeholder="3x monthly rent"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="w-44">
              <label
                htmlFor="property-heating-type"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Heating
              </label>
              <select
                id="property-heating-type"
                name="heating_type"
                defaultValue={p.heating_type ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Not specified</option>
                {HEATING_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {HEATING_TYPE_LABELS[opt]}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-48">
              <label
                htmlFor="property-parking-type"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Parking type
              </label>
              <select
                id="property-parking-type"
                name="parking_type"
                defaultValue={p.parking_type ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Not specified</option>
                {PARKING_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {PARKING_TYPE_LABELS[opt]}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-32">
              <label
                htmlFor="property-parking-count"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Parking count
              </label>
              <input
                id="property-parking-count"
                name="parking_count"
                type="number"
                min="0"
                step="1"
                defaultValue={p.parking_count ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          {/* S712i: amenities were only settable when the rental was added. */}
          <input type="hidden" name="amenities_on_form" value="1" />
          <p className="mb-2 mt-4 text-xs font-medium text-gray-600">Amenities</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {AMENITY_KEYS.map((key) => (
              <label key={key} className="flex items-center gap-1.5 text-sm text-gray-700">
                <input
                  type="checkbox"
                  name="amenities"
                  value={key}
                  defaultChecked={normalizeAmenities(p.amenities).includes(key)}
                />
                {AMENITY_LABELS[key]}
              </label>
            ))}
          </div>
          {/* S808 (0303): the vacancy-schedule facts. Blank parking fee, nearby and
              appliances use the account or building's usual (Building standard policy). */}
          <input type="hidden" name="listing_details_on_form" value="1" />
          <p className="mb-2 mt-5 text-xs font-medium text-gray-600">For your ad</p>
          <div className="flex flex-wrap gap-4">
            <div className="w-32">
              <label htmlFor="property-renovated-year" className="mb-1 block text-xs font-medium text-gray-600">
                Year renovated
              </label>
              <input
                id="property-renovated-year"
                name="renovated_year"
                type="number"
                min="1900"
                max={new Date().getFullYear()}
                step="1"
                defaultValue={p.renovated_year ?? ""}
                placeholder="2024"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="w-44">
              <label htmlFor="property-flooring" className="mb-1 block text-xs font-medium text-gray-600">
                Flooring
              </label>
              <select
                id="property-flooring"
                name="flooring"
                defaultValue={p.flooring ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Not specified</option>
                {FLOORING_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {FLOORING_LABELS[opt]}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-32">
              <label htmlFor="property-max-occupants" className="mb-1 block text-xs font-medium text-gray-600">
                Most people
              </label>
              <input
                id="property-max-occupants"
                name="max_occupants"
                type="number"
                min="1"
                max="20"
                step="1"
                defaultValue={p.max_occupants ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="w-40">
              <label htmlFor="property-parking-fee" className="mb-1 block text-xs font-medium text-gray-600">
                Parking fee a month
              </label>
              <input
                id="property-parking-fee"
                name="parking_fee"
                inputMode="decimal"
                defaultValue={p.parking_fee_cents != null ? String(p.parking_fee_cents / 100) : ""}
                placeholder={
                  p.parking_fee_cents == null && effectiveFeatures.parking_fee_cents != null
                    ? `Your usual: ${parkingFeeLabel(effectiveFeatures.parking_fee_cents)}`
                    : "0 if included"
                }
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-4">
            <div className="w-full sm:w-80">
              <label htmlFor="property-nearby" className="mb-1 block text-xs font-medium text-gray-600">
                Nearby
              </label>
              <input
                id="property-nearby"
                name="nearby"
                maxLength={NEARBY_MAX}
                defaultValue={p.nearby ?? ""}
                placeholder={
                  !p.nearby && effectiveFeatures.nearby ? `Your usual: ${effectiveFeatures.nearby}` : "Close to Walkerville, bus on Ottawa St"
                }
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="w-full sm:w-64">
              <label htmlFor="property-exposure-view" className="mb-1 block text-xs font-medium text-gray-600">
                View
              </label>
              <input
                id="property-exposure-view"
                name="exposure_view"
                maxLength={EXPOSURE_VIEW_MAX}
                defaultValue={p.exposure_view ?? ""}
                placeholder="Park view"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <p className="mb-2 mt-4 text-xs font-medium text-gray-600">Windows face</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {EXPOSURE_OPTIONS.map((key) => (
              <label key={key} className="flex items-center gap-1.5 text-sm text-gray-700">
                <input type="checkbox" name="exposure" value={key} defaultChecked={(p.exposure ?? []).includes(key)} />
                {EXPOSURE_LABELS[key]}
              </label>
            ))}
          </div>
          <p className="mb-2 mt-4 text-xs font-medium text-gray-600">
            Appliances
            {!(p.appliances && p.appliances.length) && effectiveFeatures.appliances && effectiveFeatures.appliances.length ? (
              <span className="ml-2 font-normal text-gray-400">Your usual: {appliancesLabel(effectiveFeatures.appliances)}</span>
            ) : null}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {APPLIANCE_KEYS.map((key) => (
              <label key={key} className="flex items-center gap-1.5 text-sm text-gray-700">
                <input type="checkbox" name="appliances" value={key} defaultChecked={(p.appliances ?? []).includes(key)} />
                {APPLIANCE_LABELS[key]}
              </label>
            ))}
          </div>
        </fieldset>

        {/* --- Unit details --- */}
        <fieldset className="border-t border-gray-100 pt-4">
          <legend className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Unit details
          </legend>
          <div className="flex flex-wrap gap-4">
            <div className="w-44">
              <label
                htmlFor="property-unit-type"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Unit type
              </label>
              <select
                id="property-unit-type"
                name="unit_type"
                defaultValue={p.unit_type ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Not specified</option>
                {UNIT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {unitTypeLabel(opt)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-400">
                Rides along to the portals (e.g. Kijiji posts it as this type).
              </p>
            </div>
            <div className="w-56">
              <label
                htmlFor="property-structure-type"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Structure
              </label>
              <select
                id="property-structure-type"
                name="structure_type"
                defaultValue={p.structure_type ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Unknown</option>
                {STRUCTURE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {structureTypeLabel(opt)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-400">
                Used only to keep owner/mechanical reminders relevant.
              </p>
            </div>
            <div className="w-44">
              <label
                htmlFor="property-for-rent-by"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Listed by
              </label>
              <select
                id="property-for-rent-by"
                name="for_rent_by"
                defaultValue={p.for_rent_by ?? "owner"}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {FOR_RENT_BY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {forRentByLabel(opt)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-400">
                Who the listing is posted by. Defaults to owner.
              </p>
            </div>
            <div className="w-40">
              <label
                htmlFor="property-available-date"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Available date
              </label>
              <input
                id="property-available-date"
                name="available_date"
                type="date"
                defaultValue={p.available_date ?? ""}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-gray-400">Blank = available now</p>
            </div>
            <div className="w-28">
              <label
                htmlFor="property-sqft"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Size (sq ft)
              </label>
              <input
                id="property-sqft"
                name="sqft"
                type="number"
                step="1"
                min="0"
                defaultValue={p.sqft ?? ""}
                placeholder="850"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              {p.sqft_estimated ? (
                <p className="mt-1 text-xs text-amber-700">
                  Estimated from similar rentals. Change it if you know the real size.
                </p>
              ) : !p.sqft ? (
                <p className="mt-1 text-xs text-gray-500">Leave it blank and we estimate it.</p>
              ) : null}
            </div>
            <div className="w-32">
              <label
                htmlFor="property-floor"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Floor
              </label>
              <input
                id="property-floor"
                name="floor"
                defaultValue={p.floor ?? ""}
                placeholder="2nd"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="w-44">
              <label
                htmlFor="property-laundry"
                className="mb-1 block text-xs font-medium text-gray-600"
              >
                Laundry
              </label>
              <select
                id="property-laundry"
                name="laundry"
                defaultValue={p.laundry ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Not specified</option>
                {LAUNDRY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {laundryLabel(opt)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </fieldset>

        {/* --- Amenities --- */}
        <fieldset className="border-t border-gray-100 pt-4">
          <legend className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Amenities
          </legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {(
              [
                ["air_conditioning", "Air conditioning", p.air_conditioning],
                ["balcony", "Balcony", p.balcony],
                ["furnished", "Furnished", p.furnished],
              ] as const
            ).map(([name, label, checked]) => (
              <label
                key={name}
                className="flex cursor-pointer items-center gap-2 text-sm text-gray-700"
              >
                <input
                  type="checkbox"
                  name={name}
                  defaultChecked={checked}
                  className="h-4 w-4 rounded border-gray-300"
                />
                {label}
              </label>
            ))}
          </div>

          {/* --- Pets (structured policy 0045; inheritable 0050) --- */}
          {/* S726: "Add pet policy" lands here, not on the address at the top. */}
          <div
            id="property-pets"
            className="mt-4 scroll-mt-6 rounded-lg border border-gray-100 bg-gray-50/60 p-3"
          >
            <p className="mb-2 text-xs font-medium text-gray-600">Pets welcome</p>
            <p className="mb-3 text-xs text-gray-400">
              Leave a field on &ldquo;Your usual&rdquo; to use your{" "}
              <Link
                href="/dashboard/properties/standard-policy"
                className="underline hover:text-gray-600"
              >
                standard pet policy
              </Link>
              ; set one here only if this unit differs.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-sm text-gray-600">Cats</span>
                <select
                  name="pets_cats"
                  defaultValue={boolToSelect(p.pets_cats)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">
                    Your usual: {petInheritWord(policyProfile?.pets_cats)}
                  </option>
                  <option value="true">Welcome</option>
                  <option value="false">Not welcome</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm text-gray-600">Dogs</span>
                <select
                  name="pets_dogs"
                  defaultValue={boolToSelect(p.pets_dogs)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">
                    Your usual: {petInheritWord(policyProfile?.pets_dogs)}
                  </option>
                  <option value="true">Welcome</option>
                  <option value="false">Not welcome</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm text-gray-600">
                  Dog size limit
                </span>
                <select
                  name="pets_dog_size"
                  defaultValue={p.pets_dog_size ?? ""}
                  className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">
                    Your usual: {dogSizeLabel(policyProfile?.pets_dog_size) ?? "no limit"}
                  </option>
                  {DOG_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {dogSizeLabel(opt)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label htmlFor="property-pets-notes" className="sr-only">
              Pet notes
            </label>
            <input
              id="property-pets-notes"
              name="pets_notes"
              defaultValue={p.pets_notes ?? ""}
              placeholder="Pet notes (optional), e.g. 1 pet max, no aggressive breeds"
              className="mt-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-gray-400">
              Advertised pet preference for the listing and feed. In Ontario a
              &ldquo;no pets&rdquo; lease clause is void (RTA s.14), this is a
              listing/screening field, not an enforceable rule.
            </p>
          </div>
        </fieldset>

        {/* --- Utilities included in rent (inheritable 0050) --- */}
        <fieldset className="border-t border-gray-100 pt-4">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Utilities included in rent
          </legend>
          <p className="mb-3 text-xs text-gray-400">
            Leave a utility on &ldquo;Your usual&rdquo; to use your{" "}
            <Link
              href="/dashboard/properties/standard-policy"
              className="underline hover:text-gray-600"
            >
              standard policy
            </Link>
            ; pick &ldquo;Tenant pays&rdquo; only where this unit differs.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(
              [
                ["heat_included", "Heat", p.heat_included, policyProfile?.heat_included],
                ["hydro_included", "Hydro", p.hydro_included, policyProfile?.hydro_included],
                ["water_included", "Water", p.water_included, policyProfile?.water_included],
              ] as const
            ).map(([name, label, value, inherited]) => (
              <label key={name} className="block">
                <span className="mb-1 block text-sm text-gray-600">{label}</span>
                <select
                  name={name}
                  defaultValue={boolToSelect(value)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">
                    Your usual: {utilInheritWord(inherited)}
                  </option>
                  <option value="true">Included</option>
                  <option value="false">Tenant pays</option>
                </select>
              </label>
            ))}
          </div>
        </fieldset>

        {/* --- Standard policy (0048) — inherited from the building profile --- */}
        <fieldset className="border-t border-gray-100 pt-4">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Standard policy
          </legend>
          <p className="mb-3 text-xs text-gray-400">
            &ldquo;Your usual&rdquo; is what you set in your{" "}
            <Link
              href="/dashboard/properties/standard-policy"
              className="underline hover:text-gray-600"
            >
              standard policy
            </Link>{" "}
            for the building, or for all your rentals. Change one here only if
            this unit differs.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                Lease term
              </span>
              <select
                name="lease_term"
                defaultValue={p.lease_term ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">
                  Your usual: {leaseTermLabel(policyProfile?.lease_term) ?? "1-year lease"}
                </option>
                {LEASE_TERM_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {leaseTermLabel(opt)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                Air conditioning
              </span>
              <select
                name="ac_type"
                defaultValue={p.ac_type ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">
                  Your usual:{" "}
                  {acTypeLabel(policyProfile?.ac_type)
                    ? acTypeLabel(policyProfile?.ac_type)
                    : policyProfile?.ac_type === "none"
                      ? "no A/C"
                      : "not set"}
                </option>
                {AC_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === "none" ? "No air conditioning" : `A/C: ${acTypeLabel(opt)}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                Air conditioning note, if any
              </span>
              <input
                name="ac_notes"
                defaultValue={p.ac_notes ?? ""}
                maxLength={140}
                placeholder="e.g. Bring a portable unit sized for the wall sleeve"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                Smoking
              </span>
              <select
                name="smoking"
                defaultValue={p.smoking ?? ""}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">
                  Your usual: {smokingLabel(policyProfile?.smoking) ?? "not set"}
                </option>
                {SMOKING_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {smokingLabel(opt)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">
                On-site management
              </span>
              <select
                name="on_site_management"
                defaultValue={
                  p.on_site_management == null
                    ? ""
                    : p.on_site_management
                      ? "true"
                      : "false"
                }
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">
                  Your usual:{" "}
                  {policyProfile?.on_site_management == null
                    ? "not set"
                    : policyProfile.on_site_management
                      ? "Yes"
                      : "No"}
                </option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </label>
          </div>
        </fieldset>

        {/* --- Internal (operator-only) --- */}
        <fieldset className="border-t border-gray-100 pt-4">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Internal
          </legend>
          <p className="mb-3 text-xs text-gray-400">
            Not shown to renters.
          </p>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              name="has_smart_lock"
              defaultChecked={p.has_smart_lock}
              className="mt-0.5 h-4 w-4 rounded border-gray-300"
            />
            <span>
              {smartLockLabel(true)}
              <span className="block text-xs text-gray-500">
                Sends the operator smart-lock battery reminder when that reminder
                is turned on for this company.
              </span>
            </span>
          </label>
        </fieldset>

          </div>
        </details>

        <button
          type="submit"
          className={PRIMARY_ACTION_CLASS}
          style={{ backgroundColor: "var(--brand-color)" }}
        >
          Save changes
        </button>
      </form>

      </TabPanel>

      <TabPanel
        tabId="market"
        label="Photos and link"
        done={marketStep?.state === "done"}
      >

      <div
        id="share"
        className="mb-6 scroll-mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
      >
        <div className="mb-3 flex items-center gap-2.5">
          <IconTile size="sm"><Icons.link className="h-4 w-4" /></IconTile>
          <h3 className="text-sm font-semibold text-gray-900">
            Public listing link
          </h3>
        </div>
        <p className="mb-3 text-xs text-gray-500">
          {linkIsLive
            ? "Share this branded page on Kijiji, Facebook, and email. Inquiries land straight in your renter list."
            : publicPageShowsUnavailable
              ? "This public page can be previewed, but it tells renters the unit is unavailable and does not accept inquiries or viewing bookings."
            : "Once this rental is Live, its branded page can be shared on Kijiji, Facebook, and email and inquiries land straight in your renter list."}
        </p>
        {shareNotice && (
          <p
            className={`mb-3 rounded-lg border px-3 py-2 text-xs ${
              shareNotice.tone === "warning"
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-amber-200 bg-amber-50 text-amber-800"
            }`}
          >
            {shareNotice.text}
          </p>
        )}
        {/* Only expose Copy when the page is bookable. Leased/paused pages can be
            previewed as unavailable, but should not be handed out as inquiry links. */}
        {linkIsLive ? (
          <CopyLink url={publicUrl} />
        ) : publicPageShowsUnavailable ? (
          <a
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            className={SECONDARY_ACTION_CLASS}
          >
            Open unavailable page -&gt;
          </a>
        ) : null}

        {showReadiness && (() => {
          // Photos aren't a hard share gate (a live, described rental is still
          // shareable), but a photo-less page is weak for broad distribution, so
          // we surface it distinctly rather than as a quiet "recommended" row.
          const photosMissing =
            readiness.checks.find((c) => c.key === "photos")?.ok === false;
          return (
          <div className="mt-4 border-t border-gray-100 pt-4">
            <div className="mb-2.5 flex items-center gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Before you share
              </h4>
              {readiness.readyToShare ? (
                photosMissing ? (
                  // Required checks pass, but a photo-less page reads poorly when
                  // shared widely, so don't present a flat "Ready to share" - flag
                  // photos as the gap before broad distribution (Codex QA #5).
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                    Add photos before sharing widely
                  </span>
                ) : (
                  <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700">
                    Ready to share
                  </span>
                )
              ) : (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                  {readiness.requiredOutstanding}{" "}
                  {readiness.requiredOutstanding === 1 ? "thing" : "things"} to
                  finish
                </span>
              )}
            </div>
            <ul className="space-y-1.5">
              {readiness.checks.map((c) => (
                <li key={c.key} className="flex items-start gap-2 text-xs">
                  <span
                    aria-hidden
                    className={`mt-px font-semibold ${
                      c.ok
                        ? "text-green-600"
                        : c.required || c.key === "photos"
                          ? "text-amber-600"
                          : "text-gray-300"
                    }`}
                  >
                    {c.ok ? "✓" : "○"}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={
                        c.ok ? "text-gray-600" : "font-medium text-gray-900"
                      }
                    >
                      {c.label}
                    </span>
                    {!c.required && (
                      <span className="text-gray-400"> · recommended</span>
                    )}
                    {!c.ok && (
                      <span className="mt-0.5 block text-gray-500">
                        {c.hint}
                        {c.key === "photos" && (
                          <>
                            {" "}
                            <PhotoUploadLink
                              className="font-medium text-brand underline"
                            >
                              Add photos →
                            </PhotoUploadLink>
                          </>
                        )}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          );
        })()}
      </div>

      {/* S792: the market rent card shows once, beside the rent on Edit listing. */}

      {/* --- Marketing kit (Tier A, Growth+) --- */}
      <MarketingKitCard
        locked={!marketingEnabled}
        notLive={!linkIsLive}
        notLiveTitle={promotionGuard?.title}
        notLiveBody={promotionGuard?.kitBody}
        landingUrl={marketingKit.landingUrl}
        qrSvg={marketingQrSvg}
        combinedText={marketingKit.combinedText}
        postChecklist={marketingKit.postChecklist}
        qrFilename={marketingQrFilename}
        feedStatus={marketingFeedStatus}
      />

      {/* S702: 15-second video ad from the rental's photos */}
      {photoRows.length > 0 && (
        <VideoAdCard
          propertyId={p.id}
          photoUrls={photoRows.map((ph) => ph.url)}
          rentCents={p.rent_cents}
          beds={p.beds}
          baths={p.baths}
          address={publicAddressLabel({ address: p.address, mode: p.address_display_mode })}
        />
      )}

      {linkIsLive && (
        <MessageReplyCard
          reply={buildRenterMessageReply({
            publicUrl,
            phone: org?.public_contact_phone ?? null,
            hasViewingTimes,
          })}
        />
      )}

      {/* --- Listing copy for each channel --- */}
      <ListingCopyCard
        tabs={shownCopyTabs}
        descriptionThin={descriptionThin}
        notLive={!linkIsLive}
        notLiveIntro={promotionGuard?.intro}
        notLiveTitle={promotionGuard?.title}
        notLiveBody={promotionGuard?.body}
      />

      <PhotoManager
        propertyId={p.id}
        initialPhotos={photoRows}
        photoCap={photoCap}
        storageUpsell={storageUpsell}
      />

      {showBlastCard && (
        <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h3 className="mb-1 text-sm font-semibold text-amber-900">
            Price dropped - notify past renters
          </h3>
          <p className="mb-3 text-xs text-amber-800">
            You reduced the rent from{" "}
            <span className="line-through">
              {formatRentLabel(p.price_drop_pending_cents)}
            </span>{" "}
            to <strong>{formatRentLabel(p.rent_cents)}</strong>.{" "}
            {eligibleCount} {eligibleCount === 1 ? "renter" : "renters"} who
            inquired earlier {eligibleCount === 1 ? "hasn't" : "haven't"} been
            told yet. Email them a branded alert with a link back to the listing.
          </p>
          <form action={blastPriceDrop}>
            <input type="hidden" name="id" value={p.id} />
            <button
              type="submit"
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700"
            >
              Notify {eligibleCount}{" "}
              {eligibleCount === 1 ? "renter" : "renters"} of the price drop
            </button>
          </form>
        </div>
      )}

      {/* --- Waiting list (S457) --- */}
      <div className="mt-6">
        <WaitlistCard
          propertyId={p.id}
          entries={waitlistEntries}
          locked={!waitlistEnabled}
          propertyAvailable={p.status === "available"}
          matchingCount={waitlistMatchingCount}
          flash={searchParams.waitlist}
        />
      </div>

      </TabPanel>

      <TabPanel
        tabId="distribute"
        label="Get online"
        anchorId="distribute"
        done={distributeChannelCards.some(
          (c) =>
            c.status.value === "posted" || c.status.value === "needs_refresh",
        )}
      >
        <DistributeTab
          siteAccountLabels={Object.fromEntries(
            [...channelAccountByKey].map(([k, v]) => [k, v.externalAccountLabel]),
          )}
          propertyId={p.id}
          basics={getOnlineBasics}
          linkIsLive={linkIsLive}
          addFormKey={String(searchParams.pn ?? "new")}
          today={distributeToday}
          setupOutstanding={setupOutstandingCount}
          canSetLive={normalizedStatus !== "leased"}
          listingPacket={listingPacketReadiness}
          channelCards={distributeChannelCards}
          otherPosts={distributeOtherPosts}
          promotionNote={promotionGuard?.postingBody ?? null}
          launchRun={launchRun}
          replyInputs={replyInputs}
          runNotice={distributeRunNotice}
          totalInquiryCount={leadRows.length}
          publishEverywhereCopilotEnabled={publishEverywhereCopilotEnabled}
          stepClarityLiveEnabled={stepClarityLiveEnabled}
          wizardEnabled={distributionWizardEnabled()}
          shownChannelKeys={shownChannelKeys}
          marketplaceKit={marketplaceKit}
          kijijiKit={kijijiKit}
          siteKits={siteKits}
          renewDueKeys={renewDueKeys}
          brokerage={brokerage}
          robotPostingAllowed={robotPostingAccess.allowed}
          capNotes={capNotes}
          rentalsSlotChoice={rentalsSlotChoice}
          roomNotes={roomNotes}
          siteFacts={siteFacts}
          siteNotes={siteNotes}
          adPreview={adPreview}
          moreOpen={typeof searchParams.pageposts === "string"}
          more={
            <>
              {/* S762: Relist lives here on a live rental; the header keeps it for a leased one. */}
              {showRelistOneTap && normalizedStatus !== "leased" && (
                <Link
                  href={relistCtaHref}
                  className="inline-flex w-full items-center justify-center rounded-xl border border-gray-300 bg-white px-4 py-3 text-base font-semibold text-gray-800 hover:bg-gray-50 sm:w-auto"
                >
                  Relist or refresh this ad
                </Link>
              )}
              {/* S739 (review item 10): one "Keep it fresh" card. The weekly Page
                  posts switch shows only once the Page is connected (S705). */}
              <KeepFreshCard
                propertyId={p.id}
                rows={keepFreshRowList}
                weekly={
                  facebookPageEnabled && channelAccountByKey.get("facebook_feed")?.status === "connected"
                    ? {
                        on: pageWeeklyPostsOn,
                        pageName: channelAccountByKey.get("facebook_feed")?.externalAccountLabel ?? null,
                        needsLogin: false,
                        flash: typeof searchParams.pageposts === "string" ? searchParams.pageposts : undefined,
                      }
                    : null
                }
              />
              {/* S777 (PLAN-S775 Phase 5): searches the landlord opens; we never search the sites. */}
              <CopyCheckCard
                links={copyCheckLinks({
                  address: p.address,
                  rentCents: p.rent_cents,
                  beds: p.beds,
                  coverPhotoUrl: photoRows[0]?.url ?? null,
                })}
              />
            </>
          }
        />
      </TabPanel>

      {/* S710 audit: detectors, equipment and documents are a post-lease job. */}
      {showPostLease && (
      <TabPanel tabId="assets" label="Safety & appliances">

      <CollapsibleSection
        id="detectors"
        title="Detectors"
        status={
          detectorViews.length === 0
            ? "Not logged"
            : detectorAttention > 0
              ? `${detectorAttention} need attention`
              : `${detectorViews.length} logged`
        }
        done={detectorViews.length > 0 && detectorAttention === 0}
      >
        <DetectorsSection propertyId={p.id} detectors={detectorViews} />
      </CollapsibleSection>

      <CollapsibleSection
        id="equipment"
        title="Equipment"
        status={
          equipmentViews.length === 0
            ? "Not logged"
            : equipmentAttention > 0
              ? `${equipmentAttention} need attention`
              : `${equipmentViews.length} logged`
        }
        done={equipmentViews.length > 0 && equipmentAttention === 0}
      >
        <EquipmentSection
          propertyId={p.id}
          equipment={equipmentViews}
          labelPrefill={equipmentLabelFromQuery(searchParams as Record<string, string | undefined>)}
          scanNote={searchParams.eqscan && searchParams.eqscan !== "ok" ? (EQUIPMENT_SCAN_NOTE[searchParams.eqscan] ?? null) : null}
        />
      </CollapsibleSection>

      <CollapsibleSection
        id="seasonal-steps"
        title="Seasonal steps for tenants"
        status={
          seasonalStepViews.length === 0
            ? "None saved"
            : `${seasonalStepViews.length} saved`
        }
        done={seasonalStepViews.length > 0}
      >
        <SeasonalStepsSection
          propertyId={p.id}
          saved={seasonalStepViews}
          photos={stepPhotoOptions}
          flash={searchParams.steps ?? null}
        />
      </CollapsibleSection>

      <CollapsibleSection
        id="appliances"
        title="Appliances"
        status={
          applianceViews.length === 0
            ? "Not logged"
            : applianceAttention > 0
              ? `${applianceAttention} need attention`
              : `${applianceViews.length} logged`
        }
        done={applianceViews.length > 0 && applianceAttention === 0}
      >
        <AppliancesSection
          propertyId={p.id}
          appliances={applianceViews}
          prefill={appliancePrefillFromQuery(searchParams)}
          pendingDocId={pendingDocIdFromQuery(searchParams)}
          scanStatus={searchParams.scan ?? null}
          scanExpense={scanExpensePrefillFromQuery(searchParams)}
          expenseStatus={searchParams.scanexp ?? null}
        />
      </CollapsibleSection>

      {canManagePropertyDocuments && (
        <CollapsibleSection
          id="documents"
          title="Documents"
          status={
            propertyDocuments.length === 0
              ? "Not stored"
              : `${propertyDocuments.length} stored`
          }
          done={propertyDocuments.length > 0}
        >
          <PropertyDocumentsSection
            propertyId={p.id}
            documents={propertyDocuments}
            flash={searchParams.docs ?? null}
          />
        </CollapsibleSection>
      )}

      </TabPanel>
      )}

      <TabPanel
        tabId="inquiries"
        label="Renters"
        anchorId="inquiries"
        badge={leadRows.length}
        done={stepOf("inquiries")?.state === "done"}
      >

      {leadRows.length === 0 ? (
        <EmptyState
          icon={<Icons.users />}
          title="No inquiries yet"
          description={
            linkIsLive
              ? "Share the public listing link above to start collecting inquiries."
              : publicPageShowsUnavailable
                ? "This rental is not accepting inquiries in its current status. Set it Live again when you're ready for renters."
              : "Set this rental to Live (in the form above) to share its public link and start collecting inquiries."
          }
        />
      ) : (
        <>
        {/* S742g: open requests first, one line per person; closed ones folded. */}
        {renterGroups.open.length === 0 ? (
          <p className="rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600 shadow-sm">
            No open requests on this rental.
          </p>
        ) : (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          {renterGroups.open.map(({ row: l, requests }) => (
            <li key={l.id}>
              <Link
                href={`/dashboard/leads/${l.id}`}
                className="flex items-center justify-between px-4 py-3 hover:bg-gray-50"
              >
                <span className="text-gray-900">
                  {l.name || l.email || "Unnamed renter"}
                  {requests > 1 && (
                    <span className="ml-2 text-xs text-gray-500">asked {requests} times</span>
                  )}
                </span>
                <StatusChip tone={leadStatusTone(l.status)}>
                  {statusLabel(l.status)}
                </StatusChip>
              </Link>
            </li>
          ))}
        </ul>
        )}
        {renterGroups.closed.length > 0 && (
          <details className="mt-3 rounded-2xl border border-gray-200 bg-white shadow-sm">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-gray-700">
              {renterGroups.closed.length} closed: rented or no longer looking
            </summary>
            <ul className="divide-y divide-gray-100 border-t border-gray-100">
              {renterGroups.closed.map((l) => (
                <li key={l.id}>
                  <Link
                    href={`/dashboard/leads/${l.id}`}
                    className="flex items-center justify-between px-4 py-3 hover:bg-gray-50"
                  >
                    <span className="text-gray-700">{l.name || l.email || "Unnamed renter"}</span>
                    <StatusChip tone={leadStatusTone(l.status)}>{statusLabel(l.status)}</StatusChip>
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
        <Link
          href={`/dashboard/leads?property=${p.id}`}
          className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
        >
          View these in your inquiries list →
        </Link>
        </>
      )}

      </TabPanel>

      </TabbedSections>

      <details className="mt-6 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">
              More rental context
            </h3>
            <p className="mt-0.5 text-xs text-gray-500">
              How long it has been empty and what that costs you.
            </p>
          </div>
          <span className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700">
            Open
          </span>
        </summary>
        <div className="space-y-4 border-t border-gray-100 p-5">
          {normalizedStatus === "available" && vacancyUnit && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
                  Vacancy cost
                </span>
                <p className="text-sm font-semibold text-amber-950">
                  {vacancyUnit.days == null
                    ? "Vacancy start unknown"
                    : `Vacant ${vacancyUnit.days} ${
                        vacancyUnit.days === 1 ? "day" : "days"
                      }`}
                  {vacancyUnit.days != null && vacancyLostLabel
                    ? ` · about ${vacancyLostLabel} lost at asking so far`
                    : ""}
                </p>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-amber-800">
                {vacancyUnit.days == null
                  ? "Tracked from when you mark a rental available. Older available rentals keep an unknown start instead of a guessed vacancy date."
                  : vacancyLostLabel
                    ? "Estimated with asking rent divided by 30 days, so the number stays honest and easy to audit."
                    : "Add an asking rent to estimate dollars lost so far; the vacancy days are still tracked."}
              </p>
            </div>
          )}

          {/* S807: the old "Where this rental is" rail is replaced by the
              journey line at the top of the page (one line, never two). */}

          {nextAction && <NextActionCard action={nextAction} />}
        </div>
      </details>
    </div>
  );
}
