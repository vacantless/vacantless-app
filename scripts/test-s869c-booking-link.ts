// S869c: the account's one permanent booking link (lib/booking-link).
// The link builder, the none / one / many rule, the ready reply and the
// source tag that rides the renter page's utm_source.
// Run: npx tsx scripts/test-s869c-booking-link.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BOOKING_LINK_ANDROID_STEPS,
  BOOKING_LINK_CARD_BUTTON,
  BOOKING_LINK_IPHONE_STEPS,
  BOOKING_LINK_LOAD_ERROR_TEXT,
  BOOKING_LINK_NONE_OPEN_TEXT,
  BOOKING_LINK_MESSENGER_STEPS,
  BOOKING_LINK_SHORTCUT,
  BOOKING_LINK_UTM,
  BOOKING_LINK_UTM_MARKETPLACE,
  bookingLinkBedsBaths,
  bookingLinkDisplaySource,
  bookingLinkGroupSource,
  bookingLinkLoadOutcome,
  bookingLinkFromParam,
  bookingLinkPath,
  bookingLinkRentLabel,
  bookingLinkRentalHref,
  bookingLinkReplyText,
  bookingLinkRoute,
  bookingLinkSourceLabel,
  bookingLinkUrl,
  bookingLinkUtmSource,
  buildBookingLinkCards,
  normalizeBookingLinkSlug,
  type BookingLinkListing,
} from "../lib/booking-link";
import { leadFallbackAttributionFromSignals, normalizeLeadUtmSource } from "../lib/lead-attribution";
import { resolveLeadSource } from "../lib/lead-detail";
import { FEED_KEY_LENGTH, feedKey, feedKeyFor, feedKeyMatches, feedPath } from "../lib/feed-key";
import { createHmac } from "node:crypto";
import { buildChannelReport, type LeadLite } from "../lib/reports";
import { renterSourcesForRental } from "../lib/renter-sources";
import { buildSiteCosts } from "../lib/channel-costs";

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
let n = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  n++;
};
const eq = <T>(a: T, b: T, msg: string) => {
  assert.deepEqual(a, b, msg);
  n++;
};

// --- slug -> link -------------------------------------------------------------
eq(normalizeBookingLinkSlug("agile"), "agile", "plain slug");
eq(normalizeBookingLinkSlug(" Agile-Real-Estate-x7k2 "), "agile-real-estate-x7k2", "trimmed and lowercased");
eq(normalizeBookingLinkSlug("a"), "a", "one letter");
eq(normalizeBookingLinkSlug(""), null, "empty");
eq(normalizeBookingLinkSlug("-agile"), null, "leading hyphen");
eq(normalizeBookingLinkSlug("agile-"), null, "trailing hyphen");
eq(normalizeBookingLinkSlug("agile/../x"), null, "path characters");
eq(normalizeBookingLinkSlug("agile.xml"), null, "dot");
eq(normalizeBookingLinkSlug("a b"), null, "space");
eq(normalizeBookingLinkSlug("%E0%A4%A"), null, "bad escape");
eq(normalizeBookingLinkSlug("x".repeat(65)), null, "too long");
eq(normalizeBookingLinkSlug(null), null, "null");
eq(bookingLinkPath("agile"), "/v/agile", "path");
eq(bookingLinkPath("no good"), null, "no path for a bad slug");
eq(bookingLinkUrl("https://app.vacantless.com", "agile"), "https://app.vacantless.com/v/agile", "url");
eq(bookingLinkUrl("https://app.vacantless.com//", "agile"), "https://app.vacantless.com/v/agile", "trailing slashes");
eq(
  bookingLinkUrl("https://app.vacantless.com", "agile", "marketplace"),
  "https://app.vacantless.com/v/agile?from=marketplace",
  "marketplace url",
);
eq(bookingLinkUrl("https://app.vacantless.com", ""), null, "no url without a slug");
// The link never changes: it is built from the slug alone.
eq(bookingLinkUrl("https://app.vacantless.com", "agile"), bookingLinkUrl("https://app.vacantless.com", "agile"), "stable");

// --- none / one / many --------------------------------------------------------
eq(bookingLinkRoute([]), { kind: "none" }, "none open");
eq(bookingLinkRoute(["p1"]), { kind: "one", propertyId: "p1" }, "one open");
eq(bookingLinkRoute(["p1", "p1"]), { kind: "one", propertyId: "p1" }, "a repeat is still one");
eq(bookingLinkRoute(["p1", "p2"]), { kind: "many" }, "two open");
eq(bookingLinkRoute(["", "p2"]), { kind: "one", propertyId: "p2" }, "blank ids dropped");

// --- source tag ---------------------------------------------------------------
eq(bookingLinkFromParam("marketplace"), "marketplace", "from=marketplace");
eq(bookingLinkFromParam(" Marketplace "), "marketplace", "from is case blind");
eq(bookingLinkFromParam("fb"), "marketplace", "from=fb");
eq(bookingLinkFromParam(["marketplace", "x"]), "marketplace", "first of a repeated param");
eq(bookingLinkFromParam("kijiji"), null, "unknown from is the plain link");
eq(bookingLinkFromParam(undefined), null, "no from");
eq(bookingLinkUtmSource(null), "booking_link", "plain tag");
eq(bookingLinkUtmSource("marketplace"), "booking_link_marketplace", "marketplace tag");
eq(bookingLinkRentalHref("abc-123", null), "/r/abc-123?utm_source=booking_link", "rental href");
eq(
  bookingLinkRentalHref("abc-123", "marketplace"),
  "/r/abc-123?utm_source=booking_link_marketplace",
  "rental href from Marketplace",
);
// The renter page's own normalizer keeps both tags as they are.
eq(normalizeLeadUtmSource(BOOKING_LINK_UTM), BOOKING_LINK_UTM, "tag survives the renter page");
eq(normalizeLeadUtmSource(BOOKING_LINK_UTM_MARKETPLACE), BOOKING_LINK_UTM_MARKETPLACE, "marketplace tag survives");
// And the lead is saved with the tag in source_detail (source stays "website").
eq(
  leadFallbackAttributionFromSignals({ utmSource: BOOKING_LINK_UTM, env: {} }),
  { source: "website", sourceDetail: "utm:booking_link" },
  "saved as utm:booking_link",
);
eq(
  leadFallbackAttributionFromSignals({ utmSource: BOOKING_LINK_UTM_MARKETPLACE, referrerHost: "facebook.com", env: {} }),
  { source: "website", sourceDetail: "utm:booking_link_marketplace" },
  "the tag wins over the referrer",
);
eq(bookingLinkSourceLabel("utm:booking_link"), "Booking link", "label");
eq(bookingLinkSourceLabel("utm:booking_link_marketplace"), "Booking link, Marketplace", "marketplace label");
eq(bookingLinkSourceLabel("utm:kijiji"), null, "other tags untouched");
eq(bookingLinkSourceLabel(null), null, "no detail");
eq(
  resolveLeadSource({ source: "website", source_detail: "utm:booking_link" }),
  { label: "Booking link", url: null },
  "renter page shows Booking link",
);
eq(
  resolveLeadSource({ source: "website", source_detail: "utm:booking_link_marketplace" }),
  { label: "Booking link, Marketplace", url: null },
  "renter page shows the Marketplace booking link",
);
eq(
  resolveLeadSource({ source: "website", source_detail: null }),
  { label: "Public rental page", url: null },
  "a plain website lead is unchanged",
);
eq(
  resolveLeadSource({ source: "Kijiji", source_detail: "utm:booking_link" })?.label,
  "Kijiji",
  "a named source is never overwritten",
);
eq(
  resolveLeadSource({
    source: "website",
    source_detail: "utm:booking_link",
    post: { portal: "facebook", label: null, url: null },
  })?.label,
  "Facebook Marketplace",
  "a tracked post still wins",
);

// --- source names for the landlord (review item 4) -------------------------------
eq(bookingLinkDisplaySource("website", "utm:booking_link"), "Booking link", "one renter: plain link");
eq(bookingLinkDisplaySource("website", "utm:booking_link_marketplace"), "Booking link, Marketplace", "one renter: Marketplace link");
eq(bookingLinkDisplaySource("website", null), "website", "one renter: plain website unchanged");
eq(bookingLinkDisplaySource("Kijiji", "utm:booking_link"), "Kijiji", "one renter: a named source is kept");
eq(bookingLinkDisplaySource(null, null), null, "one renter: no source");
// Per-site counts and costs group by site name, so the Marketplace link counts
// with Facebook Marketplace and the plain link has its own row.
eq(bookingLinkGroupSource("website", "utm:booking_link_marketplace"), "Facebook Marketplace", "grouped with Marketplace");
eq(bookingLinkGroupSource("website", "utm:booking_link"), "Booking link", "plain link has its own row");
eq(bookingLinkGroupSource("website", "utm:kijiji"), "website", "other website leads unchanged");
eq(bookingLinkGroupSource("website", null), "website", "no detail unchanged");
eq(bookingLinkGroupSource("Kijiji", "utm:booking_link_marketplace"), "Kijiji", "a named source is never regrouped");
eq(bookingLinkGroupSource(null, "utm:booking_link"), "Booking link", "blank source with the tag");
eq(bookingLinkGroupSource(null, null), null, "nothing known");
const lead = (id: string, source: string | null, detail: string | null): LeadLite => ({
  id,
  source: bookingLinkGroupSource(source, detail),
  status: "new",
  created_at: "2026-12-01T12:00:00Z",
  leased_date: null,
  property_id: "p1",
});
const grouped = [
  lead("1", "Facebook Marketplace", null),
  lead("2", "website", "utm:booking_link_marketplace"),
  lead("3", "website", "utm:booking_link"),
  lead("4", "website", null),
];
const channels = buildChannelReport(grouped);
eq(channels.find((c) => c.source === "Facebook Marketplace")?.leads, 2, "Reports: Marketplace link counts with Marketplace");
eq(channels.find((c) => c.source === "Booking link")?.leads, 1, "Reports: Booking link row");
eq(channels.find((c) => c.source === "website")?.leads, 1, "Reports: plain website row unchanged");
const sources = renterSourcesForRental(grouped);
eq(sources.rows.find((r) => r.site === "Facebook Marketplace")?.enquiries, 2, "rental: Marketplace row");
eq(sources.rows.find((r) => r.site === "Booking link")?.enquiries, 1, "rental: Booking link row");
eq(sources.unnamed, 1, "rental: only the plain website lead is unnamed");
const siteCosts = buildSiteCosts(channels, [{ portal: "facebook", amount_cents: 2000, spent_on: "2026-12-01" }]);
eq(siteCosts.find((r) => r.site === "Facebook Marketplace")?.renters, 2, "costs: Marketplace renters include the link");
eq(siteCosts.find((r) => r.site === "Facebook Marketplace")?.perRenterCents, 1000, "costs: cost per renter uses both");
eq(siteCosts.find((r) => r.site === "Booking link")?.renters, 1, "costs: Booking link row");
for (const f of [
  "app/dashboard/properties/[id]/page.tsx",
  "app/dashboard/reports/page.tsx",
  "lib/account-report-server.ts",
  "lib/rental-report-server.ts",
]) {
  const src = read(f);
  ok(src.includes("bookingLinkGroupSource("), `${f} groups booking link renters`);
  ok(/source, source_detail/.test(src), `${f} reads source_detail`);
}
ok(read("app/dashboard/leads/triage-queue.tsx").includes("bookingLinkDisplaySource("), "the renter list names the booking link");
ok(read("app/dashboard/leads/page.tsx").includes("source, source_detail"), "the renter list reads source_detail");

// --- what a failed read does (review item 1) -------------------------------------
eq(bookingLinkLoadOutcome({ feedError: false, feedNull: true, rentalErrors: 0 }), { kind: "not_found" }, "no such account: not found");
eq(bookingLinkLoadOutcome({ feedError: true, feedNull: true, rentalErrors: 0 }), { kind: "error" }, "a failed account read is never not found");
eq(bookingLinkLoadOutcome({ feedError: true, feedNull: false, rentalErrors: 0 }), { kind: "error" }, "a failed account read");
eq(bookingLinkLoadOutcome({ feedError: false, feedNull: false, rentalErrors: 1 }), { kind: "error" }, "one failed rental read");
eq(bookingLinkLoadOutcome({ feedError: false, feedNull: false, rentalErrors: 0 }), { kind: "ok" }, "all reads fine");
eq(BOOKING_LINK_LOAD_ERROR_TEXT, "This page didn't load. Please try again in a minute.", "the try again line");

// --- the feed key (review item 2) --------------------------------------------------
const env = { LINK_SIGNING_SECRET: "test-secret" };
const key = feedKey("agile", env);
eq(key, createHmac("sha256", "test-secret").update("agile").digest("hex").slice(0, 24), "first 24 hex of HMAC-SHA256(slug, secret)");
eq(key.length, FEED_KEY_LENGTH, "24 characters");
ok(/^[0-9a-f]{24}$/.test(key), "hex");
eq(feedKeyFor("agile", "test-secret"), key, "same key from the secret");
eq(feedKey(" Agile ", env), key, "slug is trimmed and lowercased");
ok(feedKey("other", env) !== key, "another account has another key");
ok(feedKey("agile", { LINK_SIGNING_SECRET: "x" }) !== key, "another secret has another key");
eq(feedKey("agile", {}), "", "no secret, no key");
eq(feedKey("", env), "", "no slug, no key");
ok(feedKeyMatches("agile", key, env), "the right key opens the feed");
ok(feedKeyMatches("agile", key.toUpperCase(), env), "key is case blind");
ok(!feedKeyMatches("agile", null, env), "no key");
ok(!feedKeyMatches("agile", "", env), "empty key");
ok(!feedKeyMatches("agile", key.slice(0, 23), env), "short key");
ok(!feedKeyMatches("agile", `${key}0`, env), "long key");
ok(!feedKeyMatches("agile", "z".repeat(24), env), "not hex");
ok(!feedKeyMatches("other", key, env), "a key opens only its own account");
ok(!feedKeyMatches("agile", key, {}), "no secret on the server: nothing opens");
ok(!feedKeyMatches("agile", "", {}), "no secret and no key: still closed");
// Like the other signed links, a key made with an older secret still opens.
ok(
  feedKeyMatches("agile", feedKeyFor("agile", "old-service-key"), { LINK_SIGNING_SECRET: "new", SUPABASE_SERVICE_ROLE_KEY: "old-service-key" }),
  "older secret still opens",
);
eq(feedKey("agile", { SUPABASE_SERVICE_ROLE_KEY: "svc" }), feedKeyFor("agile", "svc"), "falls back like lib/link-signing");
eq(feedPath("agile", env), `/api/feed/agile?key=${key}`, "the feed path carries the key");
eq(feedPath("agile", {}), null, "no path without a secret");
eq(feedPath("", env), null, "no path without a slug");
const feedRoute = read("app/api/feed/[org]/route.ts");
ok(feedRoute.includes("feedKeyMatches(slug, req.nextUrl.searchParams.get(\"key\"))"), "the feed route checks the key");
ok(
  feedRoute.indexOf("feedKeyMatches(") < feedRoute.indexOf("get_org_listing_feed\", {"),
  "the key is checked before anything is read",
);
ok(/feedKeyMatches\([^)]*\)\)\) \{\s*return new Response\("Not found", \{ status: 404 \}\)/.test(feedRoute), "a bad key is a 404");
for (const f of ["app/dashboard/settings/page.tsx", "app/dashboard/properties/actions.ts"]) {
  const src = read(f);
  ok(src.includes("feedPath(org.slug)"), `${f} builds the feed URL with its key`);
  ok(!src.includes("`/api/feed/${org.slug}`") && !src.includes("/api/feed/${org.slug}`"), `${f} has no bare feed URL`);
}

// --- cards --------------------------------------------------------------------
eq(bookingLinkRentLabel(145000), "$1,450/mo", "rent in dollars");
eq(bookingLinkRentLabel(99900), "$999/mo", "rent under a thousand");
eq(bookingLinkRentLabel(null), "Contact for pricing", "no rent");
eq(bookingLinkRentLabel(0), "Contact for pricing", "zero rent");
eq(bookingLinkBedsBaths(2, 1), "2 beds · 1 bath", "beds and baths");
eq(bookingLinkBedsBaths(1, 1.5), "1 bed · 1.5 baths", "one bed");
eq(bookingLinkBedsBaths(0, 1), "Studio · 1 bath", "studio");
eq(bookingLinkBedsBaths(null, null), "", "neither known");

const listing = (over: Partial<BookingLinkListing>): BookingLinkListing => ({
  id: "p1",
  status: "available",
  displayAddress: "12 Main St, Windsor",
  rent_cents: 145000,
  beds: 2,
  baths: 1,
  photos: ["https://x.test/a.jpg", "https://x.test/b.jpg"],
  ...over,
});
const cards = buildBookingLinkCards(
  [
    listing({ id: "p1", rent_cents: 145000 }),
    listing({ id: "p2", rent_cents: 125000, photos: [] }),
    listing({ id: "p3", status: "leased" }),
    listing({ id: "p4", status: "off_market" }),
    listing({ id: "p1" }),
    null,
  ],
  null,
);
eq(cards.map((c) => c.propertyId), ["p2", "p1"], "only open rentals, once each, cheapest first");
eq(cards[1].photo, "https://x.test/a.jpg", "lead photo is the first");
eq(cards[0].photo, null, "no photo");
eq(cards[1].title, "12 Main St, Windsor", "title is the address the renter page shows");
eq(cards[1].rentLabel, "$1,450/mo", "card rent");
eq(cards[1].bedsBaths, "2 beds · 1 bath", "card beds and baths");
eq(cards[1].href, "/r/p1?utm_source=booking_link", "card opens the renter page with the tag");
eq(
  buildBookingLinkCards([listing({})], "marketplace")[0].href,
  "/r/p1?utm_source=booking_link_marketplace",
  "marketplace tag on the card",
);
eq(bookingLinkRoute(cards.map((c) => c.propertyId)), { kind: "many" }, "two cards list");
eq(buildBookingLinkCards([listing({ status: "leased" })], null), [], "nothing open");

// --- the ready reply and the phone steps ---------------------------------------
const url = bookingLinkUrl("https://app.vacantless.com", "agile")!;
const reply = bookingLinkReplyText(url);
eq(
  reply,
  "Hi, yes it's available. See the details and pick a viewing time or ask for one here: https://app.vacantless.com/v/agile",
  "reply is true with open times or by request",
);
ok(reply.endsWith(url), "the link is last, so a chat app makes it tappable");
const marketplaceReply = bookingLinkReplyText(bookingLinkUrl("https://app.vacantless.com", "agile", "marketplace")!);
ok(marketplaceReply.endsWith("/v/agile?from=marketplace"), "the Marketplace reply carries the Marketplace link");
ok(marketplaceReply.length <= 160, "short enough for a text replacement");
eq(BOOKING_LINK_CARD_BUTTON, "See it and book", "the card button");
eq(BOOKING_LINK_NONE_OPEN_TEXT, "No rentals are open right now; the link will show them when they are.", "the none-open line");
const copy = [
  reply,
  bookingLinkReplyText(bookingLinkUrl("https://app.vacantless.com", "agile", "marketplace")!),
  ...BOOKING_LINK_IPHONE_STEPS,
  ...BOOKING_LINK_ANDROID_STEPS,
  ...BOOKING_LINK_MESSENGER_STEPS,
  "Booking link",
  "Booking link, Marketplace",
  BOOKING_LINK_CARD_BUTTON,
  BOOKING_LINK_NONE_OPEN_TEXT,
  BOOKING_LINK_LOAD_ERROR_TEXT,
];
for (const line of copy) ok(!/[—–]/.test(line), `no long dash: ${line}`);
eq(BOOKING_LINK_SHORTCUT, "vv", "the shortcut");
ok(BOOKING_LINK_IPHONE_STEPS.some((s) => s.includes("Text Replacement")), "iPhone names Text Replacement");
ok(BOOKING_LINK_IPHONE_STEPS.some((s) => s.includes("vv")), "iPhone names the shortcut");
ok(BOOKING_LINK_ANDROID_STEPS.some((s) => s.includes("Personal dictionary")), "Android names Personal dictionary");
ok(BOOKING_LINK_ANDROID_STEPS.some((s) => s.includes("vv")), "Android names the shortcut");

// --- wiring ---------------------------------------------------------------------
const page = read("app/v/[slug]/page.tsx");
ok(page.includes("get_org_listing_feed"), "the page finds the account by slug with the feed's public read");
ok(page.includes("get_public_listing"), "each card is the renter page's own read");
ok(page.includes("publicAddressLabel"), "the address is masked like the renter page");
ok(!/createAdminClient|service_role/i.test(page), "the public page uses no service role");
ok(/if \(loaded\.kind === "not_found"\) notFound\(\)/.test(page), "an unknown slug is a 404");
eq((page.match(/notFound\(\)/g) ?? []).length, 2, "notFound only for a bad slug or an account that does not exist");
ok(page.includes('if (loaded.kind === "error") return <LoadError />'), "a failed read shows the try again page");
ok(
  page.indexOf('if (loaded.kind === "error") return <LoadError />') < page.indexOf("redirect(cards[0].href)"),
  "a failed read returns before any redirect",
);
ok(page.includes("error: rowError"), "each rental read's error is kept");
ok(page.includes("rentalErrors: reads.filter((r) => r.failed).length"), "any failed rental read counts");
ok(page.includes("{BOOKING_LINK_LOAD_ERROR_TEXT}"), "the try again line is shown");
ok(!/if \(error \|\| data == null\) return null/.test(page), "a read error is no longer treated as not found");
// Wording true for rentals with open times and rentals by request (review item 3).
ok(page.includes("{BOOKING_LINK_CARD_BUTTON}"), "the neutral card button");
ok(!/Pick one to see times|>\s*Book a viewing\s*</.test(page), "no promise of open times");
ok(page.includes("book or ask for a viewing"), "the neutral subtitle");
// One link per card (review item 5).
const cardSrc = page.slice(page.indexOf("function RentalCard"));
eq((cardSrc.match(/<a\b/g) ?? []).length, 1, "one link per card");
eq((cardSrc.match(/href=\{card\.href\}/g) ?? []).length, 1, "one href per card");
ok(/route\.kind === "one"\) redirect\(/.test(page), "one open rental goes straight to its page");
ok(page.includes("No rentals open right now"), "the none-open page");
ok(/robots: \{ index: false/.test(page), "not indexed");
ok(!/contact_phone|contact_email/.test(page), "the feed's contact details are not read");
const files = [
  "app/v/[slug]/page.tsx",
  "app/dashboard/replies/booking-link-card.tsx",
  "lib/booking-link.ts",
  "lib/feed-key.ts",
  "app/api/feed/[org]/route.ts",
];
for (const f of files) ok(!/[—–]/.test(read(f)), `no long dash in ${f}`);
const cardFile = read("app/dashboard/replies/booking-link-card.tsx");
// Marketplace by default (review item 4): the reply, the shortcut and Today.
ok(!/\breply=\{|value=\{reply\}/.test(cardFile), "the card has no plain-link reply");
eq((cardFile.match(/value=\{marketplaceReply\}/g) ?? []).length, 2, "both Copy reply buttons carry the Marketplace link");
const shortCard = cardFile.slice(cardFile.indexOf('variant === "short"'), cardFile.indexOf("qrLabelled"));
ok(shortCard.includes('<CopyTextButton value={marketplaceUrl} label="Copy link" />'), "Today: Copy link is the Marketplace link");
ok(!shortCard.includes("value={url}"), "Today: no plain-link button");
const fullCard = cardFile.slice(cardFile.indexOf("qrLabelled"));
ok(fullCard.includes('<CopyTextButton value={url} label="Copy link" />'), "Quick replies keeps a plain-link Copy");
ok(BOOKING_LINK_MESSENGER_STEPS[0] === "Copy the reply above.", "Messenger saves the same reply");
// No "yes it's available" with nothing open (review item 5).
ok(/\{hasOpenRentals \? \(/.test(cardFile), "the reply shows only with an open rental");
ok(cardFile.includes("{BOOKING_LINK_NONE_OPEN_TEXT}"), "the none-open line is shown instead");
ok(cardFile.includes('<svg role="img" aria-label="Code for your booking link"'), "the code is named for a screen reader");
const repliesPage = read("app/dashboard/replies/page.tsx");
ok(repliesPage.includes("hasOpenRentals={hasOpenRentals}"), "Quick replies passes whether a rental is open");
ok(/\.eq\("status", "available"\)/.test(repliesPage), "open means available");
ok(repliesPage.includes("marketplaceReply={bookingLinkReplyText(marketplaceUrl)}"), "Quick replies: the reply carries the Marketplace link");
ok(repliesPage.includes("<BookingLinkCard"), "the card is on Quick replies");
ok(repliesPage.indexOf("<BookingLinkCard") < repliesPage.indexOf("<ReplyKit"), "above the per-rental replies");
const home = read("app/dashboard/page.tsx");
ok(/<BookingLinkCard\s+variant="short"/.test(home), "the short card is on Today");
ok(home.includes("marketplaceReply={bookingLinkReplyText(bookingLinkMarketplace)}"), "Today: the reply carries the Marketplace link");
ok(home.includes("marketplaceUrl={bookingLinkMarketplace}"), "Today: the link is the Marketplace link");
// The per-rental replies keep their own tracked links.
ok(read("lib/reply-kit.ts").includes("buildTrackedLink(publicUrl, post.id)"), "per-rental tracked links are unchanged");
// The build sends no message.
ok(!/sendEmail|sendSms|resend|twilio/i.test(page + read("lib/booking-link.ts")), "nothing is sent");

console.log(`test-s869c-booking-link: ${n} assertions passed`);
