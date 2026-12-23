// ============================================================================
// S884p: our own test rentals must never show on the public /rentals pages, in
// the sitemap, or in a search result. On 2026-12-22 an account named "S872
// Helper Test" had a rental reading "TEST LISTING, NOT FOR RENT" on
// /rentals/toronto and in the sitemap. The landlord switch (browse_listed)
// defaults to on, so a test account is public until someone turns it off.
// This is the belt to that switch's braces: a pure rule read by every public
// surface. It errs toward hiding. Tested in scripts/test-s884p-test-listing.ts.
// ============================================================================

// Gate K: narrow on purpose, so a real landlord is not hidden. A real ad can
// say "the garage is not for rent" or "do not contact the current tenants",
// and a real company can be called "S401 Rentals". So: the account name must
// hold the word test or QA; the text must call itself a test listing; the
// address must hold the word test or QA as a word.
// Gate K2: "Test Valley Homes" is a real name and "Test drive the
// neighbourhood" a real sentence. So the account name needs the word after
// another word ("Helper Test", "Stranger Test Rentals") or the word QA, and
// the text must call itself a test listing, rental, ad or unit.
const ORG_NAME = /\S\s+tests?\b|\bqa\b/i;
const TEXT = /\btest (listing|rental|ad|unit)\b/i;
const ADDRESS = /\btest\b|\bqa\b/i;

export function looksLikeTestListing(input: {
  orgName?: string | null;
  description?: string | null;
  address?: string | null;
}): boolean {
  if (input.orgName && ORG_NAME.test(input.orgName.trim())) return true;
  if (input.description && TEXT.test(input.description)) return true;
  if (input.address && ADDRESS.test(input.address)) return true;
  return false;
}
