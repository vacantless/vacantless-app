"use client";

// ============================================================================
// Publish Everywhere — the one-click "Market it" surface (S630 Slice 1;
// S631 Slice 3 adds the real co-pilot handoff + concierge queue + fees).
//
// Slice 1 was RENDER-ONLY: it resolved every channel to a MODE, grouped modes
// into three honest BUCKETS, showed reach + legend, and offered the dominant
// "Publish everywhere" CTA behind a preflight confirm modal that ran the EXISTING
// publishProperty (page-live + authorized-instant autofire).
//
// Slice 3 (behind PUBLISH_EVERYWHERE_COPILOT_ENABLED) makes the "we post these
// for you" bucket actionable, reusing the existing machinery — NO new posting
// path, NO new server action, NO migration:
//   • Co-pilot-capable channels (Kijiji + FB Marketplace, the extension-fillable
//     ones) resolve into the for-you bucket and, once a distribution run exists,
//     get a real "Open posting step" deep-link to the existing co-pilot
//     sidecar (the extension co-locates the fill on the portal page). The
//     landlord signs in, covers any site fee, and taps post — we never post,
//     log in, or pay for them.
//   • "Have us post it" hands the same item to the publishing desk via the
//     existing requestConciergePublish action (which consumes one done-for-you
//     publish from the plan allowance when CONCIERGE_DESK_ENABLED).
//   • Paid self-serve sites (paid_optin) show the paid-DIRECT fee disclosure:
//     the fee is set by the site and paid with the landlord's own card at post
//     time — Vacantless never charges it, fronts it, or is the merchant.
//
// Honesty invariants carried forward: nothing posts before the confirm modal
// (KI999); "instant" is claimed ONLY for connected/authorized/accepted channels
// and "we post it for you" ONLY for channels with a real co-pilot mechanism (the
// resolver enforces both); reach "included" is instant + for-you, never the raw
// channel count; the extension/desk never posts, signs in, or pays for the
// landlord (Meta App Review commitment). With the Slice-3 flag OFF the surface
// renders exactly as Slice 1.
// ============================================================================

import { FACEBOOK_RENEW_CHECK, FACEBOOK_RENEW_HOW } from "@/lib/facebook-renew";
import { MarketplaceRow, type MarketplaceKitData } from "./marketplace-row";
import { KijijiRow, type KijijiKitData } from "./kijiji-row";
import { MoreSitesKits, SiteKitBody } from "./site-kit-row";
import type { SiteCopyKit } from "@/lib/site-copy-kits";
import { BrokerageRequestCard, type BrokerageRequestCardData } from "./brokerage-request-card";
import type { AdPreview } from "@/lib/ad-preview";
import { useState } from "react";
import { Icons } from "@/components/icons";
import { CopyLink } from "./copy-link";
import { allowChannelAndPostNow, markAdsRenewed, publishProperty, readSetLiveSiteNotes, requestConciergePublish, startSitePost } from "../actions";
import type { SetLiveSiteNote } from "@/lib/set-live-cost-line";
import { isRobotPostedChannel, robotRunsChannel } from "@/lib/posting-lanes";
import { rentersWord, shortAddress, type RentalsSlotChoice } from "@/lib/rentals-slots";
import { notePaidOnSite, retryRentalsSlot, slotDoneByHand, switchRentalsSlot } from "../distribution-actions";
import { offersIPaid } from "@/lib/paid-capture-note";
import { postingInFlight } from "@/lib/posting-in-flight";
import { LiveRefresh } from "./live-refresh";
import { siteMark } from "@/lib/site-row-facts";
import { forYouRowState, needsYouSentence } from "@/lib/for-you-row-state";
import type { SiteRowNote } from "@/lib/site-row-notes";
import { FacebookRenewLink } from "@/components/facebook-renew-link";
import { SITES_SETUP_HREF, SITE_WORD_CLASS } from "@/lib/sites-setup";
import {
  authorizeAutopilotSubmit,
  readInstantPublishDestinations,
  revokeChannelAutomation,
  stopAutopilotSubmit,
} from "../distribution-actions";
import {
  derivePublishPreflight,
  resolvePublishMode,
  isCopilotSupportedKey,
  forYouLiveState,
  liveProofUrlFromPosts,
  retiredProofUrlsFromPosts,
  type PublishMode,
  type PublishBucket,
  type PublishChannelInput,
} from "@/lib/publish-everywhere";
import {
  conciergeUsageLabel,
  POSTING_ADDON_HREF,
  POSTING_OFFER,
  POSTING_ADDON_NOTE,
  POSTING_ADDON_ON_SALE,
} from "@/lib/billing";
import { POSTING_OFFER_PROOF } from "@/lib/proof-stats";
import { channelByKey, firstRunCostLine, firstRunIsFree } from "@/lib/distribution-channels";
import type {
  DistributeChannelCard,
  GetOnlineBasics,
  ReplyInputs,
} from "./distribute-tab";

// A for-you channel's live distribution run item (once publishProperty has
// created the run). Carries what an action row needs: the sidecar deep-link id,
// the channel key, the live/queued state, whether the desk can take it over
// (plan-gated, computed in page.tsx), and the recorded live-ad link.
export type PublishEverywhereRunItem = {
  id: string;
  channel: string;
  publishStatus: string;
  mode: string;
  canConcierge: boolean;
  externalUrl: string | null;
  /** S708: the paid site's checkout the robot stopped on (pay there with the CVV). */
  checkoutUrl?: string | null;
  /** S709: the pay instruction for checkoutUrl (Kijiji: My Ads > Activate Ad). */
  checkoutHint?: string | null;
  /** S829f: which site account to sign in to before paying. */
  checkoutAccountLine?: string | null;
  /** S713d: a step only the landlord can do on the site (Zumper renter account). */
  siteSetup?: { message: string; href: string; action: string } | null;
  /** S719 (KI1303): the landlord has clicked Approve for this item. */
  approved?: boolean;
  /** S724 (V251-36): photos the site turned down on a live ad. */
  photoNote?: string | null;
  /** S785: Rentals.ca free ads full; the ads that could be switched off. */
  slotChoice?: RentalsSlotChoice | null;
  /** S785: a chosen ad is being switched off; this one posts after. */
  waitingForSlot?: boolean;
  /** S785d: that switch stopped (sign-in expired); offer to try again. */
  slotStuck?: boolean;
  /** S786: the landlord pressed "I paid"; the worker is saving the link. */
  paidPressed?: boolean;
  /** S786: why the worker could not save the paid ad's link yet. */
  captureNote?: string | null;
};

export type PublishEverywherePostingBlocker = {
  title: string;
  detail: string;
  href: string;
  action: string;
  /** S700 (dress rehearsal F12): every missing detail at once, each with its own link. */
  items?: { label: string; href: string }[];
  /** S828b: the missing details in plain words ("pet policy"), for each site row. */
  needs?: string[];
};

// --- per-channel presentation (mode -> chip) -------------------------------
// One place maps a resolved mode to its user-facing chip. No new color system:
// green = instant, indigo = we-post-for-you, gray = after-setup (same tones the
// north-star and the rest of the tab already use).
// S760: the same four words as the for-you rows (On, Posting, Needs you).
const MODE_CHIP: Record<PublishMode, { label: string; cls: string }> = {
  instant_auto: { label: "On", cls: "bg-green-50 text-green-700" },
  // S806 (REVIEW-S805 finding 8): "Posting" on a draft where nothing posts.
  // Before an ad is up the row reads Ready: it posts when the rental goes live.
  copilot_fill: { label: "Ready", cls: "bg-sky-50 text-sky-700" },
  paid_optin: { label: "Ready", cls: "bg-sky-50 text-sky-700" },
  needs_connection: { label: "Needs you", cls: "bg-amber-50 text-amber-800" },
  brokerage_gated: { label: "Via brokerage", cls: "bg-gray-100 text-gray-600" },
  planned: { label: "Coming soon", cls: "bg-gray-100 text-gray-600" },
};


// S786c: a small lettered mark per site (lib/site-row-facts SITE_MARK), in
// place of the emoji glyphs. Decorative; the label beside it names the site.
function SiteMarkBadge({ k, label, className }: { k: string; label?: string; className: string }) {
  const m = siteMark(k, label);
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center font-bold leading-none ${m.cls} ${className}`}
    >
      {m.text}
    </span>
  );
}

// Paid self-serve listing sites (a listing fee applies, paid direct to the
// site). Only matters for LIVE assisted_manual channels — a planned one still
// resolves to "planned" unless it is also co-pilot-capable (the resolver
// settles this). The label is display-only; the fee amount is set by the site.
const PAID_SITE_KEYS = new Set(["viewit", "rentfaster"]);
const PAID_SITE_LABEL: Record<string, string> = {
  viewit: "Viewit",
  rentfaster: "RentFaster",
};

// Adapt a fully-resolved channel card into the resolver's structural input.
// Channel-agnostic: reads only the card's config + account state, never a
// hard-coded channel name (adding a channel is a config row, no edit here).
// `copilotEnabled` is the Slice-3 flag: only then do we mark the extension-
// fillable channels co-pilot-capable, so with the flag off the surface resolves
// exactly as Slice 1 (FB Marketplace stays "coming soon").
function toPublishInput(
  card: DistributeChannelCard,
  copilotEnabled: boolean,
): PublishChannelInput {
  const ch = card.channel;
  return {
    key: ch.key,
    integrationStatus: ch.integrationStatus,
    connectKind: ch.connectKind,
    mode: ch.mode,
    hasFee: PAID_SITE_KEYS.has(ch.key),
    connectedAuthorized:
      card.facebookPage?.automationAuthorized === true ||
      card.instagramAccount?.automationAuthorized === true,
    feedAccepted:
      // S700 (dress rehearsal F17): a rental being IN our own feed is not the
      // site accepting the feed. inFeed flips true the moment the rental goes
      // live, which turned Rentals.ca and Zumper "Instant" for every org with
      // no partner accepted (none has, as of 2026-10-05). Only acceptance counts.
      card.partner?.status === "accepted",
    copilotSupported: copilotEnabled && isCopilotSupportedKey(ch.key),
    robotReady: card.robotReady === true,
  };
}

type ResolvedRow = {
  key: string;
  label: string;
  mode: PublishMode;
  bucket: PublishBucket;
  automationAction?: "authorize" | "revoke" | null;
  /** URL of this channel's `live` listing_posts row (hand-posted or worker-posted), or null. */
  liveProofUrl?: string | null;
  /** URLs of this channel's non-live rows; a run item pointing at one is stale (S692). */
  retiredProofUrls?: readonly string[];
  /** S702w: an authorized robot site; we already hold the sign-in. */
  alreadySignedIn?: boolean;
  /** S770: the live ad is due a renew (lib/keep-fresh), so the row offers it. */
  renewDue?: boolean;
};

// S770 (REVIEW-S770 section 3 item 2): Facebook keeps Renew inside each ad's
// "..." menu on Your listings; the helper (1.2.0+) records the press.

type InstantDestination = {
  key: string;
  label: string;
};

function ChannelAutomationAction({
  propertyId,
  row,
}: {
  propertyId: string;
  row: ResolvedRow;
}) {
  if (row.automationAction === "authorize") {
    // S734: one click authorizes and posts (allowChannelAndPostNow). Before,
    // Allow set a flag and the landlord had to find Post everywhere after.
    return (
      <form action={allowChannelAndPostNow} className="mt-1.5">
        <input type="hidden" name="property_id" value={propertyId} />
        <input type="hidden" name="channel" value={row.key} />
        <p className="mb-1 text-[11px] leading-relaxed text-amber-800">
          Post this rental here now, and again each time you post your edits.
        </p>
        <button
          type="submit"
          className="rounded-lg bg-amber-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-amber-700"
        >
          Post it here now
        </button>
      </form>
    );
  }
  if (row.automationAction === "revoke") {
    return (
      <form action={revokeChannelAutomation} className="mt-1.5">
        <input type="hidden" name="property_id" value={propertyId} />
        <input type="hidden" name="channel" value={row.key} />
        <p className="mb-1 text-[11px] leading-relaxed text-gray-500">
          We can post to this account. Turn that off and stay signed in.
        </p>
        <button
          type="submit"
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-gray-700 hover:bg-gray-50"
        >
          Turn off auto-post
        </button>
      </form>
    );
  }
  return null;
}

// S734: one Posting offer for the three robot sites, shown once under the
// list, instead of "Part of the Posting add-on. $49 a month. See Billing" on
// every locked tile (three prices per tile read as "free site, but $49").
function PostingOfferCard() {
  return (
    <li
      id="posting-offer"
      className="rounded-xl border border-indigo-200 bg-white p-4 shadow-sm"
    >
      <p className="text-sm font-semibold text-gray-900">{POSTING_OFFER.title}</p>
      <p className="mt-1 text-[12.5px] leading-relaxed text-gray-600">{POSTING_OFFER.body}</p>
      <p className="mt-1 text-[12.5px] text-gray-900">
        <span className="font-semibold">{POSTING_OFFER.price}</span> {POSTING_OFFER.fees}
      </p>
      <p className="mt-1 text-[11.5px] text-gray-500">{POSTING_OFFER_PROOF}</p>
      <a
        href={POSTING_ADDON_HREF}
        className="mt-3 inline-flex rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700"
      >
        {POSTING_OFFER.action} →
      </a>
    </li>
  );
}

// S868f: while Posting is not sold, a held robot row is the landlord's own ad.
const ADDON_CHIP = {
  label: POSTING_ADDON_ON_SALE ? "Posting add-on" : "Your own ad",
  cls: "bg-gray-100 text-gray-600",
};

function ChannelRow({
  row,
  propertyId,
  wizardEnabled = false,
  live = null,
  addonLocked = false,
  kijijiKit = null,
  siteKit = null,
}: {
  row: ResolvedRow;
  propertyId?: string;
  wizardEnabled?: boolean;
  /** S869f: the copy kit for a held site the landlord posts themselves. */
  siteKit?: SiteCopyKit | null;
  /** S868h: "Fill Kijiji for me" for an account without the Posting add-on. */
  kijijiKit?: KijijiKitData | null;
  /** S713: a robot site and the org has no Posting add-on. */
  addonLocked?: boolean;
  /** S692: the one live rule (forYouLiveState) for this row, so the rail never
   *  says "Sign in + post" about a site whose ad link is already saved. */
  live?: { isLive: boolean; liveUrl: string | null } | null;
}) {
  const isLive = live?.isLive === true;
  const locked = addonLocked && !isLive;
  const showKijiji = locked && row.key === "kijiji" && kijijiKit != null && propertyId != null;
  const chip = isLive
    ? { label: "On", cls: "bg-green-50 text-green-700" }
    : showKijiji
      ? { label: "Needs you", cls: SITE_WORD_CLASS["Needs you"] }
    : locked
      ? ADDON_CHIP
    : row.automationAction === "authorize"
      ? { label: "Needs you", cls: "bg-amber-50 text-amber-800" }
      : MODE_CHIP[row.mode];
  // S691: "Connect once" was a dead chip; it now opens the Connect sites
  // screen for this property. Every row shows what the site costs so a
  // first-time landlord can do the free ones first.
  // S705: a Facebook Page or Instagram row connects in Settings (where the
  // Connect / Disconnect controls live) and says "Connect", not "Sign in once".
  const isMetaRow = row.key === "facebook_feed" || row.key === "instagram";
  // S734: a connected Page that only needs "Allow us to post" showed the
  // "Connect" link again; it now shows "Needs your OK" over the Allow button.
  const connectHref =
    row.mode !== "needs_connection" || locked || row.automationAction === "authorize"
      ? null
      : isMetaRow
        ? "/dashboard/settings?tab=distribution#facebook-page"
        : propertyId && wizardEnabled
          ? `${SITES_SETUP_HREF}?property=${encodeURIComponent(propertyId)}`
          : null;
  const connectLabel = isMetaRow ? "Connect →" : "Sign in once →";
  const costLine =
    isLive || row.key === "site" || row.key === "email" ? null : firstRunCostLine(row.key);
  return (
    <div className="py-1.5">
      <div className="flex items-center gap-3">
        <SiteMarkBadge k={row.key} label={row.label} className="h-7 w-7 rounded-lg text-[12px]" />
        <span className="text-sm font-semibold text-gray-800">{row.label}</span>
        {isLive && live?.liveUrl ? (
          <a
            href={live.liveUrl}
            target="_blank"
            rel="noreferrer"
            className={`ml-auto rounded-full px-2.5 py-1 text-[11px] font-bold underline-offset-2 hover:underline ${chip.cls}`}
          >
            On ↗
          </a>
        ) : connectHref ? (
          <a
            href={connectHref}
            className={`ml-auto rounded-full px-2.5 py-1 text-[11px] font-bold underline-offset-2 hover:underline ${chip.cls}`}
          >
            {connectLabel}
          </a>
        ) : (
          <span
            className={`ml-auto rounded-full px-2.5 py-1 text-[11px] font-bold ${chip.cls}`}
          >
            {chip.label}
          </span>
        )}
      </div>
      {costLine ? (
        <p className="ml-10 text-[11px] leading-snug text-gray-500">{costLine}</p>
      ) : null}
      {showKijiji ? (
        <div className="ml-10">
          <KijijiRow propertyId={propertyId as string} kit={kijijiKit as KijijiKitData} />
        </div>
      ) : locked && siteKit && propertyId ? (
        <div className="ml-10">
          <SiteKitBody propertyId={propertyId} kit={siteKit} showCost={false} />
        </div>
      ) : null}

      {propertyId && row.automationAction ? (
        <div className="ml-10">
          <ChannelAutomationAction propertyId={propertyId} row={row} />
        </div>
      ) : null}
    </div>
  );
}

function automationActionForCard(
  card: DistributeChannelCard,
): ResolvedRow["automationAction"] {
  if (card.channel.mode !== "api_automatic") return null;
  const account =
    card.channel.key === "facebook_feed"
      ? card.facebookPage
      : card.channel.key === "instagram"
        ? card.instagramAccount
        : null;
  if (!account?.enabled || account.accountStatus !== "connected") return null;
  return account.automationAuthorized === true ? "revoke" : "authorize";
}

export function PublishEverywhere({
  propertyId,
  basics,
  linkIsLive,
  setupOutstanding,
  canSetLive,
  channelCards,
  replyInputs,
  totalInquiryCount,
  conciergeDeskEnabled,
  conciergeUsage,
  copilotEnabled = false,
  stepClarityLiveEnabled = false,
  runItems = [],
  postingBlocker = null,
  wizardEnabled = false,
  shownChannelKeys = null,
  marketplaceKit = null,
  kijijiKit = null,
  siteKits = [],
  brokerage = null,
  renewDueKeys = [],
  robotPostingAllowed = false,
  capNotes = {},
  roomNotes = {},
  siteFacts = {},
  siteNotes = {},
  adPreview = null,
}: {
  propertyId: string;
  basics: GetOnlineBasics;
  linkIsLive: boolean;
  setupOutstanding: number;
  canSetLive: boolean;
  channelCards: DistributeChannelCard[];
  replyInputs: ReplyInputs;
  totalInquiryCount: number;
  conciergeDeskEnabled: boolean;
  conciergeUsage: { used: number; included: number };
  copilotEnabled?: boolean;
  stepClarityLiveEnabled?: boolean;
  runItems?: PublishEverywhereRunItem[];
  postingBlocker?: PublishEverywherePostingBlocker | null;
  /** DISTRIBUTION_WIZARD_ENABLED: "Connect →" links to the wizard only when it is on. */
  wizardEnabled?: boolean;
  /**
   * SHOW_ONLY_PROVEN_CHANNELS: the channels that have actually placed an ad for
   * a customer (lib/channel-provenness). DISPLAY ONLY. Null means the rule is
   * off or could not be measured, and every channel renders as before.
   *
   * Filtering here and not at the source is deliberate: a landlord who has
   * already connected a site must still be able to post to it, and connecting
   * is how a channel earns its evidence in the first place. This hides what we
   * cannot yet stand behind; it removes nobody's account and no posting path.
   */
  shownChannelKeys?: readonly string[] | null;
  /** S712: the Facebook Marketplace kit (every org posts it from its own team). */
  marketplaceKit?: MarketplaceKitData | null;
  /** S868h: the Kijiji kit the helper fills (accounts without the Posting add-on). */
  kijijiKit?: KijijiKitData | null;
  /** S869f: copy kits for sites the landlord posts on themselves. */
  siteKits?: SiteCopyKit[];
  /** S770: site keys whose live ad is due a renew (from lib/keep-fresh). */
  renewDueKeys?: readonly string[];
  /** S735: Realtor.ca through a partner agent (a request a person answers, never a tile). */
  brokerage?: BrokerageRequestCardData | null;
  /** S713: canUseRobotPosting. False = Kijiji, Rentals.ca and Zumper show the add-on note. */
  robotPostingAllowed?: boolean;
  /** S723: per-site warning shown in the approval box (Rentals.ca free cap). */
  capNotes?: Readonly<Record<string, string>>;
  /** S786: a site this rental gave away (Rentals.ca slot switch). */
  roomNotes?: Readonly<Record<string, string>>;
  /** S786c: per live site, "4 renters · 30 days left · seen live 2 hours ago". */
  siteFacts?: Readonly<Record<string, string>>;
  /** S805: per-site choice and took-it-down notes (lib/site-row-notes). */
  siteNotes?: Readonly<Record<string, SiteRowNote>>;
  /** S724 (V251-29): the ad's facts, shown in the approval box. */
  adPreview?: AdPreview | null;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmDestinations, setConfirmDestinations] = useState<
    InstantDestination[]
  >([]);
  const [confirmDestinationsLoading, setConfirmDestinationsLoading] =
    useState(false);
  // S847c: the robot sites Post everywhere also queues (Kijiji, Zumper,
  // Rentals.ca), each with its cost, so the box no longer says "No site posts
  // yet" when it is about to post them (251 Manitoba relist, 2026-11-29).
  const [confirmSiteNotes, setConfirmSiteNotes] = useState<SetLiveSiteNote[]>([]);
  const [confirmDestinationsError, setConfirmDestinationsError] = useState<
    string | null
  >(null);

  const addressLabel = basics.address || replyInputs.address || "this rental";
  const publicLink = replyInputs.bookingUrl;

  // The record decides what is listed. An unproven channel is absent, not
  // greyed out: a disabled tile still advertises something we cannot do.
  const shownSet = shownChannelKeys == null ? null : new Set(shownChannelKeys);
  const visibleCards =
    shownSet == null
      ? channelCards
      : channelCards.filter((card) => shownSet.has(card.channel.key));

  // Resolve every channel once, then group + tally.
  const resolved: ResolvedRow[] = visibleCards.map((card) => {
    const { mode, bucket } = resolvePublishMode(
      toPublishInput(card, copilotEnabled),
    );
    return {
      key: card.channel.key,
      label: card.channel.label,
      mode,
      bucket,
      automationAction: automationActionForCard(card),
      liveProofUrl: liveProofUrlFromPosts(card.posts),
      retiredProofUrls: retiredProofUrlsFromPosts(card.posts),
      alreadySignedIn: card.robotReady === true,
      renewDue: renewDueKeys.includes(card.channel.key),
    };
  });
  const byBucket = (b: PublishBucket) => resolved.filter((r) => r.bucket === b);
  const instantRows = byBucket("instant");
  const instantDestinationsFromRows = instantRows.map(({ key, label }) => ({
    key,
    label,
  }));
  // S691: free sites first, in every list a first-time landlord reads.
  const freeFirst = (rows: ResolvedRow[]) =>
    [...rows].sort((a, b) => Number(firstRunIsFree(b.key)) - Number(firstRunIsFree(a.key)));
  const forYou = freeFirst(byBucket("for_you"));
  const setupRows = freeFirst(
    resolved.filter(
      (r) => r.mode === "needs_connection" || r.mode === "brokerage_gated",
    ),
  );
  const runItemByChannel = new Map(runItems.map((item) => [item.channel, item]));
  // S691: one live rule for the whole page (lib/publish-everywhere.ts). A site
  // posted by hand has a live listing_posts row and no run item; it is live.
  const liveStateFor = (row: ResolvedRow) =>
    forYouLiveState({
      runItem: runItemByChannel.get(row.key) ?? null,
      liveProofUrl: row.liveProofUrl ?? null,
      retiredUrls: row.retiredProofUrls ?? [],
    });
  const forYouIsLive = (row: ResolvedRow) => liveStateFor(row).isLive;
  const forYouNeedsOperatorStep = (row: ResolvedRow) => {
    // Live first: a hand-posted site has a live listing row and no run item.
    if (forYouIsLive(row)) return false;
    const item = runItemByChannel.get(row.key);
    if (item == null) return true;
    return !(
      item.mode === "concierge" &&
      (item.publishStatus === "queued" ||
        item.publishStatus === "submitting" ||
        item.publishStatus === "submitted")
    );
  };
  const firstOutstandingForYou =
    forYou.find((row) => forYouNeedsOperatorStep(row)) ?? null;
  const liveForYouAllSet =
    stepClarityLiveEnabled && linkIsLive && firstOutstandingForYou == null;
  // Count only what the landlord can actually see. A hidden channel with a
  // saved ad must not appear in "Live on N sites", or the headline points at
  // something the page does not list.
  // S705: the headline uses the SAME live rule as each site row
  // (forYouLiveState), so "Live on N sites" always matches the list below.
  // It used to count only fresh "posted" cards and read 2 while the list
  // showed 3 sites Live (an aging ad is still live).
  const proofSavedCount = resolved.filter((row) => liveStateFor(row).isLive).length;
  // S761 (REVIEW-S761 item 4): Instagram is not a rental site. It stays in
  // the list only once it is connected; before that the Page row is the way in.
  const isSiteRow = (r: ResolvedRow) =>
    r.key !== "site" &&
    r.key !== "email" &&
    r.key !== "vacantless" &&
    r.key !== "org_feed" &&
    r.key !== "network_feed" &&
    !(r.key === "instagram" && r.mode === "needs_connection");
  // Count the rows the list below shows, not the whole catalog (a landlord
  // read "On 3 of 12 sites" on Pillette 36 while the list showed five).
  const siteRowCount =
    (copilotEnabled ? forYou : []).filter(isSiteRow).length +
    [...(copilotEnabled ? [] : forYou), ...instantRows, ...setupRows].filter(isSiteRow).length;
  // S762 (REVIEW-S761 item 4): the rows below that say "Needs you", read with
  // the same rules each row uses (lib/for-you-row-state).
  const needsYouRows = (copilotEnabled ? forYou : []).filter(
    (row) =>
      forYouRowState({
        rowKey: row.key,
        item: runItemByChannel.get(row.key) ?? null,
        liveProofUrl: row.liveProofUrl ?? null,
        retiredUrls: row.retiredProofUrls ?? [],
        alreadySignedIn: row.alreadySignedIn,
        // S875: Rentals.ca is a helper site for every account now (robot retired there).
        addonLocked: isRobotPostedChannel(row.key) && (!robotPostingAllowed || !robotRunsChannel(row.key)),
        postingBlocked: Boolean(postingBlocker),
        hasMarketplaceKit: row.key === "facebook" && Boolean(marketplaceKit),
        madeRoom: Boolean(roomNotes[row.key]),
        choice: Boolean(siteNotes[row.key]?.choice),
      }).word === "Needs you",
  );
  const firstNeedsYou = needsYouRows[0] ?? null;
  // One sentence the landlord can read: how many of their sites it is on,
  // and which ones need them (S762).
  const onlineHeadline =
    proofSavedCount > 0
      ? `On ${proofSavedCount} of ${siteRowCount} ${siteRowCount === 1 ? "site" : "sites"}.${
          needsYouRows.length > 0 ? ` ${needsYouSentence(needsYouRows.map((r) => r.label))}` : ""
        }`
      : "Your Vacantless page is live.";

  const publishBlockedByBasics = setupOutstanding > 0;
  const canPublish =
    !postingBlocker && !publishBlockedByBasics && canSetLive;

  async function openConfirm() {
    setConfirmDestinations(instantDestinationsFromRows);
    setConfirmSiteNotes([]);
    setConfirmDestinationsError(null);
    setConfirmOpen(true);
    setConfirmDestinationsLoading(true);
    try {
      const [instant, notes] = await Promise.all([
        readInstantPublishDestinations(propertyId),
        readSetLiveSiteNotes(propertyId).catch(() => [] as SetLiveSiteNote[]),
      ]);
      setConfirmDestinations(instant);
      setConfirmSiteNotes(notes);
    } catch {
      setConfirmDestinationsError(
        "We could not read your account list. Close this and try again.",
      );
    } finally {
      setConfirmDestinationsLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* S786: refresh while a site is still moving, so nobody has to reload. */}
      <LiveRefresh active={postingInFlight(runItems)} />
      {/* S705: one column. The address card, the right-hand summary panel and
          the per-site "next step" box are gone: the page header already names
          the rental, and every site now appears once, in the list below. */}
      <div className="space-y-5">
        {linkIsLive ? (
          <section className="rounded-2xl border border-green-200 bg-green-50 p-6 shadow-sm">
            <span className="rounded-full bg-green-600 px-2.5 py-0.5 text-xs font-semibold text-white">
              You&apos;re online
            </span>
            <h3 className="mt-3 text-2xl font-semibold text-green-950">
              {onlineHeadline}
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-green-800">
              {proofSavedCount > 0 ? "Your Vacantless page is live too. " : ""}
              {totalInquiryCount}{" "}
              {totalInquiryCount === 1 ? "inquiry" : "inquiries"} for this
              rental so far.
            </p>

            {postingBlocker && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-white px-4 py-3">
                <div>
                  <h4 className="text-base font-semibold text-amber-950">
                    {postingBlocker.title}
                  </h4>
                  <p className="mt-0.5 text-sm text-amber-900">
                    {postingBlocker.detail}
                  </p>
                  {postingBlocker.items && postingBlocker.items.length > 1 ? (
                    <ul className="mt-1.5 flex flex-wrap gap-1.5">
                      {postingBlocker.items.map((item) => (
                        <li key={item.href + item.label}>
                          <a
                            href={item.href}
                            className="inline-flex rounded-full border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-50"
                          >
                            {item.label} →
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <a
                  href={postingBlocker.href}
                  className="inline-flex items-center gap-1 rounded-xl bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-800"
                >
                  {postingBlocker.action}
                </a>
              </div>
            )}

            {/* S762 (REVIEW-S761 item 4): one button, and only when a site
                needs the landlord. Edits reach Rentals.ca and Zumper on their
                own (S761d), so posting everything again moves under More. */}
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              {!postingBlocker && firstNeedsYou && (
                <a
                  href={`#for-you-${firstNeedsYou.key}`}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-base font-semibold text-white hover:bg-amber-700 sm:w-auto"
                >
                  Finish {firstNeedsYou.label} &rarr;
                </a>
              )}
              {!postingBlocker && proofSavedCount === 0 && (
                <button
                  type="button"
                  onClick={openConfirm}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-green-300 bg-white px-4 py-3 text-base font-semibold text-green-800 hover:bg-green-100 sm:w-auto"
                >
                  <Icons.bolt className="h-4 w-4" />
                  Post everywhere
                </button>
              )}
              {publicLink && <CopyLink url={publicLink} />}
            </div>
            {!postingBlocker && proofSavedCount > 0 && (
              <details className="mt-4 text-sm text-green-900">
                <summary className="cursor-pointer font-semibold">More</summary>
                <p className="mt-2 max-w-2xl leading-relaxed">
                  Edit the rental and Zumper updates on its own. Kijiji and Rentals.ca you edit on the site.
                </p>
                <button
                  type="button"
                  onClick={openConfirm}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-green-300 bg-white px-4 py-3 text-base font-semibold text-green-800 hover:bg-green-100 sm:w-auto"
                >
                  <Icons.bolt className="h-4 w-4" />
                  Post every site again
                </button>
              </details>
            )}
          </section>
        ) : (
          <section className="relative overflow-hidden rounded-2xl border border-emerald-900 bg-gradient-to-b from-emerald-900 to-emerald-950 p-7 text-center text-white shadow-sm">
            {/* S806 (REVIEW-S805 finding 8): one line instead of three steps that
                named a Post button, approvals and a link to confirm a landlord never sees. */}
            <p className="mx-auto mb-5 max-w-xl text-sm text-emerald-100">
              Your Vacantless page goes up and we post it to every site you connected. You pay a site only if it charges.
            </p>

            {canPublish ? (
              <button
                type="button"
                onClick={openConfirm}
                className="mx-auto flex w-full max-w-md flex-col items-center gap-0.5 rounded-2xl bg-gradient-to-b from-green-400 to-green-600 px-6 py-4 text-lg font-black text-emerald-950 shadow-lg transition hover:-translate-y-0.5"
              >
                <span className="inline-flex items-center gap-2">
                  <Icons.bolt className="h-5 w-5" />
                  Post everywhere
                </span>
                <small className="text-[12.5px] font-semibold opacity-80">
                  Free sites post as soon as they are ready
                </small>
              </button>
            ) : postingBlocker ? (
              <div className="mx-auto max-w-md rounded-xl border border-amber-200 bg-white/95 px-4 py-3 text-left">
                <p className="text-sm font-semibold text-amber-950">
                  {postingBlocker.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-900">
                  {postingBlocker.detail}
                </p>
                <a
                  href={postingBlocker.href}
                  className="mt-2 inline-flex rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50"
                >
                  {postingBlocker.action}
                </a>
              </div>
            ) : publishBlockedByBasics ? (
              <div className="mx-auto max-w-md rounded-xl border border-amber-200 bg-white/95 px-4 py-3 text-left">
                <p className="text-sm font-semibold text-amber-950">
                  Finish {setupOutstanding}{" "}
                  {setupOutstanding === 1 ? "answer" : "answers"}{" "}
                  first.
                </p>
                <a
                  href="#rental-details"
                  className="mt-2 inline-flex rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50"
                >
                  Review listing
                </a>
              </div>
            ) : (
              <div className="mx-auto max-w-md rounded-xl border border-amber-200 bg-white/95 px-4 py-3 text-left">
                <p className="text-sm font-semibold text-amber-950">
                  Review the listing status before this rental can go online.
                </p>
                <a
                  href="#rental-details"
                  className="mt-2 inline-flex rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50"
                >
                  Review listing
                </a>
              </div>
            )}
            <p className="mt-3 text-[12.5px] text-emerald-200">
              Free sites post as soon as the ad is ready. You pay a site only if it asks.
            </p>
          </section>
        )}

        {/* S705: ONE list of sites. Sites we post for you first (each with its
            one action), then every other site on one line each: connected
            sites, sites that need a sign-in, and the brokerage route. */}
        {(forYou.length > 0 || instantRows.length > 0 || setupRows.length > 0) && (
          <ForYouHandoff
            propertyId={propertyId}
            addressLabel={addressLabel}
            rows={copilotEnabled ? forYou : []}
            runItems={runItems}
            linkIsLive={linkIsLive}
            conciergeDeskEnabled={conciergeDeskEnabled}
            wizardEnabled={wizardEnabled}
            allSetSummary={liveForYouAllSet}
            postingBlocker={postingBlocker}
            listedByProfessional={String(basics.forRentBy ?? "").toLowerCase() === "professional"}
            marketplaceKit={marketplaceKit}
            kijijiKit={robotPostingAllowed ? null : kijijiKit}
            siteKits={robotPostingAllowed ? siteKits.filter((k) => !robotRunsChannel(k.key)) : siteKits}
            brokerage={brokerage}
            robotPostingAllowed={robotPostingAllowed}
            capNotes={capNotes}
            roomNotes={roomNotes}
            siteFacts={siteFacts}
            siteNotes={siteNotes}
            adPreview={adPreview}
            otherRows={[...(copilotEnabled ? [] : forYou), ...instantRows, ...setupRows].filter(isSiteRow)}
            liveStateFor={liveStateFor}
          />
        )}
      </div>

      {confirmOpen && (
          <ConfirmModal
            propertyId={propertyId}
            addressLabel={addressLabel}
            instantDestinations={confirmDestinations}
            siteNotes={confirmSiteNotes}
            instantDestinationsLoading={confirmDestinationsLoading}
            instantDestinationsError={confirmDestinationsError}
            forYouRows={
              // S732 walk-through: Facebook Marketplace is posted by the
              // landlord from the kit, never after a sign-in, so it must not
              // count as "1 site needs sign-in" in the confirm dialog.
              forYou.filter((r) => !isRobotPostedChannel(r.key) || (robotPostingAllowed && robotRunsChannel(r.key))).filter((r) => !(r.key === "facebook" && marketplaceKit))
            }
            conciergeDeskEnabled={conciergeDeskEnabled}
          conciergeUsage={conciergeUsage}
          onClose={() => setConfirmOpen(false)}
        />
      )}
    </div>
  );
}


// Slice 3 for-you handoff. Each co-pilot channel maps to its live distribution
// run item (created by publishProperty). Ready -> the honest two-tier choice:
//   • "Open posting step" opens the EXISTING co-pilot sidecar; the extension
//     co-locates the auto-fill on the portal page. The landlord signs in, covers
//     any site fee, taps post — we never post, log in, or pay for them.
//   • "Have us post it" hands the SAME item to the publishing desk via the
//     EXISTING requestConciergePublish (which spends one plan allowance when the
//     desk is enabled and records real live-ad proof before marking it live).
// Paid sites additionally disclose the paid-DIRECT fee. No run yet -> a hint to
// publish first. Live/queued -> reflect the recorded state.
function ForYouHandoff({
  propertyId,
  addressLabel,
  rows,
  runItems,
  linkIsLive,
  conciergeDeskEnabled,
  wizardEnabled = false,
  allSetSummary,
  postingBlocker,
  listedByProfessional = false,
  marketplaceKit = null,
  kijijiKit = null,
  brokerage = null,
  robotPostingAllowed = false,
  capNotes = {},
  roomNotes = {},
  siteFacts = {},
  siteNotes = {},
  adPreview = null,
  otherRows = [],
  liveStateFor,
  siteKits = [],
}: {
  /** S869f: copy kits for sites the landlord posts on themselves. */
  siteKits?: SiteCopyKit[];
  capNotes?: Readonly<Record<string, string>>;
  /** S786: a site this rental gave away (Rentals.ca slot switch). */
  roomNotes?: Readonly<Record<string, string>>;
  /** S786c: per live site, "4 renters · 30 days left · seen live 2 hours ago". */
  siteFacts?: Readonly<Record<string, string>>;
  /** S805: per-site choice and took-it-down notes (lib/site-row-notes). */
  siteNotes?: Readonly<Record<string, SiteRowNote>>;
  adPreview?: AdPreview | null;
  /** S734: the one-line rows (connected sites, sign-in sites), partitioned
   *  with the for-you rows so a locked Rentals.ca or Zumper row sits under
   *  the Posting offer, not above it. */
  otherRows?: ResolvedRow[];
  liveStateFor?: (row: ResolvedRow) => { isLive: boolean; liveUrl: string | null } | null;
  marketplaceKit?: MarketplaceKitData | null;
  kijijiKit?: KijijiKitData | null;
  brokerage?: BrokerageRequestCardData | null;
  robotPostingAllowed?: boolean;
  propertyId: string;
  addressLabel: string;
  rows: ResolvedRow[];
  runItems: PublishEverywhereRunItem[];
  linkIsLive: boolean;
  conciergeDeskEnabled: boolean;
  wizardEnabled?: boolean;
  allSetSummary: boolean;
  postingBlocker?: PublishEverywherePostingBlocker | null;
  listedByProfessional?: boolean;
}) {
  const itemByChannel = new Map(runItems.map((it) => [it.channel, it]));
  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold tracking-tight text-indigo-950">
          Your rental sites
        </h3>
      </div>
      <p className="mt-1 text-[12.5px] leading-relaxed text-indigo-900/80">
        {postingBlocker
          ? "Posting to rental sites opens once your listing has the details every site needs."
          : allSetSummary
          ? "The link to each ad is saved here. Reopen a site only when you change the listing."
          : robotPostingAllowed
          ? "We post it for you as soon as it is ready. You pay a site only if it charges."
          : POSTING_ADDON_ON_SALE
          ? "Facebook Page and Instagram post from here, free. The Marketplace kit gives you the ad to paste. Kijiji, Rentals.ca and Zumper are posted for you with the Posting add-on."
          : "Facebook Page and Instagram post from here, free. The Marketplace kit gives you the ad to paste. On Kijiji, Rentals.ca and Zumper, put your booking link in your own ad."}
      </p>
      {postingBlocker && (
        <a
          href={postingBlocker.href}
          className="mt-3 inline-flex rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-800"
        >
          {postingBlocker.action}
        </a>
      )}
      {/* S734 (review item 1): without Posting, the free sites come first
          (Marketplace kit, then the one-click Facebook Page and Instagram
          rows), then one Posting offer, then the three locked sites. With
          Posting the order is unchanged: the sites we post for you first. */}
      {(() => {
        const locked = (row: ResolvedRow) =>
          isRobotPostedChannel(row.key) && (!robotPostingAllowed || !robotRunsChannel(row.key));
        const kitsOpen = linkIsLive && !postingBlocker;
        const rowKit = (row: ResolvedRow) =>
          kitsOpen && locked(row) ? (siteKits.find((k) => k.inSiteList && k.key === row.key) ?? null) : null;
        const listed = new Set<string>([...rows, ...otherRows].map((r) => r.key));
        const moreKits = kitsOpen ? siteKits.filter((k) => !k.inSiteList && !listed.has(k.key)) : [];
        const more = <MoreSitesKits propertyId={propertyId} kits={moreKits} />;
        const renderRow = (row: ResolvedRow) => (
          <ForYouRow
            key={row.key}
            row={row}
            item={itemByChannel.get(row.key) ?? null}
            propertyId={propertyId}
            addressLabel={addressLabel}
            linkIsLive={linkIsLive}
            conciergeDeskEnabled={conciergeDeskEnabled}
            wizardEnabled={wizardEnabled}
            postingBlocked={Boolean(postingBlocker)}
            blockedNeeds={postingBlocker?.needs ?? []}
            blockedHref={postingBlocker?.href ?? null}
            listedByProfessional={listedByProfessional}
            marketplaceKit={row.key === "facebook" ? marketplaceKit : null}
            kijijiKit={row.key === "kijiji" ? kijijiKit : null}
            siteKit={rowKit(row)}
            addonLocked={locked(row)}
            capNote={capNotes[row.key] ?? null}
            roomNote={roomNotes[row.key] ?? null}
            siteFact={siteFacts[row.key] ?? null}
            siteNote={siteNotes[row.key] ?? null}
            adPreview={adPreview}
          />
        );
        const renderOther = (r: ResolvedRow) => (
          <ChannelRow
            key={r.key}
            row={r}
            propertyId={propertyId}
            wizardEnabled={wizardEnabled}
            live={liveStateFor ? liveStateFor(r) : null}
            addonLocked={locked(r)}
            kijijiKit={r.key === "kijiji" && linkIsLive ? kijijiKit : null}
            siteKit={rowKit(r)}
          />
        );
        const otherBox = (list: ResolvedRow[]) =>
          list.length > 0 ? (
            <div className="mt-3 rounded-xl border border-indigo-100 bg-white px-3 py-1">
              {list.map(renderOther)}
            </div>
          ) : null;
        const open = rows.filter((row) => !locked(row));
        const held = rows.filter(locked);
        const otherOpen = otherRows.filter((row) => !locked(row));
        const otherHeld = otherRows.filter(locked);
        if (robotPostingAllowed || (held.length === 0 && otherHeld.length === 0)) {
          return (
            <>
              <ul className="mt-3 space-y-2.5">{rows.map(renderRow)}</ul>
              {otherBox(otherRows)}
              {more}
            </>
          );
        }
        return (
          <>
            <ul className="mt-3 space-y-2.5">{open.map(renderRow)}</ul>
            {otherBox(otherOpen)}
            <ul className="mt-3 space-y-2.5">
              {!postingBlocker && POSTING_ADDON_ON_SALE && <PostingOfferCard />}
              {!postingBlocker && !POSTING_ADDON_ON_SALE && (
                <li className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-[12.5px] text-gray-700">
                  {POSTING_ADDON_NOTE}
                </li>
              )}
              {held.map(renderRow)}
            </ul>
            {otherBox(otherHeld)}
            {more}
          </>
        );
      })()}
      {conciergeDeskEnabled && !postingBlocker && (
        <p className="mt-3 text-[11px] leading-relaxed text-gray-500">
          A site shows On once the link to your ad is saved.
        </p>
      )}
      {/* S735: Realtor.ca is an MLS listing a licensed agent places, so it is
          a request under the list, never a site tile (S710 decision). */}
      {brokerage && <BrokerageRequestCard propertyId={propertyId} data={brokerage} />}
    </section>
  );
}

// One for-you channel row. Owns the approval-modal open state. Its render adapts
// to the run item's live/gate state: the worker (S553/S631) moves a handed-off
// concierge item to a gate, and this row surfaces that gate as the right action —
// a branded one-tap "Approve & publish" for the ready/payment gates, a re-connect
// for the login gate, and "we're posting it" while the worker is mid-flight. No
// gate is ever a dead end.
function ForYouRow({
  row,
  item,
  propertyId,
  addressLabel,
  linkIsLive,
  conciergeDeskEnabled,
  wizardEnabled = false,
  postingBlocked: postingBlockedProp,
  blockedNeeds = [],
  blockedHref = null,
  listedByProfessional = false,
  marketplaceKit = null,
  kijijiKit = null,
  siteKit = null,
  addonLocked = false,
  capNote = null,
  roomNote = null,
  siteFact = null,
  siteNote = null,
  adPreview = null,
}: {
  capNote?: string | null;
  roomNote?: string | null;
  siteFact?: string | null;
  siteNote?: SiteRowNote | null;
  adPreview?: AdPreview | null;
  marketplaceKit?: MarketplaceKitData | null;
  /** S868h: "Fill Kijiji for me" on a locked Kijiji row. */
  kijijiKit?: KijijiKitData | null;
  /** S869f: the copy kit on a held Rentals.ca or Zumper row. */
  siteKit?: SiteCopyKit | null;
  /** S713: a robot site and the org has no Posting add-on. */
  addonLocked?: boolean;
  row: ResolvedRow;
  item: PublishEverywhereRunItem | null;
  propertyId: string;
  addressLabel: string;
  linkIsLive: boolean;
  conciergeDeskEnabled: boolean;
  wizardEnabled?: boolean;
  postingBlocked?: boolean;
  blockedNeeds?: string[];
  blockedHref?: string | null;
  listedByProfessional?: boolean;
}) {
  const [approveOpen, setApproveOpen] = useState(false);
  // S762: the row's state lives in lib/for-you-row-state, so the green card's
  // headline reads the same rules (which sites need you).
  const {
    postingBlocked,
    isLive,
    liveUrl,
    gate,
    payAtCheckout,
    approvedRunning,
    needsApproval,
    siteSetup,
    needsConnect,
    repostable,
    working,
    preparing,
    locked,
    signinFirst,
    word,
  } = forYouRowState({
    rowKey: row.key,
    item,
    liveProofUrl: row.liveProofUrl ?? null,
    retiredUrls: row.retiredProofUrls ?? [],
    alreadySignedIn: row.alreadySignedIn,
    addonLocked,
    postingBlocked: Boolean(postingBlockedProp),
    hasMarketplaceKit: Boolean(marketplaceKit),
    madeRoom: Boolean(roomNote),
    choice: Boolean(siteNote?.choice),
  });
  const paid = row.mode === "paid_optin";
  // S868h: without the Posting add-on, the landlord posts Kijiji with the helper.
  const kijijiSelf = locked && row.key === "kijiji" && kijijiKit != null && linkIsLive && !postingBlocked;
  const stateChip = kijijiSelf
    ? { label: "Needs you", cls: SITE_WORD_CLASS["Needs you"] }
    : word === "addon"
      ? ADDON_CHIP
      : { label: word, cls: SITE_WORD_CLASS[word] };

  return (
    <li
      id={`for-you-${row.key}`}
      className="rounded-xl border border-indigo-100 bg-white p-3"
    >
      <div className="flex items-center gap-2">
        <SiteMarkBadge k={row.key} label={row.label} className="h-6 w-6 rounded-md text-[11px]" />
        <span className="text-base font-semibold text-gray-800">{row.label}</span>
        <span
          className={`ml-auto rounded-full px-2.5 py-1 text-[11px] font-bold ${stateChip.cls}`}
        >
          {stateChip.label}
        </span>
      </div>
      {!isLive && firstRunCostLine(row.key, { professional: listedByProfessional }) ? (
        <p
          className={`mt-1 text-sm leading-snug ${
            "text-gray-500"
          }`}
        >
          {firstRunCostLine(row.key, { professional: listedByProfessional })}
        </p>
      ) : null}
      {!isLive && roomNote ? (
        <p className="mt-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-base leading-relaxed text-gray-700">
          {roomNote}
        </p>
      ) : null}

      {paid && !isLive && !kijijiSelf && (
        <p className="mt-1.5 text-sm leading-relaxed text-gray-500">
          {PAID_SITE_LABEL[row.key] ?? "This site"} charges its own fee. You
          approve it here and pay the site with your own card.
        </p>
      )}

      {locked ? (
        kijijiSelf ? (
          <KijijiRow propertyId={propertyId} kit={kijijiKit as KijijiKitData} />
        ) : siteKit && linkIsLive && !postingBlocked ? (
          <SiteKitBody propertyId={propertyId} kit={siteKit} showCost={false} />
        ) : null
      ) : postingBlocked && !isLive ? (
        <p className="mt-2 text-base leading-relaxed text-indigo-900/70">
          {blockedNeeds.length > 0 ? (
            <>
              <span className="font-semibold text-amber-800">
                Needs: {blockedNeeds.join(", ")}.
              </span>{" "}
              {blockedHref ? (
                <a href={blockedHref} className="font-semibold text-indigo-700 hover:underline">
                  Add it
                </a>
              ) : null}
              {blockedHref ? ". " : ""}Sign-in and any site fee come after.
            </>
          ) : (
            <>
              Finish your listing first. Sign-in and any site fee come after the
              details are complete.
            </>
          )}
        </p>
      ) : isLive ? (
        <>
          {liveUrl ? (
            <a
              href={liveUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-base font-semibold text-green-700 hover:underline"
            >
              View live ad ↗
            </a>
          ) : (
            <p className="mt-2 text-base font-semibold text-green-700">On.</p>
          )}
          {siteFact ? <p className="mt-1 text-sm text-gray-500">{siteFact}</p> : null}
          {item?.photoNote ? (
            <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-base leading-relaxed text-amber-950">
              {item.photoNote}
            </p>
          ) : null}
          {row.renewDue && row.key === "facebook" ? (
            // S770: the header said "due a renew" while the row only said On,
            // and the renew sat under More. Now it is on the row.
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="text-base leading-relaxed text-amber-950">
                {FACEBOOK_RENEW_HOW}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <FacebookRenewLink
                  adUrl={liveUrl}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto bg-indigo-600 px-4 py-2.5 text-base font-semibold text-white hover:bg-indigo-700"
                >
                  {FACEBOOK_RENEW_CHECK} ↗
                </FacebookRenewLink>
                <form action={markAdsRenewed}>
                  <input type="hidden" name="property_id" value={propertyId} />
                  <input type="hidden" name="portal" value="facebook" />
                  <button
                    type="submit"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                  >
                    I already renewed it
                  </button>
                </form>
              </div>
            </div>
          ) : null}
        </>
      ) : marketplaceKit && linkIsLive ? (
        // S712: Marketplace is posted by the org's own team from the kit, never
        // by the desk or the robot (Facebook has no API for it).
        <MarketplaceRow propertyId={propertyId} kit={marketplaceKit} />
      ) : signinFirst ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <a
            href={`${SITES_SETUP_HREF}?property=${encodeURIComponent(propertyId)}`}
            className="inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto bg-indigo-600 px-4 py-2.5 text-base font-semibold text-white hover:bg-indigo-700"
          >
            Sign in once →
          </a>
          <span className="text-sm text-gray-500">About 2 minutes. Then we post it here on its own.</span>
        </div>
      ) : item == null || repostable ? (
        linkIsLive ? (
          <>
          {/* S740: the free-cap warning showed only inside the approval
              popup, so "Post it again" on Unit 3 gave no sign Agile already
              had all 3 free Rentals.ca listings in use. */}
          {siteNote?.dropLine ? (
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-base leading-relaxed text-amber-950">
              {siteNote.dropLine}
            </p>
          ) : null}
          {capNote ? (
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-base leading-relaxed text-amber-950">
              {capNote}
            </p>
          ) : siteNote?.choiceLine && !roomNote ? (
            <p className="mt-2 text-base leading-relaxed text-gray-600">{siteNote.choiceLine}</p>
          ) : null}
          <form
            action={startSitePost}
            className="mt-2 flex flex-wrap items-center gap-2"
          >
            <input type="hidden" name="property_id" value={propertyId} />
            <input type="hidden" name="channel" value={row.key} />
            <button
              type="submit"
              className={
                roomNote || (siteNote?.choice && !siteNote?.dropLine)
                  ? "inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto border border-gray-300 bg-white px-4 py-2.5 text-base font-semibold text-gray-700 hover:bg-gray-50"
                  : "inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto bg-indigo-600 px-4 py-2.5 text-base font-semibold text-white hover:bg-indigo-700"
              }
            >
              {siteNote?.dropLine || repostable
                ? siteNote?.choiceButton
                  ? `Post it again, ${siteNote.choiceButton.replace(/^Post here, /, "")} →`
                  : "Post it again →"
                : siteNote?.choiceButton
                  ? `${siteNote.choiceButton} →`
                  : "Post here →"}
            </button>
          </form>
          </>
        ) : (
          <p className="mt-2 text-base text-gray-500">
            Post first, then come back to this step.
          </p>
        )
      ) : payAtCheckout && item?.checkoutUrl && item.captureNote ? (
        // S786: the worker could not save the paid ad's link; say why.
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
          <p className="text-base leading-relaxed text-amber-950">{item.captureNote}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {/sign-in/i.test(item.captureNote) ? (
              <a
                href={`/dashboard/site-signin/${row.key}`}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
              >
                Sign in to {PAID_SITE_LABEL[row.key] ?? row.label}
              </a>
            ) : (
              <a
                href="#get-online-more"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
              >
                Paste the ad&apos;s link
              </a>
            )}
            <a
              href={item.checkoutUrl}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-semibold text-emerald-800 hover:underline"
            >
              Not paid yet? Pay on {PAID_SITE_LABEL[row.key] ?? row.label} ↗
            </a>
          </div>
        </div>
      ) : payAtCheckout && item?.checkoutUrl && item.paidPressed ? (
        // S786: "I paid" pressed; paid-capture is saving the link.
        <div className="mt-2">
          <p className="text-base text-emerald-800">
            Thanks. We&apos;re saving the link from {PAID_SITE_LABEL[row.key] ?? row.label} now. It usually takes a few
            minutes, and this page updates by itself.
          </p>
          <a
            href={item.checkoutUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-flex text-sm font-semibold text-emerald-800 hover:underline"
          >
            Not paid yet? Pay on {PAID_SITE_LABEL[row.key] ?? row.label} ↗
          </a>
        </div>
      ) : payAtCheckout && item?.checkoutUrl ? (
        <div className="mt-2">
          <p className="text-base text-emerald-800">
            {item.checkoutHint ??
              "Your ad is built and waiting at checkout. You pay only when you press Pay. Pick your saved card, type its security code and press Pay."}
          </p>
          {item.checkoutAccountLine ? (
            <p className="mt-1 text-base font-medium text-emerald-900">{item.checkoutAccountLine}</p>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <a
              href={item.checkoutUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
            >
              Pay on {PAID_SITE_LABEL[row.key] ?? row.label} ↗
            </a>
            {offersIPaid(row.key) ? (
              // S786: wakes paid-capture now instead of its 2-hourly run.
              <form action={notePaidOnSite}>
                <input type="hidden" name="property_id" value={propertyId} />
                <input type="hidden" name="item_id" value={item.id} />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-base font-semibold text-emerald-800 hover:bg-emerald-50"
                >
                  I paid
                </button>
              </form>
            ) : null}
          </div>
        </div>
      ) : needsApproval ? (
        <div className="mt-2">
          {item?.slotChoice ? (
            <RentalsSlotChooser propertyId={propertyId} itemId={item.id} choice={item.slotChoice} />
          ) : siteSetup ? (
            <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="text-base leading-relaxed text-amber-950">{siteSetup.message}</p>
              <a
                href={siteSetup.href}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex items-center gap-1 text-base font-semibold text-amber-900 hover:underline"
              >
                {siteSetup.action} ↗
              </a>
            </div>
          ) : (
          <p className="text-base text-emerald-800">
            Your ad is ready. Approve it to post
            {paid ? " and cover the fee" : ""}.
          </p>
          )}
          {item?.slotStuck ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <form action={retryRentalsSlot}>
                <input type="hidden" name="property_id" value={propertyId} />
                <input type="hidden" name="item_id" value={item.id} />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
                >
                  Try the switch again
                </button>
              </form>
              {/* S786: our message says "turn it off yourself"; this makes that path finish. */}
              <form action={slotDoneByHand}>
                <input type="hidden" name="property_id" value={propertyId} />
                <input type="hidden" name="item_id" value={item.id} />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-base font-semibold text-gray-700 hover:bg-gray-50"
                >
                  I turned it off
                </button>
              </form>
            </div>
          ) : null}
          {item?.slotChoice || item?.waitingForSlot ? null : (
          <button
            type="button"
            onClick={() => setApproveOpen(true)}
            className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
          >
            Approve and post →
          </button>
          )}
        </div>
      ) : needsConnect ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <a
            href={
              wizardEnabled
                ? `${SITES_SETUP_HREF}?property=${encodeURIComponent(propertyId)}`
                : `/dashboard/settings?tab=distribution#channel-${row.key}`
            }
            className="inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto bg-indigo-600 px-4 py-2.5 text-base font-semibold text-white hover:bg-indigo-700"
          >
            Sign in once →
          </a>
          <span className="text-sm text-gray-500">
            Or{" "}
            <a href="#ad-wording" className="underline">
              copy the ad wording
            </a>{" "}
            and post it on the site.
          </span>
        </div>
      ) : preparing ? (
        <p className="mt-2 text-base text-amber-800">
          We&apos;re filling in the ad. Free sites post when it is ready. A
          paid site waits for you here. Most sites take up to 15 minutes.
          This page updates by itself.
        </p>
      ) : working ? (
        <div className="mt-2">
          <p className="text-base text-amber-800">
            We&apos;re posting this now and will bring back the live link here.
          </p>
          {item?.approved === true && (
            // S724 (V251-32): the landlord can take the approval back at any time.
            <form action={stopAutopilotSubmit} className="mt-1.5">
              <input type="hidden" name="property_id" value={propertyId} />
              <input type="hidden" name="item_id" value={item.id} />
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto border border-gray-300 bg-white px-4 py-2.5 text-base font-semibold text-gray-700 hover:bg-gray-50"
              >
                Stop this post
              </button>
            </form>
          )}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {conciergeDeskEnabled && item.canConcierge ? (
            <form action={requestConciergePublish}>
              <input type="hidden" name="property_id" value={propertyId} />
              <input type="hidden" name="item_id" value={item.id} />
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg sm:w-auto bg-indigo-600 px-4 py-2.5 text-base font-semibold text-white hover:bg-indigo-700"
              >
                {isRobotPostedChannel(row.key) ? "Post it for me →" : "Have us post it →"}
              </button>
            </form>
          ) : (
            <p className="text-base text-gray-500">
              We post this site for you.{" "}
              <a href="/dashboard/billing" className="font-semibold text-indigo-700 hover:underline">
                Turn that on →
              </a>
            </p>
          )}
        </div>
      )}

      {approveOpen && item != null && !locked && (
        <ApprovalModal
          propertyId={propertyId}
          itemId={item.id}
          channelLabel={row.label}
          addressLabel={addressLabel}
          paid={paid}
          siteLabel={PAID_SITE_LABEL[row.key] ?? row.label}
          capNote={capNote}
          adPreview={adPreview}
          onClose={() => setApproveOpen(false)}
        />
      )}
    </li>
  );
}

// The branded one-tap approval that turns a prepared concierge post into a live
// ad. Paid sites require standing spend authorization on the org/channel account
// row before this action will approve the prepared post. Posts through the
// EXISTING authorizeAutopilotSubmit; nothing is posted or charged before this
// tap, and a real live-ad link is recorded before Live.
function ApprovalModal({
  propertyId,
  itemId,
  channelLabel,
  addressLabel,
  paid,
  siteLabel,
  capNote = null,
  adPreview = null,
  onClose,
}: {
  propertyId: string;
  itemId: string;
  channelLabel: string;
  addressLabel: string;
  paid: boolean;
  siteLabel: string;
  capNote?: string | null;
  adPreview?: AdPreview | null;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
          Ready to post
        </span>
        <h3 className="mt-2 text-lg font-semibold tracking-tight text-gray-950">
          Post to {channelLabel}
        </h3>
        <p className="mt-1 text-sm text-gray-600">
          Your {addressLabel} ad is ready for {channelLabel}. Approve it once.
          The link to your ad comes back here.
        </p>

        {adPreview && (
          <div className="mt-3 rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-3">
            {adPreview.title && (
              <p className="text-[13px] font-semibold leading-snug text-gray-900">{adPreview.title}</p>
            )}
            <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
              {adPreview.facts.map((fact) => (
                <div key={fact.label} className="contents">
                  <dt className="text-gray-500">{fact.label}</dt>
                  <dd className={fact.missing ? "font-medium text-amber-800" : "text-gray-900"}>{fact.value}</dd>
                </div>
              ))}
            </dl>
            {adPreview.descriptionStart && (
              <p className="mt-2 text-[12px] leading-relaxed text-gray-600">{adPreview.descriptionStart}</p>
            )}
            <p className="mt-2 text-[11px] text-gray-500">
              Something wrong? Cancel and fix it on this rental first.
            </p>
          </div>
        )}

        {paid && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-amber-950">
            {siteLabel} charges its own fee. You pay {siteLabel} with the card
            you keep there.
          </div>
        )}

        {capNote && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-amber-950">
            {capNote}
          </div>
        )}

        <form action={authorizeAutopilotSubmit} className="mt-4 flex gap-2.5">
          <input type="hidden" name="property_id" value={propertyId} />
          <input type="hidden" name="item_id" value={itemId} />
          <button
            type="submit"
            className="flex-1 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-700"
          >
            {paid ? "Approve the post" : "Approve and post"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
        </form>
        <p className="mt-3 text-center text-[11px] text-gray-400">
          We save the link to your ad before it shows as On. A paid site is
          ready to pay about 5 minutes after you approve. We email you then.
        </p>
      </div>
    </div>
  );
}

// The mandatory preflight gate: nothing posts before the operator sees this.
// The primary action is the EXISTING publishProperty server action (page-live +
// current authorized-instant autofire) — identical to the old Simple hero. The
// for-you handoff itself happens after publish, in ForYouHandoff above.
function ConfirmModal({
  propertyId,
  addressLabel,
  instantDestinations,
  siteNotes,
  instantDestinationsLoading,
  instantDestinationsError,
  forYouRows,
  conciergeDeskEnabled,
  conciergeUsage,
  onClose,
}: {
  propertyId: string;
  addressLabel: string;
  instantDestinations: InstantDestination[];
  siteNotes: SetLiveSiteNote[];
  instantDestinationsLoading: boolean;
  instantDestinationsError: string | null;
  forYouRows: ResolvedRow[];
  conciergeDeskEnabled: boolean;
  conciergeUsage: { used: number; included: number };
  onClose: () => void;
}) {
  const preflight = derivePublishPreflight(forYouRows);
  // S724 (V251-25): count real sites only. The Vacantless page is yours and
  // inquiry emails go to you; neither is a rental site.
  const siteCount = instantDestinations.length + siteNotes.length;
  const liveNowText =
    siteCount === 0
      ? "Posted now: your Vacantless page"
      : `Posted now: your Vacantless page and ${siteCount === 1 ? "1 connected site" : `${siteCount} connected sites`}`;
  const signInText =
    preflight.signInNeeded.length === 1
      ? "1 site needs sign-in"
      : `${preflight.signInNeeded.length} sites need sign-in`;
  const paidRobot = siteNotes.filter((n) => n.paid).length;
  const feeText =
    paidRobot > 0
      ? paidRobot === 1
        ? "1 site asks for a fee at its checkout"
        : `${paidRobot} sites ask for a fee at their checkout`
      : preflight.feeChannels.length === 0
      ? "no site fees now"
      : preflight.feeChannels.length === 1
        ? "1 site may ask for a fee"
        : `${preflight.feeChannels.length} sites may ask for a fee`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-auto rounded-2xl bg-white p-6 shadow-2xl">
        <h3 className="text-lg font-semibold tracking-tight text-gray-950">
          Post {addressLabel}
        </h3>
        <p className="mt-1 text-sm text-gray-500">
          {liveNowText} · {signInText} · {feeText}.
        </p>
        <p className="mt-1 text-xs text-gray-400">
          Free sites post as soon as the ad is ready. You pay a site only if it asks.
        </p>

        <div className="my-3.5 rounded-xl border border-gray-200 px-3">
          <div className="flex items-center gap-2 border-b border-gray-100 py-2.5 text-[13px]">
            🌐 Vacantless page
            <span className="ml-auto text-[10px] font-black tracking-wide text-green-700">
              On
            </span>
          </div>
          <div className="flex items-center gap-2 border-b border-gray-100 py-2.5 text-[13px]">
            ✉️ New inquiries emailed to you
            <span className="ml-auto text-[10px] font-black tracking-wide text-green-700">
              On
            </span>
          </div>
          {instantDestinationsLoading ? (
            <div className="border-b border-gray-100 py-2.5 text-[13px] text-gray-600">
              Refreshing connected accounts...
            </div>
          ) : instantDestinations.length + siteNotes.length > 0 ? (
            <>
            {instantDestinations.map((r) => (
              <div
                key={r.key}
                className="flex items-center gap-2 border-b border-gray-100 py-2.5 text-[13px]"
              >
                <SiteMarkBadge k={r.key} label={r.label} className="h-5 w-5 rounded text-[10px]" /> {r.label}
                <span className="ml-auto text-[10px] font-black tracking-wide text-green-700">
                  On
                </span>
              </div>
            ))}
            {siteNotes.map((n) => (
              <div
                key={n.key}
                className="flex items-start gap-2 border-b border-gray-100 py-2.5 text-[13px]"
              >
                <SiteMarkBadge k={n.key} label={n.label} className="h-5 w-5 rounded text-[10px]" /> {n.label}
                <span className={`ml-auto text-right text-[11px] ${n.paid || n.capReached ? "font-semibold text-amber-800" : "text-gray-600"}`}>
                  {n.note}
                </span>
              </div>
            ))}
            </>
          ) : (
            <div className="border-b border-gray-100 py-2.5 text-[13px] text-gray-600">
              No site posts yet.
            </div>
          )}
        </div>

        {instantDestinationsError && (
          <p className="my-3.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-amber-950">
            {instantDestinationsError}
          </p>
        )}

        {preflight.signInNeeded.length > 0 && (
          <div className="my-3.5 rounded-xl border border-indigo-100 bg-indigo-50 px-3.5 py-3">
            <p className="text-[12.5px] font-semibold text-indigo-950">
              Quick sign-in
            </p>
            <div className="mt-2 space-y-1.5">
              {preflight.signInNeeded.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center gap-2 text-[13px] text-indigo-950"
                >
                  <SiteMarkBadge k={row.key} label={row.label} className="h-6 w-6 rounded-md text-[11px]" />
                  <span className="font-semibold">{row.label}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-indigo-900/80">
              Sign in to each site once. After that we post for you. We never
              see your password.
            </p>
          </div>
        )}

        {preflight.feeChannels.length > 0 && (
          <div className="my-3.5 rounded-xl border border-gray-200 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3 text-[12.5px] text-gray-700">
              <span>Site fees</span>
              <span className="text-right font-semibold text-gray-950">
                Paid on the site
              </span>
            </div>
            <div className="mt-3 space-y-2">
              {preflight.feeChannels.map((row) => (
                <div
                  key={row.key}
                  className="flex items-start gap-2 rounded-lg border border-gray-200 px-3 py-2 text-[12.5px] text-gray-700"
                >
                  <SiteMarkBadge k={row.key} label={row.label} className="h-6 w-6 rounded-md text-[11px]" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-gray-900">
                      {row.label}
                    </span>
                    <span className="block text-xs text-gray-500">
                      {row.feeLabel} · you add it after this
                    </span>
                  </span>
                </div>
              ))}
              <p className="text-[11.5px] leading-relaxed text-gray-500">
                You add and pay these sites yourself, with your own card,
                after this step.
              </p>
            </div>
          </div>
        )}

        {conciergeDeskEnabled && (
          <div className="my-3.5 flex items-center gap-2.5 rounded-xl bg-green-50 px-3.5 py-3 text-[13px] text-gray-700">
            <span className="text-lg">✅</span>
            <span>{conciergeUsageLabel(conciergeUsage)}.</span>
          </div>
        )}

        <form action={publishProperty} className="mt-4 flex gap-2.5">
          <input type="hidden" name="id" value={propertyId} />
          <button
            type="submit"
            disabled={
              instantDestinationsLoading || Boolean(instantDestinationsError)
            }
            className="flex-1 rounded-xl bg-gradient-to-b from-green-400 to-green-600 px-4 py-3 text-sm font-black text-emerald-950 hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Post everywhere
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
        </form>

        <p className="mt-3 text-center text-[11px] text-gray-400">
          After this, any site that needs you shows one button. Sign in, pay
          the site, then save the link.
        </p>
      </div>
    </div>
  );
}

// S785: the Rentals.ca free ads are full. List the ads holding the free slots,
// weakest first (fewest Rentals.ca renters in 30 days), each with one button.
// S786: the button asks once before a live ad comes down ("Yes, switch").
function RentalsSlotChooser({
  propertyId,
  itemId,
  choice,
}: {
  propertyId: string;
  itemId: string;
  choice: RentalsSlotChoice;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
      <p className="text-base leading-relaxed text-amber-950">
        Your Rentals.ca free ads are all in use. Switch one off and this ad goes up in its place. Renters each one
        brought from Rentals.ca in the last 30 days:
      </p>
      <ul className="mt-2 space-y-2">
        {choice.ads.map((ad, i) => (
          <li key={ad.listingPostId} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-base text-amber-950">
              {shortAddress(ad.address)}: {rentersWord(ad.renters30)}
              {i === 0 ? <span className="ml-2 rounded bg-amber-200 px-1.5 text-sm font-semibold">fewest</span> : null}
            </span>
            {picked === ad.listingPostId ? (
              <form action={switchRentalsSlot} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="property_id" value={propertyId} />
                <input type="hidden" name="item_id" value={itemId} />
                <input type="hidden" name="weak_listing_post_id" value={ad.listingPostId} />
                <span className="text-sm text-amber-950">
                  Take {shortAddress(ad.address)} off Rentals.ca?
                </span>
                <button
                  type="submit"
                  className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
                >
                  Yes, switch
                </button>
                <button
                  type="button"
                  onClick={() => setPicked(null)}
                  className="inline-flex items-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-base font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setPicked(ad.listingPostId)}
                className={
                  i === 0
                    ? "inline-flex items-center rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-semibold text-white hover:bg-emerald-700"
                    : "inline-flex items-center rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-base font-semibold text-amber-900 hover:bg-amber-100"
                }
              >
                Switch {shortAddress(ad.address)} off and post this one
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-amber-900">
        Its renters stay in Vacantless, and its other sites stay on. Post it to Rentals.ca again when a slot is free.
      </p>
      {choice.otherUsed > 0 ? (
        <p className="mt-2 text-sm text-amber-900">
          {choice.otherUsed === 1 ? "1 more free ad is" : `${choice.otherUsed} more free ads are`} used by
          ads posted from another Vacantless account with the same Rentals.ca sign-in. Those stay as they are.
        </p>
      ) : null}
    </div>
  );
}
