"use client";

import { useEffect, useState } from "react";
import {
  isHelperPong,
  MARKETPLACE_HELPER_APP_SOURCE,
  MARKETPLACE_HELPER_INSTALL_URL,
} from "@/lib/marketplace-helper";

// S751: tell a new landlord about the Vacantless helper (the Chrome extension
// that fills the Marketplace form; S873: Kijiji, Rentals.ca and Zumper too). Optional and not counted as a
// setup step: whether it is installed is only known in this browser, so the
// tip asks the helper itself (the same ping the dashboard sync uses) and says
// "installed" only when the helper answers.

export function HelperInstallTip() {
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (isHelperPong(event.data)) setInstalled(true);
    };
    window.addEventListener("message", onMessage);
    const ping = () => window.postMessage({ source: MARKETPLACE_HELPER_APP_SOURCE, type: "ping" }, window.location.origin);
    const timers = [0, 800, 2500].map((ms) => window.setTimeout(ping, ms));
    return () => {
      window.removeEventListener("message", onMessage);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  return (
    <section
      aria-labelledby="helper-tip-title"
      className="mt-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
    >
      <h2 id="helper-tip-title" className="font-semibold text-gray-900">
        The Vacantless helper for Chrome
      </h2>
      {installed ? (
        <p className="mt-1 text-sm leading-relaxed text-gray-600">
          The helper is installed in this browser. On a rental&apos;s Marketplace, Kijiji, Rentals.ca and Zumper rows, it
          fills each site&apos;s form for you, photos included.
        </p>
      ) : (
        <p className="mt-1 text-sm leading-relaxed text-gray-600">
          Rental sites let only you post your ad, from your own account. On a computer,{" "}
          <a
            href={MARKETPLACE_HELPER_INSTALL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-brand hover:underline"
          >
            add the free Vacantless helper to Chrome
          </a>{" "}
          and it fills the Marketplace, Kijiji, Rentals.ca and Zumper forms for you, photos included. You press Post;
          the helper does the typing. Other sites get a ready kit to copy.
        </p>
      )}
    </section>
  );
}
