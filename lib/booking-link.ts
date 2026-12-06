// S869c: one permanent booking link per account.
//
// Most renters come from Facebook Marketplace and chat there. A renter who taps
// a booking link books about half the time; a renter who only chats rarely
// does. Landlords answer in Messenger on their phone and do not paste a link
// per rental. So each account gets one short link that never changes,
// /v/<account slug>, plus a phone text shortcut ("vv") that pastes it.
//
// Pure: no I/O. The page (app/v/[slug]) loads the rentals; the dashboard card
// (app/dashboard/replies/booking-link-card.tsx) shows the link.

/** The public route. Short on purpose: it is typed into chats. */
export const BOOKING_LINK_ROUTE = "/v";

/** The shortcut a landlord types on their phone to paste the reply. */
export const BOOKING_LINK_SHORTCUT = "vv";

/** The query value a landlord adds for Marketplace chats: /v/<slug>?from=marketplace. */
export const BOOKING_LINK_FROM_MARKETPLACE = "marketplace";

/**
 * The source tags. They ride the renter page's existing utm_source mechanism
 * (lib/lead-attribution), so the lead is saved with source_detail
 * "utm:booking_link" or "utm:booking_link_marketplace". No new column.
 */
export const BOOKING_LINK_UTM = "booking_link";
export const BOOKING_LINK_UTM_MARKETPLACE = "booking_link_marketplace";

export type BookingLinkFrom = typeof BOOKING_LINK_FROM_MARKETPLACE;

/** Account slugs are lowercase letters, digits and hyphens (lib/provisioning slugifyOrg plus a suffix). */
export function normalizeBookingLinkSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let raw = value;
  try {
    raw = decodeURIComponent(value);
  } catch {
    return null;
  }
  const slug = raw.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(slug)) return null;
  return slug;
}

/** "/v/agile". Null when the slug is not a usable one. */
export function bookingLinkPath(slug: unknown): string | null {
  const clean = normalizeBookingLinkSlug(slug);
  return clean ? `${BOOKING_LINK_ROUTE}/${clean}` : null;
}

/** "https://app.vacantless.com/v/agile", or with "?from=marketplace". */
export function bookingLinkUrl(appUrl: string, slug: unknown, from?: BookingLinkFrom | null): string | null {
  const path = bookingLinkPath(slug);
  if (!path) return null;
  const root = (appUrl ?? "").trim().replace(/\/+$/, "");
  return `${root}${path}${from ? `?from=${from}` : ""}`;
}

/** Reads ?from=. Only Marketplace is told apart today; anything else is the plain link. */
export function bookingLinkFromParam(value: unknown): BookingLinkFrom | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "marketplace" || v === "facebook" || v === "fb" || v === "messenger" || v === "m") {
    return BOOKING_LINK_FROM_MARKETPLACE;
  }
  return null;
}

/** The utm_source value passed on to the renter page. */
export function bookingLinkUtmSource(from: BookingLinkFrom | null | undefined): string {
  return from === BOOKING_LINK_FROM_MARKETPLACE ? BOOKING_LINK_UTM_MARKETPLACE : BOOKING_LINK_UTM;
}

/** The renter page for one rental, carrying the source: "/r/<id>?utm_source=booking_link". */
export function bookingLinkRentalHref(propertyId: string, from: BookingLinkFrom | null | undefined): string {
  return `/r/${encodeURIComponent(propertyId)}?utm_source=${bookingLinkUtmSource(from)}`;
}

/**
 * How a saved lead's source reads for the landlord. The intake function stores
 * an unknown utm_source as source "website" with source_detail "utm:<value>",
 * so the booking link is told apart by the detail.
 */
export function bookingLinkSourceLabel(sourceDetail: string | null | undefined): string | null {
  const detail = (sourceDetail ?? "").trim().toLowerCase();
  if (detail === `utm:${BOOKING_LINK_UTM}`) return "Booking link";
  if (detail === `utm:${BOOKING_LINK_UTM_MARKETPLACE}`) return "Booking link, Marketplace";
  return null;
}

/** The site name Marketplace renters are grouped under (lib/listing-distribution PORTAL_LABELS.facebook). */
export const BOOKING_LINK_MARKETPLACE_SITE = "Facebook Marketplace";

/**
 * The source to group a lead under in the per-site counts and costs (Reports,
 * the rental's "where renters came from", the monthly report). Those group by
 * site name, so a Marketplace booking link counts with Facebook Marketplace and
 * the plain link gets its own "Booking link" row. Every other lead is unchanged.
 */
export function bookingLinkGroupSource(
  source: string | null | undefined,
  sourceDetail: string | null | undefined,
): string | null {
  const s = (source ?? "").trim();
  if (s && s.toLowerCase() !== "website") return source ?? null;
  const detail = (sourceDetail ?? "").trim().toLowerCase();
  if (detail === `utm:${BOOKING_LINK_UTM_MARKETPLACE}`) return BOOKING_LINK_MARKETPLACE_SITE;
  if (detail === `utm:${BOOKING_LINK_UTM}`) return "Booking link";
  return source ?? null;
}

/** The name shown beside one renter: "Booking link", "Booking link, Marketplace", else the saved source. */
export function bookingLinkDisplaySource(
  source: string | null | undefined,
  sourceDetail: string | null | undefined,
): string | null {
  const s = (source ?? "").trim();
  if (s && s.toLowerCase() !== "website") return source ?? null;
  return bookingLinkSourceLabel(sourceDetail) ?? source ?? null;
}

/**
 * What the booking page does once the reads are back. A failed read never
 * becomes "not found", "none open" or a redirect: the renter is asked to try
 * again. Only an account the read says does not exist is "not found".
 */
export type BookingLinkLoad =
  | { kind: "not_found" }
  | { kind: "error" }
  | { kind: "ok" };

export function bookingLinkLoadOutcome(input: {
  /** The account read failed. */
  feedError: boolean;
  /** The account read came back empty (no such slug). */
  feedNull: boolean;
  /** How many of the per-rental reads failed. */
  rentalErrors: number;
}): BookingLinkLoad {
  if (input.feedError) return { kind: "error" };
  if (input.feedNull) return { kind: "not_found" };
  if (input.rentalErrors > 0) return { kind: "error" };
  return { kind: "ok" };
}

export const BOOKING_LINK_LOAD_ERROR_TEXT = "This page didn't load. Please try again in a minute.";

export type BookingLinkRoute =
  | { kind: "none" }
  | { kind: "one"; propertyId: string }
  | { kind: "many" };

/** None open: say so. One open: go straight to it. Several: list them. */
export function bookingLinkRoute(openRentalIds: ReadonlyArray<string>): BookingLinkRoute {
  const ids = [...new Set(openRentalIds.filter((id) => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return { kind: "none" };
  if (ids.length === 1) return { kind: "one", propertyId: ids[0] };
  return { kind: "many" };
}

/** "$1,450/mo", the way the renter page shows it. */
export function bookingLinkRentLabel(rentCents: number | null | undefined): string {
  if (typeof rentCents !== "number" || !Number.isFinite(rentCents) || rentCents <= 0) {
    return "Contact for pricing";
  }
  return `$${Math.round(rentCents / 100).toLocaleString("en-CA")}/mo`;
}

/** "2 beds · 1 bath", "Studio · 1 bath". Empty when neither is known. */
export function bookingLinkBedsBaths(beds: number | null | undefined, baths: number | null | undefined): string {
  const b =
    typeof beds !== "number" || !Number.isFinite(beds)
      ? null
      : beds === 0
        ? "Studio"
        : `${beds} bed${beds === 1 ? "" : "s"}`;
  const ba =
    typeof baths !== "number" || !Number.isFinite(baths) ? null : `${baths} bath${baths === 1 ? "" : "s"}`;
  return [b, ba].filter(Boolean).join(" · ");
}

export type BookingLinkListing = {
  id: string;
  status: string | null;
  displayAddress: string;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
  photos: string[] | null;
};

export type BookingLinkCard = {
  propertyId: string;
  title: string;
  rentLabel: string;
  bedsBaths: string;
  photo: string | null;
  href: string;
};

/** The cards for the page: only rentals a renter can book now, cheapest first. */
export function buildBookingLinkCards(
  listings: ReadonlyArray<BookingLinkListing | null | undefined>,
  from: BookingLinkFrom | null | undefined,
): BookingLinkCard[] {
  const seen = new Set<string>();
  const open: BookingLinkListing[] = [];
  for (const l of listings) {
    if (!l || !l.id || l.status !== "available" || seen.has(l.id)) continue;
    seen.add(l.id);
    open.push(l);
  }
  open.sort((a, b) => (a.rent_cents ?? Number.MAX_SAFE_INTEGER) - (b.rent_cents ?? Number.MAX_SAFE_INTEGER));
  return open.map((l) => ({
    propertyId: l.id,
    title: l.displayAddress,
    rentLabel: bookingLinkRentLabel(l.rent_cents),
    bedsBaths: bookingLinkBedsBaths(l.beds, l.baths),
    photo: (Array.isArray(l.photos) ? l.photos.find((p) => typeof p === "string" && p.trim()) : null) ?? null,
    href: bookingLinkRentalHref(l.id, from),
  }));
}

/**
 * The ready reply a landlord pastes in a chat. True whether the rental has open
 * times (the renter picks one) or takes requests (the renter asks for one).
 */
export function bookingLinkReplyText(url: string): string {
  return `Hi, yes it's available. See the details and pick a viewing time or ask for one here: ${url}`;
}

/** The card button on the booking page. True for both kinds of rental. */
export const BOOKING_LINK_CARD_BUTTON = "See it and book";

/** Shown in place of the ready reply when the account has no open rentals. */
export const BOOKING_LINK_NONE_OPEN_TEXT =
  "No rentals are open right now; the link will show them when they are.";

/** The steps to put the reply on a phone. The reply and the shortcut have their own Copy buttons. */
export const BOOKING_LINK_IPHONE_STEPS: ReadonlyArray<string> = [
  "Copy the reply above.",
  "Open Settings, then General, then Keyboard.",
  "Tap Text Replacement, then the plus sign.",
  "Paste the reply in Phrase.",
  `Type ${BOOKING_LINK_SHORTCUT} in Shortcut. Tap Save.`,
];

export const BOOKING_LINK_ANDROID_STEPS: ReadonlyArray<string> = [
  "Copy the reply above.",
  "Open your Gboard keyboard settings.",
  "Tap Dictionary, then Personal dictionary. Pick your language.",
  "Tap the plus sign. Paste the reply as the word.",
  `Type ${BOOKING_LINK_SHORTCUT} as the shortcut. Go back to save.`,
];

export const BOOKING_LINK_MESSENGER_STEPS: ReadonlyArray<string> = [
  "Copy the reply above.",
  "Save it where you keep your saved replies.",
  "Paste it when a renter asks if it is available.",
];
