"use client";

// S861e: "Phone and computer alerts" on My settings (lib/push.ts,
// lib/push-server.ts). Turned on per device; the kind switches follow the
// person to every device. On iPhone and iPad it works only from the
// home-screen app, so the card says how to add it first.
import { useCallback, useEffect, useState } from "react";
import { iosNeedsHomeScreen, PUSH_KINDS, type PushKind } from "@/lib/push";
import {
  loadPushState,
  removePushSubscription,
  savePushSubscription,
  sendTestPush,
  setPushKindOff,
  type PushState,
} from "./push-actions";

const BUTTON =
  "rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";
const PRIMARY =
  "rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50";

type Support = "checking" | "yes" | "no" | "add_to_home_screen" | "blocked";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // The same worker the Android share uses (public/share-sw.js): one per site.
  const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/share-sw.js"));
  await navigator.serviceWorker.ready;
  return reg;
}

export function PushAlertsCard() {
  const [support, setSupport] = useState<Support>("checking");
  const [state, setState] = useState<PushState | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    let ep: string | null = null;
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      ep = (await reg?.pushManager.getSubscription())?.endpoint ?? null;
    } catch {
      ep = null;
    }
    setEndpoint(ep);
    setState(await loadPushState(ep));
  }, []);

  useEffect(() => {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser alert support after mount so server and browser HTML match
    if (iosNeedsHomeScreen(navigator.userAgent, standalone)) setSupport("add_to_home_screen");
    else if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) setSupport("no");
    else if (Notification.permission === "denied") setSupport("blocked");
    else setSupport("yes");
    load().catch(() => undefined);
  }, [load]);

  async function turnOn() {
    setBusy(true);
    setMessage(null);
    try {
      const key = state?.publicKey;
      if (!key) throw new Error("no key");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setSupport(permission === "denied" ? "blocked" : "yes");
        setMessage({ tone: "err", text: "Alerts need your OK. Press Allow when your phone or browser asks." });
        return;
      }
      const reg = await registration();
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      const saved = await savePushSubscription(sub.toJSON(), navigator.userAgent);
      if (!saved.ok) throw new Error("save");
      await load();
      setMessage({ tone: "ok", text: "Alerts are on for this device. Press Send a test alert to see one." });
    } catch {
      setMessage({ tone: "err", text: "That did not work. Refresh the page and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setMessage(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await removePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      await load();
      setMessage({ tone: "ok", text: "Alerts are off for this device." });
    } catch {
      setMessage({ tone: "err", text: "That did not work. Refresh the page and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setMessage(null);
    const r = await sendTestPush().catch(() => ({ ok: false, sent: 0 }));
    setBusy(false);
    setMessage(
      r.ok
        ? { tone: "ok", text: `Sent to ${r.sent} ${r.sent === 1 ? "device" : "devices"}. It can take a few seconds.` }
        : { tone: "err", text: "No alert went out. Turn alerts on for this device first." },
    );
  }

  async function toggle(kind: PushKind, on: boolean) {
    setBusy(true);
    const r = await setPushKindOff(kind, !on).catch(() => ({ ok: false, offKinds: state?.offKinds ?? [] }));
    setBusy(false);
    if (r.ok && state) setState({ ...state, offKinds: r.offKinds });
    else setMessage({ tone: "err", text: "That did not save. Try again." });
  }

  const on = !!state?.thisDevice;
  const others = Math.max(0, (state?.devices ?? 0) - (on ? 1 : 0));

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" id="alerts">
      <h3 className="text-sm font-semibold text-gray-900">
        Phone and computer alerts{" "}
        {state && support === "yes" && (
          <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ${on ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-600"}`}>
            {on ? "On here" : "Off here"}
          </span>
        )}
      </h3>
      <p className="mt-1 text-sm text-gray-600">
        An alert on this phone or computer the moment a renter writes, a viewing changes, a tenant reports an emergency or
        a rent payment fails. Your emails do not change.
      </p>

      {support === "add_to_home_screen" && (
        <p className="mt-3 text-sm text-gray-700">
          On iPhone and iPad, alerts work from the Vacantless app on your home screen. In Safari press Share, then Add to
          Home Screen. Open Vacantless from the home screen and come back here.
        </p>
      )}
      {support === "no" && (
        <p className="mt-3 text-sm text-gray-700">This browser cannot show alerts. Try Chrome, Edge, Firefox or Safari.</p>
      )}
      {support === "blocked" && (
        <p className="mt-3 text-sm text-gray-700">
          Alerts are blocked for Vacantless on this device. Allow notifications for vacantless.com in your browser or phone
          settings, then refresh this page.
        </p>
      )}

      {message && (
        <p className={`mt-3 text-sm ${message.tone === "ok" ? "text-green-700" : "text-red-600"}`}>{message.text}</p>
      )}

      {support === "yes" && state && (
        <div className="mt-3 flex flex-wrap gap-2">
          {!on ? (
            <button type="button" onClick={turnOn} disabled={busy || !state.publicKey} className={PRIMARY}>
              {busy ? "One moment..." : "Turn on alerts here"}
            </button>
          ) : (
            <button type="button" onClick={turnOff} disabled={busy} className={BUTTON}>
              Turn off here
            </button>
          )}
          {(state.devices ?? 0) > 0 && (
            <button type="button" onClick={test} disabled={busy} className={BUTTON}>
              Send a test alert
            </button>
          )}
        </div>
      )}

      {state && state.devices > 0 && (
        <div className="mt-4 space-y-2">
          <p className="text-xs font-medium text-gray-600">
            Alerts I get{others > 0 ? ` (also on ${others} other ${others === 1 ? "device" : "devices"})` : ""}
          </p>
          {PUSH_KINDS.map((k) => {
            const kindOn = !state.offKinds.includes(k.kind);
            return (
              <label key={k.kind} className="flex items-start gap-2 text-sm text-gray-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={kindOn}
                  disabled={busy}
                  onChange={(e) => toggle(k.kind, e.target.checked)}
                />
                <span>
                  {k.label}
                  <span className="block text-xs text-gray-500">{k.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
