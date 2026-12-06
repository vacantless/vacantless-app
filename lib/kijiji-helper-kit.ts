// ============================================================================
// S868h: "Fill Kijiji for me", the concierge path for accounts without the
// Posting add-on. The Vacantless helper (Chrome extension, 1.3.0+) fills
// Kijiji's post form in the landlord's own browser, on their own Kijiji
// account. The landlord picks the plan, pays Kijiji's fee if there is one, and
// presses Post. The helper never presses Post and never pays.
//
// Every value is computed here, in the app, so the helper only types what it is
// handed. The value rules are ported from the posting robot's compose step
// (vacantless-worker src/compose.ts + src/field-logic.ts) so a helper-filled ad
// and a robot-posted ad say the same thing. Field ids are the robot's mapping
// ids (vacantless-worker mappings/kijiji.json).
//
// Pure helpers only: no DOM, no env, no IO.
// ============================================================================

import type { UnitFeatures } from "./property-features";

/** Helper 1.3.0 and up fills Kijiji and saves the new ad's link. */
export const KIJIJI_HELPER_MIN_VERSION = "1.3.0";

/** Kijiji's post form, opened straight on Long Term Rentals (category 37). */
export const KIJIJI_HELPER_POST_URL = "https://www.kijiji.ca/p-post-ad.html?categoryId=37";

/** Kijiji takes up to 10 photos on an ad. */
export const KIJIJI_HELPER_MAX_PHOTOS = 10;

/** The note on a Kijiji ad saved from the helper's capture. */
export const KIJIJI_HELPER_NOTE = "Posted by you with the helper.";

export type KijijiKitField = {
  /** The robot's mapping id, e.g. "kijiji-price". */
  id: string;
  /** What the helper types or picks (a select value, a radio code, "1" for a box). */
  value: string;
  /** Kijiji's own name for the field, for the card's "paste these yourself" list. */
  label: string;
  /** The answer in words, for the Copy button ("Owner", "Yes", "$1,850"). */
  answer: string;
};

export type KijijiHelperKit = {
  v: 1;
  site: "kijiji";
  propertyId: string;
  postUrl: string;
  title: string;
  description: string;
  priceDollars: number | null;
  address: string;
  fields: KijijiKitField[];
  /** Kijiji only finds a postal code or a plain street address. Tried in order. */
  location: { queries: string[]; city: string | null; postal: string | null };
  photoUrls: string[];
  publicUrl: string;
};

export type KijijiKitInput = {
  propertyId: string;
  address: string | null | undefined;
  rentCents: number | null | undefined;
  beds: number | string | null | undefined;
  baths: number | string | null | undefined;
  /** The Kijiji copy tab (lib/listing-copy), tracked link included. */
  title: string;
  description: string;
  /** The effective features: unit, then building, then account (lib/policy-profile). */
  features: UnitFeatures;
  unitType: string | null | undefined;
  forRentBy: string | null | undefined;
  virtualTourUrl: string | null | undefined;
  photoUrls: ReadonlyArray<string | null | undefined>;
  publicUrl: string;
  /** Today in the account's time zone, YYYY-MM-DD. */
  todayIso: string;
};

// ---- value rules, ported from the robot (compose.ts) -----------------------

const PROVINCE_CODES = new Set(["on", "qc", "bc", "ab", "mb", "sk", "ns", "nb", "nl", "pe", "nt", "yt", "nu"]);
const POSTAL_RE = /\b[a-z]\d[a-z]\s*\d[a-z]\d\b/i;

function toNum(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Kijiji smoking radio: 1 Yes, 0 No, 2 Outdoors only. */
export function kijijiSmokingValue(s: string | null | undefined): string {
  if (!s) return "0";
  const t = s.toLowerCase();
  if (/outdoor/.test(t)) return "2";
  if (/non.?smoking|no.smoking/.test(t)) return "0";
  if (/smoking_permitted|permitted|allowed|^yes\b/.test(t)) return "1";
  return "0";
}

/** Only an explicit month-to-month is month-to-month; every fixed term is one-year. */
export function kijijiAgreementValue(leaseTerm: string | null | undefined): string {
  if (!leaseTerm) return "one-year";
  return /month.?to.?month/i.test(leaseTerm) ? "month-to-month" : "one-year";
}

export function kijijiPetsValue(f: Pick<UnitFeatures, "pet_friendly" | "pets_cats" | "pets_dogs">): string {
  return f.pet_friendly === true || f.pets_cats === true || f.pets_dogs === true ? "1" : "0";
}

export function kijijiForRentByValue(v: string | null | undefined): string {
  return (v ?? "owner").toLowerCase() === "professional" ? "reprofessional" : "ownr";
}

const UNIT_TYPES = new Set(["apartment", "condo", "basement-apartment", "house", "townhouse", "duplex-triplex"]);
export function kijijiUnitTypeValue(v: string | null | undefined): string {
  const t = (v ?? "").toLowerCase();
  if (t === "duplex") return "duplex-triplex";
  return UNIT_TYPES.has(t) ? t : "apartment";
}

export function kijijiLaundryBoxes(text: string | null | undefined): { inUnit: boolean; inBuilding: boolean } {
  if (!text) return { inUnit: false, inBuilding: false };
  const t = text.toLowerCase();
  if (t === "none") return { inUnit: false, inBuilding: false };
  return {
    inUnit: /in.?suite|in.?unit|en.?suite|ensuite/.test(t),
    inBuilding: /in.?building|shared|coin|common|laundry room|on.?site/.test(t),
  };
}

/**
 * Kijiji's parking spot count select (0, 1, 2, 3). The structured pair wins;
 * then a number in the free text; else 0. Street or no parking is 0.
 */
export function kijijiParkingSpots(f: Pick<UnitFeatures, "parking_type" | "parking_count" | "parking">): string {
  const type = String(f.parking_type ?? "").trim();
  if (type === "none" || type === "street") return "0";
  const count = toNum(f.parking_count ?? null);
  if (type && count != null && count >= 0) return String(Math.min(3, Math.round(count)));
  if (type) return "1";
  const m = /\b(\d{1,2})\b/.exec(String(f.parking ?? ""));
  if (m) {
    const n = Number(m[1]);
    if (n >= 0 && n <= 20) return String(Math.min(3, n));
  }
  return "0";
}

/** "2026-12-20" -> "20/12/2026"; a past or missing date becomes today (Kijiji refuses a past date). */
export function kijijiMoveInDate(availableDate: string | null | undefined, todayIso: string): string {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(String(availableDate ?? "")) ? String(availableDate) : todayIso;
  const day = iso < todayIso ? todayIso : iso;
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

/** "$1,850" (Kijiji drops the $ and comma itself), or null without a rent. */
export function kijijiPrice(rentCents: number | null | undefined): string | null {
  if (rentCents == null || !Number.isFinite(rentCents) || rentCents <= 0) return null;
  return "$" + (Math.round(rentCents) / 100).toLocaleString("en-CA", { maximumFractionDigits: 2 });
}

/** The city from an address: "50 Glenrose Ave, Toronto, ON M4T 1K4" -> "Toronto". */
export function kijijiCityToken(address: string | null | undefined): string | null {
  const segments = String(address ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i--) {
    const words = segments[i].replace(POSTAL_RE, " ").split(/\s+/).filter(Boolean);
    const kept = words.filter((w) => !PROVINCE_CODES.has(w.toLowerCase()));
    if (kept.length > 0) {
      const nonNumeric = kept.filter((w) => !/^\d+$/.test(w));
      const pool = nonNumeric.length > 0 ? nonNumeric : kept;
      return pool[pool.length - 1];
    }
  }
  return null;
}

const UNIT_SEGMENT_RE = /^(?:unit|suite|apt\.?|apartment|ste\.?|#)\s*[\w-]+$/i;
const UNIT_PREFIX_RE = /^(?:unit|suite|apt\.?|apartment|ste\.?|#)\s*[\w-]+\s*[-–]\s*/i;

/** Postal first, then the address without its unit, then the address as given. */
export function kijijiLocationQueries(address: string | null | undefined): string[] {
  const raw = String(address ?? "").trim();
  if (!raw) return [];
  const out: string[] = [];
  const add = (q: string) => {
    const t = q.replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ").trim().replace(/^,\s*|,\s*$/g, "");
    if (t && !out.includes(t)) out.push(t);
  };
  const postal = POSTAL_RE.exec(raw)?.[0] ?? null;
  if (postal) add(postal.toUpperCase().replace(/\s+/g, "").replace(/^(\w{3})(\w{3})$/, "$1 $2"));
  add(
    raw
      .split(",")
      .map((s) => s.trim())
      .map((s) => (UNIT_SEGMENT_RE.test(s) ? "" : s.replace(UNIT_PREFIX_RE, "")))
      .filter(Boolean)
      .join(", "),
  );
  add(raw);
  return out;
}

function hasKey(list: ReadonlyArray<string> | null | undefined, key: string): boolean {
  return Array.isArray(list) && list.includes(key);
}

const YES_NO: Record<string, string> = { "1": "Yes", "0": "No" };
const UNIT_TYPE_WORD: Record<string, string> = {
  apartment: "Apartment",
  condo: "Condo",
  "basement-apartment": "Basement",
  house: "House",
  townhouse: "Townhouse",
  "duplex-triplex": "Duplex/Triplex",
};

/**
 * The kit the helper fills into Kijiji's post form. Field order is the form's
 * order, so the card's list reads top to bottom like the page.
 */
export function buildKijijiHelperKit(input: KijijiKitInput): KijijiHelperKit {
  const f = input.features ?? {};
  const fields: KijijiKitField[] = [];
  const push = (id: string, value: string | null, label: string, answer?: string) => {
    if (value == null || value === "") return;
    fields.push({ id, value, label, answer: answer ?? value });
  };
  const beds = toNum(input.beds);
  const baths = toNum(input.baths);
  const sqft = toNum(f.sqft ?? null);
  const price = kijijiPrice(toNum(input.rentCents));
  const title = input.title.trim().slice(0, 64);

  push("kijiji-title", title, "Ad title");
  push("kijiji-price", price, "Rent");
  push("kijiji-description", input.description.trim(), "Description");
  const unitType = kijijiUnitTypeValue(input.unitType);
  push("kijiji-unittype", unitType, "Unit type", UNIT_TYPE_WORD[unitType]);
  if (beds != null) push("kijiji-bedrooms", String(beds), "Bedrooms", beds === 0 ? "Bachelor/Studio" : String(beds));
  if (baths != null) push("kijiji-bathrooms", String(baths), "Bathrooms");
  const forRentBy = kijijiForRentByValue(input.forRentBy);
  push("kijiji-forrentby", forRentBy, "For rent by", forRentBy === "ownr" ? "Owner" : "Professional");
  const agreement = kijijiAgreementValue(f.lease_term ?? null);
  push("kijiji-agreementtype", agreement, "Agreement type", agreement === "month-to-month" ? "Month-to-month" : "1 year");
  push("kijiji-movein", kijijiMoveInDate(f.available_date ?? null, input.todayIso), "Move-in date");
  push("kijiji-furnished", f.furnished === true ? "1" : "0", "Furnished", f.furnished === true ? "Yes" : "No");
  const pets = kijijiPetsValue(f);
  push("kijiji-pets", pets, "Pet friendly", YES_NO[pets]);
  const spots = kijijiParkingSpots(f);
  push("kijiji-parking", spots, "Parking included", spots);
  if (sqft != null && sqft > 0) push("kijiji-size", String(Math.round(sqft)), "Size (sqft)");
  const ac = f.air_conditioning === true || (!!f.ac_type && f.ac_type !== "none") ? "1" : "0";
  push("kijiji-ac", ac, "Air conditioning", YES_NO[ac]);
  const smoking = kijijiSmokingValue(f.smoking ?? null);
  push("kijiji-smoking", smoking, "Smoking permitted", smoking === "2" ? "Outdoors only" : YES_NO[smoking]);
  const access = hasKey(f.amenities, "wheelchair_accessible") ? "1" : "0";
  push("kijiji-accessibility", access, "Accessibility features", YES_NO[access]);
  // Boxes: only the ones to tick. An unticked box is left alone.
  const box = (on: boolean, id: string, label: string) => {
    if (on) push(id, "1", label, "Tick it");
  };
  const laundry = kijijiLaundryBoxes(f.laundry ?? null);
  box(f.heat_included === true, "kijiji-heat", "Heat included");
  box(f.hydro_included === true, "kijiji-hydro", "Hydro included");
  box(f.water_included === true, "kijiji-water", "Water included");
  box(f.internet_included === true, "kijiji-internet", "Internet included");
  box(laundry.inUnit, "kijiji-laundry-inunit", "Laundry in unit");
  box(laundry.inBuilding, "kijiji-laundry-inbuilding", "Laundry in building");
  box(f.balcony === true, "kijiji-balcony", "Balcony");
  box(hasKey(f.appliances, "fridge"), "kijiji-fridge", "Fridge / freezer");
  box(hasKey(f.amenities, "dishwasher"), "kijiji-dishwasher", "Dishwasher");
  box(hasKey(f.amenities, "gym"), "kijiji-gym", "Gym");
  box(hasKey(f.amenities, "pool"), "kijiji-pool", "Pool");
  box(hasKey(f.amenities, "concierge"), "kijiji-concierge", "Concierge");
  box(hasKey(f.amenities, "elevator"), "kijiji-elevator", "Elevator in building");
  box(hasKey(f.amenities, "storage_locker"), "kijiji-storage", "Storage space");
  box(hasKey(f.amenities, "bike_storage"), "kijiji-bike-parking", "Bicycle parking");
  const tour = String(input.virtualTourUrl ?? "").trim();
  if (tour) {
    box(true, "kijiji-video-walkthrough", "Video walkthrough");
    if (/youtube|youtu\.be/i.test(tour)) push("kijiji-virtual-tour", tour, "YouTube video");
  }

  const address = String(input.address ?? "").trim();
  const postal = POSTAL_RE.exec(address)?.[0]?.toUpperCase().replace(/\s+/g, "").replace(/^(\w{3})(\w{3})$/, "$1 $2") ?? null;
  return {
    v: 1,
    site: "kijiji",
    propertyId: input.propertyId,
    postUrl: KIJIJI_HELPER_POST_URL,
    title,
    description: input.description.trim(),
    priceDollars: price ? Math.round((toNum(input.rentCents) as number) / 100) : null,
    address,
    fields,
    location: { queries: kijijiLocationQueries(address), city: kijijiCityToken(address), postal },
    photoUrls: input.photoUrls
      .filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u))
      .slice(0, KIJIJI_HELPER_MAX_PHOTOS),
    publicUrl: input.publicUrl,
  };
}

/** The copy kit's details list (no title, no description): what Kijiji asks, in words. */
export function kijijiCopyDetails(kit: KijijiHelperKit): { label: string; value: string }[] {
  const skip = new Set(["kijiji-title", "kijiji-description"]);
  const out = kit.fields.filter((x) => !skip.has(x.id)).map((x) => ({ label: x.label, value: x.answer }));
  if (kit.address) out.push({ label: "Location", value: kit.location.queries[0] ?? kit.address });
  return out;
}

// ---- link capture: what the helper hands back -------------------------------

export type HelperKijijiCapture = { adId: string; url: string; propertyId: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Kijiji's ad id from an ad link (?adId= or the last number in the path). Same rule as the robot. */
export function kijijiAdIdFromUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const adId = new URL(value).searchParams.get("adId");
    if (adId && /^\d{6,}$/.test(adId)) return adId;
  } catch {
    // fall through to the path
  }
  const m = /\/(\d{6,})(?:[/?#]|$)/.exec(value);
  return m ? m[1] : null;
}

/** "https://www.kijiji.ca/v-apartments-condos/toronto/2-bed/1744721877?x=1" -> same, no query, no hash. */
export function kijijiCleanAdUrl(value: string | null | undefined): string | null {
  try {
    const u = new URL(String(value ?? "").trim());
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (host !== "kijiji.ca" && !host.endsWith(".kijiji.ca")) return null;
    if (!/^\/v-.+\/\d{6,}\/?$/i.test(u.pathname)) return null;
    return `https://www.kijiji.ca${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return null;
  }
}

/** What the helper handed back, checked: site kijiji, an ad link whose id matches, a rental uuid, no repeats. */
export function cleanKijijiCaptures(raw: unknown): HelperKijijiCapture[] {
  if (!Array.isArray(raw)) return [];
  const out: HelperKijijiCapture[] = [];
  const seen = new Set<string>();
  for (const r of raw.slice(0, 10)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (o.site !== "kijiji") continue;
    const adId = String(o.itemId ?? o.adId ?? "");
    const propertyId = String(o.propertyId ?? "");
    const url = kijijiCleanAdUrl(String(o.url ?? ""));
    if (!/^\d{6,20}$/.test(adId) || !UUID_RE.test(propertyId) || !url || seen.has(adId)) continue;
    if (kijijiAdIdFromUrl(url) !== adId) continue;
    seen.add(adId);
    out.push({ adId, url, propertyId });
  }
  return out;
}

/**
 * What the saver does with one capture, given the Kijiji rows already on file
 * for that account. "skip" when the ad is already saved (any status), "insert"
 * otherwise. Pure, so the rule is tested without a database.
 */
export function kijijiCaptureAction(
  adId: string,
  existing: ReadonlyArray<{ url: string | null }>,
): "skip" | "insert" {
  return existing.some((r) => kijijiAdIdFromUrl(r.url) === adId) ? "skip" : "insert";
}
