import { TIERS } from "@/lib/billing";
import { HELPER_FILL_LINE, KIT_OTHER_LINE } from "@/lib/posting-copy";
import { ComparePage, type CompareRow } from "@/components/compare-page";

// S859h: Vacantless and SingleKey. SingleKey screens and guarantees; Vacantless
// fills the vacancy and runs the rental. They work together: Vacantless sends
// one credit check link to the applicant you pick, from any company.
// SingleKey lines read on 2026-12-04 from singlekey.com/en-ca/tenant-report,
// /en-ca/rent-collection and their pricing breakdown help article. Re-read
// before changing their column.
const CHECKED = "December 4, 2026";

export const metadata = {
  alternates: { canonical: "https://www.vacantless.com/compare/singlekey" },
  title: "Vacantless vs SingleKey - screening, or the whole lease-up?",
  description:
    "SingleKey sells tenant screening from $29.99 a report and a rent guarantee from 5%. Vacantless posts the ad, answers every renter, books the viewings and collects rent. Use both.",
};

const ROWS: CompareRow[] = [
  {
    topic: "What it does",
    us: "Fills the vacancy and runs the rental: ads, replies, viewings, applications, rent, repairs and Ontario forms.",
    them: "Tenant screening reports, a rent guarantee, rent collection and a lease builder.",
  },
  {
    topic: "Price",
    us: `Free for one rental. CA$29 a month for up to ${TIERS.starter.rentalCap} rentals, CA$79 for up to 25, CA$149 for up to 75. Every feature on every paid plan.`,
    them: "No subscription. A Single Bureau report is $29.99 and a Dual Bureau report $44.99, per report.",
  },
  {
    topic: "Ads on rental sites",
    us: `Your Facebook Page, free. ${HELPER_FILL_LINE}. ${KIT_OTHER_LINE}. Kijiji charges its own fee for each ad.`,
    them: "Not named on their tenant report page.",
  },
  {
    topic: "Every renter answered",
    us: "Yes. An email reply within seconds, with a link to book.",
    them: "Not named on their pages. Their tool pre-screens leads before viewings.",
  },
  {
    topic: "Viewings",
    us: "Renters book into the hours you set, with reminders, one-tap confirm and group viewings.",
    them: "Not named on their pages.",
  },
  {
    topic: "Credit check",
    us: "Use any credit check company, SingleKey included. Only the applicant you pick gets your link, so you pay for one check, not ten.",
    them: "An Equifax or TransUnion report for $29.99, both for $44.99, and an international credit check.",
  },
  {
    topic: "Rent guarantee",
    us: "No.",
    them: "Yes, from 5% of the rent. Up to 12 months of lost rent, to $60,000.",
  },
  {
    topic: "Rent collection",
    us: "On Landlord and up, from $290 a year for up to 9 rentals. Tenants pay by pre-authorized debit into your own Stripe or Rotessa account.",
    them: "Free for up to 3 payments a month, then $5 a payment up to 10 leases and $3 a payment above that.",
  },
  {
    topic: "Ontario forms",
    us: "N4, N5, N8, N12, L1 and more, filled from the tenancy, plus the N1 with rent-increase reminders.",
    them: "A lease builder, free with screening or the rent guarantee. Their N4 tool is listed as coming soon.",
  },
  {
    topic: "Repairs",
    us: "On every paid plan. Tenants report from a link, emergencies alert you at once, and your trade books from a link.",
    them: "Not named on their pages.",
  },
];

export default function CompareSingleKeyPage() {
  return (
    <ComparePage
      them="SingleKey"
      eyebrow="Vacantless vs SingleKey"
      title="SingleKey checks the tenant. Vacantless finds them."
      intro="SingleKey is a Canadian screening company: credit reports from $29.99 and a rent guarantee from 5% of the rent. Vacantless does the part before that: posts the ad, answers every renter, books the viewings and takes the application. Many landlords will want both."
      rows={ROWS}
      sourceNote={`SingleKey prices and features are as published on singlekey.com (tenant report, rent collection and pricing pages), read ${CHECKED}. SingleKey is a trademark of its owner. Vacantless is not affiliated with SingleKey.`}
      fit={[
        "If you already have an applicant and want a credit report or a rent guarantee, SingleKey does that.",
        "If you have a vacancy and want it filled without phone tag, start here. When you pick your applicant, send them a SingleKey link, or any other company's, from Vacantless.",
      ]}
    />
  );
}
