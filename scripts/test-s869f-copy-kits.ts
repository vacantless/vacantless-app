// S869f: copy kits for the sites a landlord posts on themselves
// (lib/site-copy-kits). Kit fields per site, the limits, the booking link's
// tag or tracked id, where an ad link saves, and no em dash anywhere.
// Run: npx tsx scripts/test-s869f-copy-kits.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SITE_KIT_KEYS,
  SITE_KIT_SITES,
  buildSiteCopyKit,
  buildSiteCopyKits,
  fitSiteDescription,
  siteKitBookingLink,
  siteKitLiveUrl,
  siteKitSite,
  siteKitSourceLabel,
  siteKitUtmLink,
  type SiteCopyKitInput,
  type SiteKitPost,
  type SiteKitSite,
} from "../lib/site-copy-kits";
import { PORTAL_KEYS, validateListingPost } from "../lib/listing-distribution";
import { normalizeLeadUtmSource, leadFallbackAttributionFromSignals } from "../lib/lead-attribution";
import { resolveLeadSource } from "../lib/lead-detail";

// Built from character codes so this file holds no dash of its own.
const EN = String.fromCharCode(0x2013);
const EM = String.fromCharCode(0x2014);
const DASH = new RegExp(`[${EN}${EM}]`);

let passed = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  passed += 1;
};
const eq = <T,>(a: T, b: T, msg: string) => {
  assert.deepEqual(a, b, msg);
  passed += 1;
};

const PUBLIC_URL = "https://app.vacantless.com/r/prop-1";
const base: SiteCopyKitInput = {
  propertyId: "prop-1",
  businessName: "Maple Door Rentals",
  address: "506 Manning Avenue unit - main",
  rentCents: 145000,
  beds: 2,
  baths: 1,
  description:
    "Bright main-floor two bedroom on a quiet street. New kitchen, big windows and a shared yard. Steps to the streetcar.",
  features: {
    available_date: "2027-02-01",
    sqft: 850,
    laundry: "in_suite",
    air_conditioning: true,
    heat_included: true,
    water_included: true,
    pets_cats: true,
  },
  publicUrl: PUBLIC_URL,
  posts: [],
  trackedLinks: true,
  photoCount: 8,
  now: new Date("2026-12-06T12:00:00Z"),
};
const site = (key: string) => siteKitSite(key) as SiteKitSite;
const field = (kit: { fields: { id: string; value: string }[] }, id: string) =>
  kit.fields.find((f) => f.id === id)?.value ?? null;

// ---- the registry ----------------------------------------------------------
eq(
  [...SITE_KIT_KEYS],
  ["rentals_ca", "zumper", "viewit", "craigslist", "places4students", "facebook_groups"],
  "the six sites, in list order",
);
eq(SITE_KIT_SITES.map((s) => s.key), [...SITE_KIT_KEYS], "one registry row per key");
for (const s of SITE_KIT_SITES) {
  ok(/^https:\/\/[a-z0-9.-]+\.[a-z]+\//.test(s.openUrl), `${s.key}: the open link is an https address`);
  ok(s.openLabel.startsWith("Open "), `${s.key}: the open link says Open`);
  ok(s.titleMax >= 60 && s.titleMax <= 120, `${s.key}: a title limit is set`);
  ok(normalizeLeadUtmSource(s.utmSource) === s.utmSource, `${s.key}: the tag passes the renter page's utm check`);
  // The database check on listing_posts.portal (0222) is the PORTAL_KEYS list.
  if (s.portal) ok((PORTAL_KEYS as readonly string[]).includes(s.portal), `${s.key}: saves under a portal the database allows`);
  eq(s.portal === "other", Boolean(s.portalLabel), `${s.key}: a label only with portal "other"`);
  eq(s.portal === null, Boolean(s.copyOnlyNote), `${s.key}: a copy-only site says why`);
}
eq(site("craigslist").openUrl, "https://post.craigslist.org/c/tor", "Craigslist opens the Toronto post page");
eq(site("craigslist").titleMax, 70, "Craigslist titles stop at 70 characters");
eq(site("viewit").portal, "viewit", "Viewit saves under its own portal");
eq(site("rentals_ca").portal, "rentals_ca", "Rentals.ca saves under its own portal");
eq(site("zumper").portal, "zumper", "Zumper saves under its own portal");
eq([site("craigslist").portal, site("craigslist").portalLabel], ["other", "Craigslist"], "Craigslist saves as other, named");
eq(
  [site("places4students").portal, site("places4students").portalLabel],
  ["other", "Places4Students"],
  "Places4Students saves as other, named",
);
eq(site("facebook_groups").portal, null, "Facebook groups are copy only");
eq(site("craigslist").costLine, null, "no cost line where the cost is not certain (Craigslist)");
eq(site("places4students").costLine, null, "no cost line where the cost is not certain (Places4Students)");
ok(/^Free: up to \d+ listings per account\.$/.test(site("rentals_ca").costLine ?? ""), "Rentals.ca cost line is the shared one");
ok(/^Free: up to \d+ listings per account\.$/.test(site("zumper").costLine ?? ""), "Zumper cost line is the shared one");
ok((site("facebook_groups").costLine ?? "").startsWith("Free."), "Facebook groups are free");
eq(SITE_KIT_SITES.filter((s) => s.inSiteList).map((s) => s.key), ["rentals_ca", "zumper"], "only Rentals.ca and Zumper sit in existing rows");

// ---- the booking link ------------------------------------------------------
eq(siteKitUtmLink(PUBLIC_URL, "craigslist"), `${PUBLIC_URL}?utm_source=craigslist`, "tag added with ?");
eq(siteKitUtmLink(`${PUBLIC_URL}?x=1`, "viewit"), `${PUBLIC_URL}?x=1&utm_source=viewit`, "tag added with & after a query");
eq(siteKitUtmLink("", "viewit"), "", "no rental page, no link");
for (const s of SITE_KIT_SITES) {
  eq(
    siteKitBookingLink(s, { publicUrl: PUBLIC_URL, posts: [], trackedLinks: true }),
    `${PUBLIC_URL}?utm_source=${s.utmSource}`,
    `${s.key}: no saved row, so the link carries utm_source`,
  );
}
const posts: SiteKitPost[] = [
  { id: "v-old", portal: "viewit", status: "draft", created_at: "2026-11-01T00:00:00Z" },
  { id: "v-live", portal: "viewit", status: "live", url: "https://www.viewit.ca/123456", created_at: "2026-10-01T00:00:00Z" },
  { id: "v-gone", portal: "viewit", status: "removed", created_at: "2026-12-01T00:00:00Z" },
  { id: "o-cl", portal: "other", label: "craigslist", status: "live", url: "https://toronto.craigslist.org/tor/apa/d/x/777.html", created_at: "2026-11-02T00:00:00Z" },
  { id: "o-else", portal: "other", label: "Roomies", status: "live", url: "https://roomies.ca/1", created_at: "2026-11-03T00:00:00Z" },
  { id: "z-gone", portal: "zumper", status: "removed", created_at: "2026-11-03T00:00:00Z" },
];
eq(siteKitBookingLink(site("viewit"), { publicUrl: PUBLIC_URL, posts, trackedLinks: true }), `${PUBLIC_URL}?p=v-live`, "a live row gives the tracked link");
eq(siteKitBookingLink(site("viewit"), { publicUrl: PUBLIC_URL, posts, trackedLinks: false }), `${PUBLIC_URL}?utm_source=viewit`, "tracked links off: the tag");
eq(siteKitBookingLink(site("craigslist"), { publicUrl: PUBLIC_URL, posts, trackedLinks: true }), `${PUBLIC_URL}?p=o-cl`, "other rows match by label, any case");
eq(siteKitBookingLink(site("places4students"), { publicUrl: PUBLIC_URL, posts, trackedLinks: true }), `${PUBLIC_URL}?utm_source=places4students`, "another site's other row is not used");
eq(siteKitBookingLink(site("zumper"), { publicUrl: PUBLIC_URL, posts, trackedLinks: true }), `${PUBLIC_URL}?utm_source=zumper`, "a removed row is not used");
eq(siteKitBookingLink(site("facebook_groups"), { publicUrl: PUBLIC_URL, posts, trackedLinks: true }), `${PUBLIC_URL}?utm_source=facebook_groups`, "a copy-only site always carries the tag");
eq(siteKitLiveUrl(site("viewit"), posts), "https://www.viewit.ca/123456", "the live ad link reads back");
eq(siteKitLiveUrl(site("places4students"), posts), null, "no live link for a site with none");
eq(siteKitLiveUrl(site("facebook_groups"), posts), null, "no live link for a copy-only site");

// ---- the kits --------------------------------------------------------------
const kits = buildSiteCopyKits(base);
eq(kits.map((k) => k.key), [...SITE_KIT_KEYS], "one kit per site");
for (const kit of kits) {
  const s = site(kit.key);
  const ids = kit.fields.map((f) => f.id);
  for (const id of ["title", "description", "rent", "beds", "baths", "address", "available", "size", "features", "utilities", "link"]) {
    ok(ids.includes(id), `${kit.key}: has the ${id} part`);
  }
  eq(ids.slice(0, 2), ["title", "description"], `${kit.key}: title then description lead`);
  ok(kit.fields.every((f) => f.value.trim().length > 0), `${kit.key}: no empty part`);
  ok((field(kit, "title") ?? "").length <= s.titleMax, `${kit.key}: title within ${s.titleMax}`);
  eq(field(kit, "rent"), "$1,450", `${kit.key}: rent in dollars`);
  eq(field(kit, "beds"), "2", `${kit.key}: beds`);
  eq(field(kit, "baths"), "1", `${kit.key}: baths`);
  eq(field(kit, "link"), `${PUBLIC_URL}?utm_source=${s.utmSource}`, `${kit.key}: the link part carries the tag`);
  const description = field(kit, "description") ?? "";
  ok(description.includes(`${PUBLIC_URL}?utm_source=${s.utmSource}`), `${kit.key}: the description carries the booking link`);
  ok(description.includes("$1,450/month"), `${kit.key}: the description states the rent`);
  ok(description.startsWith("Bright main-floor"), `${kit.key}: the landlord's own words lead`);
  if (s.descriptionMax) ok(description.length <= s.descriptionMax, `${kit.key}: description within the limit`);
  eq(kit.photosHref, "/dashboard/properties/prop-1/marketplace-photos", `${kit.key}: the shared photos download`);
  eq(kit.photoCount, 8, `${kit.key}: photo count`);
  eq(kit.save?.portal ?? null, s.portal, `${kit.key}: saves where the registry says`);
  eq(kit.liveUrl, null, `${kit.key}: not posted yet`);
  const all = [kit.label, kit.costLine ?? "", kit.openLabel, kit.copyOnlyNote ?? "", ...kit.fields.flatMap((f) => [f.label, f.value])].join("\n");
  ok(!DASH.test(all), `${kit.key}: no em dash or en dash`);
  ok(!/\d{5,}\s*cents|rent_cents/i.test(all), `${kit.key}: no raw cents`);
}
const byKey = Object.fromEntries(kits.map((k) => [k.key, k]));
eq(field(byKey.viewit, "address"), "506 Manning Avenue unit - main", "a listing site shows the whole address");
eq(field(byKey.craigslist, "address"), "506 Manning Avenue", "Craigslist shows the street, not the unit");
eq(field(byKey.facebook_groups, "address"), "506 Manning Avenue", "Facebook groups show the street, not the unit");
eq(field(byKey.viewit, "available"), "Feb 1, 2027", "the move-in date");
eq(field(byKey.viewit, "size"), "850 sq ft", "the size");
ok((field(byKey.viewit, "features") ?? "").includes("Air conditioning"), "features list the unit's own");
eq(field(byKey.viewit, "utilities"), "Heat & water included", "utilities from the unit's flags");
ok((field(byKey.craigslist, "description") ?? "").includes("2 beds"), "a classified ad repeats the basics in the text");
ok(!(field(byKey.rentals_ca, "description") ?? "").includes("2 beds"), "a listing site's text leaves the basics to its form");

// A long headline is cut to each site's limit at a word.
const long = buildSiteCopyKit(
  { ...base, description: "Bright spacious place.", address: "1234 Saint Clair Avenue West near Christie Pits and the Junction Triangle, Toronto" },
  "craigslist",
);
ok((field(long, "title") ?? "").length <= 70, "a long Craigslist title is cut to 70");
ok(!/[\s,.;:-]$/.test(field(long, "title") ?? ""), "the cut title ends clean");

// Thin rental: missing parts are left out, never blank or "null".
const thin = buildSiteCopyKit(
  { propertyId: "p2", address: "9 King St", publicUrl: "https://app.vacantless.com/r/p2", beds: 0, rentCents: null },
  "zumper",
);
eq(field(thin, "beds"), "Studio", "no bedrooms reads Studio");
eq(field(thin, "rent"), null, "no rent, no rent part");
eq(field(thin, "baths"), null, "no baths, no baths part");
eq(field(thin, "available"), "now", "no date reads now");
eq(thin.photosHref, null, "no photos, no photos link");
ok(thin.fields.every((f) => !/null|undefined|NaN/.test(f.value)), "nothing reads null");

// Saved rows: the tracked link rides the description, and the row reads posted.
const posted = buildSiteCopyKit({ ...base, posts }, "viewit");
eq(posted.liveUrl, "https://www.viewit.ca/123456", "a saved live link shows the site as posted");
ok((field(posted, "description") ?? "").includes(`${PUBLIC_URL}?p=v-live`), "the description carries the tracked link");
eq(field(posted, "link"), `${PUBLIC_URL}?p=v-live`, "the link part is the tracked link");

// An em dash typed by the landlord never reaches the ad.
const dashy = buildSiteCopyKit({ ...base, description: `Bright unit ${EM} close to transit ${EN} quiet.` }, "places4students");
ok(!DASH.test(dashy.fields.map((f) => f.value).join("\n")), "typed dashes become hyphens");

// ---- the description limit -------------------------------------------------
const link = `${PUBLIC_URL}?utm_source=facebook_groups`;
const body = `${"Lovely bright rooms with tall windows. ".repeat(40)}\n\nSee details and book a viewing:\n\n${link}\n\n- Maple Door Rentals`;
eq(fitSiteDescription(body, null, link), body, "no limit, no cut");
eq(fitSiteDescription(body, body.length, link), body, "at the limit, no cut");
const cut = fitSiteDescription(body, 400, link);
ok(cut.length <= 400, "cut to the limit");
ok(cut.includes(link), "the booking link survives the cut");
ok(cut.endsWith("- Maple Door Rentals"), "the sign-off survives the cut");
ok(cut.includes("..."), "the cut is marked");
ok(fitSiteDescription("word ".repeat(100), 50, "").length <= 50, "no link: a plain cut");

// ---- saving the ad link (the existing addListingPost check) ----------------
eq(validateListingPost({ portal: "other", status: "live", url: "https://toronto.craigslist.org/tor/apa/d/x/777.html" }), { ok: true }, "a Craigslist link saves under other");
eq(validateListingPost({ portal: "rentals_ca", status: "live", url: "https://rentals.ca/toronto/506-manning" }), { ok: true }, "a Rentals.ca link saves");
eq(validateListingPost({ portal: "zumper", status: "live", url: "https://www.zumper.com/address/506-manning" }), { ok: true }, "a Zumper link saves");
eq(validateListingPost({ portal: "viewit", status: "live", url: "https://www.viewit.ca/123456" }), { ok: true }, "a Viewit ad link saves");
eq(validateListingPost({ portal: "viewit", status: "live", url: "https://www.viewit.ca/" }).ok, false, "the Viewit home page is not an ad link");

// ---- how the renter reads on a lead ---------------------------------------
eq(siteKitSourceLabel("utm:craigslist"), "Craigslist", "Craigslist tag");
eq(siteKitSourceLabel("utm:places4students"), "Places4Students", "Places4Students tag");
eq(siteKitSourceLabel("utm:facebook_groups"), "Facebook groups", "Facebook groups tag");
eq(siteKitSourceLabel("utm:booking_link"), null, "another tag is not ours");
eq(siteKitSourceLabel(null), null, "no detail");
eq(leadFallbackAttributionFromSignals({ utmSource: "craigslist" }), { source: "website", sourceDetail: "utm:craigslist" }, "intake keeps the tag");
eq(resolveLeadSource({ source: "website", source_detail: "utm:craigslist" }), { label: "Craigslist", url: null }, "the lead reads Craigslist");
eq(leadFallbackAttributionFromSignals({ utmSource: "viewit" }).source, "Viewit.ca", "Viewit already has its own source");
eq(leadFallbackAttributionFromSignals({ utmSource: "facebook_groups" }).source, "website", "Facebook groups are not counted as Marketplace");

// ---- the screen and the wiring --------------------------------------------
const read = (rel: string) => readFileSync(path.join(__dirname, "..", rel), "utf8");
const row = read("app/dashboard/properties/[id]/site-kit-row.tsx");
ok(row.includes("addListingPost"), "the row saves through the existing action");
ok(row.includes('name="label"') && row.includes('name="portal"'), "the save form sends the portal and its label");
ok(row.includes("Copy kit"), "the row offers the copy kit");
const page = read("app/dashboard/properties/[id]/page.tsx");
// S875: built whenever the link is live, then kept to the retired robot site(s)
// (Rentals.ca) for an account with robot posting.
ok(/linkIsLive\s*\?\s*buildSiteCopyKits/.test(page) && page.includes(").filter((k) => !robotPostingAccess.allowed || ROBOT_RETIRED_CHANNELS.includes(k.key));"), "kits: every site without robot posting, Rentals.ca only with it");
for (const rel of ["lib/site-copy-kits.ts", "app/dashboard/properties/[id]/site-kit-row.tsx", "scripts/test-s869f-copy-kits.ts"]) {
  const src = read(rel);
  ok(!DASH.test(src), `${rel}: no em dash or en dash in the file`);
}
for (const rel of ["app/page.tsx", "components/pricing-sections.tsx", "components/home-feature-sections.tsx", "app/dashboard/billing/page.tsx", "lib/site-copy-kits.ts", "app/dashboard/properties/[id]/site-kit-row.tsx"]) {
  ok(!/up to 9 sites/i.test(read(rel)), `${rel}: no "up to 9 sites" line`);
}

console.log(`test-s869f-copy-kits: ${passed} passed`);
