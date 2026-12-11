// S754 (review item 1): which sites each available rental is on, and which it
// could be on but is not. Pure. Before this, Agile had four rentals available
// with three sites signed in and alive, and the rentals sat on 1, 2, 2 and 3
// sites; no screen or email said so.
//
// A site is OFFERED to an org when it can be posted today without new setup:
//   - Facebook Marketplace: always (the kit or the helper, every plan);
//   - Kijiji, Rentals.ca, Zumper: the Posting add-on AND a signed-in session;
//   - Facebook Page and Instagram: connected (an alive session row).
// A site the org has not signed in to is not a gap on a rental; it is listed
// once per org as "sign in to add it".

import { ROBOT_POSTED_CHANNELS, ROBOT_RUN_CHANNELS, robotRunsChannel } from "./posting-lanes";

export const MARKETPLACE_KEY = "facebook";
const API_KEYS = ["facebook_feed", "instagram"] as const;

export const COVERAGE_LABELS: Record<string, string> = {
  facebook: "Marketplace",
  kijiji: "Kijiji",
  rentals_ca: "Rentals.ca",
  zumper: "Zumper",
  facebook_feed: "Facebook Page",
  instagram: "Instagram",
};

export function coverageLabel(channel: string): string {
  return COVERAGE_LABELS[channel] ?? channel;
}

export type CoverageProperty = { id: string; address: string | null; status: string | null };
export type CoveragePost = { propertyId: string; portal: string; status: string | null };
export type CoverageSession = { channel: string; alive: boolean | null };

export type CoverageInput = {
  properties: CoverageProperty[];
  posts: CoveragePost[];
  sessions: CoverageSession[];
  /** canUseRobotPosting for the org. */
  postingAddon: boolean;
  /** S786: rentals that gave their Rentals.ca slot to another (lib/rentals-slots loadMadeRoom): property id -> that rental's short address. */
  madeRoom?: ReadonlyMap<string, string>;
  /** S805: sites where one more ad is the landlord's choice (optionalSiteReason): channel -> why. */
  optional?: ReadonlyMap<string, OptionalSiteReason>;
};

/**
 * S805 (REVIEW-S805 items 3 and 4): a site with no ad on a rental is not a gap
 * when one more ad there costs money ("fee") or the account's free ads are all
 * in use ("full"). It is the landlord's choice, made on the rental's own page.
 * Before this, Agile's rentals list read "Need you 4" and "3 rentals are
 * missing a site" when the only thing left was paying Kijiji $33.84 an ad, and
 * one row's main button offered Rentals.ca with 3 of 3 free ads used.
 */
export type OptionalSiteReason = "fee" | "full";

/** The slice of a tile's cost and cap this rule reads (lib/distribution-channels ChannelCostCap). */
export type OptionalSiteCost = { cost?: { key?: string | null } | null; capReached?: boolean | null } | null | undefined;

export function optionalSiteReason(channel: string, costCap: OptionalSiteCost): OptionalSiteReason | null {
  if (!costCap) return null;
  if (channel === "kijiji") {
    const key = costCap.cost?.key ?? null;
    return key === "kijijiPerAd" || key === "kijijiPerExtraAd" ? "fee" : null;
  }
  if (channel === "rentals_ca" || channel === "zumper") return costCap.capReached === true ? "full" : null;
  return null;
}

export type CoverageRow = {
  propertyId: string;
  address: string | null;
  live: string[];
  /** Offered sites with no live ad, in site order. */
  missing: string[];
  /** The subset of `missing` the robot posts (Kijiji, Rentals.ca, Zumper). */
  missingRobot: string[];
  offered: number;
  /** S786: Rentals.ca was switched off to make room for this rental (short address); not counted as missing. */
  madeRoomFor?: string | null;
  /** S805: offered sites with no live ad that are the landlord's choice (a fee, or free ads all used); not counted as missing. */
  optional: { channel: string; reason: OptionalSiteReason }[];
};

export type Coverage = {
  rows: CoverageRow[];
  /** Robot sites the org could add by signing in (Posting on, no alive session). */
  signInToAdd: string[];
  /** Rentals with at least one missing site. */
  gaps: number;
};

const SITE_ORDER = [MARKETPLACE_KEY, ...ROBOT_POSTED_CHANNELS, ...API_KEYS] as const;

export function offeredSites(input: Pick<CoverageInput, "sessions" | "postingAddon">): string[] {
  const alive = new Set(input.sessions.filter((s) => s.alive === true).map((s) => s.channel));
  const out: string[] = [MARKETPLACE_KEY];
  if (input.postingAddon) {
    for (const k of ROBOT_RUN_CHANNELS) if (alive.has(k)) out.push(k); // S875: not Rentals.ca
  }
  for (const k of API_KEYS) if (alive.has(k)) out.push(k);
  return SITE_ORDER.filter((k) => out.includes(k));
}

export function postingCoverage(input: CoverageInput): Coverage {
  const offered = offeredSites(input);
  const alive = new Set(input.sessions.filter((s) => s.alive === true).map((s) => s.channel));
  const signInToAdd = input.postingAddon
    ? ROBOT_RUN_CHANNELS.filter((k) => !alive.has(k))
    : [];
  const liveByProperty = new Map<string, Set<string>>();
  for (const p of input.posts) {
    if (p.status !== "live") continue;
    const set = liveByProperty.get(p.propertyId) ?? new Set<string>();
    set.add(p.portal);
    liveByProperty.set(p.propertyId, set);
  }
  const rows: CoverageRow[] = [];
  for (const prop of input.properties) {
    if (prop.status !== "available") continue;
    const live = liveByProperty.get(prop.id) ?? new Set<string>();
    const madeRoomFor = input.madeRoom?.get(prop.id) ?? null;
    const open = offered.filter((k) => !live.has(k) && !(k === "rentals_ca" && madeRoomFor));
    const optional = open.flatMap((k) => {
      const reason = input.optional?.get(k);
      return reason ? [{ channel: k as string, reason }] : [];
    });
    const missing = open.filter((k) => !input.optional?.has(k));
    rows.push({
      propertyId: prop.id,
      address: prop.address,
      live: SITE_ORDER.filter((k) => live.has(k)),
      missing,
      missingRobot: missing.filter((k) => robotRunsChannel(k)),
      offered: offered.length,
      madeRoomFor,
      optional,
    });
  }
  return { rows, signInToAdd: [...signInToAdd], gaps: rows.filter((r) => r.missing.length > 0).length };
}

/** "Pillette 33 is on 1 of 4 sites. Missing: Kijiji, Rentals.ca, Zumper." */
export function coverageLine(row: CoverageRow, shortAddress: (a: string | null) => string = (a) => a ?? "A rental"): string {
  const names = row.missing.map(coverageLabel).join(", ");
  return `${shortAddress(row.address)} is on ${row.live.length} of ${row.offered} sites. Missing: ${names}.`;
}

/** "Kijiji", "Kijiji or Zumper", "Kijiji, Zumper or Rentals.ca". */
export function joinOr(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/**
 * Health-email lines for one org: one short line per rental with a gap, capped.
 * S769: no org name on each line (the email groups lines under the account)
 * and the short address, so a daily repeat reads in one glance.
 */
export function coverageHealthLines(coverage: Coverage, cap = 6): string[] {
  const out: string[] = [];
  for (const row of coverage.rows) {
    if (row.missing.length === 0) continue;
    if (out.length >= cap) {
      out.push(`${coverage.gaps - cap} more rental${coverage.gaps - cap === 1 ? "" : "s"} like this.`);
      break;
    }
    out.push(`${shortAddress(row.address)}: not on ${joinOr(row.missing.map(coverageLabel))}`);
  }
  return out;
}

/** "833 Pillette Rd, Unit 33, Windsor, ON N8Y 3B4" -> "833 Pillette Rd, Unit 33". */
export function shortAddress(address: string | null): string {
  if (!address) return "A rental";
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length <= 2) return address;
  return parts.slice(0, parts[1]?.toLowerCase().startsWith("unit") || /^(apt|suite|#)/i.test(parts[1] ?? "") ? 2 : 1).join(", ");
}
