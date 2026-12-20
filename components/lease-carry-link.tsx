"use client";

import Link from "next/link";
import { carryFromLeaseFields } from "@/lib/tool-carry";
import { startWithCarry } from "@/components/tool-carry-store";

// S879a: the standard lease page's "Start free". The lease is a plain form, so
// its fields are read at the press, and only if a start date was entered.
export function LeaseCarryLink({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  function save(e: React.MouseEvent<HTMLAnchorElement>) {
    const get = (name: string) => {
      const els = document.querySelectorAll<HTMLInputElement>(`[name="${name}"]`);
      for (const el of els) {
        if ((el.type === "radio" || el.type === "checkbox") && !el.checked) continue;
        return el.value ?? "";
      }
      return "";
    };
    const c = carryFromLeaseFields(get, Date.now());
    if (c.startDate || c.address) startWithCarry(e, href, c);
  }
  return (
    <Link href={href} onClick={save} className={className}>
      {children}
    </Link>
  );
}
