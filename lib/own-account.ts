// S879c: a record (rental, lease, renter, person, pay approval) opened while
// the browser is in a different account of the same login. Seen 2026-12-20:
// 251 Manitoba (Davis) opened under Agile; the Marketplace helper signed the
// ad "Agile Real Estate Group" and "Change to Available now" saved nothing,
// because every action is scoped to the current account. The page now
// switches to the record's own account first, the same way the menu's
// "Switch client" does. Pure.

export type OwnAccountInput = {
  recordOrgId: string | null | undefined;
  currentOrgId: string | null | undefined;
  /** The signed-in person's account ids (memberships). */
  memberOrgIds: readonly string[];
};

/** The account to switch to, or null when the page can show as it is. Only
 *  an account the person belongs to, so a switch can never loop. */
export function ownAccountToOpen(input: OwnAccountInput): string | null {
  const rec = input.recordOrgId ?? null;
  if (!rec || !input.currentOrgId || rec === input.currentOrgId) return null;
  return input.memberOrgIds.includes(rec) ? rec : null;
}
