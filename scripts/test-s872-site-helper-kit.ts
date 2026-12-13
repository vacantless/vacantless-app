// S872: Rentals.ca and Zumper helper kits. Run: npx tsx scripts/test-s872-site-helper-kit.ts
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  buildRentalsHelperKit,
  buildSiteHelperKit,
  buildZumperHelperKit,
  rentalsLeaseTerm,
  rentalsPropertyType,
  siteMoveIn,
  splitUnitFromAddress,
  zumperPropertyType,
  zumperStreetSearch,
  zumperUnit,
  type SiteHelperKitInput,
} from "../lib/site-helper-kit";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}
const val = (kit: { fields: { id: string; value: string }[] }, id: string) => kit.fields.find((f) => f.id === id)?.value;

const base: SiteHelperKitInput = {
  propertyId: "e6c8cbc5-b9fe-4ef8-86df-5248d7cc6d9a",
  address: "833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4",
  rentCents: 145000,
  beds: 2,
  baths: 1.5,
  title: "2 Bed 1.5 Bath Apartment",
  description: "Bright unit.\n\nBook a viewing: https://app.vacantless.com/r/x",
  features: {
    available_date: "2026-11-01",
    sqft: 850,
    laundry: "shared",
    air_conditioning: true,
    pets_cats: true,
    pets_dogs: false,
    heat_included: true,
    hydro_included: false,
    water_included: true,
    parking_type: "outdoor",
    parking_count: 1,
    lease_term: "1-year",
    appliances: ["fridge", "stove"],
    amenities: ["dishwasher"],
    flooring: "laminate",
  },
  unitType: "apartment",
  photoUrls: ["https://nvhvdyxpyogvadpjlvij.supabase.co/a.jpg", "http://bad", null],
  todayIso: "2026-12-07",
  contactEmail: "u-abc@in.vacantless.com",
  contactPhone: "519-915-8865 ext 103",
};

// Shared rules
ok("past move-in becomes today", siteMoveIn("2026-11-01", "2026-12-07") === "2026-12-07");
ok("future move-in kept", siteMoveIn("2027-01-01", "2026-12-07") === "2027-01-01");
ok("no move-in stays missing", siteMoveIn(null, "2026-12-07") === null);
ok("unit split from the middle", JSON.stringify(splitUnitFromAddress("50 Glenrose Ave, Unit 4, Toronto, ON")) === JSON.stringify({ address: "50 Glenrose Ave, Toronto, ON", unit: "4" }));
ok("unit split from the end", splitUnitFromAddress("251 Manitoba St Suite 124").unit === "124");

// Rentals.ca
ok("rentals type house for townhouse", rentalsPropertyType("townhouse") === "House");
ok("rentals type default apartment", rentalsPropertyType(null) === "Apartment");
ok("rentals lease monthly", rentalsLeaseTerm("month-to-month") === "monthly");
const r = buildRentalsHelperKit(base);
ok("rentals site", r.site === "rentals_ca" && r.v === 1);
ok("rentals address without unit", val(r, "rentalsca-address") === "833 Pillette Rd, Windsor, ON N8Y 3B4" && val(r, "rentalsca-unit") === "3");
ok("rentals street", r.street === "833 Pillette Rd");
ok("rentals rent plain number", val(r, "rentalsca-rent") === "1450" && r.priceDollars === 1450);
ok("rentals half bath kept", val(r, "rentalsca-baths") === "1.5");
ok("rentals move-in not past", val(r, "rentalsca-move-in") === "2026-12-07");
ok("rentals utilities ticked, no Not Included", val(r, "rentalsca-util-heat") === "1" && val(r, "rentalsca-util-water") === "1" && !val(r, "rentalsca-util-hydro") && !val(r, "rentalsca-util-none"));
ok("rentals pets yes", val(r, "rentalsca-pets") === "1" && val(r, "rentalsca-bm-pet-friendly") === "1");
ok("rentals parking outdoor, 1 spot, included", val(r, "rentalsca-parking-type") === "outdoor" && val(r, "rentalsca-parking-spots") === "1" && val(r, "rentalsca-parking-included") === "1");
ok("rentals amenities", val(r, "rentalsca-am-ac") === "1" && val(r, "rentalsca-am-fridge") === "1" && val(r, "rentalsca-am-dishwasher") === "1" && val(r, "rentalsca-am-flooring") === "laminate" && val(r, "rentalsca-bm-laundry") === "1");
ok("rentals contact email and bare phone", val(r, "rentalsca-contact-email") === "u-abc@in.vacantless.com" && val(r, "rentalsca-contact-phone") === "519-915-8865");
ok("rentals extension in the description", (val(r, "rentalsca-description") ?? "").includes("Call 519-915-8865 ext 103 to book a viewing.") && (val(r, "rentalsca-description") ?? "").includes("app.vacantless.com/r/x"));
ok("rentals only https photos", r.photoUrls.length === 1);
const rNone = buildRentalsHelperKit({ ...base, features: { heat_included: false, hydro_included: false, water_included: false } });
ok("rentals Not Included only when all three are extra", val(rNone, "rentalsca-util-none") === "1");
const rUnknown = buildRentalsHelperKit({ ...base, features: {} });
ok("rentals unknown utilities send nothing", !rUnknown.fields.some((f) => f.id.startsWith("rentalsca-util-")));
const rFee = buildRentalsHelperKit({ ...base, features: { ...base.features, parking_fee_cents: 5000 } });
ok("rentals parking fee means not included", val(rFee, "rentalsca-parking-included") === "0");

// Zumper
ok("zumper type values", zumperPropertyType("condo") === "1" && zumperPropertyType("house") === "13" && zumperPropertyType("basement-apartment") === "4");
ok("zumper unit token", zumperUnit("833 Pillette Rd, Unit 3, Windsor") === "3");
ok("zumper street search drops the unit", zumperStreetSearch("833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4") === "833 Pillette Rd, Windsor, ON N8Y 3B4");
// S875h: lettered units (50 Glenrose Ave, Unit B; 1551 Assumption St, Unit D).
ok("zumper lettered unit", zumperUnit("50 Glenrose Ave, Unit B, Toronto, ON") === "B");
ok("zumper lettered unit at the end", zumperUnit("1551 Assumption St Suite D") === "D");
ok("zumper street search drops a lettered unit", zumperStreetSearch("50 Glenrose Ave, Unit B, Toronto, ON") === "50 Glenrose Ave, Toronto, ON");
ok("zumper street search drops a lettered unit at the end", zumperStreetSearch("1551 Assumption St, Unit D") === "1551 Assumption St");
ok("zumper: a numbered unit still wins", zumperUnit("833 Pillette Rd, Unit 36, Windsor, ON N8Y 3B4") === "36" && zumperUnit("12 King St, Apt 4B, Toronto") === "4B");
ok("zumper: a street name is not a unit", zumperUnit("12 Suites Rd, Windsor, ON") === null && zumperUnit("40 Unit Ave, Toronto, ON") === null && zumperUnit("9 Apartment Row, Windsor, ON N8Y 3B4") === null);
ok("zumper: a street name stays in the search", zumperStreetSearch("12 Suites Rd, Windsor, ON") === "12 Suites Rd, Windsor, ON" && zumperStreetSearch("40 Unit Ave, Toronto, ON") === "40 Unit Ave, Toronto, ON");
ok("zumper: no unit, no change", zumperUnit("401 Sunset Ave, Windsor, ON N9B 3P4") === null && zumperStreetSearch("401 Sunset Ave, Windsor, ON N9B 3P4") === "401 Sunset Ave, Windsor, ON N9B 3P4");
const z = buildZumperHelperKit(base);
ok("zumper site", z.site === "zumper");
ok("zumper baths split", val(z, "zumper-bathrooms") === "1" && val(z, "zumper-half-baths") === "1");
ok("zumper rent plain", val(z, "zumper-rent") === "1450");
ok("zumper wheelchair kept off", val(z, "zumper-am-wheelchair") === "0");
ok("zumper parking assigned", val(z, "zumper-am-assigned-parking") === "1" && !val(z, "zumper-bm-garage-parking"));
ok("zumper pets: cats yes, dogs no", val(z, "zumper-pets-allowed") === "1" && val(z, "zumper-pets-cats") === "1" && !val(z, "zumper-pets-smalldogs"));
ok("zumper lease", val(z, "zumper-lease-term") === "1 year");
ok("zumper description keeps the booking link", (val(z, "zumper-description") ?? "").includes("app.vacantless.com/r/x"));
ok("zumper no contact fields", !z.fields.some((f) => /contact/.test(f.id)));
ok("dispatcher", buildSiteHelperKit("viewit", base) === null && buildSiteHelperKit("zumper", base)?.site === "zumper");

// The app wires it, and only for accounts without robot posting.
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("page builds the kits from the copy kits", page.includes("kit.helperKit = buildSiteHelperKit(kit.key"));
const row = readFileSync("app/dashboard/properties/[id]/site-kit-row.tsx", "utf8");
ok("row sends site_fill only on a click", row.includes('type: "site_fill", kit: kit.helperKit'));
ok("row needs helper 1.4.0", row.includes("SITE_HELPER_MIN_VERSION"));
ok("row warns when Rentals.ca utilities are unanswered", row.includes('f.id.startsWith("rentalsca-util-")'));
const wiz = readFileSync("lib/onboarding-wizard.ts", "utf8");
ok("getting started no longer promises robot posting", !wiz.includes("Set Live posts each rental on every connected site") && wiz.includes("HELPER_FILL_SITES"));

// Every id is one the helper knows, and the helper accepts the kit. The helper
// repo sits beside this one on Noam's Mac only; CI checks out the app alone.
const ext = path.resolve("../vacantless-extension");
if (existsSync(path.join(ext, "rentals-logic.js")) && existsSync(path.join(ext, "zumper-logic.js"))) {
  const req = createRequire(import.meta.url);
  (globalThis as Record<string, unknown>).VACANTLESS_SITES = req(path.join(ext, "sites-logic.js"));
  const R = req(path.join(ext, "rentals-logic.js"));
  const Z = req(path.join(ext, "zumper-logic.js"));
  const unknownR = r.fields.filter((f) => !(f.id in R.FIELDS)).map((f) => f.id);
  const unknownZ = z.fields.filter((f) => !(f.id in Z.FIELDS)).map((f) => f.id);
  ok(`rentals ids known to the helper (${unknownR.join(",")})`, unknownR.length === 0);
  ok(`zumper ids known to the helper (${unknownZ.join(",")})`, unknownZ.length === 0);
  const cr = R.cleanRentalsKit(r);
  ok("helper accepts the Rentals.ca kit with every field", !!cr && cr.fields.length === r.fields.length && cr.photoUrls.length === 1);
  const cz = (Z.cleanZumperKit ?? ((k: unknown) => null))(z);
  ok("helper accepts the Zumper kit with every field", !!cz && cz.fields.length === z.fields.length);
} else {
  console.log("(helper repo not beside the app: id checks skipped)");
}

console.log(`s872 site helper kit: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
