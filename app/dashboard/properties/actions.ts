"use server";

import { RENEW_MANAGE_PAGE } from "@/lib/keep-fresh";
import { cancelRentedUnitViewings } from "@/lib/showing-release";
import { actorLabel } from "@/lib/showing-cancel";
import { cleanArrivalNote, looksLikeAccessCode } from "@/lib/arrival-note";
import { cleanPhotoFolderUrl, photoSourceOf, pullResultParam, pullsFrom, splitShootLinks } from "@/lib/drive-import";
import { pullFolderPhotos } from "@/lib/photo-folder-pull-server";
import { processUploadedPhoto } from "@/lib/photo-touchup-upload-server";
import type { PhotoQualityFlag } from "@/lib/photo-quality";
import { dropboxListSharedTree, fetchDropboxSharedFile, getDropboxAccessToken } from "@/lib/dropbox-import-server";
import { parseGroupSize } from "@/lib/group-viewing";
import { countViewingTimes } from "@/lib/viewing-times-count";
import { feedPath } from "@/lib/feed-key";
import { SITES_SETUP_HREF } from "@/lib/sites-setup";
import { isHiddenForOrg, isRobotPostedChannel, usesDeskAllowance, robotRunsChannel } from "@/lib/posting-lanes";
import { readRobotPostingAccess, type RobotPostingAccess } from "@/lib/robot-posting-access";
import { queueOnFirstClick } from "@/lib/posting-autopilot";
import { robotSitesToPostAtSetLive, setLiveAudit } from "@/lib/set-live-posts";
import { applyDatedLineFix, expiredDatedLines } from "@/lib/dated-lines";
import { fixPriceText, priceTextMismatches, syncPriceInText } from "@/lib/listing-price-text";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { adDetailsChanged, adUpdatePlan, editableInPlace, editInPlaceAudit, updateRepostNote, updateTakedownAudit, type AdUpdatePlan, type LivePostRow } from "@/lib/ad-edits-follow";
import { queueRobotEdits } from "@/lib/robot-edit";
import { SITE_SIGNIN_LABEL, type SiteSigninChannel } from "@/lib/site-signin";
import { setLiveSiteNote, type SetLiveSiteNote } from "@/lib/set-live-cost-line";
import { EMPTY_COST_CAP } from "@/lib/distribution-channels";
import { loadPostingCoverage } from "@/lib/posting-coverage-load";
import { revalidatePath } from "next/cache";
import {
  normalizeExposure,
  normalizeAppliances,
  normalizeFlooring,
  parseRenovatedYear,
  parseMaxOccupants,
  parseDollarsToCents,
  cleanText,
  NEARBY_MAX,
  EXPOSURE_VIEW_MAX,
} from "@/lib/listing-details";
import { SISTER_FILL_FIELDS, sameBuilding, sisterFillPatch, type UnitFacts } from "@/lib/sister-unit-fill";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { tabFromReferer } from "@/lib/return-tab";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { orgHasSwitch } from "@/lib/platform-switches";
import { getCurrentOrg, type Org } from "@/lib/org";
import { deriveComingVacant, relistPlan } from "@/lib/coming-vacant";
import { localDateString } from "@/lib/leasing-snapshot";
import { requireCapability, getRoleForOrg } from "@/lib/membership";
import { roleCan } from "@/lib/roles";
import { PROPERTY_STATUSES } from "@/lib/pipeline";
import { pendingDropFrom, leadEligibleForPriceDrop } from "@/lib/price-drop";
import { sendPriceDropAlert } from "@/lib/email";
import {
  normalizeLaundry,
  normalizeDogSize,
  normalizeLeaseTerm,
  normalizeSmoking,
  normalizeAcType,
  normalizeUnitType,
  normalizeForRentBy,
  normalizeStructureType,
  normalizeAmenities,
  isParkingType,
  isHeatingType,
} from "@/lib/property-features";
import { parseMlsListing, emptyParsedListing, type ParsedListing } from "@/lib/mls-import";
import { applyAiListing, type ListingDraft } from "@/lib/listing-extract";
import { parseListing, selectListingImages, type ListingImage } from "@/lib/listing-extract-vision";
import type { VisionImageType } from "@/lib/lease-extract-vision";
import { normalizeVirtualTourUrl } from "@/lib/virtual-tour";
import {
  addPropertyV2DraftFromListing,
  draftFactsFromAddPropertyV2,
  type AddPropertyV2Draft,
} from "@/lib/add-property-v2";
import {
  isPortalKey,
  normalizePortal,
  normalizeListingStatus,
  normalizeUrl,
  normalizeText,
  normalizeDate,
  portalLabel,
  validateListingPost,
  reservableTrackerId,
} from "@/lib/listing-distribution";
import { normalizeRunItemStatus } from "@/lib/distribution-run";
import { loadQuestionSheet } from "@/lib/question-sheet-load";
import {
  applyQuestionSheetAnswers,
  sheetFormValuesFromFormData,
  type SheetFieldError,
} from "@/lib/question-sheet-save";
import type { QuestionKey } from "@/lib/question-sheet";
import {
  loadReservedListingPostIds,
  visibleListingPostCount,
  type ReservationCandidate,
} from "@/lib/listing-post-reservations";
import { normalizePartnerStatus } from "@/lib/distribution-partner";
import {
  isPublishStatus,
  isResolvedPublishStatus,
  legacyRunStatusForPublishStatus,
  normalizePublishChannel,
  normalizePublishStatus,
  normalizePublishMode,
  isPublishChannelKey,
  canRequestConcierge,
  conciergeRequestAuditForChannel,
  preparePublishChannel,
  type PublishChannelContext,
  type PublishChannelKey,
  type PublishPartnerState,
} from "@/lib/distribution-publish";
import {
  selectChannelPublishAutofireItems,
  instantAutofireChannelsForAccounts,
  type ChannelPublishAutofireAccountRow,
  type ChannelPublishAutofireRunItem,
} from "@/lib/channel-publish-autofire";
import type { ChannelAccountStatus } from "@/lib/distribution-capabilities";
import { isCopilotChannel } from "@/lib/distribution-capabilities";
import { recordVerificationAndAttempt } from "@/lib/distribution-verification-write";
import {
  apiAutomaticChannelOrNull,
  authorizeChannelAutomationCore,
  postFacebookPageNow,
  postInstagramNow,
} from "./distribution-actions";
import { igChannelEnabledForOrg } from "@/lib/facebook-page-oauth";
import { buildRelistRadarClockUpdate } from "@/lib/relist-radar";
import { buildShareReadiness, type ShareReadiness } from "@/lib/share-readiness";
import { feedSignal } from "@/lib/rental-readiness";
import { listingFeedReadiness } from "@/lib/listing-feed";
import {
  chooseAutoListingCopy,
  descriptionNeedsAutoDraft,
  deterministicAutoDescription,
  envFlagEnabled,
  descriptionLocation,
  missingDescriptionDetails,
} from "@/lib/auto-listing-copy";
import {
  autoDistributionChannels,
  autoDistributionEnabledForOrg,
  type AutoDistributionAccountRow,
} from "@/lib/auto-distribution";
import {
  getGeocodeProvider,
  parseLatLng,
  type GeocodeResult,
  type GeocodeSuggestion,
} from "@/lib/geocode";
import { payDueByProperty } from "@/lib/rental-list-view";
import { addressWithoutUnit, postalFromText } from "@/lib/postal-fill";
import { draftAutoListingDescriptionWithAi } from "@/lib/auto-listing-copy-ai";
import type { DraftFacts } from "@/lib/listing-description";
import {
  isPublicBookable,
  normalizePropertyStatus,
  type PropertyStatus,
} from "@/lib/listing-state";
import {
  archivePropertyStatusUpdate,
  hardDeletable,
  unarchivePropertyStatusUpdate,
} from "@/lib/property-archive";
import {
  validatePhotoUpload,
  extForType,
  photoStoragePath,
  planPhotoDirectUploads,
  normalizeConfirmedPhotoUploads,
  nextSortOrder,
  sortPhotos,
  reorder,
  coverAfterDelete,
  planPhotoClone,
  photoCloneResultParam,
  MAX_PHOTO_BYTES,
  type PhotoLike,
  type SourcePhoto,
  type PhotoUploadMetadata,
  type ConfirmedPhotoUploadInput,
} from "@/lib/photos";
import {
  parseImageUrls,
  validateImageUrl,
  isBlockedAddress,
  sniffImageType,
  nodeHasBrotliFix,
} from "@/lib/image-url-import";
import {
  parseDropboxFolderUrl,
  sortGalleryEntries,
  groupImagesByParentPath,
  leafFolderSummaries,
  normalizeFolderChoice,
  dropboxFilePath,
  type DropboxEntry,
  type DropboxLeafFolder,
} from "@/lib/dropbox-import";
import {
  photoCapForPlan,
  listingCapForPlan,
  isAnyPaidPlan,
  paidRentalLimitReached,
  canUseListingAiImport,
  hasEntitlement,
  conciergeMonthlyCap,
  freeCapLine,
  POSTING_ADDON_ON_SALE,
} from "@/lib/billing";
import { readActiveFillPackRentals } from "@/lib/fill-pack";
import { createHash } from "crypto";
import {
  validateDocumentUpload,
  documentStoragePath,
  defaultTitleFromFilename,
  extForType as documentExtForType,
} from "@/lib/documents";
import { DOCUMENTS_BUCKET, removeDocuments } from "@/lib/documents-server";
import { retentionUntil, pendingCaptureUntil } from "@/lib/document-retention";
import { parseAssetImage, isVisionImageType } from "@/lib/asset-capture-vision";
import { labelFieldsFromForm, equipmentLabelToQuery } from "@/lib/equipment-label";
import { plateFieldsToQuery, normalizePendingDocId, type AssetDraft } from "@/lib/asset-capture";
import { validateExpenseInput } from "@/lib/expenses";
import { parseMoneyToCents } from "@/lib/tenancy";
import { closeStaleConciergeItems } from "@/lib/concierge-stale-close-server";
import { resolveMarketplaceAdUrl } from "@/lib/marketplace-kit-server";
import { sqftToSave } from "@/lib/sqft-estimate-server";
import { copyBuildingPhotosTo, spreadBuildingPhotos } from "@/lib/building-photos-server";
import { handleLeaseupAdLifecycle } from "@/lib/leaseup-takedown";
import { notifyWaitingRentersRented } from "@/lib/rented-notice-server";
import { markLeaseWinner, setRentedBy } from "@/lib/lease-winner-server";
import { notifyAdsStillUp } from "@/lib/ads-still-up-server";
import { takeDownFacebookPagePosts } from "@/lib/facebook-page-takedown";
import { queueRobotTakedowns, robotTakedownPending } from "@/lib/robot-takedown";
import { pagePostTextChanged, updateFacebookPagePosts } from "@/lib/facebook-page-update";
import { isUnavailableStatus } from "@/lib/ads-still-up";
import {
  listChannelTileStatuses as listChannelTileStatusesFromAccounts,
  type ChannelTileStatusRow,
  type DistributionChannelAccountTileRow,
  type DistributionChannelSessionStatusRow,
} from "@/lib/distribution-channel-tile-statuses";
import { normalizeAddressDisplayMode } from "@/lib/address-privacy";
import {
  buildAfterLiveSummary,
  type AfterLiveLeadRow,
  type AfterLiveListingPostRow,
  type AfterLiveSummary,
} from "@/lib/after-live-summary";

const PHOTO_BUCKET = "property-photos";

function isRedirectSignal(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

function parseRentCents(raw: string): number | null {
  const v = raw.trim();
  if (!v) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function parseIntOrNull(raw: string): number | null {
  const v = raw.trim();
  if (!v) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

function parseFloatOrNull(raw: string): number | null {
  const v = raw.trim();
  if (!v) return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** A checkbox is present in FormData (value "on") only when checked. */
function parseCheckbox(formData: FormData, name: string): boolean {
  return formData.get(name) != null;
}

/**
 * A tri-state select: "true" -> true, "false" -> false, anything else (incl.
 * the empty "Inherit" option) -> null. Used by the standard-policy override
 * fields (0048) where null UNAMBIGUOUSLY means "inherit the org profile".
 */
function parseTriStateBool(formData: FormData, name: string): boolean | null {
  const raw = String(formData.get(name) ?? "").trim();
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

/** Normalize an HTML date input ("YYYY-MM-DD") to a value or null. */
function parseDateOrNull(raw: string): string | null {
  const v = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function parseNonNegativeInt(raw: string): number | null {
  const n = parseIntOrNull(raw);
  return n != null && n >= 0 ? n : null;
}

function textOrNull(raw: FormDataEntryValue | null): string | null {
  const v = typeof raw === "string" ? raw.trim() : "";
  return v || null;
}

type PropertyReferenceTable = "leads" | "tenancies" | "listing_posts";

async function countPropertyReferences(
  supabase: ReturnType<typeof createClient>,
  table: PropertyReferenceTable,
  orgId: string,
  propertyId: string,
): Promise<number> {
  const { count } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("property_id", propertyId);
  return count ?? 0;
}

// S681: a co-pilot RESERVATION (a url-less draft listing_posts row referenced
// by a run item) is deliberately HIDDEN from the where-posted tracker, so an
// operator can neither see it nor remove it. Counting it as a post made every
// property that ever entered the co-pilot permanently undeletable, with no
// control anywhere to clear the blocker.
//
// Count only what the operator can actually act on, using the SAME rule the
// tracker renders by (lib/listing-post-reservations). This is NOT a general
// loosening: a real tracked post still blocks the delete, which is the whole
// point of hardDeletable as a deletion safety guard.
async function countOperatorVisibleListingPosts(
  supabase: ReturnType<typeof createClient>,
  orgId: string,
  propertyId: string,
): Promise<number> {
  const { data } = await supabase
    .from("listing_posts")
    .select("id, status, url")
    .eq("organization_id", orgId)
    .eq("property_id", propertyId);
  const posts = (data ?? []) as ReservationCandidate[];
  if (posts.length === 0) return 0;
  const reserved = await loadReservedListingPostIds(posts, async (draftIds) => {
    const { data: refRows } = await supabase
      .from("distribution_run_items")
      .select("listing_post_id")
      .in("listing_post_id", draftIds);
    return ((refRows ?? []) as { listing_post_id: string | null }[]).map(
      (ref) => ref.listing_post_id,
    );
  });
  return visibleListingPostCount(posts, reserved);
}

function revalidatePropertyList() {
  revalidatePath("/dashboard/properties");
  revalidatePath("/dashboard");
}

function normalizeParkingType(raw: FormDataEntryValue | null): string | null {
  const v = typeof raw === "string" ? raw.trim() : "";
  return isParkingType(v) ? v : null;
}

function normalizeHeatingType(raw: FormDataEntryValue | null): string | null {
  const v = typeof raw === "string" ? raw.trim() : "";
  return isHeatingType(v) ? v : null;
}

function addPropertyV2DraftFromFormData(formData: FormData): AddPropertyV2Draft {
  return {
    address: String(formData.get("address") ?? ""),
    rent: String(formData.get("rent") ?? ""),
    beds: String(formData.get("beds") ?? ""),
    baths: String(formData.get("baths") ?? ""),
    unit_type: String(formData.get("unit_type") ?? ""),
    structure_type: String(formData.get("structure_type") ?? ""),
    available_date: String(formData.get("available_date") ?? ""),
    address_display_mode: String(formData.get("address_display_mode") ?? "full"),
    sqft: String(formData.get("sqft") ?? ""),
    floor: String(formData.get("floor") ?? ""),
    furnished: parseCheckbox(formData, "furnished"),
    lease_term: String(formData.get("lease_term") ?? ""),
    amenities: formData
      .getAll("amenities")
      .map((v) => String(v))
      .filter(Boolean),
    parking: String(formData.get("parking") ?? ""),
    parking_type: String(formData.get("parking_type") ?? ""),
    parking_count: String(formData.get("parking_count") ?? ""),
    heating_type: String(formData.get("heating_type") ?? ""),
    laundry: String(formData.get("laundry") ?? ""),
    air_conditioning: parseCheckbox(formData, "air_conditioning"),
    ac_type: String(formData.get("ac_type") ?? ""),
    balcony: parseCheckbox(formData, "balcony"),
    heat_included: String(formData.get("heat_included") ?? ""),
    hydro_included: String(formData.get("hydro_included") ?? ""),
    water_included: String(formData.get("water_included") ?? ""),
    internet_included: String(formData.get("internet_included") ?? ""),
    cable_included: String(formData.get("cable_included") ?? ""),
    pets_cats: String(formData.get("pets_cats") ?? ""),
    pets_dogs: String(formData.get("pets_dogs") ?? ""),
    pets_dog_size: String(formData.get("pets_dog_size") ?? ""),
    pets_notes: String(formData.get("pets_notes") ?? ""),
    smoking: String(formData.get("smoking") ?? ""),
    security_deposit: String(formData.get("security_deposit") ?? ""),
    income_requirement: String(formData.get("income_requirement") ?? ""),
    virtual_tour_url: String(formData.get("virtual_tour_url") ?? ""),
    video_url: String(formData.get("video_url") ?? ""),
    description: String(formData.get("description") ?? ""),
  };
}

function mapImageFailure(reason: "unconfigured" | "failed" | "empty" | "locked" | "limit") {
  if (reason === "unconfigured") return "Image prefill is not configured yet.";
  if (reason === "empty") return "Couldn't read listing details from those images.";
  if (reason === "locked") return "Image prefill is temporarily locked.";
  if (reason === "limit") return "Those images are too large or too many to read.";
  return "Reading the images didn't work just now.";
}

export type AddPropertyV2PrefillResult =
  | {
      ok: true;
      draft: AddPropertyV2Draft;
      filledFields: string[];
      source: "text" | "images";
    }
  | { ok: false; message: string };

export type AddPropertyV2DescriptionResult =
  | {
      ok: true;
      description: string;
      source: "ai" | "deterministic";
      /** S701: details the form collects that were blank, in plain words. */
      missing: string[];
    }
  | { ok: false; message: string };

/**
 * S779: door bands. A paid plan covers a number of rentals
 * (organizations.rental_cap, written by the Stripe webhook; null = no limit,
 * every grandfathered account). Adding, importing, duplicating or unarchiving
 * a rental past it goes to Billing with the move-up line instead. Counts every
 * unarchived rental, occupied or not (Noam 2026-11-10: "every rental").
 * Free keeps its one-live-rental rule at Set Live.
 */
async function guardPaidRentalCap(orgId: string, plan: string | null | undefined): Promise<void> {
  if (!isAnyPaidPlan(plan)) return;
  const supabase = createClient();
  const { data: capRow, error: capErr } = await supabase
    .from("organizations")
    .select("rental_cap")
    .eq("id", orgId)
    .maybeSingle();
  // Fail open: never block a landlord because the limit could not be read.
  if (capErr) return;
  const rentalCap = (capRow as { rental_cap?: number | null } | null)?.rental_cap ?? null;
  if (rentalCap == null) return;
  const { count, error } = await supabase
    .from("properties")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .is("archived_at", null);
  if (error) return;
  if (paidRentalLimitReached({ plan, rentalCap, rentals: count ?? 0 })) {
    redirect("/dashboard/billing?error=band_full#plans");
  }
}

export async function addProperty(formData: FormData) {
  // Property management is admin/operator only (locked seat model): a showing
  // helper can't create/edit/delete units, listing posts, or photos.
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const address = String(formData.get("address") ?? "").trim();
  if (!address) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  await guardPaidRentalCap(org.id, org.plan);

  const supabase = createClient();
  // organization_id is taken from the caller's own org; RLS WITH CHECK also
  // enforces it must be an org they belong to — no cross-tenant write possible.
  //
  // status='draft' = PRIVATE until reviewed (Codex re-review P2, S371): a bare
  // quick-add (address + maybe rent/beds/baths, no photos, no description) is not
  // share-ready, so it must not land Live/public by inheriting the column
  // default ('available'). This matches the MLS-import path, which already lands
  // as a draft "so nothing goes public until the operator reviews". The operator
  // sets it Live from the edit form once the listing is complete.
  const { data: inserted } = await supabase
    .from("properties")
    .insert({
      organization_id: org.id,
      status: "draft",
      address,
      rent_cents: parseRentCents(String(formData.get("rent") ?? "")),
      beds: parseIntOrNull(String(formData.get("beds") ?? "")),
      baths: parseFloatOrNull(String(formData.get("baths") ?? "")),
    })
    .select("id")
    .single();

  revalidatePath("/dashboard/properties");
  revalidatePath("/dashboard");

  // S409: if the operator picked photos on the add form, attach them in the SAME
  // step so a new listing never launches photoless (the diagnosed S408 conversion
  // leak — the hand-fix was uploading them separately afterward). The unit still
  // lands as a DRAFT regardless; photos are best-effort and never block the
  // create. When photos land, send the operator to the review page (like the MLS
  // import) to see the draft + Publish, reusing the existing ?photos / ?photoerr
  // banners; otherwise keep the list redirect that remounts + clears the form.
  const newId = (inserted as { id: string } | null)?.id ?? null;
  const files = photoFilesFromForm(formData);
  if (newId && files.length > 0) {
    const result = await uploadPhotosForProperty(supabase, org, newId, files, []);
    revalidatePath(`/dashboard/properties/${newId}`);
    if (result.ok) {
      redirect(`/dashboard/properties/${newId}?photos=${result.uploaded}`);
    }
    // Draft was still created; land on the review page with the reason so the
    // operator can re-add photos there via the uploader.
    redirect(`/dashboard/properties/${newId}?photoerr=${result.reason}`);
  }

  // Without photos, land the operator inside the unit details they just created.
  // If the insert failed to return an id, keep the list fallback so we never build
  // a /properties/null URL.
  if (newId) {
    // S712: a unit with no photos of its own starts with its building's photos.
    try {
      await copyBuildingPhotosTo(supabase, { orgId: org.id, propertyId: newId, address });
    } catch {
      // best-effort
    }
    redirect(`/dashboard/properties/${newId}?created=1`);
  }
  redirect(`/dashboard/properties?added=${Date.now().toString(36)}`);
}

/**
 * Realtor onboarding wedge (REAL-WORLD-INTAKE item M, S245): create a rental by
 * PASTING an existing MLS / realtor.ca listing instead of re-keying every field.
 *
 * Posture: the text comes from the OPERATOR (their own listing) and is parsed
 * locally by the PURE `parseMlsListing` — no scrape, no network call (same ToS
 * discipline as the syndication feed; the automated CREA/DDF pull is a separate
 * later increment). The import always lands as a DRAFT so nothing goes public
 * until the operator reviews the prefilled edit form and sets it Live. We carry
 * the count of prefilled fields forward as a review banner.
 *
 * Pets are deliberately NOT imported (the parser has no pet output): pets are an
 * RTA s.14 operator decision (S241), never inferred from listing prose.
 */
export async function importPropertyFromMls(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const pasted = String(formData.get("mls_text") ?? "");

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  await guardPaidRentalCap(org.id, org.plan);

  // Deterministic parse first (conservative, proven, no network) - always the
  // base. It fills whatever the MLS / realtor.ca label + column formats expose.
  let parsed = parseMlsListing(pasted);
  let aiAdded = 0;

  // AI listing-import backfill (Feature B, S428): DARK behind
  // LISTING_AI_IMPORT_ENABLED and gated on the org's plan entitlement (Growth+).
  // When enabled, a model reads the SAME pasted text and fills ONLY the fields
  // the deterministic parse left unset (applyAiListing — the regex result always
  // wins, the model never overwrites a confident value). This is the coverage
  // path for a NON-MLS source (a Kijiji / Facebook / PM-page blurb) whose free
  // prose the label/column parser can't read. Any model outcome other than a
  // usable draft (unconfigured / failed / empty) is swallowed and the operator
  // still gets their deterministic draft — the AI is strictly additive, never a
  // failure surface. When the flag is unset this block is inert and the action's
  // behavior is byte-identical to before.
  if (
    process.env.LISTING_AI_IMPORT_ENABLED &&
    canUseListingAiImport(org.plan) &&
    pasted.trim().length > 0
  ) {
    const result = await parseListing({ kind: "text", text: pasted });
    if (result.ok) {
      const { merged, added } = applyAiListing(parsed, result.draft);
      parsed = merged;
      aiAdded = added.length;
    }
  }

  // Land the draft (or bounce with a hint if nothing parsed) via the shared
  // finisher — the same insert + review-redirect the image path uses.
  await finishListingImport(org, parsed, aiAdded);
}

/**
 * Insert a reviewed-later DRAFT property from a parsed listing and redirect to
 * the review surface, or bounce the operator back with a hint when nothing
 * usable parsed out. Shared by both import paths (pasted MLS/PDF text and the
 * AI image import) so the 17-column insert and the redirect contract live in
 * ONE place. `aiAdded` = how many fields the AI backfill contributed (0 for a
 * pure deterministic parse). Always ends in a redirect (returns `never`).
 */
async function finishListingImport(
  org: { id: string },
  parsed: ParsedListing,
  aiAdded: number,
): Promise<never> {
  // Nothing usable parsed out (even after any AI backfill) — send the operator
  // back with a hint rather than creating an empty draft they have to delete.
  if (parsed.foundFields.length === 0) {
    redirect("/dashboard/properties?import=empty");
  }

  const supabase = createClient();
  // organization_id is the caller's own org; RLS WITH CHECK re-enforces it.
  // status='draft' = private until reviewed. Address may be missing from the
  // paste; use a clear placeholder so the required column is satisfied and the
  // operator knows to fill it in on the review screen.
  const { data: inserted } = await supabase
    .from("properties")
    .insert({
      organization_id: org.id,
      status: "draft",
      address: parsed.address ?? "New rental — add the address",
      rent_cents: parsed.rentCents,
      beds: parsed.beds,
      baths: parsed.baths,
      sqft: parsed.sqft,
      parking: parsed.parking,
      description: parsed.description,
      available_date: parsed.availableDate,
      virtual_tour_url: parsed.virtualTourUrl,
      air_conditioning: parsed.airConditioning,
      balcony: parsed.balcony,
      furnished: parsed.furnished,
      laundry: parsed.laundry,
      heat_included: parsed.heatIncluded,
      hydro_included: parsed.hydroIncluded,
      water_included: parsed.waterIncluded,
    })
    .select("id")
    .single();

  revalidatePath("/dashboard/properties");
  revalidatePath("/dashboard");

  if (!inserted) {
    // Insert failed (e.g. an RLS/permission edge) — don't 500, send a message.
    redirect("/dashboard/properties?import=failed");
  }
  const id = (inserted as { id: string }).id;
  // Land on the edit page (the review surface) with the prefilled-field count.
  // `ai` = how many of those fields the AI backfill contributed (0 when the flag
  // is off / no entitlement / nothing added); the review page can surface it, and
  // an unknown param is harmless if it doesn't.
  redirect(
    `/dashboard/properties/${id}?imported=${parsed.foundFields.length}&ai=${aiAdded}`,
  );
}

/**
 * AI listing import from IMAGE(S) (Feature B Slice 2, S430). The operator uploads
 * a photo / screenshot of a listing that only exists as a picture (no MLS text to
 * paste); a model reads the image(s) into the SAME ListingDraft the text path
 * produces, and we land a private Draft for review. There is no deterministic
 * base to fall back on for an image, so this whole path is AI-only and therefore
 * DARK behind LISTING_AI_IMPORT_ENABLED + the Growth+ entitlement, re-checked
 * here server-side (the UI only renders when enabled, but never trust the client).
 * Pets are NOT imported (RTA s.14 operator decision), same as the text path.
 */
export async function importListingFromImages(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  // Defense in depth: the page only renders this form when the flag + entitlement
  // are on, but a hand-posted request must hit the same gate.
  if (!process.env.LISTING_AI_IMPORT_ENABLED || !canUseListingAiImport(org.plan)) {
    redirect("/dashboard/properties?import=unavailable");
  }

  // Uploaded files arrive as web File objects; keep only non-empty ones.
  const files = formData
    .getAll("listing_images")
    .filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) {
    redirect("/dashboard/properties?import=empty");
  }

  // Pure selection decides which files (type/size/count/total caps) to send.
  const { keep } = selectListingImages(
    files.map((f) => ({ mimeType: f.type, sizeBytes: f.size })),
  );
  if (keep.length === 0) {
    redirect("/dashboard/properties?import=badimage");
  }

  const images: ListingImage[] = [];
  for (const i of keep) {
    const f = files[i];
    const bytes = Buffer.from(await f.arrayBuffer());
    // selectListingImages already validated the mime against VisionImageType.
    images.push({ base64: bytes.toString("base64"), mimeType: f.type as VisionImageType });
  }

  const result = await parseListing({ kind: "images", images });
  if (!result.ok) {
    // unconfigured => the key isn't set (still dark) or the images were unusable;
    // empty => the model read nothing; failed => network/HTTP. Map each to a
    // distinct, honest banner rather than a generic error.
    const reason =
      result.reason === "unconfigured"
        ? "unavailable"
        : result.reason === "empty"
          ? "aiempty"
          : "aifailed";
    redirect(`/dashboard/properties?import=${reason}`);
  }

  // No deterministic base for an image, so merge onto an empty ParsedListing; the
  // whole draft comes from the AI. finishListingImport handles the empty-guard,
  // insert, and review redirect. `added.length` == the fields the AI filled.
  const { merged, added } = applyAiListing(emptyParsedListing(), result.draft);
  await finishListingImport(org, merged, added.length);
}

export async function prefillAddPropertyV2(
  formData: FormData,
): Promise<AddPropertyV2PrefillResult> {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const imageFiles = formData
    .getAll("listing_images")
    .filter((f): f is File => f instanceof File && f.size > 0);
  if (imageFiles.length > 0) {
    if (!process.env.LISTING_AI_IMPORT_ENABLED || !canUseListingAiImport(org.plan)) {
      return {
        ok: false,
        message: "Image prefill is not available for this company yet.",
      };
    }

    const { keep } = selectListingImages(
      imageFiles.map((f) => ({ mimeType: f.type, sizeBytes: f.size })),
    );
    if (keep.length === 0) {
      return {
        ok: false,
        message: "Choose JPG, PNG, WebP, or GIF listing images up to 8 MB each.",
      };
    }

    const images: ListingImage[] = [];
    for (const i of keep) {
      const f = imageFiles[i];
      const bytes = Buffer.from(await f.arrayBuffer());
      images.push({ base64: bytes.toString("base64"), mimeType: f.type as VisionImageType });
    }
    const result = await parseListing({ kind: "images", images });
    if (!result.ok) {
      return { ok: false, message: mapImageFailure(result.reason) };
    }

    const { merged } = applyAiListing(emptyParsedListing(), result.draft);
    const prefill = addPropertyV2DraftFromListing(merged, result.draft);
    if (prefill.filledFields.length === 0) {
      return {
        ok: false,
        message: "Couldn't read listing details from those images.",
      };
    }
    return {
      ok: true,
      ...prefill,
      source: "images",
    };
  }

  const pasted = String(
    formData.get("listing_text") ?? formData.get("mls_text") ?? "",
  );
  if (!pasted.trim()) {
    return {
      ok: false,
      message: "Paste a listing or choose listing images first.",
    };
  }

  let parsed = parseMlsListing(pasted);
  let aiDraft: ListingDraft | null = null;
  if (process.env.LISTING_AI_IMPORT_ENABLED && canUseListingAiImport(org.plan)) {
    const result = await parseListing({ kind: "text", text: pasted });
    if (result.ok) {
      aiDraft = result.draft;
      parsed = applyAiListing(parsed, result.draft).merged;
    }
  }

  const prefill = addPropertyV2DraftFromListing(parsed, aiDraft);
  if (prefill.filledFields.length === 0) {
    return {
      ok: false,
      message:
        "Couldn't read any listing details from that text. Paste the full listing or start fresh.",
    };
  }
  return {
    ok: true,
    ...prefill,
    source: "text",
  };
}

export type GeocodeSuggestResult =
  | { ok: true; suggestions: GeocodeSuggestion[] }
  | { ok: false };

function geocodeQueryFromInput(input: FormData | string): string {
  return typeof input === "string"
    ? input.trim()
    : String(input.get("query") ?? input.get("address") ?? "").trim();
}

export async function geocodeSuggest(
  input: FormData | string,
): Promise<GeocodeSuggestResult> {
  if (!envFlagEnabled(process.env.ADD_PROPERTY_V2_ENABLED)) {
    return { ok: true, suggestions: [] };
  }
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const query = geocodeQueryFromInput(input);
  if (query.length < 3) return { ok: true, suggestions: [] };
  try {
    return {
      ok: true,
      suggestions: await getGeocodeProvider().autocomplete(query),
    };
  } catch {
    return { ok: false };
  }
}

export async function geocodeResolve(query: string): Promise<GeocodeResult | null> {
  if (!envFlagEnabled(process.env.ADD_PROPERTY_V2_ENABLED)) return null;
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const address = query.trim();
  if (address.length < 3) return null;
  try {
    return await getGeocodeProvider().geocode(address);
  } catch {
    return null;
  }
}

export async function draftAddPropertyV2Description(
  formData: FormData,
): Promise<AddPropertyV2DescriptionResult> {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const draft = addPropertyV2DraftFromFormData(formData);
  const facts = draftFactsFromAddPropertyV2(draft);
  const fallback = deterministicAutoDescription(facts);
  const aiDescription = await draftAutoListingDescriptionWithAi(facts, fallback, {
    location: descriptionLocation(draft.address),
  });
  const decision = chooseAutoListingCopy({
    enabled: true,
    currentDescription: null,
    facts,
    aiDescription,
  });
  if (!decision.description) {
    return {
      ok: false,
      message: "Add a few basics first - rent, beds, baths, and some feature details.",
    };
  }
  return {
    ok: true,
    description: decision.description,
    source: decision.source === "ai" ? "ai" : "deterministic",
    missing: missingDescriptionDetails(facts),
  };
}

// S829d: a rental saved with no postal code gets one from its address text,
// else from the geocoder (asked without the unit). Never blocks a save.
async function fillMissingPostalCode(
  supabase: ReturnType<typeof createClient>,
  propertyId: string,
  address: string,
): Promise<void> {
  try {
    let postal = postalFromText(address);
    if (!postal) {
      const hit = await getGeocodeProvider().geocode(addressWithoutUnit(address) || address);
      postal = postalFromText(hit?.formattedAddress);
    }
    if (!postal) return;
    await supabase.from("properties").update({ postal_code: postal }).eq("id", propertyId).is("postal_code", null);
  } catch {
    // best effort
  }
}

export async function createPropertyV2(formData: FormData) {
  if (!envFlagEnabled(process.env.ADD_PROPERTY_V2_ENABLED)) {
    redirect("/dashboard/properties");
  }

  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const address = String(formData.get("address") ?? "").trim();
  if (!address) redirect("/dashboard/properties/new?error=address");

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  await guardPaidRentalCap(org.id, org.plan);

  const petsCats = parseTriStateBool(formData, "pets_cats");
  const petsDogs = parseTriStateBool(formData, "pets_dogs");
  const petFriendly =
    petsCats === true || petsDogs === true
      ? true
      : petsCats === false && petsDogs === false
        ? false
        : null;
  const tourRaw = String(formData.get("virtual_tour_url") ?? "").trim();
  const videoRaw = String(formData.get("video_url") ?? "").trim();
  // S827b: the photo link box takes a Dropbox or Drive folder and an iGUIDE
  // (or Matterport, YouTube) tour, in any order.
  const shootLinks = splitShootLinks(String(formData.get("photo_folder_url") ?? ""));
  const virtualTourUrl = tourRaw ? normalizeVirtualTourUrl(tourRaw) : shootLinks.tour;
  const videoUrl = videoRaw ? normalizeVirtualTourUrl(videoRaw) : null;
  const amenities = normalizeAmenities(formData.getAll("amenities"));
  const coords =
    parseLatLng(formData.get("latitude"), formData.get("longitude")) ??
    (await geocodeResolve(address));

  const supabase = createClient();
  // S712: a blank size is estimated from similar rentals (marked as estimated).
  const sizeToSave = await sqftToSave(supabase, {
    orgId: org.id,
    address,
    beds: parseIntOrNull(String(formData.get("beds") ?? "")),
    typedSqft: parseIntOrNull(String(formData.get("sqft") ?? "")),
  });
  const { data: inserted } = await supabase
    .from("properties")
    .insert({
      organization_id: org.id,
      status: "draft",
      address,
      rent_cents: parseRentCents(String(formData.get("rent") ?? "")),
      beds: parseIntOrNull(String(formData.get("beds") ?? "")),
      baths: parseFloatOrNull(String(formData.get("baths") ?? "")),
      unit_type: normalizeUnitType(formData.get("unit_type")),
      // S724 (V251-02): set at creation, not only after saving.
      for_rent_by: normalizeForRentBy(formData.get("for_rent_by")),
      structure_type: normalizeStructureType(formData.get("structure_type")),
      address_display_mode: normalizeAddressDisplayMode(
        String(formData.get("address_display_mode") ?? ""),
      ),
      available_date: parseDateOrNull(String(formData.get("available_date") ?? "")),
      ...sizeToSave,
      floor: textOrNull(formData.get("floor")),
      furnished: parseCheckbox(formData, "furnished"),
      lease_term: normalizeLeaseTerm(formData.get("lease_term")),
      amenities: amenities.length > 0 ? amenities : null,
      parking: textOrNull(formData.get("parking")),
      parking_type: normalizeParkingType(formData.get("parking_type")),
      parking_count: parseNonNegativeInt(String(formData.get("parking_count") ?? "")),
      heating_type: normalizeHeatingType(formData.get("heating_type")),
      laundry: normalizeLaundry(formData.get("laundry")),
      air_conditioning: parseCheckbox(formData, "air_conditioning"),
      ac_type: normalizeAcType(formData.get("ac_type")),
      balcony: parseCheckbox(formData, "balcony"),
      heat_included: parseTriStateBool(formData, "heat_included"),
      hydro_included: parseTriStateBool(formData, "hydro_included"),
      water_included: parseTriStateBool(formData, "water_included"),
      internet_included: parseTriStateBool(formData, "internet_included"),
      cable_included: parseTriStateBool(formData, "cable_included"),
      pet_friendly: petFriendly,
      pets_cats: petsCats,
      pets_dogs: petsDogs,
      pets_dog_size: normalizeDogSize(formData.get("pets_dog_size")),
      pets_notes: textOrNull(formData.get("pets_notes")),
      smoking: normalizeSmoking(formData.get("smoking")),
      security_deposit_cents: parseRentCents(
        String(formData.get("security_deposit") ?? ""),
      ),
      income_requirement: textOrNull(formData.get("income_requirement")),
      virtual_tour_url: virtualTourUrl,
      video_url: videoUrl,
      description: textOrNull(formData.get("description")),
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
    })
    .select("id")
    .single();

  revalidatePath("/dashboard/properties");
  revalidatePath("/dashboard");

  const newId = (inserted as { id: string } | null)?.id ?? null;
  if (!newId) redirect("/dashboard/properties?import=failed");
  await fillMissingPostalCode(supabase, newId, address);

  // S827b: a Dropbox or Google Drive link on Add rental. The photos come in
  // from the link at full size, so nothing big rides this save.
  const folderRaw = shootLinks.folder ?? "";
  const folderUrl = folderRaw ? cleanPhotoFolderUrl(folderRaw) : null;
  if (folderUrl) {
    await supabase
      .from("properties")
      .update({ photo_source_url: folderUrl })
      .eq("id", newId)
      .eq("organization_id", org.id);
  }

  const files = photoFilesFromForm(formData);
  if (files.length === 0 && folderRaw) {
    const done = (v: string): never =>
      redirect(`/dashboard/properties/${newId}?created=1&folder=${v}#photo-folder`);
    if (!folderUrl) done("badlink");
    if (!pullsFrom(photoSourceOf(folderUrl))) {
      revalidatePath(`/dashboard/properties/${newId}`);
      done("saved");
    }
    const admin = createAdminClient();
    if (!admin) done("failed");
    const result =
      (await pullFolderPhotos({
        admin: admin!,
        organizationId: org.id,
        propertyId: newId,
        folderUrl: folderUrl as string,
        touchUp: false,
        markOnly: false,
      })) ?? { ok: false as const, reason: "badlink" as const };
    revalidatePath(`/dashboard/properties/${newId}`);
    done(pullResultParam(result));
  }
  if (files.length > 0) {
    const result = await uploadPhotosForProperty(supabase, org, newId, files, []);
    revalidatePath(`/dashboard/properties/${newId}`);
    if (result.ok) {
      redirect(
        `/dashboard/properties/${newId}?created=1&photos=${result.uploaded}`,
      );
    }
    redirect(
      `/dashboard/properties/${newId}?created=1&photoerr=${result.reason}#property-photos`,
    );
  }

  // S712: a unit with no photos of its own starts with its building's photos.
  try {
    await copyBuildingPhotosTo(supabase, { orgId: org.id, propertyId: newId, address });
  } catch {
    // best-effort; the landlord can still add photos
  }
  revalidatePath(`/dashboard/properties/${newId}`);
  redirect(`/dashboard/properties/${newId}?created=1`);
}

/**
 * S712i: the Free plan's one-live-rental cap, shared by every path that can
 * make a rental Live (publish, the edit form's Status, relist, unarchive).
 * True when making `propertyId` Live would go over the plan's cap. Counts the
 * org's OTHER non-archived live rentals; paid plans have no cap.
 */
async function liveRentalCapFull(
  supabase: ReturnType<typeof createClient>,
  org: { id: string; plan?: string | null } | null,
  propertyId: string,
): Promise<boolean> {
  const cap = listingCapForPlan(org?.plan);
  if (cap == null) return false;
  // S868e: a rental with an active Fill pack is never held back by the cap,
  // and does not count against it. A failed pack read is an empty set.
  const packed = await readActiveFillPackRentals(supabase, org?.id);
  if (packed.has(propertyId)) return false;
  let q = supabase
    .from("properties")
    .select("id")
    .eq("status", "available")
    .is("archived_at", null)
    .neq("id", propertyId);
  if (org?.id) q = q.eq("organization_id", org.id);
  const { data, error } = await q;
  // Fails closed: a read error counts as full, as a count of null would not.
  if (error || !data) return true;
  const others = (data as { id: string }[]).filter((r) => !packed.has(r.id)).length;
  return others >= cap;
}

// S724 (V251-24): a rental's own minimum notice, 0 to 336 hours; blank = the account's.
function parseViewingLeadHours(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Math.round(Number(s));
  return Number.isFinite(n) && n >= 0 && n <= 336 ? n : null;
}
function parseTriBool(v: FormDataEntryValue | null): boolean | null {
  const s = String(v ?? "").trim();
  return s === "true" ? true : s === "false" ? false : null;
}

export async function updateProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const address = String(formData.get("address") ?? "").trim();
  if (!id || !address) return;

  // S824f: the renter arrival note. Renters see it, so a note that reads like
  // a lockbox or door code is refused before anything saves.
  const arrivalNote = formData.has("renter_arrival_note")
    ? cleanArrivalNote(formData.get("renter_arrival_note"))
    : undefined;
  if (arrivalNote && looksLikeAccessCode(arrivalNote)) {
    redirect(`/dashboard/properties/${id}?arrival=code#showing-access`);
  }

  const statusRaw = String(formData.get("status") ?? "available");
  const status = (PROPERTY_STATUSES as readonly string[]).includes(statusRaw)
    ? statusRaw
    : "available";

  const newRent = parseRentCents(String(formData.get("rent") ?? ""));

  const supabase = createClient();

  // Read the prior rent + pending price-drop state so we can record a genuine
  // reduction (and keep the highest "from" price across successive drops). RLS
  // scopes this to the caller's org.
  const { data: prior } = await supabase
    .from("properties")
    .select("rent_cents, price_drop_pending_cents, status, organization_id, description, available_date, beds, baths, parking")
    .eq("id", id)
    .maybeSingle();
  const oldRent = (prior as { rent_cents: number | null } | null)?.rent_cents ?? null;
  const existingPending =
    (prior as { price_drop_pending_cents: number | null } | null)
      ?.price_drop_pending_cents ?? null;
  const nextPending = pendingDropFrom(oldRent, newRent, existingPending);
  // S847b: a rent change also changes the old rent where the ad text names it
  // (lib/listing-price-text). Only when this form carries the description.
  const submittedDescription = String(formData.get("description") ?? "").trim() || null;
  const priceSync = formData.has("description")
    ? syncPriceInText(submittedDescription, oldRent, newRent)
    : { text: submittedDescription, replaced: 0 };

  // Relist guard (S447 Codex P2): the Status dropdown is the power-user escape
  // hatch, but flipping a LEASED unit back to 'available' while it still has an
  // active/upcoming tenancy silently puts an occupied unit back on the market.
  // On a routine edit-form save we DON'T apply that transition (every other
  // field still saves); the property page surfaces a "Relist anyway" confirm
  // (relistLeasedProperty). An explicit confirm_relist=1 also passes it through.
  const priorStatus =
    (prior as { status: string | null } | null)?.status ?? null;
  let effectiveStatus = status;
  let relistBlocked = false;
  if (
    priorStatus === "leased" &&
    status === "available" &&
    String(formData.get("confirm_relist") ?? "") !== "1"
  ) {
    const { count: activeTenancies } = await supabase
      .from("tenancies")
      .select("id", { count: "exact", head: true })
      .eq("property_id", id)
      .in("status", ["active", "upcoming"]);
    if ((activeTenancies ?? 0) > 0) {
      effectiveStatus = "leased";
      relistBlocked = true;
    }
  }

  // S712i: the edit form's Status dropdown is a second way to go Live, so it
  // must respect the Free plan's live-rental cap too. Over the cap, every
  // other field still saves and the status stays as it was.
  let capBlocked = false;
  if (!relistBlocked && priorStatus !== "available" && effectiveStatus === "available") {
    const orgForCap = await getCurrentOrg();
    if (await liveRentalCapFull(supabase, orgForCap, id)) {
      effectiveStatus = (priorStatus as string | null) ?? "draft";
      capBlocked = true;
    }
  }

  // Structured pet policy (0045), now inheritable (0050): cats/dogs are tri-state
  // (true / false / null = inherit the building/org standard policy). The stored
  // pet_friendly master is written best-effort here, but is NO LONGER the
  // authoritative read — the public RPCs + S240 screening RESOLVE it from the
  // effective (inherited) cats/dogs (coalesce unit > building > org). Dog size is
  // its own inheritable field (null = inherit).
  const petsCats = parseTriStateBool(formData, "pets_cats");
  const petsDogs = parseTriStateBool(formData, "pets_dogs");
  const petsDogSize = normalizeDogSize(formData.get("pets_dog_size"));
  const petsNotes = String(formData.get("pets_notes") ?? "").trim() || null;
  // Best-effort stored master: a definite yes if either is explicitly welcome, a
  // definite no if both are explicitly not, else null (inherit) — resolved at read.
  const petFriendly =
    petsCats === true || petsDogs === true
      ? true
      : petsCats === false && petsDogs === false
        ? false
        : null;

  // Virtual tour / video URL (item S). Validate against the host allow-list
  // (lib/virtual-tour) before storing; a blank clears it, a non-tour-host link
  // is rejected (stored as the prior value left untouched would surprise — we
  // store null and flag it so the operator sees why it didn't take).
  const tourRaw = String(formData.get("virtual_tour_url") ?? "").trim();
  const virtualTourUrl = tourRaw ? normalizeVirtualTourUrl(tourRaw) : null;
  const tourRejected = tourRaw !== "" && virtualTourUrl === null;
  // The video link uses the same host allow-list as the add form.
  const videoRaw = String(formData.get("video_url") ?? "").trim();
  const videoUrl = videoRaw ? normalizeVirtualTourUrl(videoRaw) : null;
  const videoRejected = videoRaw !== "" && videoUrl === null;

  // S712: a blank size is estimated from similar rentals (marked as estimated);
  // a size the landlord types replaces the estimate.
  const priorOrgId = (prior as { organization_id?: string } | null)?.organization_id ?? null;
  const sizeToSave = priorOrgId
    ? await sqftToSave(supabase, {
        orgId: priorOrgId,
        address,
        beds: parseIntOrNull(String(formData.get("beds") ?? "")),
        typedSqft: parseIntOrNull(String(formData.get("sqft") ?? "")),
        excludePropertyId: id,
      })
    : { sqft: parseIntOrNull(String(formData.get("sqft") ?? "")), sqft_estimated: false };

  // S829d: an older rental with no postal code gets one on its next save.
  await fillMissingPostalCode(supabase, id, address);
  // RLS scopes the update to the caller's org; .eq("id") targets one row.
  await supabase
    .from("properties")
    .update({
      address,
      rent_cents: newRent,
      beds: parseIntOrNull(String(formData.get("beds") ?? "")),
      baths: parseFloatOrNull(String(formData.get("baths") ?? "")),
      parking: String(formData.get("parking") ?? "").trim() || null,
      description: priceSync.text,
      // Showing/access instructions for the assigned agent's handoff packet
      // (/agent/[token], Slice 3). Free-text: lockbox location, buzzer, parking,
      // "text before arriving", etc. Blank clears it.
      showing_instructions: String(formData.get("showing_instructions") ?? "").trim() || null,
      // S471: per-property override of the org showing arrival phone (the number
      // renters text/call on arrival). Blank clears -> falls back to the org default.
      showing_arrival_phone: String(formData.get("showing_arrival_phone") ?? "").trim() || null,
      ...(arrivalNote !== undefined ? { renter_arrival_note: arrivalNote } : {}),
      // S776 (0281): shut-offs and the like, shown on the tenant's repair link in an
      // emergency. Only written when the field is on the form.
      ...(formData.has("emergency_info")
        ? { emergency_info: String(formData.get("emergency_info") ?? "").trim().slice(0, 1000) || null }
        : {}),
      // S776b (0282): this rental's emergency phone (the super or manager); blank =
      // the account's Emergency phone.
      ...(formData.has("emergency_phone")
        ? { emergency_phone: String(formData.get("emergency_phone") ?? "").trim().slice(0, 40) || null }
        : {}),
      // S724 (V251-24): viewing rules for this rental. Blank = the account's.
      ...(formData.has("viewing_rules_present")
        ? {
            viewing_earliest_date: parseDateOrNull(String(formData.get("viewing_earliest_date") ?? "")),
            viewing_lead_hours: parseViewingLeadHours(formData.get("viewing_lead_hours")),
            viewing_requires_confirmation: parseTriBool(formData.get("viewing_requires_confirmation")),
            // S775: group viewings per rental (blank = the account's rule).
            viewing_group_size: parseGroupSize(formData.get("viewing_group_size")),
          }
        : {}),
      status: effectiveStatus,
      address_display_mode: normalizeAddressDisplayMode(
        String(formData.get("address_display_mode") ?? ""),
      ),
      price_drop_pending_cents: nextPending,
      // Unit-level fields
      available_date: parseDateOrNull(String(formData.get("available_date") ?? "")),
      virtual_tour_url: virtualTourUrl,
      ...sizeToSave,
      floor: String(formData.get("floor") ?? "").trim() || null,
      // Kijiji autopilot field map (S550): unit_type is nullable (unset -> the
      // worker falls back to apartment); for_rent_by is NOT NULL, so the
      // normalizer never returns null (missing/invalid -> 'owner').
      unit_type: normalizeUnitType(formData.get("unit_type")),
      for_rent_by: normalizeForRentBy(formData.get("for_rent_by")),
      structure_type: normalizeStructureType(formData.get("structure_type")),
      laundry: normalizeLaundry(formData.get("laundry")),
      air_conditioning: parseCheckbox(formData, "air_conditioning"),
      balcony: parseCheckbox(formData, "balcony"),
      furnished: parseCheckbox(formData, "furnished"),
      pet_friendly: petFriendly,
      pets_cats: petsCats,
      pets_dogs: petsDogs,
      pets_dog_size: petsDogSize,
      pets_notes: petsNotes,
      // Utilities tri-state (0050): true / false / null = inherit.
      heat_included: parseTriStateBool(formData, "heat_included"),
      hydro_included: parseTriStateBool(formData, "hydro_included"),
      water_included: parseTriStateBool(formData, "water_included"),
      has_smart_lock: parseCheckbox(formData, "has_smart_lock"),
      // S712: fields the add form collects, now editable. Same parsing as
      // createPropertyV2; a blank input saves null.
      heating_type: normalizeHeatingType(formData.get("heating_type")),
      parking_type: normalizeParkingType(formData.get("parking_type")),
      parking_count: parseNonNegativeInt(String(formData.get("parking_count") ?? "")),
      security_deposit_cents: parseRentCents(
        String(formData.get("security_deposit") ?? ""),
      ),
      income_requirement: textOrNull(formData.get("income_requirement")),
      video_url: videoUrl,
      // S712i: amenities are editable after creation. Only written when the
      // form carried the list, so another form posting here never clears it.
      ...(formData.get("amenities_on_form") === "1"
        ? (() => {
            const a = normalizeAmenities(formData.getAll("amenities"));
            return { amenities: a.length > 0 ? a : null };
          })()
        : {}),
      // S808 (0303): the vacancy-schedule facts, only when the form carried them.
      ...(formData.get("listing_details_on_form") === "1"
        ? (() => {
            const exposure = normalizeExposure(formData.getAll("exposure"));
            const appliances = normalizeAppliances(formData.getAll("appliances"));
            return {
              renovated_year: parseRenovatedYear(formData.get("renovated_year")),
              flooring: normalizeFlooring(formData.get("flooring")),
              max_occupants: parseMaxOccupants(formData.get("max_occupants")),
              parking_fee_cents: parseDollarsToCents(formData.get("parking_fee")),
              nearby: cleanText(formData.get("nearby"), NEARBY_MAX),
              exposure_view: cleanText(formData.get("exposure_view"), EXPOSURE_VIEW_MAX),
              exposure: exposure.length > 0 ? exposure : null,
              appliances: appliances.length > 0 ? appliances : null,
            };
          })()
        : {}),
      // Standard-policy per-unit overrides (0048); null = inherit org profile.
      lease_term: normalizeLeaseTerm(formData.get("lease_term")),
      smoking: normalizeSmoking(formData.get("smoking")),
      ac_type: normalizeAcType(formData.get("ac_type")),
      // S822: only a form that carries the A/C note field can change it.
      ...(formData.has("ac_notes") ? { ac_notes: textOrNull(formData.get("ac_notes")) } : {}),
      on_site_management: parseTriStateBool(formData, "on_site_management"),
    })
    .eq("id", id);

  // S824f: the same arrival note for the other units at this address.
  if (arrivalNote !== undefined && formData.get("renter_arrival_note_building") === "yes") {
    const orgId = (prior as { organization_id?: string | null } | null)?.organization_id ?? null;
    if (orgId) {
      const { data: sibs } = await supabase
        .from("properties")
        .select("id, address")
        .eq("organization_id", orgId)
        .neq("id", id)
        .is("archived_at", null);
      const ids = ((sibs ?? []) as { id: string; address: string | null }[])
        .filter((r) => sameBuilding(r.address, address))
        .map((r) => r.id);
      if (ids.length > 0) {
        await supabase.from("properties").update({ renter_arrival_note: arrivalNote }).in("id", ids);
      }
    }
  }

  let orgAfterSave: Org | null = null;
  if (
    (!relistBlocked && !capBlocked && priorStatus !== "available" && effectiveStatus === "available") ||
    (priorStatus !== "leased" && effectiveStatus === "leased") ||
    (!isUnavailableStatus(priorStatus) && isUnavailableStatus(effectiveStatus))
  ) {
    orgAfterSave = await getCurrentOrg();
  }

  if (
    !relistBlocked &&
    priorStatus !== "available" &&
    effectiveStatus === "available" &&
    orgAfterSave
  ) {
    await maybePrepareAvailableListing(supabase, orgAfterSave, id);
  }

  // S734: the rental just left the market. First delete the Facebook Page
  // post we made (the one ad the product can take down itself), then email
  // any ads still up on the landlord's own accounts (lib/ads-still-up.ts).
  let facebookPostsTakenDown = 0;
  if (!isUnavailableStatus(priorStatus) && isUnavailableStatus(effectiveStatus) && orgAfterSave) {
    const fb = await takeDownFacebookPagePosts({
      supabase,
      organizationId: orgAfterSave.id,
      propertyId: id,
    });
    facebookPostsTakenDown = fb.removed.length;
    // S754: the robot takes down Kijiji, Rentals.ca and Zumper ads it can reach.
    await queueRobotTakedowns({ supabase, organizationId: orgAfterSave.id, propertyId: id });
    await notifyAdsStillUp({ supabase, org: orgAfterSave, propertyId: id });
  }

  if (priorStatus !== "leased" && effectiveStatus === "leased" && orgAfterSave) {
    // S820e: the one renter who was sent the application becomes Leased.
    await markLeaseWinner({ client: supabase, organizationId: orgAfterSave.id, propertyId: id });
    await handleLeaseupAdLifecycle({ supabase, org: orgAfterSave, propertyId: id });
    // S742e: tell the renters still waiting on it, show them the other open
    // homes, and close their requests on this one.
    await notifyWaitingRentersRented({ client: supabase, org: orgAfterSave, propertyId: id });
    // A leased unit's outstanding "post this for me" requests are no longer
    // work. Takedown items are exempt - those the lease-up just created.
    await closeStaleConciergeItems(supabase, {
      organizationId: orgAfterSave.id,
      propertyId: id,
      trigger: "leased",
    });
  }

  // S761 (REVIEW-S761 item 2): a change to what the ads show, on a rental
  // that stays live, reaches the ads. Free robot sites re-post on their own;
  // the notice names the sites the landlord edits by hand.
  let adUpdateParam = "";
  if (priorStatus === "available" && effectiveStatus === "available") {
    // orgAfterSave is only read on a status change; a plain edit needs it too.
    const orgForAds = orgAfterSave ?? (await getCurrentOrg());
    const changed = adDetailsChanged(
      (prior ?? {}) as Parameters<typeof adDetailsChanged>[0],
      {
        rent_cents: newRent,
        description: priceSync.text,
        available_date: parseDateOrNull(String(formData.get("available_date") ?? "")),
        beds: parseIntOrNull(String(formData.get("beds") ?? "")),
        baths: parseFloatOrNull(String(formData.get("baths") ?? "")),
        parking: String(formData.get("parking") ?? "").trim() || null,
      },
    );
    if (changed.length > 0 && orgForAds) {
      const plan = await queueAdUpdates({ supabase, org: orgForAds, propertyId: id, changed });
      // S762: the Facebook Page post is ours, so its text is edited in place.
      const pageEdit = pagePostTextChanged(changed)
        ? await updateFacebookPagePosts({ supabase, organizationId: orgForAds.id, propertyId: id })
        : { updated: 0, failed: 0 };
      const tokens = [
        ...(pageEdit.updated > 0 ? ["page"] : []),
        ...plan.repost,
        ...(plan.edit ?? []).map((p) => `edit:${p}`),
        ...plan.byHand.map((b) => `hand:${b.portal}`),
      ];
      if (tokens.length) {
        adUpdateParam = `&adupdate=${encodeURIComponent(tokens.join(","))}`;
      }
    }
  }

  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard/properties");
  const returnTab = tabFromReferer((await headers()).get("referer"), id);
  redirect(
    `/dashboard/properties/${id}?${relistBlocked ? "relist=confirm" : capBlocked ? "saved=1&publish=plan" : "saved=1"}${
      tourRejected ? "&tourerr=host" : ""
    }${videoRejected ? "&videoerr=host" : ""}${facebookPostsTakenDown > 0 ? "&fbdown=1" : ""}${priceSync.replaced > 0 ? "&pricetext=1" : ""}${adUpdateParam}${returnTab ? `&tab=${returnTab}` : ""}`,
  );
}

/**
 * S830g: one tap fixes a stale dated line in the description (lib/dated-lines):
 * an "Available ..." line becomes "Available now.", any other line is cut.
 * The change reaches the ads the same way a saved edit does.
 */
export async function fixDatedLine(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const sentence = String(formData.get("sentence") ?? "");
  if (!id || !sentence) return;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const { data: row } = await supabase
    .from("properties")
    .select("id, description, status")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();
  const prop = row as { id: string; description: string | null; status: string | null } | null;
  if (!prop?.description) redirect(`/dashboard/properties/${id}`);
  // Only a line whose date has passed, never any sentence a form sends.
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: org.booking_timezone ?? DEFAULT_TIME_ZONE });
  if (!expiredDatedLines(prop!.description, todayKey).some((l) => l.sentence === sentence)) {
    redirect(`/dashboard/properties/${id}?dated=gone`);
  }
  const next = applyDatedLineFix(prop!.description!, sentence);
  if (next == null || next === prop!.description) redirect(`/dashboard/properties/${id}?dated=gone`);
  const { error } = await supabase.from("properties").update({ description: next }).eq("id", id).eq("organization_id", org.id);
  if (error) redirect(`/dashboard/properties/${id}?dated=error`);
  let adUpdateParam = "";
  if (prop!.status === "available") {
    const changed = ["description"];
    const plan = await queueAdUpdates({ supabase, org, propertyId: id, changed });
    const pageEdit = pagePostTextChanged(changed)
      ? await updateFacebookPagePosts({ supabase, organizationId: org.id, propertyId: id })
      : { updated: 0, failed: 0 };
    const tokens = [
      ...(pageEdit.updated > 0 ? ["page"] : []),
      ...plan.repost,
      ...(plan.edit ?? []).map((p) => `edit:${p}`),
      ...plan.byHand.map((b) => `hand:${b.portal}`),
    ];
    if (tokens.length) adUpdateParam = `&adupdate=${encodeURIComponent(tokens.join(","))}`;
  }
  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard");
  redirect(`/dashboard/properties/${id}?saved=1&dated=fixed${adUpdateParam}`);
}

/**
 * S847b: one tap puts the rent in the ad text where the text names another
 * rent (lib/listing-price-text). The change reaches the ads the same way a
 * saved edit does.
 */
export async function fixPriceInText(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const { data: row } = await supabase
    .from("properties")
    .select("id, description, status, rent_cents")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();
  const prop = row as { id: string; description: string | null; status: string | null; rent_cents: number | null } | null;
  if (!prop?.description || prop.rent_cents == null) redirect(`/dashboard/properties/${id}`);
  if (priceTextMismatches(prop!.description, prop!.rent_cents).length === 0) {
    redirect(`/dashboard/properties/${id}?pricetext=gone`);
  }
  const next = fixPriceText(prop!.description!, prop!.rent_cents!);
  if (next === prop!.description) redirect(`/dashboard/properties/${id}?pricetext=gone`);
  const { error } = await supabase.from("properties").update({ description: next }).eq("id", id).eq("organization_id", org.id);
  if (error) redirect(`/dashboard/properties/${id}?pricetext=error`);
  let adUpdateParam = "";
  if (prop!.status === "available") {
    const changed = ["description"];
    const plan = await queueAdUpdates({ supabase, org, propertyId: id, changed });
    const pageEdit = pagePostTextChanged(changed)
      ? await updateFacebookPagePosts({ supabase, organizationId: org.id, propertyId: id })
      : { updated: 0, failed: 0 };
    const tokens = [
      ...(pageEdit.updated > 0 ? ["page"] : []),
      ...plan.repost,
      ...(plan.edit ?? []).map((p) => `edit:${p}`),
      ...plan.byHand.map((b) => `hand:${b.portal}`),
    ];
    if (tokens.length) adUpdateParam = `&adupdate=${encodeURIComponent(tokens.join(","))}`;
  }
  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard");
  redirect(`/dashboard/properties/${id}?saved=1&pricetext=fixed${adUpdateParam}`);
}

/**
 * S761: queue the robot to refresh the free sites' ads after an edit (take
 * the old ad down with the "update re-post" mark; the ad-update-repost sweep
 * posts the new one once the site shows it gone). Returns the plan so the
 * save can say what is updating and what the landlord edits by hand.
 */
async function queueAdUpdates({
  supabase,
  org,
  propertyId,
  changed,
}: {
  supabase: ReturnType<typeof createClient>;
  org: Org;
  propertyId: string;
  changed: string[];
}): Promise<AdUpdatePlan> {
  const empty: AdUpdatePlan = { repost: [], byHand: [] };
  try {
    const access = await readRobotPostingAccess(supabase, org.id, { rental: propertyId });
    const [{ data: posts }, { data: sessions }] = await Promise.all([
      supabase
        .from("listing_posts")
        .select("id, portal, status, url")
        .eq("organization_id", org.id)
        .eq("property_id", propertyId),
      supabase
        .from("distribution_channel_session_status")
        .select("channel, alive")
        .eq("organization_id", org.id)
        .eq("alive", true),
    ]);
    // S762: Kijiji is edited in place (no new fee) for accounts with the
    // staff switch on, for text changes; photos stay the landlord's there.
    const kijijiEdits =
      editableInPlace(changed) && (await orgHasSwitch(createAdminClient(), "kijiji_edits", org.id));
    const plan = adUpdatePlan({
      posts: (posts ?? []) as LivePostRow[],
      aliveChannels: ((sessions ?? []) as { channel: string }[]).map((s) => s.channel),
      postingAllowed: access.allowed,
      autopilot: access.autopilot,
      editInPlace: kijijiEdits ? ["kijiji"] : [],
    });
    // S762: a refresh already on its way covers this change too (photos are
    // often saved several in a row); re-queuing could reset a running takedown.
    const pending = new Set(await robotTakedownPending({ supabase, organizationId: org.id, propertyId }));
    const fresh = plan.repost.filter((portal) => !pending.has(portal));
    if (fresh.length > 0) {
      await queueRobotTakedowns({
        supabase,
        organizationId: org.id,
        propertyId,
        portals: fresh,
        notes: updateRepostNote(new Date().toISOString(), changed),
        audit: updateTakedownAudit,
      });
    }
    if (plan.edit && plan.edit.length > 0) {
      const edited = await queueRobotEdits({
        supabase,
        organizationId: org.id,
        propertyId,
        portals: plan.edit,
        notes: updateRepostNote(new Date().toISOString(), changed).replace("update re-post", "update edit"),
        audit: editInPlaceAudit,
      });
      // A site we could not queue goes back on the landlord's list.
      for (const portal of plan.edit.filter((p) => !edited.includes(p))) {
        plan.byHand.push({ portal, url: null });
      }
      plan.edit = edited;
    }
    return plan;
  } catch (err) {
    console.error("queueAdUpdates: failed", { propertyId, error: err instanceof Error ? err.message : String(err) });
    return empty;
  }
}

/**
 * S762 (REVIEW-S761 item 2): adding, removing, reordering or changing the
 * cover photo on a live rental refreshes the free sites' ads the same way a
 * text edit does. Never throws: a photo save must not fail on this.
 */
async function followPhotoChange(
  supabase: ReturnType<typeof createClient>,
  propertyId: string,
): Promise<void> {
  try {
    const { data: prop } = await supabase
      .from("properties")
      .select("status, archived_at")
      .eq("id", propertyId)
      .maybeSingle();
    const row = prop as { status?: string | null; archived_at?: string | null } | null;
    if (!row || row.status !== "available" || row.archived_at) return;
    const org = await getCurrentOrg();
    if (!org) return;
    await queueAdUpdates({ supabase, org, propertyId, changed: ["photos"] });
  } catch (err) {
    console.error("followPhotoChange: failed", { propertyId, error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * S771: which robot sites Set Live would queue for this rental, with the tiles
 * they were read from. Shared by postRobotSitesAfterPageLive (the queue) and
 * readSetLiveSiteNotes (the confirm), so the confirm lists exactly what posts.
 */
async function setLiveRobotChannels({
  supabase,
  org,
  propertyId,
}: {
  supabase: ReturnType<typeof createClient>;
  org: Org;
  propertyId: string;
}): Promise<{ channels: SiteSigninChannel[]; tiles: ChannelTileStatusRow[] }> {
  const access = await readRobotPostingAccess(supabase, org.id, { rental: propertyId });
  if (!access.allowed || access.autopilot !== true) return { channels: [], tiles: [] };

  const tiles = await listChannelTileStatuses(org.id);
  const tileStateByChannel: Record<string, string> = {};
  for (const t of tiles) tileStateByChannel[t.channel] = t.state;

  const { data: run } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  const existingRunId = (run?.id as string | undefined) ?? null;
  const existingItemStatusByChannel: Record<string, string | null> = {};
  if (existingRunId) {
    const { data: items } = await supabase
      .from("distribution_run_items")
      .select("channel, publish_status")
      .eq("run_id", existingRunId);
    for (const it of (items ?? []) as { channel: string; publish_status: string | null }[]) {
      existingItemStatusByChannel[it.channel] = it.publish_status;
    }
  }

  const channels = robotSitesToPostAtSetLive({
    postingAllowed: access.allowed,
    autopilot: access.autopilot,
    tileStateByChannel,
    existingItemStatusByChannel,
    hiddenFor: (c) => isHiddenForOrg(c, org.id),
  });
  return { channels, tiles };
}

/**
 * S771 (REVIEW-S770 section 4): the cost and free-listing note for each robot
 * site Set Live will post to, read when the confirm opens.
 */
export async function readSetLiveSiteNotes(propertyId: string): Promise<SetLiveSiteNote[]> {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(propertyId ?? "").trim();
  if (!id) return [];
  const org = await getCurrentOrg();
  if (!org) return [];
  const supabase = createClient();
  const { data: prop } = await supabase
    .from("properties")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!prop) return [];
  try {
    const { channels, tiles } = await setLiveRobotChannels({ supabase, org, propertyId: id });
    const byChannel = new Map(tiles.map((t) => [t.channel, t]));
    return channels.map((c) => setLiveSiteNote(c, byChannel.get(c)?.costCap ?? EMPTY_COST_CAP));
  } catch {
    return [];
  }
}

/**
 * S761 (REVIEW-S761 item 1): after Set Live, queue the robot on every
 * connected site for this org. Pure decision in lib/set-live-posts; here only
 * the reads and the two existing writes (stage the run items, queue them).
 * Never throws: a failure here must not undo Set Live.
 */
async function postRobotSitesAfterPageLive({
  supabase,
  org,
  propertyId,
}: {
  supabase: ReturnType<typeof createClient>;
  org: Org;
  propertyId: string;
}): Promise<number> {
  try {
    const { channels } = await setLiveRobotChannels({ supabase, org, propertyId });
    if (channels.length === 0) return 0;

    const staged = await stageDistributionRunForProperty({
      supabase,
      org,
      propertyId,
      channels,
    });
    if (!staged) return 0;

    const { data: runAfter } = await supabase
      .from("distribution_runs")
      .select("id")
      .eq("property_id", propertyId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();
    const runId = (runAfter?.id as string | undefined) ?? null;
    if (!runId) return 0;
    const queued = await queueRobotRunItems(supabase, runId, channels);
    if (queued > 0) {
      // The audit line says why it is posting: Set Live, not a per-site click.
      for (const channel of channels) {
        await supabase
          .from("distribution_run_items")
          .update({ audit_message: setLiveAudit(SITE_SIGNIN_LABEL[channel]) })
          .eq("run_id", runId)
          .eq("channel", channel)
          .eq("publish_status", "queued");
      }
    }
    return queued;
  } catch (err) {
    console.error("postRobotSitesAfterPageLive: failed", {
      propertyId,
      error: err instanceof Error ? err.message : String(err),
    });
    return 0;
  }
}

async function publishAuthorizedInstantChannelsAfterPageLive({
  supabase,
  orgId,
  propertyId,
}: {
  supabase: ReturnType<typeof createClient>;
  orgId: string;
  propertyId: string;
}): Promise<void> {
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  let runId = (run?.id as string | undefined) ?? null;

  const { data: accountRows } = await supabase
    .from("distribution_channel_accounts")
    .select("channel, account_status, automation_authorized")
    .eq("organization_id", orgId);

  // S713 (found in the live proof on a non-Agile org): a rental that went Live
  // before any posting run existed had no run, so "Post everywhere" posted
  // nothing to a connected Facebook Page / Instagram and said nothing. Open a
  // run and queue an item for each connected, allowed instant site first.
  const instantKeys = instantAutofireChannelsForAccounts(
    ((accountRows ?? []) as Array<{
      channel: string | null;
      account_status: string | null;
      automation_authorized: boolean | null;
    }>).map((a) => ({
      channel: a.channel,
      accountStatus: a.account_status,
      automationAuthorized: a.automation_authorized,
    })),
    igChannelEnabledForOrg(orgId),
  );
  if (instantKeys.length > 0) {
    if (!runId) {
      const { data: created } = await supabase
        .from("distribution_runs")
        .insert({ organization_id: orgId, property_id: propertyId, status: "active" })
        .select("id")
        .single();
      runId = (created?.id as string | undefined) ?? null;
    }
    if (runId) {
      const { data: existingItems } = await supabase
        .from("distribution_run_items")
        .select("id, channel, transport, publish_status")
        .eq("run_id", runId);
      const existing = (existingItems ?? []) as Array<{
        id: string;
        channel: string | null;
        transport: string | null;
        publish_status: string | null;
      }>;
      const have = new Set(existing.map((r) => r.channel));
      const nowISO = new Date().toISOString();
      // S734: a rental that was leased or taken off the market keeps an
      // active run whose Facebook Page item is the finished takedown
      // (transport "takedown", skipped). Set Live again found that item,
      // queued nothing, and the Page never got the new post. A finished
      // takedown item (or a skipped one) becomes the queued post item again.
      const reusable = existing.filter(
        (r) =>
          r.channel &&
          instantKeys.includes(r.channel) &&
          (r.transport === "takedown" || r.publish_status === "skipped"),
      );
      for (const r of reusable) {
        await supabase
          .from("distribution_run_items")
          .update({
            transport: null,
            mode: "automatic",
            status: "pending",
            publish_status: "queued",
            listing_post_id: null,
            external_url: null,
            operator_action_url: null,
            blockers: [],
            audit_message: "Ready to post again after a takedown.",
            updated_at: nowISO,
          })
          .eq("id", r.id);
      }
      const missing = instantKeys.filter((k) => !have.has(k));
      if (missing.length > 0) {
        await supabase.from("distribution_run_items").insert(
          missing.map((channel) => ({
            organization_id: orgId,
            run_id: runId,
            channel,
            status: "pending",
            publish_status: "queued",
            mode: "automatic",
            updated_at: nowISO,
          })),
        );
      }
    }
  }
  if (!runId) return;

  const { data: itemRows } = await supabase
    .from("distribution_run_items")
    .select("id, channel, mode, publish_status")
    .eq("run_id", runId);
  const selected = selectChannelPublishAutofireItems({
    runItems: ((itemRows ?? []) as Array<{
      id: string;
      channel: string | null;
      mode: string | null;
      publish_status: string | null;
    }>).map(
      (item): ChannelPublishAutofireRunItem => ({
        id: item.id,
        channel: item.channel,
        mode: item.mode,
        publishStatus: item.publish_status,
      }),
    ),
    accountRows: ((accountRows ?? []) as Array<{
      channel: string | null;
      account_status: string | null;
      automation_authorized: boolean | null;
    }>).map(
      (account): ChannelPublishAutofireAccountRow => ({
        channel: account.channel,
        accountStatus: account.account_status,
        automationAuthorized: account.automation_authorized,
      }),
    ),
    instagramEnabled: igChannelEnabledForOrg(orgId),
  });

  for (const item of selected) {
    const formData = new FormData();
    formData.set("item_id", item.id);
    try {
      if (item.channel === "facebook_feed") {
        await postFacebookPageNow(formData);
      } else if (item.channel === "instagram") {
        await postInstagramNow(formData);
      }
    } catch (error) {
      if (!isRedirectSignal(error)) {
        console.error("publishProperty: instant channel autofire failed", {
          propertyId,
          channel: item.channel,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

/**
 * S734 (review item 1): "Allow and post now". One click on the rental's
 * Facebook Page or Instagram row authorizes posting AND posts the rental when
 * it is already live, then lands on the results card. Before S734 the landlord
 * pressed Allow, read a banner, then found "Post your edits to every site".
 */
export async function allowChannelAndPostNow(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties");
  const channel = await apiAutomaticChannelOrNull(formData);
  if (!channel) redirect(`/dashboard/properties/${propertyId}?dist=channel_auto_badchannel#distribute`);

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const { data: owned } = await supabase
    .from("properties")
    .select("id, status")
    .eq("id", propertyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!owned) redirect("/dashboard/properties?forbidden=1");

  const result = await authorizeChannelAutomationCore({ orgId: org.id, propertyId, channel });
  if (!result.ok) {
    if (result.reason === "forbidden") redirect("/dashboard/properties?forbidden=1");
    redirect(`/dashboard/properties/${propertyId}?dist=${result.reason}&ch=${encodeURIComponent(channel)}#distribute`);
  }

  const isLive = (owned as { status: string | null }).status === "available";
  if (isLive) {
    await maybePrepareAvailableListing(supabase, org, propertyId);
    await publishAuthorizedInstantChannelsAfterPageLive({ supabase, orgId: org.id, propertyId });
  }
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(
    isLive
      ? `/dashboard/properties/${propertyId}?published=1`
      : `/dashboard/properties/${propertyId}?dist=channel_auto_on&ch=${encodeURIComponent(channel)}#distribute`,
  );
}

/**
 * One-click PUBLISH (B1, first-paid-pilot friction pass S402): flip a rental to
 * Live (`available`) in a single action instead of hunting for the small Status
 * dropdown buried in the edit form. The whole app tells the operator to "set it
 * Live" — this is the button that does it.
 *
 * Guardrails: property-management capability only; RLS-scoped to the caller's
 * org. Only publishes from a not-yet-public state (draft / paused / off_market)
 * — an already-Live unit is a no-op, and a `leased` unit is NOT republished this
 * way (it has a tenancy; relisting is a deliberate separate action). Before
 * going public we require the same basics `lib/share-readiness` marks required
 * (address + rent + beds + baths) so the button can't push a bare listing live;
 * if they're missing we bounce back with `?publish=needs` and the page explains
 * what to add. The Status dropdown remains as the power-user escape hatch.
 */
export async function publishProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const supabase = createClient();
  const { data: row } = await supabase
    .from("properties")
    .select("status, address, rent_cents, beds, baths")
    .eq("id", id)
    .maybeSingle();
  const prop = row as {
    status: string;
    address: string | null;
    rent_cents: number | null;
    beds: number | null;
    baths: number | null;
  } | null;
  if (!prop) redirect("/dashboard/properties?forbidden=1");

  // Draft/off-market rentals can be published; already-live rentals can post
  // listing changes to authorized instant channels from the same CTA. Leased
  // units still need the explicit relist path below.
  const alreadyLive = prop.status === "available";
  const publishable =
    prop.status === "draft" ||
    prop.status === "paused" ||
    prop.status === "off_market";
  if (!publishable && !alreadyLive) redirect(`/dashboard/properties/${id}`);

  // Gate the one-click path on the required-to-share basics (mirrors the
  // required checks in lib/share-readiness). Beds/baths can legitimately be 0.
  const basicsMissing =
    !prop.address?.trim() ||
    !(typeof prop.rent_cents === "number" && prop.rent_cents > 0) ||
    prop.beds == null ||
    prop.baths == null;
  if (basicsMissing) redirect(`/dashboard/properties/${id}?publish=needs`);

  // Enforce the plan's live-listing allowance (P3, post-S402). Free advertises
  // one live rental; without this, publish silently ignored the cap. Count the
  // org's OTHER non-archived live listings (RLS scopes the count to the org) and,
  // if publishing this one would exceed the cap, bounce with ?publish=plan and
  // explain the choice. Paid/pilot plans return a null cap (unlimited) so this
  // never fires for them — e.g. Agile (premium) with several live units.
  const org = await getCurrentOrg();
  if (!alreadyLive && (await liveRentalCapFull(supabase, org, id))) {
    redirect(`/dashboard/properties/${id}?publish=plan`);
  }

  if (!alreadyLive) {
    await supabase
      .from("properties")
      .update({ status: "available" })
      .eq("id", id);
  }

  if (org) {
    await maybePrepareAvailableListing(supabase, org, id);
    await publishAuthorizedInstantChannelsAfterPageLive({
      supabase,
      orgId: org.id,
      propertyId: id,
    });
    // S761: Set Live also queues every connected robot site (Kijiji,
    // Rentals.ca, Zumper) when the org has Posting and the standing setting
    // is on. Before this, those sites waited for a click per site per rental.
    await postRobotSitesAfterPageLive({ supabase, org, propertyId: id });
  }

  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard/properties");
  redirect(`/dashboard/properties/${id}?published=1`);
}

/**
 * S770 (REVIEW-S770 section 6): the one click on Today's "coming vacant"
 * card. The tenant is leaving (a recorded move-out date, or "leaving" on the
 * renewal check-in), so the rental goes back on the market with the move-out
 * day as its available date and viewings allowed from 21 days before it,
 * then every connected site posts it (the same path as Set Live). Reads the
 * same pure rule as the card (lib/coming-vacant), so what the card promised
 * is what happens. Free cap applies as on any relist.
 */
export async function relistComingVacant(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const tenancyId = String(formData.get("tenancy_id") ?? "");
  if (!propertyId || !tenancyId) redirect("/dashboard");

  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const { data: row } = await supabase
    .from("tenancies")
    .select(
      "id, property_id, start_date, end_date, renewal_intent, move_out_date, property:properties(id, address, status, available_date, viewing_earliest_date)",
    )
    .eq("id", tenancyId)
    .eq("organization_id", org.id)
    .eq("property_id", propertyId)
    .maybeSingle();
  const t = row as {
    id: string;
    property_id: string;
    start_date: string | null;
    end_date: string | null;
    renewal_intent: string | null;
    move_out_date: string | null;
    property: { id: string; address: string; status: string | null; available_date: string | null; viewing_earliest_date: string | null } | null;
  } | null;
  if (!t?.property) redirect("/dashboard");

  const today = new Date().toLocaleDateString("en-CA", { timeZone: org.booking_timezone ?? "America/Toronto" });
  const cv = deriveComingVacant(
    {
      tenancyId: t.id,
      propertyId: t.property.id,
      address: t.property.address,
      startDate: t.start_date,
      endDate: t.end_date,
      renewalIntent: (t.renewal_intent as "staying" | "leaving" | "unsure" | null) ?? null,
      moveOutDate: t.move_out_date,
      propertyStatus: t.property.status,
      availableDate: t.property.available_date,
      viewingEarliestDate: t.property.viewing_earliest_date,
    },
    today,
  );
  if (!cv) redirect("/dashboard");
  if (cv.relisted) redirect(`/dashboard/properties/${propertyId}?tab=distribute#distribute-header`);

  if (t.property.status !== "available" && (await liveRentalCapFull(supabase, org, propertyId))) {
    redirect(`/dashboard/properties/${propertyId}?publish=plan`);
  }

  await supabase
    .from("properties")
    .update(relistPlan(cv))
    .eq("id", propertyId)
    .eq("organization_id", org.id);

  await maybePrepareAvailableListing(supabase, org, propertyId);
  await publishAuthorizedInstantChannelsAfterPageLive({ supabase, orgId: org.id, propertyId });
  await postRobotSitesAfterPageLive({ supabase, org, propertyId });

  revalidatePath("/dashboard");
  revalidatePath(`/dashboard/properties/${propertyId}`);
  revalidatePath("/dashboard/properties");
  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(`/dashboard/properties/${propertyId}?relisted=vacant&tenancy=${encodeURIComponent(tenancyId)}`);
}

/**
 * Relist a LEASED unit as Live, with an explicit confirmation (S447 Codex P2).
 * updateProperty refuses to flip leased -> available on a routine save while an
 * active/upcoming tenancy exists (that would silently put an occupied unit back
 * on the market); the property page then shows a "Relist anyway" button that
 * posts here. Guarded to a currently-leased row so a stale double-click is a
 * no-op.
 */
export async function relistLeasedProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const supabase = createClient();
  const org = await getCurrentOrg();
  // S712i: relisting makes the rental Live, so the Free cap applies here too.
  if (await liveRentalCapFull(supabase, org, id)) {
    redirect(`/dashboard/properties/${id}?publish=plan`);
  }
  const { data: flipped } = await supabase
    .from("properties")
    .update({ status: "available" })
    .eq("id", id)
    .eq("status", "leased")
    .select("id");

  if (org) {
    await maybePrepareAvailableListing(supabase, org, id);
    // S847c: relisting posts the way Set Live does. 251 Manitoba Suite 124
    // (2026-11-29): Relist made it Live and the page said "We post your ad on
    // each site as soon as it is ready", but nothing was queued; each site
    // waited for a Post here press. Only when this press flipped it back.
    if (flipped && flipped.length > 0) {
      await publishAuthorizedInstantChannelsAfterPageLive({ supabase, orgId: org.id, propertyId: id });
      await postRobotSitesAfterPageLive({ supabase, org, propertyId: id });
    }
  }

  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard/properties");
  redirect(`/dashboard/properties/${id}?relisted=1`);
}

/**
 * Duplicate a rental: clone the property row + all of its 0013 unit-feature
 * fields into a NEW row so an operator with several near-identical units (e.g.
 * units in the same building) doesn't re-enter every amenity/utility flag.
 *
 * The clone is created as a DRAFT (private, not yet published) and its address
 * is prefixed "Copy of " so a half-edited duplicate never goes public with the
 * wrong address. We deliberately do NOT copy
 * per-listing event/relationship state: price-drop flags, photos, listing posts,
 * leads, or showings — only the unit's own descriptive fields. Redirect-based
 * (dodges the 503 WATCH on revalidate-only server actions, S170).
 */
export async function duplicateProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  await guardPaidRentalCap(org.id, org.plan);

  const supabase = createClient();

  // RLS scopes this read to the caller's org, so a foreign id returns nothing.
  const { data: source } = await supabase
    .from("properties")
    .select(
      "address, rent_cents, beds, baths, parking, description, available_date, virtual_tour_url, sqft, floor, laundry, air_conditioning, balcony, furnished, pet_friendly, pets_cats, pets_dogs, pets_dog_size, pets_notes, heat_included, hydro_included, water_included, has_smart_lock, photos_ready, lease_term, smoking, ac_type, on_site_management",
    )
    .eq("id", id)
    .maybeSingle();

  if (!source) redirect("/dashboard/properties");
  const s = source as {
    address: string;
    rent_cents: number | null;
    beds: number | null;
    baths: number | null;
    parking: string | null;
    description: string | null;
    available_date: string | null;
    virtual_tour_url: string | null;
    sqft: number | null;
    floor: string | null;
    laundry: string | null;
    air_conditioning: boolean;
    balcony: boolean;
    furnished: boolean;
    // Utilities + pets are inheritable (0050); null = inherit, carried as-is.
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
    lease_term: string | null;
    smoking: string | null;
    ac_type: string | null;
    on_site_management: boolean | null;
  };

  const { data: inserted } = await supabase
    .from("properties")
    .insert({
      organization_id: org.id,
      address: `Copy of ${s.address}`,
      rent_cents: s.rent_cents,
      beds: s.beds,
      baths: s.baths,
      parking: s.parking,
      description: s.description,
      status: "draft", // a real private Draft until the operator sets it Live
      available_date: s.available_date,
      virtual_tour_url: s.virtual_tour_url,
      sqft: s.sqft,
      floor: s.floor,
      laundry: s.laundry,
      air_conditioning: s.air_conditioning,
      balcony: s.balcony,
      furnished: s.furnished,
      pet_friendly: s.pet_friendly,
      pets_cats: s.pets_cats,
      pets_dogs: s.pets_dogs,
      pets_dog_size: s.pets_dog_size,
      pets_notes: s.pets_notes,
      heat_included: s.heat_included,
      hydro_included: s.hydro_included,
      water_included: s.water_included,
      has_smart_lock: s.has_smart_lock,
      // Carry the per-unit policy overrides too — a duplicate is almost always a
      // same-building unit, so its standard-policy exceptions (if any) match.
      lease_term: s.lease_term,
      smoking: s.smoking,
      ac_type: s.ac_type,
      on_site_management: s.on_site_management,
      // photos_ready is reconciled below once we know how many photos copied.
      photos_ready: false,
    })
    .select("id")
    .maybeSingle();

  const newId = (inserted as { id: string } | null)?.id;
  if (!newId) {
    revalidatePath("/dashboard/properties");
    revalidatePath("/dashboard");
    redirect("/dashboard/properties");
  }

  // Carry the source listing's photos onto the clone. A duplicated rental is
  // almost always a near-identical unit in the same building (the realtor ICP's
  // common case), so re-uploading the same photo set is pure friction. We COPY
  // the storage objects server-side (no download) and re-insert rows, preserving
  // display order and the cover. RLS scopes the property + row reads to the
  // caller's org; the service-role storage client is used only after that
  // ownership check so legacy rows stored under another org prefix can still copy.
  const { data: srcPhotos } = await supabase
    .from("property_photos")
    .select("id, storage_path, sort_order, is_cover")
    .eq("property_id", id);
  const sourcePhotos = (srcPhotos ?? []) as SourcePhoto[];

  let clonedCount = 0;
  if (sourcePhotos.length > 0) {
    const plan = planPhotoClone(
      sourcePhotos,
      org.id,
      newId,
      () => crypto.randomUUID(),
    );
    const adminForCopy = createAdminClient();
    const storageClients = adminForCopy ? [adminForCopy, supabase] : [supabase];
    for (const c of plan) {
      let copyErr: { message: string } | null = null;
      for (const storageClient of storageClients) {
        const { error } = await storageClient.storage
          .from(PHOTO_BUCKET)
          .copy(c.fromPath, c.toPath);
        copyErr = error ? { message: error.message } : null;
        if (!copyErr) break;
      }
      if (copyErr) {
        console.error("duplicateProperty: photo copy failed", {
          sourcePropertyId: id,
          targetPropertyId: newId,
          fromPath: c.fromPath,
          toPath: c.toPath,
          error: copyErr.message,
        });
        continue; // best-effort: skip a failed copy, keep going
      }

      const {
        data: { publicUrl },
      } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(c.toPath);

      const { error: insErr } = await supabase.from("property_photos").insert({
        id: c.newId,
        organization_id: org.id,
        property_id: newId,
        storage_path: c.toPath,
        url: publicUrl,
        sort_order: c.sort_order,
        is_cover: c.is_cover,
      });
      if (insErr) {
        // Roll back the orphaned copy so Storage and the table stay in sync.
        const { error: rbErr } = await supabase.storage
          .from(PHOTO_BUCKET)
          .remove([c.toPath]);
        if (rbErr) {
          console.error("duplicateProperty: rollback remove failed", {
            path: c.toPath,
            error: rbErr.message,
          });
        }
        continue;
      }
      clonedCount += 1;
    }

    // Inherit the source's photos-ready flag only if EVERY photo came across —
    // a partial copy leaves the clone unverified, so the operator re-confirms.
    if (clonedCount > 0 && clonedCount === sourcePhotos.length && s.photos_ready) {
      await supabase
        .from("properties")
        .update({ photos_ready: true })
        .eq("id", newId);
    }
  }

  revalidatePath("/dashboard/properties");
  revalidatePath("/dashboard");

  // Land the operator on the clone's edit page so they fix the address + rent;
  // the count drives the banner ("…including N photos").
  const clonePhotoError = photoCloneResultParam(sourcePhotos.length, clonedCount);
  const cloneParams = new URLSearchParams({ duplicated: String(clonedCount) });
  if (clonePhotoError) {
    cloneParams.set("photoerr", clonePhotoError);
    cloneParams.set("photosource", String(sourcePhotos.length));
  }
  redirect(`/dashboard/properties/${newId}?${cloneParams.toString()}`);
}

export async function deleteProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const supabase = createClient();

  // RLS scopes this read to the caller's org; organization_id keeps the write
  // target explicit too. Never trust the row's client-rendered delete label.
  const { data: property } = await supabase
    .from("properties")
    .select("status")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();

  const p = property as { status: string | null } | null;
  if (!p) redirect("/dashboard/properties");

  const [leadCount, tenancyCount, postCount] = await Promise.all([
    countPropertyReferences(supabase, "leads", org.id, id),
    countPropertyReferences(supabase, "tenancies", org.id, id),
    countOperatorVisibleListingPosts(supabase, org.id, id),
  ]);

  if (!hardDeletable(p.status ?? "", leadCount, tenancyCount, postCount)) {
    redirect("/dashboard/properties?delete_blocked=1");
  }

  // listing_posts, distribution_runs and (through the run) distribution_run_items
  // all carry ON DELETE CASCADE from properties, so the reserved plumbing that
  // countOperatorVisibleListingPosts just excluded is cleaned up by the FKs.
  // No manual cascade here on purpose. Verified against the live schema 2026-09-05.
  const { error } = await supabase
    .from("properties")
    .delete()
    .eq("id", id)
    .eq("organization_id", org.id);

  revalidatePropertyList();
  if (error) redirect("/dashboard/properties?delete_blocked=1");
  redirect("/dashboard/properties?deleted=1");
}

export async function archiveProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const supabase = createClient();
  const { data: property } = await supabase
    .from("properties")
    .select("status")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();

  const p = property as { status: string | null } | null;
  if (!p) redirect("/dashboard/properties");

  const next = archivePropertyStatusUpdate(
    p.status as PropertyStatus | null,
    new Date().toISOString(),
  );

  await supabase
    .from("properties")
    .update(next)
    .eq("id", id)
    .eq("organization_id", org.id);

  // S723: archiving does not delete outside ads; tell the landlord which are
  // still up (skipped when it was already off the market, so no repeat email).
  if (!isUnavailableStatus(p.status)) {
    await takeDownFacebookPagePosts({ supabase, organizationId: org.id, propertyId: id });
    await queueRobotTakedowns({ supabase, organizationId: org.id, propertyId: id });
    await notifyAdsStillUp({ supabase, org, propertyId: id });
  }

  // Archiving takes the rental out of circulation, so any request still
  // waiting on the publishing desk closes with it.
  await closeStaleConciergeItems(supabase, {
    organizationId: org.id,
    propertyId: id,
    trigger: "archived",
  });

  revalidatePropertyList();
  redirect("/dashboard/properties?archived=1");
}

/** S845: one press from the rental page. The same steps, in the same order, as
 * a crew "Rented" tap (lib/unit-progress-server markRentedAndTakeDown). */
export async function markPropertyRented(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/dashboard/properties");
  const back = `/dashboard/properties/${encodeURIComponent(id)}`;
  await requireCapability("manage_properties", `${back}?forbidden=1`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const { data: updated } = await supabase
    .from("properties")
    .update({ status: "leased" })
    .eq("id", id)
    .eq("organization_id", org.id)
    .eq("status", "available")
    .is("archived_at", null)
    .select("id");
  if (updated && updated.length > 0) {
    // S846b: cancel the booked viewings left ticked, as "unit is rented",
    // before the rented notice so nobody gets both emails.
    let cancelledLeadIds: string[] = [];
    const cancelIds = formData.getAll("cancel_showing").map((v) => String(v));
    if (cancelIds.length > 0) {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        const r = await cancelRentedUnitViewings(supabase, {
          org,
          propertyId: id,
          showingIds: cancelIds,
          appUrl: process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com",
          actor: actorLabel(user),
          suggestOthers: formData.get("suggest") === "1",
        });
        cancelledLeadIds = r.leadIds;
      } catch (err) {
        console.error("[mark-rented] viewing cancel failed", err instanceof Error ? err.message : String(err));
      }
    }
    const steps: Array<() => Promise<unknown>> = [
      // S873: "Who rented it?" on the card; empty keeps the signed-offer rule.
      () =>
        markLeaseWinner({
          client: supabase,
          organizationId: org.id,
          propertyId: id,
          choice: String(formData.get("rented_by") ?? ""),
        }),
      () => takeDownFacebookPagePosts({ supabase, organizationId: org.id, propertyId: id }),
      () => queueRobotTakedowns({ supabase, organizationId: org.id, propertyId: id }),
      () => notifyAdsStillUp({ supabase, org, propertyId: id }),
      () => handleLeaseupAdLifecycle({ supabase, org, propertyId: id }),
      () => notifyWaitingRentersRented({ client: supabase, org, propertyId: id, skipLeadIds: cancelledLeadIds }),
      () => closeStaleConciergeItems(supabase, { organizationId: org.id, propertyId: id, trigger: "leased" }),
    ];
    for (const step of steps) {
      try {
        await step();
      } catch (err) {
        console.error("[mark-rented] step failed", err instanceof Error ? err.message : String(err));
      }
    }
  }
  revalidatePropertyList();
  revalidatePath(back);
  redirect(`${back}?rented=1#ads-still-up`);
}

/** S873: on a rental already marked rented, record which renter rented it. */
export async function setPropertyRentedBy(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) redirect("/dashboard/properties");
  const back = `/dashboard/properties/${encodeURIComponent(id)}`;
  await requireCapability("manage_properties", `${back}?forbidden=1`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const leadId = String(formData.get("rented_by") ?? "").trim();
  let saved = false;
  if (leadId) {
    const supabase = createClient();
    saved = await setRentedBy({ client: supabase, organizationId: org.id, propertyId: id, leadId });
  }
  revalidatePath(back);
  redirect(`${back}?rented_by=${saved ? "1" : "0"}`);
}

export async function unarchiveProperty(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  await guardPaidRentalCap(org.id, org.plan);

  const supabase = createClient();
  const { data: property } = await supabase
    .from("properties")
    .select("status, status_before_archive")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();

  const p = property as {
    status: PropertyStatus | null;
    status_before_archive: PropertyStatus | null;
  } | null;
  if (!p) redirect("/dashboard/properties");

  // S712i: a rental archived while Live would come back Live. Over the Free
  // cap it comes back Paused instead, and the list says why.
  const restore = unarchivePropertyStatusUpdate(p!);
  let restoredPaused = false;
  if (restore.status === "available" && (await liveRentalCapFull(supabase, org, id))) {
    restore.status = "paused";
    restoredPaused = true;
  }
  await supabase
    .from("properties")
    .update(restore)
    .eq("id", id)
    .eq("organization_id", org.id);

  revalidatePropertyList();
  redirect(`/dashboard/properties?restored=${restoredPaused ? "paused" : "1"}`);
}

/**
 * Price-drop blast: email every still-open lead on a property that the rent has
 * dropped, inviting them back to the public listing. Recomputes eligibility
 * server-side (never trusts the client), sends best-effort branded emails, logs
 * each to the lead timeline, stamps the lead so a repeat run is a no-op, then
 * clears the property's pending-drop flag. Redirect-based (dodges the 503 WATCH
 * on revalidate-only server actions).
 */
export async function blastPriceDrop(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const supabase = createClient();

  const { data: property } = await supabase
    .from("properties")
    .select("id, address, rent_cents, price_drop_pending_cents")
    .eq("id", id)
    .maybeSingle();

  const p = property as {
    id: string;
    address: string | null;
    rent_cents: number | null;
    price_drop_pending_cents: number | null;
  } | null;

  // Nothing to announce unless there's a recorded drop below the current rent.
  if (
    !p ||
    p.rent_cents == null ||
    p.price_drop_pending_cents == null ||
    p.price_drop_pending_cents <= p.rent_cents
  ) {
    redirect(`/dashboard/properties/${id}?blasted=0`);
  }

  const { data: leads } = await supabase
    .from("leads")
    .select("id, name, email, status, price_drop_notified_cents")
    .eq("property_id", id);

  const leadRows = (leads ?? []) as Array<{
    id: string;
    name: string | null;
    email: string | null;
    status: string;
    price_drop_notified_cents: number | null;
  }>;

  let sent = 0;
  for (const lead of leadRows) {
    if (
      !leadEligibleForPriceDrop(
        {
          email: lead.email,
          status: lead.status,
          price_drop_notified_cents: lead.price_drop_notified_cents,
        },
        p.rent_cents,
      )
    ) {
      continue;
    }

    const result = await sendPriceDropAlert({
      lead_id: lead.id,
      property_id: p.id,
      renter_name: lead.name,
      renter_email: lead.email,
      org_name: org.name,
      brand_color: org.brand_color,
      logo_url: org.logo_url,
      mail_alias: org.mail_alias,
      reply_to_email: org.reply_to_email,
      property_address: p.address,
      new_rent_cents: p.rent_cents,
      old_rent_cents: p.price_drop_pending_cents,
    });

    if (!result.sent) continue; // best-effort: skip; the lead stays eligible

    // Stamp the lead so a re-run never double-sends, then log the timeline.
    await supabase
      .from("leads")
      .update({ price_drop_notified_cents: p.rent_cents })
      .eq("id", lead.id);

    await supabase.from("messages").insert({
      organization_id: org.id,
      lead_id: lead.id,
      channel: "email",
      direction: "outbound",
      body:
        `Price-drop alert sent to ${lead.email}` +
        (result.subject ? `: "${result.subject}"` : ""),
    });

    sent++;
  }

  // Clear the pending-drop flag so the blast card retires.
  await supabase
    .from("properties")
    .update({ price_drop_pending_cents: null })
    .eq("id", id);

  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard/leads");
  redirect(`/dashboard/properties/${id}?blasted=${sent}`);
}

// ===========================================================================
// Listing distribution — record where a property is posted (one property -> many
// portal posts). Each post yields a tracked inquiry link so an arriving renter
// is attributed to the right channel. All three actions are redirect-based to
// dodge the 503 WATCH on revalidate-only server actions (see S170). RLS scopes
// every write to the caller's org; the FK + check constraints are the backstop.
// ===========================================================================

/**
 * Return the property (id + org) ONLY when it belongs to the caller's org
 * (properties RLS scopes the select to user_org_ids()), else null. Every write
 * that carries a form `property_id` must pass through this first, so a tampered
 * foreign UUID can never create a row that cross-links one org to another org's
 * property. Returns the property's org as the authoritative organization_id.
 */
async function ownedProperty(
  supabase: ReturnType<typeof createClient>,
  propertyId: string,
): Promise<{ id: string; organization_id: string } | null> {
  if (!propertyId) return null;
  const { data } = await supabase
    .from("properties")
    .select("id, organization_id")
    .eq("id", propertyId)
    .maybeSingle();
  return (data as { id: string; organization_id: string } | null) ?? null;
}

/**
 * S695: a tracked ad saved by hand is the landlord's proof that a site is live.
 * The run item for that site (when one exists) follows it: the same
 * verified_live row the desk writes, then publish_status = live. Before this
 * only the deleted co-pilot and launch checklist flipped run items, so a
 * hand-recorded Kijiji ad read "posted" on the property page and "still
 * posting" on the send-live stage. Best effort: a failed proof write leaves the
 * tracked post in place and the item untouched (never a partial flip).
 */
async function syncRunItemFromListingPost(input: {
  supabase: ReturnType<typeof createClient>;
  orgId: string;
  propertyId: string;
  portal: string;
  url: string | null;
  listingPostId: string | null;
}): Promise<void> {
  const { supabase, orgId, propertyId, portal, url, listingPostId } = input;
  if (!url) return;
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const runId = (run?.id as string | undefined) ?? null;
  if (!runId) return;
  const { data: item } = await supabase
    .from("distribution_run_items")
    .select("id, publish_status")
    .eq("run_id", runId)
    .eq("channel", portal)
    .maybeSingle();
  if (!item || item.publish_status === "live") return;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const now = new Date().toISOString();
  const verId = await recordVerificationAndAttempt(supabase, {
    orgId,
    userId: user?.id ?? null,
    channel: portal,
    verificationType: "external_url",
    result: "verified_live",
    propertyId,
    runId,
    runItemId: item.id as string,
    listingPostId,
    transport: null,
    externalUrl: url,
    screenshotPath: null,
    matchedFields: { operatorConfirmed: true },
    failureReason: null,
    actorType: "operator",
    nowISO: now,
  });
  if (!verId) return;
  await supabase
    .from("distribution_run_items")
    .update({
      status: "done",
      publish_status: "live",
      external_url: url,
      listing_post_id: listingPostId,
      last_verified_at: now,
      error_code: null,
      error_message: null,
      updated_at: now,
    })
    .eq("id", item.id as string);
}

export async function addListingPost(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const portal = normalizePortal(formData.get("portal"));
  const status = normalizeListingStatus(formData.get("status"));
  // S736: Facebook's app copies a facebook.com/share/... link; turn it into the ad's own link.
  const rawUrl = normalizeUrl(formData.get("url"));
  const url = portal === "facebook" ? await resolveMarketplaceAdUrl(rawUrl) : rawUrl;
  const check = validateListingPost({ portal, status, url });
  if (!check.ok) {
    redirect(`/dashboard/properties/${propertyId}?posterr=${check.code}`);
  }

  const supabase = createClient();
  // The property must belong to the caller's org (guards a tampered property_id).
  const prop = await ownedProperty(supabase, propertyId);
  if (!prop) redirect("/dashboard/properties?forbidden=1");
  const notes = normalizeText(formData.get("notes"));
  const { data: inserted } = await supabase
    .from("listing_posts")
    .insert({
      organization_id: prop.organization_id,
      property_id: propertyId,
      portal,
      label: listingPostLabelForPortal(formData.get("label"), portal),
      url,
      status,
      posted_on: normalizeDate(formData.get("posted_on")),
      notes,
    })
    .select("id")
    .maybeSingle();
  if (status === "live" && isPortalKey(portal)) {
    await syncRunItemFromListingPost({
      supabase,
      orgId: prop.organization_id as string,
      propertyId,
      portal,
      url,
      listingPostId: (inserted?.id as string | undefined) ?? null,
    });
    // syncRunItemFromListingPost only reaches the newest active run. A request
    // for this same site parked on an older run is what left Unit 3's Kijiji
    // item open for six weeks after the ad went live, so close those too.
    await closeStaleConciergeItems(supabase, {
      organizationId: prop.organization_id as string,
      propertyId,
      trigger: "already_live",
      channel: portal,
    });
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  // `pn` is a fresh nonce so the add-post form REMOUNTS and its uncontrolled
  // inputs clear on a soft-nav redirect (S226 QA-audit form-reset fix). The
  // `post=added` flag is kept separate so the existing success banner logic is
  // untouched.
  // S734: land on the sites view, where the new Live chip is, not on the
  // (often empty) Renters tab.
  redirect(
    `/dashboard/properties/${propertyId}?post=added&pn=${Date.now().toString(36)}&tab=distribute#distribute-header`,
  );
}

export async function updateListingPost(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const id = String(formData.get("post_id") ?? "");
  if (!propertyId || !id) return;

  const portal = normalizePortal(formData.get("portal"));
  const status = normalizeListingStatus(formData.get("status"));
  const url = normalizeUrl(formData.get("url"));
  const check = validateListingPost({ portal, status, url });
  if (!check.ok) {
    redirect(`/dashboard/properties/${propertyId}?posterr=${check.code}`);
  }

  const supabase = createClient();
  const notes = normalizeText(formData.get("notes"));
  // RLS scopes the update to the caller's org; .eq("id") targets one post.
  const { data: updated } = await supabase
    .from("listing_posts")
    .update({
      portal,
      label: listingPostLabelForPortal(formData.get("label"), portal),
      url,
      status,
      posted_on: normalizeDate(formData.get("posted_on")),
      notes,
    })
    .eq("id", id)
    .select("organization_id, property_id")
    .maybeSingle();
  if (status === "live" && isPortalKey(portal) && updated?.organization_id) {
    await syncRunItemFromListingPost({
      supabase,
      orgId: updated.organization_id as string,
      // The row's own property, not the form's, so a tampered property_id
      // cannot point the flip at another rental.
      propertyId: updated.property_id as string,
      portal,
      url,
      listingPostId: id,
    });
    await closeStaleConciergeItems(supabase, {
      organizationId: updated.organization_id as string,
      propertyId: updated.property_id as string,
      trigger: "already_live",
      channel: portal,
    });
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?post=saved`);
}

/**
 * S737: "I renewed them all" on the rentals list's Renew box. Each pair is
 * "<property id>|<site>"; RLS scopes every update to the caller's org, and
 * only LIVE ads move to today, same as markAdsRenewed.
 */
export async function markAllAdsRenewed(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const org = await getCurrentOrg();
  const today = localDateString(Date.now(), org?.booking_timezone || "America/Toronto");
  const supabase = createClient();
  const pairs = formData.getAll("pair").map(String).slice(0, 200);
  for (const pair of pairs) {
    const [propertyId, rawPortal] = pair.split("|");
    const portal = normalizePortal(rawPortal);
    if (!propertyId || !isPortalKey(portal)) continue;
    await supabase
      .from("listing_posts")
      .update({ posted_on: today })
      .eq("property_id", propertyId)
      .eq("portal", portal)
      .eq("status", "live");
  }
  revalidatePath("/dashboard/properties");
  redirect("/dashboard/properties?renewed=1#renew-ads");
}

/**
 * S702g: "I renewed it today". Facebook and Kijiji ads go stale on a timer and
 * the daily snapshot lists them as old until their posted date moves. Before
 * this the only way to clear one was to edit the ad's posted date by hand
 * inside "Live ad links". This resets the posted date of every LIVE ad for one
 * site on one rental to today, in the org's own timezone.
 */
export async function markAdsRenewed(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const portal = normalizePortal(formData.get("portal"));
  if (!propertyId || !isPortalKey(portal)) return;

  // S874a: Rentals.ca keeps Renew on the landlord's listings page. Open it and
  // record nothing: the landlord has not renewed yet ("I already renewed it" does).
  const managePage = RENEW_MANAGE_PAGE[portal];
  if (formData.get("then") === "open" && managePage) redirect(managePage);

  const org = await getCurrentOrg();
  const today = localDateString(Date.now(), org?.booking_timezone || "America/Toronto");
  const supabase = createClient();
  // RLS scopes the update to the caller's org.
  await supabase
    .from("listing_posts")
    .update({ posted_on: today })
    .eq("property_id", propertyId)
    .eq("portal", portal)
    .eq("status", "live");

  revalidatePath(`/dashboard/properties/${propertyId}`);

  // S702h: "Renew on Facebook" records the renewal and then opens the ad
  // itself, where the site's own Renew button is. The ad link comes from the
  // saved post row, never from the form, so the redirect can only go to the
  // landlord's own ad.
  if (formData.get("then") === "open") {
    const { data: live } = await supabase
      .from("listing_posts")
      .select("url")
      .eq("property_id", propertyId)
      .eq("portal", portal)
      .eq("status", "live")
      .not("url", "is", null)
      .limit(1)
      .maybeSingle();
    const adUrl = typeof live?.url === "string" ? live.url : "";
    if (/^https:\/\/([a-z0-9-]+\.)*(facebook\.com|kijiji\.ca)\//i.test(adUrl)) {
      redirect(adUrl);
    }
  }
  // S737: from the Renew box on the rentals list, stay on the list.
  if (formData.get("back") === "list") redirect("/dashboard/properties?renewed=1#renew-ads");
  redirect(`/dashboard/properties/${propertyId}?tab=distribute&post=renewed#distribute`);
}

/**
 * S702i: turn weekly Facebook Page posts on or off for the whole account.
 * Turning on needs a connected Page and counts as the go-ahead to post to it,
 * so it also sets automation_authorized on the Page connection.
 */
export async function setPageWeeklyPosts(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const turnOn = formData.get("on") === "1";
  const back = propertyId
    ? `/dashboard/properties/${propertyId}?tab=distribute`
    : "/dashboard/properties";
  const org = await getCurrentOrg();
  const admin = createAdminClient();
  if (!org || !admin) redirect(`${back}&pageposts=error#distribute`);

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const nowISO = new Date().toISOString();

  if (turnOn) {
    const { data: account } = await admin
      .from("distribution_channel_accounts")
      .select("account_status")
      .eq("organization_id", org.id)
      .eq("channel", "facebook_feed")
      .maybeSingle();
    if (!account || account.account_status !== "connected") {
      redirect(`${back}&pageposts=connect#distribute`);
    }
    await admin
      .from("distribution_channel_accounts")
      .update({
        automation_authorized: true,
        automation_authorized_at: nowISO,
        automation_authorized_by: user?.id ?? null,
        updated_at: nowISO,
      })
      .eq("organization_id", org.id)
      .eq("channel", "facebook_feed");
  }

  await admin
    .from("organizations")
    .update({
      page_weekly_posts: turnOn,
      page_weekly_posts_at: nowISO,
      page_weekly_posts_by: user?.id ?? null,
    })
    .eq("id", org.id);

  if (propertyId) revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`${back}&pageposts=${turnOn ? "on" : "off"}#distribute`);
}

export async function removeListingPost(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const id = String(formData.get("post_id") ?? "");
  if (!propertyId || !id) return;

  const supabase = createClient();
  // RLS scopes the delete to the caller's org. Leads keep their captured source
  // text; their listing_post_id FK is set null by the ON DELETE rule.
  await supabase.from("listing_posts").delete().eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?post=removed`);
}

// ===========================================================================
// Distribution launch runs (S412 Slice 2) — a saved, resumable posting session.
// Runs reuse the SAME listing_posts tracker: marking a channel "done" with a
// live URL produces (or refreshes) that channel's listing_posts row, so a run
// feeds source attribution + the Distribute cards with no separate write path.
// ===========================================================================
type PublishPropertyRow = {
  id: string;
  organization_id: string;
  status: string;
  address: string | null;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
  description: string | null;
};

type PublishPostRow = {
  id: string;
  portal: string;
  status: string;
  url: string | null;
  posted_on: string | null;
  created_at?: string | null;
};

type AutoCopyPropertyRow = PublishPropertyRow & {
  available_date: string | null;
  sqft: number | null;
  sqft_estimated?: boolean | null;
  floor: string | null;
  parking: string | null;
  laundry: string | null;
  air_conditioning: boolean | null;
  balcony: boolean | null;
  furnished: boolean | null;
  pet_friendly: boolean | null;
  pets_cats: boolean | null;
  pets_dogs: boolean | null;
  pets_dog_size: string | null;
  pets_notes: string | null;
  heat_included: boolean | null;
  hydro_included: boolean | null;
  water_included: boolean | null;
};

const REQUIRED_SHARE_BLOCKER_LABELS: Record<string, string> = {
  live: "Set the Vacantless public page Live.",
  address: "Add the rental address.",
  rent: "Set the monthly rent.",
  beds_baths: "Add beds and baths.",
};

function readinessBlockers(
  readiness: ShareReadiness,
  opts?: { includeLive?: boolean },
): string[] {
  return readiness.checks
    .filter((check) => check.required && !check.ok)
    .filter((check) => opts?.includeLive || check.key !== "live")
    .map((check) => REQUIRED_SHARE_BLOCKER_LABELS[check.key] ?? check.hint);
}

function canPublishFromStatus(status: string): boolean {
  return status === "draft" || status === "paused" || status === "off_market";
}

function livePostForChannel(
  posts: PublishPostRow[],
  channel: PublishChannelKey,
): PublishPostRow | null {
  if (!isPortalKey(channel)) return null;
  const live = posts
    .filter((post) => post.portal === channel && post.status === "live" && post.url)
    .sort((a, b) => {
      const ad = a.posted_on ?? a.created_at ?? "";
      const bd = b.posted_on ?? b.created_at ?? "";
      return bd.localeCompare(ad);
    });
  return live[0] ?? null;
}

function listingPostLabelForPortal(raw: unknown, portal: string): string | null {
  const label = normalizeText(raw);
  if (label) return label;
  return portal === "spacelist" || portal === "costar_loopnet"
    ? portalLabel(portal)
    : null;
}

function publishItemResolved(row: {
  status: string | null;
  publish_status: string | null;
}): boolean {
  if (isPublishStatus(row.publish_status)) {
    return isResolvedPublishStatus(row.publish_status);
  }
  return row.status === "done" || row.status === "skipped";
}

function autoCopyFacts(prop: AutoCopyPropertyRow): DraftFacts {
  return {
    beds: prop.beds,
    baths: prop.baths,
    unit_type: "unit",
    rent_cents: prop.rent_cents,
    parking: prop.parking,
    available_date: prop.available_date,
    // S799c: the drafted ad said "The unit is 650 square feet" from our own
    // estimate. An estimated size is left out of the wording.
    sqft: prop.sqft_estimated ? null : prop.sqft,
    floor: prop.floor,
    laundry: prop.laundry,
    air_conditioning: prop.air_conditioning,
    balcony: prop.balcony,
    furnished: prop.furnished,
    pet_friendly: prop.pet_friendly,
    pets_cats: prop.pets_cats,
    pets_dogs: prop.pets_dogs,
    pets_dog_size: prop.pets_dog_size,
    pets_notes: prop.pets_notes,
    heat_included: prop.heat_included,
    hydro_included: prop.hydro_included,
    water_included: prop.water_included,
  };
}

async function maybeAutoDraftDescription(
  supabase: ReturnType<typeof createClient>,
  prop: AutoCopyPropertyRow,
): Promise<string | null> {
  const enabled = envFlagEnabled(process.env.AUTO_LISTING_COPY_ENABLED);
  if (!enabled || !descriptionNeedsAutoDraft(prop.description)) {
    return prop.description;
  }
  const facts = autoCopyFacts(prop);
  const fallback = deterministicAutoDescription(facts);
  const aiDescription = await draftAutoListingDescriptionWithAi(facts, fallback, {
    location: descriptionLocation(prop.address),
  });
  const decision = chooseAutoListingCopy({
    enabled,
    currentDescription: prop.description,
    facts,
    aiDescription,
  });
  if (!decision.shouldWrite || !decision.description) return prop.description;

  await supabase
    .from("properties")
    .update({ description: decision.description })
    .eq("id", prop.id);
  return decision.description;
}

async function propertyPhotoCount(
  supabase: ReturnType<typeof createClient>,
  propertyId: string,
): Promise<number> {
  const { count } = await supabase
    .from("property_photos")
    .select("id", { count: "exact", head: true })
    .eq("property_id", propertyId);
  return count ?? 0;
}

async function maybePrepareAvailableListing(
  supabase: ReturnType<typeof createClient>,
  org: Org,
  propertyId: string,
): Promise<void> {
  const autoCopyEnabled = envFlagEnabled(process.env.AUTO_LISTING_COPY_ENABLED);
  const autoDistributionEnabled = autoDistributionEnabledForOrg(org.id);
  if (!autoCopyEnabled && !autoDistributionEnabled) return;

  const { data: propRow } = await supabase
    .from("properties")
    .select(
      "id, organization_id, status, address, rent_cents, beds, baths, description, parking, available_date, sqft, sqft_estimated, floor, laundry, air_conditioning, balcony, furnished, pet_friendly, pets_cats, pets_dogs, pets_dog_size, pets_notes, heat_included, hydro_included, water_included",
    )
    .eq("id", propertyId)
    .maybeSingle();
  const prop = propRow as AutoCopyPropertyRow | null;
  if (!prop || normalizePropertyStatus(prop.status) !== "available") return;

  const description = autoCopyEnabled
    ? await maybeAutoDraftDescription(supabase, prop)
    : prop.description;

  if (!autoDistributionEnabled) return;
  const photoCount = await propertyPhotoCount(supabase, propertyId);
  const readiness = listingFeedReadiness({
    id: prop.id,
    address: prop.address,
    rent_cents: prop.rent_cents,
    beds: prop.beds,
    baths: prop.baths,
    description,
    photos: photoCount > 0 ? new Array(photoCount).fill("x") : [],
  });
  if (!readiness.ready) return;

  const { data: accountRows } = await supabase
    .from("distribution_channel_accounts")
    .select("channel, account_status, automation_authorized")
    .eq("organization_id", org.id);
  const channels = autoDistributionChannels({
    organizationId: org.id,
    accountRows: (accountRows ?? []) as AutoDistributionAccountRow[],
  });
  if (channels.length === 0) return;
  try {
    await stageDistributionRunForProperty({
      supabase,
      org,
      propertyId,
      channels,
    });
  } catch (err) {
    console.error("maybePrepareAvailableListing: auto distribution failed", {
      propertyId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function stageDistributionRunForProperty({
  supabase,
  org,
  propertyId,
  channels,
}: {
  supabase: ReturnType<typeof createClient>;
  org: Org;
  propertyId: string;
  channels: PublishChannelKey[];
}): Promise<boolean> {
  if (!propertyId || channels.length === 0) return false;

  const { data: propRow } = await supabase
    .from("properties")
    .select("id, organization_id, status, address, rent_cents, beds, baths, description")
    .eq("id", propertyId)
    .maybeSingle();
  const prop = propRow as PublishPropertyRow | null;
  if (!prop) return false;
  const orgId = prop.organization_id;

  const [
    { count: photoCount },
    { count: availabilityCount },
    { data: posts },
    { data: partners },
    { data: accounts },
  ] =
    await Promise.all([
      supabase
        .from("property_photos")
        .select("id", { count: "exact", head: true })
        .eq("property_id", propertyId),
      // S710: weekly windows OR dated hours still to come (lib/viewing-times-count).
      countViewingTimes(supabase, orgId).then((count) => ({ count })),
      supabase
        .from("listing_posts")
        .select("id, portal, status, url, posted_on, created_at")
        .eq("property_id", propertyId)
        .neq("status", "removed"),
      supabase
        .from("distribution_partner_accounts")
        .select("channel, status, feed_url"),
      supabase
        .from("distribution_channel_accounts")
        .select("channel, account_status")
        .eq("organization_id", orgId),
    ]);

  const postRows = (posts ?? []) as PublishPostRow[];
  const partnerByChannel = new Map<string, PublishPartnerState>();
  for (const row of (partners ?? []) as Array<{
    channel: string;
    status: string;
    feed_url: string | null;
  }>) {
    partnerByChannel.set(row.channel, {
      status: normalizePartnerStatus(row.status),
      feedUrl: row.feed_url,
    });
  }
  const accountStatusByChannel = new Map<string, ChannelAccountStatus>();
  for (const row of (accounts ?? []) as Array<{
    channel: string;
    account_status: string | null;
  }>) {
    if (row.account_status) {
      accountStatusByChannel.set(row.channel, row.account_status as ChannelAccountStatus);
    }
  }

  const normalizedStatus = normalizePropertyStatus(prop.status);
  let effectiveStatus = normalizedStatus;
  let linkIsLive = isPublicBookable(effectiveStatus);
  const initialReadiness = buildShareReadiness({
    status: effectiveStatus,
    rentCents: prop.rent_cents,
    beds: prop.beds,
    baths: prop.baths,
    address: prop.address,
    photoCount: photoCount ?? 0,
    availabilityWindowCount: availabilityCount ?? 0,
    replyToEmail: org.reply_to_email,
  });

  const publicPageBlockers = readinessBlockers(initialReadiness, {
    includeLive: false,
  });
  if (!linkIsLive && !canPublishFromStatus(effectiveStatus)) {
    publicPageBlockers.unshift(
      effectiveStatus === "leased"
        ? "Leased rentals must be explicitly relisted before publishing."
        : "This rental cannot be published from its current status.",
    );
  }

  if (!linkIsLive && channels.includes("vacantless")) {
    // S868e: the same cap check as Set Live, Fill packs included.
    if (await liveRentalCapFull(supabase, org, propertyId)) {
      publicPageBlockers.push(freeCapLine());
    }
  }

  const canPublishPublicPage =
    !linkIsLive &&
    canPublishFromStatus(effectiveStatus) &&
    publicPageBlockers.length === 0;

  if (channels.includes("vacantless") && canPublishPublicPage) {
    await supabase
      .from("properties")
      .update({ status: "available" })
      .eq("id", propertyId);
    effectiveStatus = "available";
    linkIsLive = true;
  }

  const effectiveReadiness = buildShareReadiness({
    status: effectiveStatus,
    rentCents: prop.rent_cents,
    beds: prop.beds,
    baths: prop.baths,
    address: prop.address,
    photoCount: photoCount ?? 0,
    availabilityWindowCount: availabilityCount ?? 0,
    replyToEmail: org.reply_to_email,
  });
  const shareBlockers = readinessBlockers(effectiveReadiness, {
    includeLive: false,
  });
  const feed = feedSignal({
    status: effectiveStatus,
    rentCents: prop.rent_cents,
    beds: prop.beds,
    baths: prop.baths,
    address: prop.address,
    description: prop.description,
    photoCount: photoCount ?? 0,
    availabilityWindowCount: availabilityCount ?? 0,
  });
  const publicUrl = `/r/${propertyId}`;
  // S869c: the feed URL carries its key (lib/feed-key).
  const orgFeedUrl = feedPath(org.slug);
  const networkFeedEnabled = Boolean(process.env.NETWORK_FEED_TOKEN?.trim());

  const contextForChannel = (channel: PublishChannelKey): PublishChannelContext => {
    const livePost = livePostForChannel(postRows, channel);
    return {
      linkIsLive,
      canPublishPublicPage,
      publicPageBlockers,
      shareBlockers,
      feedInFeed: feed.ok,
      feedHint: feed.hint,
      publicUrl,
      orgFeedUrl,
      networkFeedEnabled,
      partner: partnerByChannel.get(channel) ?? null,
      channelAccountStatus: accountStatusByChannel.get(channel) ?? null,
      existingLiveUrl: livePost?.url ?? null,
      existingListingPostId: livePost?.id ?? null,
    };
  };
  const plans = channels.map((channel) =>
    preparePublishChannel(channel, contextForChannel(channel)),
  );
  const now = new Date().toISOString();

  const reservedByChannel = new Map<string, string>();
  for (const plan of plans) {
    if (plan.listingPostId) continue;
    if (!isCopilotChannel(plan.key) || !isPortalKey(plan.key)) continue;
    const reuseId = reservableTrackerId(
      postRows.map((r) => ({
        id: r.id,
        portal: r.portal,
        status: r.status,
        created_at: r.created_at ?? "",
      })),
      plan.key,
    );
    if (reuseId) {
      reservedByChannel.set(plan.key, reuseId);
      continue;
    }
    const { data: draft, error: draftErr } = await supabase
      .from("listing_posts")
      .insert({
        organization_id: orgId,
        property_id: propertyId,
        portal: plan.key,
        label: listingPostLabelForPortal(null, plan.key),
        status: "draft",
        url: null,
      })
      .select("id")
      .single();
    if (draft?.id) {
      reservedByChannel.set(plan.key, draft.id as string);
    } else if (draftErr) {
      const { data: raced } = await supabase
        .from("listing_posts")
        .select("id")
        .eq("property_id", propertyId)
        .eq("portal", plan.key)
        .eq("status", "draft")
        .is("url", null)
        .limit(1)
        .maybeSingle();
      if (raced?.id) reservedByChannel.set(plan.key, raced.id as string);
    }
  }

  const { data: existing } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  let runId = existing?.id as string | undefined;
  if (!runId) {
    const { data: run } = await supabase
      .from("distribution_runs")
      .insert({ organization_id: orgId, property_id: propertyId, status: "active" })
      .select("id")
      .single();
    runId = run?.id as string | undefined;
  }
  if (!runId) return false;

  await supabase.from("distribution_run_items").upsert(
    plans.map((plan) => ({
      organization_id: orgId,
      run_id: runId,
      channel: plan.key,
      status: legacyRunStatusForPublishStatus(plan.status),
      publish_status: plan.status,
      mode: plan.mode,
      blockers: plan.blockers,
      external_url: plan.externalUrl,
      listing_post_id: plan.listingPostId ?? reservedByChannel.get(plan.key) ?? null,
      operator_action_url: plan.operatorActionUrl,
      audit_message: plan.auditMessage,
      last_attempted_at: now,
      last_verified_at: plan.status === "live" ? now : null,
      error_code:
        plan.status === "blocked" || plan.status === "rejected"
          ? plan.status
          : null,
      error_message:
        plan.status === "blocked" || plan.status === "rejected"
          ? plan.blockers.join(" ")
          : null,
      updated_at: now,
    })),
    { onConflict: "run_id,channel" },
  );

  return true;
}

export async function listChannelTileStatuses(
  orgId: string,
): Promise<ChannelTileStatusRow[]> {
  const supabase = createClient();

  return listChannelTileStatusesFromAccounts(
    orgId,
    async () => {
      const { data: accounts } = await supabase
        .from("distribution_channel_accounts")
        .select(
          "channel, account_status, automation_authorized, external_account_label, spend_authorized, spend_max_cents, spend_revoked_at, capabilities",
        )
        .eq("organization_id", orgId);

      return (accounts ?? []) as DistributionChannelAccountTileRow[];
    },
    // Post Everywhere Slice 1 (SPEC-S688 3.3): the 0225 session-status view,
    // RLS + column grant, no secret columns. Only with the wizard flag on; with
    // it off (or the view unreadable, e.g. before 0225 is applied) the tiles
    // resolve from the account row alone, exactly as before this slice.
    process.env.DISTRIBUTION_WIZARD_ENABLED === "1"
      ? async () => {
          const { data: sessions, error } = await supabase
            .from("distribution_channel_session_status")
            .select(
              "channel, account_label, alive, cap_used, cap_total, last_checked_at, last_check_code, last_check_error, check_pending, stale, last_validated_at",
            )
            .eq("organization_id", orgId);
          if (error) return undefined;
          return (sessions ?? []) as DistributionChannelSessionStatusRow[];
        }
      : undefined,
  );
}

export async function propertyAfterLiveSummary(
  propertyId: string,
): Promise<AfterLiveSummary> {
  const supabase = createClient();

  const [leadsResult, postsResult] = await Promise.all([
    supabase
      .from("leads")
      .select("id, organization_id, property_id, source, name, email, phone, created_at")
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false }),
    supabase
      .from("listing_posts")
      .select("portal, status, created_at")
      .eq("property_id", propertyId)
      .order("created_at", { ascending: true }),
  ]);

  return buildAfterLiveSummary(
    (leadsResult.data ?? []) as AfterLiveLeadRow[],
    (postsResult.data ?? []) as AfterLiveListingPostRow[],
  );
}

export async function startDistributionRun(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const channels = Array.from(new Set(
    formData
      .getAll("channels")
      .map(normalizePublishChannel)
      .filter((c): c is PublishChannelKey => c !== null),
  ));
  if (channels.length === 0) {
    redirect(`/dashboard/properties/${propertyId}?runerr=nochannels#distribute-header`);
  }

  const supabase = createClient();
  const staged = await stageDistributionRunForProperty({
    supabase,
    org,
    propertyId,
    channels,
  });
  if (!staged) redirect("/dashboard/properties?forbidden=1");

  revalidatePath(`/dashboard/properties/${propertyId}`);
  revalidatePath("/dashboard/properties");
  redirect(`/dashboard/properties/${propertyId}?run=started#distribute-header`);
}

export async function updateRunItem(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyIdForm = String(formData.get("property_id") ?? "");
  const itemId = String(formData.get("item_id") ?? "");
  if (!propertyIdForm || !itemId) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const hasPublishStatus = formData.has("publish_status");
  const publishStatus = hasPublishStatus
    ? normalizePublishStatus(formData.get("publish_status"))
    : null;
  const status = publishStatus
    ? legacyRunStatusForPublishStatus(publishStatus)
    : normalizeRunItemStatus(formData.get("status"));
  const url = normalizeUrl(formData.get("external_url"));
  const notes = normalizeText(formData.get("notes"));

  const supabase = createClient();
  const radarClockEnabled = envFlagEnabled(process.env.RELIST_RADAR_CLOCK_ENABLED);
  const itemSelect: string = radarClockEnabled
    ? "id, run_id, channel, listing_post_id, external_url, external_posted_at"
    : "id, run_id, channel, listing_post_id";
  // RLS scopes this to the caller's org.
  const { data: itemRaw } = await supabase
    .from("distribution_run_items")
    .select(itemSelect)
    .eq("id", itemId)
    .maybeSingle();
  const item = itemRaw as unknown as {
    id: string;
    run_id: string;
    channel: string;
    listing_post_id: string | null;
    external_url?: string | null;
    external_posted_at?: string | null;
  } | null;
  if (!item) {
    redirect(`/dashboard/properties/${propertyIdForm}?runerr=notfound#distribute-header`);
  }
  // Authoritative property + org come from the run (RLS-scoped), never the form,
  // so a tampered property_id can't cross-link this listing_post to another org.
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("property_id, organization_id")
    .eq("id", item.run_id)
    .maybeSingle();
  if (!run) {
    redirect(`/dashboard/properties/${propertyIdForm}?runerr=notfound#distribute-header`);
  }
  const propertyId = run.property_id as string;
  const orgId = run.organization_id as string;

  // S695: the co-pilot panel and completeCopilotPost are gone (DECISION-S694).
  // Facebook / Kijiji / Viewit items now go live through the same gate as every
  // other portal: the block below refuses a live flip without a valid ad URL for
  // that portal, so the S482 P1 promise (never live without proof) still holds.

  // Portal channels (RentFaster / Realtor.ca / Rentals.ca / Zumper / Kijiji /
  // Facebook / Viewit) marked live via the generic status form must carry a VALID listing URL
  // for that portal. validateListingPost enforces the per-portal proof shape (the
  // S489 realtor_ca + rentfaster gates, plus the baseline "live needs a real web
  // URL"). Refuse the live flip when it fails, so the item's own publish_status
  // can't bypass a proof gate that only guarded the listing_posts write (Codex
  // S489 P1).
  if (publishStatus === "live" && isPortalKey(item.channel)) {
    const proof = validateListingPost({
      portal: normalizePortal(item.channel),
      status: "live",
      url,
    });
    if (!proof.ok) {
      redirect(
        `/dashboard/properties/${propertyId}?runerr=needs_valid_url#distribute-header`,
      );
    }
  }

  // S695: a portal item flipped live through this form now writes the same
  // durable proof row the deleted completeCopilotPost wrote (verified_live +
  // an operator attempt). Without it the send-live stage never counts the site
  // as live (lib/stage3-send-live.ts needs the verified_live row). Fail-closed
  // and FIRST, before the tracker write, so a failed proof leaves no live
  // listing_posts row behind; the proof carries the existing tracker id when
  // there is one, as completeCopilotPost did.
  const now = new Date().toISOString();
  if (publishStatus === "live" && isPortalKey(item.channel) && url) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const verId = await recordVerificationAndAttempt(supabase, {
      orgId,
      userId: user?.id ?? null,
      channel: item.channel,
      verificationType: "external_url",
      result: "verified_live",
      propertyId,
      runId: item.run_id,
      runItemId: itemId,
      listingPostId: (item.listing_post_id as string | null) ?? null,
      transport: null,
      externalUrl: url,
      screenshotPath: null,
      matchedFields: { operatorConfirmed: true },
      failureReason: notes,
      actorType: "operator",
      nowISO: now,
    });
    if (!verId) {
      redirect(
        `/dashboard/properties/${propertyId}?runerr=prooffail#distribute-header`,
      );
    }
  }

  // Marking a channel done WITH a live URL produces or refreshes its tracked
  // listing_posts row so the run feeds attribution + the Distribute cards.
  let listingPostId = (item.listing_post_id as string | null) ?? null;
  if (status === "done" && url && isPortalKey(item.channel)) {
    const portal = normalizePortal(item.channel);
    const check = validateListingPost({ portal, status: "live", url });
    if (check.ok) {
      // Reuse the existing tracker for this property+channel (most-recent
      // non-removed post) rather than inserting a SECOND post for a channel
      // Slice 1 already tracks - keeps the "same tracker, no duplicate" promise.
      if (!listingPostId) {
        const { data: existingPost } = await supabase
          .from("listing_posts")
          .select("id")
          .eq("property_id", propertyId)
          .eq("portal", portal)
          .neq("status", "removed")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (existingPost?.id) listingPostId = existingPost.id as string;
      }
      if (listingPostId) {
        await supabase
          .from("listing_posts")
          .update({ url, status: "live" })
          .eq("id", listingPostId);
      } else {
        const { data: post } = await supabase
          .from("listing_posts")
          .insert({
            organization_id: orgId,
            property_id: propertyId,
            portal,
            label: listingPostLabelForPortal(null, portal),
            url,
            status: "live",
          })
          .select("id")
          .single();
        listingPostId = (post?.id as string | undefined) ?? null;
      }
    }
  }

  const clockUpdate =
    publishStatus === "live"
      ? buildRelistRadarClockUpdate({
          enabled: radarClockEnabled,
          organizationId: orgId,
          channel: item.channel as string,
          nowISO: now,
          existingExternalPostedAt: item.external_posted_at as string | null,
          existingExternalUrl: item.external_url as string | null,
          nextExternalUrl: url,
        })
      : {};

  await supabase
    .from("distribution_run_items")
    .update({
      status,
      publish_status: publishStatus,
      external_url: url,
      ...clockUpdate,
      notes,
      listing_post_id: listingPostId,
      last_verified_at: publishStatus === "live" ? now : null,
      error_code:
        publishStatus === "blocked" || publishStatus === "rejected"
          ? publishStatus
          : null,
      error_message:
        publishStatus === "blocked" || publishStatus === "rejected"
          ? notes
          : null,
      updated_at: now,
    })
    .eq("id", itemId);

  // Complete the run once every item is resolved (done/skipped); reopen if not.
  const { data: siblings } = await supabase
    .from("distribution_run_items")
    .select("status, publish_status")
    .eq("run_id", item.run_id);
  const rows = (siblings ?? []) as {
    status: string | null;
    publish_status: string | null;
  }[];
  const allResolved = rows.length > 0 && rows.every(publishItemResolved);
  await supabase
    .from("distribution_runs")
    .update({
      status: allResolved ? "completed" : "active",
      completed_at: allResolved ? new Date().toISOString() : null,
    })
    .eq("id", item.run_id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?run=saved#distribute-header`);
}

export async function addRunChannel(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const runId = String(formData.get("run_id") ?? "");
  if (!runId) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const channel = normalizePublishChannel(formData.get("channel"));

  const supabase = createClient();
  // The run must belong to the caller's org (RLS-scoped); derive its property +
  // org rather than trusting the form.
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("property_id, organization_id")
    .eq("id", runId)
    .maybeSingle();
  if (!run) redirect("/dashboard/properties?forbidden=1");
  const propertyId = run.property_id as string;

  if (channel) {
    // Distribution hardening #2: when a co-pilot portal channel is ADDED to a run,
    // reserve its per-channel tracked link too (mirrors startDistributionRun).
    // Only for a brand-new run item (an existing item keeps its own tracker; the
    // ignoreDuplicates upsert below leaves it untouched), so no draft is orphaned.
    let reservedPostId: string | null = null;
    if (isCopilotChannel(channel) && isPortalKey(channel)) {
      const { data: existingItem } = await supabase
        .from("distribution_run_items")
        .select("id")
        .eq("run_id", runId)
        .eq("channel", channel)
        .maybeSingle();
      if (!existingItem) {
        const { data: existingPosts } = await supabase
          .from("listing_posts")
          .select("id, portal, status, created_at")
          .eq("property_id", propertyId)
          .eq("portal", channel)
          .neq("status", "removed");
        reservedPostId = reservableTrackerId(
          ((existingPosts ?? []) as Array<{
            id: string;
            portal: string;
            status: string;
            created_at: string | null;
          }>).map((r) => ({
            id: r.id,
            portal: r.portal,
            status: r.status,
            created_at: r.created_at ?? "",
          })),
          channel,
        );
        if (!reservedPostId) {
          const { data: draft, error: draftErr } = await supabase
            .from("listing_posts")
            .insert({
              organization_id: run.organization_id as string,
              property_id: propertyId,
              portal: channel,
              label: listingPostLabelForPortal(null, channel),
              status: "draft",
              url: null,
            })
            .select("id")
            .single();
          if (draft?.id) {
            reservedPostId = draft.id as string;
          } else if (draftErr) {
            // Lost a concurrent reservation race (0144 partial unique index).
            const { data: raced } = await supabase
              .from("listing_posts")
              .select("id")
              .eq("property_id", propertyId)
              .eq("portal", channel)
              .eq("status", "draft")
              .is("url", null)
              .limit(1)
              .maybeSingle();
            reservedPostId = (raced?.id as string | undefined) ?? null;
          }
        }
      }
    }
    await supabase.from("distribution_run_items").upsert(
      {
        organization_id: run.organization_id as string,
        run_id: runId,
        channel,
        status: "pending",
        publish_status: "queued",
        listing_post_id: reservedPostId,
      },
      { onConflict: "run_id,channel", ignoreDuplicates: true },
    );
    // Adding a channel reopens a completed run.
    await supabase
      .from("distribution_runs")
      .update({ status: "active", completed_at: null })
      .eq("id", runId)
      .eq("status", "completed");
  }
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?run=saved#distribute-header`);
}

/**
 * Start a site post from the Publish Everywhere surface for a channel a person
 * posts on (Facebook Marketplace, Kijiji, Viewit), creating the distribution run +
 * run item ON DEMAND when none exists yet. Ensures the run/item via the same
 * stageDistributionRunForProperty the launcher uses (scoped to this one channel),
 * then returns to the property page, where the row now carries the item and its
 * "we post it for you" (concierge) action. S695: this used to route to the
 * co-pilot sidecar; DECISION-S694 removed the self-guided path.
 */
export async function startSitePost(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties?forbidden=1");
  const channel = normalizePublishChannel(formData.get("channel"));
  // Only channels someone actually posts for the landlord: the co-pilot
  // channels (Kijiji / Facebook Marketplace) and, S702w, the sites our posting
  // robot handles (Rentals.ca / Zumper are feed sites in the catalog).
  if (!channel || !(isCopilotChannel(channel) || isRobotPostedChannel(channel))) {
    redirect(`/dashboard/properties/${propertyId}?runerr=copilotchannel#distribute-header`);
  }
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  // S704: a site this org is not shown (Marketplace, Rentals.ca outside Agile)
  // cannot be added by a hand-built form post either.
  if (isHiddenForOrg(channel, org.id)) {
    redirect(`/dashboard/properties/${propertyId}?runerr=copilotchannel#distribute-header`);
  }

  const supabase = createClient();
  // S713: Kijiji, Rentals.ca and Zumper are posted by our robot, which is the
  // paid Posting add-on. Marketplace (the kit) stays open to every org.
  let robotAccess: RobotPostingAccess | null = null;
  if (isRobotPostedChannel(channel)) {
    robotAccess = await readRobotPostingAccess(supabase, org.id, { rental: propertyId });
    // S875: the robot no longer runs Rentals.ca, for any account.
    if (!robotAccess.allowed || !robotRunsChannel(channel)) {
      redirect(`/dashboard/properties/${propertyId}?run=postingaddon#distribute-header`);
    }
    // S760: without a sign-in the robot can only park the item at needs-login
    // and email "needs you" later (seen on the Lakeview walk, 2026-11-06).
    // Send the landlord to the one-time sites setup instead of queueing.
    const { data: authorized } = await supabase
      .from("distribution_channel_accounts")
      .select("channel")
      .eq("organization_id", org.id)
      .eq("channel", channel)
      .eq("automation_authorized", true)
      .maybeSingle();
    if (!authorized) {
      redirect(`${SITES_SETUP_HREF}?property=${encodeURIComponent(propertyId)}`);
    }
  }
  // RLS-scoped: a foreign property id returns nothing.
  const { data: propRow } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .maybeSingle();
  if (!propRow) redirect("/dashboard/properties?forbidden=1");

  // Ensure an active run exists AND carries an item for this channel. Reuses the
  // launcher's staging (builds copy + tracked link + plan and upserts the item),
  // scoped to just this channel so nothing else is added to the run.
  try {
    await stageDistributionRunForProperty({
      supabase,
      org,
      propertyId,
      channels: [channel],
    });
  } catch (err) {
    console.error("startSitePost: staging failed", {
      propertyId,
      channel,
      error: err instanceof Error ? err.message : String(err),
    });
    redirect(`/dashboard/properties/${propertyId}?runerr=claimfailed#distribute-header`);
  }

  // Confirm the item exists before returning to the page.
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  const runId = (run?.id as string | undefined) ?? null;
  let itemId: string | null = null;
  if (runId) {
    const { data: item } = await supabase
      .from("distribution_run_items")
      .select("id")
      .eq("run_id", runId)
      .eq("channel", channel)
      .maybeSingle();
    itemId = (item?.id as string | undefined) ?? null;
  }
  if (!itemId) {
    redirect(`/dashboard/properties/${propertyId}?runerr=notfound#distribute-header`);
  }
  // S757: with "post without asking each time" on, this click is the request:
  // queue the robot now instead of waiting for a second "Post it for me".
  if (
    runId &&
    queueOnFirstClick({
      channel,
      autopilot: robotAccess?.autopilot,
      addonAllowed: robotAccess?.allowed === true,
    })
  ) {
    const queued = await queueRobotRunItems(supabase, runId, [channel]);
    if (queued > 0) {
      revalidatePath(`/dashboard/properties/${propertyId}`);
      redirect(`/dashboard/properties/${propertyId}?run=concierge#distribute-header`);
    }
  }
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?run=saved#distribute-header`);
}

export async function cancelDistributionRun(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const runId = String(formData.get("run_id") ?? "");
  if (!runId) return;
  const supabase = createClient();
  // Derive the property from the run (RLS-scoped); the update is org-gated by RLS
  // anyway, but this also keeps the redirect on the caller's own property.
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("property_id")
    .eq("id", runId)
    .maybeSingle();
  if (!run) redirect("/dashboard/properties?forbidden=1");
  const propertyId = run.property_id as string;
  await supabase
    .from("distribution_runs")
    .update({ status: "cancelled", completed_at: new Date().toISOString() })
    .eq("id", runId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?run=cancelled#distribute-header`);
}

// ===========================================================================
// Feed-partner onboarding (S412 Slice 3) — ORG-level upsert. One account per
// (org, channel); edited from a feed-eligible channel card on any listing.
// ===========================================================================
const PARTNER_CHANNEL_KEYS = [
  "rentals_ca",
  "rentfaster",
  "zumper",
  "viewit",
  "realtor_ca",
  "other",
] as const;

export async function upsertPartnerAccount(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const channel = String(formData.get("channel") ?? "").trim();
  if (!(PARTNER_CHANNEL_KEYS as readonly string[]).includes(channel)) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const supabase = createClient();
  await supabase.from("distribution_partner_accounts").upsert(
    {
      organization_id: org.id,
      channel,
      status: normalizePartnerStatus(formData.get("status")),
      feed_url: normalizeUrl(formData.get("feed_url")),
      partner_contact: normalizeText(formData.get("partner_contact")),
      submitted_on: normalizeDate(formData.get("submitted_on")),
      accepted_on: normalizeDate(formData.get("accepted_on")),
      last_checked_on: normalizeDate(formData.get("last_checked_on")),
      notes: normalizeText(formData.get("notes")),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,channel" },
  );

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?partner=saved#distribute-header`);
}

// ===========================================================================
// Property photos — upload + cover + reorder + delete (Supabase Storage).
// Files ride this server action as multipart FormData (body cap raised in
// next.config). Each file is validated against lib/photos before it touches
// Storage; the bucket + storage RLS (migration 0019) are the backstop. All
// actions are redirect-based to dodge the 503 WATCH on revalidate-only actions.
// Status is surfaced back via ?photos=… / ?photoerr=… on the property page.
// ===========================================================================

type PhotoRow = PhotoLike & { storage_path: string };

export type PropertyPhotoView = PhotoLike & {
  url: string;
  /** S832c: looks dark or blurry (lib/photo-quality.ts); null = fine or not checked. */
  quality_flag?: PhotoQualityFlag | null;
  /** S712: marked as a building photo (shared with units that have none). */
  building_photo?: boolean | null;
  /** S712: a copy of another unit's building photo. */
  copied_from?: string | null;
};

export type PhotoUploadActionReason =
  | "none"
  | "max"
  | "type"
  | "size"
  | "empty"
  | "forbidden"
  | "sign"
  | "path"
  | "failed";

export type PhotoUploadTarget = {
  id: string;
  name: string;
  type: string;
  sizeBytes: number;
  storagePath: string;
  order: number;
  signedUrl: string;
  uploadToken: string;
};

export type CreatePhotoUploadTargetsResult =
  | { ok: true; targets: PhotoUploadTarget[] }
  | { ok: false; reason: PhotoUploadActionReason };

export type ConfirmPropertyPhotosResult =
  | { ok: true; added: number; photos: PropertyPhotoView[] }
  | { ok: false; reason: PhotoUploadActionReason };

type PropertyPhotoAuth = {
  supabase: ReturnType<typeof createClient>;
  org: NonNullable<Awaited<ReturnType<typeof getCurrentOrg>>>;
};

async function requirePropertyPhotoAccess(
  propertyId: string,
): Promise<PropertyPhotoAuth | null> {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  if (!propertyId) return null;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const { data: property } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!property) return null;
  return { supabase, org };
}

async function loadPropertyPhotoViews(
  supabase: ReturnType<typeof createClient>,
  propertyId: string,
): Promise<PropertyPhotoView[]> {
  const { data } = await supabase
    .from("property_photos")
    .select("id, url, sort_order, is_cover, building_photo, copied_from, quality_flag")
    .eq("property_id", propertyId);
  return sortPhotos((data ?? []) as PropertyPhotoView[]);
}

/**
 * Pull the browser File objects out of a FormData "photos" field, dropping the
 * 0-byte entry an empty file input yields. Shared by the upload action and the
 * create-with-photos flow.
 */
function photoFilesFromForm(formData: FormData): File[] {
  return formData
    .getAll("photos")
    .filter(
      (f): f is File =>
        typeof f === "object" && f !== null && "size" in f && "type" in f,
    )
    .filter((f) => f.size > 0);
}

type UploadPhotosOutcome =
  | { ok: true; uploaded: number }
  | { ok: false; reason: string };

/**
 * Shared photo-upload core (S409): validate + cap + store + insert a batch of
 * photo files onto an EXISTING property. Extracted from uploadPropertyPhotos so
 * the create-a-rental flow can attach photos in the same step — a listing should
 * never launch photoless (the diagnosed S408 conversion leak). Routing-free: the
 * caller owns its own redirect/revalidate. Best-effort per file (a failed
 * upload/insert is skipped and its orphaned object rolled back); returns the
 * count actually stored, or a reason string the caller maps to a ?photoerr code.
 */
async function uploadPhotosForProperty(
  supabase: ReturnType<typeof createClient>,
  org: NonNullable<Awaited<ReturnType<typeof getCurrentOrg>>>,
  propertyId: string,
  files: File[],
  existingRows: PhotoLike[],
): Promise<UploadPhotosOutcome> {
  if (files.length === 0) return { ok: false, reason: "none" };

  // The per-rental photo allowance is plan-scoped (Premium gets more). Every
  // current plan resolves to the base cap, so this is behavior-identical today.
  if (existingRows.length + files.length > photoCapForPlan(org.plan)) {
    return { ok: false, reason: "max" };
  }

  // Reject the whole batch on the first bad file so the operator re-picks with
  // a clear message rather than getting a confusing partial upload.
  for (const f of files) {
    const v = validatePhotoUpload({ type: f.type, size: f.size });
    if (!v.ok) return { ok: false, reason: v.reason };
  }

  let order = nextSortOrder(existingRows);
  let firstEver = existingRows.length === 0;
  let uploaded = 0;

  for (const file of files) {
    const photoId = crypto.randomUUID();
    const path = photoStoragePath(
      org.id,
      propertyId,
      photoId,
      extForType(file.type),
    );

    const { error: upErr } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) continue; // best-effort: skip a failed file, keep going

    const {
      data: { publicUrl },
    } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);

    const { error: insErr } = await supabase.from("property_photos").insert({
      id: photoId,
      organization_id: org.id,
      property_id: propertyId,
      storage_path: path,
      url: publicUrl,
      sort_order: order,
      is_cover: firstEver, // the very first photo on a unit becomes the cover
    });
    if (insErr) {
      // Roll back the orphaned object so Storage and the table stay in sync.
      const { error: rbErr } = await supabase.storage
        .from(PHOTO_BUCKET)
        .remove([path]);
      if (rbErr) {
        console.error("uploadPhotos: rollback remove failed", {
          path,
          error: rbErr.message,
        });
      }
      continue;
    }

    order += 1;
    firstEver = false;
    uploaded += 1;
  }

  if (uploaded === 0) return { ok: false, reason: "failed" };
  return { ok: true, uploaded };
}

export async function createPhotoUploadTargets(
  propertyId: string,
  files: PhotoUploadMetadata[],
): Promise<CreatePhotoUploadTargetsResult> {
  const auth = await requirePropertyPhotoAccess(propertyId);
  if (!auth) return { ok: false, reason: "forbidden" };
  const { supabase, org } = auth;

  const { data: existing } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover")
    .eq("property_id", propertyId);
  const existingRows = (existing ?? []) as PhotoLike[];

  const plan = planPhotoDirectUploads({
    orgId: org.id,
    propertyId,
    files,
    existingRows,
    photoCap: photoCapForPlan(org.plan),
    createId: () => crypto.randomUUID(),
  });
  if (!plan.ok) return { ok: false, reason: plan.reason };

  const targets: PhotoUploadTarget[] = [];
  for (const upload of plan.uploads) {
    const { data, error } = await supabase.storage
      .from(PHOTO_BUCKET)
      .createSignedUploadUrl(upload.storagePath);
    if (error || !data) return { ok: false, reason: "sign" };
    targets.push({
      ...upload,
      signedUrl: data.signedUrl,
      uploadToken: data.token,
    });
  }
  return { ok: true, targets };
}

export async function confirmPropertyPhotos(
  propertyId: string,
  uploaded: ConfirmedPhotoUploadInput[],
  // S832c: "Brighten these photos" on the upload box (on by default).
  opts?: { touchUp?: boolean },
): Promise<ConfirmPropertyPhotosResult> {
  const auth = await requirePropertyPhotoAccess(propertyId);
  if (!auth) return { ok: false, reason: "forbidden" };
  const { supabase, org } = auth;

  const normalized = normalizeConfirmedPhotoUploads(
    uploaded,
    org.id,
    propertyId,
  );
  if (!normalized.ok) return { ok: false, reason: normalized.reason };

  const { data: existing } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover, storage_path")
    .eq("property_id", propertyId);
  const existingRows = (existing ?? []) as PhotoRow[];
  const existingPaths = new Set(existingRows.map((row) => row.storage_path));
  const newUploads = normalized.uploads.filter(
    (upload) => !existingPaths.has(upload.storagePath),
  );

  if (newUploads.length === 0) {
    return {
      ok: true,
      added: 0,
      photos: await loadPropertyPhotoViews(supabase, propertyId),
    };
  }

  const remaining = photoCapForPlan(org.plan) - existingRows.length;
  if (remaining <= 0) {
    await supabase.storage
      .from(PHOTO_BUCKET)
      .remove(newUploads.map((upload) => upload.storagePath));
    return { ok: false, reason: "max" };
  }

  const accepted = newUploads.slice(0, remaining);
  const overflow = newUploads.slice(remaining);
  if (overflow.length > 0) {
    await supabase.storage
      .from(PHOTO_BUCKET)
      .remove(overflow.map((upload) => upload.storagePath));
  }

  let order = nextSortOrder(existingRows);
  let firstEver = existingRows.length === 0;
  let added = 0;

  for (const upload of accepted) {
    const { data: exists, error: existsErr } = await supabase.storage
      .from(PHOTO_BUCKET)
      .exists(upload.storagePath);
    if (existsErr || !exists) continue;

    const {
      data: { publicUrl },
    } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(upload.storagePath);

    // S832c: the brightened copy is shown, the upload is kept as the
    // original, and the shown photo is checked for dark or blurry.
    const { touched, qualityFlag } = await processUploadedPhoto(supabase, {
      orgId: org.id,
      propertyId,
      photoId: upload.photoId,
      storagePath: upload.storagePath,
      touchUp: opts?.touchUp === true,
    });

    const { error: insErr } = await supabase.from("property_photos").insert({
      id: upload.photoId,
      organization_id: org.id,
      property_id: propertyId,
      storage_path: touched?.storagePath ?? upload.storagePath,
      url: touched?.url ?? publicUrl,
      sort_order: order,
      is_cover: firstEver,
      quality_flag: qualityFlag,
      ...(touched
        ? {
            touched_up: true,
            original_storage_path: touched.originalStoragePath,
            original_url: touched.originalUrl,
          }
        : {}),
    });
    if (insErr) {
      if (touched) await supabase.storage.from(PHOTO_BUCKET).remove([touched.storagePath]);
      continue;
    }

    order += 1;
    firstEver = false;
    added += 1;
  }

  if (added === 0) return { ok: false, reason: "failed" };

  // S762: a photo change reaches the ads like any other edit.
  if (added > 0) await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  return {
    ok: true,
    added,
    photos: await loadPropertyPhotoViews(supabase, propertyId),
  };
}

export async function uploadPropertyPhotos(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;

  const fail = (reason: string): never =>
    redirect(`/dashboard/properties/${propertyId}?photoerr=${reason}`);

  const auth = await requirePropertyPhotoAccess(propertyId);
  if (!auth) return fail("forbidden");
  const { supabase, org } = auth;

  // Browser File objects arrive as FormData entries named "photos".
  const files = photoFilesFromForm(formData);
  if (files.length === 0) return fail("none");

  // Enforce the per-unit cap against what's already stored.
  const { data: existing } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover")
    .eq("property_id", propertyId);
  const existingRows = (existing ?? []) as PhotoLike[];

  const result = await uploadPhotosForProperty(
    supabase,
    org,
    propertyId,
    files,
    existingRows,
  );
  if (!result.ok) return fail(result.reason);

  // S762: a photo change reaches the ads like any other edit.
  await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?photos=${result.uploaded}`);
}

// ---------------------------------------------------------------------------
// Import photos from operator-pasted direct image links (REAL-WORLD-INTAKE
// item Q, Phase 1). The realtor-onboarding path (paste MLS -> prefill -> copy)
// always leaves photos as the one manual step; this lets an operator paste
// direct image links instead of saving + re-selecting files.
//
// SSRF posture: a server fetch of an operator-supplied URL must not be steerable
// at internal/cloud-metadata addresses. The pure lib/image-url-import module
// holds the rules (scheme/host/IP-range checks + magic-byte sniffing); the
// helper below adds the impure parts: it RESOLVES the hostname and rejects if
// ANY resolved address is private/reserved, follows redirects MANUALLY and
// re-validates every hop, and caps both response size and time. We trust the
// bytes (magic-byte sniff), never the Content-Type header, for the stored type.
// ---------------------------------------------------------------------------

const IMPORT_FETCH_TIMEOUT_MS = 10_000;
const IMPORT_MAX_REDIRECTS = 3;

/** Resolve a hostname and confirm EVERY address it maps to is public. */
async function hostResolvesToPublicOnly(host: string): Promise<boolean> {
  try {
    const dns = await import("node:dns/promises");
    const addrs = await dns.lookup(host, { all: true });
    if (addrs.length === 0) return false;
    return addrs.every((a) => !isBlockedAddress(a.address));
  } catch {
    return false;
  }
}

type FetchedImage = { bytes: Uint8Array; type: string };

/**
 * Fetch one image URL safely, or return null on any failure (best-effort per
 * link). Validates scheme/host, resolves + re-checks the IP, follows redirects
 * manually re-validating each hop, caps size + time, and confirms the bytes are
 * a supported image via magic-byte sniff.
 */
async function fetchImageFromUrl(rawUrl: string): Promise<FetchedImage | null> {
  let current = rawUrl;
  for (let hop = 0; hop <= IMPORT_MAX_REDIRECTS; hop++) {
    const v = validateImageUrl(current);
    if (!v.ok) return null;
    if (!(await hostResolvesToPublicOnly(v.host))) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), IMPORT_FETCH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(v.url, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "VacantlessImporter/1.0", Accept: "image/*" },
      });
    } catch {
      clearTimeout(timer);
      return null;
    }

    // Manual redirect: re-validate the next hop's URL rather than letting fetch
    // follow it (a redirect could otherwise point back at an internal address).
    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      const loc = res.headers.get("location");
      if (!loc) return null;
      try {
        current = new URL(loc, v.url).href;
      } catch {
        return null;
      }
      continue;
    }

    if (!res.ok || !res.body) {
      clearTimeout(timer);
      return null;
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_PHOTO_BYTES) {
      clearTimeout(timer);
      return null;
    }

    // Stream with a hard size cap so a server that omits/lies about
    // Content-Length still can't make us buffer an unbounded body.
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.length;
          if (total > MAX_PHOTO_BYTES) {
            await reader.cancel();
            clearTimeout(timer);
            return null;
          }
          chunks.push(value);
        }
      }
    } catch {
      clearTimeout(timer);
      return null;
    }
    clearTimeout(timer);

    if (total <= 0) return null;
    const bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      bytes.set(c, off);
      off += c.length;
    }
    const type = sniffImageType(bytes);
    if (!type) return null;
    return { bytes, type };
  }
  return null; // too many redirects
}

export async function importPropertyPhotosFromUrls(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const fail = (reason: string) =>
    redirect(`/dashboard/properties/${propertyId}?photoerr=${reason}`);

  const urls = parseImageUrls(String(formData.get("photo_urls") ?? ""));
  if (urls.length === 0) fail("urlnone");
  // S733: no fetch of a landlord-typed link while the server's Node lacks the
  // Brotli fix (lib/image-url-import nodeHasBrotliFix).
  if (!nodeHasBrotliFix(process.version)) fail("urlpaused");

  const supabase = createClient();

  const { data: existing } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover")
    .eq("property_id", propertyId);
  const existingRows = (existing ?? []) as PhotoLike[];

  // Same plan-scoped cap the file uploader enforces.
  const remaining = photoCapForPlan(org.plan) - existingRows.length;
  if (remaining <= 0) fail("urlmax");

  let order = nextSortOrder(existingRows);
  let firstEver = existingRows.length === 0;
  let added = 0;
  let skipped = 0;

  for (const raw of urls) {
    if (added >= remaining) {
      skipped += 1; // over the cap — count the rest as skipped
      continue;
    }
    const img = await fetchImageFromUrl(raw);
    if (!img) {
      skipped += 1;
      continue;
    }

    const photoId = crypto.randomUUID();
    const path = photoStoragePath(org.id, propertyId, photoId, extForType(img.type));

    const { error: upErr } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, img.bytes, {
        contentType: img.type,
        upsert: false,
      });
    if (upErr) {
      skipped += 1;
      continue;
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);

    const { error: insErr } = await supabase.from("property_photos").insert({
      id: photoId,
      organization_id: org.id,
      property_id: propertyId,
      storage_path: path,
      url: publicUrl,
      sort_order: order,
      is_cover: firstEver,
    });
    if (insErr) {
      // Roll back the orphaned object so Storage and the table stay in sync.
      const { error: rbErr } = await supabase.storage
        .from(PHOTO_BUCKET)
        .remove([path]);
      if (rbErr) {
        console.error("importPhotosFromUrls: rollback remove failed", {
          path,
          error: rbErr.message,
        });
      }
      skipped += 1;
      continue;
    }

    order += 1;
    firstEver = false;
    added += 1;
  }

  // S762: a photo change reaches the ads like any other edit.
  if (added > 0) await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  if (added === 0) fail("urlfailed");
  const skip = skipped > 0 ? `&photoskipped=${skipped}` : "";
  redirect(`/dashboard/properties/${propertyId}?photos=${added}${skip}`);
}

// ---------------------------------------------------------------------------
// Import photos from a Dropbox shared-folder link (REAL-WORLD-INTAKE item Q,
// Phase 2). Photo/tour vendors deliver in many shapes, but operators file every
// delivery into Dropbox — so a shared gallery/ folder link is the vendor-
// agnostic source. We enumerate it via the Dropbox API and download each image
// server-side, reusing the Phase-1 validate (magic-byte sniff) + store path.
//
// Auth posture: the Dropbox token is OUR service account's — it only READS the
// public shared link the operator pasted (no per-landlord OAuth). The pure
// lib/dropbox-import module holds the rules (URL validation, image filter, sort,
// nested detection); the helpers below add the impure parts: the token, the
// list_folder enumeration (+ pagination), and the size/time-capped byte fetch.
// ---------------------------------------------------------------------------

// S791b: the Dropbox token, listing and file fetch live in lib/dropbox-import-server
// so the crew and photographer links can pull from a Dropbox folder too.

// The shape inspectDropboxFolder hands back to the client island. Real archives
// nest photos by year/purpose several levels deep, so we recurse the whole share
// and report the folders that actually hold images: "flat" when there's exactly
// one (import straight away), "folders" with a path+count pick list when there
// are several, or "error". Serializable (it crosses the server-action boundary).
export type DropboxInspectResult =
  | { kind: "flat"; count: number; folder: string }
  | { kind: "folders"; folders: DropboxLeafFolder[] }
  | { kind: "error"; reason: string };

/**
 * Read-only probe of a pasted Dropbox shared-folder link (no writes, no
 * redirect). Recursively enumerates the share and groups images by the folder
 * that directly contains them. The client uses the result to import immediately
 * (one gallery) or show the folder picker (several).
 */
export async function inspectDropboxFolder(
  rawUrl: string,
): Promise<DropboxInspectResult> {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");

  const parsed = parseDropboxFolderUrl(rawUrl);
  if (!parsed.ok) return { kind: "error", reason: "dropboxurl" };

  const token = await getDropboxAccessToken();
  if (!token) return { kind: "error", reason: "dropboxauth" };

  const rawEntries = await dropboxListSharedTree(token, parsed.url);
  if (rawEntries === null) return { kind: "error", reason: "dropboxfailed" };

  const groups = groupImagesByParentPath(rawEntries);
  if (groups.size === 0) {
    const hasFolders = rawEntries.some((e) => e.tag === "folder");
    return { kind: "error", reason: hasFolders ? "dropboxnested" : "dropboxempty" };
  }
  if (groups.size === 1) {
    const [folder, list] = [...groups][0];
    return { kind: "flat", count: list.length, folder };
  }
  return { kind: "folders", folders: leafFolderSummaries(groups) };
}

export async function importPropertyPhotosFromDropboxFolder(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const fail = (reason: string): never =>
    redirect(`/dashboard/properties/${propertyId}?photoerr=${reason}`);

  const parsed = parseDropboxFolderUrl(String(formData.get("dropbox_url") ?? ""));
  if (!parsed.ok) return fail("dropboxurl");
  const shareUrl = parsed.url;

  const token = await getDropboxAccessToken();
  if (!token) return fail("dropboxauth");

  // Recurse the share and group images by the folder that holds them, then take
  // the folder the operator chose. The chosen path is re-confirmed against what
  // we actually found (no acting on a stale/typo'd value); when there's only one
  // gallery a choice isn't required.
  const rawEntries = await dropboxListSharedTree(token, shareUrl);
  if (rawEntries === null) return fail("dropboxfailed");

  const groups = groupImagesByParentPath(rawEntries);
  if (groups.size === 0) {
    return fail(rawEntries.some((e) => e.tag === "folder") ? "dropboxnested" : "dropboxempty");
  }

  const keys = [...groups.keys()];
  let chosen: string | null;
  if (formData.has("folder")) {
    chosen = normalizeFolderChoice(String(formData.get("folder") ?? ""), keys);
    if (chosen === null) return fail("dropboxbadfolder");
  } else if (groups.size === 1) {
    chosen = keys[0];
  } else {
    return fail("dropboxnested"); // several galleries — the operator must pick
  }

  const images = sortGalleryEntries(groups.get(chosen) ?? []);
  if (images.length === 0) return fail("dropboxempty");

  const supabase = createClient();

  const { data: existing } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover")
    .eq("property_id", propertyId);
  const existingRows = (existing ?? []) as PhotoLike[];

  const remaining = photoCapForPlan(org.plan) - existingRows.length;
  if (remaining <= 0) fail("dropboxmax");

  let order = nextSortOrder(existingRows);
  let firstEver = existingRows.length === 0;
  let added = 0;
  let skipped = 0;

  for (const entry of images) {
    if (added >= remaining) {
      skipped += 1; // over the cap — count the rest as skipped
      continue;
    }
    // A recursive entry carries its own path relative to the share root; prefer
    // it (canonical case, full depth) over rebuilding from the chosen folder.
    const filePath = entry.path_display ?? dropboxFilePath(chosen, entry.name);
    const img = await fetchDropboxSharedFile(token, shareUrl, filePath);
    if (!img) {
      skipped += 1;
      continue;
    }

    const photoId = crypto.randomUUID();
    const path = photoStoragePath(org.id, propertyId, photoId, extForType(img.type));

    const { error: upErr } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, img.bytes, { contentType: img.type, upsert: false });
    if (upErr) {
      skipped += 1;
      continue;
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);

    const { error: insErr } = await supabase.from("property_photos").insert({
      id: photoId,
      organization_id: org.id,
      property_id: propertyId,
      storage_path: path,
      url: publicUrl,
      sort_order: order,
      is_cover: firstEver,
    });
    if (insErr) {
      // Roll back the orphaned object so Storage and the table stay in sync.
      const { error: rbErr } = await supabase.storage
        .from(PHOTO_BUCKET)
        .remove([path]);
      if (rbErr) {
        console.error("importPhotosFromDropbox: rollback remove failed", {
          path,
          error: rbErr.message,
        });
      }
      skipped += 1;
      continue;
    }

    order += 1;
    firstEver = false;
    added += 1;
  }

  // S762: a photo change reaches the ads like any other edit.
  if (added > 0) await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  if (added === 0) fail("dropboxfailed");
  const skip = skipped > 0 ? `&photoskipped=${skipped}` : "";
  redirect(`/dashboard/properties/${propertyId}?photos=${added}${skip}`);
}

export async function setCoverPhoto(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const id = String(formData.get("photo_id") ?? "");
  if (!propertyId || !id) return;

  const supabase = createClient();
  // Clear the existing cover first (the partial unique index allows only one),
  // then set the new one. RLS scopes both writes to the caller's org.
  await supabase
    .from("property_photos")
    .update({ is_cover: false })
    .eq("property_id", propertyId)
    .eq("is_cover", true);
  await supabase
    .from("property_photos")
    .update({ is_cover: true })
    .eq("id", id)
    .eq("property_id", propertyId);

  // S762: a photo change reaches the ads like any other edit.
  await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
}

// S712: mark (or unmark) a photo as a building photo. Marking copies it into
// every unit of the same building that has no photos of its own; units that
// already have photos are left alone. Unmarking leaves existing copies in place
// (each unit can delete its copy) and stops new units from getting it.
export async function setBuildingPhoto(formData: FormData): Promise<{ ok: boolean; filled: number }> {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const id = String(formData.get("photo_id") ?? "");
  const on = String(formData.get("on") ?? "") === "1";
  if (!propertyId || !id) return { ok: false, filled: 0 };
  const org = await getCurrentOrg();
  if (!org) return { ok: false, filled: 0 };
  const supabase = createClient();
  const { data: prop } = await supabase
    .from("properties")
    .select("id, address")
    .eq("id", propertyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!prop) return { ok: false, filled: 0 };
  const { error: markErr } = await supabase
    .from("property_photos")
    .update({ building_photo: on })
    .eq("id", id)
    .eq("property_id", propertyId)
    .eq("organization_id", org.id);
  if (markErr) return { ok: false, filled: 0 };
  let filled = 0;
  if (on) {
    filled = await spreadBuildingPhotos(supabase, {
      orgId: org.id,
      address: (prop as { address: string | null }).address,
      excludePropertyId: propertyId,
    });
  }
  revalidatePath(`/dashboard/properties/${propertyId}`);
  return { ok: true, filled };
}

export async function movePhoto(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const id = String(formData.get("photo_id") ?? "");
  const dirRaw = String(formData.get("direction") ?? "");
  const direction = dirRaw === "up" || dirRaw === "down" ? dirRaw : null;
  if (!propertyId || !id || !direction) return;

  const supabase = createClient();
  const { data } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover")
    .eq("property_id", propertyId);
  const rows = (data ?? []) as PhotoLike[];

  // Pure, tested reorder; persist only the rows whose order actually changed.
  const next = reorder(rows, id, direction);
  const before = new Map(rows.map((r) => [r.id, r.sort_order]));
  for (const { id: pid, sort_order } of next) {
    if (before.get(pid) !== sort_order) {
      await supabase
        .from("property_photos")
        .update({ sort_order })
        .eq("id", pid);
    }
  }

  // S762: a photo change reaches the ads like any other edit.
  await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
}

export async function deletePhoto(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const id = String(formData.get("photo_id") ?? "");
  if (!propertyId || !id) return;

  const supabase = createClient();
  const { data } = await supabase
    .from("property_photos")
    .select("id, sort_order, is_cover, storage_path, original_storage_path")
    .eq("property_id", propertyId);
  const rows = (data ?? []) as Array<PhotoRow & { original_storage_path: string | null }>;

  const target = rows.find((r) => r.id === id);
  // S712: building photos share one stored file across units. Keep the file
  // while any other unit still shows it.
  let fileStillUsed = false;
  if (target) {
    const { count: sharing } = await supabase
      .from("property_photos")
      .select("id", { count: "exact", head: true })
      .eq("storage_path", target.storage_path)
      .neq("id", id);
    fileStillUsed = (sharing ?? 0) > 0;
  }
  if (!target) {
    revalidatePath(`/dashboard/properties/${propertyId}`);
    return;
  }

  // If we're deleting the cover, decide who gets promoted (lowest order).
  const promoteId = coverAfterDelete(rows, id);

  // Delete the row first (frees the partial-unique cover slot), then promote.
  await supabase.from("property_photos").delete().eq("id", id);
  if (promoteId) {
    await supabase
      .from("property_photos")
      .update({ is_cover: true })
      .eq("id", promoteId);
  }
  // Remove the underlying object. The authenticated SELECT policy (migration
  // 0025) is what lets remove() actually see + delete the row; without it the
  // Storage API returned 200 with an empty deleted-list and silently orphaned
  // the object. Log any error or an empty result instead of swallowing it so a
  // future regression is visible (the reconcile script is the last-resort
  // backstop). Failure here is non-fatal: the row is already gone.
  if (target && !fileStillUsed) {
    // S789e: a touched-up photo keeps its original beside it; both go.
    const { data: removed, error: rmErr } = await supabase.storage
      .from(PHOTO_BUCKET)
      .remove(target.original_storage_path ? [target.storage_path, target.original_storage_path] : [target.storage_path]);
    if (rmErr) {
      console.error("deletePhoto: storage remove failed", {
        path: target.storage_path,
        error: rmErr.message,
      });
    } else if (!removed || removed.length === 0) {
      console.error("deletePhoto: storage remove deleted 0 objects (orphan)", {
        path: target.storage_path,
      });
    }
  }

  // S762: a photo change reaches the ads like any other edit.
  await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
}

// ---------------------------------------------------------------------------
// Detector inventory (S359) — per-unit smoke/CO detector records (unit_detectors,
// 0080). Capture surface for the date-anchored end-of-life reminder. RLS scopes
// reads/writes to the caller's org; we set organization_id from the caller's org
// on insert so the WITH CHECK passes. No tenant PII here — detector facts only.
// ---------------------------------------------------------------------------

const DETECTOR_TYPES = ["smoke", "co", "combo"] as const;

function normalizeDetectorType(raw: unknown): "smoke" | "co" | "combo" {
  const v = String(raw ?? "").trim();
  return (DETECTOR_TYPES as readonly string[]).includes(v)
    ? (v as "smoke" | "co" | "combo")
    : "combo";
}

/** Bound an optional positive integer to [min,max], else null. */
function parseBoundedIntOrNull(raw: string, min: number, max: number): number | null {
  const n = parseIntOrNull(raw);
  if (n == null) return null;
  if (n < min || n > max) return null;
  return n;
}

/**
 * S863 (0354): the battery fields on a detector or the filter fields on
 * equipment, from the form. Text is trimmed to 40, the count bound to 1..20.
 */
function supplyFields(formData: FormData, kind: "battery" | "filter"): Record<string, string | number | null> {
  const text = String(formData.get(kind === "battery" ? "battery_type" : "filter_size") ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  const count = parseBoundedIntOrNull(String(formData.get(kind === "battery" ? "battery_count" : "filter_count") ?? ""), 1, 20);
  return kind === "battery"
    ? { battery_type: text || null, battery_count: count }
    : { filter_size: text || null, filter_count: count };
}

export async function addDetector(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;
  const org = await getCurrentOrg();
  if (!org) return;

  const installDate = parseDateOrNull(String(formData.get("install_date") ?? ""));
  const installYear = parseBoundedIntOrNull(String(formData.get("install_year") ?? ""), 1980, 2100);
  const quantityRaw = parseBoundedIntOrNull(String(formData.get("quantity") ?? ""), 1, 999);

  const supabase = createClient();
  await supabase.from("unit_detectors").insert({
    organization_id: org.id,
    property_id: propertyId,
    detector_type: normalizeDetectorType(formData.get("detector_type")),
    location: String(formData.get("location") ?? "").trim() || null,
    install_date: installDate,
    install_year: installYear,
    service_life_years: parseBoundedIntOrNull(String(formData.get("service_life_years") ?? ""), 1, 30),
    quantity: quantityRaw ?? 1,
    notes: String(formData.get("notes") ?? "").trim() || null,
    ...supplyFields(formData, "battery"),
  });

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?detector=added#detectors`);
}

export async function updateDetector(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const installDate = parseDateOrNull(String(formData.get("install_date") ?? ""));
  const installYear = parseBoundedIntOrNull(String(formData.get("install_year") ?? ""), 1980, 2100);
  const quantityRaw = parseBoundedIntOrNull(String(formData.get("quantity") ?? ""), 1, 999);

  const supabase = createClient();
  // RLS scopes the update to the caller's org; .eq("id") targets one row. The
  // EOL stamp is NOT cleared here on purpose: the reminder keys on the computed
  // EOL date, so changing the install date (e.g. logging a replacement) changes
  // the EOL and re-arms the next cycle automatically (see detector-eol-sweep.ts).
  await supabase
    .from("unit_detectors")
    .update({
      detector_type: normalizeDetectorType(formData.get("detector_type")),
      location: String(formData.get("location") ?? "").trim() || null,
      install_date: installDate,
      install_year: installYear,
      service_life_years: parseBoundedIntOrNull(String(formData.get("service_life_years") ?? ""), 1, 30),
      quantity: quantityRaw ?? 1,
      notes: String(formData.get("notes") ?? "").trim() || null,
      ...supplyFields(formData, "battery"),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?detector=updated#detectors`);
}

export async function removeDetector(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const supabase = createClient();
  await supabase.from("unit_detectors").delete().eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?detector=removed#detectors`);
}

// ---------------------------------------------------------------------------
// Major-equipment inventory (S361) — per-unit water-heater/furnace records
// (unit_equipment, 0081). The sibling of the detector actions above; capture
// surface for the date-anchored end-of-life reminder. RLS scopes reads/writes to
// the caller's org; we set organization_id from the caller's org on insert so the
// WITH CHECK passes. No tenant PII here — equipment facts only. Reuses
// parseBoundedIntOrNull / parseDateOrNull from the detector block.
// ---------------------------------------------------------------------------

const EQUIPMENT_TYPES = ["water_heater", "furnace"] as const;

function normalizeEquipmentType(raw: unknown): "water_heater" | "furnace" {
  const v = String(raw ?? "").trim();
  return (EQUIPMENT_TYPES as readonly string[]).includes(v)
    ? (v as "water_heater" | "furnace")
    : "water_heater";
}

export async function addEquipment(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;
  const org = await getCurrentOrg();
  if (!org) return;

  const installDate = parseDateOrNull(String(formData.get("install_date") ?? ""));
  const installYear = parseBoundedIntOrNull(String(formData.get("install_year") ?? ""), 1950, 2100);
  const quantityRaw = parseBoundedIntOrNull(String(formData.get("quantity") ?? ""), 1, 999);

  const supabase = createClient();
  await supabase.from("unit_equipment").insert({
    organization_id: org.id,
    property_id: propertyId,
    equipment_type: normalizeEquipmentType(formData.get("equipment_type")),
    location: String(formData.get("location") ?? "").trim() || null,
    install_date: installDate,
    install_year: installYear,
    service_life_years: parseBoundedIntOrNull(String(formData.get("service_life_years") ?? ""), 1, 40),
    quantity: quantityRaw ?? 1,
    notes: String(formData.get("notes") ?? "").trim() || null,
    ...supplyFields(formData, "filter"),
    ...labelFieldsFromForm(formData),
  });

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?equipment=added#equipment`);
}

export async function updateEquipment(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const installDate = parseDateOrNull(String(formData.get("install_date") ?? ""));
  const installYear = parseBoundedIntOrNull(String(formData.get("install_year") ?? ""), 1950, 2100);
  const quantityRaw = parseBoundedIntOrNull(String(formData.get("quantity") ?? ""), 1, 999);

  const supabase = createClient();
  // RLS scopes the update to the caller's org; .eq("id") targets one row. The
  // EOL stamp is NOT cleared here on purpose: the reminder keys on the computed
  // EOL date, so changing the install date (e.g. logging a replacement) changes
  // the EOL and re-arms the next cycle automatically (see equipment-eol-sweep.ts).
  await supabase
    .from("unit_equipment")
    .update({
      equipment_type: normalizeEquipmentType(formData.get("equipment_type")),
      location: String(formData.get("location") ?? "").trim() || null,
      install_date: installDate,
      install_year: installYear,
      service_life_years: parseBoundedIntOrNull(String(formData.get("service_life_years") ?? ""), 1, 40),
      quantity: quantityRaw ?? 1,
      notes: String(formData.get("notes") ?? "").trim() || null,
      ...supplyFields(formData, "filter"),
      ...labelFieldsFromForm(formData),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?equipment=updated#equipment`);
}

// S864 (ownership item 5): read make, model, serial and year from a photo of a
// furnace or water heater label (same reader as the appliance plate scan). Saves
// NOTHING: the values come back on the URL and prefill the Add form ("new") or
// that row's Edit form, and the owner checks them and presses Save. The photo is
// not kept.
export async function scanEquipmentLabel(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties");
  const rawTarget = String(formData.get("target") ?? "new").trim();
  const target = /^[0-9a-f-]{36}$/i.test(rawTarget) ? rawTarget : "new";
  const back = (params: Record<string, string>) =>
    `/dashboard/properties/${propertyId}?${new URLSearchParams(params).toString()}#equipment`;

  const file = formData
    .getAll("label")
    .find(
      (f): f is File =>
        typeof f === "object" && f !== null && "size" in f && (f as File).size > 0,
    );
  if (!file) redirect(back({ eqscan: "none", eq_target: target }));

  const v = validateDocumentUpload({ type: file.type, size: file.size });
  if (!v.ok || !isVisionImageType(file.type)) redirect(back({ eqscan: "badtype", eq_target: target }));

  let bytes: Buffer;
  try {
    bytes = Buffer.from(await file.arrayBuffer());
  } catch (err) {
    console.error("scanEquipmentLabel: file read failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    redirect(back({ eqscan: "failed", eq_target: target }));
  }

  const result = await parseAssetImage(bytes, file.type);
  if (!result.ok) redirect(back({ eqscan: result.reason, eq_target: target }));
  redirect(back(equipmentLabelToQuery(result.draft, target)));
}

export async function removeEquipment(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const supabase = createClient();
  await supabase.from("unit_equipment").delete().eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?equipment=removed#equipment`);
}

// ---------------------------------------------------------------------------
// Appliance inventory (S362) — per-unit appliance records (unit_appliances,
// 0082). The third per-unit asset record after detectors + equipment; capture
// surface for TWO date-anchored reminders: a warranty one-shot and a recurring
// consumable. RLS scopes reads/writes to the caller's org; we set
// organization_id from the caller's org on insert so the WITH CHECK passes. No
// tenant PII here — appliance facts only (make/model/serial are the
// manufacturer's). Reuses parseBoundedIntOrNull / parseDateOrNull from the
// detector block.
// ---------------------------------------------------------------------------

const APPLIANCE_TYPES_ACTION = [
  "fridge",
  "stove",
  "dishwasher",
  "washer",
  "dryer",
  "microwave",
  "other",
] as const;
type ApplianceTypeAction = (typeof APPLIANCE_TYPES_ACTION)[number];

function normalizeApplianceType(raw: unknown): ApplianceTypeAction {
  const v = String(raw ?? "").trim();
  return (APPLIANCE_TYPES_ACTION as readonly string[]).includes(v)
    ? (v as ApplianceTypeAction)
    : "fridge";
}

/** The shared field parse for add + update (everything but org/property/id).
 * S389: consumables moved to their own child table (appliance_consumables), so
 * the appliance row no longer carries the embedded consumable_* fields — those
 * are handled by the consumable actions below. */
function applianceFieldsFromForm(formData: FormData) {
  return {
    appliance_type: normalizeApplianceType(formData.get("appliance_type")),
    make: String(formData.get("make") ?? "").trim() || null,
    model: String(formData.get("model") ?? "").trim() || null,
    serial: String(formData.get("serial") ?? "").trim() || null,
    location: String(formData.get("location") ?? "").trim() || null,
    purchase_date: parseDateOrNull(String(formData.get("purchase_date") ?? "")),
    install_year: parseBoundedIntOrNull(String(formData.get("install_year") ?? ""), 1950, 2100),
    quantity: parseBoundedIntOrNull(String(formData.get("quantity") ?? ""), 1, 999) ?? 1,
    warranty_months: parseBoundedIntOrNull(String(formData.get("warranty_months") ?? ""), 1, 600),
    notes: String(formData.get("notes") ?? "").trim() || null,
  };
}

/** Parse a consumable's fields (label + interval + last-replaced) from a form.
 * Returns null when there is no usable consumable (no label OR no interval), so
 * callers can treat "no consumable entered" cleanly. */
function consumableFieldsFromForm(formData: FormData): {
  label: string;
  interval_months: number;
  anchor_date: string | null;
  notes: string | null;
} | null {
  const label = String(formData.get("consumable_label") ?? "").trim();
  const interval = parseBoundedIntOrNull(
    String(formData.get("consumable_interval_months") ?? ""),
    1,
    120,
  );
  if (!label || interval == null) return null;
  return {
    label,
    interval_months: interval,
    anchor_date: parseDateOrNull(String(formData.get("consumable_anchor_date") ?? "")),
    notes: String(formData.get("consumable_notes") ?? "").trim() || null,
  };
}

export async function addAppliance(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;
  const org = await getCurrentOrg();
  if (!org) return;

  const supabase = createClient();

  // Confirm the target property is one the caller's org can actually see (RLS
  // scopes this read) before attaching an appliance to it. The insert's RLS WITH
  // CHECK validates only organization_id — NOT that property_id belongs to the
  // org — so a crafted request pairing the caller's org id with a foreign
  // property_id would otherwise create an orphan appliance row (S369 security
  // review F3; defense-in-depth — the in-app + review-queue pickers only ever
  // offer org-scoped properties, but the action must not trust that).
  const { data: prop } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .maybeSingle();
  if (!prop) redirect("/dashboard/properties?notfound=1");

  const { data: created } = await supabase
    .from("unit_appliances")
    .insert({
      organization_id: org.id,
      property_id: propertyId,
      ...applianceFieldsFromForm(formData),
    })
    .select("id")
    .single();

  // S389: the Add form carries an OPTIONAL first consumable (also where a plate/
  // manual scan seeds a recommended one), so the appliance + its first consumable
  // are created in a single save. Additional consumables are added from the
  // per-appliance Consumables block. Best-effort; never blocks the add.
  const firstConsumable = consumableFieldsFromForm(formData);
  if (created?.id && firstConsumable) {
    await supabase.from("appliance_consumables").insert({
      organization_id: org.id,
      property_id: propertyId,
      appliance_id: created.id,
      ...firstConsumable,
    });
  }

  // Phase 2 (S365): if this add came from a scan that stored the image as a
  // pending capture, PROMOTE that document — link it to the just-created
  // appliance and clear pending_until so it becomes a normal receipt (and is no
  // longer reapable). Best-effort; never blocks the add.
  //
  // F2 (S369 / Codex 2026-06-29 audit, KI562). The guard is:
  //   appliance_id IS NULL                                 -- idempotent: don't re-link
  //   AND (pending_until IS NOT NULL OR expense_id IS NOT NULL)
  // The OR is the key. A capture's FIRST promote clears pending_until, so if the
  // landlord logged the EXPENSE first (which set expense_id + cleared pending_until)
  // and THEN adds the appliance, the old "pending_until IS NOT NULL" guard would
  // WRONGLY block the second link. Allowing "the other link is already set" lets
  // the both-promotes ordering complete. And it still refuses to link a plain
  // vault doc (a lease/person file: pending_until NULL, both links NULL -> the OR
  // is false), which closes the under-constrained-promote finding. (source can't
  // distinguish a capture: the in-app scan stores source='uploaded'.)
  const pendingDocId = normalizePendingDocId(formData.get("pending_doc_id"));
  if (created?.id && pendingDocId) {
    await supabase
      .from("documents")
      .update({ appliance_id: created.id, pending_until: null, updated_at: new Date().toISOString() })
      .eq("id", pendingDocId)
      .eq("organization_id", org.id)
      .is("appliance_id", null)
      .or("pending_until.not.is.null,expense_id.not.is.null");
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?appliance=added#appliances`);
}

export async function updateAppliance(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const supabase = createClient();
  // RLS scopes the update to the caller's org; .eq("id") targets one row. The
  // reminder stamps are NOT cleared here on purpose: each reminder keys on its
  // computed target date (warranty expiry / consumable next-due), so changing the
  // purchase date / warranty length / consumable anchor moves the target and
  // re-arms the relevant cycle automatically (see appliance-care-sweep.ts).
  await supabase
    .from("unit_appliances")
    .update({
      ...applianceFieldsFromForm(formData),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?appliance=updated#appliances`);
}

export async function removeAppliance(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const supabase = createClient();
  // Soft-delete (and remove the bytes of) any receipts attached to this appliance
  // BEFORE deleting the appliance. documents.appliance_id is ON DELETE SET NULL,
  // so a bare delete would leave the receipt row with every link nulled — an
  // unreachable orphan whose bytes keep billing in the private bucket. Cleaning
  // them up first hands the rows to the retention purge cron and frees the bytes.
  await softDeleteApplianceReceipts(supabase, id);
  await supabase.from("unit_appliances").delete().eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?appliance=removed#appliances`);
}

// ---------------------------------------------------------------------------
// Appliance consumables (S389) — the recurring-consumable child rows of an
// appliance (appliance_consumables, 0096). An appliance can carry several. RLS
// scopes reads/writes to the caller's org; we set organization_id + property_id
// from the parent appliance (looked up org-scoped) on insert so the WITH CHECK
// passes and the cron can group by unit without a join. No tenant PII.
// ---------------------------------------------------------------------------

/** Resolve the parent appliance, scoped to the caller's org via RLS, returning
 * its id + property_id (needed to denormalize onto the consumable + to redirect).
 * Null when the appliance isn't visible to the caller's org. */
async function resolveOwnedAppliance(
  supabase: ReturnType<typeof createClient>,
  applianceId: string,
): Promise<{ id: string; property_id: string } | null> {
  const { data } = await supabase
    .from("unit_appliances")
    .select("id, property_id")
    .eq("id", applianceId)
    .maybeSingle();
  if (!data || !data.property_id) return null;
  return { id: data.id as string, property_id: data.property_id as string };
}

export async function addConsumable(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const applianceId = String(formData.get("appliance_id") ?? "");
  if (!applianceId) return;
  const org = await getCurrentOrg();
  if (!org) return;

  const supabase = createClient();
  const appliance = await resolveOwnedAppliance(supabase, applianceId);
  if (!appliance) redirect("/dashboard/properties?notfound=1");

  const fields = consumableFieldsFromForm(formData);
  if (fields) {
    await supabase.from("appliance_consumables").insert({
      organization_id: org.id,
      property_id: appliance.property_id,
      appliance_id: appliance.id,
      ...fields,
    });
  }

  revalidatePath(`/dashboard/properties/${appliance.property_id}`);
  redirect(`/dashboard/properties/${appliance.property_id}?appliance=consumable_added#appliances`);
}

export async function updateConsumable(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const fields = consumableFieldsFromForm(formData);
  if (!fields) {
    // Nothing usable entered (no label or no interval) — bounce back unchanged.
    redirect(`/dashboard/properties/${propertyId}?appliance=consumable_invalid#appliances`);
  }

  const supabase = createClient();
  // RLS scopes the update to the caller's org; .eq("id") targets one row. The
  // nudge stamp is NOT cleared here on purpose: it keys on the computed next-due
  // date, so changing the interval / last-replaced moves the target and re-arms
  // the cycle automatically (see appliance-care-sweep.ts).
  await supabase
    .from("appliance_consumables")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?appliance=consumable_updated#appliances`);
}

export async function removeConsumable(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const supabase = createClient();
  await supabase.from("appliance_consumables").delete().eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?appliance=consumable_removed#appliances`);
}

// One-tap "Mark replaced" for a recurring consumable (S389: now a child row):
// roll anchor_date to today so the next-due date advances one full interval.
// Clearing nudged_for is belt-and-braces — the next-due date changes anyway, so
// the stamp would no longer match — but nulling it makes the re-arm explicit and
// obvious in the DB.
export async function markConsumableReplaced(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!id || !propertyId) return;

  const today = new Date().toISOString().slice(0, 10); // 'YYYY-MM-DD' (UTC)
  const supabase = createClient();
  await supabase
    .from("appliance_consumables")
    .update({
      anchor_date: today,
      nudged_for: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?appliance=replaced#appliances`);
}

// ---------------------------------------------------------------------------
// Appliance receipts (S363) — attach a purchase receipt / proof to an appliance,
// reusing the document vault (0076) via documents.appliance_id (0083). A receipt
// is just a `documents` row in the PRIVATE bucket: org-scoped RLS, short-lived
// signed URLs, soft-delete + the retention purge cron, all inherited for free.
// The unit page mints the signed view URL; these actions handle upload + delete.
// Guarded on manage_properties (appliances hang off a property, not a tenancy).
// No tenant PII: a receipt is a store transaction record, not a person's data.
// ---------------------------------------------------------------------------

const applianceAnchor = (propertyId: string, q: string) =>
  `/dashboard/properties/${propertyId}?appliance=${q}#appliances`;

/**
 * Soft-delete every live receipt attached to an appliance and remove its bytes,
 * mirroring documents-actions.deleteTenancyDocument: stamp deleted_at +
 * retention_until (the purge cron's anchor) on rows where deleted_at is null,
 * then delete the stored objects. Shared by removeApplianceReceipt (one row) and
 * removeAppliance (all of an appliance's rows). Best-effort; never throws.
 */
async function softDeleteApplianceReceipts(
  supabase: ReturnType<typeof createClient>,
  applianceId: string,
) {
  const { data: docs } = await supabase
    .from("documents")
    .select("id, storage_path")
    .eq("appliance_id", applianceId)
    .is("deleted_at", null);
  const rows = (docs ?? []) as { id: string; storage_path: string }[];
  if (rows.length === 0) return;

  const nowIso = new Date().toISOString();
  await supabase
    .from("documents")
    .update({
      deleted_at: nowIso,
      retention_until: retentionUntil(nowIso),
      updated_at: nowIso,
    })
    .eq("appliance_id", applianceId)
    .is("deleted_at", null);

  await removeDocuments(
    supabase,
    rows.map((r) => r.storage_path),
  );
}

/** Upload one receipt (PDF or scan image) and link it to an appliance. */
export async function uploadApplianceReceipt(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const applianceId = String(formData.get("appliance_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties");
  if (!applianceId) redirect(applianceAnchor(propertyId, "receipt-error"));

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const fail = (reason: string) => redirect(applianceAnchor(propertyId, reason));

  // Exactly one file from the "receipt" input.
  const file = formData
    .getAll("receipt")
    .find(
      (f): f is File =>
        typeof f === "object" &&
        f !== null &&
        "size" in f &&
        "type" in f &&
        (f as File).size > 0,
    );
  if (!file) fail("receipt-none");
  const theFile = file as File;
  const v = validateDocumentUpload({ type: theFile.type, size: theFile.size });
  if (!v.ok) fail(`receipt-${v.reason}`);

  const supabase = createClient();

  // Confirm the appliance belongs to this org (RLS scopes the read) before we
  // attach a receipt to it.
  const { data: appRow } = await supabase
    .from("unit_appliances")
    .select("id")
    .eq("id", applianceId)
    .eq("property_id", propertyId)
    .maybeSingle();
  if (!appRow) fail("receipt-error");

  const docId = crypto.randomUUID();
  const path = documentStoragePath(org.id, docId, documentExtForType(theFile.type));

  const { error: upErr } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(path, theFile, { contentType: theFile.type, upsert: false });
  if (upErr) fail("receipt-failed");

  // Tamper-evidence hash of the stored bytes (best-effort).
  let sha256: string | null = null;
  try {
    sha256 = createHash("sha256")
      .update(Buffer.from(await theFile.arrayBuffer()))
      .digest("hex");
  } catch {
    sha256 = null;
  }

  const { error: insErr } = await supabase.from("documents").insert({
    id: docId,
    organization_id: org.id,
    appliance_id: applianceId,
    title: defaultTitleFromFilename(theFile.name),
    doc_type: "receipt",
    storage_path: path,
    mime_type: theFile.type,
    size_bytes: theFile.size,
    sha256,
    source: "uploaded",
  });
  if (insErr) {
    // Roll back the orphaned object so Storage and the table stay in sync.
    const { error: rbErr } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .remove([path]);
    if (rbErr) {
      console.error("uploadApplianceReceipt: rollback remove failed", {
        path,
        error: rbErr.message,
      });
    }
    fail("receipt-failed");
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(applianceAnchor(propertyId, "receipt-added"));
}

/** Soft-delete one receipt + remove its bytes (the retention cron hard-deletes). */
export async function removeApplianceReceipt(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const documentId = String(formData.get("document_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties");
  if (!documentId) redirect(applianceAnchor(propertyId, "receipt-error"));

  const supabase = createClient();
  const { data: doc } = await supabase
    .from("documents")
    .select("id, storage_path, deleted_at")
    .eq("id", documentId)
    .maybeSingle();
  if (!doc) redirect(applianceAnchor(propertyId, "receipt-error"));
  const d = doc as { storage_path: string; deleted_at: string | null };

  const nowIso = new Date().toISOString();
  await supabase
    .from("documents")
    .update({
      deleted_at: nowIso,
      retention_until: retentionUntil(nowIso),
      updated_at: nowIso,
    })
    .eq("id", documentId)
    .is("deleted_at", null);

  await removeDocuments(supabase, [d.storage_path]);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(applianceAnchor(propertyId, "receipt-removed"));
}

// ---------------------------------------------------------------------------
// Scan a plate / receipt -> prefill the Add-appliance form (S364, Phase 1 of the
// photo-OCR capture). The landlord snaps an appliance data plate (or a receipt);
// we send the image to the multimodal parser (lib/asset-capture-vision, gated on
// ANTHROPIC_API_KEY so it ships dark) and redirect back with the extracted fields
// in namespaced query params, which the unit page reads to OPEN the add form
// PREFILLED for a one-tap review-and-save. The parse output is the join point
// that also feeds the expense ledger (receipt mode) + the Unit Bible — see
// CAPTURE-PHOTO-OCR-EMAIL-IN-DESIGN-2026-06-28.md.
//
// Phase 2 (S365) ALSO keeps the scanned image as the appliance's receipt/proof
// via a pending-document lifecycle: on a successful parse the image is stored as
// a `documents` row with appliance_id NULL + pending_until = now + grace (a
// "pending capture"), and its id rides the redirect (sc_doc=). addAppliance
// promotes it (links appliance_id, clears pending_until) on confirm; an abandoned
// capture is reaped by app/api/cron/document-retention so no bytes are orphaned.
// The store NEVER blocks the scan — if org/upload/insert fails, the scan still
// redirects with the prefill (Phase-1 behaviour: prefill, no kept image). No
// tenant PII: a nameplate / store receipt is the landlord's own record.
//
// Stores a successful scan as a pending-capture `documents` row (private bucket,
// org RLS) and returns the new doc id, or null if anything went wrong (the scan
// then degrades to prefill-only). Mirrors uploadApplianceReceipt's storage path.
async function storePendingCapture(
  supabase: ReturnType<typeof createClient>,
  org: { id: string },
  file: File,
  draft: AssetDraft,
): Promise<string | null> {
  try {
    const docId = crypto.randomUUID();
    const path = documentStoragePath(org.id, docId, documentExtForType(file.type));
    const { error: upErr } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) return null;

    let sha256: string | null = null;
    try {
      sha256 = createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
    } catch {
      sha256 = null;
    }

    const nowIso = new Date().toISOString();
    const { error: insErr } = await supabase.from("documents").insert({
      id: docId,
      organization_id: org.id,
      // appliance_id stays NULL until addAppliance promotes it on confirm.
      title: defaultTitleFromFilename(file.name),
      // A receipt scan is a 'receipt'; a plate scan is asset proof ('other').
      doc_type: draft.kind === "receipt" ? "receipt" : "other",
      storage_path: path,
      mime_type: file.type,
      size_bytes: file.size,
      sha256,
      source: "uploaded",
      pending_until: pendingCaptureUntil(nowIso),
    });
    if (insErr) {
      // Roll back the orphaned object so Storage + the table stay in sync.
      await supabase.storage.from(DOCUMENTS_BUCKET).remove([path]);
      return null;
    }
    return docId;
  } catch {
    return null;
  }
}

export async function scanAppliancePlate(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties");

  // Redirect back to the Appliances section with the scan outcome (+ extracted
  // fields). redirect() is called directly at each exit so its `never` return
  // drives control-flow narrowing (a wrapper loses that).
  const scanUrl = (params: Record<string, string>) =>
    `/dashboard/properties/${propertyId}?${new URLSearchParams(params).toString()}#appliances`;

  const file = formData
    .getAll("plate")
    .find(
      (f): f is File =>
        typeof f === "object" && f !== null && "size" in f && (f as File).size > 0,
    );
  if (!file) redirect(scanUrl({ scan: "none" }));

  // Image-only + the same 25 MB envelope the vault enforces. The vision image
  // block takes images (not PDF) in Phase 1, so exclude anything non-image.
  const v = validateDocumentUpload({ type: file.type, size: file.size });
  if (!v.ok || !isVisionImageType(file.type)) redirect(scanUrl({ scan: "badtype" }));

  // Read the bytes (the only throw-risk; parseAssetImage itself never throws).
  let bytes: Buffer;
  try {
    bytes = Buffer.from(await file.arrayBuffer());
  } catch (err) {
    console.error("scanAppliancePlate: file read failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    redirect(scanUrl({ scan: "failed" }));
  }

  const result = await parseAssetImage(bytes, file.type);

  // unconfigured (no key / ships dark) | failed | empty -> the page shows a
  // matching note and the landlord falls back to manual entry.
  if (!result.ok) redirect(scanUrl({ scan: result.reason }));

  // Phase 2: keep the scanned image as the pending receipt so it links to the
  // appliance on confirm. Best-effort — a store failure degrades to prefill-only.
  const params: Record<string, string> = { scan: "ok", ...plateFieldsToQuery(result.draft) };
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (org) {
    const docId = await storePendingCapture(supabase, org, file as File, result.draft);
    if (docId) params.sc_doc = docId;
  }

  redirect(scanUrl(params));
}

// ---------------------------------------------------------------------------
// Log a scanned RECEIPT as an EXPENSE (S366) — the slice the S365 receipt->expense
// rail was laid for. When a receipt is scanned on a unit page the scope is already
// known (= this property) and merchant/date/total were parsed, so the page offers
// a one-confirm "Log as a $X expense" card. This action validates the confirmed
// form values, inserts an `expenses` row (source 'scan'), and PROMOTES the stored
// receipt image (sc_doc) to that expense — linking it (documents.expense_id, 0085)
// and clearing pending_until so the scan capture becomes a confirmed receipt and is
// never reaped. Guarded on manage_work_orders (the expenses ledger's own
// capability, NOT manage_properties — writing a cost is a different grant than
// editing a unit). No tenant PII: a store receipt is a transaction record.
// ---------------------------------------------------------------------------
export async function logScanExpense(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  const scanExpAnchor = (q: string) =>
    `/dashboard/properties/${propertyId}?scanexp=${q}#appliances`;

  await requireCapability(
    "manage_work_orders",
    propertyId ? scanExpAnchor("forbidden") : "/dashboard/properties?forbidden=1",
  );
  if (!propertyId) redirect("/dashboard/properties");
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const supabase = createClient();

  // The expense is unit-scoped to THIS property; confirm it belongs to the org
  // (RLS scopes the read) before attaching a cost to it.
  const { data: prop } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .maybeSingle();
  if (!prop) redirect(scanExpAnchor("notfound"));

  // Validate the CONFIRMED form values (the owner reviewed the scan's defaults).
  // source 'scan'; scope fixed to this unit (propertyId, never building).
  const check = validateExpenseInput({
    category: String(formData.get("category") ?? "").trim(),
    amountCents: parseMoneyToCents(String(formData.get("amount") ?? "")),
    incurredOn: String(formData.get("incurred_on") ?? "").trim(),
    propertyId,
    buildingKey: null,
    merchant: String(formData.get("merchant") ?? "").trim() || null,
    source: "scan",
  });
  if (!check.ok) redirect(scanExpAnchor(check.code));

  // S882c: check the capture BEFORE the expense is made. A stale tab could
  // otherwise log an expense for a capture that was already filed on a repair
  // job (its cost is the job's cost) or already logged, counting it twice.
  // A capture row that no longer exists at all is the old best-effort case.
  const scanDocId = normalizePendingDocId(formData.get("pending_doc_id"));
  if (scanDocId) {
    const { data: scanDoc, error: scanDocErr } = await supabase
      .from("documents")
      .select("id, expense_id, work_order_id, pending_until, appliance_id")
      .eq("id", scanDocId)
      .eq("organization_id", org.id)
      .maybeSingle();
    if (scanDocErr) redirect(scanExpAnchor("save"));
    const sd = scanDoc as { expense_id: string | null; work_order_id: string | null; pending_until: string | null; appliance_id: string | null } | null;
    if (sd && (sd.expense_id != null || sd.work_order_id != null || (sd.pending_until == null && sd.appliance_id == null))) {
      redirect(scanExpAnchor("already_filed"));
    }
  }

  const { data: expense, error } = await supabase
    .from("expenses")
    .insert({
      organization_id: org.id,
      property_id: check.value.propertyId,
      building_key: null,
      category: check.value.category,
      amount_cents: check.value.amountCents,
      incurred_on: check.value.incurredOn,
      merchant: check.value.merchant,
      note: check.value.note,
      source: "scan",
    })
    .select("id")
    .single();
  if (error || !expense) redirect(scanExpAnchor("save"));

  // Promote the stored receipt image (if the scan kept one) to this expense:
  // link expense_id + clear pending_until so it becomes a confirmed receipt (no
  // longer reapable). Best-effort; never blocks the expense.
  //
  // F2 (S369 / Codex 2026-06-29 audit, KI562) — mirror of addAppliance's guard:
  //   expense_id IS NULL                                   -- idempotent: don't re-link
  //   AND (pending_until IS NOT NULL OR appliance_id IS NOT NULL)
  // The previous guard was only "expense_id IS NULL", which would link this
  // expense to ANY org-scoped unlinked doc — including a plain lease/person file
  // that was never a capture (the under-constrained-promote finding). The added
  // OR clause requires the doc to be EITHER a still-pending capture OR one already
  // confirmed against its appliance (the both-promotes ordering, where the
  // appliance promote already cleared pending_until). A plain vault doc has
  // pending_until NULL + both links NULL -> the OR is false -> it is left alone.
  const pendingDocId = normalizePendingDocId(formData.get("pending_doc_id"));
  if (pendingDocId) {
    await supabase
      .from("documents")
      .update({ expense_id: expense.id, pending_until: null, updated_at: new Date().toISOString() })
      .eq("id", pendingDocId)
      .eq("organization_id", org.id)
      .is("expense_id", null)
      .is("work_order_id", null)
      .or("pending_until.not.is.null,appliance_id.not.is.null");
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(scanExpAnchor("logged"));
}

type ConciergeClaimRow = {
  allowed?: boolean | null;
  used?: number | null;
};

// Operator "Publish for me" (S474b): hand a human-action channel to the Vacantless
// publishing desk. Flips the run item to concierge mode + queued so a staff member
// posts it and marks it live. Gated on the listing_marketing entitlement (a paid
// distribution feature; the Free funnel tier stays self-serve). When the desk is
// live, the claim is per vacancy/month, so extra channels for the same property
// stay idempotent instead of burning more lease-ups.
export async function requestConciergePublish(formData: FormData) {
  const propertyIdForm = String(formData.get("property_id") ?? "");
  const itemId = String(formData.get("item_id") ?? "");
  if (!propertyIdForm || !itemId) return;

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/onboarding");

  // RLS scopes this read to orgs the caller belongs to.
  const { data: item } = await supabase
    .from("distribution_run_items")
    .select("id, run_id, channel, publish_status, mode")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) {
    redirect(
      `/dashboard/properties/${propertyIdForm}?runerr=notfound#distribute-header`,
    );
  }
  // Authoritative property + org come from the run (RLS-scoped), never the form,
  // so a tampered property_id can't cross-authorize against another org.
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("property_id, organization_id")
    .eq("id", item.run_id)
    .maybeSingle();
  if (!run) {
    redirect(
      `/dashboard/properties/${propertyIdForm}?runerr=notfound#distribute-header`,
    );
  }
  const propertyId = run.property_id as string;
  const runOrgId = run.organization_id as string;

  // Authorize against the RUN'S org, not getCurrentOrg(). A multi-org user must
  // not spend one org's role/plan to unlock concierge (a paid, done-for-you
  // feature) for a different org's run. RLS on the reads above already proves the
  // caller is a member of the run's org; here we re-check the role + the
  // listing_marketing entitlement for THAT exact org.
  const { data: runOrg } = await supabase
    .from("organizations")
    .select("plan")
    .eq("id", runOrgId)
    .maybeSingle();
  const role = await getRoleForOrg(runOrgId);
  if (!runOrg || role == null || !roleCan(role, "manage_properties")) {
    redirect(`/dashboard/properties/${propertyId}?forbidden=1#distribute-header`);
  }
  const runOrgPlan = (runOrg as { plan: string | null }).plan;
  // S713: a robot-posted site needs the Posting add-on on the RUN'S org.
  if (isRobotPostedChannel(item.channel)) {
    const access = await readRobotPostingAccess(supabase, runOrgId, { rental: propertyId });
    // S875: the robot no longer runs Rentals.ca, for any account.
    if (!access.allowed || !robotRunsChannel(item.channel)) {
      redirect(
        `/dashboard/properties/${propertyId}?run=postingaddon#distribute-header`,
      );
    }
  }
  // S754: a robot site is sold by the Posting add-on on any plan (S734, Free
  // included), so the Growth-only listing_marketing gate applies to the
  // person-posted desk sites only. Before this a Free account that bought
  // Posting was turned back here with "upgrade".
  if (!isRobotPostedChannel(item.channel) && !hasEntitlement(runOrgPlan, "listing_marketing")) {
    redirect(
      `/dashboard/properties/${propertyId}?run=conciergeupgrade#distribute-header`,
    );
  }

  const currentStatus = normalizePublishStatus(item.publish_status);
  const currentMode = normalizePublishMode(item.mode);
  if (!canRequestConcierge(currentStatus, currentMode)) {
    redirect(
      `/dashboard/properties/${propertyId}?run=conciergeineligible#distribute-header`,
    );
  }

  // Realtor.ca is a licensed-agent referral (Distribution Lane B), not a
  // post-it-ourselves channel: it may only reach the desk when the RECO referral
  // firewall is on. Re-check the flag SERVER-side (never trust the client), so a
  // realtor_ca item can never be handed off while the referral is dark.
  if (
    item.channel === "realtor_ca" &&
    process.env.REALTOR_REFERRAL_ENABLED !== "1"
  ) {
    redirect(
      `/dashboard/properties/${propertyId}?run=conciergeineligible#distribute-header`,
    );
  }

  // S702v: robot-posted sites (Kijiji, Rentals.ca, Zumper) never use the
  // monthly done-for-you allowance; only a person-posted site does.
  if (process.env.CONCIERGE_DESK_ENABLED === "true" && usesDeskAllowance(item.channel)) {
    const { data: capOrg, error: capOrgError } = await supabase
      .from("organizations")
      .select("concierge_leaseup_cap_override")
      .eq("id", runOrgId)
      .maybeSingle();
    if (capOrgError) {
      console.error("requestConciergePublish: cap override read failed", {
        organizationId: runOrgId,
        propertyId,
        error: capOrgError,
      });
      redirect(
        `/dashboard/properties/${propertyId}?runerr=claimfailed#distribute-header`,
      );
    }
    const overrideCap = (
      capOrg as { concierge_leaseup_cap_override?: number | null } | null
    )?.concierge_leaseup_cap_override ?? null;
    const period = new Date().toISOString().slice(0, 7);
    const { data: packRows, error: packError } = await supabase
      .from("concierge_pack_purchases")
      .select("quantity")
      .eq("organization_id", runOrgId)
      .eq("period", period);
    if (packError) {
      console.error("requestConciergePublish: pack total read failed", {
        organizationId: runOrgId,
        period,
        error: packError,
      });
    }
    const packs = ((packRows ?? []) as { quantity: number | null }[]).reduce(
      (sum, row) => sum + Math.max(0, Math.floor(row.quantity ?? 0)),
      0,
    );
    const cap = conciergeMonthlyCap(runOrgPlan, { overrideCap, packs });
    const { data, error } = await supabase.rpc("claim_concierge_leaseup", {
      p_org: runOrgId,
      p_period: period,
      p_property: propertyId,
      p_cap: cap,
    });
    if (error) {
      console.error("requestConciergePublish: claim RPC failed", {
        organizationId: runOrgId,
        propertyId,
        period,
        cap,
        error,
      });
      redirect(
        `/dashboard/properties/${propertyId}?runerr=claimfailed#distribute-header`,
      );
    }
    const claim = Array.isArray(data)
      ? (data[0] as ConciergeClaimRow | undefined)
      : (data as ConciergeClaimRow | null);
    if (!claim || claim.allowed !== true) {
      redirect(
        `/dashboard/properties/${propertyId}?run=conciergeatcap#distribute-header`,
      );
    }
  }

  const now = new Date().toISOString();
  const { error: conciergeUpdateError } = await supabase
    .from("distribution_run_items")
    .update({
      mode: "concierge",
      publish_status: "queued",
      status: "in_progress",
      concierge_requested_at: now,
      concierge_requested_by: user?.id ?? null,
      concierge_claimed_by: null,
      concierge_claimed_at: null,
      audit_message: conciergeRequestAuditForChannel(item.channel),
      error_code: null,
      error_message: null,
      updated_at: now,
    })
    .eq("id", itemId);
  if (conciergeUpdateError) {
    console.error("requestConciergePublish: update failed", {
      itemId,
      runId: item.run_id,
      propertyId,
      error: conciergeUpdateError,
    });
    redirect(
      `/dashboard/properties/${propertyId}?runerr=claimfailed#distribute-header`,
    );
  }

  // A pending concierge post reopens a completed run.
  await supabase
    .from("distribution_runs")
    .update({ status: "active", completed_at: null })
    .eq("id", item.run_id)
    .eq("status", "completed");

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?run=concierge#distribute-header`);
}

/**
 * S754/S757: queue a run's items on these channels for the posting worker, the
 * same write "Post it for me" makes. Items that cannot take a request (already
 * live, already queued) are skipped. Reopens a completed run when one queued.
 * Used by "Post to the missing sites" and, with the standing setting on, by the
 * first click on a site row (startSitePost).
 */
async function queueRobotRunItems(
  supabase: ReturnType<typeof createClient>,
  runId: string,
  channels: string[],
): Promise<number> {
  const { data: items } = await supabase
    .from("distribution_run_items")
    .select("id, channel, publish_status, mode")
    .eq("run_id", runId)
    .in("channel", channels);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const now = new Date().toISOString();
  let queued = 0;
  for (const it of (items ?? []) as { id: string; channel: string; publish_status: string | null; mode: string | null }[]) {
    if (!canRequestConcierge(normalizePublishStatus(it.publish_status), normalizePublishMode(it.mode))) continue;
    const { error } = await supabase
      .from("distribution_run_items")
      .update({
        mode: "concierge",
        publish_status: "queued",
        status: "in_progress",
        concierge_requested_at: now,
        concierge_requested_by: user?.id ?? null,
        concierge_claimed_by: null,
        concierge_claimed_at: null,
        audit_message: conciergeRequestAuditForChannel(it.channel),
        error_code: null,
        error_message: null,
        updated_at: now,
      })
      .eq("id", it.id);
    if (!error) queued += 1;
  }
  if (queued > 0) {
    await supabase
      .from("distribution_runs")
      .update({ status: "active", completed_at: null })
      .eq("id", runId)
      .eq("status", "completed");
  }
  return queued;
}

/**
 * S754 (review item 1): "Post to the missing sites" on the rentals list. For
 * one available rental, every robot site the account is signed in to with no
 * live ad gets a run item (staged the same way as the launcher) and is queued
 * for the posting worker, the same write "Post it for me" makes. Marketplace
 * is person-posted and is not queued here. Returns to the list with the count.
 */
export async function postToMissingSites(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) redirect("/dashboard/properties?forbidden=1");
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const access = await readRobotPostingAccess(supabase, org.id, { rental: propertyId });
  // S868f: while Posting is not sold, explain on the rental instead of Billing.
  if (!access.allowed) {
    redirect(
      POSTING_ADDON_ON_SALE
        ? "/dashboard/billing#posting-addon"
        : `/dashboard/properties/${propertyId}?run=postingaddon#distribute-header`,
    );
  }

  const coverage = await loadPostingCoverage(supabase, org.id, access.allowed);
  const row = coverage.rows.find((r) => r.propertyId === propertyId);
  // S829e: never queue a second post for a site whose paid ad is already
  // built and waiting for payment (or just paid, link being saved).
  const { data: activeRun } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  const payDueHere = new Set<string>();
  if (activeRun?.id) {
    const { data: dueRows } = await supabase
      .from("distribution_run_items")
      .select("channel, mode, publish_status, operator_action_url, notes")
      .eq("run_id", activeRun.id as string)
      .eq("publish_status", "needs_payment");
    const due = payDueByProperty(
      ((dueRows ?? []) as { channel: string; mode: string | null; publish_status: string | null; operator_action_url: string | null; notes: string | null }[]).map(
        (r) => ({
          propertyId,
          channel: r.channel,
          mode: r.mode,
          publishStatus: r.publish_status,
          approved: false,
          updatedAt: null,
          operatorActionUrl: r.operator_action_url,
          notes: r.notes,
        }),
      ),
    );
    for (const c of due.get(propertyId) ?? []) payDueHere.add(c);
  }
  const channels = (row?.missingRobot ?? []).filter(
    (c): c is PublishChannelKey =>
      isPublishChannelKey(c) && !isHiddenForOrg(c, org.id) && !payDueHere.has(c),
  );
  if (channels.length === 0) {
    if (payDueHere.size > 0) redirect(`/dashboard/properties/${propertyId}?tab=distribute#distribute-header`);
    redirect("/dashboard/properties?posted=0#site-coverage");
  }

  try {
    await stageDistributionRunForProperty({ supabase, org, propertyId, channels });
  } catch (err) {
    console.error("postToMissingSites: staging failed", {
      propertyId,
      channels,
      error: err instanceof Error ? err.message : String(err),
    });
    redirect(`/dashboard/properties/${propertyId}?runerr=claimfailed#distribute-header`);
  }
  const { data: run } = await supabase
    .from("distribution_runs")
    .select("id")
    .eq("property_id", propertyId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  const runId = (run?.id as string | undefined) ?? null;
  if (!runId) redirect(`/dashboard/properties/${propertyId}?runerr=notfound#distribute-header`);
  const queued = await queueRobotRunItems(supabase, runId as string, channels);
  revalidatePath("/dashboard/properties");
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties?posted=${queued}#site-coverage`);
}

// ============================================================================
// saveQuestionSheet (SPEC-S688 Slice 2 sections 4.2 + 4.4, S692). One form,
// one submit. Loads the record, applies the answers through the pure layer,
// writes the property (and the org when the caller may), and stamps
// question_sheet_completed_at when the rebuilt sheet is complete. Returns a
// result object (no redirect) so the client form can show field errors and the
// "skipped org fields" note without a partial-failure state.
// ============================================================================

export type SaveQuestionSheetResult =
  | { ok: false; reason: "forbidden" | "not_found" | "sheet_unavailable" | "write_failed"; message: string }
  | {
      ok: true;
      errors: SheetFieldError[];
      answeredKeys: QuestionKey[];
      skippedOrgFields: QuestionKey[];
      stamped: boolean;
      mirroredFields: string[];
      requiredRemaining: number;
      answerOnceRemaining: number;
      complete: boolean;
    };

/**
 * S789e: switch a rental's touched-up photos back to their originals, or
 * back to the touched-up copies. Swaps the two stored files on each photo
 * that has both; nothing is deleted, so it can go either way any time.
 */
export async function switchPhotoTouchUp(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  const to = String(formData.get("to") ?? "");
  if (!propertyId || (to !== "originals" && to !== "touched")) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const { data } = await supabase
    .from("property_photos")
    .select("id, storage_path, url, original_storage_path, original_url, touched_up")
    .eq("property_id", propertyId)
    .eq("organization_id", org.id)
    .not("original_url", "is", null)
    .eq("touched_up", to === "originals");
  const rows = (data ?? []) as Array<{ id: string; storage_path: string; url: string; original_storage_path: string; original_url: string; touched_up: boolean }>;
  let switched = 0;
  for (const r of rows) {
    const { error } = await supabase
      .from("property_photos")
      .update({
        storage_path: r.original_storage_path,
        url: r.original_url,
        original_storage_path: r.storage_path,
        original_url: r.url,
        touched_up: !r.touched_up,
      })
      .eq("id", r.id)
      .eq("organization_id", org.id);
    if (!error) switched++;
  }
  if (switched > 0) await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`/dashboard/properties/${propertyId}?folder=${to === "originals" ? "originals" : "touched"}_${switched}#photo-folder`);
}

/**
 * S789b: save a rental's photo folder link and, for Google Drive or Dropbox (S791b), pull in the
 * photos that are not on the rental yet. An empty field removes the link.
 */
export async function savePhotoFolderAndPull(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const back = (v: string): never => redirect(`/dashboard/properties/${propertyId}?folder=${v}#photo-folder`);

  const supabase = createClient();
  const { data: prop } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!prop) redirect("/dashboard/properties");

  const raw = String(formData.get("photo_folder_url") ?? "").trim();
  if (!raw) {
    await supabase.from("properties").update({ photo_source_url: null }).eq("id", propertyId).eq("organization_id", org.id);
    revalidatePath(`/dashboard/properties/${propertyId}`);
    back("cleared");
  }
  const url = cleanPhotoFolderUrl(raw);
  if (!url) back("badlink");
  await supabase.from("properties").update({ photo_source_url: url }).eq("id", propertyId).eq("organization_id", org.id);
  if (!pullsFrom(photoSourceOf(url))) {
    revalidatePath(`/dashboard/properties/${propertyId}`);
    back("saved");
  }

  const admin = createAdminClient();
  if (!admin) back("failed");
  const touchUp = formData.get("touch_up") === "on";
  // S803: the rental already has these photos; remember the folder's photos, copy nothing.
  const markOnly = formData.get("already_here") === "on";
  const result = (await pullFolderPhotos({ admin: admin!, organizationId: org.id, propertyId, folderUrl: url as string, touchUp, markOnly })) ?? { ok: false as const, reason: "badlink" as const };
  if (result.ok && result.added > 0) await followPhotoChange(supabase, propertyId);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  back(pullResultParam(result));
}

/**
 * S807: "Fill from a unit in this building". Copies a sister unit's facts into
 * this rental's EMPTY fields only (lib/sister-unit-fill). Both rentals must be
 * this account's and in the same building; nothing typed is overwritten.
 */
export async function fillFromSisterUnit(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const id = String(formData.get("id") ?? "");
  const sourceId = String(formData.get("source_id") ?? "");
  if (!id || !sourceId || id === sourceId) return;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const cols = ["id", "address", ...SISTER_FILL_FIELDS].join(", ");
  const { data: rows } = await supabase
    .from("properties")
    .select(cols)
    .eq("organization_id", org.id)
    .in("id", [id, sourceId]);
  const list = (rows ?? []) as unknown as Array<UnitFacts & { id: string; address: string | null }>;
  const target = list.find((r) => r.id === id);
  const source = list.find((r) => r.id === sourceId);
  if (!target || !source || !sameBuilding(target.address, source.address)) {
    redirect(`/dashboard/properties/${id}?filled=0`);
  }
  const patch = sisterFillPatch(target, source);
  const n = Object.keys(patch).length;
  if (n > 0) {
    const { error } = await supabase
      .from("properties")
      .update(patch)
      .eq("id", id)
      .eq("organization_id", org.id);
    if (error) redirect(`/dashboard/properties/${id}?filled=error`);
  }
  revalidatePath(`/dashboard/properties/${id}`);
  redirect(`/dashboard/properties/${id}?filled=${n}`);
}


export async function saveQuestionSheet(
  propertyId: string,
  formData: FormData,
): Promise<SaveQuestionSheetResult> {
  const org = await getCurrentOrg();
  if (!org) return { ok: false, reason: "forbidden", message: "Sign in to continue." };
  const role = await getRoleForOrg(org.id);
  if (role == null || !roleCan(role, "manage_properties")) {
    return { ok: false, reason: "forbidden", message: "You cannot edit listings in this organization." };
  }
  const callerCanEditOrg = roleCan(role, "manage_settings");
  const id = propertyId.trim();
  if (!id) return { ok: false, reason: "not_found", message: "No listing given." };

  const supabase = createClient();
  const channelsRaw = formData
    .getAll("channels")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const loaded = await loadQuestionSheet(supabase, {
    propertyId: id,
    org,
    callerCanEditOrg,
    channels: channelsRaw.length > 0 ? channelsRaw : undefined,
  });
  if (!loaded.available) {
    return {
      ok: false,
      reason: loaded.reason === "not_found" ? "not_found" : "sheet_unavailable",
      message:
        loaded.reason === "column_missing"
          ? "The question sheet is not turned on for this workspace yet."
          : loaded.message,
    };
  }

  const applied = applyQuestionSheetAnswers({
    sheet: loaded.sheet,
    sheetInput: loaded.input,
    values: sheetFormValuesFromFormData(formData),
    now: new Date(),
    propertyForRentBy: loaded.propertyForRentBy,
  });

  // Every answered field is written even when another field has an error
  // (partial saves are fine, spec 4.2); the stamp only lands on a clean,
  // complete sheet (the pure layer already withholds it on errors).
  if (Object.keys(applied.orgPatch).length > 0) {
    const { error } = await supabase
      .from("organizations")
      .update(applied.orgPatch)
      .eq("id", org.id);
    if (error) return { ok: false, reason: "write_failed", message: error.message };
  }
  if (Object.keys(applied.propertyPatch).length > 0) {
    const { error } = await supabase
      .from("properties")
      .update(applied.propertyPatch)
      .eq("id", id)
      .eq("organization_id", org.id);
    if (error) return { ok: false, reason: "write_failed", message: error.message };
  }

  revalidatePath(`/dashboard/properties/${id}`);
  revalidatePath("/dashboard/add-details");
  revalidatePath("/dashboard/properties");
  return {
    ok: true,
    errors: applied.errors,
    answeredKeys: applied.answeredKeys,
    skippedOrgFields: applied.skippedOrgFields,
    stamped: applied.stamped,
    mirroredFields: applied.mirroredFields,
    requiredRemaining: applied.rebuilt.requiredRemaining,
    answerOnceRemaining: applied.rebuilt.answerOnceRemaining,
    complete: applied.rebuilt.complete,
  };
}
