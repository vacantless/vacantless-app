"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  MARKETPLACE_HELPER_AD_LIST_MIN_VERSION,
  MARKETPLACE_HELPER_APP_SOURCE,
  MARKETPLACE_HELPER_MARKED_RENTED_MIN_VERSION,
  MARKETPLACE_HELPER_REJECT_MIN_VERSION,
  MARKETPLACE_HELPER_RENEW_MIN_VERSION,
  MARKETPLACE_HELPER_RENEW_WAIT_MIN_VERSION,
  rejectedAdsBanner,
  isHelperMessage,
  isHelperPong,
  versionAtLeast,
  type HelperAdEntry,
} from "@/lib/marketplace-helper";
import { MARKETPLACE_HELPER_REPLIED_MIN_VERSION } from "@/lib/chat-leads";
import { KIJIJI_HELPER_MIN_VERSION } from "@/lib/kijiji-helper-kit";

// S738: on any dashboard page, when the Vacantless helper (1.1.0+) answers,
// hand it the list of live Marketplace ads (for "Fill booking reply" in
// Facebook chats) and save any ad links it noted on the landlord's own new
// ads. Renders nothing. Same window, same origin only.
// S739: also saves the Facebook renewals the helper (1.2.0+) saw the landlord press.
// S764: and marks down the Marketplace ads the helper (1.2.4+) saw Facebook
// remove, with a banner that says which rental to post again.
// S767: and saves the renters the helper (1.2.5+) filled a chat reply for, as
// Replied renters with no email or phone yet (lib/chat-leads).
// S809: and Facebook's own "Renew (N days)" the helper (1.2.6+) read, so the
// renew reminder waits for the day Facebook really opens Renew.
// S868h: and the Kijiji ads the landlord posted with "Fill Kijiji for me"
// (helper 1.3.0+). The helper keeps them in the same queue with site
// "kijiji" and hands them over only when asked for that site, so an older
// app never reads a Kijiji ad id as a Facebook one.
export function MarketplaceHelperSync({
  loadAds,
  saveCaptured,
  saveRenewed,
  saveRenewWaits,
  saveRejected,
  saveReplied,
  saveMarkedRented,
  saveKijiji,
}: {
  loadAds: () => Promise<HelperAdEntry[]>;
  saveCaptured: (items: unknown) => Promise<{ done: string[] }>;
  saveRenewed: (items: unknown) => Promise<{ done: string[] }>;
  saveRenewWaits: (items: unknown) => Promise<{ done: string[] }>;
  saveRejected: (items: unknown) => Promise<{ done: string[]; rentals: { propertyId: string; rental: string }[] }>;
  saveReplied: (items: unknown) => Promise<{ done: string[] }>;
  /** S845: ads the landlord marked rented on Facebook (helper 1.2.8+). */
  saveMarkedRented: (items: unknown) => Promise<{ done: string[] }>;
  /** S868h: Kijiji ads posted with the helper (1.3.0+). */
  saveKijiji: (items: unknown) => Promise<{ done: string[] }>;
}) {
  const router = useRouter();
  const [removed, setRemoved] = useState<{ propertyId: string; rental: string }[]>([]);
  useEffect(() => {
    let synced = false;
    let kijijiOk = false;
    const post = (payload: Record<string, unknown>) =>
      window.postMessage({ source: MARKETPLACE_HELPER_APP_SOURCE, ...payload }, window.location.origin);
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (isHelperPong(data)) {
        if (synced || !versionAtLeast(data.version, MARKETPLACE_HELPER_AD_LIST_MIN_VERSION)) return;
        synced = true;
        try {
          post({ type: "ad_list", ads: await loadAds(), at: Date.now() });
        } catch {
          /* the helper keeps the list it had */
        }
        post({ type: "get_captured" });
        if (versionAtLeast(data.version, MARKETPLACE_HELPER_RENEW_MIN_VERSION)) post({ type: "get_renewed" });
        if (versionAtLeast(data.version, MARKETPLACE_HELPER_RENEW_WAIT_MIN_VERSION)) post({ type: "get_renew_waits" });
        if (versionAtLeast(data.version, MARKETPLACE_HELPER_REJECT_MIN_VERSION)) post({ type: "get_rejected" });
        if (versionAtLeast(data.version, MARKETPLACE_HELPER_REPLIED_MIN_VERSION)) post({ type: "get_replied" });
        if (versionAtLeast(data.version, MARKETPLACE_HELPER_MARKED_RENTED_MIN_VERSION)) post({ type: "get_marked_rented" });
        kijijiOk = versionAtLeast(data.version, KIJIJI_HELPER_MIN_VERSION);
        if (kijijiOk) post({ type: "get_captured", site: "kijiji" });
        return;
      }
      if (isHelperMessage(data, "captured_ads") && data.site === "kijiji") {
        try {
          const { done } = await saveKijiji(data.items);
          if (done.length > 0) {
            post({ type: "captured_saved", site: "kijiji", itemIds: done });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
        return;
      }
      if (isHelperMessage(data, "marked_rented_ads")) {
        try {
          const { done } = await saveMarkedRented(data.items);
          if (done.length > 0) {
            post({ type: "marked_rented_saved", itemIds: done });
            post({ type: "ad_list", ads: await loadAds(), at: Date.now() });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
        return;
      }
      if (isHelperMessage(data, "replied_chats")) {
        try {
          const { done } = await saveReplied(data.items);
          if (done.length > 0) {
            post({ type: "replied_saved", keys: done });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
        return;
      }
      if (isHelperMessage(data, "rejected_ads")) {
        try {
          const { done, rentals } = await saveRejected(data.items);
          if (done.length > 0) post({ type: "rejected_saved", itemIds: done });
          if (rentals.length > 0) {
            setRemoved(rentals);
            post({ type: "ad_list", ads: await loadAds(), at: Date.now() });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
        return;
      }
      if (isHelperMessage(data, "renew_waits")) {
        try {
          const { done } = await saveRenewWaits(data.items);
          if (done.length > 0) {
            post({ type: "renew_waits_saved", itemIds: done });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
        return;
      }
      if (isHelperMessage(data, "renewed_ads")) {
        try {
          const { done } = await saveRenewed(data.items);
          if (done.length > 0) {
            post({ type: "renewed_saved", itemIds: done });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
        return;
      }
      if (isHelperMessage(data, "captured_ads")) {
        try {
          const { done } = await saveCaptured(data.items);
          if (done.length > 0) {
            post({ type: "captured_saved", itemIds: done });
            post({ type: "ad_list", ads: await loadAds(), at: Date.now() });
            router.refresh();
          }
        } catch {
          /* kept by the helper; tried again on the next page */
        }
      }
    };
    window.addEventListener("message", onMessage);
    // S829g: the landlord posts on Facebook in another tab and comes back to
    // this one. Ask the helper again then, so the new ad's link saves without
    // a reload (it used to wait for the next page they opened).
    const onBack = () => {
      if (synced && document.visibilityState === "visible") post({ type: "get_captured" });
      // S845: back from pressing Mark as rented on Facebook: clear the row now.
      if (synced && document.visibilityState === "visible") post({ type: "get_marked_rented" });
      // S868h: back from posting on Kijiji: save the new ad's link now.
      if (synced && kijijiOk && document.visibilityState === "visible") post({ type: "get_captured", site: "kijiji" });
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    const ping = () => window.postMessage({ source: MARKETPLACE_HELPER_APP_SOURCE, type: "ping" }, window.location.origin);
    const timers = [0, 800, 2500].map((ms) => window.setTimeout(ping, ms));
    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [loadAds, saveCaptured, saveRenewed, saveRenewWaits, saveRejected, saveReplied, saveMarkedRented, saveKijiji, router]);
  const banner = rejectedAdsBanner(removed.map((r) => r.rental));
  if (!banner) return null;
  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-50 w-[min(560px,calc(100%-32px))] -translate-x-1/2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-[13px] text-amber-900 shadow-lg"
    >
      <p>{banner}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {removed.map((r) => (
          <a key={r.propertyId} href={`/dashboard/properties/${r.propertyId}?tab=online`} className="font-semibold underline">
            Open {r.rental} →
          </a>
        ))}
        <button type="button" onClick={() => setRemoved([])} className="ml-auto text-[12px] text-amber-800 hover:underline">
          Close
        </button>
      </div>
    </div>
  );
}
