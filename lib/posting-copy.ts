// S870c: one source for how we describe posting to buyers, so the copy never
// runs ahead of what a landlord can install. S873: the Chrome Web Store has
// helper 1.5.4 (published 2026-12-13), which fills Marketplace, Kijiji,
// Rentals.ca and Zumper; the landlord presses Post (or picks the site's plan).
// KIJIJI_FILL_ON_STORE keeps its name for the callers; true now means the
// Store helper fills all four sites. messages/en.json and fr.json
// stage1.status.addonSubOff must match POSTING_ADDON_NOTE_NOT_SOLD (static
// text; the posting-addon test fails until they match).
// Pure: no IO.

export const KIJIJI_FILL_ON_STORE = true;

/** "Marketplace, Kijiji, Rentals.ca and Zumper: we fill the form, you press Post, with the helper on a computer". */
export const HELPER_FILL_LINE = KIJIJI_FILL_ON_STORE
  ? "Marketplace, Kijiji, Rentals.ca and Zumper: we fill the form, you press Post, with the helper on a computer"
  : "Marketplace: we fill the form, you press Post, with the helper on a computer";

/** The sites that get a copy kit instead, as a sentence opener. */
export const KIT_SITES_LINE = KIJIJI_FILL_ON_STORE
  ? "Other sites: a ready kit to copy"
  : "Kijiji, Rentals.ca, Zumper and other sites: a ready kit to copy";

/** Short form for "Other sites: ..." lines. */
export const KIT_OTHER_LINE = KIJIJI_FILL_ON_STORE
  ? "Other sites: a ready kit to copy"
  : "Kijiji and other sites: a ready kit to copy";

/** The sites the helper fills, as a phrase. */
export const HELPER_FILL_SITES = KIJIJI_FILL_ON_STORE ? "Marketplace, Kijiji, Rentals.ca and Zumper" : "Marketplace";
