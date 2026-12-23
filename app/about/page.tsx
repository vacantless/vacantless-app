import Link from "next/link";
import { MarketingHeader, ProofStats } from "@/components/marketing-chrome";
import { CONTACT_LABEL } from "@/components/marketing-ui";
import { etransferAutoLeaseLimit } from "@/lib/billing";
import { FILL_PACK_COPY } from "@/lib/fill-pack";
import { LIFECYCLE_TENANCY, LIFECYCLE_VACANCY } from "@/lib/lifecycle-line";
import { OPERATOR_LINE } from "@/lib/operator-line";
import { HELPER_FILL_SITES } from "@/lib/posting-copy";
import { LEASING_PROOF_STATS } from "@/lib/proof-stats";
import { VacantlessMark } from "../../components/vacantless-mark";

export const metadata = {
  // S821: one address for Google (this page also answers on app.vacantless.com).
  alternates: { canonical: "https://www.vacantless.com/about" },
  title: "About Vacantless - built by a landlord, for landlords",
  description:
    "Vacantless started as the system one operator built to fill his own rentals without losing the thread. Now it is open to other small landlords.",
};

const CONTACT_HREF = "mailto:hello@vacantless.com";
const SIGNUP_LABEL = "Start free";

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-white text-[#15211d]">
      <MarketingHeader active="about" />
      <main>
        <AboutHero />
        <Body />
        <ClosingCta />
      </main>
      <SiteFooter />
    </div>
  );
}


function AboutHero() {
  return (
    <section className="border-b border-[#d9e1dc] bg-gradient-to-b from-white to-[#edf5f0]/90">
      <div className="mx-auto w-[min(920px,calc(100%-32px))] pb-12 pt-16">
        <p className="mb-4 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[#16756a]">
          About Vacantless
        </p>
        <h1 className="mb-[18px] max-w-[20ch] text-[clamp(2.2rem,4.6vw,3.4rem)] font-extrabold leading-[1.03] tracking-tight">
          Built by a landlord, for landlords.
        </h1>
        <p className="max-w-[52ch] text-[clamp(1.06rem,1.7vw,1.24rem)] leading-relaxed text-[#384a42]">
          Vacantless did not start as a product. It started as the system one
          landlord built to fill his own rentals without losing the thread.
        </p>
        <div className="mt-11 flex items-center gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/founder-2026-08.jpg"
            alt="Noam Muscovitch, founder of Vacantless"
            className="h-[104px] w-[104px] flex-none rounded-full object-cover shadow-[0_12px_32px_rgba(28,43,36,0.1)]"
          />
          <div>
            <p className="text-[1.15rem] font-extrabold">Noam Muscovitch</p>
            <p className="mt-0.5 text-[0.9rem] font-semibold text-[#59655f]">
              Founder
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function Body() {
  return (
    <div className="mx-auto w-[min(920px,calc(100%-32px))] py-14">
      <p className="mb-4 max-w-[64ch] leading-relaxed text-[#384a42]">
        I am a working landlord. Filling a rental always meant the same
        scramble: a listing I could not easily take down, inquiries scattered
        across my inbox and Marketplace, viewing times settled over a dozen
        texts, and no clean record of who I actually chose once the unit was
        leased.
      </p>
      <p className="mb-4 max-w-[64ch] leading-relaxed text-[#384a42]">
        So I built a system to run it properly, one vacancy at a time. Post the
        rental page, share it only when it is ready, let renters book their own
        viewings into windows that suit me, and keep every inquiry in one list
        with its viewings, notes and outcome. It has run day to day since May
        2026 on rentals in Windsor, Ontario, at a company I am a partner in.
        Then I opened it to other landlords.
      </p>

      {/* S884q: ProofStats prints the disclosure under the figure. */}
      <ProofStats stats={STATS} />

      <h2 className="mb-3 mt-9 text-[1.4rem] font-extrabold tracking-tight">
        What Vacantless is
      </h2>
      {/* S884q (outside review 2026-12-22, owner's go): what it does today,
          across a vacancy and then a tenancy. Every line is a shipped feature
          in lib/billing.ts (TIERS.free.features, PAID_FEATURE_GROUPS). It read
          "Not an all-in-one property suite", which argued against the product. */}
      <p className="mb-4 max-w-[64ch] leading-relaxed text-[#384a42]">
        Software for small landlords. {LIFECYCLE_VACANCY} {LIFECYCLE_TENANCY}
      </p>
      <h3 className="mb-2 mt-6 text-[1.05rem] font-bold">While a rental is vacant</h3>
      <FeatureList items={VACANCY} />
      <h3 className="mb-2 mt-6 text-[1.05rem] font-bold">Once a tenant is in</h3>
      <FeatureList items={TENANCY} />

      <h2 className="mb-3 mt-9 text-[1.4rem] font-extrabold tracking-tight">
        Where it is today
      </h2>
      <p className="max-w-[64ch] leading-relaxed text-[#384a42]">
        Vacantless is new and small. It is made in Toronto. I answer the email
        myself, at hello@vacantless.com. The best way to judge it is on one
        rental, free.
      </p>
    </div>
  );
}

function FeatureList({ items }: { items: readonly string[] }) {
  return (
    <ul className="my-2 grid max-w-[64ch] list-none gap-3 p-0">
      {items.map((p) => (
        <li key={p} className="flex items-start gap-2.5 text-base leading-snug text-[#273832]">
          <span className="mt-[5px] h-4 w-4 flex-none rounded bg-[#1f8a5b]" />
          {p}
        </li>
      ))}
    </ul>
  );
}

// Same figures as the home page: lib/proof-stats.ts.
const STATS = LEASING_PROOF_STATS;

// S884q: each line is checked against lib/billing.ts. Free: TIERS.free.features.
// Paid: PAID_FEATURE_GROUPS. The Fill pack: lib/fill-pack.ts FILL_PACK_COPY.
const VACANCY: string[] = [
  "A page for the rental, with your photos and your viewing times.",
  `For ${HELPER_FILL_SITES}, the helper fills the ad form. You press Post.`,
  "Each renter gets an email reply with a booking link, then reminders.",
  "Every renter sits in one list, with their viewings and your notes.",
  `Paid plans and the ${FILL_PACK_COPY.name} add applications and an offer signed online.`,
];

// The e-Transfer limit on Free is read from the code (etransferAutoLeaseLimit).
const FREE_ETRANSFER_LEASES = etransferAutoLeaseLimit("free") ?? 0;
const TENANCY: string[] = [
  `Rent is marked paid from your bank's e-Transfer emails. Free covers ${FREE_ETRANSFER_LEASES === 1 ? "one lease" : `${FREE_ETRANSFER_LEASES} leases`}.`,
  "Rent by bank debit is on paid plans, into your own Stripe or Rotessa account.",
  "A reminder when a rent increase is due. Paid plans fill in the N1 notice.",
  "On paid plans, tenants report repairs from a link or a text.",
  "On paid plans, year-end tax papers are ready for your accountant.",
];

function ClosingCta() {
  return (
    <section className="bg-gradient-to-br from-[#17362f] to-[#1f4a3f] text-white">
      <div className="mx-auto grid w-[min(1120px,calc(100%-32px))] items-center gap-5 py-14 md:grid-cols-[1fr_auto]">
        <div>
          <h2 className="max-w-[20ch] text-[clamp(1.7rem,3.2vw,2.4rem)] font-extrabold leading-[1.08]">
            See it on your own rental.
          </h2>
          <p className="mt-2.5 text-[#cfe0d8]">
            Start with one rental page, free. Add more when it is working for
            you.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/signup"
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg bg-white px-[18px] text-[0.92rem] font-bold text-[#17362f] transition hover:bg-[#eef4f1]"
          >
            {SIGNUP_LABEL}
          </Link>
          <Link
            href={CONTACT_HREF}
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg border border-white/40 px-[18px] text-[0.92rem] font-bold text-white transition hover:bg-white/10"
          >
            {CONTACT_LABEL}
          </Link>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="border-t border-[#d9e1dc] py-8 text-[0.86rem] text-[#59655f]">
      <div className="mx-auto flex w-[min(1120px,calc(100%-32px))] flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <VacantlessMark variant="black" className="h-[30px] w-[30px]" />
          <span className="text-[1.02rem] font-bold tracking-tight text-[#15211d]">
            Vacantless
          </span>
        </Link>
        <span>
          Rental page, safe sharing, viewing times, inquiries, reminders.
        </span>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href="/about" className="hover:text-[#15211d]">
            About
          </Link>
          <Link href="/privacy" className="hover:text-[#15211d]">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-[#15211d]">
            Terms
          </Link>
          <a href={CONTACT_HREF} className="hover:text-[#15211d]">
            hello@vacantless.com
          </a>
          <Link href="/login" className="hover:text-[#15211d]">
            Log in
          </Link>
          <Link
            href="/signup"
            className="font-semibold text-[#17362f] hover:underline"
          >
            Start free
          </Link>
        </div>
      </div>
      <p className="mx-auto mt-4 w-[min(1120px,calc(100%-32px))] text-[0.8rem] text-[#59655f]">
        {OPERATOR_LINE}
      </p>
    </footer>
  );
}
