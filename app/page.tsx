import { HELPER_FILL_LINE } from "@/lib/posting-copy";
import { HOME_SECTIONS } from "@/lib/stranger-funnel";
import Link from "next/link";
import { MarketingHeader, CONTACT_HREF, SIGNUP_LABEL } from "@/components/marketing-chrome";
import { CheckMark, CONTACT_LABEL, Eyebrow, PrimaryButton, SecondaryButton, SectionHead } from "@/components/marketing-ui";
import { Questions, QUESTIONS } from "@/components/pricing-sections";
import { OPERATOR_LINE } from "@/lib/operator-line";
import { PROOF } from "@/lib/proof-stats";
import { TIERS } from "@/lib/billing";
import { FILL_PACK_COPY, PRICING_LINES } from "@/lib/fill-pack";
import { HOW_TO_COUNT_WORD } from "@/lib/how-to-videos";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { VacantlessMark } from "../components/vacantless-mark";
import { VisitBeacon } from "@/components/visit-beacon";

export const metadata = {
  // S821: one address for Google (this page also answers on app.vacantless.com).
  alternates: { canonical: "https://www.vacantless.com/" },
  // S875: the title and description say the one job this page sells.
  title: "Vacantless - Every renter answered and booked",
  description:
    "For Ontario landlords and rental operators: every renter from Facebook Marketplace, Kijiji or your own link answered and booked. A Marketplace chat? Share a screenshot and the reply is ready to paste. Free for one rental, paid plans from CA$29 a month.",
  openGraph: {
    title: "Vacantless - Every renter answered and booked",
    description:
      "Every renter answered and booked. Marketplace chats too: share a screenshot and the reply is ready to paste. Free for one rental.",
    url: "https://www.vacantless.com",
    siteName: "Vacantless",
    type: "website",
  },
  // S857b: big picture card (app/twitter-image.tsx).
  twitter: { card: "summary_large_image" },
};

export const dynamic = "force-dynamic";

/* S875 (REVIEW-S875-FABLE findings 3 and 9, Noam's go 2026-12-10): one page,
   one job: answer and book renters for a vacancy. The page ran about 6,000
   words and showed five prices. It now shows the promise, why it beats
   answering by hand, the 37-second video, the four set-up steps, three prices
   and a link to every plan (/pricing). The sections that sold the rest (what
   you stop doing, turnovers, rent increases, repairs, rent and taxes, photo
   touch-up, little things) are kept, not shown, in
   components/home-feature-sections.tsx. The full plan list, the vendor and
   rent cost tables and the plan questions moved to /pricing
   (components/pricing-sections.tsx). */
export default async function Home() {
  // Logged-in visitors skip the public marketing page and go straight to their
  // dashboard; logged-out visitors see the landing page below.
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");

  return (
    <div className="min-h-screen bg-white text-[#15211d]">
      <MarketingHeader active="home" />
      <VisitBeacon page="home" sections={HOME_SECTIONS.filter((x) => x.id !== "top").map((x) => x.id)} />
      <main>
        <Hero />
        <ByHand />
        <SeeItWork />
        <HowItWorks />
        <HomePricing />
        <FounderBand />
        <Questions items={HOME_QUESTIONS} />
        <ClosingCta />
      </main>
      <SiteFooter />
    </div>
  );
}

/* ------------------------------------------------------------------- Header */

function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <VacantlessMark variant="black" className="h-[30px] w-[30px]" />
      <span className="text-[1.02rem] font-bold tracking-tight text-[#15211d]">
        Vacantless
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------- Hero */

/* S875: the hero keeps its promise and its two buttons. The lines under them
   say only what this page sells: the price to start, the door for operators,
   and where it is made. */
function Hero() {
  return (
    <section className="relative isolate border-b border-[#d9e1dc] bg-gradient-to-b from-white to-[#edf5f0]/90">
      <div className="mx-auto grid w-[min(1120px,calc(100%-32px))] items-center gap-12 py-14 sm:py-20 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="max-w-[590px]">
          <Eyebrow>For Ontario landlords and rental operators</Eyebrow>
          <h1 className="mb-[16px] max-w-[19ch] text-[clamp(2.2rem,4.6vw,3.4rem)] font-extrabold leading-[1.04] tracking-tight">
            <span className="block">Every renter answered and booked.{" "}</span>
            <span className="block">You only show up.</span>
          </h1>
          <p className="mb-[26px] max-w-[34rem] text-[clamp(1.1rem,1.8vw,1.32rem)] font-semibold leading-[1.4] text-[#203029]">
            A Marketplace chat? Share a screenshot and the reply is ready to paste, with your next open times. Renters from Kijiji, Zumper or your own link get a reply in seconds. Each renter books a time and is reminded.
          </p>
          {/* S859b (REVIEW-S857-UI-DESIGN item 4a): two buttons, Start free
              then See a live account; Talk to our team is a text link. */}
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <PrimaryButton href="/signup">{SIGNUP_LABEL}</PrimaryButton>
            {process.env.DEMO_ACCOUNT_EMAIL ? (
              /* S800d: a plain link. A Next Link is prefetched on the app host, and a
                 prefetch of /demo signed every visitor in to the demo. */
              <a
                href="https://app.vacantless.com/demo"
                className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg border border-[#d9e1dc] bg-white px-5 font-semibold text-[#15211d] hover:border-[#9fb3a9]"
              >
                See a live account
              </a>
            ) : null}
          </div>
          <p className="mb-3.5 text-[0.9rem]">
            <a href={CONTACT_HREF} className="font-semibold text-[#15211d] underline underline-offset-2 hover:text-[var(--color-accent-strong)]">
              {CONTACT_LABEL}
            </a>
          </p>
          <p className="max-w-[34rem] text-[0.86rem] font-semibold leading-snug text-[#59655f]">
            <span className="text-[var(--color-accent-strong)]">Free for one rental.</span>{" "}
            Paid plans from CA${LANDLORD_MONTHLY} a month. No card to start. Cancel any time.
          </p>
          {/* S878b (PLAN-S878-FABLE-STRANGER-SYSTEM): a door for the landlord who already has a tenant. */}
          <p className="mt-2 max-w-[34rem] text-[0.86rem] leading-snug text-[#59655f]">
            Already have a tenant?{" "}
            <Link href="/tools" className="font-semibold text-[#15211d] underline underline-offset-2">
              Free Ontario forms
            </Link>
            {" "}for notices and leases, no sign-up.
          </p>
          {/* S870c (REVIEW-S870): one door for the buyer who fills a unit every month. */}
          <p className="mt-2 max-w-[34rem] text-[0.86rem] leading-snug text-[#59655f]">
            Run 10 or more rentals?{" "}
            <Link href="/pricing#operator" className="font-semibold text-[#15211d] underline underline-offset-2">
              See the Operator plans
            </Link>
            . Vacantless works beside Buildium or Yardi; it does not replace them.
          </p>
          <p className="mt-2 max-w-[34rem] text-[0.86rem] leading-snug text-[#59655f]">
            Made in Toronto for Ontario landlords. Your database is in Canada.
          </p>
        </div>
        {/* S859f: on phones the proof comes before the product preview, so a
            visitor sees it without scrolling past the mock screens. */}
        <HeroProofBar inline />
        <ProductPreview />
      </div>
      <HeroProofBar />
    </section>
  );
}

/* S875 (REVIEW-S875-FABLE finding 9): one proof figure, the one that holds.
   Of the launch partner's renters who booked a viewing, more than 8 in 10
   booked within an hour of asking (lib/proof-stats.ts, counted from the
   database). The inquiry and booked-viewing counts are no longer shown here:
   about half of those viewings were later cancelled, so a count of bookings
   says less than it seems to. The related-party line stays. */
const HERO_PROOF = {
  value: PROOF.withinHour,
  label: "of renters who booked a viewing did it within an hour of asking.",
} as const;
const WORKS_WITH_LINE =
  "Answers renters from Facebook Marketplace, Kijiji, Zumper and your own booking link.";

function HeroProofBar({ inline = false }: { inline?: boolean }) {
  return (
    <div
      className={
        inline
          ? "-mt-4 rounded-lg border border-[#d9e1dc] bg-white/70 lg:hidden"
          : "hidden border-t border-[#d9e1dc] bg-white/70 lg:block"
      }
    >
      <div className={inline ? "px-4 py-5" : "mx-auto w-[min(1120px,calc(100%-32px))] py-6"}>
        <p className="flex flex-col gap-1.5 sm:flex-row sm:items-baseline sm:gap-3">
          <b className="block text-[clamp(1.35rem,3vw,2rem)] font-extrabold leading-none text-[#15211d]">
            {HERO_PROOF.value}
          </b>
          <span className="block text-[0.9rem] leading-snug text-[#59655f] sm:text-[1rem]">
            {HERO_PROOF.label}
          </span>
        </p>
        <p className="mt-3 text-[0.78rem] leading-snug text-[#59655f]">
          On rentals in Windsor, Ontario run by our launch partner, a company our founder is a partner in, since May 2026. Counted {PROOF.countedOn}. Your results will vary.
        </p>
        <p className="mt-1 text-[0.86rem] font-semibold leading-snug text-[#384a42]">
          {WORKS_WITH_LINE}
        </p>
      </div>
    </div>
  );
}

/* The hero preview: what the landlord's renter list looks like. Fictional
   demo renters and times. */
function ProductPreview() {
  return (
    <div className="relative min-h-[460px] lg:min-h-[580px] lg:pl-6">
      <div className="relative z-[2] ml-auto w-full max-w-[670px] overflow-hidden rounded-lg border border-[#a4b5ac]/85 bg-white shadow-[0_16px_44px_rgba(28,43,36,0.14)]">
        <div className="flex min-h-[52px] items-center justify-between border-b border-[#d9e1dc] bg-[#fbfcfb] px-4">
          <span className="text-[0.86rem] font-extrabold">Renters this week</span>
          <StatusPill tone="live">All answered</StatusPill>
        </div>
        <div className="p-[18px]">
          <div className="border-b border-[#d9e1dc] pb-4">
            <p className="mb-1.5 font-extrabold leading-tight">
              48 Maple Court, Unit 2
            </p>
            <p className="text-[0.82rem] leading-snug text-[#59655f]">
              1 bed, 1 bath · CA$1,650 a month
            </p>
          </div>
          <div className="my-4 grid gap-2.5">
            {PREVIEW_RENTERS.map((r) => (
              <div
                key={r.name}
                className="flex items-center justify-between gap-2 rounded-lg border border-[#d9e1dc] bg-white px-3 py-2.5"
              >
                <div>
                  <strong className="block text-[0.82rem]">{r.name}</strong>
                  <span className="text-[0.78rem] text-[#59655f]">{r.detail}</span>
                </div>
                {r.booked ? (
                  <StatusPill tone="live">Booked</StatusPill>
                ) : (
                  <NavBadge>Replied</NavBadge>
                )}
              </div>
            ))}
          </div>
          <div className="rounded-lg border border-[#d9e1dc] bg-[#f8faf8] p-3">
            <div className="flex items-center gap-2 text-[0.78rem] font-semibold text-[#31584d]">
              <span className="inline-block h-[15px] w-[15px] rounded bg-[#1f8a5b]" />
              Reminders go out on their own before each viewing, by email, and by text on paid plans
            </div>
          </div>
        </div>
      </div>

      <div className="relative z-[3] mt-4 w-full max-w-[330px] overflow-hidden rounded-lg border border-[#a4b5ac]/85 bg-white shadow-[0_16px_44px_rgba(28,43,36,0.14)] lg:absolute lg:-left-6 lg:bottom-0 lg:mt-0 lg:w-[54%]">
        <div className="flex min-h-[52px] items-center justify-between border-b border-[#d9e1dc] bg-[#fbfcfb] px-4">
          <span className="text-[0.86rem] font-extrabold">What the renter sees</span>
          <span className="flex gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#cad6cf]" />
            <span className="h-2 w-2 rounded-full bg-[#a9c8bc]" />
            <span className="h-2 w-2 rounded-full bg-[#d3b777]" />
          </span>
        </div>
        <div className="p-4">
          <p className="mb-0.5 text-[0.9rem] font-extrabold">Book a viewing</p>
          <p className="mb-2 text-[0.79rem] text-[#59655f]">Pick a time that works for you</p>
          <div className="grid grid-cols-3 gap-2">
            {PREVIEW_TIMES.map((t) => (
              <span
                key={t.label}
                className={`rounded-lg border px-2 py-2 text-center text-[0.74rem] font-semibold ${
                  t.picked
                    ? "border-[#5ba184] bg-[#e6f4ed] text-[#18583e]"
                    : "border-[#d9e1dc] bg-white text-[#37504a]"
                }`}
              >
                {t.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const PREVIEW_RENTERS: { name: string; detail: string; booked?: boolean }[] = [
  { name: "Maya Chen", detail: "Viewing Thu 5:30 PM", booked: true },
  { name: "Daniel Park", detail: "Viewing Thu 6:00 PM", booked: true },
  { name: "Priya Shah", detail: "Sent the booking link" },
];

const PREVIEW_TIMES: { label: string; picked?: boolean }[] = [
  { label: "5:00 PM" },
  { label: "5:30 PM", picked: true },
  { label: "6:00 PM" },
];

/* ------------------------------------------------------------------ By hand */

/* S875: why this beats answering Facebook Marketplace by hand. Each right-hand
   line is a shipped feature on Free: Send to Vacantless and Quick replies
   (S816, S838), self-booked viewing times, the day-before reminder email with
   one-tap confirm and a cancel link, and the one renter list. */
const BY_HAND: { hand: string; ours: string }[] = [
  {
    hand: "You retype the same reply to every “Is this still available?”",
    ours: "Share the chat screenshot from your phone. The reply is copied with your next open times, ready to paste.",
  },
  {
    hand: "Messages go back and forth to find a time.",
    ours: "Renters pick a time from your viewing hours. Booked times drop off on their own.",
  },
  {
    hand: "You drive over and nobody comes.",
    ours: "Each renter gets a reminder email the day before and confirms with one tap. A cancel link means you hear about it first.",
  },
  {
    hand: "Renters are scattered across Marketplace, Kijiji and your inbox.",
    ours: "Every renter is in one list, with their answers and your notes.",
  },
];

function ByHand() {
  return (
    <section id="by-hand" className="border-b border-[#d9e1dc] py-12 sm:py-14">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <h2 className="mb-6 text-[clamp(1.5rem,2.8vw,2.1rem)] font-extrabold leading-tight">
          Why not just answer Marketplace by hand?
        </h2>
        <ul className="grid list-none gap-3 p-0 sm:grid-cols-2">
          {BY_HAND.map((r) => (
            <li key={r.hand} className="rounded-lg border border-[#d9e1dc] bg-[#f4f7f5] p-4">
              <p className="mb-2 text-[0.9rem] leading-snug text-[#59655f]">
                <span className="font-bold">By hand: </span>
                {r.hand}
              </p>
              <p className="flex items-start gap-2 text-[0.98rem] font-semibold leading-snug text-[#273832]">
                <CheckMark />
                <span>{r.ours}</span>
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- See it work */

/* S726: the 37-second ad, recorded on a test account with made-up renters
   (captions, no voice). Muted autoplay is allowed by browsers; the controls
   let people turn the music on. The how-tos live at /how-to. */
function SeeItWork() {
  return (
    <section id="video" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="See it work in 37 seconds.">
          A renter asks, books and confirms, and the landlord sees it all in one
          list. Made on a test account with made-up renters.{" "}
          <Link href="/how-to" className="font-semibold text-[#15211d] underline">
            {HOW_TO_COUNT_WORD} how-to videos
          </Link>
          .
        </SectionHead>
        <video
          className="aspect-video w-full rounded-lg border border-[#d9e1dc] bg-[#edf5f0] shadow-sm"
          src="/videos/ad-short.mp4?v=s870"
          poster="/videos/ad-short.jpg"
          autoPlay
          muted
          loop
          playsInline
          controls
          preload="metadata"
        />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- How it works */

function HowItWorks() {
  return (
    <section id="how" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Set up in one sitting.">
          One form, your hours, one button. Already have ads up? Put your
          booking link in them and Vacantless takes over from the first click.
        </SectionHead>
        <ol className="grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
          {HOW_STEPS.map((step, i) => (
            <li key={step.title} className="rounded-lg border border-[#d9e1dc] bg-white p-5">
              <span className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#e4f4ed] text-[0.9rem] font-extrabold text-[var(--color-accent)]">
                {i + 1}
              </span>
              <h3 className="mb-1.5 text-[1.02rem] font-bold">{step.title}</h3>
              <p className="text-[0.9rem] leading-relaxed text-[#59655f]">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const HOW_STEPS: { title: string; body: string }[] = [
  {
    title: "Add your rental",
    body: "The address, the rent, beds and baths, and a photo. That is enough to go live.",
  },
  {
    title: "Set your viewing hours",
    body: "Pick the times you can show the unit. Booked times drop off on their own.",
  },
  {
    title: "Press Set Live",
    body: "Your rental goes up on your Facebook Page, and on a computer the helper fills the Marketplace, Kijiji, Rentals.ca and Zumper forms. You press Post. Put your booking link in any other ad. Every renter lands in the same place.",
  },
  {
    title: "Show up",
    body: "Renters book, get reminded and can cancel in one tap. Afterwards you note how it went.",
  },
];

/* --------------------------------------------------------------------- Pricing */

/* S875 (REVIEW-S875-FABLE finding 3): three prices and no more: Free, the Fill
   pack for one vacancy, and Landlord by the month (the plan lib/billing.ts
   highlights and lib/fill-pack.ts names in its chooser). Every figure is read
   from lib/billing.ts and lib/fill-pack.ts. The Operator sizes, the yearly
   prices, the full feature list and the cost tables are on /pricing. */
const LANDLORD_MONTHLY = Math.round(TIERS.starter.priceCents / 100);
const FREE_SHOWN: readonly string[] = [
  "Instant email replies with a booking link",
  "Self-booked viewings and email reminders",
  "Every renter in one list",
];
const FILL_PACK_SHOWN: readonly string[] = [
  "One more live rental for 30 days, on top of Free's one",
  "Applications and a signed offer online",
  "No subscription. It never renews by itself",
];

const HOME_PLANS: {
  name: string;
  price: string;
  priceNote: string;
  sub?: string;
  body: string;
  includes: string[];
  cta: string;
  href: string;
  featured?: boolean;
}[] = [
  {
    name: TIERS.free.name,
    price: "CA$0",
    priceNote: "a month",
    body: TIERS.free.blurb,
    includes: [...TIERS.free.features.filter((f) => FREE_SHOWN.includes(f)), HELPER_FILL_LINE],
    cta: SIGNUP_LABEL,
    href: "/signup",
  },
  {
    name: FILL_PACK_COPY.name,
    price: "CA$59",
    priceNote: "once, for one vacancy",
    body: PRICING_LINES.vacancy,
    includes: FILL_PACK_COPY.includes.filter((f) => FILL_PACK_SHOWN.includes(f)),
    cta: "Start free, add it at Set Live",
    href: "/signup",
  },
  {
    name: TIERS.starter.name,
    price: `CA$${LANDLORD_MONTHLY}`,
    priceNote: "a month",
    sub: "Pay yearly and get two months free",
    body: TIERS.starter.blurb,
    includes: [
      `Up to ${(TIERS.starter.textCap ?? 0).toLocaleString("en-CA")} texts a month from your own number`,
      "Applications and a signed offer online",
    ],
    cta: `Choose ${TIERS.starter.name}`,
    href: "/signup?plan=starter",
    featured: TIERS.starter.highlight === true,
  },
];

function HomePricing() {
  return (
    <section id="pricing" className="py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="What it costs.">
          One rental vacant? Free puts it live. One more vacancy, or applications? The Fill pack, once. More rentals and texts to renters? Landlord.
        </SectionHead>
        <div className="grid gap-4 md:grid-cols-3">
          {HOME_PLANS.map((p) => (
            <article
              key={p.name}
              className={`flex flex-col rounded-lg border bg-white p-[22px] ${
                p.featured
                  ? "border-[#6ca58d] shadow-[0_12px_32px_rgba(32,92,66,0.12)]"
                  : "border-[#d9e1dc]"
              }`}
            >
              <h3 className="mb-2 text-[1.08rem] font-semibold">{p.name}</h3>
              <span className="my-1.5 block text-[1.9rem] font-extrabold leading-tight">
                {p.price}
                <small className="text-[0.86rem] font-bold text-[#59655f]"> {p.priceNote}</small>
              </span>
              {p.sub ? (
                <p className="mb-2 text-[0.82rem] font-semibold text-[var(--color-accent-strong)]">{p.sub}</p>
              ) : null}
              <p className="mb-4 text-[0.92rem] leading-relaxed text-[#59655f]">{p.body}</p>
              <ul className="mb-5 grid flex-1 list-none content-start gap-2 p-0">
                {p.includes.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[0.86rem] leading-snug text-[#273832]">
                    <CheckMark />
                    {f}
                  </li>
                ))}
              </ul>
              {p.featured ? (
                <PrimaryButton href={p.href}>{p.cta}</PrimaryButton>
              ) : (
                <SecondaryButton href={p.href}>{p.cta}</SecondaryButton>
              )}
            </article>
          ))}
        </div>
        <p className="mt-5 text-[1rem]">
          <Link href="/pricing" className="font-bold text-[var(--color-accent)] hover:underline">
            See all plans &rarr;
          </Link>
        </p>
        <p className="mt-2 text-[0.86rem] text-[#59655f]">
          Prices in Canadian dollars, plus applicable taxes. Cancel anytime. {FILL_PACK_COPY.kijiji}
        </p>
        {/* S875: everything else Vacantless does, in one line, off this page. */}
        <p id="also" className="mt-6 rounded-lg border border-[#d9e1dc] bg-[#f4f7f5] p-[18px] text-[0.92rem] leading-relaxed text-[#273832]">
          <strong>Also in Vacantless,</strong> once the unit is rented: rent collection, repairs, rent increase reminders, Ontario LTB forms and tax papers. Most are on paid plans.{" "}
          <Link href="/pricing#paid-plans" className="font-semibold text-[#15211d] underline underline-offset-2">
            See every feature
          </Link>
          ,{" "}
          <Link href="/tools" className="font-semibold text-[#15211d] underline underline-offset-2">
            free Ontario forms
          </Link>{" "}
          and{" "}
          <Link href="/how-to" className="font-semibold text-[#15211d] underline underline-offset-2">
            how-to videos
          </Link>
          .
        </p>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Founder band */

function FounderBand() {
  return (
    <section
      id="about"
      className="border-y border-[#d9e1dc] bg-[#f4f7f5] py-16 sm:py-[76px]"
    >
      <div className="mx-auto grid w-[min(1120px,calc(100%-32px))] items-center gap-6 md:grid-cols-[auto_1fr] md:gap-9">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/founder-2026-08.jpg"
          alt="Noam Muscovitch, founder of Vacantless"
          className="h-[104px] w-[104px] flex-none rounded-full object-cover shadow-[0_12px_32px_rgba(28,43,36,0.1)]"
        />
        <div>
          <Eyebrow>Why we built it</Eyebrow>
          <p className="mb-3.5 max-w-[44ch] text-[clamp(1.2rem,2.2vw,1.6rem)] font-semibold leading-snug text-[#273832]">
            &quot;I run rentals myself. I built Vacantless so renters stop
            waiting on me and I stop chasing viewings. Now other landlords
            can use it too.&quot;
          </p>
          <p className="text-base font-extrabold">
            Noam Muscovitch
            <span className="mt-0.5 block text-[0.86rem] font-semibold text-[#59655f]">
              Founder
            </span>
          </p>
          <Link
            href="/about"
            className="mt-3.5 inline-block font-bold text-[var(--color-accent)] hover:underline"
          >
            Read the story &rarr;
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Questions */

/* S875: the four questions about this page's one job. Each is one of the
   checked answers in components/pricing-sections.tsx (QUESTIONS), picked by
   its question, so the wording lives in one place. The rest are on /pricing. */
const HOME_QUESTION_KEYS: readonly string[] = [
  "Do renters need an app or an account?",
  "Do I need Chrome?",
  "Who pays the Kijiji fee?",
  "Can I leave?",
];
const HOME_QUESTIONS = QUESTIONS.filter((x) => HOME_QUESTION_KEYS.includes(x.q));

/* ---------------------------------------------------------------- Closing CTA */

function ClosingCta() {
  return (
    <section id="closing" className="bg-gradient-to-br from-[var(--color-primary)] to-[var(--color-primary-hover)] text-white">
      <div className="mx-auto grid w-[min(1120px,calc(100%-32px))] items-center gap-5 py-14 md:grid-cols-[1fr_auto]">
        <div>
          <h2 className="max-w-[18ch] text-[clamp(1.8rem,3.4vw,2.7rem)] font-extrabold leading-[1.06]">
            Ready to stop chasing renters?
          </h2>
          <p className="mt-2.5 max-w-[42ch] text-[#cfe0d8]">
            Start free with one rental. Share your link today.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/signup"
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg bg-white px-[18px] text-[0.92rem] font-bold text-[var(--color-primary)] transition hover:bg-[#eef4f1]"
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

/* -------------------------------------------------------------------- Footer */

function SiteFooter() {
  return (
    <footer className="border-t border-[#d9e1dc] py-8 text-[0.86rem] text-[#59655f]">
      <div className="mx-auto flex w-[min(1120px,calc(100%-32px))] flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <Wordmark />
        <span>
          Rental pages, instant replies, and self-booked viewings.
        </span>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {process.env.BROWSE_SURFACE_ENABLED === "true" && (
            <Link href="/rentals" className="hover:text-[#15211d]">
              Browse rentals
            </Link>
          )}
          <Link href="/realtors" className="hover:text-[#15211d]">
            For realtors
          </Link>
          <Link href="/compare/showinghero" className="hover:text-[#15211d]">
            Vacantless vs ShowingHero
          </Link>
          <Link href="/about" className="hover:text-[#15211d]">
            About
          </Link>
          <Link href="/pricing" className="hover:text-[#15211d]">
            Plans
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
            className="font-semibold text-[var(--color-primary)] hover:underline"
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

/* --------------------------------------------------------- Status pill helper */

type PillTone = "live" | "safe" | "lease";

function StatusPill({
  tone,
  children,
}: {
  tone: PillTone;
  children: ReactNode;
}) {
  const tones: Record<PillTone, string> = {
    live: "bg-[#dcf3e9] text-[var(--color-accent-strong)]",
    safe: "bg-[#f8edd5] text-[#80510c]",
    lease: "bg-[#e3edf7] text-[#244f78]",
  };
  return (
    <span
      className={`inline-flex min-h-[30px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3 text-[0.75rem] font-extrabold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function NavBadge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-[22px] min-w-[24px] items-center justify-center rounded-full border border-[#d9e1dc] bg-white px-1 text-[0.72rem] font-extrabold text-[#4d5b55]">
      {children}
    </span>
  );
}
