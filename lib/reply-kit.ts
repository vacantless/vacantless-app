// S750: "Quick replies" - the phone version of the helper's "Fill booking
// reply". Noam answers Marketplace and Kijiji chats on his iPhone, where no
// browser extension runs, and kept losing track of which booking link goes
// with which unit. One page: a card per rental (price first, since that is
// what the chat shows), a button per site the ad is live on (each site's own
// tracked link, so the booking says where it came from), the next open
// viewing times, and Copy / Share. Same words as the desktop helper.
//
// Pure: no I/O. The page loads the rows and the times.

import { helperReplyTemplate, fillHelperReply, marketplacePropertyType, shortRentalName } from "./marketplace-helper";
import { buildTrackedLink, portalLabel } from "./listing-distribution";
import { formatRent } from "./listing-copy";
import type { DaySlots } from "./booking";
import type { UnitFeatures } from "./property-features";
import { answerReplyText, buildReplyAnswers, stockReplyAnswers, type ReplyAnswer } from "./reply-answers";

export type ReplyKitProperty = {
  id: string;
  address: string | null;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
  status: string | null;
  archived_at: string | null;
  unit_type?: string | null;
};

export type ReplyKitPost = { id: string; property_id: string | null; portal: string; status: string };

export type ReplyKitSite = { key: string; label: string; postId: string | null; bookingUrl: string };

export type ReplyKitCard = {
  propertyId: string;
  rental: string;
  rentLabel: string | null;
  bedsLabel: string;
  available: boolean;
  sites: ReplyKitSite[];
  nextTimes: string | null;
  /** S870a: the next 2 open viewing times, short ("Tue Dec 8 at 6 PM, Wed Dec 9 at 5:30 PM"), for the screenshot shortcut. */
  nextTwoTimes?: string | null;
  hasViewingTimes: boolean;
  /** S750: the line Facebook shows on the chat, e.g. "CA$1,250 · 1 Bed 1 Bath Apartment". */
  facebookTitle: string | null;
  /** S750: up to 3 photos, cover first (the chat shows the ad's first photo). */
  photos: string[];
  /** S750: another available rental has the same rent, so the price alone can't tell them apart. */
  priceShared: boolean;
  /** S812: answers to common questions this rental's record can give (lib/reply-answers). Empty when rented. */
  answers: ReplyAnswer[];
};

/** Facebook's own rental title as the chat shows it: "CA$1,250 · 1 Bed 1 Bath Apartment". */
export function facebookChatTitle(p: { rent_cents: number | null; beds: number | null; baths: number | null; unit_type?: string | null }): string | null {
  if (p.rent_cents == null || p.rent_cents <= 0) return null;
  const price = `CA$${Math.round(p.rent_cents / 100).toLocaleString("en-CA")}`;
  const type = marketplacePropertyType(p.unit_type ?? null);
  const word = type.charAt(0).toUpperCase() + type.slice(1);
  const beds = p.beds == null ? null : p.beds === 0 ? "Studio" : `${p.beds} Bed`;
  const baths = p.baths == null ? null : `${p.baths} Bath`;
  return `${price} · ${[beds, baths, word].filter(Boolean).join(" ")}`;
}

/** Sites in the order a landlord answers them most. */
const SITE_ORDER = ["facebook", "kijiji", "zumper", "rentals_ca", "facebook_feed", "instagram", "viewit", "rentfaster"];

/** Short button names; the long ones wrap badly on a phone. */
const SHORT_LABEL: Record<string, string> = {
  facebook: "Marketplace",
  facebook_feed: "Facebook Page",
  zumper: "Zumper",
  rentals_ca: "Rentals.ca",
  rentfaster: "RentFaster",
  viewit: "Viewit",
};
function siteLabel(key: string): string {
  return SHORT_LABEL[key] ?? portalLabel(key);
}

function bedsLabel(beds: number | null, baths: number | null): string {
  const b = beds == null ? null : beds === 0 ? "Studio" : `${beds} bed`;
  const ba = baths == null ? null : `${baths} bath`;
  return [b, ba].filter(Boolean).join(" · ");
}

/**
 * "Thursday, November 5 at 7:30, 7:45 or 8:00 PM". The first open day only,
 * up to 4 start times. Null when there are none.
 */
export function nextTimesLabel(days: DaySlots[], weekdayLong: (dayKey: string) => string): string | null {
  const day = days.find((d) => d.slots.length > 0);
  if (!day) return null;
  const labels = day.slots.slice(0, 4).map((s) => s.label);
  const sameHalf = labels.every((l) => l.endsWith(" PM")) || labels.every((l) => l.endsWith(" AM"));
  const suffix = sameHalf ? labels[0].slice(-2) : "";
  const parts = sameHalf ? labels.map((l) => l.slice(0, -3)) : labels;
  const list =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
  return `${weekdayLong(day.dayKey)} at ${list}${suffix ? ` ${suffix}` : ""}`;
}

/** S870a: "6:00 PM" -> "6 PM"; "5:30 PM" stays. */
function shortTime(label: string): string {
  return label.replace(/:00(?= [AP]M$)/, "");
}

/** S870a: "Tue Dec 8" for a YYYY-MM-DD day key (a calendar day, no time zone shift). */
export function shortDayLabel(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayKey;
  const wd = d.toLocaleDateString("en-CA", { weekday: "short", timeZone: "UTC" }).replace(/\.$/, "");
  const mo = d.toLocaleDateString("en-CA", { month: "short", timeZone: "UTC" }).replace(/\.$/, "");
  return `${wd} ${mo} ${d.getUTCDate()}`;
}

/**
 * S870a: the next 2 open viewing times for the screenshot shortcut's reply:
 * the first time on each of the next 2 open days ("Tue Dec 8 at 6 PM, Wed Dec
 * 9 at 5:30 PM"). One open day only: its first 2 times ("Tue Dec 8 at 6 PM or
 * 6:30 PM"). One time only: that time. Null when none.
 */
export function nextTwoTimesLabel(days: DaySlots[], dayLabel: (dayKey: string) => string = shortDayLabel): string | null {
  const open = days.filter((d) => d.slots.length > 0);
  if (open.length === 0) return null;
  if (open.length === 1) {
    const [a, b] = open[0].slots;
    return `${dayLabel(open[0].dayKey)} at ${shortTime(a.label)}${b ? ` or ${shortTime(b.label)}` : ""}`;
  }
  return open
    .slice(0, 2)
    .map((d) => `${dayLabel(d.dayKey)} at ${shortTime(d.slots[0].label)}`)
    .join(", ");
}

/** The cards for the page: rentals that are available, or rented with a live ad still up. */
export function buildReplyKitCards(input: {
  appUrl: string;
  properties: ReplyKitProperty[];
  posts: ReplyKitPost[];
  timesByProperty: Map<string, { hasViewingTimes: boolean; nextTimes: string | null; nextTwoTimes?: string | null }>;
  /** Photo URLs per rental, already in the rental's order (cover first). */
  photosByProperty?: Map<string, string[]>;
  /** S812: each rental's details with the account and building defaults already merged in. */
  featuresByProperty?: Map<string, UnitFeatures>;
  now?: Date;
}): ReplyKitCard[] {
  const liveByProp = new Map<string, ReplyKitPost[]>();
  for (const p of input.posts) {
    if (p.status !== "live" || !p.property_id) continue;
    const list = liveByProp.get(p.property_id) ?? [];
    list.push(p);
    liveByProp.set(p.property_id, list);
  }
  const cards: ReplyKitCard[] = [];
  for (const prop of input.properties) {
    if (prop.archived_at) continue;
    const available = prop.status === "available";
    const live = liveByProp.get(prop.id) ?? [];
    if (!available && live.length === 0) continue;
    const publicUrl = `${input.appUrl}/r/${prop.id}`;
    const seen = new Set<string>();
    const sites: ReplyKitSite[] = [];
    for (const key of SITE_ORDER) {
      const post = live.find((p) => p.portal === key);
      if (!post || seen.has(key)) continue;
      seen.add(key);
      sites.push({ key, label: siteLabel(key), postId: post.id, bookingUrl: buildTrackedLink(publicUrl, post.id) });
    }
    for (const post of live) {
      if (seen.has(post.portal)) continue;
      seen.add(post.portal);
      sites.push({ key: post.portal, label: siteLabel(post.portal), postId: post.id, bookingUrl: buildTrackedLink(publicUrl, post.id) });
    }
    // Always offer the plain link for texts, email and anywhere else.
    sites.push({ key: "direct", label: "Text or other", postId: null, bookingUrl: publicUrl });
    const t = input.timesByProperty.get(prop.id) ?? { hasViewingTimes: true, nextTimes: null };
    cards.push({
      propertyId: prop.id,
      rental: shortRentalName(prop.address),
      rentLabel: formatRent(prop.rent_cents),
      bedsLabel: bedsLabel(prop.beds, prop.baths),
      available,
      sites,
      nextTimes: t.nextTimes,
      nextTwoTimes: t.nextTwoTimes ?? null,
      hasViewingTimes: t.hasViewingTimes,
      facebookTitle: facebookChatTitle(prop),
      photos: (input.photosByProperty?.get(prop.id) ?? []).slice(0, 3),
      priceShared: false,
      // S830a: viewing and "sent the form" first, rent last; the record's answers between.
      answers: available ? withStockAnswers(buildReplyAnswers(input.featuresByProperty?.get(prop.id) ?? null, input.now)) : [],
    });
  }
  // S750: the chat header shows the price, so it is the fastest way to find the
  // unit. Flag available rentals that share a rent; then the photo decides.
  const rentCount = new Map<string, number>();
  for (const c of cards) if (c.available && c.rentLabel) rentCount.set(c.rentLabel, (rentCount.get(c.rentLabel) ?? 0) + 1);
  for (const c of cards) c.priceShared = !!c.available && !!c.rentLabel && (rentCount.get(c.rentLabel) ?? 0) > 1;
  // Available first, then by rent.
  return cards.sort(
    (a, b) => Number(b.available) - Number(a.available) || (rentNum(a.rentLabel) - rentNum(b.rentLabel)),
  );
}

/** S830a: the stock replies around the record's answers. */
function withStockAnswers(fromRecord: ReplyAnswer[]): ReplyAnswer[] {
  const stock = stockReplyAnswers();
  const pick = (k: string) => stock.filter((a) => a.key === k);
  return [...pick("viewing"), ...pick("applied"), ...fromRecord, ...pick("rent")];
}

function rentNum(label: string | null): number {
  return label ? Number(label.replace(/[^0-9.]/g, "")) || 0 : 0;
}

/** The reply for one card and site, with the renter's first name when given. */
export function replyKitText(input: {
  card: ReplyKitCard;
  site: ReplyKitSite;
  phone: string | null;
  renterName?: string | null;
  /** S812: answer a question instead of the "still available" reply. Unknown keys fall back to it. */
  answerKey?: string | null;
}): string {
  const answer = input.card.available && input.answerKey ? input.card.answers.find((a) => a.key === input.answerKey) : null;
  if (answer) {
    return answerReplyText({
      answer,
      bookingUrl: input.site.bookingUrl,
      hasViewingTimes: input.card.hasViewingTimes,
      renterName: input.renterName,
    });
  }
  const base = helperReplyTemplate({
    available: input.card.available,
    bookingUrl: input.site.bookingUrl,
    phone: input.phone,
    hasViewingTimes: input.card.hasViewingTimes,
    rentalName: input.card.rental,
  });
  let text = fillHelperReply(base, input.renterName ?? null);
  if (input.card.available && input.card.hasViewingTimes && input.card.nextTimes) {
    const marker = input.site.bookingUrl;
    text = text.replace(marker, `${marker} The next open times are ${input.card.nextTimes}.`);
  }
  return text;
}

/** "Thursday, November 5" for a YYYY-MM-DD day key (a calendar day, no time zone shift). */
export function longDayLabel(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}
