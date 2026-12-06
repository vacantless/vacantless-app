// S868h: "Fill Kijiji for me". The kit's values (ported from the robot's
// compose step) and the pure parts of the link capture saver.
// Run: npx tsx scripts/test-s868h-kijiji-concierge.ts
import { readFileSync } from "node:fs";
import {
  KIJIJI_HELPER_MIN_VERSION,
  KIJIJI_HELPER_NOTE,
  KIJIJI_HELPER_POST_URL,
  buildKijijiHelperKit,
  cleanKijijiCaptures,
  kijijiAdIdFromUrl,
  kijijiAgreementValue,
  kijijiCaptureAction,
  kijijiCityToken,
  kijijiCleanAdUrl,
  kijijiCopyDetails,
  kijijiForRentByValue,
  kijijiLaundryBoxes,
  kijijiLocationQueries,
  kijijiMoveInDate,
  kijijiParkingSpots,
  kijijiPrice,
  kijijiSmokingValue,
  kijijiUnitTypeValue,
  type KijijiKitInput,
} from "../lib/kijiji-helper-kit";
import { cleanCapturedAds } from "../lib/marketplace-helper";
import { isKijijiListingUrl } from "../lib/listing-distribution";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.error(`FAIL: ${name}${extra !== undefined ? ` ${JSON.stringify(extra)}` : ""}`);
  }
}

const PROP = "11111111-2222-4333-8444-555555555555";

// ---- 1. Value rules (same answers as the robot's compose) ------------------
ok("price formats with $ and comma", kijijiPrice(185000) === "$1,850");
ok("no rent, no price", kijijiPrice(0) === null && kijijiPrice(null) === null);
ok("future move-in is dd/mm/yyyy", kijijiMoveInDate("2026-12-20", "2026-12-06") === "20/12/2026");
ok("past move-in becomes today", kijijiMoveInDate("2026-09-01", "2026-12-06") === "06/12/2026");
ok("no move-in becomes today", kijijiMoveInDate(null, "2026-12-06") === "06/12/2026");
ok("smoking: non_smoking is 0", kijijiSmokingValue("non_smoking") === "0");
ok("smoking: permitted is 1", kijijiSmokingValue("smoking_permitted") === "1");
ok("smoking: outdoors is 2", kijijiSmokingValue("Outdoors only") === "2");
ok("lease: month to month", kijijiAgreementValue("month_to_month") === "month-to-month");
ok("lease: fixed terms are one-year", kijijiAgreementValue("2_year") === "one-year" && kijijiAgreementValue(null) === "one-year");
ok("for rent by: professional", kijijiForRentByValue("professional") === "reprofessional");
ok("for rent by: default owner", kijijiForRentByValue(null) === "ownr");
ok("unit type passes canonical", kijijiUnitTypeValue("basement-apartment") === "basement-apartment");
ok("unit type defaults to apartment", kijijiUnitTypeValue("castle") === "apartment");
ok("laundry in suite", kijijiLaundryBoxes("in_suite").inUnit && !kijijiLaundryBoxes("in_suite").inBuilding);
ok("laundry shared is in building", kijijiLaundryBoxes("shared").inBuilding);
ok("laundry none ticks nothing", !kijijiLaundryBoxes("none").inUnit && !kijijiLaundryBoxes("none").inBuilding);
ok("parking structured count", kijijiParkingSpots({ parking_type: "garage", parking_count: 2 }) === "2");
ok("parking count caps at 3", kijijiParkingSpots({ parking_type: "outdoor", parking_count: 5 }) === "3");
ok("street parking is 0", kijijiParkingSpots({ parking_type: "street", parking_count: 1 }) === "0");
ok("parking from text", kijijiParkingSpots({ parking: "1 covered carport" }) === "1");
ok("parking unknown is 0", kijijiParkingSpots({ parking: "driveway" }) === "0");
ok("city from address", kijijiCityToken("50 Glenrose Ave, Toronto, ON M4T 1K4") === "Toronto");
ok(
  "location: postal, then no unit, then as given",
  JSON.stringify(kijijiLocationQueries("50 Glenrose Ave, Unit B, Toronto, ON M4T1K4")) ===
    JSON.stringify(["M4T 1K4", "50 Glenrose Ave, Toronto, ON M4T1K4", "50 Glenrose Ave, Unit B, Toronto, ON M4T1K4"]),
  kijijiLocationQueries("50 Glenrose Ave, Unit B, Toronto, ON M4T1K4"),
);

// ---- 2. The kit ------------------------------------------------------------
const base: KijijiKitInput = {
  propertyId: PROP,
  address: "833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4",
  rentCents: 145000,
  beds: 2,
  baths: "1.0",
  title: "2 Bed 1 Bath Apartment for rent at 833 Pillette Rd, Windsor, a long title that runs on",
  description: "Bright unit.\nBook a viewing: https://app.vacantless.com/r/x?p=1",
  features: {
    available_date: "2027-01-01",
    sqft: 850,
    laundry: "in_building",
    heat_included: true,
    water_included: true,
    hydro_included: false,
    pets_cats: true,
    lease_term: "1_year",
    smoking: "non_smoking",
    parking_type: "outdoor",
    parking_count: 1,
    amenities: ["elevator", "wheelchair_accessible"],
    appliances: ["fridge", "stove"],
    furnished: false,
    ac_type: "central",
  },
  unitType: "apartment",
  forRentBy: "owner",
  virtualTourUrl: "https://youtu.be/abc123",
  photoUrls: ["https://x.supabase.co/a.jpg", null, "http://insecure/b.jpg", ...Array.from({ length: 12 }, (_, i) => `https://x.supabase.co/${i}.jpg`)],
  publicUrl: "https://app.vacantless.com/r/x",
  todayIso: "2026-12-06",
};
const kit = buildKijijiHelperKit(base);
const val = (id: string) => kit.fields.find((f) => f.id === id)?.value;
const ans = (id: string) => kit.fields.find((f) => f.id === id)?.answer;
ok("kit is v1 kijiji", kit.v === 1 && kit.site === "kijiji" && kit.propertyId === PROP);
ok("kit opens Long Term Rentals", kit.postUrl === KIJIJI_HELPER_POST_URL && /categoryId=37/.test(kit.postUrl));
ok("title fits 64", kit.title.length <= 64 && val("kijiji-title") === kit.title);
ok("price value", val("kijiji-price") === "$1,450" && kit.priceDollars === 1450);
ok("description carries the link", (val("kijiji-description") ?? "").includes("app.vacantless.com/r/x"));
ok("beds and baths", val("kijiji-bedrooms") === "2" && val("kijiji-bathrooms") === "1");
ok("move-in", val("kijiji-movein") === "01/01/2027");
ok("radios", val("kijiji-unittype") === "apartment" && val("kijiji-forrentby") === "ownr" && val("kijiji-agreementtype") === "one-year");
ok("pets yes from cats", val("kijiji-pets") === "1" && ans("kijiji-pets") === "Yes");
ok("ac yes from central", val("kijiji-ac") === "1");
ok("accessibility yes", val("kijiji-accessibility") === "1");
ok("furnished no", val("kijiji-furnished") === "0" && ans("kijiji-furnished") === "No");
ok("parking 1", val("kijiji-parking") === "1");
ok("size", val("kijiji-size") === "850");
ok("boxes ticked", ["kijiji-heat", "kijiji-water", "kijiji-laundry-inbuilding", "kijiji-elevator", "kijiji-fridge"].every((id) => val(id) === "1"));
ok("boxes left alone", ["kijiji-hydro", "kijiji-laundry-inunit", "kijiji-balcony", "kijiji-gym"].every((id) => val(id) === undefined));
ok("youtube tour and walkthrough", val("kijiji-virtual-tour") === "https://youtu.be/abc123" && val("kijiji-video-walkthrough") === "1");
ok("never a funnel or paid field", !kit.fields.some((f) => /onlineapplication|videochat|rentdeferral|topad|highlight|urgent/i.test(f.id)));
ok("photos: https only, 10 at most", kit.photoUrls.length === 10 && kit.photoUrls.every((u) => u.startsWith("https://")));
ok("location queries start with the postal", kit.location.queries[0] === "N8Y 3B4" && kit.location.city === "Windsor" && kit.location.postal === "N8Y 3B4");
ok("every field has a label and an answer", kit.fields.every((f) => f.label && f.answer));
const sparse = buildKijijiHelperKit({ ...base, rentCents: null, beds: null, baths: null, features: {}, virtualTourUrl: null, address: "" });
ok("sparse kit: no price, no beds", sparse.priceDollars === null && !sparse.fields.some((f) => f.id === "kijiji-price" || f.id === "kijiji-bedrooms"));
ok("sparse kit: required radios still answered", ["kijiji-unittype", "kijiji-forrentby", "kijiji-agreementtype", "kijiji-furnished", "kijiji-pets", "kijiji-ac", "kijiji-smoking", "kijiji-accessibility", "kijiji-parking", "kijiji-movein"].every((id) => sparse.fields.some((f) => f.id === id)));
ok("sparse kit: no location", sparse.location.queries.length === 0);
const details = kijijiCopyDetails(kit);
ok("copy details skip title and description", !details.some((d) => d.label === "Ad title" || d.label === "Description"));
ok("copy details end with the location", details[details.length - 1].label === "Location" && details[details.length - 1].value === "N8Y 3B4");
ok("copy details in words", details.some((d) => d.label === "For rent by" && d.value === "Owner"));
ok("kit is plain JSON (postMessage safe)", JSON.stringify(JSON.parse(JSON.stringify(kit))) === JSON.stringify(kit));

// ---- 3. Link capture: the saver's pure parts --------------------------------
const AD = "https://www.kijiji.ca/v-apartments-condos/windsor-area-on/2-bed-pillette/1744721877";
ok("ad id from path", kijijiAdIdFromUrl(AD) === "1744721877");
ok("ad id from adId", kijijiAdIdFromUrl("https://www.kijiji.ca/v-view-details.html?adId=1744721877") === "1744721877");
ok("ad id: none on a search page", kijijiAdIdFromUrl("https://www.kijiji.ca/b-apartments-condos/windsor/k0c37l1700220") === null);
ok("clean url drops the query", kijijiCleanAdUrl(AD + "?siteLocale=en_CA#x") === AD);
ok("clean url refuses view-details", kijijiCleanAdUrl("https://www.kijiji.ca/v-view-details.html?adId=1744721877") === null);
ok("clean url refuses another host", kijijiCleanAdUrl("https://www.kijiji.ca.evil.com/v-a/b/1744721877") === null);
ok("clean url passes the live-link check", isKijijiListingUrl(kijijiCleanAdUrl(AD)));
const caps = cleanKijijiCaptures([
  { site: "kijiji", itemId: "1744721877", url: AD + "?x=1", propertyId: PROP, at: 1 },
  { site: "kijiji", itemId: "1744721877", url: AD, propertyId: PROP },
  { itemId: "1744721877", url: AD, propertyId: PROP },
  { site: "kijiji", itemId: "999999999", url: AD, propertyId: PROP },
  { site: "kijiji", itemId: "1744721878", url: "https://www.kijiji.ca/v-a/b/1744721878", propertyId: "not-a-uuid" },
  { site: "kijiji", itemId: "1744721879", url: "https://evil.example/v-a/b/1744721879", propertyId: PROP },
  null,
]);
ok("captures: one clean kijiji item", caps.length === 1 && caps[0].adId === "1744721877" && caps[0].url === AD, caps);
ok("captures: not an array", cleanKijijiCaptures("x").length === 0);
ok("saver skips an ad already saved", kijijiCaptureAction("1744721877", [{ url: AD }]) === "skip");
ok("saver inserts a new ad", kijijiCaptureAction("1744721877", [{ url: "https://www.kijiji.ca/v-a/b/1700000000" }, { url: null }]) === "insert");
ok("note says the landlord posted it", KIJIJI_HELPER_NOTE === "Posted by you with the helper.");
ok("Marketplace capture ignores Kijiji items", cleanCapturedAds([{ site: "kijiji", itemId: "1744721877", propertyId: PROP }]).length === 0);
ok("Marketplace capture keeps untagged items", cleanCapturedAds([{ itemId: "1744721877", propertyId: PROP }]).length === 1);
ok("helper min version", KIJIJI_HELPER_MIN_VERSION === "1.3.0");

// ---- 4. Wiring: robot accounts never get the kit, the sync asks by site ----
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("page builds the kit only without the Posting add-on", /kijijiCopy && !robotPostingAccess\.allowed/.test(page));
const sync = readFileSync("components/marketplace-helper-sync.tsx", "utf8");
ok("sync asks for Kijiji by site", sync.includes(`post({ type: "get_captured", site: "kijiji" })`));
ok("sync forgets Kijiji by site", sync.includes(`post({ type: "captured_saved", site: "kijiji", itemIds: done })`));
const pe = readFileSync("app/dashboard/properties/[id]/publish-everywhere.tsx", "utf8");
ok("publish row passes no kit with the add-on", pe.includes("kijijiKit={robotPostingAllowed ? null : kijijiKit}"));
const row = readFileSync("app/dashboard/properties/[id]/kijiji-row.tsx", "utf8");
ok("row copy has no em dash", !row.includes("—"));
ok("row sends a site_fill", row.includes(`type: "site_fill"`));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
