import { NON_PRODUCTION_ORGANIZATION_IDS } from "./channel-provenness";

// S700g: Noam's own test and demo orgs send him a daily pile of operator emails
// (leasing snapshot, listing health, "a Kijiji post is prepared"). Every member
// of these orgs is one of Noam's own addresses [verified 2026-10-07 via SQL].
// sendOrgNotification skips every org listed here. Remove an id to hear from
// that org again. Never list a real customer org.
export const QUIET_NOTIFICATION_ORGANIZATION_IDS: readonly string[] = [
  ...NON_PRODUCTION_ORGANIZATION_IDS,
  "b2cb4eab-9a29-4972-8fca-564dc8ca6a61", // Abbas Husain (demo org, Noam's logins only)
  "9315e41e-1c03-43e3-9c8f-78563512f302", // Davis Muscovitch Rentals (Noam's login only)
  // S751: three more of Noam's test sign-ups (his +aliases are the only members
  // [verified 2026-11-05 via SQL]). Lakeview's dead Zumper sign-in was the only
  // "problem" in the 2026-11-05 health email. Quiet only: they stay out of
  // NON_PRODUCTION_ORGANIZATION_IDS so channel proof they gathered still counts.
  "b6fdceb7-e7f6-4f54-bbab-107ae5d3254a", // Lakeview Rentals (S712, nmuscovitch+s712)
  "1d6a9dde-7fd7-46ac-ad36-6823dacaa2cf", // Stranger Five Rentals (noam+stranger5)
  "ad03ea5d-17ab-4b89-b030-345af1e0479d", // S731 Founding Test (nmuscovitch+s713)
  // S806: Noam's S799 stranger-walk sign-up (noammuscovitch+s799 is the only
  // member [verified 2026-11-16 via SQL]); its 4 pm leasing snapshot reached him.
  "f06d6b49-b9b3-416d-b52b-11ac11f92584", // S799 Stranger Test Rentals
  // S882c: three more test accounts [ids read by name via SQL 2026-12-22].
  "5f9cfeb8-7c80-4522-ab34-3f856d6bf994", // S821 Newcomer Test Rentals
  "70408bae-f5cd-413f-ab79-479c1137f0cf", // S834 Rent Walk Test
  "5adae41c-a15e-4492-8e4a-a493392b0b2c", // S872 Helper Test
];

const QUIET = new Set(QUIET_NOTIFICATION_ORGANIZATION_IDS);

export function isQuietNotificationOrg(orgId: string | null | undefined): boolean {
  return !!orgId && QUIET.has(orgId);
}
