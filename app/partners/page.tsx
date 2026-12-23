import {
  MarketingFooter,
  MarketingHeader,
} from "../../components/marketing-chrome";
import { PARTNER_PLAN_SHOWN } from "@/lib/partner-course";

// S850a: the public page for Vacantless sales partners (Noam, 2026-11-30).
// One link for every partner and every job-board applicant, so the terms live in
// one place. Commission only: the landlord's first 2 paid months as a bonus, then
// 20% for the next 12 months (Sales Partner Kit). The partner agreement is sent
// only to someone who says yes, so it is not on this page. Partner links earn no
// referral credit (lib/referral-credit.ts, 0336), so the bonus is 2 full months.

export const metadata = {
  alternates: { canonical: "https://www.vacantless.com/partners" },
  title: "Sell Vacantless - commission for introducing landlords",
  description:
    "Earn the first 2 months of every landlord you bring to Vacantless, then 20% for a year. Commission only, set your own hours, training on your own.",
};

const PARTNER_EMAIL = "partners@vacantless.com";

/** Monthly plan prices in dollars (lib/billing.ts PLANS). Commission is worked out from these. */
const PLANS: { name: string; price: number; rentals: string }[] = [
  { name: "Operator 75", price: 149, rentals: "up to 75 rentals" },
  { name: "Operator 25", price: 79, rentals: "up to 25 rentals" },
  { name: "Landlord", price: 29, rentals: "up to 9 rentals" },
];
const BONUS_MONTHS = 2;
const SHARE = 0.2;
const SHARE_MONTHS = 12;

function money(n: number): string {
  return `CA$${n.toLocaleString("en-CA", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

const EARN = PLANS.map((p) => {
  const bonus = p.price * BONUS_MONTHS;
  const monthly = Math.round(p.price * SHARE * 100) / 100;
  const total = Math.round((bonus + monthly * SHARE_MONTHS) * 100) / 100;
  return { ...p, bonus, monthly, total };
});
// S872: the example plan. It once named a plan no longer in PLANS since the
// S868 rename, so find() returned undefined and every visit crashed (4 visitors
// on Dec 7). The plan is shown as "Operator 25" now.
const EXAMPLE_PLAN = "Operator 25";
const EXAMPLE = EARN.find((e) => e.name === EXAMPLE_PLAN) ?? EARN[0];
// S884q (outside review 2026-12-22): the plan a signed partner's own account
// gets, by the name on the price list. The code grants PARTNER_FREE_PLAN
// (lib/partner-course-server.ts turnOnPartnerIfReady); PARTNER_PLAN_SHOWN is
// that plan's name in lib/billing.ts TIERS.
// S884q: the worked example is arithmetic, not a record of anyone's earnings.
const EXAMPLE_CAVEAT = "An example, not a forecast. The program is new and no partner has earned this yet.";

const WHO: string[] = [
  "Realtors who do leases, and showing agents",
  "Contractors, cleaners, movers and photographers who work for landlords",
  "Property management staff and small property managers",
  "Students in real estate or business programs",
];

const STEPS: { title: string; body: string }[] = [
  {
    title: "Make your free account",
    body: "Sign up on Vacantless like a landlord does. It is your training account: you practise in it, and it is where your links live.",
  },
  {
    title: "Take the course",
    body: "Seven short lessons with the how-to videos, in order, with tasks you do in your own account: add a rental, set viewing times, book a test viewing, make a sign-up link. Videos can't be skipped. About 2 hours.",
  },
  {
    title: "Pass the test",
    body: "15 questions on the product, the pay and the rules for reaching landlords. 80% to pass, 3 tries.",
  },
  {
    title: "Sign and start",
    body: `Sign the partner agreement on the same page. Your links start earning, your own account moves to ${PARTNER_PLAN_SHOWN} free with no card, and your first paying landlord also earns you a CA$50 bonus.`,
  },
];

const CHANNELS: { how: string; ok: string }[] = [
  { how: "People you already know, and introductions", ok: "Yes. Your best channel." },
  { how: "Calls to a landlord's published business number", ok: "Yes. Respect a no, and the National Do Not Call List." },
  { how: "In person: landlord meetups, open houses, trade shows", ok: "Yes. Ask first at private events." },
  { how: "Landlord Facebook groups and forums", ok: "Only where the group's rules allow it." },
  { how: "Replies to rental ads on Kijiji, Marketplace, Rentals.ca or Zumper", ok: "No. Those sites ban it." },
  { how: "Cold emails or texts to strangers", ok: "No, unless Canada's anti-spam law (CASL) allows it." },
];

export default function PartnersPage() {
  return (
    <div className="min-h-screen bg-white text-[#15211d]">
      <MarketingHeader />
      <main>
        <section className="border-b border-[#d9e1dc] bg-gradient-to-b from-white to-[#edf5f0]/90">
          <div className="mx-auto w-[min(920px,calc(100%-32px))] pb-12 pt-16">
            <p className="mb-4 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[#16756a]">
              Sales partners
            </p>
            <h1 className="mb-[18px] max-w-[22ch] text-[clamp(2.1rem,4.4vw,3.2rem)] font-extrabold leading-[1.05] tracking-tight">
              Earn commission for every landlord you bring to Vacantless.
            </h1>
            <p className="max-w-[58ch] text-[clamp(1.04rem,1.6vw,1.2rem)] leading-relaxed text-[#384a42]">
              Vacantless answers renters in seconds, lets them book their own viewings, and takes
              its ads down when the unit rents. If you meet landlords in your work, you can sell it
              on the side: commission only, your own hours.
            </p>
            <a
              href={`mailto:${PARTNER_EMAIL}?subject=Sales%20partner`}
              className="mt-7 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#17362f] px-[18px] text-[0.95rem] font-bold text-white transition hover:bg-[#1f4a3f]"
            >
              Apply: {PARTNER_EMAIL}
            </a>
          </div>
        </section>

        <section className="py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-2 text-[1.5rem] font-extrabold tracking-tight">What you earn</h2>
            <p className="mb-6 max-w-[64ch] leading-relaxed text-[#384a42]">
              For each landlord who signs up through your link and pays: their first {BONUS_MONTHS}{" "}
              months as a bonus, then {Math.round(SHARE * 100)}% of what they pay for the next{" "}
              {SHARE_MONTHS} months. Paid monthly by Interac e-transfer.
            </p>
            <div className="overflow-x-auto rounded-lg border border-[#d9e1dc]">
              <table className="w-full min-w-[520px] border-collapse text-left text-[0.95rem]">
                <thead className="bg-[#f4f7f5] text-[#273832]">
                  <tr>
                    <th className="px-4 py-3 font-bold">Landlord&apos;s plan</th>
                    <th className="px-4 py-3 font-bold">Bonus</th>
                    <th className="px-4 py-3 font-bold">Then each month</th>
                    <th className="px-4 py-3 font-bold">Most you earn</th>
                  </tr>
                </thead>
                <tbody>
                  {EARN.map((e) => (
                    <tr key={e.name} className="border-t border-[#d9e1dc]">
                      <td className="px-4 py-3">
                        <span className="font-semibold">{e.name}</span>
                        <span className="block text-[0.85rem] text-[#59655f]">
                          {money(e.price)} a month, {e.rentals}
                        </span>
                      </td>
                      <td className="px-4 py-3">{money(e.bonus)}</td>
                      <td className="px-4 py-3">
                        {money(e.monthly)} for {SHARE_MONTHS} months
                      </td>
                      <td className="px-4 py-3 font-bold">{money(e.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-8 rounded-lg border border-[#d9e1dc] p-5" aria-label={`One ${EXAMPLE_PLAN} landlord, month by month: up to ${money(EXAMPLE.total)}`}>
              <p className="mb-4 font-bold">
                One {EXAMPLE_PLAN} landlord, month by month: up to {money(EXAMPLE.total)}
              </p>
              <div className="flex h-[150px] items-end gap-[6px]">
                {Array.from({ length: BONUS_MONTHS + SHARE_MONTHS }, (_, i) => {
                  const bonus = i < BONUS_MONTHS;
                  const amount = bonus ? EXAMPLE.price : EXAMPLE.monthly;
                  const height = Math.max(8, Math.round((amount / EXAMPLE.price) * 110));
                  return (
                    <div key={i} className="flex flex-1 flex-col items-center justify-end gap-1">
                      {/* S850b: 14 labels do not fit side by side on a phone (a bar is
                          about 16 px wide at 375 px), so below md only the first bonus
                          month and the first share month carry a label. */}
                      <span
                        className={`whitespace-nowrap text-[0.68rem] text-[#384a42] md:text-[0.72rem] ${
                          i === 0 || i === BONUS_MONTHS ? "" : "hidden md:inline"
                        }`}
                      >
                        ${amount % 1 ? amount.toFixed(2) : amount}
                      </span>
                      <div
                        className="w-full rounded-t bg-[#16756a]"
                        style={{ height, opacity: bonus ? 1 : 0.5 }}
                        title={`Month ${i + 1}: ${money(amount)}`}
                      />
                      <span className="text-[0.68rem] text-[#59655f]">{i + 1}</span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-[0.85rem] text-[#59655f]">
                Months 1 and 2: the bonus. Months 3 to 14: your {Math.round(SHARE * 100)}% share.
                Paid only on payments that clear.
              </p>
            </div>

            <p className="mt-6 max-w-[64ch] leading-relaxed text-[#384a42]">
              Bring in 2 {EXAMPLE_PLAN} landlords a month for a year and those 24 landlords are worth up to{" "}
              {money(Math.round(EXAMPLE.total * 24))} to you over their first 14 months. No commission
              on landlords who stay on the free plan, or on taxes.
            </p>
            <p className="mt-3 max-w-[64ch] font-semibold leading-relaxed text-[#273832]">{EXAMPLE_CAVEAT}</p>
            <p className="mt-3 max-w-[64ch] leading-relaxed text-[#384a42]">
              Also: CA$100 extra in any month you bring in 10 or more paying landlords, and CA$25 for
              each bug you report first that breaks something (CA$100 for a security one). Bug bonuses
              are capped at CA$50 a month, or your commission that month if that is more.
            </p>
          </div>
        </section>

        <section className="border-y border-[#d9e1dc] bg-[#f4f7f5] py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-4 text-[1.5rem] font-extrabold tracking-tight">Who it suits</h2>
            <ul className="grid list-none gap-3 p-0">
              {WHO.map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-base text-[#273832]">
                  <span className="mt-[5px] h-4 w-4 flex-none rounded bg-[#1f8a5b]" />
                  {t}
                </li>
              ))}
            </ul>
            <p className="mt-6 max-w-[64ch] leading-relaxed text-[#384a42]">
              You sell to landlords with 1 to 75 rentals who lease their own units. They can try it
              free on one rental, and paid plans start at CA$29 a month. This is side income to start,
              not a salary. Partners are independent contractors.
            </p>
          </div>
        </section>

        <section className="py-14">
          <div className="mx-auto w-[min(1000px,calc(100%-32px))]">
            <h2 className="mb-2 text-[1.5rem] font-extrabold tracking-tight">The partner course</h2>
            <p className="mb-6 max-w-[64ch] leading-relaxed text-[#384a42]">
              About 2 hours, on your own time, no classes or calls. Your progress is saved, and
              commission starts once you pass.
            </p>
            <ol className="grid list-none gap-4 p-0 md:grid-cols-2">
              {STEPS.map((s, i) => (
                <li key={s.title} className="rounded-lg border border-[#d9e1dc] bg-white p-[22px]">
                  <span className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#e4f4ed] text-[0.9rem] font-extrabold text-[#16756a]">
                    {i + 1}
                  </span>
                  <h3 className="mb-1.5 text-[1.05rem] font-bold">{s.title}</h3>
                  <p className="text-[0.92rem] leading-relaxed text-[#59655f]">{s.body}</p>
                </li>
              ))}
            </ol>
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <a
                href="/signup?next=%2Fdashboard%2Fpartner-course"
                className="rounded-md bg-[#16756a] px-5 py-2.5 text-[0.95rem] font-bold text-white"
              >
                Take the course
              </a>
              <a href="/dashboard/partner-course" className="text-[0.95rem] font-semibold text-[#16756a] underline">
                I have an account: open the course
              </a>
            </div>
          </div>
        </section>

        <section className="border-y border-[#d9e1dc] bg-[#f4f7f5] py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-4 text-[1.5rem] font-extrabold tracking-tight">Where you may reach landlords</h2>
            <div className="overflow-x-auto rounded-lg border border-[#d9e1dc] bg-white">
              <table className="w-full min-w-[520px] border-collapse text-left text-[0.95rem]">
                <tbody>
                  {CHANNELS.map((c) => (
                    <tr key={c.how} className="border-t border-[#d9e1dc] first:border-t-0">
                      <td className="px-4 py-3 text-[#273832]">{c.how}</td>
                      <td className="px-4 py-3 font-semibold">{c.ok}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-[0.92rem] text-[#59655f]">
              Always say you are an independent partner, and never contact a landlord again after a
              no.
            </p>
          </div>
        </section>

        <section className="bg-gradient-to-br from-[#17362f] to-[#1f4a3f] text-white">
          <div className="mx-auto grid w-[min(1120px,calc(100%-32px))] items-center gap-5 py-14 md:grid-cols-[1fr_auto]">
            <div>
              <h2 className="max-w-[22ch] text-[clamp(1.7rem,3.2vw,2.4rem)] font-extrabold leading-[1.08]">
                Want to sell Vacantless?
              </h2>
              <p className="mt-2.5 text-[#cfe0d8]">
                Email a few lines on who you know in rentals and how you would reach them.
              </p>
            </div>
            <a
              href={`mailto:${PARTNER_EMAIL}?subject=Sales%20partner`}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg bg-white px-[18px] text-[0.92rem] font-bold text-[#17362f] transition hover:bg-[#eef4f1]"
            >
              {PARTNER_EMAIL}
            </a>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </div>
  );
}
