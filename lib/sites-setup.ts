// ============================================================================
// sites-setup (S760). The one-time "Connect your rental sites" step.
//
// A new landlord met six site rows with six different verbs ("Add this site",
// "Fill Marketplace for me", "Post it again", "Turn off auto-post", "Sign in
// once", "Connect") and no moment that said what to do once so that every
// rental they add is posted when they press Set Live. This module turns the
// tile states the app already computes (lib/distribution-channel-tile-statuses)
// into five rows with one state each, and one summary line. Pure: no I/O.
// ============================================================================

import { isRobotPostedChannel, robotRunsChannel } from "@/lib/posting-lanes";

/** S875: the landlord-account sites in their row order (Rentals.ca kept, as an own-ad row). */
const SITES_ROW_ORDER: readonly SiteSigninChannel[] = ["kijiji", "rentals_ca", "zumper"];
import { POSTING_ADDON_ON_SALE } from "@/lib/billing";
import { SITE_SIGNIN_ORDER, signinNeeded, siteSigninHref, type SiteSigninChannel } from "@/lib/site-signin";
import { MARKETPLACE_HELPER_INSTALL_URL } from "@/lib/marketplace-helper";

export const SITES_SETUP_HREF = "/dashboard/sites";

/** One state per site, the same four words everywhere. */
export type SiteSetupState = "on" | "needs_you" | "checking" | "with_posting";

export type SiteSetupRow = {
  key: SiteSigninChannel | "facebook_feed" | "facebook_marketplace";
  label: string;
  state: SiteSetupState;
  /** The one-line status under the name. */
  line: string;
  /** The single action for a row that needs the landlord; null otherwise. */
  action: { label: string; href: string; external?: boolean } | null;
  /** A short note under the action (Zumper's ID check, the helper's one rule). */
  note: string | null;
  /** S770: a second, quieter choice on the row ("I don't have a Page"). */
  secondary?: { label: string; kind: "skip_facebook_page" } | null;
};

export type SitesSetupInput = {
  /** Tile state by channel key (linked, not_linked, dead_session, checking, ...). */
  tileStateByChannel: Readonly<Record<string, string | null | undefined>>;
  /** The org has the Posting add-on (robot sites post for it). */
  postingAllowed: boolean;
  /** true/false once this browser has asked the helper; null before it answers or on a phone. */
  helperInstalled: boolean | null;
  /** Hidden sites for this org (lib/posting-lanes isHiddenForOrg). */
  hiddenFor?: (channel: string) => boolean;
  /** Carry the rental the landlord came from into the sign-in links. */
  propertyId?: string | null;
  /** The Posting add-on's Billing anchor. */
  postingHref: string;
  /** S770: the landlord said they have no Facebook Page (organizations.facebook_page_skipped_at). */
  facebookPageSkipped?: boolean;
  /**
   * S821d: nothing is connected yet. Each site row then opens its own page,
   * where "Make my account" sits beside sign-in, and the page hides the
   * button that walks all three sites in a row. One site is enough to begin.
   */
  firstTime?: boolean;
};

export type SitesSetup = {
  rows: SiteSetupRow[];
  connectedCount: number;
  total: number;
  /** "3 of 5 connected" */
  progress: string;
  /** The one line under the title. */
  summary: string;
  /** True once at least one site is On: the onboarding step counts as done. */
  done: boolean;
  /** The first robot site that still needs a sign-in, for the "Sign in to all" button. */
  nextSignin: SiteSigninChannel | null;
  /** S770: true when the Facebook Page row was skipped and is out of the list. */
  facebookPageSkipped: boolean;
};

const ROBOT_LABEL: Record<SiteSigninChannel, string> = {
  kijiji: "Kijiji",
  rentals_ca: "Rentals.ca",
  zumper: "Zumper + PadMapper",
};

const ROBOT_FREE_LINE: Record<SiteSigninChannel, string> = {
  kijiji: "1 free ad per personal account, then $33.84 each, paid on Kijiji.",
  rentals_ca: "Free for up to 3 listings per account.",
  zumper: "Free for up to 5 listings per account.",
};

export function signinChainHref(propertyId?: string | null): string {
  return propertyId ? `/dashboard/site-signin?property=${encodeURIComponent(propertyId)}` : "/dashboard/site-signin";
}

export function buildSitesSetup(input: SitesSetupInput): SitesSetup {
  const hidden = input.hiddenFor ?? (() => false);
  const rows: SiteSetupRow[] = [];

  // 1. Facebook Page: one secure button, posts by API, free on every plan.
  const page = input.tileStateByChannel.facebook_feed;
  // S770: a linked Page always wins over the skip stamp.
  const facebookPageSkipped = input.facebookPageSkipped === true && page !== "linked";
  if (!hidden("facebook_feed") && !facebookPageSkipped) {
    if (page === "linked") {
      rows.push({
        key: "facebook_feed",
        label: "Facebook Page",
        state: "on",
        line: "Connected. Every rental you post goes up here on its own.",
        action: null,
        note: null,
      });
    } else if (page === "connected_needs_authorization") {
      rows.push({
        key: "facebook_feed",
        label: "Facebook Page",
        state: "needs_you",
        line: "Connected. Let us post to it.",
        action: { label: "Allow posting", href: "/dashboard/settings?tab=distribution#channel-facebook_feed" },
        note: null,
      });
    } else if (page === "checking") {
      rows.push({
        key: "facebook_feed",
        label: "Facebook Page",
        state: "checking",
        line: "Checking the connection. A few minutes.",
        action: null,
        note: null,
      });
    } else {
      rows.push({
        key: "facebook_feed",
        label: "Facebook Page",
        state: "needs_you",
        line: "Free. One secure button, then we post every rental to your Page.",
        action: { label: "Connect", href: "/api/integrations/facebook/connect" },
        note: null,
        // S770 (REVIEW-S770 section 3 item 3): no Page is a fine answer.
        secondary: { label: "I don't have a Facebook Page", kind: "skip_facebook_page" },
      });
    }
  }

  // 2. Marketplace: the helper on this computer; Facebook makes a person press Post.
  if (!hidden("facebook_marketplace")) {
    if (input.helperInstalled === true) {
      rows.push({
        key: "facebook_marketplace",
        label: "Facebook Marketplace",
        state: "on",
        line: "The helper is in your Chrome. One click fills the ad and photos; you press Facebook's Post button.",
        action: null,
        // S817d: posting is on the computer; replies are on the phone.
        note: "Renters write back in Messenger. Answer them from Quick replies on your phone.",
      });
    } else if (input.helperInstalled === false) {
      rows.push({
        key: "facebook_marketplace",
        label: "Facebook Marketplace",
        state: "needs_you",
        line: "Free. Install the helper once, about 20 seconds.",
        action: { label: "Install the helper", href: MARKETPLACE_HELPER_INSTALL_URL, external: true },
        note: "Facebook only lets a person press Post on Marketplace. The helper fills the ad and photos; you press Post.",
      });
    } else {
      rows.push({
        key: "facebook_marketplace",
        label: "Facebook Marketplace",
        state: "needs_you",
        line: "Free. On a computer, install the helper once, about 20 seconds.",
        action: { label: "Install the helper", href: MARKETPLACE_HELPER_INSTALL_URL, external: true },
        note: "On your phone, the Marketplace kit on each rental does the same job.",
      });
    }
  }

  // 3-5. The robot sites, in the sign-in order.
  // S875: Rentals.ca keeps its row, but the robot no longer runs it, so every
  // account gets the own-ad row for it (no sign-in, no "we post it").
  let nextSignin: SiteSigninChannel | null = null;
  for (const key of SITES_ROW_ORDER) {
    if (hidden(key)) continue;
    // No tile row yet (a brand-new org) means not signed in.
    const state = input.tileStateByChannel[key] ?? "not_linked";
    if (!input.postingAllowed || !robotRunsChannel(key)) {
      rows.push({
        key,
        label: ROBOT_LABEL[key],
        state: "with_posting",
        // S868f: Posting is offered only while it is on sale.
        line: POSTING_ADDON_ON_SALE
          ? `With Posting, $49 a month. ${ROBOT_FREE_LINE[key]}`
          : `Put your booking link in your own ad. ${ROBOT_FREE_LINE[key]}`,
        action: POSTING_ADDON_ON_SALE ? { label: "Add Posting", href: input.postingHref } : null,
        note: null,
      });
      continue;
    }
    if (state === "checking") {
      rows.push({ key, label: ROBOT_LABEL[key], state: "checking", line: "Checking your sign-in. A few minutes.", action: null, note: null });
      continue;
    }
    if (!signinNeeded(state)) {
      rows.push({
        key,
        label: ROBOT_LABEL[key],
        state: "on",
        line: `Signed in. We post, renew and take down your ads here. ${ROBOT_FREE_LINE[key]}`,
        action: null,
        note: null,
      });
      continue;
    }
    if (!nextSignin) nextSignin = key;
    // S811 (REVIEW-S805 finding 11): Zumper's ID check can take a day and
    // blocks posting, so a Zumper that was never signed in says so first and
    // moves to the top of the robot sites. A Zumper sign-in that ended does
    // not move: its ID check is already done.
    const zumperFirst = key === "zumper" && state !== "dead_session";
    const row: SiteSetupRow = {
      key,
      label: ROBOT_LABEL[key],
      state: "needs_you",
      line:
        state === "dead_session"
          ? "Your sign-in ended. Sign in again, about 2 minutes."
          : zumperFirst
            ? `Do this one today: Zumper checks your ID, which can take a day. ${ROBOT_FREE_LINE[key]}`
            : `Sign in once, about 2 minutes. ${ROBOT_FREE_LINE[key]}`,
      action:
        input.firstTime && state !== "dead_session"
          ? { label: "Sign in or make my account", href: siteSigninHref(key, input.propertyId) }
          : { label: state === "dead_session" ? "Sign in again" : "Sign in once", href: signinChainHref(input.propertyId) },
      note: zumperFirst ? "Make your Zumper landlord account and send your ID on Zumper today. Sign in here once Zumper approves you." : null,
    };
    if (zumperFirst) {
      const firstRobot = rows.findIndex((r) => (SITES_ROW_ORDER as readonly string[]).includes(r.key));
      if (firstRobot === -1) rows.push(row);
      else rows.splice(firstRobot, 0, row);
    } else {
      rows.push(row);
    }
  }

  const connectedCount = rows.filter((r) => r.state === "on").length;
  const total = rows.length;
  const needs = rows.filter((r) => r.state === "needs_you").length;
  const withPosting = rows.filter((r) => r.state === "with_posting").length;
  const summary =
    total === 0
      ? "No sites to connect."
      : connectedCount === total
        ? "Every site is connected. Post a rental and it goes up on each one."
        : needs === 0 && withPosting > 0
          ? POSTING_ADDON_ON_SALE
            ? "Your free sites are connected. Add Posting and we post to the other three for you."
            : withPosting === 3
              ? "Your free sites are connected. On the other three, put your booking link in your own ads."
              : // S875: name the own-ad sites (an account with the robot has Rentals.ca only).
                `Your free sites are connected. On ${rows
                  .filter((r) => r.state === "with_posting")
                  .map((r) => r.label)
                  .join(" and ")}, put your booking link in your own ${withPosting === 1 ? "ad" : "ads"}.`
          : "Do this once. Some sites sign you out every few weeks, and we tell you when.";

  return {
    rows,
    connectedCount,
    total,
    progress: `${connectedCount} of ${total} connected`,
    summary,
    done: connectedCount > 0,
    nextSignin,
    facebookPageSkipped,
  };
}

/** Server-side "has this org connected at least one site" for the onboarding checklist (the helper is browser-only and not counted). */
export function orgHasConnectedSite(
  tileStateByChannel: Readonly<Record<string, string | null | undefined>>,
): boolean {
  if (tileStateByChannel.facebook_feed === "linked") return true;
  return SITE_SIGNIN_ORDER.some((k) => tileStateByChannel[k] != null && !signinNeeded(tileStateByChannel[k]) && tileStateByChannel[k] !== "checking");
}

/** The words a site can read on a rental's Get online tab (S805 added Your choice). */
export type SiteWord = "On" | "Posting" | "Needs you" | "Your choice" | "Off";
export const SITE_WORD_CLASS: Record<SiteWord, string> = {
  "Your choice": "bg-gray-100 text-gray-700",
  On: "bg-green-50 text-green-700",
  Posting: "bg-sky-50 text-sky-700",
  "Needs you": "bg-amber-50 text-amber-800",
  Off: "bg-gray-100 text-gray-600",
};

export function isRobotSite(key: string): boolean {
  return isRobotPostedChannel(key);
}
