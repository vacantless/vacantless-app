// ============================================================================
// S878i (PLAN-S878-FABLE-INDISPENSABLE item 4): the tenant page. One link per
// lease, no login. The move-in checklist is what tenants say they wish they
// had (insurance, hydro, gas, internet, photos, keys, mail, lease copy). Pure;
// the page is app/t/[token]. Tested in scripts/test-s878i-tenant-page.ts.
// ============================================================================
import { randomBytes } from "node:crypto";

export type ChecklistItem = { key: string; title: string; help: string };

export const MOVE_IN_CHECKLIST: readonly ChecklistItem[] = [
  { key: "insurance", title: "Get tenant insurance", help: "It covers your things and your liability. Send your landlord a copy of the policy." },
  { key: "hydro", title: "Put hydro in your name", help: "Call the local hydro company before move-in day so the power stays on." },
  { key: "gas", title: "Set up gas, if the unit has it", help: "Check your lease for which bills you pay. Skip this if heat is included." },
  { key: "internet", title: "Book internet", help: "Installs can take one to two weeks, so book early." },
  { key: "photos", title: "Take dated photos of every room", help: "Floors, walls, appliances and any damage, on move-in day. They protect your deposit and you." },
  { key: "keys", title: "Get every key and fob", help: "Count them with your landlord, including the mailbox and building keys." },
  { key: "mail", title: "Change your address", help: "Canada Post mail forwarding, your bank, your employer and the CRA." },
  { key: "lease", title: "Keep a signed copy of your lease", help: "Your landlord must give you one within 21 days of signing." },
  { key: "emergency", title: "Save the emergency number", help: "Know who to call for a leak, no heat or a lockout. It is on this page." },
];

const KEYS = new Set(MOVE_IN_CHECKLIST.map((i) => i.key));
export function isChecklistKey(k: string): boolean {
  return KEYS.has(k);
}

export function checklistProgress(doneKeys: readonly string[]): { done: number; total: number } {
  const done = new Set(doneKeys.filter(isChecklistKey)).size;
  return { done, total: MOVE_IN_CHECKLIST.length };
}

/** 24 random bytes, base64url: 32 url-safe characters. */
export function generateTenantPageToken(): string {
  return randomBytes(24).toString("base64url");
}

export function tenantPagePath(token: string): string {
  return `/t/${encodeURIComponent(token)}`;
}

/** A token we would mint: anything else is not looked up. */
export function looksLikeTenantPageToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(token);
}

/** Calendar years with rent paid, newest first. */
export function receiptYears(paidOn: readonly string[]): number[] {
  return [...new Set(paidOn.map((d) => Number(d.slice(0, 4))).filter((y) => y >= 2000))].sort((a, b) => b - a);
}
