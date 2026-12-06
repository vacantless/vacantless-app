// S870c: one source for how we describe posting to buyers, so the copy never
// runs ahead of what a landlord can install. Kijiji form filling needs helper
// 1.3.0+ (lib/kijiji-helper-kit.ts KIJIJI_HELPER_MIN_VERSION); the Chrome Web
// Store still has 1.2.8, which fills Marketplace only. Flip KIJIJI_FILL_ON_STORE
// to true the day the Store approves 1.3.0 or later; then also update
// messages/en.json and fr.json stage1.status.addonSubOff (static text; the
// posting-addon test fails until they match).
// Pure: no IO.

export const KIJIJI_FILL_ON_STORE = false;

/** "Marketplace: we fill the form, you press Post, with the helper on a computer". */
export const HELPER_FILL_LINE = KIJIJI_FILL_ON_STORE
  ? "Marketplace and Kijiji: we fill the form, you press Post, with the helper on a computer"
  : "Marketplace: we fill the form, you press Post, with the helper on a computer";

/** The sites that get a copy kit instead, as a sentence opener. */
export const KIT_SITES_LINE = KIJIJI_FILL_ON_STORE
  ? "Rentals.ca, Zumper and other sites: a ready kit to copy"
  : "Kijiji, Rentals.ca, Zumper and other sites: a ready kit to copy";

/** Short form for "Other sites: ..." lines. */
export const KIT_OTHER_LINE = KIJIJI_FILL_ON_STORE
  ? "Other sites: a ready kit to copy"
  : "Kijiji and other sites: a ready kit to copy";

/** The sites the helper fills, as a phrase ("Marketplace" or "Marketplace and Kijiji"). */
export const HELPER_FILL_SITES = KIJIJI_FILL_ON_STORE ? "Marketplace and Kijiji" : "Marketplace";
