import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { accessibleBrand, brandGradientCss, DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import { parseCityFromAddress } from "@/lib/browse-surface";
import { publicAddressLabel, type AddressDisplayMode } from "@/lib/address-privacy";
import {
  BOOKING_LINK_CARD_BUTTON,
  BOOKING_LINK_LOAD_ERROR_TEXT,
  bookingLinkFromParam,
  bookingLinkLoadOutcome,
  bookingLinkRoute,
  buildBookingLinkCards,
  normalizeBookingLinkSlug,
  type BookingLinkCard,
  type BookingLinkListing,
} from "@/lib/booking-link";

// S869c: the account's one permanent booking link, /v/<account slug>. A
// landlord pastes it in any chat. It lists the rentals a renter can book now;
// each card opens that rental's own page (/r/<id>), where the booking happens.
//
// Reads only what is already public: the account's open rentals come from the
// same anon function the rental feed uses (get_org_listing_feed, by slug), and
// every card is drawn from get_public_listing, the renter page's own read. So
// the address is masked the same way and the account is named the same way.

export const dynamic = "force-dynamic";

// A landlord with more open rentals than this is rare; the cap bounds the reads.
const MAX_RENTALS = 60;

type PublicListing = {
  id: string;
  address: string;
  address_display_mode?: AddressDisplayMode | null;
  rent_cents: number | null;
  beds: number | null;
  baths: number | null;
  status: string;
  org_name: string;
  brand_color: string | null;
  brand_color_secondary: string | null;
  logo_url: string | null;
  photos: string[] | null;
};

type Account = { name: string; listings: PublicListing[] };

// S869c review: a failed read is never "not found", "none open" or a redirect.
// "not_found" only when the account read succeeds and says there is no such
// account; any failed read (the account's, or any one rental's) is "error".
type Loaded = { kind: "ok"; account: Account } | { kind: "not_found" } | { kind: "error" };

const loadAccount = cache(async (slug: string): Promise<Loaded> => {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("get_org_listing_feed", { p_org_slug: slug });
  // An unknown slug returns NULL with no error.
  const first = bookingLinkLoadOutcome({ feedError: Boolean(error), feedNull: data == null, rentalErrors: 0 });
  if (first.kind !== "ok") return first;
  const payload = data as { org?: { name?: string | null } | null; listings?: { id?: unknown }[] | null };
  const ids = (Array.isArray(payload.listings) ? payload.listings : [])
    .map((l) => (typeof l?.id === "string" ? l.id : ""))
    .filter(Boolean)
    .slice(0, MAX_RENTALS);
  const reads = await Promise.all(
    ids.map(async (id) => {
      const { data: row, error: rowError } = await supabase.rpc("get_public_listing", { p_property_id: id });
      return { row: (row as PublicListing | null) ?? null, failed: Boolean(rowError) };
    }),
  );
  const outcome = bookingLinkLoadOutcome({
    feedError: false,
    feedNull: false,
    rentalErrors: reads.filter((r) => r.failed).length,
  });
  if (outcome.kind !== "ok") return outcome;
  const listings = reads
    .map((r) => r.row)
    .filter((l): l is PublicListing => l != null && l.status === "available");
  const name = listings[0]?.org_name?.trim() || payload.org?.name?.trim() || "This landlord";
  return { kind: "ok", account: { name, listings } };
});

export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const params = await props.params;
  const slug = normalizeBookingLinkSlug(params.slug);
  const loaded = slug ? await loadAccount(slug) : null;
  const account = loaded?.kind === "ok" ? loaded.account : null;
  return {
    title: account ? `Rentals from ${account.name}` : "Rentals | Vacantless",
    // A landlord's own link for chats, not a page for search engines.
    robots: { index: false, follow: false },
  };
}

export default async function BookingLinkPage(props: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const params = await props.params;
  const searchParams = await props.searchParams;
  const slug = normalizeBookingLinkSlug(params.slug);
  if (!slug) notFound();
  const loaded = await loadAccount(slug);
  if (loaded.kind === "not_found") notFound();
  // A read failed. Say so; never redirect and never claim nothing is open.
  if (loaded.kind === "error") return <LoadError />;
  const account = loaded.account;

  const from = bookingLinkFromParam(searchParams.from);
  const cards = buildBookingLinkCards(
    account.listings.map(
      (l): BookingLinkListing => ({
        id: l.id,
        status: l.status,
        displayAddress: publicAddressLabel({
          address: l.address,
          city: parseCityFromAddress(l.address),
          mode: l.address_display_mode,
        }),
        rent_cents: l.rent_cents,
        beds: l.beds,
        baths: l.baths,
        photos: l.photos,
      }),
    ),
    from,
  );

  const route = bookingLinkRoute(cards.map((c) => c.propertyId));
  // One open rental: no list to pick from, so go straight to it. Reached only
  // when every rental read succeeded (see loadAccount).
  if (route.kind === "one") redirect(cards[0].href);

  const first = account.listings[0] ?? null;
  const brand = accessibleBrand(first?.brand_color || DEFAULT_BRAND_COLOR);
  const brandBg = brandGradientCss(first?.brand_color ?? null, first?.brand_color_secondary ?? null);

  return (
    <div
      className="min-h-screen bg-gray-50"
      style={{
        ["--brand-color" as string]: brand,
        ["--brand-gradient" as string]: brandBg,
      }}
    >
      <header className="relative text-white shadow-md" style={{ background: brandBg }}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/25" />
        <div className="mx-auto max-w-2xl px-6 py-5">
          {first?.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={first.logo_url} alt={account.name} className="h-8" />
          ) : (
            <p className="text-lg font-bold">{account.name}</p>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-8">
        {route.kind === "none" ? (
          <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm">
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">No rentals open right now</h1>
            <p className="mt-2 text-sm text-gray-600">
              {account.name} has no rentals to book today. Check back soon.
            </p>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">See a rental</h1>
            <p className="mt-1 text-sm text-gray-600">
              {account.name} has {cards.length} rentals open. Pick one to see the details and book or ask for a viewing.
            </p>
            <ul className="mt-5 space-y-4">
              {cards.map((card) => (
                <li key={card.propertyId}>
                  <RentalCard card={card} brand={brand} brandBg={brandBg} />
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}

function LoadError() {
  return (
    <div className="min-h-screen bg-gray-50">
      <main className="mx-auto max-w-2xl px-6 py-16">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold tracking-tight text-gray-900">{BOOKING_LINK_LOAD_ERROR_TEXT}</h1>
        </div>
      </main>
    </div>
  );
}

// One link per card: the whole card is the link, so a screen reader and a
// keyboard meet it once.
function RentalCard({ card, brand, brandBg }: { card: BookingLinkCard; brand: string; brandBg: string }) {
  return (
    <a
      href={card.href}
      className="block overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition hover:shadow-md"
    >
      <div className="aspect-[16/10] bg-gray-100">
        {card.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.photo} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : null}
      </div>
      <div className="p-5">
        <h2 className="text-lg font-bold leading-snug text-gray-900">{card.title}</h2>
        <p className="mt-1 text-xl font-bold" style={{ color: brand }}>
          {card.rentLabel}
        </p>
        {card.bedsBaths ? <p className="mt-1 text-sm text-gray-600">{card.bedsBaths}</p> : null}
        <span
          className="mt-4 flex w-full items-center justify-center rounded-lg px-4 py-3.5 text-base font-semibold text-white shadow-sm"
          style={{ background: brandBg }}
        >
          {BOOKING_LINK_CARD_BUTTON}
        </span>
      </div>
    </a>
  );
}
