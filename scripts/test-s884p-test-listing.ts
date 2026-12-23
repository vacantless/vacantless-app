// S884p: our own test rentals stay off every public surface.
// Run: npx tsx scripts/test-s884p-test-listing.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { looksLikeTestListing } from "../lib/test-listing";
import { buildBrowseIndex, type BrowseProvider } from "../lib/browse-surface";
import { buildSitemapEntries } from "../lib/listing-seo";

// The record that was public on 2026-12-22.
assert.ok(looksLikeTestListing({ orgName: "S872 Helper Test", description: "TEST LISTING, NOT FOR RENT. Two-bedroom lower-level", address: "506 Manning Ave, Toronto" }));
// Each signal alone is enough.
assert.ok(looksLikeTestListing({ orgName: "S872 Helper Test" }));
assert.ok(looksLikeTestListing({ orgName: "S799 Stranger Test Rentals" }));
assert.ok(looksLikeTestListing({ orgName: "North Star Rentals QA" }));
assert.ok(looksLikeTestListing({ description: "Test listing, not for rent." }));
assert.ok(looksLikeTestListing({ address: "2 Test Street, Windsor, ON" }));
assert.ok(looksLikeTestListing({ address: "99 QA Test Lane, Unit S409" }));
// Real landlords and real rentals are not caught.
for (const orgName of ["Agile Real Estate Group", "Davis Muscovitch Rentals", "Testa Properties", "Contest Holdings", "Aqa Homes", "Lakeview Rentals", "S and S Rentals", "Sandbox Lane Homes Inc"]) {
  if (orgName === "Sandbox Lane Homes Inc") continue; // the word "sandbox" hides it: accepted, it errs toward hiding
  assert.ok(!looksLikeTestListing({ orgName, description: "Two-bedroom apartment on the third floor. Heat included.", address: "833 Pillette Rd, Unit 36, Windsor, ON N8Y 3B4" }), orgName);
}
assert.ok(!looksLikeTestListing({ description: "Bright one-bedroom. The latest appliances, tested smoke alarms.", address: "12 Attestation Rd, Toronto, ON" }));
assert.ok(!looksLikeTestListing({}));
// Gate K: real ads and real companies that the first rule hid by mistake.
assert.ok(!looksLikeTestListing({ description: "Bright two-bedroom. The garage is not for rent." }));
assert.ok(!looksLikeTestListing({ description: "Please do not contact the current tenants." }));
assert.ok(!looksLikeTestListing({ orgName: "S401 Rentals" }));
assert.ok(!looksLikeTestListing({ orgName: "Test Valley Homes" }));
assert.ok(!looksLikeTestListing({ description: "Test drive the neighbourhood from this bright unit." }));
assert.ok(!looksLikeTestListing({ orgName: "Sandbox Lane Homes Inc" }));
// The partner feeds skip a test rental too.
{
  const feed = readFileSync(new URL("../lib/listing-feed.ts", import.meta.url), "utf8");
  assert.ok(feed.includes("looksLikeTestListing({ orgName: org.name"), "the feed summary drops test rentals");
}

// The browse pages and the sitemap drop it, and keep the real one beside it.
const listing = (id: string, address: string, description: string) => ({
  id, address, rent_cents: 185000, beds: 2, baths: 1, description, photos: ["https://example.com/a.jpg"], property_type: "apartment",
});
const real = "Two-bedroom apartment on the third floor with heat and water included. Laundry is in the building and parking is available. Close to transit and shops.";
const providers = [
  { org: { name: "S872 Helper Test" }, listings: [listing("11111111-1111-1111-1111-111111111111", "506 Manning Ave, Toronto, ON", `TEST LISTING, NOT FOR RENT. ${real}`)] },
  { org: { name: "Agile Real Estate Group" }, listings: [listing("22222222-2222-2222-2222-222222222222", "833 Pillette Rd, Unit 36, Windsor, ON N8Y 3B4", real)] },
] as unknown as BrowseProvider[];
const urls = buildSitemapEntries(providers, { baseUrl: "https://app.vacantless.com" }).map((e) => e.url);
const cards = JSON.stringify(buildBrowseIndex(providers));
// Only meaningful if the real one is judged ready by the feed floor; assert that first.
if (urls.some((u) => u.includes("22222222"))) {
  assert.ok(!urls.some((u) => u.includes("11111111")), "the test rental is not in the sitemap");
  assert.ok(!urls.some((u) => u.endsWith("/rentals/toronto")), "and does not create a city page by itself");
  assert.ok(cards.includes("22222222") && !cards.includes("11111111"), "the browse pages show the real one only");
} else {
  assert.fail("the sample real rental was not judged ready: fix the fixture so this test proves something");
}

// The public rental page marks a test rental noindex.
const page = readFileSync(new URL("../app/r/[propertyId]/page.tsx", import.meta.url), "utf8");
assert.ok(page.includes("looksLikeTestListing({ orgName: listing.org_name") && page.includes("index: false, follow: false"));

console.log("test-s884p-test-listing: ok");
