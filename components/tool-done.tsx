"use client";

import Link from "next/link";
import { TOOL_LABEL, TOOL_NEXT_LINE, type ToolKey } from "@/lib/tool-next-step";

// S858b: shown under the download button once the filled form has opened
// (lib/tool-next-step.ts). Same colours as the tool's own boxes.
export function ToolDone({ tool, signupHref }: { tool: ToolKey; signupHref: string }) {
  return (
    <div role="status" className="mt-4 rounded-xl border-2 border-[#16756a] bg-[#edf5f0] p-4 text-[#15211d]">
      <p className="text-[1rem] font-extrabold">Done. Your {TOOL_LABEL[tool]} opened in a new tab.</p>
      <p className="mt-1 text-[0.9rem] leading-relaxed">
        Check every field, sign it and keep a copy. {TOOL_NEXT_LINE[tool]}
      </p>
      <p className="mt-3 text-[0.9rem] leading-relaxed">
        A free account keeps the rental, the tenant and the dates together.
      </p>
      <Link
        href={signupHref}
        className="mt-3 inline-flex rounded-lg bg-[#16756a] px-4 py-2.5 text-[0.95rem] font-bold text-white hover:bg-[#125f56]"
      >
        Start free
      </Link>
    </div>
  );
}
