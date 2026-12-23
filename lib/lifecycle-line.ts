// S884q (owner, 2026-12-22): the acquisition story in one place. A landlord
// arrives with a vacancy and stays for the tenancy. /pricing and /about both
// print these two sentences, so they cannot drift apart.
//
// Each half names only shipped things (lib/billing.ts):
// - "ads filled in": the helper fills the ad form and the landlord presses Post
//   (HELPER_FILL_LINE). Nothing is posted for anyone.
// - "renters answered and booked": the instant reply with a booking link, and
//   viewings renters book themselves (TIERS.free.features).
// - "rent recorded": rent marked paid from the bank's e-Transfer emails
//   (etransferAutoLeaseLimit), or typed in by hand.
// - "dates": the Dates page (app/dashboard/dates).
// - "repairs" and "year-end papers": PAID_FEATURE_GROUPS, paid plans.
export const LIFECYCLE_VACANCY = "Begin with a vacancy: ads filled in, renters answered and booked.";
export const LIFECYCLE_TENANCY = "Stay once it is rented: rent recorded, dates, repairs and year-end papers.";
export const LIFECYCLE_LINE = `${LIFECYCLE_VACANCY} ${LIFECYCLE_TENANCY}`;
