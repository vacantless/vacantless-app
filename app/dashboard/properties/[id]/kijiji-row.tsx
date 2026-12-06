"use client";
import { KIJIJI_FILL_ON_STORE } from "@/lib/posting-copy";

import { useEffect, useState } from "react";
import {
  MARKETPLACE_HELPER_APP_SOURCE,
  MARKETPLACE_HELPER_INSTALL_URL,
  isHelperPong,
  versionAtLeast,
} from "@/lib/marketplace-helper";
import { KIJIJI_HELPER_MIN_VERSION, KIJIJI_HELPER_POST_URL, type KijijiHelperKit } from "@/lib/kijiji-helper-kit";
import { addListingPost } from "../actions";

// S868h: the Kijiji row for an account without the Posting add-on. With the
// Vacantless helper (1.3.0+) in this Chrome, "Fill Kijiji for me" opens
// Kijiji's post form and the helper fills it, photos included. The landlord
// pays Kijiji's fee if it asks and presses Post. The helper then
// saves the new ad's link here. Without the helper, the same details come as
// a copy kit.

export type KijijiKitData = {
  helperKit: KijijiHelperKit;
  details: { label: string; value: string }[];
  photosHref: string;
  photoCount: number;
};

type HelperState = "unknown" | "absent" | "old" | "ready";

// Same ping and pong as the Marketplace row: ask a few times, keep listening,
// and turn "ready" whenever the helper answers.
function useKijijiHelper(): HelperState {
  const [state, setState] = useState<HelperState>("unknown");
  useEffect(() => {
    let answered = false;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!isHelperPong(event.data)) return;
      answered = true;
      setState(versionAtLeast(event.data.version, KIJIJI_HELPER_MIN_VERSION) ? "ready" : "old");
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
  }, []);
  return state;
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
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
      {copied ? "Copied" : label}
    </button>
  );
}

function SaveLinkForm({ propertyId, label }: { propertyId: string; label: string }) {
  return (
    <form action={addListingPost} className="mt-2 flex flex-wrap items-center gap-2">
      <input type="hidden" name="property_id" value={propertyId} />
      <input type="hidden" name="portal" value="kijiji" />
      <input type="hidden" name="status" value="live" />
      <label htmlFor={`kijiji-link-${propertyId}`} className="text-[12px] text-gray-700">
        {label}
      </label>
      <input
        id={`kijiji-link-${propertyId}`}
        name="url"
        type="url"
        required
        placeholder="https://www.kijiji.ca/v-..."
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

function CopyKit({ propertyId, kit }: { propertyId: string; kit: KijijiKitData }) {
  const h = kit.helperKit;
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-[12.5px] text-gray-700">
      <p>
        <a href={KIJIJI_HELPER_POST_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 hover:underline">
          Open Kijiji&apos;s post form ↗
        </a>{" "}
        Sign in, then paste each part below.
      </p>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">Title</p>
          <p className="break-words">{h.title}</p>
        </div>
        <CopyButton text={h.title} />
      </div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">Description</p>
          <p className="line-clamp-3 whitespace-pre-line break-words">{h.description}</p>
        </div>
        <CopyButton text={h.description} />
      </div>
      <div>
        <p className="font-semibold text-gray-900">Details</p>
        <ul className="mt-1 space-y-1">
          {kit.details.map((d) => (
            <li key={d.label} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                {d.label}: <span className="text-gray-900">{d.value}</span>
              </span>
              <CopyButton text={d.value} />
            </li>
          ))}
        </ul>
      </div>
      {kit.photoCount > 0 ? (
        <p>
          <a href={kit.photosHref} className="font-semibold text-indigo-700 hover:underline">
            Save the {kit.photoCount} photos
          </a>{" "}
          Kijiji takes up to 10.
        </p>
      ) : null}
      <SaveLinkForm propertyId={propertyId} label="Posted? Paste the link to your ad:" />
    </div>
  );
}

export function KijijiRow({ propertyId, kit }: { propertyId: string; kit: KijijiKitData }) {
  const helper = useKijijiHelper();
  const [sent, setSent] = useState(false);
  const [showCopy, setShowCopy] = useState(false);
  const sentKey = `vl-kijiji-filled-${propertyId}`;
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads this tab's saved step after mount so server and browser HTML match
      if (window.sessionStorage.getItem(sentKey)) setSent(true);
    } catch {
      /* no storage */
    }
  }, [sentKey]);
  return (
    <div className="mt-2">
      <p className="text-[12px] text-gray-600">
        You post it on your own Kijiji account. You pay Kijiji&apos;s fee, if any.
      </p>
      {helper === "ready" ? (
        <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
          <p className="text-[12.5px] text-emerald-900">
            The Vacantless helper fills Kijiji&apos;s form for you, photos included. You check it and press Post.
          </p>
          <button
            type="button"
            onClick={() => {
              window.postMessage(
                { source: MARKETPLACE_HELPER_APP_SOURCE, type: "site_fill", kit: kit.helperKit },
                window.location.origin,
              );
              setSent(true);
              try {
                window.sessionStorage.setItem(sentKey, "1");
              } catch {
                /* no storage */
              }
            }}
            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-emerald-800"
          >
            Fill Kijiji for me →
          </button>
          <p className="mt-1 text-[11.5px] text-emerald-900/80">The first time, Chrome asks to let the helper work on Kijiji.</p>
          {sent ? (
            <div className="mt-3 rounded-lg border border-emerald-300 bg-white p-3">
              <p className="text-[12.5px] font-semibold text-emerald-900">After you press Post on Kijiji</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-[12.5px] text-emerald-900">
                <li>Open your new ad on Kijiji once.</li>
                <li>Come back to this tab. The ad shows as live here.</li>
              </ol>
              <SaveLinkForm propertyId={propertyId} label="Not showing as live? Paste the ad's link:" />
            </div>
          ) : null}
        </div>
      ) : !KIJIJI_FILL_ON_STORE && (helper === "old" || helper === "absent") ? (
        // S870c: the Store helper (1.2.8) cannot fill Kijiji yet, so offer the kit only.
        <p className="mt-2 text-[12px] text-gray-600">Copy the kit below into Kijiji&apos;s form. You press Post.</p>
      ) : helper === "old" ? (
        <p className="mt-2 text-[12px] text-amber-800">
          Your Vacantless helper is an older version. Update it in Chrome, then reload this page.
        </p>
      ) : helper === "absent" ? (
        <p className="mt-2 text-[12px] text-gray-600">
          <a href={MARKETPLACE_HELPER_INSTALL_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 hover:underline">
            Get the helper
          </a>{" "}
          for Chrome and it fills Kijiji&apos;s form for you, photos included.
        </p>
      ) : null}
      {showCopy || helper === "absent" || helper === "old" ? (
        <CopyKit propertyId={propertyId} kit={kit} />
      ) : (
        <button
          type="button"
          onClick={() => setShowCopy(true)}
          className="mt-2 text-[12px] font-semibold text-indigo-700 hover:underline"
        >
          Or copy it yourself
        </button>
      )}
    </div>
  );
}
