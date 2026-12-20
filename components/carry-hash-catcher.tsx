"use client";

import { useEffect } from "react";
import { catchCarryHash } from "@/components/tool-carry-store";

// S879b: a free form sent from www.vacantless.com arrives in the # part of the
// sign-up link (lib/tool-carry.ts). Kept in this browser and wiped from the
// address bar at once. Renders nothing.
export function CarryHashCatcher() {
  useEffect(() => {
    catchCarryHash();
  }, []);
  return null;
}
