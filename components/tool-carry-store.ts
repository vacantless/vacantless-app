// S879a: the browser side of lib/tool-carry.ts. localStorage (not
// sessionStorage) so the carry survives the email-confirm link opening a new
// tab. Every call is guarded: private windows and blocked storage just skip.
import { CARRY_KEY, parseCarry, serializeCarry, type ToolCarry } from "@/lib/tool-carry";

export function storeCarry(c: ToolCarry): void {
  try {
    window.localStorage.setItem(CARRY_KEY, serializeCarry({ ...c, savedAt: Date.now() }));
  } catch {
    /* storage blocked: the sign-up still works, just without the prefill */
  }
}

export function readCarry(): ToolCarry | null {
  try {
    const c = parseCarry(window.localStorage.getItem(CARRY_KEY), Date.now());
    if (!c) window.localStorage.removeItem(CARRY_KEY);
    return c;
  } catch {
    return null;
  }
}

export function forgetCarry(): void {
  try {
    window.localStorage.removeItem(CARRY_KEY);
  } catch {
    /* nothing to clear */
  }
}
