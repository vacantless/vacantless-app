"use client";

import Link from "next/link";
import { TOOL_LABEL, TOOL_NEXT_LINE, type ToolKey } from "@/lib/tool-next-step";
import { ToolCapture } from "@/components/tool-capture";
import type { CaptureDates } from "@/lib/tool-capture-copy";
import { startWithCarry } from "@/components/tool-carry-store";
import type { ToolCarry } from "@/lib/tool-carry";

// S858b: shown under the download button once the filled form has opened
// (lib/tool-next-step.ts). Same colours as the tool's own boxes.
export function ToolDone({
  tool,
  signupHref,
  capture,
  carry,
}: {
  tool: ToolKey;
  signupHref: string;
  /** S878d: the dates to offer by email; no box when absent. */
  capture?: CaptureDates | null;
  /** S879a: what the first tenancy is filled with, kept in this browser only
   *  and only once "Start free" is pressed. */
  carry?: ToolCarry | null;
}) {
  function saveCarry(e: React.MouseEvent<HTMLAnchorElement>) {
    if (carry) startWithCarry(e, signupHref, carry);
  }
  return (
    <div role="status" className="mt-4 rounded-xl border-2 border-[#16756a] bg-[#edf5f0] p-4 text-[#15211d]">
      <p className="text-[1rem] font-extrabold">Done. Your {TOOL_LABEL[tool]} opened in a new tab.</p>
      <p className="mt-1 text-[0.9rem] leading-relaxed">
        Check every field, sign it and keep a copy. {TOOL_NEXT_LINE[tool]}
      </p>
      <p className="mt-3 text-[0.9rem] leading-relaxed">
        A free account keeps the rental, the tenant and the dates together.
        {carry ? " We fill in your first tenancy from this form, so you only check it and save." : ""}
      </p>
      <Link
        href={signupHref}
        onClick={saveCarry}
        className="mt-3 inline-flex rounded-lg bg-[#16756a] px-4 py-2.5 text-[0.95rem] font-bold text-white hover:bg-[#125f56]"
      >
        Start free
      </Link>
      {carry ? (
        <p className="mt-2 text-[0.8rem] text-[#59655f]">
          The form&apos;s details stay in this browser until you save the tenancy, and are cleared after a day.
        </p>
      ) : null}
      {capture ? <ToolCapture tool={tool} dates={capture} /> : null}
    </div>
  );
}
