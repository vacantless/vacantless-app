// S845: what marking a rental rented does to each ad, shown BEFORE the press
// (Noam, 2026-11-26: "setting to leased should give a warning and then take
// down all ads"). Pure. The robot rule is lib/robot-takedown's own, so the
// warning and the takedown can never disagree. Tests: scripts/test-s845-mark-rented.ts.
import { handReason, signInFixes, signInHref, signInLine, siteName } from "@/lib/ads-still-up";
import { robotTakedownTargets } from "@/lib/robot-takedown";

export type RentedPlanLine = {
  postId: string;
  site: string;
  byUs: boolean;
  line: string;
  /** S846c: signed out only: sign in here and the robot takes it down. */
  signInHref?: string;
};

/** S847b: what was paid for this rental's ad on a site (marketing_costs). */
export type PaidAd = { portal: string; amountCents: number; spentOn: string };

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 22" from YYYY-MM-DD. */
export function shortDay(key: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key);
  if (!m) return key;
  return `${MONTH[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}`;
}

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The newest payment per site, so the warning can name it. Pure. */
export function latestPaidBySite(paid: readonly PaidAd[]): Map<string, PaidAd> {
  const out = new Map<string, PaidAd>();
  for (const p of paid) {
    if (!(p.amountCents > 0)) continue;
    const cur = out.get(p.portal);
    if (!cur || p.spentOn > cur.spentOn) out.set(p.portal, p);
  }
  return out;
}

// S847b: 251 Manitoba Suite 124 (2026-11-28). The warning said "We take this ad
// down for you" over a Kijiji ad paid $33.84 six days before; the robot deleted
// it and Kijiji's website cannot bring a deleted ad back. Say both, plainly.
// S848a: Kijiji support CAN restore on request, so say the landlord cannot
// undo it on Kijiji themselves, not that it is gone for good.
function robotLine(portal: string, paid: PaidAd | undefined): string {
  const forGood = portal === "kijiji";
  const head = forGood
    ? "We delete this ad for you. You cannot undo this on Kijiji yourself."
    : "We take this ad down for you.";
  if (!paid) return head;
  return `${head} You paid ${money(paid.amountCents)} for it on ${shortDay(paid.spentOn)}${
    forGood ? "; a new ad costs that again." : "."
  }`;
}

export function rentedPlan(input: {
  posts: { id: string; portal: string; status: string | null; url: string | null }[];
  aliveChannels: readonly string[];
  postingAllowed: boolean;
  /** S847b: payments for this rental's ads, to name a paid ad before it goes. */
  paid?: readonly PaidAd[];
}): RentedPlanLine[] {
  const paidBy = latestPaidBySite(input.paid ?? []);
  const robot = new Set(robotTakedownTargets(input).map((t) => t.id));
  return input.posts
    .filter((p) => p.status === "live" && !!p.url?.trim())
    .map((p) => {
      const byUs = robot.has(p.id) || p.portal === "facebook_feed";
      if (!byUs && signInFixes(p.portal, input.postingAllowed)) {
        return { postId: p.id, site: siteName(p.portal), byUs, line: signInLine(p.portal), signInHref: signInHref(p.portal) };
      }
      return {
        postId: p.id,
        site: siteName(p.portal),
        byUs,
        line: byUs && p.portal !== "facebook_feed"
          ? robotLine(p.portal, paidBy.get(p.portal))
          : byUs
            ? "We take this ad down for you."
            : `You delete this one. ${handReason(p.portal, false)}`,
      };
    });
}
