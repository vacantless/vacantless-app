"use client";

import { useEffect, useState } from "react";
import type { SiteCopyKit } from "@/lib/site-copy-kits";
import { MARKETPLACE_HELPER_APP_SOURCE, MARKETPLACE_HELPER_INSTALL_URL, isHelperPong, versionAtLeast } from "@/lib/marketplace-helper";
import { KIJIJI_FILL_ON_STORE } from "@/lib/posting-copy";
import { SITE_HELPER_MIN_VERSION, siteHelperName } from "@/lib/site-helper-kit";
import { addListingPost } from "../actions";

// S869f: a copy kit for a site the landlord posts on themselves. Every part
// of the ad has its own Copy button. Where the site's ad link can be saved,
// pasting it marks the ad as posted.

// S872: is a helper that fills Rentals.ca and Zumper (1.4.0+) in this Chrome?
// Same ping and pong as the Kijiji row.
function useSiteHelper(enabled: boolean): "unknown" | "absent" | "old" | "ready" {
  const [state, setState] = useState<"unknown" | "absent" | "old" | "ready">("unknown");
  useEffect(() => {
    if (!enabled) return;
    let answered = false;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!isHelperPong(event.data)) return;
      answered = true;
      setState(versionAtLeast(event.data.version, SITE_HELPER_MIN_VERSION) ? "ready" : "old");
    };
    window.addEventListener("message", onMessage);
    const ping = () => window.postMessage({ source: MARKETPLACE_HELPER_APP_SOURCE, type: "ping" }, window.location.origin);
    const timers = [0, 600, 1500, 3000].map((ms) => window.setTimeout(ping, ms));
    const giveUp = window.setTimeout(() => {
      if (!answered) setState("absent");
    }, 3500);
    return () => {
      window.removeEventListener("message", onMessage);
      timers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(giveUp);
    };
  }, [enabled]);
  return state;
}

function HelperFill({ kit }: { kit: SiteCopyKit }) {
  const helper = useSiteHelper(!!kit.helperKit);
  if (!kit.helperKit) return null;
  const name = siteHelperName(kit.helperKit.site);
  // S873: the Store helper (1.5.2) fills this site, so point at it when it is missing or old.
  if (KIJIJI_FILL_ON_STORE && helper === "old") {
    return (
      <p className="mt-2 text-[12px] text-amber-800">
        Your Vacantless helper is an older version. Update it in Chrome, then reload this page, and it fills {name}&apos;s form for you.
      </p>
    );
  }
  if (KIJIJI_FILL_ON_STORE && helper === "absent") {
    return (
      <p className="mt-2 text-[12px] text-gray-600">
        <a href={MARKETPLACE_HELPER_INSTALL_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 hover:underline">
          Get the helper
        </a>{" "}
        for Chrome on a computer and it fills {name}&apos;s form for you, photos included.
      </p>
    );
  }
  if (helper !== "ready") return null;
  return (
    <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
      <p className="text-[12.5px] text-emerald-900">
        The Vacantless helper fills {name}&apos;s form for you, photos included, one step at a time. At the end you choose the site&apos;s fee, if any, and press Post yourself.
      </p>
      <button
        type="button"
        onClick={() =>
          window.postMessage(
            { source: MARKETPLACE_HELPER_APP_SOURCE, type: "site_fill", kit: kit.helperKit },
            window.location.origin,
          )
        }
        className="mt-2 rounded-lg bg-emerald-700 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-emerald-800"
      >
        Fill {name} for me →
      </button>
      <p className="mt-1 text-[11.5px] text-emerald-900/80">
        Sign in to {name} first. The first time, Chrome asks to let the helper work there.
      </p>
      {kit.helperKit.site === "rentals_ca" && !kit.helperKit.fields.some((f) => f.id.startsWith("rentalsca-util-")) ? (
        // S872: Rentals.ca will not go past Property Details without this answer.
        <p className="mt-1 text-[11.5px] font-semibold text-amber-800">
          Rentals.ca needs to know which utilities are in the rent. Answer heat, hydro and water on this rental first. They are under Edit listing, Parking and utilities.
        </p>
      ) : null}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        } catch {
          setCopied(false);
        }
      }}
      className="shrink-0 rounded-lg border border-indigo-600 bg-white px-2.5 py-1 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-50"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function SaveLinkForm({ propertyId, kit }: { propertyId: string; kit: SiteCopyKit }) {
  if (!kit.save) return null;
  const inputId = `site-link-${kit.key}-${propertyId}`;
  return (
    <form action={addListingPost} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="property_id" value={propertyId} />
      <input type="hidden" name="portal" value={kit.save.portal} />
      {kit.save.label ? <input type="hidden" name="label" value={kit.save.label} /> : null}
      <input type="hidden" name="status" value="live" />
      <label htmlFor={inputId} className="text-[12px] text-gray-700">
        Posted? Paste the link to your ad:
      </label>
      <input
        id={inputId}
        name="url"
        type="url"
        required
        placeholder={kit.save.placeholder}
        className="min-w-[220px] flex-1 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-[12.5px]"
      />
      <button
        type="submit"
        className="rounded-lg border border-emerald-700 px-3 py-1.5 text-[12.5px] font-semibold text-emerald-800 hover:bg-emerald-50"
      >
        Save link
      </button>
    </form>
  );
}

function KitFields({ propertyId, kit }: { propertyId: string; kit: SiteCopyKit }) {
  return (
    <div className="mt-2 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-[12.5px] text-gray-700">
      <p>Paste each part into the site&apos;s form.</p>
      <ul className="space-y-2">
        {kit.fields.map((f) => (
          <li key={f.id} className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900">{f.label}</p>
              <p className={f.long ? "line-clamp-3 whitespace-pre-line break-words" : "break-words"}>{f.value}</p>
            </div>
            <CopyButton text={f.value} />
          </li>
        ))}
      </ul>
      {kit.photosHref ? (
        <p>
          <a href={kit.photosHref} className="font-semibold text-indigo-700 hover:underline">
            Save the {kit.photoCount} photos
          </a>{" "}
          Then add them to your ad.
        </p>
      ) : null}
      {kit.save ? <SaveLinkForm propertyId={propertyId} kit={kit} /> : null}
      {kit.copyOnlyNote ? <p className="text-gray-600">{kit.copyOnlyNote}</p> : null}
    </div>
  );
}

/** The part under a site's name: cost, the link to the site, and the kit. */
export function SiteKitBody({
  propertyId,
  kit,
  showCost = true,
}: {
  propertyId: string;
  kit: SiteCopyKit;
  /** False where the row above already shows what the site costs. */
  showCost?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1">
      {showCost && kit.costLine ? <p className="text-[12px] text-gray-600">{kit.costLine}</p> : null}
      <p className="text-[12px] text-gray-600">You post it on your own account.</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
        <a
          href={kit.openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[12.5px] font-semibold text-indigo-700 hover:underline"
        >
          {kit.openLabel} ↗
        </a>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg border border-indigo-600 bg-white px-2.5 py-1 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-50"
        >
          {open ? "Hide copy kit" : "Copy kit"}
        </button>
      </div>
      <HelperFill kit={kit} />
      {open ? <KitFields propertyId={propertyId} kit={kit} /> : null}
    </div>
  );
}

/** More sites, one row each, for an account that posts its own ads. */
export function MoreSitesKits({ propertyId, kits }: { propertyId: string; kits: SiteCopyKit[] }) {
  if (kits.length === 0) return null;
  return (
    <div id="more-sites" className="mt-3 rounded-xl border border-indigo-100 bg-white p-3">
      <p className="text-sm font-semibold text-gray-900">More sites</p>
      <p className="mt-0.5 text-[12.5px] leading-relaxed text-gray-600">
        Your ad is ready to paste. Each kit carries your booking link.
      </p>
      <ul className="mt-2 divide-y divide-gray-100">
        {kits.map((kit) => (
          <li key={kit.key} id={`site-kit-${kit.key}`} className="py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-800">{kit.label}</span>
              {kit.liveUrl ? (
                <a
                  href={kit.liveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto rounded-full bg-green-50 px-2.5 py-1 text-[11px] font-bold text-green-700 underline-offset-2 hover:underline"
                >
                  On ↗
                </a>
              ) : null}
            </div>
            <SiteKitBody propertyId={propertyId} kit={kit} />
          </li>
        ))}
      </ul>
    </div>
  );
}
