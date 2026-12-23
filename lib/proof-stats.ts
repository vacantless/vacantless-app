// S740 (review item 4): ONE set of founder-rental proof figures for every
// page. The home page showed 258 / 107 / "8 in 10" in the hero and 276 / 112 /
// "nearly 9 in 10" in the Posting block. Counted from the database on
// 2026-11-05 (S752) for Agile Real Estate Group: 289 leads (the first
// 2026-05-08), 116 renters with a viewing, 101 of the 116 booked within an
// hour of their first inquiry (87%). The "9 in 10" is of renters who BOOKED,
// not of all inquiries; every label says so (S752, outside review). Update
// PROOF only, from the database, never from memory; everything below reads
// from it.
// S838 recount (2026-11-23, same rule: leads; renters with any showing; first
// showing booked within an hour of the lead): 331 leads, 122 with a viewing,
// 107 of the 122 within an hour (88%, still "nearly 9 in 10").
// S870c recount (2026-12-06, same rule): 348 leads, 131 with a viewing, 111
// of the 131 within an hour (85%, so "More than 8 in 10", no longer "nearly 9").
// S875g (REVIEW-S875-FABLE): the inquiry and viewing counts are off every
// page; a typed count goes stale the day after it is counted. Only the share
// booked within an hour stays, with its count date.
export const PROOF = {
  withinHour: "More than 8 in 10",
  countedOn: "2026-12-06",
} as const;

// S884q (outside review 2026-12-22, owner's go): the figure never appears bare.
// Whose rentals it was counted on, and that the founder is a partner in that
// company, travels with the figure as data, and ProofStats
// (components/marketing-chrome.tsx) prints it under every figure. A page
// cannot show the number and drop the line.
export const PROOF_DISCLOSURE =
  "From rentals in Windsor, Ontario run by our launch partner, a company our founder is a partner in. Your results will vary.";

export type ProofStat = { value: string; label: string; disclosure: string };

export const LEASING_PROOF_STATS: readonly ProofStat[] = [
  {
    value: PROOF.withinHour,
    label: `of renters who booked a viewing did it within an hour of asking. Counted ${PROOF.countedOn}.`,
    disclosure: PROOF_DISCLOSURE,
  },
];

// The one proof line under the Posting offer (rental page), shown only while
// Posting is on sale. S868f: no rental count; the launch partner's first lead
// was 2026-05-08 (leads table), so "since May 2026" elsewhere holds.
// S868f: POSTING_PROOF (the old pricing-section block) is gone; nothing read it.
export const POSTING_OFFER_PROOF = `Our launch partner, a company our founder is a partner in, runs rentals in Windsor. ${PROOF.withinHour} renters who booked a viewing did it within an hour of asking. Counted ${PROOF.countedOn}. Your results will vary.`;
