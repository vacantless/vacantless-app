import type { Metadata } from "next";

// S856d: the Vacantless Managed sales page (Noam, 2026-12-02). Full property
// management, a separate 50/50 partnership of Noam and Neely, run on the
// Vacantless software under licence. UNLISTED until Abbas signs and the name
// licence is in place: no link from any other page, not in the sitemap, and
// search engines are told not to index it. Only the link in Noam's email reaches
// it. Terms match the Abbas agreement draft (Claude Doc KzjWb4NYzSgjyjyba351ak).

export const metadata: Metadata = {
  title: "Vacantless Managed - full management for small Toronto buildings",
  description:
    "Tenants, repairs, rent and reports handled for 7% of gross rent, with no markup on repairs. Your money never passes through us.",
  robots: { index: false, follow: false },
};

const EMAIL = "managed@vacantless.com";
const MAILTO = `mailto:${EMAIL}?subject=${encodeURIComponent("Vacantless Managed")}`;
const PHONE_LABEL = "416-271-9305";
const PHONE_TEL = "tel:+14162719305";

const GREEN = "#17362f";

const WHAT_WE_DO: { title: string; body: string }[] = [
  {
    title: "Tenants contact us, not you",
    body: "Calls, texts and emails go to our team and tenant line. If a tenant reaches you, send them to us.",
  },
  {
    title: "Repairs booked and checked",
    body: "Leaks, heat, locks, gutters, snow, gardening. Your own contractors first, then ours. We check the work and the invoice.",
  },
  {
    title: "Rent straight to you",
    body: "Pre-authorized debit into your own account. We track who paid, send reminders and tell you who is behind.",
  },
  {
    title: "A report by the 10th",
    body: "Once rent has cleared: who paid, who is behind, every repair and what it cost, by building.",
  },
  {
    title: "Emergencies, any hour",
    body: "Water, heat, power, gas, a lock-out. Someone on call answers and sends the right trade. You hear the same day.",
  },
  {
    title: "New tenants when you need them",
    body: "Leasing through Royal LePage under its own listing agreement. You approve every tenant and lease.",
  },
];

const ON_SITE: string[] = [
  "Vendors on a rate card you approve at the start. You pay them directly.",
  "They get in with your lockboxes; codes go out on the day of each visit.",
  "Tenants are given 24 hours' written notice before any entry, except an emergency.",
  "You set the dollar amount a job needs your OK for. We stick to it.",
  "Every request, quote, photo and invoice is kept, and the records stay yours.",
];

const PRICING: [string, string, string][] = [
  ["Management fee", "7% of gross rent", "No fee on a vacant unit"],
  ["Everyday repairs", "No markup", "You pay the trade directly"],
  ["On-site time", "Vendor's rate card", "Paid by you, straight to the vendor"],
  ["Projects over $2,500", "10%, at most $1,000", "Only after you approve the quote"],
  ["Night emergency dispatch", "$75", "Only when a trade goes out; answering calls is free"],
  ["Software, tenant line, insurance", "Included", "$2 million liability, with you named on it"],
  ["Setup", "No charge", "Our fee is paid monthly by pre-authorized debit, with 5 days' notice"],
];

const PROMISES: { title: string; body: string }[] = [
  {
    title: "Try it for 90 days",
    body: "In the first 90 days you can end it with 30 days' notice. At day 90 we review it together.",
  },
  {
    title: "Everything in writing",
    body: "Day to day by email, one booked call a month. Phone calls are for emergencies.",
  },
  {
    title: "Your money never passes through us",
    body: "Rent goes to your account. Trades and vendors bill you. We never hold either.",
  },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: "Why pay more than my current manager?",
    a: "Compare what is included. One rate covers tenant contact, any-hour emergency answering, the tenant phone line, a monthly report, our software and our insurance, with no markup on everyday repairs. Published rates for residential management in Canada run about 6% to 12% of rent.",
  },
  {
    q: "Who is actually at my building?",
    a: "Insured vendors you approve, at rates you see before any work. We coordinate and check every visit by photos and invoices. If you prefer your own people, they go first.",
  },
  {
    q: "Why 10% on projects?",
    a: "Only on one-off jobs over $2,500, like a roof or new locks, where getting quotes, scheduling and checking the work is real extra time. You approve the quote first, and it is capped at $1,000 a project.",
  },
  {
    q: "Why $75 at night?",
    a: "Answering the phone at any hour is part of the fee. The $75 applies only when a trade has to go out overnight for a real emergency, like water leaking or no heat.",
  },
  {
    q: "What if a repair costs more than I expected?",
    a: "Anything over the limit you set waits for your OK with a quote, unless waiting would cause serious damage or put someone at risk. You hear about any emergency the same day.",
  },
  {
    q: "What if I'm not happy?",
    a: "In the first 90 days, end it with 30 days' notice for any reason. After that, 60 days' notice. You keep every record, the rent account stays in your name, and we hand over keys and open repairs.",
  },
  {
    q: "Is this Royal LePage?",
    a: "No. Management is our own business. Leasing a vacant unit goes through Royal LePage under its own listing agreement, and you are free to use any brokerage.",
  },
  {
    q: "Do you add HST?",
    a: "Not today: Vacantless Managed is not registered for HST. If that changes, HST is added to our fees from then on, with 30 days' notice.",
  },
];

const btn =
  "inline-flex min-h-[48px] items-center rounded-[10px] px-6 text-base font-semibold no-underline";
const h2 = "m-0 text-[28px] font-bold leading-tight text-gray-900 sm:text-[34px]";
const wrap = "mx-auto max-w-[1120px] px-6";

export default function ManagedPage() {
  return (
    <div className="bg-white font-sans text-gray-900">
      <header className="border-b border-gray-200">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 py-[18px]`}>
          <div className="flex flex-col gap-0.5">
            <span className="text-[22px] font-bold" style={{ color: GREEN }}>
              Vacantless Managed
            </span>
            <span className="text-[13px] text-gray-600">Full management for small Toronto buildings</span>
          </div>
          <a href={MAILTO} className={`${btn} min-h-[44px] px-5 text-[15px] text-white`} style={{ background: GREEN }}>
            Book a call
          </a>
        </div>
      </header>

      <section style={{ background: "#f3f6f4" }}>
        <div className={`${wrap} flex flex-col gap-5 pb-16 pt-14 sm:pt-[72px]`}>
          <h1
            className="m-0 max-w-[760px] text-[36px] font-bold leading-[1.08] sm:text-[52px]"
            style={{ color: GREEN }}
          >
            Your building, run for you. Without you on the phone.
          </h1>
          <p className="m-0 max-w-[680px] text-lg leading-normal text-gray-700 sm:text-xl">
            Tenants, repairs, rent and reports, handled by one team for 7% of gross rent. You keep the money, the
            decisions and a written record of everything.
          </p>
          <div className="mt-2 flex flex-wrap gap-3">
            <a href={MAILTO} className={`${btn} text-white`} style={{ background: GREEN }}>
              Book a call
            </a>
            <a
              href="#pricing"
              className={`${btn} border-[1.5px]`}
              style={{ borderColor: GREEN, color: GREEN }}
            >
              See the pricing
            </a>
          </div>
        </div>
      </section>

      <section>
        <div className={`${wrap} flex flex-col gap-7 py-16`}>
          <h2 className={h2}>What we do</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {WHAT_WE_DO.map((w) => (
              <div key={w.title} className="flex flex-col gap-1.5 rounded-xl border border-gray-200 p-5">
                <h3 className="m-0 text-lg font-semibold" style={{ color: GREEN }}>
                  {w.title}
                </h3>
                <p className="m-0 text-[15px] leading-normal text-gray-600">{w.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-gray-50">
        <div className={`${wrap} grid gap-10 py-16 lg:grid-cols-2`}>
          <div className="flex flex-col gap-3">
            <h2 className={h2}>No one sits at your building, and you don&apos;t need them to</h2>
            <p className="m-0 text-[17px] leading-relaxed text-gray-700">
              We coordinate; insured vendors do every site visit. That keeps the fee low and the work on record.
            </p>
          </div>
          <ul className="m-0 flex list-disc flex-col gap-3 pl-5 text-base leading-normal text-gray-700">
            {ON_SITE.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </section>

      <section id="pricing">
        <div className={`${wrap} flex flex-col gap-6 py-16`}>
          <h2 className={h2}>One price, and no markup on repairs</h2>
          <div className="overflow-x-auto rounded-xl border border-gray-200">
            <table className="w-full min-w-[560px] border-collapse text-base">
              <tbody>
                {PRICING.map(([label, amount, note], i) => (
                  <tr
                    key={label}
                    className={i === 0 ? "" : "border-t border-gray-200"}
                    style={i === 0 ? { background: "#f3f6f4" } : undefined}
                  >
                    <td className="px-5 py-4 font-semibold">{label}</td>
                    <td className="px-5 py-4 font-bold" style={{ color: GREEN }}>
                      {amount}
                    </td>
                    <td className="px-5 py-4 text-gray-600">{note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section style={{ background: GREEN }}>
        <div className={`${wrap} grid gap-6 py-14 md:grid-cols-3`}>
          {PROMISES.map((p) => (
            <div key={p.title} className="flex flex-col gap-1.5">
              <h3 className="m-0 text-xl font-semibold text-white">{p.title}</h3>
              <p className="m-0 text-[15px] leading-normal" style={{ color: "#d1dfd9" }}>
                {p.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mx-auto flex max-w-[860px] flex-col gap-6 px-6 py-16">
          <h2 className={h2}>Questions owners ask</h2>
          <div className="flex flex-col gap-5">
            {FAQ.map((f) => (
              <div key={f.q} className="flex flex-col gap-1.5">
                <h3 className="m-0 text-lg font-semibold">{f.q}</h3>
                <p className="m-0 text-base leading-relaxed text-gray-600">{f.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section style={{ background: "#f3f6f4" }}>
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-5 py-14`}>
          <div className="flex flex-[1_1_420px] flex-col gap-1.5">
            <h2 className="m-0 text-[26px] font-bold sm:text-[30px]" style={{ color: GREEN }}>
              Small building in Toronto? Let&apos;s talk.
            </h2>
            <p className="m-0 text-base text-gray-700">
              Best for 4 to 30 units. Email{" "}
              <a href={MAILTO} style={{ color: GREEN }} className="underline">
                {EMAIL}
              </a>{" "}
              or call or text{" "}
              <a href={PHONE_TEL} style={{ color: GREEN }} className="underline">
                {PHONE_LABEL}
              </a>
              .
            </p>
          </div>
          <a href={MAILTO} className={`${btn} text-white`} style={{ background: GREEN }}>
            Book a call
          </a>
        </div>
      </section>

      <footer className="border-t border-gray-200">
        <div className={`${wrap} py-6 text-[13px] leading-normal text-gray-600`}>
          Vacantless Managed is run by a partnership of Noam Muscovitch and Neely Davis. It is separate from the
          Vacantless software and from Royal LePage. Management uses the Vacantless software under licence.
        </div>
      </footer>
    </div>
  );
}
