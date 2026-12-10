import { HELPER_FILL_LINE, HELPER_FILL_SITES, KIJIJI_FILL_ON_STORE } from "@/lib/posting-copy";
import { RentCostTable } from "@/components/rent-cost-table";
import { VendorCostTable } from "@/components/vendor-cost-table";
import { CONTACT_HREF } from "@/components/marketing-chrome";
import { CheckMark, CONTACT_LABEL, PrimaryButton, SecondaryButton, SectionHead } from "@/components/marketing-ui";
import { TIERS, PAID_FEATURE_GROUPS, PAID_SUPPORT_LINE, EXTRA_RENTAL } from "@/lib/billing";
import { FILL_PACK_COPY, PRICING_CHOOSER, PRICING_LINES } from "@/lib/fill-pack";

// S875: the full plan list, moved off the home page unchanged and shown on
// /pricing (app/pricing/page.tsx): the chooser, the Fill pack, Free, Landlord
// and Operator, every paid feature, what it replaces, rent collection, and the
// questions landlords ask. The home page shows three prices and links here.

/* --------------------------------------------------------------------- Pricing */

export function Pricing() {
  return (
    <section id="pricing" className="py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Pay for what you need right now.">
          One rental vacant? Free puts it live. A second vacancy, or applications and a signed offer? The Fill pack, $59 once. Tenants in place? Landlord, $290 a year for up to 9 rentals. Operator for 10 to 75. Every paid plan has every feature.
        </SectionHead>
        {/* S868e (Fable pricing, Noam 2026-12-06): a two-button chooser, the
            Fill pack band, then Free, Landlord and Operator. lib/fill-pack. */}
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          {PRICING_CHOOSER.map((c) => (
            <a
              key={c.target}
              href={`#${c.target}`}
              className="rounded-lg border border-[#d9e1dc] bg-white px-[18px] py-3.5 hover:border-[#6ca58d]"
            >
              <strong className="block text-[1rem]">{c.ask}</strong>
              <span className="text-[0.92rem] font-semibold text-[var(--color-accent)]">{c.answer} &rarr;</span>
            </a>
          ))}
        </div>
        <article
          id="fill-pack"
          className="mb-4 grid gap-4 rounded-lg border border-[#6ca58d] bg-white p-[22px] shadow-[0_12px_32px_rgba(32,92,66,0.12)] md:grid-cols-[minmax(0,280px)_1fr]"
        >
          <div>
            <p className="mb-1 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">
              A second vacancy or applications?
            </p>
            <h3 className="mb-1 text-[1.08rem] font-semibold">{FILL_PACK_COPY.name}</h3>
            <span className="block text-[1.9rem] font-extrabold leading-tight">
              CA$59
              <small className="text-[0.86rem] font-bold text-[#59655f]"> once, no subscription</small>
            </span>
            <p className="mt-2 text-[0.88rem] font-semibold text-[#273832]">{PRICING_LINES.vacancy}</p>
            <div className="mt-4">
              <PrimaryButton href="/signup">Start free, add a Fill pack at Set Live</PrimaryButton>
            </div>
          </div>
          <div>
            <p className="mb-3 text-[0.92rem] leading-relaxed text-[#273832]">{FILL_PACK_COPY.body}</p>
            <ul className="mb-3 grid list-none gap-2 p-0 sm:grid-cols-2">
              {FILL_PACK_COPY.includes.map((f) => (
                <li key={f} className="flex items-start gap-2 text-[0.86rem] leading-snug text-[#273832]">
                  <CheckMark />
                  {f}
                </li>
              ))}
            </ul>
            <p className="text-[0.84rem] text-[#59655f]">
              {FILL_PACK_COPY.kijiji} {FILL_PACK_COPY.refund}
            </p>
          </div>
        </article>
        <div className="grid gap-4 md:grid-cols-3">
          {PLANS.map((p) => (
            <article
              key={p.name}
              className={`flex flex-col rounded-lg border bg-white p-[22px] ${
                p.featured
                  ? "border-[#6ca58d] shadow-[0_12px_32px_rgba(32,92,66,0.12)]"
                  : "border-[#d9e1dc]"
              }`}
            >
              <h3 id={p.anchor} className="mb-2 text-[1.08rem] font-semibold">{p.name}</h3>
              <span className="my-1.5 block text-[1.9rem] font-extrabold leading-tight">
                {p.price}
                {p.priceNote ? (
                  <small className="text-[0.86rem] font-bold text-[#59655f]">
                    {" "}
                    {p.priceNote}
                  </small>
                ) : null}
              </span>
              {p.yearly ? (
                <p className="mb-2 text-[0.82rem] font-semibold text-[var(--color-accent-strong)]">{p.yearly}</p>
              ) : null}
              <p className="mb-4 text-[0.92rem] leading-relaxed text-[#59655f]">
                {p.body}
              </p>
              <ul className="mb-5 grid flex-1 list-none content-start gap-2 p-0">
                {p.includes.map((f) => (
                  <li
                    key={f}
                    className="flex items-start gap-2 text-[0.86rem] leading-snug text-[#273832]"
                  >
                    <CheckMark />
                    {f}
                  </li>
                ))}
              </ul>
              {p.addon ? (
                <p className="mb-5 rounded-md bg-[#f4f7f5] px-3 py-2 text-[0.84rem] leading-snug text-[#273832]">
                  {p.addon}
                </p>
              ) : null}
              {p.featured ? (
                <PrimaryButton href={p.href}>{p.cta}</PrimaryButton>
              ) : (
                <SecondaryButton href={p.href}>{p.cta}</SecondaryButton>
              )}
            </article>
          ))}
        </div>
        {/* S779: one feature list for every paid plan, grouped (Noam approved
            2026-11-10 17:10: Lease it, Run it, Year-end). lib/billing.ts. */}
        {/* S835h: the full list folds behind one line (the page ran 15 screens;
            Noam 2026-11-23). A plain <details>, so every line stays in the page
            for search engines and needs no script. Plan prices stay open. */}
        <div id="paid-plans" className="mt-4 rounded-lg border border-[#d9e1dc] bg-white p-[22px]">
          <h3 className="mb-2 text-[1.08rem] font-semibold">Every paid plan includes</h3>
          <p className="text-[0.92rem] leading-snug text-[#273832]">
            {PAID_FEATURE_GROUPS.map((g) => g.head).join(", ")}.
          </p>
          <details className="group mt-3">
            <summary className="cursor-pointer list-none text-[0.9rem] font-bold text-[var(--color-accent)] hover:underline [&::-webkit-details-marker]:hidden">
              <span className="group-open:hidden">
                See all {PAID_FEATURE_GROUPS.reduce((n, g) => n + g.items.length, 0)} features
              </span>
              <span className="hidden group-open:inline">Hide the list</span>
            </summary>
            <div className="mt-4 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {PAID_FEATURE_GROUPS.map((g) => (
                <div key={g.head}>
                  <p className="mb-2 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">
                    {g.head}
                  </p>
                  <ul className="grid list-none gap-2 p-0">
                    {g.items.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-[0.86rem] leading-snug text-[#273832]">
                        <CheckMark />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
          <p className="mt-4 text-[0.84rem] text-[#59655f]">
            {PAID_SUPPORT_LINE}. More than 75 rentals? Operator 75 adds CA${Math.round(EXTRA_RENTAL.priceCents / 100)} a rental a month, or{" "}
            <a href={CONTACT_HREF} className="font-semibold text-[#15211d] underline">talk to us</a>.
          </p>
        </div>
        <VendorCostTable className="mt-4" rowsFolded />
        {/* S835h: the two extras sit side by side on a wide screen. */}
        <div className="mt-4">
          <RentOnlyCard />
        </div>
        <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-lg border border-[#6ca58d] bg-[#f4f7f5] p-[18px] sm:flex-row sm:items-center">
          <div>
            <strong className="block text-[1rem]">Want a hand setting up?</strong>
            <span className="text-[0.9rem] leading-snug text-[#59655f]">
              Email us and we will set up your first rental with you.
            </span>
          </div>
          <SecondaryButton href={CONTACT_HREF} className="flex-none">
            {CONTACT_LABEL}
          </SecondaryButton>
        </div>
        <p className="mt-3.5 text-[0.86rem] text-[#59655f]">
          Prices in Canadian dollars, plus applicable taxes. Cancel anytime.
        </p>
      </div>
    </section>
  );
}

/* S807 (Noam, 2026-11-16): "make it easy for them to sign up for even just
   this". S868e: rent by pre-authorized debit is on Landlord and up, not Free,
   so this card now sells Landlord and links /signup?plan=starter. The landlord
   still pays Stripe or Rotessa directly and we add no fee (lib/rent-rail-costs.ts). */
function RentOnlyCard() {
  return (
    <article
      id="rent-only"
      className="grid gap-4 rounded-lg border border-[#d9e1dc] bg-white p-[22px] md:grid-cols-[minmax(0,240px)_1fr] md:items-start lg:grid-cols-1"
    >
      <div>
        <p className="mb-1 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">
          Tenants in place?
        </p>
        <h3 className="mb-1 text-[1.08rem] font-semibold">Rent collection, on Landlord</h3>
        <span className="block text-[1.9rem] font-extrabold leading-tight">
          CA${Math.round((TIERS.starter.yearlyCents ?? 0) / 100)}
          <small className="text-[0.86rem] font-bold text-[#59655f]"> a year, up to {TIERS.starter.rentalCap} rentals</small>
        </span>
        <div className="mt-4">
          <PrimaryButton href="/signup?plan=starter">Choose Landlord</PrimaryButton>
        </div>
      </div>
      <div>
        <p className="mb-3 text-[0.9rem] leading-snug text-[#273832]">
          Your tenants pay by pre-authorized debit into your own Stripe or Rotessa account. Add a tenant, send them the link, and rent comes in on the day you pick. You see who paid and who owes. We remind you when a rent increase is due. {PRICING_LINES.increase}
        </p>
        <RentCostTable compact />
      </div>
    </article>
  );
}

const PLANS: {
  name: string;
  /** S868e: the anchor the chooser links to. */
  anchor?: string;
  price: string;
  priceNote?: string;
  /** S779: the yearly price line (two months free). */
  yearly?: string;
  body: string;
  includes: string[];
  /** S713: an optional paid add-on line under the plan's list. */
  addon?: string;
  cta: string;
  href: string;
  featured?: boolean;
}[] = [
  {
    name: "Free",
    price: "CA$0",
    priceNote: "a month",
    body: TIERS.free.blurb,
    includes: TIERS.free.features,
    cta: "Start free",
    href: "/signup",
  },
  // S868e: Landlord is the starter key, sold by the year first.
  (() => {
    const t = TIERS.starter;
    return {
      name: t.name,
      anchor: "landlord",
      price: `CA$${Math.round((t.yearlyCents ?? 0) / 100)}`,
      priceNote: "a year",
      yearly: `or CA$${Math.round(t.priceCents / 100)} a month`,
      body: t.blurb,
      includes: [
        `Up to ${t.rentalCap} rentals`,
        "Rent by pre-authorized debit, through your own Stripe or Rotessa",
        // S868j: no plan posts for you. The helper fills the forms.
        HELPER_FILL_LINE,
        `Up to ${(t.textCap ?? 0).toLocaleString("en-CA")} texts a month from your own number`,
        "Every feature listed below",
      ],
      cta: "Choose Landlord",
      href: "/signup?plan=starter",
      featured: true,
    };
  })(),
  // S868e: growth and portfolio shown together as Operator. Keys unchanged.
  (() => {
    const g = TIERS.growth;
    const p = TIERS.portfolio;
    return {
      name: "Operator",
      anchor: "operator",
      price: `CA$${Math.round(g.priceCents / 100)}`,
      priceNote: "a month and up",
      yearly: "Pay yearly and get two months free",
      body: `Two sizes. Every feature, more rentals and more texts.`,
      includes: [
        `${g.name}: CA$${Math.round(g.priceCents / 100)} a month for up to ${g.rentalCap} rentals, ${(g.textCap ?? 0).toLocaleString("en-CA")} texts`,
        `${p.name}: CA$${Math.round(p.priceCents / 100)} a month for up to ${p.rentalCap} rentals, then CA$${Math.round(EXTRA_RENTAL.priceCents / 100)} a rental, ${(p.textCap ?? 0).toLocaleString("en-CA")} texts`,
        "Every feature listed below",
      ],
      cta: "Choose Operator",
      href: "/signup?plan=growth",
    };
  })(),
];

/* ------------------------------------------------------------------ Questions */

/* S799 (REVIEW-S799 item 4): the questions a landlord who has never heard of
   us asks before signing up. Every answer is checked: renters use links only
   (app/r, app/showing); the booking link works in any ad (Quick replies);
   Billing says "cancel anytime, no contract" and a cancelled plan runs to the
   period end (lib/billing cancel_at_period_end); Close this account is on
   Settings, Plan & admin; Free is TIERS.free; the LTB forms, Standard Lease
   and guideline are Ontario's; app/privacy says we do not sell personal
   information. */
export const QUESTIONS: { q: string; a: string }[] = [
  {
    q: "Do renters need an app or an account?",
    a: "No. They tap your link, pick a time and get reminders by email, and by text on paid plans.",
  },
  {
    q: "I already have ads up. Do I start over?",
    a: "No. Put your booking link in the ads you have. Every renter who taps it lands in your list.",
  },
  {
    q: "What does Free include?",
    a: "One live rental with its own page, instant replies with a booking link, self-booked viewings and email reminders. Rent is recorded by hand; rent by pre-authorized debit is on Landlord and up. No card needed.",
  },
  {
    q: "What happens at day 30 of a Fill pack?",
    a: "Not rented yet? Tap once for 30 more days, free. After that the pack ends. It never renews or charges you by itself.",
  },
  {
    q: "Who pays the Kijiji fee?",
    a: "You do, straight to Kijiji, when you press Post. We add nothing. Rentals.ca and Zumper are free.",
  },
  {
    q: "Do I need Chrome?",
    a: `On a computer, yes, for the helper that fills the ${HELPER_FILL_SITES} ${KIJIJI_FILL_ON_STORE ? "forms" : "form"}. On Android, the phone shortcut is added from Chrome. Replies, booking and reminders work in any browser.`,
  },
  {
    q: "Can I get my Fill pack money back?",
    a: "Yes, in full, within 7 days, if no ad went live and no renter wrote in. Email hello@vacantless.com.",
  },
  {
    q: "Can I leave?",
    a: "Yes. There is no contract. Cancel a paid plan from your Billing page and it runs to the end of the time you paid for. You can close your account from Settings.",
  },
  {
    q: "Is it only for Ontario?",
    a: "No. Ads, replies, viewings, repairs and rent work anywhere in Canada. The LTB notices, the Standard Lease and the rent increase guideline are Ontario's.",
  },
  {
    q: "Who sees my renters' details?",
    a: "You and the teammates you add. We do not sell personal information.",
  },
  {
    q: "Where is my data, and who holds the rent?",
    a: "Your database is in Canada. Email, texts and AI reading go through providers that may process data outside Canada. Rent goes from the tenant's bank to yours through your own Stripe or Rotessa account. Vacantless never holds your rent.",
  },
];

export function Questions({ items = QUESTIONS }: { items?: readonly { q: string; a: string }[] }) {
  return (
    <section id="questions" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Questions landlords ask first.">
          Short answers. For anything else, write to hello@vacantless.com.
        </SectionHead>
        <dl className="grid gap-4 md:grid-cols-2">
          {items.map((item) => (
            <div key={item.q} className="rounded-lg border border-[#d9e1dc] bg-white p-5">
              <dt className="mb-1.5 text-[1.02rem] font-bold">{item.q}</dt>
              <dd className="text-[0.92rem] leading-relaxed text-[#59655f]">{item.a}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
