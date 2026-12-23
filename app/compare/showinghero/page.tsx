import { TIERS } from "@/lib/billing";
import { HELPER_FILL_LINE, KIT_SITES_LINE } from "@/lib/posting-copy";
import { LEASING_PROOF_STATS } from "@/lib/proof-stats";
import {
  MarketingCta,
  MarketingFooter,
  MarketingHeader,
  ProofStats,
} from "../../../components/marketing-chrome";

// S722: plain comparison with ShowingHero. Every Vacantless line is a claim the
// live product keeps (same wording as the home page and Billing). Every
// ShowingHero line is from showinghero.com/pricing, read 2026-10-15. Re-read
// their page before changing their column; never state what their page does not.
const SHOWINGHERO_CHECKED = "November 10, 2026";

export const metadata = {
  // S821: one address for Google (this page also answers on app.vacantless.com).
  alternates: { canonical: "https://www.vacantless.com/compare/showinghero" },
  title: "Vacantless vs ShowingHero - for Canadian landlords of any size",
  description:
    "ShowingHero's published pricing starts at US$450 a month (300 units or 25 listings). Vacantless is free for one rental and from CA$29 a month after that, built in Canada for Kijiji, Rentals.ca and Zumper.",
};

type Row = { topic: string; us: string; them: string };

const COMPARE_ROWS: Row[] = [
  {
    topic: "Who it is for",
    us: "Landlords and agents of any size, starting with one rental.",
    them: "Any size, their FAQ says. Their published pricing starts at a 300-unit or 25-listing minimum.",
  },
  {
    topic: "Price",
    us: `Free for one rental. CA$29 a month for up to ${TIERS.starter.rentalCap} rentals, CA$79 for up to 25, CA$149 for up to 75, then CA$2 a rental. Every feature on every paid plan. Two months free yearly.`,
    them: "US$1.50 per unit a month with a 300-unit minimum (US$450 a month), or US$20 per active listing a month with a 25-listing minimum (US$500 a month).",
  },
  {
    topic: "Currency",
    us: "Canadian dollars.",
    them: "US dollars.",
  },
  {
    topic: "Renters book their own viewing",
    us: "Yes, into the hours you set.",
    them: "Yes.",
  },
  {
    topic: "Every renter answered",
    us: "Yes. An email reply within seconds, with a link to book.",
    them: "Yes.",
  },
  {
    topic: "Reminders",
    us: "Email confirmation, an Add to calendar link, a reminder the day before and a one-tap cancel link.",
    them: "Yes, as part of showing automation.",
  },
  {
    topic: "Self-guided tours",
    us: "No. A person shows the unit.",
    them: "Yes.",
  },
  {
    topic: "Rental sites",
    us: `Your Facebook Page, free. ${HELPER_FILL_LINE}. ${KIT_SITES_LINE}, with your booking link. Kijiji charges its own fee for each ad.`,
    them: "25+ listing sites, not named on their pricing page. None is named as Canadian (see the next row).",
  },
  {
    // S728: their FAQ (read 2026-10-20) says they serve Canada; their pricing,
    // homepage and FAQ name no Canadian rental site. Re-read before changing.
    topic: "Canadian rental sites",
    us: "Built for Kijiji and Rentals.ca, where Canadian renters look, plus Zumper.",
    them: "Serves Canada, their FAQ says. Their pages name no Canadian rental site; Craigslist is the only site named.",
  },
  // S726f (2026-10-20): texting is offered on Growth. The landlord presses
  // "Turn on texting" and we set up a local number (lib/sms-limit.ts limit).
  {
    topic: "Texting renters",
    us: "On every paid plan: booking confirmations and reminders by text from your own local number, which we set up for you. 200 to 1,000 texts a month by plan.",
    them: "Yes. Alerts, email and SMS, plus a dedicated ShowingHero phone number for each client.",
  },
  // S779 (doc LKQCTfbHkEJb9JaCNNbMr4, approved 2026-11-10 17:10). Their side
  // read on showinghero.com/pricing and /faq on 2026-11-10: neither page names
  // group viewings, access notes, no-shows, legal forms or repairs.
  {
    topic: "Group viewings",
    us: "Yes. Set how many renters can book each time, and viewings at the same building are booked close together.",
    them: "Not named on their pricing or FAQ pages.",
  },
  {
    topic: "Showing agents and access notes",
    us: "Yes. Each agent gets bookings on their own phone page, with your lockbox, buzzer and parking notes, and renters get the number to call when they arrive.",
    them: "Agents get their own calendars, their FAQ says, and self-tours use a smart box. Access notes are not named.",
  },
  {
    topic: "No-shows",
    us: "Renters confirm with one tap or a YES text, you see who has not confirmed and nudge them in one tap, and unconfirmed times open up again.",
    them: "They \"schedule, confirm, remind, follow-up\", their FAQ says. No-shows are not named.",
  },
  {
    topic: "Ontario forms",
    us: "N4, N5, N8, N12, L1 and more, filled from the tenancy, plus the N1 with rent-increase reminders. On every paid plan.",
    them: "Not named on their pricing or FAQ pages.",
  },
  {
    topic: "Repairs and emergencies",
    us: "On every paid plan. Tenants report from a link that asks first if it is an emergency, a real one alerts you at once, and your trade books the visit from a link.",
    them: "Not named on their pricing or FAQ pages.",
  },
  {
    topic: "Contract",
    us: "Billed monthly. Change or cancel anytime, no contract.",
    them: "No contract, their FAQ says. Billed for active listings.",
  },
];

export default function CompareShowingHeroPage() {
  return (
    <div className="min-h-screen bg-white text-[#15211d]">
      <MarketingHeader active="compare" />
      <main>
        <section className="border-b border-[#d9e1dc] bg-gradient-to-b from-white to-[#edf5f0]/90">
          <div className="mx-auto w-[min(920px,calc(100%-32px))] pb-12 pt-16">
            <p className="mb-4 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[#16756a]">
              Vacantless vs ShowingHero
            </p>
            <h1 className="mb-[18px] max-w-[22ch] text-[clamp(2.1rem,4.4vw,3.2rem)] font-extrabold leading-[1.05] tracking-tight">
              ShowingHero is priced for big portfolios. Vacantless is priced for everyone else.
            </h1>
            <p className="max-w-[56ch] text-[clamp(1.04rem,1.6vw,1.2rem)] leading-relaxed text-[#384a42]">
              ShowingHero&apos;s published pricing starts at US$450 a month, for 300 units or 25
              listings. Vacantless starts with one rental, free, then CA$29 a month for up to {TIERS.starter.rentalCap}{" "}
              rentals and CA$79 for up to 25. It is built in Canada, for the sites Canadian renters use.
            </p>
          </div>
        </section>

        <section className="py-14">
          <div className="mx-auto w-[min(1000px,calc(100%-32px))]">
            {/* Table on wide screens, stacked cards on phones. */}
            <div className="hidden overflow-hidden rounded-lg border border-[#d9e1dc] md:block">
              <table className="w-full border-collapse text-left text-[0.92rem]">
                <thead className="bg-[#f4f7f5] text-[#15211d]">
                  <tr>
                    <th className="w-[22%] px-4 py-3 font-bold"> </th>
                    <th className="w-[39%] px-4 py-3 font-extrabold">Vacantless</th>
                    <th className="w-[39%] px-4 py-3 font-extrabold">ShowingHero</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((r) => (
                    <tr key={r.topic} className="border-t border-[#d9e1dc] align-top">
                      <th className="px-4 py-3 font-bold text-[#273832]">{r.topic}</th>
                      <td className="px-4 py-3 leading-snug text-[#15211d]">{r.us}</td>
                      <td className="px-4 py-3 leading-snug text-[#59655f]">{r.them}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 md:hidden">
              {COMPARE_ROWS.map((r) => (
                <div key={r.topic} className="rounded-lg border border-[#d9e1dc] p-4">
                  <p className="mb-2 font-extrabold">{r.topic}</p>
                  <p className="text-[0.9rem] leading-snug">
                    <b>Vacantless:</b> {r.us}
                  </p>
                  <p className="mt-1.5 text-[0.9rem] leading-snug text-[#59655f]">
                    <b>ShowingHero:</b> {r.them}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[0.8rem] leading-relaxed text-[#59655f]">
              ShowingHero prices and features are as published on showinghero.com/pricing and showinghero.com/faq, read{" "}
              {SHOWINGHERO_CHECKED}. ShowingHero is a trademark of its owner. Vacantless is not
              affiliated with ShowingHero.
            </p>
          </div>
        </section>

        <section className="border-y border-[#d9e1dc] bg-[#f4f7f5] py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-3 text-[1.5rem] font-extrabold tracking-tight">Which one fits you</h2>
            <p className="mb-4 max-w-[64ch] leading-relaxed text-[#384a42]">
              If you manage hundreds of units, want self-guided tours, or want their list of 25+
              listing sites, ShowingHero is built for that.
            </p>
            <p className="max-w-[64ch] leading-relaxed text-[#384a42]">
              If you have one rental or a few buildings in Canada and want every renter answered
              and booked without phone tag, start here. Try it on one rental, free, with no card.
            </p>
          </div>
        </section>

        <section className="py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-1 text-[1.5rem] font-extrabold tracking-tight">
              Run for our launch partner first
            </h2>
            <p className="max-w-[64ch] leading-relaxed text-[#384a42]">
              Vacantless has run the leasing for a rental portfolio in Windsor, Ontario, since May 2026. Our founder is a partner in the company that owns it.
            </p>
            <ProofStats stats={LEASING_PROOF_STATS} />
          </div>
        </section>

        <MarketingCta
          title="See it on your own rental."
          body="Free for one rental. Paid plans from CA$29 a month. No card to start."
        />
      </main>
      <MarketingFooter />
    </div>
  );
}
