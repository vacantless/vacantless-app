"use client";

import { useEffect, useState } from "react";
import { replyKitText, type ReplyKitCard } from "@/lib/reply-kit";
import { addChatRenter } from "./actions";

// S750: the phone reply kit. One name box for all cards, a site button per
// live ad, then Copy (clipboard) or Share (the phone's share sheet, which
// lists Messenger, Messages and WhatsApp). Nothing is sent from here.
// S767: "Add this renter" saves the chat renter in Renters (name only).
// S812: "They asked about" swaps the reply for an answer from the rental's own
// details (only the ones on file). With a name typed, Copy or Share also saves
// the renter, so no second tap is needed.

export function ReplyKit({ cards, phone }: { cards: ReplyKitCard[]; phone: string | null }) {
  const [name, setName] = useState("");
  // S750: on a phone, until it is opened from the home screen, say how to save it.
  const [showSave, setShowSave] = useState(false);
  useEffect(() => {
    try {
      const nav = navigator as Navigator & { standalone?: boolean };
      const installed = nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
      const phone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the device after mount so server and browser HTML match
      setShowSave(phone && !installed);
    } catch {
      setShowSave(false);
    }
  }, []);
  const saveBanner = showSave ? (
    <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
      <p className="font-semibold">Save this to your home screen</p>
      <p className="mt-1">Tap Share, then &quot;Add to Home Screen&quot;. It opens like an app next time.</p>
    </div>
  ) : null;
  if (cards.length === 0) {
    return (
      <div className="mt-4 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600">
        No rentals are available right now.
      </div>
    );
  }
  return (
    <div className="mt-4 space-y-4">
      {saveBanner}
      <label className="block">
        <span className="text-xs font-medium text-gray-600">Renter&apos;s name, as the chat shows it</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoCapitalize="words"
          autoComplete="off"
          placeholder="e.g. Khushpreet"
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-3 text-base focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        />
        {name.trim() ? (
          <button type="button" onClick={() => setName("")} className="mt-1 text-xs font-medium text-gray-600 underline">
            Clear the name for the next renter
          </button>
        ) : (
          <span className="mt-1 block text-xs text-gray-500">With a name here, Copy also saves the renter in Renters.</span>
        )}
      </label>
      {cards.map((card) => (
        <ReplyCard key={card.propertyId} card={card} phone={phone} name={name} />
      ))}
    </div>
  );
}

function ReplyCard({ card, phone, name }: { card: ReplyKitCard; phone: string | null; name: string }) {
  const [siteKey, setSiteKey] = useState(card.sites[0]?.key ?? "direct");
  const [done, setDone] = useState<string | null>(null);
  const [added, setAdded] = useState<{ ok: boolean; message: string } | null>(null);
  const [adding, setAdding] = useState(false);
  // S812: null is the "still available" reply; otherwise one of card.answers.
  const [answerKey, setAnswerKey] = useState<string | null>(null);
  // Names already saved from this card, so a second Copy does not save twice.
  const [savedNames, setSavedNames] = useState<string[]>([]);
  const site = card.sites.find((s) => s.key === siteKey) ?? card.sites[0];

  /** Copy or Share with a name typed: save the renter once, quietly. */
  async function saveOnCopy(): Promise<string | null> {
    const typed = name.trim();
    if (!card.available || !typed) return null;
    if (savedNames.includes(typed.toLowerCase())) return null;
    try {
      const r = await addChatRenter({ propertyId: card.propertyId, siteKey: site.key, name: typed });
      if (r.ok) {
        setSavedNames((list) => [...list, typed.toLowerCase()]);
        setAdded(null);
        return r.message;
      }
      return r.message;
    } catch {
      return "The renter was not saved. Tap Add below to try again.";
    }
  }

  async function addRenter() {
    if (!name.trim()) {
      setAdded({ ok: false, message: "Type the renter's name at the top first." });
      return;
    }
    setAdding(true);
    try {
      setAdded(await addChatRenter({ propertyId: card.propertyId, siteKey: site.key, name }));
    } catch {
      setAdded({ ok: false, message: "We could not add the renter. Try again." });
    } finally {
      setAdding(false);
    }
  }
  const text = replyKitText({ card, site, phone, renterName: name, answerKey });

  async function copy() {
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copied = false;
    }
    setDone(copied ? "Copied. Paste it in the chat." : "Press and hold the reply below to copy it.");
    const saved = copied ? await saveOnCopy() : null;
    if (saved) setDone(`Copied. Paste it in the chat. ${saved}`);
    setTimeout(() => setDone(null), saved ? 5000 : 2500);
  }
  async function share() {
    const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ text });
      } catch {
        // The landlord closed the share sheet; nothing to do.
        return;
      }
      const saved = await saveOnCopy();
      if (saved) {
        setDone(saved);
        setTimeout(() => setDone(null), 5000);
      }
    } else {
      await copy();
    }
  }

  return (
    <section className={`rounded-2xl border bg-white p-4 shadow-sm ${card.available ? "border-gray-200" : "border-amber-200"}`}>
      <div className="flex gap-3">
        {card.photos[0] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.photos[0]} alt="" className="h-24 w-24 shrink-0 rounded-xl object-cover" />
        ) : (
          <div className="h-24 w-24 shrink-0 rounded-xl bg-gray-100" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-2xl font-bold text-gray-900">{card.rentLabel ?? "No rent set"}</div>
            {!card.available && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Rented</span>
            )}
          </div>
          <div translate="no" className="notranslate text-sm font-medium text-gray-800">{card.rental}</div>
          {card.facebookTitle && <div className="text-xs text-gray-500">On Facebook: {card.facebookTitle}</div>}
          {card.priceShared && (
            <div className="mt-1 text-xs font-medium text-amber-700">Another rental has this price. Match the photo.</div>
          )}
        </div>
      </div>
      {card.photos.length > 1 && (
        <div className="mt-2 flex gap-2">
          {card.photos.slice(1).map((u) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={u} src={u} alt="" className="h-14 w-14 rounded-lg object-cover" />
          ))}
        </div>
      )}
      {card.available && (
        <div className="mt-1 text-xs text-gray-600">
          {card.hasViewingTimes
            ? card.nextTimes
              ? `Next open: ${card.nextTimes}`
              : "Viewing times are open."
            : "No viewing times open: the reply asks renters to send their details."}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {card.sites.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setSiteKey(s.key)}
            className={`rounded-full border px-3 py-1.5 text-sm ${
              s.key === site.key ? "border-brand bg-brand text-white" : "border-gray-300 bg-white text-gray-700"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {card.answers.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-medium text-gray-600">They asked about</div>
          <div className="mt-1 flex flex-wrap gap-2">
            {[{ key: null as string | null, label: "Is it available?" }, ...card.answers.map((a) => ({ key: a.key as string | null, label: a.label }))].map((a) => (
              <button
                key={a.key ?? "available"}
                type="button"
                onClick={() => setAnswerKey(a.key)}
                aria-pressed={a.key === answerKey}
                className={`rounded-full border px-3 py-1.5 text-sm ${
                  a.key === answerKey ? "border-gray-900 bg-gray-900 text-white" : "border-gray-300 bg-white text-gray-700"
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="mt-3 select-all whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-800">{text}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={copy} className="rounded-xl bg-brand px-4 py-3 text-base font-semibold text-white">
          Copy reply
        </button>
        <button type="button" onClick={share} className="rounded-xl border border-gray-300 bg-white px-4 py-3 text-base font-semibold text-gray-800">
          Share
        </button>
      </div>
      {done && <p className="mt-2 text-sm text-green-700">{done}</p>}
      {card.available && !savedNames.includes(name.trim().toLowerCase()) && (
        <div className="mt-3 border-t border-gray-100 pt-3">
          <button
            type="button"
            onClick={addRenter}
            disabled={adding}
            className="w-full rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800 disabled:opacity-60"
          >
            {adding ? "Adding..." : site.key === "direct" ? "Add this renter to Renters" : `Add this ${site.label} renter to Renters`}
          </button>
          {added && <p className={`mt-2 text-sm ${added.ok ? "text-green-700" : "text-red-700"}`}>{added.message}</p>}
        </div>
      )}
    </section>
  );
}
