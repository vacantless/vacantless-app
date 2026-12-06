// S713: read an org's Posting add-on state and run the one gate
// (lib/billing.ts canUseRobotPosting). Server-only; takes any Supabase client
// (RLS or service role) so every gate site reads it the same way.
//
// FAILS CLOSED. The columns arrive with migration 0244 (0273 adds the
// standing setting, read separately so it can land either side of a deploy). Until it is applied the
// select errors, and robot posting is refused rather than given away. Apply
// 0244 before deploying this code, or Agile's robot posting pauses.
//
// Kept out of lib/org.ts ORG_COLUMNS on purpose: adding an unmigrated column
// there would break every dashboard page, not just posting.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ROBOT_PORTALS,
  canSetUpRobotSites,
  canUseRobotPosting,
  madeBeforeRobotCutover,
  robotPostingAllowedFor,
} from "@/lib/billing";

export type RobotPostingAccess = {
  /**
   * The robot may post. With a rental (opts.rental) this is per rental: the
   * add-on, or no other rental with live robot-site ads (S767, S832b). Without
   * one it is the add-on alone.
   */
  allowed: boolean;
  /** S767, S832b: allowed only because this is the account's one free robot rental. */
  freeRental: boolean;
  /**
   * S868j: the account was made before the cutover, so it has (or had) one
   * free robot rental. False for every account made from 2026-12-07.
   */
  legacyFreeRental: boolean;
  /** S767, S832b: the account may sign in to the robot sites (every account). */
  setup: boolean;
  plan: string | null;
  addonActive: boolean;
  addonItemId: string | null;
  /** S754: post prepared free ads without a per-ad approval (migration 0273). */
  autopilot: boolean;
};

const CLOSED: RobotPostingAccess = {
  allowed: false,
  freeRental: false,
  legacyFreeRental: false,
  setup: false,
  plan: null,
  addonActive: false,
  addonItemId: null,
  autopilot: false,
};

export async function readRobotPostingAccess(
  client: SupabaseClient,
  orgId: string | null | undefined,
  opts?: {
    /** The rental the robot would post: its id, or "new" for one not saved yet. */
    rental?: string | null;
  },
): Promise<RobotPostingAccess> {
  if (!orgId) return CLOSED;
  try {
    const { data, error } = await client
      .from("organizations")
      .select("plan, posting_addon_active, posting_addon_subscription_item_id, created_at")
      .eq("id", orgId)
      .maybeSingle();
    if (error || !data) return CLOSED;
    const row = data as {
      plan: string | null;
      posting_addon_active: boolean | null;
      posting_addon_subscription_item_id: string | null;
      created_at: string | null;
    };
    // S754: the standing setting is read on its own, so a build deployed
    // before migration 0273 keeps robot posting (the setting just reads off).
    let autopilot = false;
    try {
      const { data: auto } = await client
        .from("organizations")
        .select("posting_autopilot")
        .eq("id", orgId)
        .maybeSingle();
      autopilot = (auto as { posting_autopilot: boolean | null } | null)?.posting_autopilot === true;
    } catch {
      autopilot = false;
    }
    const addon = canUseRobotPosting(row);
    // S767, S832b: the account's one free robot rental. Count the OTHER
    // rentals with live ads on the robot sites; any read error leaves it closed.
    let allowed = addon;
    let freeRental = false;
    // S868j: an account made from the cutover on never gets the free robot
    // rental, so the reads below are skipped (robotPostingAllowedFor says no).
    const legacyFreeRental = madeBeforeRobotCutover(row);
    if (!addon && opts?.rental && canSetUpRobotSites(row) && legacyFreeRental) {
      let q = client
        .from("listing_posts")
        .select("property_id")
        .eq("organization_id", orgId)
        .eq("status", "live")
        .in("portal", [...ROBOT_PORTALS])
        .not("property_id", "is", null);
      if (opts.rental !== "new") q = q.neq("property_id", opts.rental);
      const { data: posts, error: postsErr } = await q;
      // S832b gap: a robot post already under way for another rental holds the
      // free slot too, so two rentals approved together cannot both post free.
      const { data: busy, error: busyErr } = await client
        .from("distribution_run_items")
        .select("run_id")
        .eq("organization_id", orgId)
        .eq("status", "in_progress")
        .in("channel", [...ROBOT_PORTALS]);
      let busyRentals: string[] = [];
      if (!busyErr && busy && busy.length > 0) {
        const { data: runs } = await client
          .from("distribution_runs")
          .select("property_id")
          .in("id", [...new Set((busy as { run_id: string }[]).map((b) => b.run_id))]);
        busyRentals = ((runs ?? []) as { property_id: string | null }[])
          .map((r) => r.property_id)
          .filter((id): id is string => Boolean(id) && id !== opts.rental);
      }
      if (!postsErr && posts && !busyErr) {
        // S868j: a Fill pack never counts; only the account's one free rental.
        const others = new Set([...(posts as { property_id: string }[]).map((p) => p.property_id), ...busyRentals]).size;
        allowed = robotPostingAllowedFor(row, { otherRobotRentals: others });
        freeRental = allowed;
      }
    }
    return {
      allowed,
      freeRental,
      legacyFreeRental,
      setup: canSetUpRobotSites(row),
      plan: row.plan ?? null,
      addonActive: row.posting_addon_active === true,
      addonItemId: row.posting_addon_subscription_item_id ?? null,
      autopilot,
    };
  } catch {
    return CLOSED;
  }
}
