import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient, getRequestUser } from "@/lib/supabase/server";
import { getCurrentOrg, listMyOrgs } from "@/lib/org";
import { DEFAULT_BRAND_COLOR, DEFAULT_BRAND_SECONDARY, accessibleBrand, brandGradientCss } from "@/lib/brand-theme";
import { DashboardNav } from "./dashboard-nav";
import { DemoClosedNote } from "./demo-closed-note";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import { ALL_NAV_AREAS, loadNavAreas } from "@/lib/nav-areas";
import { VacantlessMark } from "@/components/vacantless-mark";
import { adTagConfig, adTagsOn, conversionsToFire, type ConversionEvent } from "@/lib/ad-conversions";
import { isOwnAddress } from "@/lib/new-account-watch";
import { isDemoEmail } from "@/lib/demo-account";
import { planLabelOf, type PlanKey } from "@/lib/billing";
import { AdConversionFire } from "@/components/ad-tags";
import { recordAdConversions } from "./ad-conversion-actions";
import { MarketplaceHelperSync } from "@/components/marketplace-helper-sync";
import { PageHelp } from "@/components/page-help";
import {
  helperAdList,
  helperSaveCapturedAds,
  helperSaveKijijiAds,
  helperSaveMarkedRented,
  helperSaveRejectedAds,
  helperSaveRenewedAds,
  helperSaveRenewWaits,
  helperSaveRepliedChats,
} from "./marketplace-helper-actions";

export const dynamic = "force-dynamic";

// S883c: the pages the demo login may open (lib/demo-account.ts keeps the rule).
const DEMO_NAV = [
  { href: "/dashboard", label: "Today" },
  { href: "/dashboard/open", label: "What's open" },
  { href: "/dashboard/properties", label: "Rentals" },
  { href: "/dashboard/leads", label: "Renters" },
  { href: "/dashboard/showings", label: "Viewings" },
  { href: "/dashboard/rent/who-paid", label: "Who paid" },
  { href: "/dashboard/dates", label: "Dates" },
] as const;

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = createClient();
  const user = await getRequestUser();
  if (!user) redirect("/login");

  // S800: the shared demo login sees a read-only account (lib/demo-account.ts).
  const isDemo = isDemoEmail(user.email, process.env.DEMO_ACCOUNT_EMAIL);

  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  // The caller's orgs, for the multi-org switcher. Only agents/users who belong
  // to more than one org see any switcher UI; single-org users are unaffected.
  // S868b: the menu lists Tenants, Repairs and Money only for an account that
  // uses them (lib/nav-areas.ts). The demo login has its own short menu.
  const [orgs, postLeaseEnabled, navAreas] = await Promise.all([
    listMyOrgs(),
    orgShowsPostLease(supabase, org.id),
    isDemo ? Promise.resolve(ALL_NAV_AREAS) : loadNavAreas(supabase, org.id),
  ]);

  // Guardrail: a pale tenant brand color makes the white header text + the
  // white-on-brand buttons unreadable. Derive an accessible (darkened-as-needed)
  // variant and flow it through --brand-color so every consumer — the header,
  // primary buttons, the launch checklist, EmptyState CTAs, and text-brand
  // accents — stays legible.
  // S883c: the demo wears Vacantless's own colours, not the test account's.
  const brandPrimary = isDemo ? DEFAULT_BRAND_COLOR : org.brand_color;
  const brandSecondary = isDemo ? DEFAULT_BRAND_SECONDARY : org.brand_color_secondary;
  const brand = accessibleBrand(brandPrimary);
  // The tenant's brand surface: a two-stop ombre when they picked one, else the
  // solid (both legibility-guarded). Flows through --brand-gradient so every
  // primitive (icon tiles, banners, CTAs) carries the depth, while --brand-color
  // stays the solid for anything that needs a single color.
  const brandGradient = brandGradientCss(brandPrimary, brandSecondary);

  // S723: one-time ad conversions (sign-up, first rental live). Nothing runs
  // unless the ad IDs are set in Vercel (lib/ad-conversions.ts).
  const adCfg = adTagConfig(process.env);
  let adEvents: ConversionEvent[] = [];
  if (adTagsOn(adCfg)) {
    try {
      const [{ data: orgRow }, { count: liveCount }] = await Promise.all([
        supabase.from("organizations").select("created_at, ad_conversions").eq("id", org.id).maybeSingle(),
        supabase
          .from("properties")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", org.id)
          .neq("status", "draft"),
      ]);
      const row = orgRow as { created_at?: string; ad_conversions?: unknown } | null;
      adEvents = conversionsToFire({
        createdAt: row?.created_at,
        sent: row?.ad_conversions,
        hasLiveRental: (liveCount ?? 0) > 0,
        isOwnTest: isOwnAddress(user.email),
        now: new Date(),
      });
    } catch {
      adEvents = [];
    }
  }

  return (
    <div
      className="relative min-h-screen bg-slate-50"
      style={{
        ["--brand-color" as string]: brand,
        ["--brand-gradient" as string]: brandGradient,
      }}
    >
      {/* S857c: globals.css sets overflow-x: hidden on html and body, which
          makes body a scroll box of its own, and nothing sticks inside it.
          clip cuts the sideways overflow the same way without that, so the
          menu, the rental tabs and the settings tabs stay on screen. Browsers
          without clip keep hidden (no sticking, nothing else changes).
          scroll-padding-top keeps a jump to a #section from landing under
          the menu. */}
      <style>{`@supports (overflow: clip) { html, body { overflow-x: clip; } } html { scroll-padding-top: 5rem; }`}</style>
      {/* Soft brand wash for depth — bleeds out from behind the header. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 right-0 h-72 w-72 rounded-full opacity-20 blur-3xl"
        style={{ background: brandGradient }}
      />
      {/* S857c (REVIEW-S857 quick win 6): the menu stays on screen. It is kept
          to 3.5rem on a phone and 4rem on a computer (min-h-14, lg:min-h-16)
          so the sticky tab bars below sit right under it (top-14 lg:top-16). */}
      <header
        className="sticky top-0 z-30 text-white shadow-md print:hidden"
        style={{ background: brandGradient }}
      >
        {/* subtle top sheen so the band reads as dimensional, not flat */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/25"
        />
        <div className="mx-auto flex min-h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6 lg:min-h-16">
          <div className="flex min-w-0 items-center gap-3">
            <VacantlessMark
              variant="white"
              className="h-7 w-7 shrink-0 drop-shadow-sm lg:h-8 lg:w-8"
            />
            {/* S857c: the name stays on one line, a size smaller on a phone. */}
            <div className="min-w-0 [&>h1]:truncate max-lg:[&>h1]:text-base">
              <p className="truncate text-[11px] uppercase tracking-wider opacity-80 lg:text-xs">
                {/* S821d: a browser translator turned the brand into the word for empty. */}
                <span translate="no" className="notranslate">Vacantless</span> · {planLabelOf(org.plan as PlanKey)}
              </p>
              <h1 translate="no" className="notranslate text-lg font-bold">{org.name}</h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
          {/* S802: help for the page you are on (lib/page-help.ts). */}
          <PageHelp />
          {isDemo ? null : (
            <DashboardNav
            orgName={org.name}
            orgs={orgs}
            currentOrgId={org.id}
            agentBookEnabled={!!process.env.AGENT_BOOK_ENABLED}
            referralsEnabled={process.env.REFERRALS_ENABLED === "1"}
            capturesEnabled={!!process.env.INBOUND_WEBHOOK_SECRET}
            distributionWizardEnabled={
              process.env.DISTRIBUTION_WIZARD_ENABLED === "1"
            }
            postLeaseEnabled={postLeaseEnabled}
            areas={navAreas}
            userEmail={user.email ?? null}
          />
          )}
          </div>
        </div>
      </header>
      {/* S883c: the demo's own short menu, on its own row so seven links fit a
          phone (it scrolls sideways there). It is NOT sticky: the header above
          keeps its one-row height, so sticky tab bars and #jumps still line up. */}
      {isDemo && (
        <nav aria-label="Demo pages" className="relative z-20 text-white print:hidden" style={{ background: brandGradient }}>
          <div className="mx-auto flex max-w-5xl items-center gap-1 overflow-x-auto whitespace-nowrap px-2 py-1.5 text-sm sm:px-4">
            {DEMO_NAV.map((l) => (
              <Link key={l.href} href={l.href} className="rounded-lg px-3 py-1.5 font-medium hover:bg-white/15">
                {l.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
      {isDemo && (
        <div className="relative z-20 border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-900 print:hidden">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
            <p>
              <span className="font-semibold">Demo account.</span> Read only. The renters, tenants and trades are made up. No messages leave this account.
            </p>
            <p className="flex items-center gap-4">
              <Link href="/signup" className="font-semibold underline">Make your own account</Link>
              {/* A plain link: a Next Link is prefetched, and a prefetch of /demo/exit signed the demo out (S800b). */}
              <a href="/demo/exit" className="underline">Leave the demo</a>
            </p>
            <Suspense fallback={null}>
              <DemoClosedNote />
            </Suspense>
          </div>
        </div>
      )}
      {/* S840: pb-28 below lg leaves room for the phone bottom bar (dashboard-nav PHONE_BAR). */}
      <main className="relative z-10 mx-auto max-w-5xl px-6 pb-28 pt-8 lg:pb-8">{children}</main>
      {adEvents.length > 0 && (
        <AdConversionFire cfg={adCfg} events={adEvents} record={recordAdConversions} />
      )}
      <MarketplaceHelperSync
        loadAds={helperAdList}
        saveCaptured={helperSaveCapturedAds}
        saveRenewed={helperSaveRenewedAds}
        saveRenewWaits={helperSaveRenewWaits}
        saveRejected={helperSaveRejectedAds}
        saveMarkedRented={helperSaveMarkedRented}
        saveReplied={helperSaveRepliedChats}
        saveKijiji={helperSaveKijijiAds}
      />
    </div>
  );
}
