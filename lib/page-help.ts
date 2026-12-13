// S802 (REVIEW-S799 item 9): which how-to videos the "?" in the dashboard
// header opens on each page. First match wins, so longer paths come first.
// A page with no match gets the full list of videos instead.
import { HOW_TO_SHOWN, HOW_TO_VIDEOS } from "./how-to-videos";

export const HELP_EMAIL = "hello@vacantless.com";

// [path prefix, video numbers (first one plays)]
export const PAGE_HELP_ROUTES: [string, number[]][] = [
  ["/dashboard/getting-started", [13]],
  ["/dashboard/properties/new", [13]],
  ["/dashboard/properties/import", [13]],
  ["/dashboard/properties/standard-policy", [13]],
  ["/dashboard/properties/", [13, 16]],
  ["/dashboard/properties", [13]],
  ["/dashboard/add-details", [13]],
  ["/dashboard/availability", [13]],
  ["/dashboard/leads/", [14, 11, 15]],
  ["/dashboard/leads", [14]],
  ["/dashboard/replies", [14]],
  ["/dashboard/messages", [14]],
  ["/dashboard/captures", [14]],
  ["/dashboard/sites", [16]],
  ["/dashboard/link-portals", [16]],
  ["/dashboard/send-live", [16]],
  ["/dashboard/site-signin", [16]],
  ["/dashboard/facebook-connect", [16]],
  ["/dashboard/after-live", [16]],
  ["/dashboard/showing-agents", [15]],
  ["/dashboard/showings", [15]],
  ["/dashboard/automations", [15]],
  ["/dashboard/settings/notifications", [15]],
  ["/dashboard/tenancies/", [10, 9]],
  ["/dashboard/tenancies", [10]],
  ["/dashboard/tenants", [10, 9]],
  // S816: Leasing overview and Reports are about renters and viewings, not
  // after the lease (Noam: the "?" sometimes opened the wrong video).
  ["/dashboard/leasing", [14, 15]],
  ["/dashboard/rent", [10]],
  ["/dashboard/money", [10]],
  ["/dashboard/maintenance", [10]],
  ["/dashboard/expenses", [10]],
  ["/dashboard/reports", [15, 14]],
  // S818: pages that fell back to the full list (Noam: the "?" should match).
  ["/dashboard/people/", [11, 15, 10]],
  ["/dashboard/people", [10, 15]],
  ["/dashboard/numbers", [15, 14]],
  ["/dashboard/crew", [10]],
  ["/dashboard/settings", [15]],
  ["/dashboard/me", [15]],
];

// The Today page itself (exact /dashboard only): replies and follow-ups.
const HOME_VIDEOS = [14, 15];

export type HelpVideo = (typeof HOW_TO_VIDEOS)[number];

/** The videos for a page, most useful first; [] means show the full list. */
export function helpVideosFor(pathname: string | null | undefined): HelpVideo[] {
  const p = (pathname ?? "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (p === "/dashboard") return HOME_VIDEOS.map((n) => HOW_TO_SHOWN.find((v) => v.n === n)!).filter(Boolean);
  for (const [prefix, nums] of PAGE_HELP_ROUTES) {
    const hit = prefix.endsWith("/") ? p.startsWith(prefix) && p.length > prefix.length : p === prefix || p.startsWith(prefix + "/");
    if (hit) return nums.map((n) => HOW_TO_SHOWN.find((v) => v.n === n)!).filter(Boolean);
  }
  return [];
}
