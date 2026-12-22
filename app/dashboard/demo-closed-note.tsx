"use client";

import { useSearchParams } from "next/navigation";
import { DEMO_CLOSED_PARAM, DEMO_CLOSED_VALUE } from "@/lib/demo-account";

// S883c: the demo login tried a page that is not part of the demo and was sent
// back to Today (lib/demo-account.ts). Say so, in the demo banner.
export function DemoClosedNote() {
  const params = useSearchParams();
  if (params.get(DEMO_CLOSED_PARAM) !== DEMO_CLOSED_VALUE) return null;
  return (
    <p className="mt-1 w-full font-medium" role="status">
      That page is not part of the demo, so you are back on Today. It opens in your own account.
    </p>
  );
}
