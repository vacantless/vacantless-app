import { HELPER_FILL_SITES, KIT_OTHER_LINE } from "@/lib/posting-copy";
import Link from "next/link";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import { PageHeader } from "@/components/ui";
import { Icons } from "@/components/icons";
import { getCurrentOrg } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { isHiddenForOrg } from "@/lib/posting-lanes";
import { POSTING_ADDON_HREF, POSTING_ADDON_ON_SALE, postingLineFor } from "@/lib/billing";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { cleanPropertyId } from "@/lib/site-signin";
import { orgHasConnectedSite, signinChainHref } from "@/lib/sites-setup";
import { listChannelTileStatuses } from "@/app/dashboard/properties/actions";
import { SitesRows, type SiteRowDetails } from "./sites-rows";
import { SiteChecks } from "./site-checks";
import { buildLinkPortalsViewModel } from "@/app/dashboard/link-portals/view-model";
import { PortalInboxCard } from "@/app/dashboard/link-portals/portal-inbox-card";
import { RENTER_EMAILS_ANCHOR } from "@/lib/renter-emails";
import { SubmitButton } from "@/components/submit-button";
import { emailSitesComputerLink } from "./actions";
import {
  SITES_PHONE_BUTTON,
  SITES_PHONE_LINE,
  isPhoneUserAgent,
  sitesPhoneMailedLine,
  sitesPhoneMarketplaceHref,
} from "@/lib/sites-phone";

export const dynamic = "force-dynamic";

// S760: "Connect your rental sites", the one-time setup step. Five rows, one
// state each (On, Needs you, Checking, With Posting), one progress line, one
// button that chains the three sign-in windows.
// S806 (REVIEW-S805 findings 6 and 7): the ONE sites page. The older
// /dashboard/link-portals page now redirects here; its account name, last
// check and "Forget this sign-in" sit under each row's Details, its sign-in
// check runs here, and its renter-email card is step 2 below the rows.
export default async function SitesSetupPage(
  props: {
    searchParams: Promise<{ property?: string; from?: string; mailed?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();

  let propertyId: string | null = null;
  let propertyAddress: string | null = null;
  const wanted = cleanPropertyId(searchParams.property);
  if (wanted) {
    const { data: owned } = await supabase
      .from("properties")
      .select("id, address")
      .eq("id", wanted)
      .eq("organization_id", org.id)
      .maybeSingle();
    if (owned?.id) {
      propertyId = owned.id as string;
      propertyAddress = (owned.address as string | null) ?? null;
    }
  }

  const [tiles, access, locale] = await Promise.all([
    listChannelTileStatuses(org.id),
    readRobotPostingAccess(supabase, org.id),
    getLocale(),
  ]);
  // S868j: the robot site rows offer sign-in only to accounts the robot posts
  // for (Posting, or made before 2026-12-07). Everyone else sees the
  // own-ad line; the renter emails step below still shows for every account.
  const robotSites = access.setup && (access.addonActive || access.legacyFreeRental);
  // S806: per-site details and the sign-in check, from the older page's model.
  const vm = await buildLinkPortalsViewModel(org.id, locale, propertyId);
  const details: Record<string, SiteRowDetails> = {};
  const due: Record<string, string | null> = {};
  for (const row of vm.groups.flatMap((g) => g.rows)) {
    details[row.channel] = {
      accountLine: row.accountLine,
      checkedLine: row.checkedLine,
      capLine: null,
      forget: row.forget,
      kijijiTier: row.kijijiTier,
    };
    if (row.needsCheck || row.state === "checking") due[row.channel] = row.lastCheckedAt;
  }
  const tileStateByChannel: Record<string, string> = {};
  for (const t of tiles) tileStateByChannel[t.channel] = t.state;
  // Hidden sites never reach the client; the pure builder gets a plain map.
  for (const k of Object.keys(tileStateByChannel)) {
    if (isHiddenForOrg(k, org.id)) delete tileStateByChannel[k];
  }

  // S768: on a phone, say the sign-ins need a computer and email the link.
  // Only for accounts that can use the sign-ins; the others see the usual rows.
  const onPhone = robotSites && isPhoneUserAgent((await headers()).get("user-agent"));
  let mailedLine: string | null = null;
  if (onPhone && searchParams.mailed) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    mailedLine = sitesPhoneMailedLine(searchParams.mailed, user?.email ?? null);
  }

  // S821d: nothing connected yet. Lead with one choice, not five.
  const firstTime = !orgHasConnectedSite(tileStateByChannel);
  const backHref = propertyId
    ? `/dashboard/properties/${propertyId}?tab=distribute#distribute-header`
    : searchParams.from === "getting-started"
      ? "/dashboard/getting-started"
      : "/dashboard";

  return (
    <div className="mx-auto max-w-2xl">
      <Link href={backHref} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
        ← {propertyAddress ?? (searchParams.from === "getting-started" ? "Getting started" : "Today")}
      </Link>
      <PageHeader
        icon={<Icons.check />}
        eyebrow="Set up once"
        title="Connect your rental sites"
        subtitle={
          // S868j: accounts made from 2026-12-07 get no robot posting. They
          // still connect sites so renters' emails reach Vacantless.
          !access.addonActive && !access.legacyFreeRental
            ? `Connect a site once so renters who write there reach you here. ${HELPER_FILL_SITES}: we fill the form, you press Post. Use the helper on a computer. ${KIT_OTHER_LINE}.`
            : firstTime
            ? "Connect a site once. After that, we post your rental there and keep the ad up."
            : "Sign in to each site. After that, post a rental and it goes up on every connected site. We keep the ads up and take them down when it rents. If a site signs you out, we tell you."
        }
      />
      {firstTime ? (
        <div id="first-site" className="mt-4 rounded-xl border border-brand/30 bg-white px-4 py-3 text-sm text-gray-800">
          <p className="text-base font-semibold text-gray-900">Pick one site to begin.</p>
          <p className="mt-1">One is enough. You can add the others later.</p>
          <p className="mt-1">No account on a site yet? Open it and we make the account with you.</p>
        </div>
      ) : (
        <>
      {!access.allowed ? (
        <p className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          {access.setup || !POSTING_ADDON_ON_SALE
            ? `Your Facebook Page and Marketplace are free for every account. ${postingLineFor(access.legacyFreeRental)}`
            : "Your Facebook Page and Marketplace are free for every account. Kijiji, Rentals.ca and Zumper are posted for you with Posting, $49 a month."}{" "}
          {POSTING_ADDON_ON_SALE ? (
            <Link href={POSTING_ADDON_HREF} className="font-semibold text-brand">
              See Posting
            </Link>
          ) : null}
        </p>
      ) : null}
        </>
      )}
      {onPhone ? (
        <div className="mt-5 rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-base text-gray-900">{SITES_PHONE_LINE}</p>
          {searchParams.mailed === "1" && mailedLine ? (
            <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3" role="status">
              <p className="text-base font-semibold text-green-800">✓ {mailedLine}</p>
              <form action={emailSitesComputerLink} className="mt-2">
                {propertyId ? <input type="hidden" name="property_id" value={propertyId} /> : null}
                <SubmitButton pendingLabel="Sending..." className="text-sm text-green-800 underline disabled:opacity-60">
                  Send it again
                </SubmitButton>
              </form>
            </div>
          ) : (
            <form action={emailSitesComputerLink} className="mt-4">
              {propertyId ? <input type="hidden" name="property_id" value={propertyId} /> : null}
              <SubmitButton
                pendingLabel="Sending..."
                className="inline-flex w-full items-center justify-center rounded-lg bg-brand px-4 py-3 text-base font-medium text-white shadow-sm active:opacity-80 disabled:opacity-60"
              >
                {SITES_PHONE_BUTTON}
              </SubmitButton>
              {mailedLine ? (
                <p className="mt-3 text-sm text-amber-800" role="status">
                  {mailedLine}
                </p>
              ) : null}
            </form>
          )}
          <p className="mt-4 text-sm text-gray-600">
            From your phone you can still post to Facebook Marketplace.{" "}
            <Link href={sitesPhoneMarketplaceHref(propertyId)} className="font-semibold text-brand">
              Post on Marketplace
            </Link>
          </p>
        </div>
      ) : null}
      {onPhone ? (
        <details className="mt-5">
          <summary className="cursor-pointer text-sm text-gray-500">Show the sites anyway</summary>
          <div className="mt-3">
            <SitesRows
              input={{
                tileStateByChannel,
                postingAllowed: robotSites,
                propertyId,
                postingHref: POSTING_ADDON_HREF,
                facebookPageSkipped: Boolean(org.facebook_page_skipped_at),
                firstTime,
              }}
              signinAllHref={robotSites ? signinChainHref(propertyId) : null}
              details={details}
            />
          </div>
        </details>
      ) : (
        <div className="mt-5">
          {access.setup ? (
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Step 1</p>
          ) : null}
          <SitesRows
            input={{
              tileStateByChannel,
              postingAllowed: robotSites,
              propertyId,
              postingHref: POSTING_ADDON_HREF,
              facebookPageSkipped: Boolean(org.facebook_page_skipped_at),
                firstTime,
            }}
            signinAllHref={robotSites ? signinChainHref(propertyId) : null}
            details={details}
          />
        </div>
      )}
      {firstTime ? (
        <>
      {!access.allowed ? (
        <p className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          {access.setup || !POSTING_ADDON_ON_SALE
            ? `Your Facebook Page and Marketplace are free for every account. ${postingLineFor(access.legacyFreeRental)}`
            : "Your Facebook Page and Marketplace are free for every account. Kijiji, Rentals.ca and Zumper are posted for you with Posting, $49 a month."}{" "}
          {POSTING_ADDON_ON_SALE ? (
            <Link href={POSTING_ADDON_HREF} className="font-semibold text-brand">
              See Posting
            </Link>
          ) : null}
        </p>
      ) : null}
        </>
      ) : null}
      <SiteChecks due={due} probeEnabled={vm.probeEnabled} />
      {access.setup ? (
        // S806 (REVIEW-S805 finding 7): step 2. Renters who write on Kijiji,
        // Rentals.ca or Zumper reach Vacantless only through this.
        <section id={RENTER_EMAILS_ANCHOR} className="mt-8 scroll-mt-24">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Step 2</p>
          <PortalInboxCard orgId={org.id} />
        </section>
      ) : null}
    </div>
  );
}
