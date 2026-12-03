// Pure listing-health alert decisions for stale/expired listing_posts.
// The cron owns DB reads, notification sends, and timestamp writes. This file
// deliberately reuses computeChannelStatus so Distribute, freshness, snapshots,
// and proactive alerts share one stale/expired rule.

import {
  computeChannelStatus,
  refreshDaysForChannel,
  type ChannelPost,
} from "./distribution-channels";
import {
  isListingPostStatus,
  isPortalKey,
  portalLabel,
} from "./listing-distribution";

export const LISTING_HEALTH_EVENT_KEY = "leasing.listing_health";
export const LISTING_HEALTH_COOLDOWN_DAYS = 7;

export type ListingHealthPost = {
  id: string;
  propertyId: string;
  address: string | null;
  portal: string;
  label?: string | null;
  status: string;
  url: string | null;
  postedOn: string | null;
  /** S702f: when the post row was made. Stands in for postedOn when that was
   * left blank, so an ad with no posted date still ages. Before this, Bruce 303
   * and Unit 36 on Facebook (no posted date) never showed as old while newer
   * ads did. */
  createdAt?: string | null;
  lastHealthAlertedAt?: string | null;
};

export type ListingHealthReason = "stale" | "expired_or_removed";

export type ListingHealthChannel = {
  propertyId: string;
  address: string;
  channel: string;
  channelLabel: string;
  reason: ListingHealthReason;
  postIds: string[];
  alertablePostIds: string[];
  liveUrl: string | null;
  lastPostedOn: string | null;
};

export type ListingHealthDigest = {
  adCount: number;
  unitCount: number;
  firstDistributeUrl: string | null;
  summaryText: string;
  detailsText: string;
  /** S718: where the email button goes. One unit: that rental's Renew box.
   *  Several units: the rentals list, so no ad's own link equals the button
   *  link (the renderer drops a body line that repeats the button link, which
   *  hid one unit's link and left another bare, 2026-10-15). */
  actionUrl: string | null;
  actionLabel: string;
};

export type ListingHealthSnapshotItem = {
  propertyId: string;
  address: string;
  channelLabel: string;
  reason: ListingHealthReason;
  distributeUrl: string;
  /** S715: days since the ad was posted, when known. */
  days?: number | null;
};

export type ListingHealthSnapshotSummary = {
  adCount: number;
  unitCount: number;
  firstDistributeUrl: string | null;
  /** S701c: one row per ad, so the snapshot can name the unit and the site. */
  items?: ListingHealthSnapshotItem[];
};

type ListingHealthInput = {
  posts: ListingHealthPost[];
  today: string;
  nowISO: string;
  refreshDays?: number;
  cooldownDays?: number;
};

function fallbackAddress(address: string | null): string {
  const value = (address ?? "").trim();
  return value || "(unit address missing)";
}

function channelLabelFor(post: ListingHealthPost): string {
  if (isPortalKey(post.portal)) {
    if (post.portal === "other" && post.label?.trim()) return post.label.trim();
    return portalLabel(post.portal);
  }
  return post.label?.trim() || post.portal || "Listing channel";
}

function daysSince(iso: string | null | undefined, nowISO: string): number | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  const now = Date.parse(nowISO);
  if (Number.isNaN(then) || Number.isNaN(now)) return null;
  return Math.floor((now - then) / 86_400_000);
}

function alertable(
  post: ListingHealthPost,
  nowISO: string,
  cooldownDays: number,
  refreshDays: number | null,
): boolean {
  const age = daysSince(post.lastHealthAlertedAt, nowISO);
  if (age == null || age >= cooldownDays) return true;
  // S740: an alert sent BEFORE this ad became due does not count. On
  // 2026-10-25 Bruce 303, Pillette 3 and 33 were emailed at day 7 (the old
  // Facebook rule, Renew still greyed); at day 9, when Renew opens, the 7-day
  // cooldown held them back until 2026-11-02 and only Assumption 9 went out.
  const posted = post.postedOn ?? (post.createdAt ? post.createdAt.slice(0, 10) : null);
  if (!posted || refreshDays == null || !post.lastHealthAlertedAt) return false;
  const due = Date.parse(`${posted.slice(0, 10)}T00:00:00Z`) + refreshDays * 86_400_000;
  const alerted = Date.parse(post.lastHealthAlertedAt);
  if (Number.isNaN(due) || Number.isNaN(alerted)) return false;
  return alerted < due;
}

function groupKey(post: ListingHealthPost): string {
  return `${post.propertyId}::${post.portal}`;
}

function toChannelPost(post: ListingHealthPost): ChannelPost | null {
  if (!isListingPostStatus(post.status)) return null;
  return {
    status: post.status,
    url: post.url,
    posted_on: post.postedOn ?? (post.createdAt ? post.createdAt.slice(0, 10) : null),
    inquiryCount: 0,
  };
}

function reasonFor(posts: ListingHealthPost[]): ListingHealthReason {
  return posts.some((p) => p.status === "live") ? "stale" : "expired_or_removed";
}

export function listingHealthChannels(input: ListingHealthInput): ListingHealthChannel[] {
  const cooldownDays = input.cooldownDays ?? LISTING_HEALTH_COOLDOWN_DAYS;
  const groups = new Map<string, ListingHealthPost[]>();
  for (const post of input.posts) {
    if (!post.id || !post.propertyId) continue;
    if (!isPortalKey(post.portal)) continue;
    if (!isListingPostStatus(post.status)) continue;
    const list = groups.get(groupKey(post)) ?? [];
    list.push(post);
    groups.set(groupKey(post), list);
  }

  const channels: ListingHealthChannel[] = [];
  for (const posts of groups.values()) {
    const channelPosts = posts
      .map(toChannelPost)
      .filter((p): p is ChannelPost => p !== null);
    const status = computeChannelStatus({
      linkIsLive: true,
      blockers: [],
      posts: channelPosts,
      today: input.today,
      // Explicit override if the caller set one; otherwise the site's own
      // rule (S699: Kijiji 28 days, Facebook 7, Zumper / Rentals.ca never).
      refreshDays: input.refreshDays,
      channel: posts[0].portal,
    });
    if (status.value !== "needs_refresh") continue;

    const actionablePosts = posts.filter(
      (p) =>
        p.status === "expired" ||
        p.status === "removed" ||
        (p.status === "live" && status.liveUrl !== null),
    );
    const reason = reasonFor(actionablePosts);
    // S699: an ad that is no longer live (taken down on purpose, or dropped
    // by the site and caught by the live check) is reported ONCE. The status
    // alone cannot tell a deliberate removal from a site removal, and before
    // this a vacant unit's removed ad asked for a repost every 7 days forever
    // (506 Manning was never live on Rentals.ca and still nagged). Once every
    // post on the channel has been alerted, the channel drops out of both the
    // alert email and the daily snapshot count.
    if (
      reason === "expired_or_removed" &&
      actionablePosts.length > 0 &&
      actionablePosts.every((p) => Boolean(p.lastHealthAlertedAt))
    ) {
      continue;
    }
    const alertablePostIds = actionablePosts
      .filter((p) =>
        reason === "expired_or_removed"
          ? !p.lastHealthAlertedAt
          : alertable(
              p,
              input.nowISO,
              cooldownDays,
              input.refreshDays ?? refreshDaysForChannel(p.portal),
            ),
      )
      .map((p) => p.id);
    const first = posts[0];
    channels.push({
      propertyId: first.propertyId,
      address: fallbackAddress(first.address),
      channel: first.portal,
      channelLabel: channelLabelFor(first),
      reason,
      postIds: actionablePosts.map((p) => p.id),
      alertablePostIds,
      liveUrl: status.liveUrl,
      lastPostedOn: status.lastPostedOn,
    });
  }

  return channels.sort((a, b) => {
    const byAddress = a.address.localeCompare(b.address);
    if (byAddress !== 0) return byAddress;
    return a.channelLabel.localeCompare(b.channelLabel);
  });
}

export function alertableListingHealthChannels(
  channels: ListingHealthChannel[],
): ListingHealthChannel[] {
  return channels.filter((channel) => channel.alertablePostIds.length > 0);
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

// S737: several units land on the Renew box at the top of the rentals list
// (since S772, each old ad on its own row of app/dashboard/properties/page.tsx). Before, the button opened the plain list, which
// showed no ads to renew (Noam, 2026-10-25: "then what?").
const RENTALS_LIST_PATH = "/dashboard/properties#renew-ads";

function distributeUrl(appUrl: string, propertyId: string): string {
  // S715: land on the Renew box (renew-ads-card.tsx), not the top of the tab.
  return `${appUrl.replace(/\/+$/, "")}/dashboard/properties/${encodeURIComponent(
    propertyId,
  )}?tab=distribute#renew-ads`;
}

/** S715: days since a YYYY-MM-DD posted date, or null. Pure. */
export function adAgeDays(lastPostedOn: string | null | undefined, nowISO: string): number | null {
  if (!lastPostedOn) return null;
  const then = Date.parse(`${lastPostedOn.slice(0, 10)}T00:00:00Z`);
  const now = Date.parse(`${nowISO.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(then) || Number.isNaN(now)) return null;
  return Math.max(0, Math.round((now - then) / 86_400_000));
}

/** S715: "posted 14 days ago" for an old ad, "no longer up" for a gone one. Pure. */
export function adStateLabel(reason: ListingHealthReason, days: number | null): string {
  if (reason !== "stale") return "no longer up";
  if (days == null) return "old";
  return `posted ${days} ${days === 1 ? "day" : "days"} ago`;
}

export function buildListingHealthDigest(
  channels: ListingHealthChannel[],
  appUrl: string,
  nowISO: string = new Date().toISOString(),
): ListingHealthDigest {
  const uniqueUnits = new Set(channels.map((channel) => channel.propertyId));
  const adCount = channels.length;
  const unitCount = uniqueUnits.size;
  const firstDistributeUrl = channels[0]
    ? distributeUrl(appUrl, channels[0].propertyId)
    : null;
  const summaryText =
    `${adCount} ${plural(adCount, "ad needs", "ads need")} a refresh ` +
    `across ${unitCount} ${plural(unitCount, "unit", "units")}.`;
  const oneUnit = unitCount <= 1;
  const detailsText = channels
    .map((channel) => {
      // S775: Facebook decides when Renew opens; the email never says it is open.
      const fb = channel.channel === "facebook" && channel.reason === "stale" ? ". Facebook decides when Renew opens." : "";
      // S856f: a gone ad cannot be renewed; say to post it again (Noam, 2026-12-03).
      const gone = channel.reason !== "stale" ? ". Renewing will not bring it back: post it again" : "";
      const line = `- ${channel.address}: ${channel.channelLabel}, ${adStateLabel(channel.reason, adAgeDays(channel.lastPostedOn, nowISO))}${fb}${gone}`;
      // One unit: the button opens it, so no per-ad link. Several units: each
      // ad keeps its own rental's link.
      return oneUnit ? line : [line, `  ${distributeUrl(appUrl, channel.propertyId)}`].join("\n");
    })
    .join("\n");
  const actionUrl = oneUnit ? firstDistributeUrl : appUrl.replace(/\/+$/, "") + RENTALS_LIST_PATH;
  const actionLabel = oneUnit ? "Open the rental" : "See your old ads";
  return { adCount, unitCount, firstDistributeUrl, summaryText, detailsText, actionUrl, actionLabel };
}

export function listingHealthSnapshotSummary(
  channels: ListingHealthChannel[],
  appUrl: string,
  nowISO: string = new Date().toISOString(),
): ListingHealthSnapshotSummary | null {
  if (channels.length === 0) return null;
  const digest = buildListingHealthDigest(channels, appUrl, nowISO);
  return {
    adCount: digest.adCount,
    unitCount: digest.unitCount,
    firstDistributeUrl: digest.firstDistributeUrl,
    items: channels.map((channel) => ({
      propertyId: channel.propertyId,
      address: channel.address,
      channelLabel: channel.channelLabel,
      reason: channel.reason,
      distributeUrl: distributeUrl(appUrl, channel.propertyId),
      days: adAgeDays(channel.lastPostedOn, nowISO),
    })),
  };
}

export function buildListingHealthSnapshotLine(
  summary: ListingHealthSnapshotSummary | null | undefined,
): string | null {
  if (!summary || summary.adCount <= 0) return null;
  const line =
    `LISTING HEALTH: ${summary.adCount} ` +
    `${plural(summary.adCount, "ad needs", "ads need")} a refresh across ` +
    `${summary.unitCount} ${plural(summary.unitCount, "unit", "units")}.`;
  return summary.firstDistributeUrl
    ? `${line} Renew them here: ${summary.firstDistributeUrl}`
    : line;
}

/** S737: one row per old live ad, for the Renew box on the rentals list. Pure. */
export type RenewListItem = {
  propertyId: string;
  address: string;
  portal: string;
  label: string;
  days: number | null;
};

export function renewListItems(channels: ListingHealthChannel[], nowISO: string): RenewListItem[] {
  return channels
    .filter((c) => c.reason === "stale" && c.liveUrl)
    .map((c) => ({
      propertyId: c.propertyId,
      address: c.address,
      portal: c.channel,
      label: c.channelLabel,
      days: adAgeDays(c.lastPostedOn, nowISO),
    }));
}
