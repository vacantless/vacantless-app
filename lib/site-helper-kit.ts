// ============================================================================
// S872: "Fill Rentals.ca for me" and "Fill Zumper for me", the concierge path
// for accounts without robot posting. The Vacantless helper (Chrome extension,
// 1.4.0+) fills the site's post form in the landlord's own browser, on their
// own account. The landlord picks the plan and presses Publish. The helper
// never publishes and never pays.
//
// Every value is computed here, in the app, so the helper only types what it
// is handed. The value rules are ported from the posting robot's composers
// (vacantless-worker src/compose.ts composeRentalsCaFillValues and
// composeZumperFillValues, rentals-guard.ts, question-sheet-gate.ts) so a
// helper-filled ad and a robot-posted ad say the same thing. Field ids are the
// robot's mapping ids (mappings/rentalsca.json, mappings/zumper.json), which
// are also the helper's FIELDS keys (rentals-logic.js, zumper-logic.js).
//
// Pure helpers only: no DOM, no env, no IO.
// ============================================================================

import type { UnitFeatures } from "./property-features";

/** Helper 1.4.0 and up fills Rentals.ca and Zumper. */
export const SITE_HELPER_MIN_VERSION = "1.4.0";

export type SiteHelperSite = "rentals_ca" | "zumper";

export type SiteKitHelperField = { id: string; value: string; label: string; answer: string };

export type SiteHelperKit = {
  v: 1;
  site: SiteHelperSite;
  propertyId: string;
  title: string;
  priceDollars: number | null;
  address: string;
  /** The street line, for the helper's own-ad match after Publish. */
  street: string;
  fields: SiteKitHelperField[];
  photoUrls: string[];
};

export type SiteHelperKitInput = {
  propertyId: string;
  address: string | null | undefined;
  rentCents: number | null | undefined;
  beds: number | string | null | undefined;
  baths: number | string | null | undefined;
  /** The site's copy kit title and description (booking link included). */
  title: string;
  description: string;
  /** The effective features: unit, then building, then account. */
  features: UnitFeatures;
  unitType: string | null | undefined;
  photoUrls: ReadonlyArray<string | null | undefined>;
  /** Today in the account's time zone, YYYY-MM-DD. */
  todayIso: string;
  /** Rentals.ca only: where its leads go (the account's Vacantless address first) and the phone. */
  contactEmail?: string | null;
  contactPhone?: string | null;
};

const MAX_PHOTOS = 20;

function toNum(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function has(list: ReadonlyArray<string> | null | undefined, key: string): boolean {
  return Array.isArray(list) && list.includes(key);
}

/** An ISO date that has passed becomes today; a missing one stays missing. */
export function siteMoveIn(date: string | null | undefined, todayIso: string): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return date < todayIso ? todayIso : date;
}

/** Same rule as the robot's laundryCheckboxes. */
export function siteLaundry(text: string | null | undefined): { inUnit: boolean; inBuilding: boolean } {
  if (!text) return { inUnit: false, inBuilding: false };
  const t = text.toLowerCase();
  if (t === "none") return { inUnit: false, inBuilding: false };
  return {
    inUnit: /in.?suite|in.?unit|en.?suite|ensuite/.test(t),
    inBuilding: /in.?building|shared|coin|common|laundry room|on.?site/.test(t),
  };
}

const PARKING_TYPES = new Set(["none", "street", "outdoor", "covered", "garage", "underground", "ev_charging"]);

/** The structured parking pair, when the row carries one. */
function structuredParking(f: UnitFeatures): { type: string; count: number | null } | null {
  const type = String(f.parking_type ?? "");
  if (!PARKING_TYPES.has(type)) return null;
  if (type === "none") return { type, count: 0 };
  const c = toNum(f.parking_count ?? null);
  return { type, count: c != null && c >= 0 ? Math.round(c) : null };
}

/** "50 Glenrose Ave, Unit 4, Toronto, ON M4T 1K4" -> address without the unit, and "4". */
export function splitUnitFromAddress(address: string): { address: string; unit: string | null } {
  const UNIT_SEGMENT = /^(?:unit|apt\.?|apartment|suite|ste\.?|#)\s*([\w-]+)$/i;
  const parts = address.split(",").map((s) => s.trim()).filter(Boolean);
  const idx = parts.findIndex((p) => UNIT_SEGMENT.test(p));
  if (idx >= 0) {
    const m = UNIT_SEGMENT.exec(parts[idx]);
    parts.splice(idx, 1);
    return { address: parts.join(", "), unit: m ? m[1] : null };
  }
  const m2 = /[\s,]+(?:unit|apt\.?|apartment|suite|ste\.?|#)\s*([\w-]+)\s*$/i.exec(address);
  if (m2) return { address: address.slice(0, m2.index).replace(/[\s,]+$/, "").trim(), unit: m2[1] };
  return { address: address.trim(), unit: null };
}

function streetLine(address: string): string {
  return splitUnitFromAddress(address).address.split(",")[0]?.trim() ?? "";
}

function photos(list: ReadonlyArray<string | null | undefined>): string[] {
  return list.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, MAX_PHOTOS);
}

function priceOf(rentCents: number | null | undefined): { dollars: number | null; text: string | null } {
  const n = toNum(rentCents ?? null);
  if (n == null || n <= 0) return { dollars: null, text: null };
  return { dollars: Math.round(n) / 100, text: String(Math.round(n) / 100) };
}

// ---- Rentals.ca -------------------------------------------------------------

export function rentalsPropertyType(unitType: string | null | undefined): string {
  const t = (unitType ?? "").toLowerCase();
  if (/condo/.test(t)) return "Condo";
  if (/house|detached|semi|town|duplex|triplex/.test(t)) return "House";
  if (/\broom\b|shared/.test(t)) return "Room";
  return "Apartment";
}

export function rentalsLeaseTerm(leaseTerm: string | null | undefined): string {
  const t = (leaseTerm ?? "").toLowerCase();
  if (/month.to.month|monthly/.test(t)) return "monthly";
  if (/negoti|flexible/.test(t)) return "negotiable";
  return "1-year";
}

function rentalsParkingFromText(parking: string | null | undefined): string | null {
  const t = (parking ?? "").toLowerCase();
  if (!t.trim()) return null;
  if (/\bno parking\b|\bnone\b/.test(t)) return "no_parking";
  if (/garage/.test(t)) return "garage";
  if (/underground/.test(t)) return "underground";
  if (/driveway/.test(t)) return "driveway";
  if (/carport|covered/.test(t)) return "covered";
  if (/street/.test(t)) return "street";
  if (/surface|outdoor/.test(t)) return "outdoor";
  if (/indoor/.test(t)) return "indoor";
  return null;
}

const RENTALS_PARKING_FROM_TYPE: Record<string, string> = {
  none: "no_parking",
  street: "street",
  outdoor: "outdoor",
  covered: "covered",
  garage: "garage",
  underground: "underground",
  ev_charging: "electric",
};

const RENTALS_PARKING_WORD: Record<string, string> = {
  no_parking: "No Parking",
  garage: "Garage",
  underground: "Underground",
  driveway: "Driveway",
  street: "Street",
  outdoor: "Outdoor",
  indoor: "Indoor",
  covered: "Covered",
  electric: "Electric",
  valet: "Valet",
};

const FLOORING = new Set(["hardwood", "laminate", "vinyl", "carpet", "tile"]);

/** The kit the helper fills into Rentals.ca's listing wizard, in the wizard's order. */
export function buildRentalsHelperKit(input: SiteHelperKitInput): SiteHelperKit {
  const f = input.features ?? {};
  const fields: SiteKitHelperField[] = [];
  const push = (id: string, value: string | null, label: string, answer?: string) => {
    if (value == null || value === "") return;
    fields.push({ id, value, label, answer: answer ?? value });
  };
  const yesNo = (v: string) => (v === "1" ? "Yes" : "No");
  const tick = (on: boolean, id: string, label: string) => {
    if (on) push(id, "1", label, "Tick it");
  };

  const type = rentalsPropertyType(input.unitType);
  push("rentalsca-property-type", type, "Property type");
  if (/town\s*-?\s*(house|home)/i.test(input.unitType ?? "")) push("rentalsca-property-subtype", "Town House", "Property subtype");

  const addressRaw = String(input.address ?? "").trim();
  if (addressRaw) {
    const split = splitUnitFromAddress(addressRaw);
    push("rentalsca-address", split.address, "Address");
    if (split.unit) push("rentalsca-unit", split.unit, "Unit");
  }

  // Utilities: "Not Included" only when all three are known to be extra.
  tick(f.heat_included === true, "rentalsca-util-heat", "Heating included");
  tick(f.water_included === true, "rentalsca-util-water", "Water included");
  tick(f.hydro_included === true, "rentalsca-util-hydro", "Hydro included");
  if (f.internet_included === true) tick(true, "rentalsca-util-internet", "Internet included");
  else if (f.heat_included === false && f.water_included === false && f.hydro_included === false) {
    push("rentalsca-util-none", "1", "Utilities", "Not Included");
  }

  const petsAllowed = f.pets_cats === true || f.pets_dogs === true;
  push("rentalsca-pets", petsAllowed ? "1" : "0", "Pet friendly", yesNo(petsAllowed ? "1" : "0"));
  push("rentalsca-furnished", f.furnished === true ? "1" : "0", "Furnished", f.furnished === true ? "Yes" : "No");
  push("rentalsca-short-term", "0", "Short term", "No");

  const sp = structuredParking(f);
  const parkingType = sp ? RENTALS_PARKING_FROM_TYPE[sp.type] ?? null : rentalsParkingFromText(f.parking ?? null);
  let parkingIncluded = sp ? (sp.type !== "none" && sp.type !== "street" ? "1" : "0") : parkingType && parkingType !== "no_parking" ? "1" : "0";
  if (typeof f.parking_fee_cents === "number" && f.parking_fee_cents > 0) parkingIncluded = "0";
  push("rentalsca-parking-included", parkingIncluded, "Parking included", yesNo(parkingIncluded));
  const lease = rentalsLeaseTerm(f.lease_term ?? null);
  push("rentalsca-lease-term", lease, "Lease term", lease === "monthly" ? "Monthly" : lease === "negotiable" ? "Negotiable" : "1 Year");
  if (parkingType) push("rentalsca-parking-type", parkingType, "Parking type", RENTALS_PARKING_WORD[parkingType] ?? parkingType);

  const beds = toNum(input.beds);
  const baths = toNum(input.baths);
  if (beds != null) push("rentalsca-beds", String(Math.max(0, Math.round(beds))), "Bedrooms");
  if (baths != null) push("rentalsca-baths", String(Math.max(0, Math.round(baths * 2) / 2)), "Bathrooms");
  let spots: string | null = null;
  if (sp) spots = sp.count != null ? String(sp.count) : null;
  else {
    const m = /\b(\d{1,2})\b/.exec(String(f.parking ?? ""));
    if (m && Number(m[1]) <= 20) spots = String(Number(m[1]));
  }
  if (spots != null) push("rentalsca-parking-spots", spots, "Parking spots");
  const price = priceOf(input.rentCents);
  if (price.text) push("rentalsca-rent", price.text, "Rent", `$${price.dollars?.toLocaleString("en-CA")}`);
  const sqft = toNum(f.sqft ?? null);
  if (sqft != null && sqft > 0) push("rentalsca-size", String(Math.round(sqft)), "Size (sq ft)");
  push("rentalsca-move-in", siteMoveIn(f.available_date ?? null, input.todayIso), "Available date");

  // Description. The masked phone box drops an extension, so it rides in the text.
  let description = input.description.trim();
  const phoneRaw = String(input.contactPhone ?? "").trim();
  const ext = /^(.*?)[\s,]*(?:ext|extension|x)\.?\s*(\d+)\s*$/i.exec(phoneRaw);
  const phone = ext ? ext[1].trim() : phoneRaw;
  if (ext && description && !description.includes(`ext ${ext[2]}`)) {
    description = `${description}\n\nCall ${phone} ext ${ext[2]} to book a viewing.`;
  }
  push("rentalsca-description", description, "Description");

  // Amenities: only the ones to tick.
  const laundry = siteLaundry(f.laundry ?? null);
  tick(f.air_conditioning === true, "rentalsca-am-ac", "Air conditioning");
  tick(f.balcony === true, "rentalsca-am-balcony", "Balcony");
  tick(f.furnished === true, "rentalsca-am-furnished", "Furnished (feature)");
  tick(laundry.inUnit, "rentalsca-am-ensuite-laundry", "Ensuite laundry");
  tick(has(f.amenities, "dishwasher"), "rentalsca-am-dishwasher", "Dishwasher");
  tick(has(f.appliances, "fridge"), "rentalsca-am-fridge", "Fridge");
  tick(has(f.appliances, "stove"), "rentalsca-am-stove", "Stove");
  tick(has(f.appliances, "microwave"), "rentalsca-am-microwave", "Microwave");
  tick(has(f.appliances, "washer"), "rentalsca-am-washer", "Washer");
  tick(has(f.appliances, "dryer"), "rentalsca-am-dryer", "Dryer");
  tick(has(f.amenities, "walk_in_closet"), "rentalsca-am-walk-in-closet", "Walk-in closet");
  const floor = String(f.flooring ?? "").toLowerCase();
  if (FLOORING.has(floor)) push("rentalsca-am-flooring", floor, "Flooring", floor[0].toUpperCase() + floor.slice(1));
  const year = typeof f.renovated_year === "number" ? f.renovated_year : null;
  const nowYear = Number(input.todayIso.slice(0, 4));
  tick(year != null && Number.isInteger(year) && year <= nowYear && nowYear - year <= 2, "rentalsca-am-renovated", "Newly renovated");
  tick(laundry.inBuilding, "rentalsca-bm-laundry", "Laundry facilities");
  tick(petsAllowed, "rentalsca-bm-pet-friendly", "Pet friendly (building)");
  tick(parkingType === "garage", "rentalsca-bm-garage", "Parking - garage");
  tick(has(f.amenities, "gym"), "rentalsca-bm-gym", "Gym");
  tick(has(f.amenities, "elevator"), "rentalsca-bm-elevator", "Elevator");
  tick(has(f.amenities, "storage_locker"), "rentalsca-bm-storage", "Storage lockers");
  tick(has(f.amenities, "pool"), "rentalsca-bm-pool", "Swimming pool");
  tick(has(f.amenities, "rooftop_deck"), "rentalsca-bm-rooftop-deck", "Rooftop deck");
  tick(has(f.amenities, "party_room"), "rentalsca-bm-party-room", "Party room");
  tick(has(f.amenities, "bike_storage"), "rentalsca-bm-bike-room", "Bike room");

  // Lead contact: this field reverts on Rentals.ca, so it is always sent.
  const email = String(input.contactEmail ?? "").trim();
  if (email) push("rentalsca-contact-email", email, "Lead email");
  if (phone) push("rentalsca-contact-phone", phone, "Phone");

  return {
    v: 1,
    site: "rentals_ca",
    propertyId: input.propertyId,
    title: input.title.trim().slice(0, 100),
    priceDollars: price.dollars,
    address: addressRaw,
    street: streetLine(addressRaw),
    fields,
    photoUrls: photos(input.photoUrls),
  };
}

// ---- Zumper -----------------------------------------------------------------

/** Zumper's property-type select values: Apartment 4, Condo 1, Townhouse 2, House 13, Room 16. */
export function zumperPropertyType(unitType: string | null | undefined): string {
  switch ((unitType ?? "").toLowerCase()) {
    case "condo":
      return "1";
    case "townhouse":
      return "2";
    case "house":
    case "duplex-triplex":
      return "13";
    case "room":
      return "16";
    default:
      return "4";
  }
}

const ZUMPER_TYPE_WORD: Record<string, string> = { "1": "Condo", "2": "Townhouse", "4": "Apartment", "13": "Single Family Home", "16": "Room" };

// A numbered unit ("Unit 3", "Apt 12B", "#4"), or (S875h) a lettered one that
// ends its part of the address ("Unit B," or "Suite D" at the end). The
// lettered form needs a space and a comma or the end after it, so a street
// name ("Suites Rd", "Unit Ave") never reads as a unit.
const ZUMPER_UNIT_NUM = /\b(?:unit|apt|apartment|suite|ste|#)\s*\.?\s*([0-9]+[a-z]?)\b/i;
const ZUMPER_UNIT_LETTER = /(?:\b(?:unit|apt|apartment|suite|ste)\.?\s+|#\s*)([a-z][0-9]{0,3})(?=\s*(?:,|$))/i;

/** "Unit 3" -> "3", "Unit B" -> "B": the unit goes in Zumper's own Apt/Unit box. */
export function zumperUnit(address: string): string | null {
  const m = ZUMPER_UNIT_NUM.exec(address) ?? ZUMPER_UNIT_LETTER.exec(address);
  return m ? m[1].toUpperCase() : null;
}

/** The street search without the unit (a unit in the search jams Zumper's Address step). */
export function zumperStreetSearch(address: string): string {
  const numbered = /,?\s*(?:unit|apt|apartment|suite|ste|#)\s*\.?\s*[0-9]+[a-z]?\b/i;
  const lettered = /,?\s*(?:\b(?:unit|apt|apartment|suite|ste)\.?\s+|#\s*)[a-z][0-9]{0,3}(?=\s*(?:,|$))/i;
  return address
    .replace(numbered.test(address) ? numbered : lettered, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,/g, ",")
    .trim();
}

/** The kit the helper fills into Zumper's create-property wizard, page by page. */
export function buildZumperHelperKit(input: SiteHelperKitInput): SiteHelperKit {
  const f = input.features ?? {};
  const fields: SiteKitHelperField[] = [];
  const push = (id: string, value: string | null, label: string, answer?: string) => {
    if (value == null || value === "") return;
    fields.push({ id, value, label, answer: answer ?? value });
  };
  const tick = (on: boolean, id: string, label: string) => {
    if (on) push(id, "1", label, "Tick it");
  };

  const addressRaw = String(input.address ?? "").trim();
  if (addressRaw) {
    push("zumper-address", zumperStreetSearch(addressRaw), "Address");
    const unit = zumperUnit(addressRaw);
    if (unit) push("zumper-apt", unit, "Apt/Unit #");
  }
  const type = zumperPropertyType(input.unitType);
  push("zumper-property-type", type, "Property type", ZUMPER_TYPE_WORD[type]);

  const beds = toNum(input.beds);
  const baths = toNum(input.baths);
  if (beds != null) push("zumper-bedrooms", String(Math.max(0, Math.round(beds))), "Bedrooms");
  if (baths != null) {
    const full = Math.floor(baths);
    push("zumper-bathrooms", String(full), "Bathrooms");
    push("zumper-half-baths", baths - full >= 0.5 ? "1" : "0", "Half bathrooms");
  }
  const sqft = toNum(f.sqft ?? null);
  if (sqft != null && sqft > 0) push("zumper-sqft", String(Math.round(sqft)), "Square feet");
  push("zumper-description", input.description.trim(), "Description");

  const laundry = siteLaundry(f.laundry ?? null);
  tick(f.air_conditioning === true, "zumper-am-ac", "Air conditioning");
  tick(f.furnished === true, "zumper-am-furnished", "Furnished");
  tick(f.balcony === true, "zumper-am-balcony", "Balcony or deck");
  tick(laundry.inUnit, "zumper-am-inunit-laundry", "In-unit laundry");
  const sp = structuredParking(f);
  let garage = false;
  let assigned = false;
  if (sp) {
    if (sp.type === "garage" || sp.type === "underground") garage = true;
    else if (sp.type !== "none" && sp.type !== "street") assigned = true;
  } else {
    const t = String(f.parking ?? "").toLowerCase();
    if (/garage/.test(t)) garage = true;
    else if (t.trim()) assigned = true;
  }
  tick(assigned, "zumper-am-assigned-parking", "Assigned parking");
  tick(laundry.inBuilding, "zumper-bm-onsite-laundry", "On-site laundry");
  tick(f.on_site_management === true, "zumper-onsite-management", "On-site management");
  // Zumper guesses this box from the description; the robot keeps it off.
  push("zumper-am-wheelchair", "0", "Wheelchair accessible", "Leave it off");
  tick(garage, "zumper-bm-garage-parking", "Garage parking");

  const petsAllowed = f.pets_cats === true || f.pets_dogs === true || (f as { pet_friendly?: boolean | null }).pet_friendly === true;
  push("zumper-pets-allowed", petsAllowed ? "1" : "0", "Pets allowed", petsAllowed ? "Yes" : "No");
  if (petsAllowed) {
    tick(f.pets_cats !== false, "zumper-pets-cats", "Cats");
    tick(f.pets_dogs !== false, "zumper-pets-smalldogs", "Small dogs");
  }
  const lease = /month.?to.?month/i.test(String(f.lease_term ?? "")) ? "Month to month" : "1 year";
  push("zumper-lease-term", lease, "Lease term");
  push("zumper-move-in", siteMoveIn(f.available_date ?? null, input.todayIso), "Available on");
  const price = priceOf(input.rentCents);
  if (price.text) push("zumper-rent", price.text, "Monthly rent", `$${price.dollars?.toLocaleString("en-CA")}`);

  return {
    v: 1,
    site: "zumper",
    propertyId: input.propertyId,
    title: input.title.trim().slice(0, 100),
    priceDollars: price.dollars,
    address: addressRaw,
    street: streetLine(addressRaw),
    fields,
    photoUrls: photos(input.photoUrls),
  };
}

/** The builder for a site that has a helper fill, or null. */
export function buildSiteHelperKit(site: string, input: SiteHelperKitInput): SiteHelperKit | null {
  if (site === "rentals_ca") return buildRentalsHelperKit(input);
  if (site === "zumper") return buildZumperHelperKit(input);
  return null;
}

/** The site's name for the button. */
export function siteHelperName(site: SiteHelperSite): string {
  return site === "rentals_ca" ? "Rentals.ca" : "Zumper";
}

