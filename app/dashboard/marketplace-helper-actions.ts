"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanCapturedAds, cleanRejectedAds, cleanRenewedAds, cleanRenewWaits, type HelperAdEntry } from "@/lib/marketplace-helper";
import {
  helperOrgIds,
  loadHelperAdList,
  saveHelperCapturedAds,
  saveHelperMarkedRented,
  saveHelperRejectedAds,
  saveHelperRenewedAds,
  saveHelperRenewWaits,
} from "@/lib/marketplace-helper-server";
import { cleanRepliedChats } from "@/lib/chat-leads";
import { cleanKijijiCaptures } from "@/lib/kijiji-helper-kit";
import { saveHelperKijijiAds } from "@/lib/kijiji-helper-server";
import { saveHelperRepliedChats } from "@/lib/chat-leads-server";

// S738: the Vacantless helper's ad list and link capture, called by
// components/marketplace-helper-sync.tsx on any dashboard page, under the
// signed-in person's own session.

async function signedInOrgIds(): Promise<string[] | null> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const admin = createAdminClient();
  if (!user || !admin) return null;
  return helperOrgIds(admin, user.id);
}

export async function helperAdList(): Promise<HelperAdEntry[]> {
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return [];
  return loadHelperAdList(admin, orgIds);
}

export async function helperSaveCapturedAds(raw: unknown): Promise<{ done: string[] }> {
  const items = cleanCapturedAds(raw);
  if (items.length === 0) return { done: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [] };
  return { done: await saveHelperCapturedAds(admin, orgIds, items) };
}

// S739: Facebook renewals the helper saw the landlord press.
export async function helperSaveRenewedAds(raw: unknown): Promise<{ done: string[] }> {
  const items = cleanRenewedAds(raw);
  if (items.length === 0) return { done: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [] };
  return { done: await saveHelperRenewedAds(admin, orgIds, items) };
}

// S809: Facebook's own "Renew (N days)" the helper (1.2.6) read off an ad's menu.
export async function helperSaveRenewWaits(raw: unknown): Promise<{ done: string[] }> {
  const items = cleanRenewWaits(raw);
  if (items.length === 0) return { done: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [] };
  return { done: await saveHelperRenewWaits(admin, orgIds, items) };
}

// S764: Marketplace ads the helper saw Facebook remove.
export async function helperSaveRejectedAds(
  raw: unknown,
): Promise<{ done: string[]; rentals: { propertyId: string; rental: string }[] }> {
  const items = cleanRejectedAds(raw);
  if (items.length === 0) return { done: [], rentals: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [], rentals: [] };
  return saveHelperRejectedAds(admin, orgIds, items);
}

// S767: renters the landlord pressed "Fill booking reply" for (helper 1.2.5).
// Returns the itemId|renterName keys the helper may forget.
export async function helperSaveRepliedChats(raw: unknown): Promise<{ done: string[] }> {
  const items = cleanRepliedChats(raw);
  if (items.length === 0) return { done: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [] };
  return { done: await saveHelperRepliedChats(admin, orgIds, items) };
}

// S845: the landlord's own "Mark as rented" presses on Facebook (helper 1.2.8).
export async function helperSaveMarkedRented(raw: unknown): Promise<{ done: string[] }> {
  const items = cleanRejectedAds(raw);
  if (items.length === 0) return { done: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [] };
  return { done: await saveHelperMarkedRented(admin, orgIds, items) };
}

// S868h: Kijiji ads the landlord posted with "Fill Kijiji for me" (helper 1.3.0).
export async function helperSaveKijijiAds(raw: unknown): Promise<{ done: string[] }> {
  const items = cleanKijijiCaptures(raw);
  if (items.length === 0) return { done: [] };
  const orgIds = await signedInOrgIds();
  const admin = createAdminClient();
  if (!orgIds || !admin) return { done: [] };
  return { done: await saveHelperKijijiAds(admin, orgIds, items) };
}
