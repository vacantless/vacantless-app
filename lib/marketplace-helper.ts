// ============================================================================
// The Marketplace helper (S735): the Vacantless Chrome extension that fills
// Facebook Marketplace's "Property for rent" form in the landlord's own
// browser, from the rental's kit, photos included.
//
// Why an extension: Facebook has no Marketplace API for anyone, and only a
// person's own profile may post a rental. The helper runs in that person's
// own Chrome, on their own Facebook, on their click. It never signs in, never
// presses Publish, never reads anything off Facebook.
//
// How the two sides talk: the rental page in the app and the helper's content
// script share the page's window.postMessage, same origin only. The app sends
// a ping, the helper answers with its version. The app sends the kit; the
// helper stores it for the Marketplace tab it opens. No network call, no app
// route, no token: the kit is what the page already shows the landlord.
//
// Pure helpers only (no DOM, no env, no IO); the row owns the messaging.
// ============================================================================

import { MARKETPLACE_CREATE_RENTAL_URL } from "./marketplace-kit";

/** The message source tags. Kept in lockstep with vacantless-extension/config.js. */
export const MARKETPLACE_HELPER_APP_SOURCE = "vacantless-app";
export const MARKETPLACE_HELPER_EXT_SOURCE = "vacantless-helper";

/** The smallest helper version that understands a v1 kit. */
export const MARKETPLACE_HELPER_MIN_VERSION = "1.0.0";

/** Where a landlord gets the helper: its Chrome Web Store page (unlisted,
 *  approved 2026-10-25, item mpohpdjmkpeillnmjbhnfhcgofdenepc). */
export const MARKETPLACE_HELPER_INSTALL_URL =
  "https://chromewebstore.google.com/detail/vacantless-helper/mpohpdjmkpeillnmjbhnfhcgofdenepc";

export const MARKETPLACE_HELPER_MAX_PHOTOS = 10;

export type MarketplaceHelperKit = {
  v: 1;
  propertyId: string;
  /** The Marketplace create page the helper opens. */
  createUrl: string;
  title: string;
  priceDollars: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  /** Marketplace's property type, from the unit type (its dropdown offers Apartment, House, Townhouse). */
  propertyType: "apartment" | "house" | "townhouse";
  address: string;
  description: string;
  availableDate: string | null;
  /** Marketplace's own dropdown words, or null to leave the dropdown alone (S735 recon of the live form). */
  laundry: string | null;
  parking: string | null;
  airConditioning: string | null;
  heating: string | null;
  /** Cover first, at most MARKETPLACE_HELPER_MAX_PHOTOS. */
  photoUrls: string[];
  /** The rental's booking page, for the helper's own "paste the link back" note. */
  publicUrl: string;
  /** S764: the live ad to update (Facebook's ad id). Set only on an update kit. */
  itemId?: string;
};

const UNIT_TYPE_TO_MARKETPLACE: Record<string, MarketplaceHelperKit["propertyType"]> = {
  apartment: "apartment",
  condo: "apartment",
  "basement-apartment": "apartment",
  house: "house",
  duplex: "house",
  "duplex-triplex": "house",
  townhouse: "townhouse",
};

// Marketplace's dropdown choices, read off the live form on 2026-10-23:
//   Laundry type: In-unit laundry | Laundry in building | Laundry available | None
//   Parking type: Garage parking | Street parking | Off-street parking | Parking available | None
//   Air conditioning type: Central AC | AC available | None
//   Heating type: Central heating | Electric heating | Gas heating | Radiator heating | Heating available | None
export function marketplaceLaundry(laundry: string | null | undefined): string | null {
  switch ((laundry ?? "").trim()) {
    case "in_suite":
      return "In-unit laundry";
    case "in_building":
    case "shared":
      return "Laundry in building";
    case "none":
      return "None";
    default:
      return null;
  }
}

export function marketplaceParking(
  parkingType: string | null | undefined,
  parkingCount: number | null | undefined,
  parkingText: string | null | undefined,
): string | null {
  switch ((parkingType ?? "").trim()) {
    case "garage":
    case "underground":
      return "Garage parking";
    case "street":
      return "Street parking";
    case "outdoor":
    case "covered":
    case "ev_charging":
      return "Off-street parking";
    case "none":
      return "None";
  }
  if (parkingCount != null && parkingCount > 0) return "Parking available";
  const text = (parkingText ?? "").trim().toLowerCase();
  if (!text) return null;
  if (/^(no|none|0)\b/.test(text)) return "None";
  if (/street/.test(text)) return "Street parking";
  if (/garage|underground/.test(text)) return "Garage parking";
  return "Parking available";
}

export function marketplaceAirConditioning(
  airConditioning: boolean | null | undefined,
  acType: string | null | undefined,
): string | null {
  const type = (acType ?? "").trim();
  if (type === "central") return "Central AC";
  if (type === "none") return "None";
  if (type === "window" || type === "portable" || type === "sleeve") return "AC available";
  if (airConditioning === true) return "AC available";
  if (airConditioning === false) return "None";
  return null;
}

export function marketplaceHeating(heatingType: string | null | undefined): string | null {
  switch ((heatingType ?? "").trim()) {
    case "forced_air":
    case "heat_pump":
      return "Central heating";
    case "electric":
    case "baseboard":
      return "Electric heating";
    case "boiler":
    case "radiant":
      return "Radiator heating";
    case "other":
      return "Heating available";
    default:
      return null;
  }
}

export function marketplacePropertyType(unitType: string | null | undefined): MarketplaceHelperKit["propertyType"] {
  const key = (unitType ?? "").trim().toLowerCase();
  return UNIT_TYPE_TO_MARKETPLACE[key] ?? "apartment";
}

/** "2 bedroom apartment for rent, 833 Pillette Rd" (Marketplace titles are short; 100 characters is the cap). */
export function buildMarketplaceTitle(input: {
  beds: number | null | undefined;
  unitType: string | null | undefined;
  address: string | null | undefined;
}): string {
  const typeWord = marketplacePropertyType(input.unitType);
  const bedsPart =
    input.beds != null && Number.isFinite(input.beds)
      ? input.beds === 0
        ? "Bachelor"
        : `${Math.round(input.beds)} bedroom`
      : "";
  const head = [bedsPart, typeWord].filter(Boolean).join(" ");
  const street = streetOf(input.address);
  const title = `${head.charAt(0).toUpperCase()}${head.slice(1)} for rent${street ? `, ${street}` : ""}`;
  return title.length > 100 ? title.slice(0, 97).trimEnd() + "..." : title;
}

/** The street part of an address: "833 Pillette Rd, Unit 3, Windsor, ON" -> "833 Pillette Rd". */
export function streetOf(address: string | null | undefined): string {
  const first = (address ?? "").split(",")[0] ?? "";
  return first.trim();
}

export function buildMarketplaceHelperKit(input: {
  propertyId: string;
  address: string | null | undefined;
  rentCents: number | null | undefined;
  beds: number | null | undefined;
  baths: number | string | null | undefined;
  sqft: number | null | undefined;
  unitType: string | null | undefined;
  description: string;
  availableDate: string | null | undefined;
  laundry?: string | null;
  parkingType?: string | null;
  parkingCount?: number | null;
  parkingText?: string | null;
  airConditioning?: boolean | null;
  acType?: string | null;
  heatingType?: string | null;
  photoUrls: ReadonlyArray<string | null | undefined>;
  publicUrl: string;
}): MarketplaceHelperKit {
  const baths = typeof input.baths === "string" ? Number(input.baths) : input.baths;
  return {
    v: 1,
    propertyId: input.propertyId,
    createUrl: MARKETPLACE_CREATE_RENTAL_URL,
    title: buildMarketplaceTitle({ beds: input.beds, unitType: input.unitType, address: input.address }),
    priceDollars:
      input.rentCents != null && Number.isFinite(input.rentCents) && input.rentCents > 0
        ? Math.round(input.rentCents / 100)
        : null,
    beds: input.beds != null && Number.isFinite(input.beds) ? Math.round(input.beds) : null,
    baths: baths != null && Number.isFinite(baths) ? baths : null,
    sqft: input.sqft != null && Number.isFinite(input.sqft) && input.sqft > 0 ? Math.round(input.sqft) : null,
    propertyType: marketplacePropertyType(input.unitType),
    address: (input.address ?? "").trim(),
    description: input.description.trim(),
    availableDate: input.availableDate ?? null,
    laundry: marketplaceLaundry(input.laundry),
    parking: marketplaceParking(input.parkingType, input.parkingCount, input.parkingText),
    airConditioning: marketplaceAirConditioning(input.airConditioning, input.acType),
    heating: marketplaceHeating(input.heatingType),
    photoUrls: input.photoUrls
      .filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u))
      .slice(0, MARKETPLACE_HELPER_MAX_PHOTOS),
    publicUrl: input.publicUrl,
  };
}

/** True when a helper's version answers a kit of this shape. */
export function helperVersionOk(version: unknown): boolean {
  return versionAtLeast(version, MARKETPLACE_HELPER_MIN_VERSION);
}

/** The pong the helper sends; anything else on the window is ignored. */
export function isHelperPong(data: unknown): data is { source: string; type: "pong"; version: string } {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return d.source === MARKETPLACE_HELPER_EXT_SOURCE && d.type === "pong" && typeof d.version === "string";
}

// ---- S738: the helper's Marketplace ad list, the chat reply, link capture ---
// The robot posts wherever a site allows it; the helper covers what lives on
// the landlord's own Facebook. Two jobs, still with no network call and no
// token in the helper:
//  1. In a Marketplace chat, "Fill booking reply" writes this rental's reply
//     with its tracked booking link into Facebook's message box. The landlord
//     presses Send. The ad list it needs comes from any open Vacantless page.
//  2. On the landlord's own new ad, the helper notes the ad's link and hands it
//     to the next Vacantless page, which saves it like "Save the link to your ad".

/** The smallest helper version that takes the ad list and hands back ad links. */
export const MARKETPLACE_HELPER_AD_LIST_MIN_VERSION = "1.1.0";

/** Where the renter's first name goes in a reply template. */
export const HELPER_REPLY_NAME = "{name}";

export type HelperAdEntry = {
  /** Facebook's ad id, the digits in /marketplace/item/<id>/. */
  itemId: string;
  propertyId: string;
  /** Short rental name for the helper's chip, e.g. "833 Pillette Rd, Unit 3". */
  rental: string;
  available: boolean;
  /** The reply with HELPER_REPLY_NAME where the renter's first name goes. */
  reply: string;
  /** S764: the rent in dollars, so the helper can match a removed ad on Your listings by price. */
  price?: number | null;
};

export type HelperCapturedAd = { itemId: string; propertyId: string };

export function versionAtLeast(version: unknown, min: string): boolean {
  if (typeof version !== "string") return false;
  const parse = (v: string) => v.split(".").map((n) => Number(n) || 0);
  const [a, b, c] = parse(version);
  const [x, y, z] = parse(min);
  if (a !== x) return a > x;
  if (b !== y) return b > y;
  return c >= z;
}

/** Facebook's ad id from a Marketplace ad link, or null. */
export function marketplaceItemIdFrom(url: string | null | undefined): string | null {
  const m = /facebook\.com\/marketplace\/item\/(\d{6,20})/i.exec(String(url ?? ""));
  return m ? m[1] : null;
}

/** "833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4" -> "833 Pillette Rd, Unit 3". */
export function shortRentalName(address: string | null | undefined): string {
  const parts = String(address ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return "Your rental";
  if (parts.length > 1 && /^(unit|apt|suite|#)/i.test(parts[1])) return `${parts[0]}, ${parts[1]}`;
  return parts[0];
}

/**
 * The reply the helper writes into a Marketplace chat. Same words as the kit's
 * renter reply (lib/listing-copy buildRenterMessageReply), with the renter's
 * name, so a landlord's replies read the same everywhere.
 */
export function helperReplyTemplate(input: {
  available: boolean;
  bookingUrl: string;
  phone?: string | null;
  /** S743: false when the renter page has no times to pick. Default true. */
  hasViewingTimes?: boolean;
  /**
   * S750: the rental's short name ("833 Pillette Rd, Unit 3"). When given the
   * reply names the unit, so a renter can catch a wrong pick and the chat
   * records which unit was answered.
   */
  rentalName?: string | null;
}): string {
  const unit = replyUnitPhrase(input.rentalName);
  if (!input.available) {
    return unit
      ? `Hi ${HELPER_REPLY_NAME}, thanks for asking. ${unit} is rented now.`
      : `Hi ${HELPER_REPLY_NAME}, thanks for asking. This one is rented now.`;
  }
  const yes = unit ? `yes, ${unit} is still available.` : "yes it is still available.";
  const lines = [
    input.hasViewingTimes === false
      ? `Hi ${HELPER_REPLY_NAME}, ${yes} Open the link and tap "Request a viewing". Leave your name, email and phone. The showing agent will get back to you to set a time. Link: ${input.bookingUrl}`
      : `Hi ${HELPER_REPLY_NAME}, ${yes} You can pick a viewing time here: ${input.bookingUrl}`,
  ];
  const p = input.phone?.trim();
  if (p) lines.push(`If you would rather not fill out the form, you can also call ${p}.`);
  return lines.join(" ");
}

/** S750: "833 Pillette Rd, Unit 3" -> "Unit 3 at 833 Pillette Rd"; a plain street stays as is. */
export function replyUnitPhrase(rentalName: string | null | undefined): string | null {
  const name = String(rentalName ?? "").trim();
  if (!name || name === "Your rental") return null;
  const parts = name.split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 2 && /^(unit|apt|suite|#)/i.test(parts[1])) return `${parts[1]} at ${parts[0]}`;
  return parts[0];
}

/** The template with the renter's first name, or a plain "Hi," when there is none. */
export function fillHelperReply(template: string, renterName: string | null | undefined): string {
  const first = String(renterName ?? "").trim().split(/\s+/)[0] ?? "";
  const clean = /^[\p{L}][\p{L}'-]{0,30}$/u.test(first) ? first : "";
  return clean ? template.split(HELPER_REPLY_NAME).join(clean) : template.split(` ${HELPER_REPLY_NAME}`).join("");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the helper handed back, checked: at most 10, ad id digits, rental id a uuid, no repeats. */
export function cleanCapturedAds(raw: unknown): HelperCapturedAd[] {
  if (!Array.isArray(raw)) return [];
  const out: HelperCapturedAd[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 10)) {
    if (!r || typeof r !== "object") continue;
    // S868h: helper 1.3.0 keeps Kijiji ads in the same queue with a site tag.
    const site = (r as Record<string, unknown>).site;
    if (site != null && site !== "marketplace") continue;
    const itemId = String((r as Record<string, unknown>).itemId ?? "");
    const propertyId = String((r as Record<string, unknown>).propertyId ?? "");
    if (!/^\d{6,20}$/.test(itemId) || !UUID_RE.test(propertyId) || seen.has(itemId)) continue;
    seen.add(itemId);
    out.push({ itemId, propertyId });
  }
  return out;
}

/** A message from the helper of the given type (same window, helper source). */
export function isHelperMessage(data: unknown, type: string): data is Record<string, unknown> {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return d.source === MARKETPLACE_HELPER_EXT_SOURCE && d.type === type;
}

// S739: Facebook renewals the helper saw the landlord press on Your listings
// (the ad's own "..." menu, whose "View listing" link names the ad).
export type HelperRenewedAd = { itemId: string; at: number };

// S764: after an edit in Vacantless, helper 1.2.4 opens the live ad's own edit
// page and changes only the fields that differ. The landlord presses
// Facebook's Update button. Older helpers, or none, get the edit page link.

/** Helper 1.2.4 and up updates a live Marketplace ad. */
export const MARKETPLACE_HELPER_EDIT_MIN_VERSION = "1.2.4";

/** Facebook's edit page for one of the landlord's own ads, or null for a bad id. */
export function marketplaceEditUrl(itemId: string | null | undefined): string | null {
  const id = String(itemId ?? "").trim();
  return /^\d{6,20}$/.test(id) ? `https://www.facebook.com/marketplace/edit/?listing_id=${id}` : null;
}

/** The update kit: the rental's kit plus the ad it updates, or null for a bad id. */
export function marketplaceUpdateKit(kit: MarketplaceHelperKit, itemId: string | null | undefined): MarketplaceHelperKit | null {
  const id = String(itemId ?? "").trim();
  if (!/^\d{6,20}$/.test(id)) return null;
  return { ...kit, itemId: id };
}

// S764: Marketplace ads Facebook removed, as the helper saw them.
export type HelperRejectedAd = { itemId: string; at: number };

/** S845: helper 1.2.8 and up reports the landlord's own "Mark as rented" press on a rented rental's ad. */
export const MARKETPLACE_HELPER_MARKED_RENTED_MIN_VERSION = "1.2.8";

/** The note on a Marketplace ad marked down because the landlord pressed Mark as rented on Facebook. */
export function markedRentedNote(day: string): string {
  return `Marked as rented on Facebook by the landlord on ${day} (seen by the Vacantless helper).`;
}

/** Helper 1.2.4 and up reports ads Facebook removed. */
export const MARKETPLACE_HELPER_REJECT_MIN_VERSION = "1.2.4";

/** Removal reports as the helper sent them, checked: a real ad id, seen in the last 14 days. */
export function cleanRejectedAds(raw: unknown, now: number = Date.now()): HelperRejectedAd[] {
  if (!Array.isArray(raw)) return [];
  const out: HelperRejectedAd[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 20)) {
    if (!r || typeof r !== "object") continue;
    const itemId = String((r as Record<string, unknown>).itemId ?? "");
    const at = Number((r as Record<string, unknown>).at);
    if (!/^\d{6,20}$/.test(itemId) || seen.has(itemId)) continue;
    if (!Number.isFinite(at) || at > now + 5 * 60_000 || now - at > 14 * 24 * 60 * 60_000) continue;
    seen.add(itemId);
    out.push({ itemId, at });
  }
  return out;
}

/** The note on a Marketplace ad Vacantless marked down because Facebook removed it. */
export function rejectedAdNote(day: string): string {
  return `${day}: Facebook removed this ad (seen by the Vacantless helper). Post it again from the rental.`;
}

/** The banner line after the helper reported removed ads. */
export function rejectedAdsBanner(rentals: string[]): string | null {
  const names = Array.from(new Set(rentals.filter(Boolean)));
  if (names.length === 0) return null;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return names.length === 1
    ? `Facebook removed your Marketplace ad for ${list}. Open the rental and press "Fill Marketplace for me" to post it again.`
    : `Facebook removed your Marketplace ads for ${list}. Open each rental and press "Fill Marketplace for me" to post them again.`;
}

/** Helper 1.2.0 and up reports renewals. */
export const MARKETPLACE_HELPER_RENEW_MIN_VERSION = "1.2.0";

/** Renewal reports as the helper sent them, checked: a real ad id, pressed in the last 7 days. */
export function cleanRenewedAds(raw: unknown, now: number = Date.now()): HelperRenewedAd[] {
  if (!Array.isArray(raw)) return [];
  const out: HelperRenewedAd[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 50)) {
    if (!r || typeof r !== "object") continue;
    const itemId = String((r as Record<string, unknown>).itemId ?? "");
    const at = Number((r as Record<string, unknown>).at);
    if (!/^\d{6,20}$/.test(itemId) || seen.has(itemId)) continue;
    if (!Number.isFinite(at) || at > now + 5 * 60_000 || now - at > 7 * 24 * 60 * 60_000) continue;
    seen.add(itemId);
    out.push({ itemId, at });
  }
  return out;
}

/** Move a live ad's posted date to the renewal day, never backwards. Pure. */
export function renewedPostedOn(current: string | null | undefined, renewedDay: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renewedDay)) return null;
  if (current && /^\d{4}-\d{2}-\d{2}$/.test(current) && current >= renewedDay) return null;
  return renewedDay;
}

// ---- S809: Facebook's own Renew clock (helper 1.2.6) -------------------------
// Facebook greys out Renew with a count ("Renew (7 days)"). The helper reads
// that count off the ad's "..." menu and hands it to the next Vacantless page.
// Before this, the reminder guessed from the posted date: on 2026-11-17 it
// asked Noam to renew Pillette Unit 3 while Facebook showed "Renew (7 days)"
// on all four Agile ads (Unit 3's renewal the day before never reached us).

/** Helper 1.2.6 and up reports how long until Facebook opens Renew. */
export const MARKETPLACE_HELPER_RENEW_WAIT_MIN_VERSION = "1.2.6";

export type HelperRenewWait = { itemId: string; days: number; at: number };

/** Waits as the helper sent them, checked: a real ad id, 1 to 60 days, seen in the last 7 days. Latest per ad. */
export function cleanRenewWaits(raw: unknown, now: number = Date.now()): HelperRenewWait[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, HelperRenewWait>();
  for (const r of raw.slice(0, 50)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const itemId = String(o.itemId ?? "");
    const days = Number(o.days);
    const at = Number(o.at);
    if (!/^\d{6,20}$/.test(itemId)) continue;
    if (!Number.isInteger(days) || days < 1 || days > 60) continue;
    if (!Number.isFinite(at) || at > now + 5 * 60_000 || now - at > 7 * 24 * 60 * 60_000) continue;
    const prev = byId.get(itemId);
    if (!prev || prev.at < at) byId.set(itemId, { itemId, days, at });
  }
  return Array.from(byId.values());
}

function addDaysIso(day: string, n: number): string {
  const t = Date.parse(`${day}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * The posted date that makes the app's refresh rule agree with Facebook:
 * Renew opens `days` after `seenDay`, and the app calls a Facebook ad due
 * `refreshDays` after its posted date, so posted = seenDay + days - refreshDays.
 * Never later than the day it was seen, never backwards (renewedPostedOn).
 * Null when nothing should change. Pure.
 */
export function renewWaitPostedOn(
  current: string | null | undefined,
  seenDay: string,
  days: number,
  refreshDays: number | null,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(seenDay) || refreshDays == null) return null;
  if (!Number.isInteger(days) || days < 1) return null;
  let implied = addDaysIso(seenDay, days - refreshDays);
  if (implied > seenDay) implied = seenDay;
  return renewedPostedOn(current, implied);
}
