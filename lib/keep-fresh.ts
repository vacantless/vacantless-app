// S739: the "Keep it fresh" card on a rental's Get online tab (review item 10).
// One line per live ad saying how it stays near the top, and a Renew button
// only where the landlord has something to press. Pure; the card renders it.
//
// The windows match lib/distribution-channels CHANNEL_REFRESH_DAYS and what was
// read live: Facebook Marketplace offers Renew about 9 days after the last
// (S838: now 5 to 7 days; S856: the card asks from day 8, see CHANNEL_REFRESH_DAYS)
// renewal (S737; S775: Facebook decides, so the app only says when to check); a paid Kijiji Lite ad runs 31 days; a free Rentals.ca ad
// ends after 21 days, and the robot renews it in place 3 days before (S739);
// Zumper free ads stay up.

import { FACEBOOK_RENEW_HOW } from "./facebook-renew";

export type KeepFreshInput = {
  key: string;
  label: string;
  /** distribution-channels status value: posted, needs_refresh, ... */
  status: string;
  lastPostedOn: string | null;
  liveUrl: string | null;
};

export type KeepFreshRow = {
  key: string;
  label: string;
  line: string;
  /** true: show Renew on <site> and "I already renewed it". */
  renew: boolean;
  /** S805: the live ad's link, so a phone can open the ad itself to renew. */
  url?: string | null;
};

const FACEBOOK_RENEW_DAYS = 8; // S856: matches CHANNEL_REFRESH_DAYS.facebook (was 7, KI1793)
const KIJIJI_AD_DAYS = 31;
/**
 * S874a: sites whose Renew lives on the landlord's own listings page, not on the
 * public ad. "Renew on <site>" opens this page and records nothing; only
 * "I already renewed it" moves the date (Noam, 2026-12-09: the Rentals.ca
 * button marked Unit 3 renewed and opened nothing).
 */
export const RENEW_MANAGE_PAGE: Readonly<Record<string, string>> = {
  rentals_ca: "https://rentals.ca/manage/listings",
};
const RENTALS_FREE_DAYS = 21;
const RENTALS_ROBOT_RENEW_DAYS = 18;

function addDays(ymd: string, days: number): string {
  const t = Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
function daysFrom(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-12" -> "Nov 12". */
export function shortDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${MONTHS[(m || 1) - 1]} ${d}`;
}
/** "2026-11-12" -> "Nov 12, 2026". Anything else comes back unchanged. */
export function longDate(ymd: string | null | undefined): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return ymd ?? "";
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  return `${MONTHS[(m || 1) - 1]} ${d}, ${y}`;
}
function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
const isYmd = (v: string | null): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** One row per live ad, in the order given. Ads with no live link are left out. */
export function keepFreshRows(
  cards: KeepFreshInput[],
  opts: { today: string; rentalsRobotRenews: boolean },
): KeepFreshRow[] {
  const rows: KeepFreshRow[] = [];
  for (const c of cards) {
    if (!c.liveUrl || (c.status !== "posted" && c.status !== "needs_refresh")) continue;
    const posted = isYmd(c.lastPostedOn) ? c.lastPostedOn : null;
    const age = posted ? daysFrom(posted, opts.today) : null;
    const stale = c.status === "needs_refresh";
    let line: string;
    let renew = stale;
    switch (c.key) {
      case "facebook": {
        // S775: Facebook runs its own Renew clock and Vacantless cannot see it,
        // so no line says Renew is open or counts down to it (lib/facebook-renew).
        // From day 8 (S856; day 7 in S838) the row asks the landlord to check, never to renew.
        const posted = age === null ? "" : `Posted ${age === 0 ? "today" : `${plural(age, "day")} ago`}. `;
        line = `${posted}${FACEBOOK_RENEW_HOW}`;
        renew = stale || (age !== null && age >= FACEBOOK_RENEW_DAYS);
        break;
      }
      case "kijiji": {
        line = posted ? `Ad ends ${shortDate(addDays(posted, KIJIJI_AD_DAYS))}.` : "Paid ad. Renew it on Kijiji before it ends.";
        if (stale) line += " Renew it on Kijiji.";
        break;
      }
      case "rentals_ca": {
        if (opts.rentalsRobotRenews) {
          line = "We renew this free ad for you before it ends.";
          renew = false;
        } else if (posted) {
          line = `Free ad ends ${shortDate(addDays(posted, RENTALS_FREE_DAYS))}.`;
          if (age !== null && age >= RENTALS_ROBOT_RENEW_DAYS) renew = true;
        } else line = "Free ads end after 21 days. Renew it on Rentals.ca.";
        break;
      }
      case "zumper":
        line = "Stays up while the rental is open.";
        renew = false;
        break;
      case "facebook_feed":
        line = age === null ? "Posted on your Page." : `Posted on your Page ${age === 0 ? "today" : `${plural(age, "day")} ago`}.`;
        renew = false;
        break;
      default:
        line = age === null ? "Live." : `Posted ${age === 0 ? "today" : `${plural(age, "day")} ago`}.`;
    }
    rows.push({ key: c.key, label: c.label, line, renew, url: c.liveUrl ?? null });
  }
  return rows;
}
