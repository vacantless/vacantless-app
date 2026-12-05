"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  siteSigninIsOpen,
  siteSigninSafeViewUrl,
  siteSigninView,
  SITE_SIGNIN_LABEL,
  type SiteSigninChannel,
} from "@/lib/site-signin";
import {
  cancelSiteSignin,
  confirmSiteSignin,
  failStalledSiteSignin,
  prestartSiteSignin,
  readSiteSigninWindow,
  sendSiteSigninCode,
  startNextSiteSignin,
  type SiteSigninWindowRead,
} from "./actions";

/** S735: seconds between "done" and the next site's window opening. S841g: it is already starting, so 3. */
const NEXT_DELAY_S = 3;

/** S728: how long "starting" may last before the page gives up on it. */
const STARTING_LIMIT_MS = 3 * 60_000;

const TONE: Record<string, string> = {
  wait: "border-gray-200 bg-white",
  action: "border-brand/30 bg-brand/[0.03]",
  ok: "border-green-200 bg-green-50",
  bad: "border-amber-200 bg-amber-50",
};

export function WindowPanel({
  channel,
  initial,
  nextChannel = null,
  propertyId = null,
}: {
  channel: SiteSigninChannel;
  initial: NonNullable<SiteSigninWindowRead>;
  /** S735 (item 7): in one-sitting mode, the site whose window opens when this one is done. */
  nextChannel?: SiteSigninChannel | null;
  propertyId?: string | null;
}) {
  const [win, setWin] = useState(initial);
  // S735: count down, then open the next site's window. "Stop here" cancels it.
  const [nextIn, setNextIn] = useState<number | null>(null);
  const [stopped, setStopped] = useState(false);
  // S841g: the next site's window starts while this one is open, so it is
  // ready when the landlord gets to it. "Stop here" closes it again.
  const prestarted = useRef<string | null>(null);
  const prestarting = useRef(false);
  useEffect(() => {
    if (!nextChannel || stopped || prestarting.current) return;
    if (win.status !== "ready" && win.status !== "saving" && win.status !== "done") return;
    prestarting.current = true;
    void prestartSiteSignin(nextChannel).then((id) => {
      prestarted.current = id;
    });
  }, [win.status, nextChannel, stopped]);
  useEffect(() => {
    if (win.status !== "done" || !nextChannel || stopped) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starts the next-site countdown when this window is done
    if (nextIn == null) setNextIn(NEXT_DELAY_S);
    if (nextIn === 0) {
      void startNextSiteSignin(nextChannel, propertyId);
      return;
    }
    const t = setTimeout(() => setNextIn((n) => (n == null ? n : n - 1)), 1000);
    return () => clearTimeout(t);
  }, [win.status, nextChannel, stopped, nextIn, propertyId]);
  const [pending, startTransition] = useTransition();
  const [asked, setAsked] = useState(false);
  // S840: a code from an email or text, typed into the window for the landlord.
  const [code, setCode] = useState("");
  const [codeNote, setCodeNote] = useState<"sent" | "not_a_code" | "failed" | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const router = useRouter();
  // S724 (V251-23): when an open window ends (closed after 25 minutes, stopped,
  // failed or done) re-render the page, so "Try again" shows without a reload.
  const wasOpen = useRef(siteSigninIsOpen(initial.status));
  useEffect(() => {
    if (wasOpen.current && !siteSigninIsOpen(win.status)) {
      wasOpen.current = false;
      router.refresh();
    }
  }, [win.status, router]);

  // S728: a window stuck at "starting" is given up on after three minutes,
  // so the landlord sees "The window did not open" and a Try again, not a
  // spinner that never ends (the runner may be asleep).
  // S863: the start time is read once after mount (not during render).
  const startingSince = useRef<number | null>(null);
  useEffect(() => {
    if (startingSince.current === null) startingSince.current = Date.now();
  }, []);
  useEffect(() => {
    if (!siteSigninIsOpen(win.status)) return;
    const timer = setInterval(async () => {
      if (win.status === "starting" && startingSince.current !== null && Date.now() - startingSince.current > STARTING_LIMIT_MS) {
        await failStalledSiteSignin(win.id);
      }
      const next = await readSiteSigninWindow(win.id);
      if (next) {
        setWin(next);
        if (next.detail === "not_signed_in_yet" || next.detail === "enter_code") setAsked(false);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [win.id, win.status]);

  // S724 (V251-20): show the minutes left, so the window never closes by surprise.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!siteSigninIsOpen(win.status) || !win.expiresAt) return;
    const t = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(t);
  }, [win.status, win.expiresAt]);
  const minutesLeft = win.expiresAt
    ? Math.max(0, Math.ceil((Date.parse(win.expiresAt) - nowMs) / 60000))
    : null;

  const view = siteSigninView(channel, win.status, win.detail);
  const link = siteSigninSafeViewUrl(win.viewUrl);

  return (
    <div className={`rounded-2xl border p-5 shadow-sm ${TONE[view.tone]}`}>
      <h2 className="text-base font-semibold text-gray-900">{view.title}</h2>
      <p className="mt-1 max-w-xl text-sm text-gray-600">{view.body}</p>

      {win.status === "done" && nextChannel && !stopped && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-gray-800">
            Next: {SITE_SIGNIN_LABEL[nextChannel]}. Its window opens in {nextIn ?? NEXT_DELAY_S} seconds.
          </span>
          <button
            type="button"
            onClick={() => setNextIn(0)}
            className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white shadow-sm"
          >
            Open it now
          </button>
          <button
            type="button"
            onClick={() => {
              setStopped(true);
              if (prestarted.current) void cancelSiteSignin(prestarted.current);
            }}
            className="text-sm text-gray-500 underline"
          >
            Stop here
          </button>
        </div>
      )}
      {win.status === "done" && nextChannel && stopped && (
        <p className="mt-3 text-sm text-gray-600">Stopped. You can sign in to {SITE_SIGNIN_LABEL[nextChannel]} any time from Your rental sites.</p>
      )}

      {win.status === "starting" && (
        <div className="mt-4 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-gray-100">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-brand" />
        </div>
      )}

      {win.status === "ready" && link && (
        <div className="mt-4 space-y-3">
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm"
          >
            Open the sign-in window
          </a>
          {win.expiresAt && (
            <p className="text-xs text-gray-500">
              The window stays open until{" "}
              {new Date(win.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
              {minutesLeft != null ? ` ${minutesLeft === 1 ? "1 minute" : `${minutesLeft} minutes`} left.` : ""}
            </p>
          )}
          {/* S811 (REVIEW-S805 finding 10): the window's one-time password rides
              in the link, so the window never asks for it (watched live on
              Zumper, 2026-11-17). No password line, no web-address warning. */}
          <p className="text-xs text-gray-500">
            This opens {SITE_SIGNIN_LABEL[channel]} inside a Vacantless window.
          </p>
          {/* S840: the window is a remote screen, so a copied code cannot be pasted into it. */}
          <form
            className="rounded-xl border border-gray-200 bg-white p-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (sendingCode) return;
              setSendingCode(true);
              const res = await sendSiteSigninCode(win.id, code);
              setCodeNote(res);
              if (res === "sent") setCode("");
              setSendingCode(false);
            }}
          >
            <label htmlFor="signin-code" className="block text-sm font-medium text-gray-800">
              Got a code by email or text?
            </label>
            <p className="mt-0.5 text-xs text-gray-500">
              Click the code box in the window first. Then paste the code here. We type it in for you.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                id="signin-code"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setCodeNote(null);
                }}
                inputMode="text"
                autoComplete="one-time-code"
                maxLength={20}
                placeholder="Paste the code"
                className="w-44 rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={sendingCode || code.trim() === ""}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
              >
                {sendingCode ? "Sending..." : "Type it in the window"}
              </button>
            </div>
            {codeNote === "sent" && (
              <p role="status" className="mt-2 text-xs text-green-700">
                Sent. It shows in the window in a few seconds.
              </p>
            )}
            {codeNote === "not_a_code" && (
              <p role="status" className="mt-2 text-xs text-amber-700">
                That does not look like a code. A code is 4 to 12 letters or numbers. Type your password in the window itself.
              </p>
            )}
            {codeNote === "failed" && (
              <p role="status" className="mt-2 text-xs text-amber-700">
                We could not send it. Type the code in the window.
              </p>
            )}
          </form>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={pending || asked}
              onClick={() =>
                startTransition(async () => {
                  setAsked(true);
                  await confirmSiteSignin(win.id);
                })
              }
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
            >
              {asked ? "Checking..." : "I'm signed in"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  await cancelSiteSignin(win.id);
                  setWin({ ...win, status: "cancelled", viewUrl: null });
                })
              }
              className="text-sm text-gray-500 underline"
            >
              Stop
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
