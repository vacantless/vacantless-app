import { HELPER_FILL_LINE, HELPER_FILL_SITES, KIJIJI_FILL_ON_STORE } from "@/lib/posting-copy";
import { RentCostTable } from "@/components/rent-cost-table";
import { VendorCostTable } from "@/components/vendor-cost-table";
import { CONTACT_HREF } from "@/components/marketing-chrome";
import Link from "next/link";
import { CheckMark, CONTACT_LABEL, PrimaryButton, SecondaryButton, SectionHead } from "@/components/marketing-ui";
import { TIERS, PAID_FEATURE_GROUPS, PAID_SUPPORT_LINE, EXTRA_RENTAL, canCollectRentByPlan, etransferAutoLeaseLimit } from "@/lib/billing";
import { FILL_PACK_COPY, FILL_PACK_PRICE_CENTS, PRICING_LINES } from "@/lib/fill-pack";
import { LIFECYCLE_LINE } from "@/lib/lifecycle-line";

// S875: the full plan list, shown on /pricing (app/pricing/page.tsx). S884q:
// three primary cards (Free, Landlord, Operator 25), then the other ways to
// buy, every paid feature, what it replaces, rent collection, and the
// questions landlords ask. The home page shows three prices and links here.

/* --------------------------------------------------------------------- Pricing */

/* S884q (owner, 2026-12-22: "Present three primary pricing options while
   retaining access to additional relevant plans"): three cards, Free, Landlord
   and Operator 25, then one quieter row that keeps the Fill pack, Operator 75
   and the price above 75 rentals reachable. No price and no plan content
   changed; every figure is read from lib/billing.ts or lib/fill-pack.ts. The
   two-button chooser left this page (the three cards do its job); it stays on
   the Billing page. */

const dollars = (cents: number) => `CA$${Math.round(cents / 100).toLocaleString("en-CA")}`;
/** "or CA$290 a year. Two months free." The second sentence shows only while it is true. */
function yearlyLine(t: { priceCents: number; yearlyCents?: number }): string | undefined {
  if (!t.yearlyCents) return undefined;
  return `or ${dollars(t.yearlyCents)} a year.${t.yearlyCents === t.priceCents * 10 ? " Two months free." : ""}`;
}

/* What Free does about rent, read from the entitlements (lib/billing.ts):
   etransferAutoLeaseLimit("free") leases record by themselves, and
   canCollectRentByPlan("free") is false, so bank debit is a paid feature. */
const FREE_ETRANSFER_LEASES = etransferAutoLeaseLimit("free") ?? 0;
export const FREE_RENT_LINE = `Your tenant's e-Transfer is recorded for ${
  FREE_ETRANSFER_LEASES === 1 ? "one lease" : `${FREE_ETRANSFER_LEASES} leases`
}.${canCollectRentByPlan("free") ? "" : " Rent by bank debit is on paid plans."}`;

/* One sentence on the Fill pack, built from its own list (lib/fill-pack.ts). */
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const FILL_PACK_SENTENCE = (() => {
  const rental = FILL_PACK_COPY.includes[0];
  const applications = FILL_PACK_COPY.includes.find((l) => l.startsWith("Applications"));
  return applications ? `${rental}, plus ${lowerFirst(applications)}.` : `${rental}.`;
})();

const PILL = "inline-flex min-h-[46px] items-center justify-center rounded-full px-5 text-center text-[0.95rem] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#17362F]";
const QUIET_LINK = "inline-flex min-h-[44px] items-center text-[0.92rem] font-bold text-[#17362F] underline underline-offset-4 hover:text-[#1D5B4F] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#17362F]";

export function Pricing() {
  return (
    <section id="pricing" className="py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Pay for what you need right now.">
          {LIFECYCLE_LINE} Every paid plan has every feature.
        </SectionHead>
        <div className="grid gap-4 md:grid-cols-3">
          {PLANS.map((p) => (
            <article
              key={p.name}
              id={p.anchor}
              className={`flex scroll-mt-24 flex-col rounded-3xl bg-white p-6 ${
                p.featured ? "border-2 border-[#17362F]" : "border border-[#DADFD7]"
              }`}
            >
              <div className="mb-2 flex min-h-[28px] flex-wrap items-center justify-between gap-2">
                <h3 className="text-[1.15rem] font-bold text-[#18231F]">{p.name}</h3>
                {p.badge ? (
                  <span className="rounded-full bg-[#9BE8C8] px-3 py-1 text-[0.78rem] font-bold text-[#10241F]">
                    {p.badge}
                  </span>
                ) : null}
              </div>
              <p className="text-[#18231F]">
                <span className="text-[2.1rem] font-extrabold leading-tight">{p.price}</span>
                <span className="text-[0.92rem] font-bold text-[#4A5852]"> {p.priceNote}</span>
              </p>
              <p className="mt-1 min-h-[1.4rem] text-[0.88rem] font-semibold text-[#1D5B4F]">{p.yearly ?? ""}</p>
              <p className="mb-4 mt-2 text-[0.95rem] leading-relaxed text-[#4A5852]">{p.body}</p>
              <ul className="mb-5 grid flex-1 list-none content-start gap-2 p-0">
                {p.includes.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[0.9rem] leading-snug text-[#35423D]">
                    <CheckMark />
                    {f}
                  </li>
                ))}
              </ul>
              {p.addon ? (
                <p className="mb-5 rounded-2xl border border-[#DADFD7] bg-[#F7F8F5] px-4 py-3 text-[0.88rem] leading-snug text-[#35423D]">
                  {p.addon}
                </p>
              ) : null}
              <Link
                href={p.href}
                className={`${PILL} ${
                  p.featured
                    ? "bg-[#17362F] text-white hover:bg-[#1E4239]"
                    : "border border-[#17362F] bg-white text-[#17362F] hover:bg-[#F7F8F5]"
                }`}
              >
                {p.cta}
              </Link>
            </article>
          ))}
        </div>
        {/* The quieter row: every other way to buy, with its real price and
            the buy path it had before S884q. */}
        <div className="mt-6 rounded-3xl border border-[#DADFD7] bg-[#F7F8F5] p-5 sm:p-6">
          <h3 className="mb-4 text-[1.05rem] font-bold text-[#18231F]">More ways to start or grow</h3>
          <div className="grid gap-4 md:grid-cols-3">
            {MORE_WAYS.map((m) => (
              <article key={m.name} id={m.anchor} className="flex scroll-mt-24 flex-col rounded-2xl border border-[#DADFD7] bg-white p-5">
                <p className="text-[0.84rem] font-bold text-[#1D5B4F]">{m.ask}</p>
                <h4 className="mt-1 text-[1rem] font-bold text-[#18231F]">
                  {m.name}: {m.price}
                </h4>
                <p className="mt-2 flex-1 text-[0.9rem] leading-snug text-[#4A5852]">{m.body}</p>
                {m.small ? <p className="mt-2 text-[0.84rem] leading-snug text-[#4A5852]">{m.small}</p> : null}
                <div className="mt-2">
                  {m.href.startsWith("mailto:") ? (
                    <a href={m.href} className={QUIET_LINK}>{m.cta}</a>
                  ) : (
                    <Link href={m.href} className={QUIET_LINK}>{m.cta}</Link>
                  )}
                </div>
              </article>
            ))}
          </div>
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
  /** The anchor other pages link to (/pricing#landlord, /pricing#operator). */
  anchor?: string;
  price: string;
  priceNote: string;
  /** The yearly price line (lib/billing.ts yearlyCents). */
  yearly?: string;
  body: string;
  includes: string[];
  /** A plain note under the plan's list. */
  addon?: string;
  /** S884q: marks the plan we suggest. A suggestion, not a count of buyers. */
  badge?: string;
  cta: string;
  href: string;
  featured?: boolean;
}[] = [
  {
    name: TIERS.free.name,
    price: dollars(TIERS.free.priceCents),
    priceNote: "one rental, no card",
    body: TIERS.free.blurb,
    includes: TIERS.free.features,
    // S884q: what Free does about rent, in plain words.
    addon: `Rent on Free: ${lowerFirst(FREE_RENT_LINE)}`,
    cta: "Start free",
    href: "/signup",
  },
  // S868e: Landlord is the starter key. S884q: shown by the month first, the
  // yearly price on the next line.
  (() => {
    const t = TIERS.starter;
    return {
      name: t.name,
      anchor: "landlord",
      price: dollars(t.priceCents),
      priceNote: `a month, up to ${t.rentalCap} rentals`,
      yearly: yearlyLine(t),
      body: t.blurb,
      includes: [
        `Up to ${t.rentalCap} rentals`,
        "Rent by pre-authorized debit, through your own Stripe or Rotessa",
        // S868j: no plan posts for you. The helper fills the forms.
        HELPER_FILL_LINE,
        `Up to ${(t.textCap ?? 0).toLocaleString("en-CA")} texts a month from your own number`,
        "Every feature listed below",
      ],
      badge: "Best for most landlords",
      cta: `Choose ${t.name}`,
      href: "/signup?plan=starter",
      featured: true,
    };
  })(),
  // S884q: Operator 25 (the growth key) is the third card. Operator 75 (the
  // portfolio key) is in MORE_WAYS below. Keys and prices unchanged.
  (() => {
    const g = TIERS.growth;
    return {
      name: g.name,
      anchor: "operator",
      price: dollars(g.priceCents),
      priceNote: `a month, up to ${g.rentalCap} rentals`,
      yearly: yearlyLine(g),
      body: g.blurb,
      includes: [
        `Up to ${g.rentalCap} rentals`,
        "Rent by pre-authorized debit, through your own Stripe or Rotessa",
        HELPER_FILL_LINE,
        `Up to ${(g.textCap ?? 0).toLocaleString("en-CA")} texts a month from your own number`,
        "Every feature listed below",
      ],
      cta: `Choose ${g.name}`,
      href: "/signup?plan=growth",
    };
  })(),
];

/* S884q: every other way to buy that this page sold before the three cards.
   The Fill pack keeps its /signup path (it is bought on the rental, at Set
   Live). Operator 75 goes to /signup?plan=portfolio, which sign-up and Billing
   already accept (app/onboarding/actions.ts, app/dashboard/billing/page.tsx).
   Above 75 rentals stays an email, as before. */
const MORE_WAYS: {
  ask: string;
  name: string;
  anchor?: string;
  price: string;
  body: string;
  small?: string;
  cta: string;
  href: string;
}[] = [
  {
    ask: "One vacancy?",
    name: FILL_PACK_COPY.name,
    anchor: "fill-pack",
    price: `${dollars(FILL_PACK_PRICE_CENTS)} once`,
    body: FILL_PACK_SENTENCE,
    small: `${FILL_PACK_COPY.kijiji} ${FILL_PACK_COPY.refund}`,
    cta: "Start free, add a Fill pack at Set Live",
    href: "/signup",
  },
  (() => {
    const p = TIERS.portfolio;
    return {
      ask: `More than ${TIERS.growth.rentalCap} rentals?`,
      name: p.name,
      price: `${dollars(p.priceCents)} a month`,
      body: `Up to ${p.rentalCap} rentals and ${(p.textCap ?? 0).toLocaleString("en-CA")} texts a month, with every feature. ${yearlyLine(p)?.replace(/^or /, "Or ") ?? ""}`,
      cta: `Choose ${p.name}`,
      href: "/signup?plan=portfolio",
    };
  })(),
  {
    ask: `More than ${TIERS.portfolio.rentalCap} rentals?`,
    name: "Each rental above that",
    price: `${dollars(EXTRA_RENTAL.priceCents)} a month`,
    body: `Added to ${TIERS.portfolio.name}, for each rental past ${TIERS.portfolio.rentalCap}.`,
    cta: "Email us about a larger account",
    href: CONTACT_HREF,
  },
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
    a: `One live rental with its own page, instant replies with a booking link, self-booked viewings and email reminders. ${FREE_RENT_LINE} No card needed.`,
  },
  {
    q: "What happens at day 30 of a Fill pack?",
    a: "Not rented yet? Tap once for 30 more days, free. After that the pack ends. It never renews or charges you by itself.",
  },
  {
    q: "Who pays the Kijiji fee?",
    a: "You do, straight to Kijiji, when you press Post. We add nothing. Rentals.ca and Zumper are free up to their own limits.",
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
