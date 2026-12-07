// S869f: a copy kit for any rental site. An account without robot posting
// pastes its own ad: title, description with the booking link, rent, beds,
// baths, address, key details and the photos. Pure: no DOM, env or IO
// (scripts/test-s869f-copy-kits.ts).
//
// Where an ad's link can be saved: listing_posts.portal is held by a database
// check (0222). "viewit", "rentals_ca" and "zumper" are in it. Craigslist and
// Places4Students are not, so they save under "other" with the site name as
// the label, which the check and the lead source both already allow. Facebook
// groups stay copy only: one post per group, so there is no single ad link.
import type { SiteHelperKit } from "./site-helper-kit";
import { firstRunCostLine, channelByKey } from "./distribution-channels";
import {
  buildHeadline,
  buildListingCopy,
  shortenAddressForTitle,
  stripEmDashes,
  truncateTitle,
  type CopyPortalKey,
  type ListingCopyInput,
} from "./listing-copy";
import { buildTrackedLink, type PortalKey } from "./listing-distribution";
import {
  buildAmenityChips,
  formatAvailability,
  formatDollarsFromCents,
  formatSqft,
  utilitiesSummary,
  type UnitFeatures,
} from "./property-features";

export const SITE_KIT_KEYS = [
  "rentals_ca",
  "zumper",
  "viewit",
  "craigslist",
  "places4students",
  "facebook_groups",
] as const;
export type SiteKitKey = (typeof SITE_KIT_KEYS)[number];

export type SiteKitSite = {
  key: SiteKitKey;
  label: string;
  /** One line on cost, only where it is certain. */
  costLine: string | null;
  /** The site's post page when it is known for sure, else its home page. */
  openUrl: string;
  openLabel: string;
  /** Longest title the site takes. */
  titleMax: number;
  /** Longest description the site takes, where known. */
  descriptionMax: number | null;
  /** The listing-copy profile that shapes the description. */
  copyProfile: CopyPortalKey;
  /** utm_source on the booking link when no tracked link exists yet. */
  utmSource: string;
  /** The listing_posts.portal an ad link saves under. Null: copy only. */
  portal: PortalKey | null;
  /** The label saved with portal "other". */
  portalLabel: string | null;
  /** Why no ad link can be saved, for a copy-only site. */
  copyOnlyNote: string | null;
  linkPlaceholder: string;
  /** Show the street only, without the unit. */
  streetOnly: boolean;
  /** Already a row in the rental's site list (shown inside that row). */
  inSiteList: boolean;
};

const zumperUrl = channelByKey("zumper")?.portalUrl ?? "https://www.zumper.com/";
const rentalsUrl = channelByKey("rentals_ca")?.portalUrl ?? "https://rentals.ca/";
const viewitUrl = channelByKey("viewit")?.portalUrl ?? "https://www.viewit.ca/";

// Title limits: Rentals.ca, Zumper and Viewit come from lib/listing-copy.
// Craigslist takes 70 characters in its posting title. Facebook posts take
// 63,206 characters.
export const SITE_KIT_SITES: readonly SiteKitSite[] = [
  {
    key: "rentals_ca",
    label: "Rentals.ca",
    costLine: firstRunCostLine("rentals_ca"),
    openUrl: rentalsUrl,
    openLabel: "Open Rentals.ca",
    titleMax: 100,
    descriptionMax: null,
    copyProfile: "rentals_ca",
    utmSource: "rentals_ca",
    portal: "rentals_ca",
    portalLabel: null,
    copyOnlyNote: null,
    linkPlaceholder: "https://rentals.ca/...",
    streetOnly: false,
    inSiteList: true,
  },
  {
    key: "zumper",
    label: "Zumper",
    costLine: firstRunCostLine("zumper"),
    openUrl: zumperUrl,
    openLabel: "Open Zumper",
    titleMax: 100,
    descriptionMax: null,
    copyProfile: "zumper",
    utmSource: "zumper",
    portal: "zumper",
    portalLabel: null,
    copyOnlyNote: null,
    linkPlaceholder: "https://www.zumper.com/...",
    streetOnly: false,
    inSiteList: true,
  },
  {
    key: "viewit",
    label: "Viewit.ca",
    costLine: "Viewit charges its own fee. You pay Viewit.",
    openUrl: viewitUrl,
    openLabel: "Open Viewit.ca",
    titleMax: 90,
    descriptionMax: null,
    copyProfile: "viewit",
    utmSource: "viewit",
    portal: "viewit",
    portalLabel: null,
    copyOnlyNote: null,
    linkPlaceholder: "https://www.viewit.ca/...",
    streetOnly: false,
    inSiteList: false,
  },
  {
    key: "craigslist",
    label: "Craigslist Toronto",
    costLine: null,
    openUrl: "https://post.craigslist.org/c/tor",
    openLabel: "Open Craigslist's post page",
    titleMax: 70,
    descriptionMax: null,
    copyProfile: "generic",
    utmSource: "craigslist",
    portal: "other",
    portalLabel: "Craigslist",
    copyOnlyNote: null,
    linkPlaceholder: "https://toronto.craigslist.org/...",
    streetOnly: true,
    inSiteList: false,
  },
  {
    key: "places4students",
    label: "Places4Students",
    costLine: null,
    openUrl: "https://www.places4students.com/",
    openLabel: "Open Places4Students",
    titleMax: 100,
    descriptionMax: null,
    copyProfile: "rentals_ca",
    utmSource: "places4students",
    portal: "other",
    portalLabel: "Places4Students",
    copyOnlyNote: null,
    linkPlaceholder: "https://www.places4students.com/...",
    streetOnly: false,
    inSiteList: false,
  },
  {
    key: "facebook_groups",
    label: "Facebook groups",
    costLine: "Free. Paste it into your local rental groups.",
    openUrl: "https://www.facebook.com/groups/",
    openLabel: "Open your Facebook groups",
    titleMax: 100,
    descriptionMax: 63206,
    copyProfile: "facebook_feed",
    utmSource: "facebook_groups",
    portal: null,
    portalLabel: null,
    copyOnlyNote: "Copy only. Each group has its own post, so there is no single link to save.",
    linkPlaceholder: "",
    streetOnly: true,
    inSiteList: false,
  },
];

export function siteKitSite(key: unknown): SiteKitSite | null {
  return SITE_KIT_SITES.find((s) => s.key === key) ?? null;
}

// ---- the booking link ------------------------------------------------------

export type SiteKitPost = {
  id: string;
  portal: string;
  label?: string | null;
  status: string;
  url?: string | null;
  created_at: string;
};

const sameLabel = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** This rental's saved rows for one site (not the removed ones), live first, then newest. */
export function siteKitPosts(site: SiteKitSite, posts: readonly SiteKitPost[]): SiteKitPost[] {
  if (!site.portal) return [];
  return posts
    .filter((p) => p.portal === site.portal && p.status !== "removed")
    .filter((p) => site.portal !== "other" || sameLabel(p.label, site.portalLabel))
    .sort((a, b) => Number(b.status === "live") - Number(a.status === "live") || b.created_at.localeCompare(a.created_at));
}

/** The live ad link saved for this site, or null. */
export function siteKitLiveUrl(site: SiteKitSite, posts: readonly SiteKitPost[]): string | null {
  const live = siteKitPosts(site, posts).find((p) => p.status === "live" && (p.url ?? "").trim());
  return live ? String(live.url).trim() : null;
}

/** "<rental page>?utm_source=<site>", keeping any query already there. */
export function siteKitUtmLink(publicUrl: string, utmSource: string): string {
  const base = publicUrl.trim();
  if (!base) return "";
  return `${base}${base.includes("?") ? "&" : "?"}utm_source=${encodeURIComponent(utmSource)}`;
}

/**
 * The booking link for one site's ad. A saved row for the site gives the
 * tracked "?p=" link (the same one the Kijiji kit uses). With no row yet, the
 * rental page link carries utm_source=<site>.
 */
export function siteKitBookingLink(
  site: SiteKitSite,
  input: { publicUrl: string; posts?: readonly SiteKitPost[]; trackedLinks?: boolean },
): string {
  const publicUrl = (input.publicUrl ?? "").trim();
  if (!publicUrl) return "";
  if (input.trackedLinks) {
    const row = siteKitPosts(site, input.posts ?? [])[0];
    if (row) return buildTrackedLink(publicUrl, row.id);
  }
  return siteKitUtmLink(publicUrl, site.utmSource);
}

// ---- the kit ---------------------------------------------------------------

export type SiteKitField = { id: string; label: string; value: string; long?: boolean };

export type SiteCopyKit = {
  key: SiteKitKey;
  label: string;
  costLine: string | null;
  openUrl: string;
  openLabel: string;
  bookingLink: string;
  fields: SiteKitField[];
  photosHref: string | null;
  photoCount: number;
  /** Where the ad link saves; null for a copy-only site. */
  save: { portal: PortalKey; label: string | null; placeholder: string } | null;
  copyOnlyNote: string | null;
  liveUrl: string | null;
  inSiteList: boolean;
  /** S872: what the helper (1.4.0+) fills on this site; Rentals.ca and Zumper only, set by the page. */
  helperKit?: SiteHelperKit | null;
};

export type SiteCopyKitInput = {
  propertyId: string;
  businessName?: string | null;
  address: string;
  rentCents?: number | null;
  beds?: number | null;
  baths?: number | null;
  description?: string | null;
  features?: UnitFeatures;
  /** The rental's /r page. */
  publicUrl: string;
  posts?: readonly SiteKitPost[];
  /** The tracked "?p=" link mechanism is on. */
  trackedLinks?: boolean;
  photoCount?: number;
  now?: Date;
};

/**
 * Cut a description to a site's limit. The last block (the booking link and
 * the sign-off) is kept whole, and the text before it is cut at a word.
 */
export function fitSiteDescription(body: string, max: number | null, keep: string): string {
  if (max == null || body.length <= max) return body;
  const at = keep ? body.lastIndexOf(keep) : -1;
  const tail = at >= 0 ? body.slice(at) : "";
  const head = at >= 0 ? body.slice(0, at) : body;
  const room = max - tail.length - 5;
  if (room <= 0) return tail.slice(0, max);
  const cut = head.slice(0, room);
  const lastSpace = cut.lastIndexOf(" ");
  const trimmed = (lastSpace > room * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:-]+$/, "");
  return tail ? `${trimmed}...\n\n${tail}` : `${trimmed}...`;
}

const bedsValue = (beds: number | null | undefined) =>
  beds == null || !Number.isFinite(beds) ? null : beds <= 0 ? "Studio" : String(beds);
const bathsValue = (baths: number | null | undefined) =>
  baths == null || !Number.isFinite(baths) || baths <= 0 ? null : String(baths);

/** The address the way the site should show it: whole, or the street without the unit. */
export function siteKitAddress(site: SiteKitSite, address: string): string {
  const whole = (address ?? "").replace(/\s+/g, " ").trim();
  if (!site.streetOnly) return whole;
  return shortenAddressForTitle(whole) || whole;
}

export function buildSiteCopyKit(input: SiteCopyKitInput, key: SiteKitKey): SiteCopyKit {
  const site = siteKitSite(key) as SiteKitSite;
  const features = input.features ?? {};
  const posts = input.posts ?? [];
  const bookingLink = siteKitBookingLink(site, input);
  const copyInput: ListingCopyInput = {
    businessName: input.businessName,
    address: input.address,
    rentCents: input.rentCents,
    beds: input.beds,
    baths: input.baths,
    description: input.description,
    publicUrl: bookingLink || null,
    features,
    now: input.now,
  };
  const title = stripEmDashes(truncateTitle(buildHeadline(copyInput), site.titleMax));
  const description = fitSiteDescription(
    buildListingCopy(copyInput, site.copyProfile).body,
    site.descriptionMax,
    bookingLink,
  );

  const fields: SiteKitField[] = [
    { id: "title", label: "Title", value: title },
    { id: "description", label: "Description", value: description, long: true },
  ];
  const add = (id: string, label: string, value: string | null | undefined) => {
    const v = stripEmDashes((value ?? "").trim());
    if (v) fields.push({ id, label, value: v });
  };
  add("rent", "Rent per month", formatDollarsFromCents(input.rentCents && input.rentCents > 0 ? input.rentCents : null));
  add("beds", "Bedrooms", bedsValue(input.beds));
  add("baths", "Bathrooms", bathsValue(input.baths));
  add("address", "Address", siteKitAddress(site, input.address));
  add("available", "Available", formatAvailability(features.available_date, input.now).replace(/^Available\s+/, ""));
  add("size", "Size", formatSqft(features.sqft, features.sqft_estimated));
  add("features", "Features", buildAmenityChips(features).join(", "));
  add("utilities", "Utilities", utilitiesSummary(features));
  add("link", "Booking link", bookingLink);

  const photoCount = Math.max(0, input.photoCount ?? 0);
  return {
    key: site.key,
    label: site.label,
    costLine: site.costLine,
    openUrl: site.openUrl,
    openLabel: site.openLabel,
    bookingLink,
    fields,
    // The same photos download the Kijiji and Marketplace kits use.
    photosHref: photoCount > 0 ? `/dashboard/properties/${input.propertyId}/marketplace-photos` : null,
    photoCount,
    save: site.portal ? { portal: site.portal, label: site.portalLabel, placeholder: site.linkPlaceholder } : null,
    copyOnlyNote: site.copyOnlyNote,
    liveUrl: siteKitLiveUrl(site, posts),
    inSiteList: site.inSiteList,
  };
}

/** One kit per site, in list order. */
export function buildSiteCopyKits(input: SiteCopyKitInput): SiteCopyKit[] {
  return SITE_KIT_SITES.map((s) => buildSiteCopyKit(input, s.key));
}

// ---- how a renter from one of these ads reads on a lead --------------------

const UTM_LABELS: Record<string, string> = {
  craigslist: "Craigslist",
  places4students: "Places4Students",
  facebook_groups: "Facebook groups",
};

/**
 * The intake function saves an unknown utm_source as "website" with the tag
 * in source_detail. These three sites have no source of their own, so the
 * lead reads by the tag.
 */
export function siteKitSourceLabel(sourceDetail: string | null | undefined): string | null {
  const detail = (sourceDetail ?? "").trim().toLowerCase();
  if (!detail.startsWith("utm:")) return null;
  return UTM_LABELS[detail.slice(4)] ?? null;
}
