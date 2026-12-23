import { TIERS } from "@/lib/billing";
import { ComparePage, type CompareRow } from "@/components/compare-page";

// S859h: Vacantless and TenantCloud (Austin, US). TenantCloud lines read on
// 2026-12-04 from tenantcloud.com/pricing and their help centre (bank transfer
// for U.S. bank accounts only; outside the US, card payments). Re-read before
// changing their column; never state what their page does not.
const CHECKED = "December 4, 2026";

export const metadata = {
  alternates: { canonical: "https://www.vacantless.com/compare/tenantcloud" },
  title: "Vacantless vs TenantCloud - for Canadian landlords",
  description:
    "TenantCloud is US property software; its bank transfers work with U.S. bank accounts only. Vacantless is built in Canada: Kijiji, Rentals.ca, Ontario LTB forms, and pre-authorized debit on paid plans. Free for one rental.",
};

const ROWS: CompareRow[] = [
  {
    topic: "Where it is built for",
    us: "Canada. Prices in Canadian dollars.",
    them: "The US. Their pricing page does not name Canada and shows prices in dollars with no currency.",
  },
  {
    topic: "Price",
    us: `Free for one rental. CA$29 a month for up to ${TIERS.starter.rentalCap} rentals, CA$79 for up to 25, CA$149 for up to 75. Every feature on every paid plan.`,
    them: "A free plan, then Essentials from $12.42 a month and Pro from $16.58 a month, billed yearly ($149 and $199 a year for 1 to 10 units).",
  },
  {
    topic: "Rent collection",
    us: "On Landlord and up, from $290 a year for up to 9 rentals. Tenants pay by pre-authorized debit from a Canadian bank account into your own Stripe or Rotessa account.",
    them: "Online payments through Stripe. Bank transfer is for U.S. bank accounts only, their help centre says; outside the US, tenants pay by card.",
  },
  {
    topic: "Rental sites",
    us: "Built for Kijiji and Rentals.ca, where Canadian renters look, plus Zumper and your Facebook Page.",
    them: "Marketed to top listing sites. No site is named on their pricing page.",
  },
  {
    topic: "Every renter answered",
    us: "Yes. An email reply within seconds, with a link to book.",
    them: "Lead text messaging, marked custom on their pricing page.",
  },
  {
    topic: "Viewings",
    us: "Renters book into the hours you set, with reminders, one-tap confirm and group viewings.",
    them: "Tour scheduling is listed.",
  },
  {
    topic: "Screening",
    us: "Use any credit check company. Only the applicant you pick gets your link, so you pay for one check, not ten.",
    them: "Credit, criminal and eviction checks on every plan.",
  },
  {
    topic: "Legal forms",
    us: "Ontario LTB forms: N4, N5, N8, N12, L1 and more, filled from the tenancy, plus the N1 with rent-increase reminders.",
    them: "US state-specific landlord forms. No Canadian form is named.",
  },
  {
    topic: "Taxes",
    us: "Your T776 rental summary line by line, and one zip for your accountant.",
    them: "Schedule E and Form 8825, the US tax forms.",
  },
  {
    topic: "Repairs",
    us: "On every paid plan. Tenants report from a link, emergencies alert you at once, and your trade books from a link.",
    them: "Maintenance requests on every plan.",
  },
];

export default function CompareTenantCloudPage() {
  return (
    <ComparePage
      them="TenantCloud"
      eyebrow="Vacantless vs TenantCloud"
      title="TenantCloud is built for US landlords. Vacantless is built for Canada."
      intro="TenantCloud is property software from Austin, Texas, with US tax forms and state leases, and bank transfers that work with U.S. bank accounts only. Vacantless posts to Kijiji and Rentals.ca, collects rent by Canadian pre-authorized debit on paid plans, and fills Ontario's LTB forms. It is free for one rental."
      rows={ROWS}
      sourceNote={`TenantCloud prices and features are as published on tenantcloud.com/pricing and support.tenantcloud.com, read ${CHECKED}. TenantCloud is a trademark of its owner. Vacantless is not affiliated with TenantCloud.`}
      fit={[
        "If your rentals are in the US, TenantCloud is built for that: US tax forms, state leases and US bank transfers.",
        "If your rentals are in Canada, start here. Try it on one rental, free, with no card.",
      ]}
    />
  );
}
