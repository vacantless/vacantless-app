"use client";

import { useState } from "react";
import {
  CAPTURE_BUTTON,
  CAPTURE_FOOTNOTE,
  CAPTURE_HEADING,
  CAPTURE_LINE,
  TIPS_CONSENT_WORDING,
  type CaptureDates,
} from "@/lib/tool-capture-copy";
import type { ToolKey } from "@/lib/tool-next-step";

// S878d (SPEC-S878-FORMS-CAPTURE item 3): "Email me the dates" on a free form
// page. The tips box starts unticked (CASL express consent). For the lease,
// which is a plain form, the start date is read from the form at press time.
export function ToolCapture({
  tool,
  dates,
  readStartFrom,
}: {
  tool: ToolKey;
  dates?: CaptureDates | null;
  /** Lease page: the name of the start-date field to read when pressed. */
  readStartFrom?: string;
}) {
  const [email, setEmail] = useState("");
  const [tips, setTips] = useState(false);
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error" | "needdate">("idle");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    let d = dates ?? null;
    if (readStartFrom) {
      const el = document.querySelector<HTMLInputElement>(`[name="${readStartFrom}"]`);
      const v = el?.value ?? "";
      d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? { a: v } : null;
    }
    if (!d) {
      setState("needdate");
      return;
    }
    setState("busy");
    try {
      const res = await fetch("/api/tools/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool, email, tips, website, a: d.a, b: d.b ?? null, flag: d.flag ?? null }),
      });
      setState(res.ok ? "sent" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "sent") {
    return (
      <p role="status" className="mt-4 rounded-xl border border-[#16756a] bg-white p-3 text-[0.92rem] font-semibold text-[#15211d]">
        Sent. Check your inbox for the dates.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-[#d9e1dc] bg-white p-4 text-[#15211d]">
      <p className="text-[1rem] font-extrabold">{CAPTURE_HEADING}</p>
      <p className="mt-1 text-[0.9rem] leading-relaxed text-[#3b4a43]">{CAPTURE_LINE}</p>
      <label className="mt-3 block text-[0.85rem] font-semibold" htmlFor={`capture-email-${tool}`}>
        Email address
      </label>
      <input
        id={`capture-email-${tool}`}
        type="email"
        required
        maxLength={254}
        autoComplete="email"
        placeholder="you@email.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="mt-1 w-full rounded-lg border border-[#c9d3ce] px-3 py-2 text-[0.95rem]"
      />
      {/* Hidden from people; a bot that fills it is ignored. */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        className="hidden"
      />
      <label className="mt-3 flex items-start gap-2 text-[0.85rem] leading-snug text-[#3b4a43]">
        <input type="checkbox" checked={tips} onChange={(e) => setTips(e.target.checked)} className="mt-0.5" />
        <span>{TIPS_CONSENT_WORDING}</span>
      </label>
      <button
        type="submit"
        disabled={state === "busy"}
        className="mt-3 inline-flex rounded-lg bg-[#16756a] px-4 py-2.5 text-[0.95rem] font-bold text-white hover:bg-[#125f56] disabled:opacity-60"
      >
        {state === "busy" ? "Sending..." : CAPTURE_BUTTON}
      </button>
      {state === "error" && (
        <p className="mt-2 text-[0.85rem] text-red-700">That did not send. Check the address and try again.</p>
      )}
      {state === "needdate" && (
        <p className="mt-2 text-[0.85rem] text-red-700">Fill in the start date above first.</p>
      )}
      <p className="mt-3 text-[0.75rem] text-[#59655f]">{CAPTURE_FOOTNOTE}</p>
    </form>
  );
}
