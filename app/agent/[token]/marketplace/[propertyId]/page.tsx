import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { rentalHasViewingTimes } from "@/lib/rental-viewing-times";
import { accessibleBrand, brandGradientCss, DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import { buildListingCopy, buildRenterMessageReply } from "@/lib/listing-copy";
import { listingPostErrorMessage } from "@/lib/listing-distribution";
import { loadAgentMarketplaceContext } from "@/lib/marketplace-kit-server";
import { agentMarketplaceKitPath, marketplaceKitFacts, marketplaceKitPhotoUrls } from "@/lib/marketplace-kit";
import { sortPhotos } from "@/lib/photos";
import { MarketplaceKitSteps } from "@/components/marketplace-kit-steps";
import { saveMarketplaceAdFromToken } from "./actions";

export const dynamic = "force-dynamic";

// S712: a showing agent's no-login page for posting one rental on Facebook
// Marketplace. Reached from the "Please post ... on Facebook Marketplace" email
// the landlord sends from the rental page. The agent token is the handle (the
// same stable token as their viewings page) and the rental must be in the
// agent's org. Only listing facts are shown; no renter data. Saving the ad link
// is a POST, so link scanners that fetch this page never write anything.

export default async function AgentMarketplaceKitPage(
  props: {
    params: Promise<{ token: string; propertyId: string }>;
    searchParams: Promise<{ status?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const admin = createAdminClient();
  if (!admin) notFound();
  const ctx = await loadAgentMarketplaceContext(admin, params.token, params.propertyId);
  if (!ctx) notFound();

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  const publicUrl = host ? `${proto}://${host}/r/${ctx.property.id}` : `/r/${ctx.property.id}`;
  const hasViewingTimes = await rentalHasViewingTimes(admin, ctx.property.id);

  const copy = buildListingCopy(
    {
      businessName: ctx.org.name,
      address: ctx.property.address,
      rentCents: ctx.property.rent_cents,
      beds: ctx.property.beds,
      baths: ctx.property.baths,
      description: ctx.property.description,
      publicUrl,
      features: {
        available_date: ctx.property.available_date,
        sqft: ctx.property.sqft,
        heating_type: ctx.property.heating_type,
        security_deposit_cents: ctx.property.security_deposit_cents,
      },
    },
    "facebook",
  );
  const p = ctx.property;
  // S736: one facts builder for every kit page.
  const facts = marketplaceKitFacts(p);

  const brand = accessibleBrand(ctx.org.brand_color || DEFAULT_BRAND_COLOR);
  const brandBg = brandGradientCss(ctx.org.brand_color, ctx.org.brand_color_secondary);
  const status = searchParams.status ?? null;
  const saved = status === "saved";
  const saveError = status && !saved ? listingPostErrorMessage(status) || "That link could not be saved. Try again." : null;
  const kitPath = agentMarketplaceKitPath(params.token, ctx.property.id);

  return (
    <main className="min-h-screen bg-gray-50 pb-12">
      <header className="px-4 py-5 text-white" style={{ background: brandBg || brand }}>
        <div className="mx-auto max-w-xl">
          <p className="text-xs font-semibold uppercase tracking-wider opacity-80">
            {ctx.org.name || "Your team"}
          </p>
          <h1 className="mt-1 text-lg font-bold">Post this rental on Facebook Marketplace</h1>
          <p className="mt-1 text-sm opacity-90">{p.address}</p>
        </div>
      </header>
      <div className="mx-auto max-w-xl px-4 pt-5">
        <p className="mb-4 text-[13px] leading-relaxed text-gray-700">
          Hi {ctx.agent.name}. Facebook only lets people post rentals on Marketplace, so please post
          this one from your own Facebook. Everything you need is below.
        </p>
        {saved || ctx.liveUrl ? (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[13px] text-emerald-800">
            {saved ? "Saved. The rental now shows the ad as live. Thank you." : "This rental already has a live Marketplace ad."}{" "}
            {ctx.liveUrl ? (
              <a href={ctx.liveUrl} target="_blank" rel="noreferrer" className="font-semibold underline">
                View the ad ↗
              </a>
            ) : null}
          </div>
        ) : null}
        <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <MarketplaceKitSteps
            adText={copy.body}
            facts={facts}
            photosHref={`${kitPath}/photos`}
            photoCount={ctx.photos.length}
            photoUrls={marketplaceKitPhotoUrls(sortPhotos(ctx.photos).map((ph) => ph.url), process.env.NEXT_PUBLIC_SUPABASE_URL)}
            renterReply={buildRenterMessageReply({ publicUrl, phone: ctx.org.public_contact_phone, hasViewingTimes })}
            saveAction={saveMarketplaceAdFromToken}
            hiddenFields={{ token: params.token, property_id: ctx.property.id }}
            saveError={saveError}
          />
        </div>
      </div>
    </main>
  );
}
