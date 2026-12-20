// S879a: the browser side of lib/tool-carry.ts. localStorage (not
// sessionStorage) so the carry survives the email-confirm link opening a new
// tab. Every call is guarded: private windows and blocked storage just skip.
import { CARRY_HASH, CARRY_HASH_SESSION_KEY, CARRY_KEY, carryFromHash, hrefWithCarry, parseCarry, serializeCarry, type ToolCarry } from "@/lib/tool-carry";

export function storeCarry(c: ToolCarry): void {
  try {
    window.localStorage.setItem(CARRY_KEY, serializeCarry({ ...c, savedAt: Date.now() }));
  } catch {
    /* storage blocked: the sign-up still works, just without the prefill */
  }
}

/** S879b: the press on "Start free". Stores it here too (same address) and
 *  sends it along in the # part for the move to app.vacantless.com. A
 *  cmd/ctrl click or middle click keeps the browser's own behaviour. */
export function startWithCarry(e: React.MouseEvent<HTMLAnchorElement>, href: string, c: ToolCarry): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const stamped = { ...c, savedAt: Date.now() };
  storeCarry(stamped);
  e.preventDefault();
  window.location.assign(hrefWithCarry(href, stamped));
}

/** S879b: on any app page, take a carry from the # part, keep it, and clear
 *  it from the address bar so it is not bookmarked or shared. */
export function catchCarryHash(): void {
  try {
    // The inline script in app/layout.tsx normally moved it already.
    const held = window.sessionStorage.getItem(CARRY_HASH_SESSION_KEY);
    window.sessionStorage.removeItem(CARRY_HASH_SESSION_KEY);
    const inBar = window.location.hash.startsWith(`#${CARRY_HASH}`);
    const raw = held ?? (inBar ? window.location.hash : null);
    if (inBar) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (!raw) return;
    const c = carryFromHash(raw, Date.now());
    if (c) window.localStorage.setItem(CARRY_KEY, serializeCarry(c));
  } catch {
    /* storage blocked: sign-up works without the prefill */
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
