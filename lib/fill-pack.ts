// S868e (Fable pricing review, Noam's go 2026-12-06): the Fill pack.
//
// CA$59 once, for one rental, for 30 days: a live rental that does not count
// against Free's one, applications and the signed offer, and the helper fills
// the Marketplace and Kijiji forms (the landlord presses Post). S868j (Noam
// 2026-12-06): no robot posting, ever; the robot is not sold to new accounts.
// Kijiji's own ad fee is paid to Kijiji by the landlord. One free 30-day
// extension by one tap. No auto-renew. Paid at Set Live; building the listing
// stays free. Refund in full within 7 days when no ad went live and no renter
// wrote in.
//
// Entitlement lives in public.fill_packs (migration 0363). Every read here
// FAILS CLOSED: a read error (the table not there yet, RLS, network) means "no
// pack", so a page never breaks and nothing is given away.
//
// Deferred to a later slice: the paid extension after day 60 ($29 per 30
// days), the day-25 "pack ends soon" and day-30 emails, and a self-serve refund
// button (refunds are made by us in Stripe; the webhook then ends the pack).

import type { SupabaseClient } from "@supabase/supabase-js";
import { canUseRentalApplications } from "@/lib/billing";

export const FILL_PACK_PRICE_CENTS = 5900;
export const FILL_PACK_DAYS = 30;
/** Paid extension after day 60. Not sold yet (deferred slice). */
export const FILL_PACK_EXTENSION_PRICE_CENTS = 2900;
export const FILL_PACK_REFUND_DAYS = 7;
/** Optional Stripe price id; without it Checkout uses an inline price. */
export const FILL_PACK_PRICE_ENV = "STRIPE_PRICE_FILL_PACK";

const DAY_MS = 24 * 60 * 60 * 1000;

export type FillPackRow = {
  id?: string;
  organization_id?: string;
  property_id: string;
  starts_at: string | Date;
  ends_at: string | Date;
  extended?: boolean | null;
  refunded_at?: string | Date | null;
};

function ms(v: string | Date | null | undefined): number {
  if (!v) return NaN;
  return (v instanceof Date ? v : new Date(v)).getTime();
}

/** When a pack bought at `start` ends: 30 days later. */
export function fillPackEndsAt(start: Date): Date {
  return new Date(start.getTime() + FILL_PACK_DAYS * DAY_MS);
}

/** Active: started, not ended, not refunded. Bad dates count as not active. */
export function isFillPackActive(row: FillPackRow | null | undefined, now: Date = new Date()): boolean {
  if (!row) return false;
  if (row.refunded_at) return false;
  const s = ms(row.starts_at);
  const e = ms(row.ends_at);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  const t = now.getTime();
  return s <= t && t < e;
}

/**
 * The one free extension: not used yet, not refunded, and the pack is still
 * running or ended no more than 30 days ago (so a rental that sat a little
 * past day 30 can still take it). It adds 30 days to the later of the old end
 * and now.
 */
export function canExtendFillPackFree(row: FillPackRow | null | undefined, now: Date = new Date()): boolean {
  if (!row || row.extended === true || row.refunded_at) return false;
  const e = ms(row.ends_at);
  const s = ms(row.starts_at);
  if (!Number.isFinite(e) || !Number.isFinite(s)) return false;
  return now.getTime() >= s && now.getTime() < e + FILL_PACK_DAYS * DAY_MS;
}

export function extendedFillPackEnd(row: FillPackRow, now: Date = new Date()): Date {
  const e = ms(row.ends_at);
  const from = Math.max(Number.isFinite(e) ? e : now.getTime(), now.getTime());
  return new Date(from + FILL_PACK_DAYS * DAY_MS);
}

/**
 * The refund rule: within 7 days of the purchase, no ad went live and no
 * renter wrote in. Anything unknown counts against a refund.
 */
export function fillPackRefundEligible(input: {
  paidAt: string | Date | null | undefined;
  now?: Date;
  anyAdLive: boolean | null | undefined;
  anyInquiry: boolean | null | undefined;
  refundedAt?: string | Date | null;
}): boolean {
  if (input.refundedAt) return false;
  const p = ms(input.paidAt ?? null);
  if (!Number.isFinite(p)) return false;
  const t = (input.now ?? new Date()).getTime();
  if (t < p || t - p > FILL_PACK_REFUND_DAYS * DAY_MS) return false;
  return input.anyAdLive === false && input.anyInquiry === false;
}

// --- Copy (one wording for the homepage, Billing and the rental page) -------
export const FILL_PACK_COPY = {
  name: "Fill pack",
  price: "$59 once, no subscription",
  short: "$59 once for one rental, 30 days",
  body:
    "For one vacant rental, for 30 days. It goes live next to your free one. For Marketplace and Kijiji, we fill the form and you press Post, with the helper on a computer. Every other site gets a ready kit. Applications and the signed offer are included.",
  includes: [
    "One more live rental for 30 days, on top of Free's one",
    "Marketplace and Kijiji: we fill the form, you press Post, with the helper on a computer",
    "Rentals.ca, Zumper and other sites: a ready kit to copy",
    "Applications and a signed offer online",
    "Not rented by day 30? One more 30 days free, with one tap",
    "No subscription. It never renews by itself",
  ],
  kijiji: "Kijiji may charge its own ad fee. You pay Kijiji directly.",
  refund: "Full refund within 7 days if no ad went live and no renter wrote in.",
  anchor: "A vacant week on $2,400 rent costs about $554. The Fill pack is $59, once.",
  buy: "Buy the Fill pack for this rental",
} as const;

// The pricing anchors (homepage and Billing). Numbers checked in
// scripts/test-s868e-pricing.ts: $2,400 x 12 / 52 = $553.85 a week; a 1.9%
// increase (Ontario's 2027 guideline) on $2,400 is $45.60 a month, $547.20 a year.
export const PRICING_LINES = {
  vacancy: FILL_PACK_COPY.anchor,
  landlord: "Landlord: $290 a year for up to 9 rentals.",
  increase:
    "A missed rent increase on $2,400 rent costs about $550 a year, every year after, at Ontario's 2027 guideline of 1.9%.",
} as const;

/** The two-button chooser at the top of pricing. */
export const PRICING_CHOOSER = [
  { ask: "A second vacancy, or applications?", answer: "Fill pack, $59 once", target: "fill-pack" },
  { ask: "Tenants in place?", answer: "Landlord, $290 a year", target: "landlord" },
] as const;

// --- Reads (fail closed) ------------------------------------------------------

/** True when the fill_packs table can be read (migration 0363 applied). */
export async function fillPacksReady(client: SupabaseClient): Promise<boolean> {
  try {
    const { error } = await client.from("fill_packs").select("id").limit(1);
    return !error;
  } catch {
    return false;
  }
}

/** Rentals in this account with an active pack. Any error: an empty set. */
export async function readActiveFillPackRentals(
  client: SupabaseClient,
  orgId: string | null | undefined,
  now: Date = new Date(),
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!orgId) return out;
  try {
    const { data, error } = await client
      .from("fill_packs")
      .select("property_id, starts_at, ends_at, extended, refunded_at")
      .eq("organization_id", orgId)
      .is("refunded_at", null)
      .gt("ends_at", now.toISOString());
    if (error || !data) return out;
    for (const row of data as FillPackRow[]) {
      if (isFillPackActive(row, now) && row.property_id) out.add(row.property_id);
    }
  } catch {
    return new Set<string>();
  }
  return out;
}

/**
 * S868j: applications and the signed offer for a renter on a rental with an
 * active Fill pack, on any plan. The plan's own entitlement still decides
 * every other rental. Fails closed: no rental, no org or a read error is false.
 */
export async function rentalHasActiveFillPack(
  client: SupabaseClient,
  orgId: string | null | undefined,
  propertyId: string | null | undefined,
): Promise<boolean> {
  if (!orgId || !propertyId) return false;
  return (await readActiveFillPackRentals(client, orgId)).has(propertyId);
}

/**
 * S868j: may this account request applications and send the signed offer for
 * this renter? The plan's entitlement, or an active Fill pack on the renter's
 * rental. Fails closed on any read error.
 */
export async function canUseApplicationsForLead(
  client: SupabaseClient,
  org: { id: string | null | undefined; plan: string | null | undefined } | null | undefined,
  leadId: string | null | undefined,
): Promise<boolean> {
  if (!org) return false;
  if (canUseRentalApplications(org.plan)) return true;
  if (!org.id || !leadId) return false;
  try {
    const { data, error } = await client
      .from("leads")
      .select("property_id")
      .eq("id", leadId)
      .eq("organization_id", org.id)
      .maybeSingle();
    if (error || !data) return false;
    return await rentalHasActiveFillPack(client, org.id, (data as { property_id: string | null }).property_id);
  } catch {
    return false;
  }
}

/** The newest pack on one rental (active or not), or null. Errors: null. */
export async function readLatestFillPack(
  client: SupabaseClient,
  orgId: string | null | undefined,
  propertyId: string | null | undefined,
): Promise<(FillPackRow & { id: string; created_at?: string }) | null> {
  if (!orgId || !propertyId) return null;
  try {
    const { data, error } = await client
      .from("fill_packs")
      .select("id, property_id, starts_at, ends_at, extended, refunded_at, created_at")
      .eq("organization_id", orgId)
      .eq("property_id", propertyId)
      .order("starts_at", { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    return data[0] as FillPackRow & { id: string; created_at?: string };
  } catch {
    return null;
  }
}
