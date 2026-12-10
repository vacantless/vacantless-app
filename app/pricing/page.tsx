import { MarketingHeader, MarketingFooter } from "@/components/marketing-chrome";
import { Pricing, Questions } from "@/components/pricing-sections";
import { SavingsBand } from "@/components/savings-band";
import { TIERS } from "@/lib/billing";
import { FILL_PACK_COPY } from "@/lib/fill-pack";

// S875 (REVIEW-S875-FABLE finding 3, Noam's go 2026-12-10): every plan on its
// own page. The home page shows three prices and links here. The sections are
// the ones the home page showed before, unchanged
// (components/pricing-sections.tsx); prices come from lib/billing.ts and
// lib/fill-pack.ts.
export const metadata = {
  alternates: { canonical: "https://www.vacantless.com/pricing" },
  title: "Vacantless plans and prices",
  description: `Free for one rental. ${FILL_PACK_COPY.name}: ${FILL_PACK_COPY.short}. ${TIERS.starter.name}: CA$${Math.round((TIERS.starter.yearlyCents ?? 0) / 100)} a year for up to ${TIERS.starter.rentalCap} rentals. Operator plans for up to ${TIERS.portfolio.rentalCap} rentals. Prices in Canadian dollars.`,
};

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-white text-[#15211d]">
      <MarketingHeader />
      <main>
        <section className="border-b border-[#d9e1dc] bg-gradient-to-b from-white to-[#edf5f0]/90">
          <div className="mx-auto w-[min(1120px,calc(100%-32px))] pb-10 pt-14">
            <p className="mb-4 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">
              Plans and prices
            </p>
            <h1 className="mb-[14px] max-w-[20ch] text-[clamp(2.2rem,4.6vw,3.4rem)] font-extrabold leading-[1.04] tracking-tight">
              Start free. Pay when you need more.
            </h1>
            <p className="max-w-[40rem] text-[1.05rem] leading-relaxed text-[#59655f]">
              One rental is free, with no card. Every paid plan has every feature.
            </p>
          </div>
        </section>
        <SavingsBand />
        <Pricing />
        <Questions />
      </main>
      <MarketingFooter />
    </div>
  );
}
