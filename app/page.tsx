import { HELPER_FILL_LINE, HELPER_FILL_SITES, KIJIJI_FILL_ON_STORE } from "@/lib/posting-copy";
import { HOME_SECTIONS } from "@/lib/stranger-funnel";
import Link from "next/link";
import { RentCostTable } from "@/components/rent-cost-table";
import { VendorCostTable } from "@/components/vendor-cost-table";
import { SavingsBand } from "@/components/savings-band";
import { MarketingHeader } from "@/components/marketing-chrome";
import { OPERATOR_LINE } from "@/lib/operator-line";
import { LEASING_PROOF_STATS, PROOF } from "@/lib/proof-stats";
import { TIERS, PAID_FEATURE_GROUPS, PAID_SUPPORT_LINE, EXTRA_RENTAL } from "@/lib/billing";
import { FILL_PACK_COPY, PRICING_CHOOSER, PRICING_LINES } from "@/lib/fill-pack";
import { HOW_TO_COUNT_WORD } from "@/lib/how-to-videos";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { VacantlessMark } from "../components/vacantless-mark";
import { VisitBeacon } from "@/components/visit-beacon";

export const metadata = {
  // S821: one address for Google (this page also answers on app.vacantless.com).
  alternates: { canonical: "https://www.vacantless.com/" },
  // S790b: the title and description say the whole job, not only showings:
  // this is what Google results and link previews show first.
  title: "Vacantless - Every renter answered and booked",
  description:
    "For Ontario landlords and rental operators: every renter from Facebook Marketplace, Kijiji or your own link answered and booked. A Marketplace chat? Share a screenshot and the reply is ready to paste. Then rent, LTB notices and taxes. Free for one rental, paid plans from CA$29 a month.",
  openGraph: {
    title: "Vacantless - Every renter answered and booked",
    description:
      "Every renter answered and booked. Marketplace chats too: share a screenshot and the reply is ready to paste. Then rent, LTB notices and taxes. Free for one rental.",
    url: "https://www.vacantless.com",
    siteName: "Vacantless",
    type: "website",
  },
  // S857b: big picture card (app/twitter-image.tsx).
  twitter: { card: "summary_large_image" },
};

export const dynamic = "force-dynamic";

// Contact target for the "get help" CTAs. Kept in one place so it is easy to
// swap for a help route later. Neutral, scalable label (not one person's name).
const CONTACT_HREF = "mailto:hello@vacantless.com";
const CONTACT_LABEL = "Talk to our team";
const SIGNUP_LABEL = "Start free";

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
        <StopDoing />
        <SavingsBand />
        <SeeItWork />
        <LeasingProof />
        <Automations />
        <LessTyping />
        <HowItWorks />
        <LittleThings />
        <Pricing />
        <FounderBand />
        <Questions />
        <ClosingCta />
      </main>
      <SiteFooter />
    </div>
  );
}

/* ------------------------------------------------------------------ Buttons */

function PrimaryButton({
  href,
  children,
  className = "",
  ariaLabel,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      className={`inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg border border-[var(--color-primary)] bg-[var(--color-primary)] px-[18px] text-[0.92rem] font-bold text-white shadow-[0_8px_18px_rgba(23,54,47,0.18)] transition hover:bg-[var(--color-primary-hover)] ${className}`}
    >
      {children}
    </Link>
  );
}

function SecondaryButton({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={`inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg border border-[#d9e1dc] bg-white px-[18px] text-[0.92rem] font-bold text-[#203029] transition hover:bg-[#f4f7f5] ${className}`}
    >
      {children}
    </Link>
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

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="mb-4 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">
      {children}
    </p>
  );
}


/* -------------------------------------------------------------------- Hero */

/* S702: the site sells the leasing funnel only (Noam's go-to-market call,
   2026-10-05; price CA$99 a month flat, 2026-10-09). Everything on this page
   was walked on prod by a brand-new org on 2026-10-08. Rent collection and
   expenses come later as upgrades and are not sold here. [S759: superseded;
   see AFTER_LEASE below. Everything built is offered once tested.] S713 (2026-10-13):
   posting to Kijiji, Rentals.ca and Zumper for you was the CA$49 Posting
   add-on. S868: it is no longer sold to new accounts, so this page does not
   offer it. */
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
            Paid plans from CA$29 a month. No card to start. Cancel any time.
          </p>
          {/* S870c (REVIEW-S870): one door for the buyer who fills a unit every month. */}
          <p className="mt-2 max-w-[34rem] text-[0.86rem] leading-snug text-[#59655f]">
            Run 10 or more rentals?{" "}
            <a href="#pricing" className="font-semibold text-[#15211d] underline underline-offset-2">
              See the Operator plans
            </a>
            . Vacantless works beside Buildium or Yardi; it does not replace them.
          </p>
          {/* S799: say the Canadian fit in the first screen; the tools a
              visitor compares us with cannot post to Kijiji or fill an N4. */}
          <p className="mt-2 max-w-[34rem] text-[0.86rem] leading-snug text-[#59655f]">
            Made in Toronto for Ontario: Marketplace, Kijiji, Rentals.ca, Zumper and the LTB forms. Your database is in Canada.
          </p>
        </div>
        {/* S859f: on phones the figures come before the product preview, so a
            visitor sees the proof without scrolling past the mock screens. */}
        <HeroProofBar inline />
        <ProductPreview />
      </div>
      <HeroProofBar />
    </section>
  );
}

/* S859b (REVIEW-S857-UI-DESIGN item 4c, 4d): the true figures in the first
   screen, with the same honest label as LeasingProof, then the names of the
   services it works with (text, no logos). Figures come from lib/proof-stats. */
const HERO_PROOF: readonly { value: string; label: string }[] = [
  { value: String(PROOF.inquiries), label: "renter inquiries" },
  { value: String(PROOF.viewings), label: "viewings booked" },
  { value: PROOF.withinHour, label: "of renters who booked did it within an hour" },
];
const WORKS_WITH_LINE =
  "Answers renters from Facebook Marketplace, Kijiji and Zumper. Collects rent through your own Stripe or Rotessa account.";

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
        <ul className="grid list-none grid-cols-3 gap-3 p-0 sm:gap-6">
          {HERO_PROOF.map((s) => (
            <li key={s.label}>
              <b className="block text-[clamp(1.35rem,3vw,2rem)] font-extrabold leading-none text-[#15211d]">
                {s.value}
              </b>
              <span className="mt-1.5 block text-[0.8rem] leading-snug text-[#59655f] sm:text-[0.9rem]">
                {s.label}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[0.78rem] leading-snug text-[#59655f]">
          On rentals in Windsor, Ontario run by our launch partner, a company our founder is a partner in, since May 2026. Your results will vary.
        </p>
        <p className="mt-1 text-[0.86rem] font-semibold leading-snug text-[#384a42]">
          {WORKS_WITH_LINE}
        </p>
      </div>
    </div>
  );
}

/* S779 (Noam approved 2026-11-10 17:10, doc claude.ai/artifact/LKQCTfbHkEJb9JaCNNbMr4):
   lead with the vacancy, then the jobs a landlord stops doing. Each tile is a
   shipped feature: posting (Posting add-on, Free rental), instant replies,
   reminders + YES confirm + auto-release, rent-increase reminders with N1, the
   N4 / N12 tools (app/tools), the T776 package (Books & Tax). */
const STOP_DOING: string[] = [
  "Retyping the same reply to every renter",
  "Answering \u201cis this still available?\u201d",
  "Driving to showings nobody comes to",
  "Missing the rent increase date",
  "Paying for an N4 or N12",
  "Typing rent receipts and T776 lines in January",
  // S790b: unit progress links (S788), repairs from a link (S759), Drive
  // photo pull (S789).
  "Chasing a vacancy schedule by email",
  "Phone tag between tenants and trades",
  "Downloading and re-uploading unit photos",
];

function StopDoing() {
  return (
    <section id="stop-doing" className="border-b border-[#d9e1dc] py-12 sm:py-14">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <h2 className="mb-6 text-[clamp(1.5rem,2.8vw,2.1rem)] font-extrabold leading-tight">What you stop doing</h2>
        <ul className="grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {STOP_DOING.map((t) => (
            <li key={t} className="flex items-start gap-2 rounded-lg border border-[#d9e1dc] bg-[#f4f7f5] p-4 text-[0.98rem] font-semibold leading-snug text-[#273832]">
              <CheckMark />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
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

/* ---------------------------------------------------------------- Section head */

function SectionHead({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end sm:gap-7">
      <h2 className="max-w-[20ch] text-[clamp(1.9rem,3.6vw,2.9rem)] font-extrabold leading-[1.05]">
        {title}
      </h2>
      <p className="max-w-[34rem] text-base leading-relaxed text-[#59655f]">
        {children}
      </p>
    </div>
  );
}

function CheckMark() {
  return (
    <svg className="mt-0.5 h-4 w-4 flex-none" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="#e4f4ed" />
      <path
        d="M6 10.5l2.5 2.5L14 7.5"
        fill="none"
        stroke="#1f8a5b"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* ------------------------------------------------------------ Leasing proof */

/* Numbers from the founder's own rentals live in lib/proof-stats.ts. */
function LeasingProof() {
  return (
    <section id="leasing" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="It already runs for our launch partner.">
          A Windsor rental operator our founder is a partner in has leased with
          Vacantless since May 2026. Here is what it has handled.
        </SectionHead>
        <div className="grid gap-4 sm:grid-cols-3">
          {LEASING_STATS.map((s) => (
            <div
              key={s.label}
              className="rounded-lg border border-[#d9e1dc] bg-[#f4f7f5] p-6"
            >
              <b className="block text-[clamp(2rem,3.4vw,2.5rem)] font-extrabold leading-none text-[#15211d]">
                {s.value}
              </b>
              <span className="mt-2.5 block text-[0.92rem] leading-snug text-[#59655f]">
                {s.label}
              </span>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[0.82rem] leading-relaxed text-[#59655f]">
          Figures are from our launch partner’s rentals in Windsor, Ontario.
          Our founder is a partner in that company. Your own results will vary.
        </p>
      </div>
    </section>
  );
}

const LEASING_STATS = LEASING_PROOF_STATS;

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

/* S759: the four jobs Vacantless runs for a landlord (Noam, 2026-11-06:
   "automate showings, rent increases, taxes, repairs and the back and
   forth"). Every line was walked end to end on prod (Lakeview, S759):
   booking and reminders; the rent-increase sweep emailing the N1 reminder;
   tenant report -> tenant picks times -> trade accepts, quotes and books
   from a link -> tenant emailed -> cost on the owner statement; rent by
   pre-authorized debit (Stripe or Rotessa) or logged, costs from the bank,
   a file or typed in. Screenshots are real Lakeview pages
   (demo-videos/shots.mjs, public/marketing). */
// S790b: "What renters get, and what you get" folded into the Showings card
// (its other lines moved to Little things), and a Turnovers card for unit
// progress (S788/S789). A card shows a screenshot (img) or a drawn preview.
const AUTOMATIONS: { kicker: string; title: string; points: string[]; img?: string; alt: string; phone?: boolean; preview?: "turnovers" }[] = [
  {
    kicker: "Showings",
    title: "Every renter answered and booked.",
    points: [
      "A reply with your booking link within seconds, day or night",
      // S838 (REVIEW-S837 3.1): Send to Vacantless, the Marketplace answer.
      "Renter wrote on Marketplace? Share the chat screenshot from your phone. They land in your list and the right reply is copied, ready to paste",
      "Renters pick a time from your viewing hours. Group viewings let several come at once",
      "A confirmation, and a reminder email the day before. On paid plans, a text from your own number too",
      "They confirm with one tap, or reply YES to the text",
      "Cancelled or no-show? They land on a follow-up list",
      "Every renter in one list, with their answers and notes",
      "Someone else shows the unit? They get a private phone page with the times and lockbox code",
    ],
    img: "/marketing/auto-showings.jpg",
    alt: "A rental's booking page with open viewing times",
    phone: true,
  },
  {
    kicker: "Turnovers",
    title: "Know where every unit is, without chasing anyone.",
    points: [
      "Your manager, contractor and cleaner each get their own link. No sign-in, no app",
      "They tap where a unit is: notice given, reno, cleaning, photos in, rented, moved in, with a ready-by date",
      "Each unit's stage shows on your rentals, and you hear when one stalls",
      "Photos are in? New photos come in from your Google Drive or Dropbox folder, brightened, with the originals kept",
      "Tenant gave notice? The unit is on your relist list with the move-out date",
      "Rented lists every ad still up, so none is left behind. Moved in starts the tenancy",
    ],
    alt: "A crew member's turnover page: each unit with its stage, date and the next buttons to tap",
    preview: "turnovers",
  },
  {
    kicker: "Rent increases",
    title: "Never miss a rent increase again.",
    points: [
      "Vacantless tracks each lease's 12-month clock and this year's guideline",
      "We email you before the last day to serve, with the new rent worked out",
      "The N1 comes filled in. Record it and the clock resets for next year",
    ],
    img: "/marketing/auto-rent-increase.png",
    alt: "A tenancy's rent increase card: serve the N1 by November 17 for a February 15 increase",
  },
  {
    kicker: "Repairs",
    title: "Repairs without the back and forth.",
    points: [
      "Tenants report a problem from their own link, with photos, or by texting your number. A unit that keeps reporting the same thing is flagged",
      "An emergency alerts you at once, day or night. The tenant sees the shut-off and who to call",
      "They pick when they can be home. Your trade accepts, quotes and books from a link",
      "Vacantless finds the time that works for both, tells the tenant and reminds them the day before",
      "Mark it done and the cost goes on your books",
      "Rate each trade after the job, so you know who to call next time",
    ],
    img: "/marketing/auto-repairs.png",
    alt: "A repair job with the tenant's free times, the technician's window and the time that works for both",
  },
  {
    kicker: "Rent and taxes",
    title: "Rent in on the first. Tax time without the shoebox.",
    points: [
      "Rent by pre-authorized debit through your own Stripe or Rotessa account, or log e-transfers; you see who paid and who owes",
      "Costs come in from a bank file, from repairs, or typed in",
      // S838 (REVIEW-S837 3.2): the monthly report and account summary.
      "A summary by email on the first of each month, for you or your owner: rent in, costs out, renters and viewings per unit, and what each site cost",
      "One owner statement per building, and your T776 rental tax summary line by line",
      "One zip for your accountant: ledger, T776, statements, rent roll and QuickBooks or Xero files",
    ],
    img: "/marketing/auto-year-end.jpg",
    alt: "The owner statement: rent collected, expenses and net for the year",
  },
];

// S835h: each card shows its first three points; the rest fold under
// "Show N more" (a plain <details>, as in Little things). A card with only
// one extra line stays whole, since a fold that hides one line saves nothing.
const AUTOMATION_POINTS_SHOWN = 3;

function AutomationPointList({ points }: { points: string[] }) {
  return (
    <ul className="grid list-none gap-2.5 p-0">
      {points.map((p) => (
        <li key={p} className="flex items-start gap-2 text-[0.98rem] leading-snug text-[#273832]">
          <CheckMark />
          {p}
        </li>
      ))}
    </ul>
  );
}

function AutomationPoints({ points }: { points: string[] }) {
  const extra = points.length - AUTOMATION_POINTS_SHOWN;
  if (extra < 2) return <AutomationPointList points={points} />;
  return (
    <>
      <AutomationPointList points={points.slice(0, AUTOMATION_POINTS_SHOWN)} />
      <details className="group mt-2.5">
        <summary className="cursor-pointer list-none text-[0.92rem] font-bold text-[var(--color-accent)] hover:underline [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">Show {extra} more</span>
          <span className="hidden group-open:inline">Show fewer</span>
        </summary>
        <div className="mt-2.5">
          <AutomationPointList points={points.slice(AUTOMATION_POINTS_SHOWN)} />
        </div>
      </details>
    </>
  );
}

function Automations() {
  return (
    <section id="automations" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Then it runs the rest.">
          One ad, filled in for {HELPER_FILL_SITES}, with a ready kit for every other site. Renters answered and booked. Every turnover tracked by your crew. Once the unit is rented: rent collected, rent increases served, repairs booked, and the books and tax papers done, on any paid plan.
        </SectionHead>
        <div className="grid gap-12 sm:gap-16">
          {AUTOMATIONS.map((a, i) => (
            <div
              key={a.kicker}
              className={`grid items-center gap-7 lg:grid-cols-2 lg:gap-12 ${i % 2 === 1 ? "lg:[&>figure]:order-first" : ""}`}
            >
              <div>
                <Eyebrow>{a.kicker}</Eyebrow>
                <h3 className="mb-4 max-w-[22ch] text-[clamp(1.5rem,2.6vw,2.05rem)] font-extrabold leading-[1.1]">
                  {a.title}
                </h3>
                <AutomationPoints points={a.points} />
              </div>
              <figure className={`m-0 ${a.phone || a.preview ? "flex justify-center" : ""}`}>
                {a.preview === "turnovers" ? (
                  <TurnoverPreview label={a.alt} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- static marketing screenshots, already sized and lazy-loaded
                  <img
                    src={a.img}
                    alt={a.alt}
                    loading="lazy"
                    decoding="async"
                    className={`h-auto rounded-xl border border-[#d9e1dc] bg-white shadow-[0_18px_50px_rgba(16,40,32,0.12)] ${a.phone ? "w-[min(320px,80%)]" : "w-full"}`}
                  />
                )}
              </figure>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* S832 (PLAN-S829 item 4): the reading and photo features, named on the
   page. Data sheet import is Free (S732); lease reading is on paid plans
   (S631); touch-up runs on folder pulls (S789e) and, with Brighten on, on
   uploads (S832c); dark or blurry photos are flagged (lib/photo-quality.ts). The pair is a real Pillette Rd photo from
   the "Copy of 833 Pillette Unit 3" test rental, before and after touch-up. */
const LESS_TYPING: { title: string; body: string; plan?: string }[] = [
  {
    title: "Got a realtor's data sheet or an old ad?",
    body: "Drop the PDF or paste the text. The rental's details fill in for you. Check them and save.",
  },
  {
    title: "Have the signed lease?",
    body: "Drop it in and the tenancy fills itself: rent, dates and tenants. ID numbers are never saved.",
    plan: "Paid plans",
  },
];

function LessTyping() {
  return (
    <section id="less-typing" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Less typing. Brighter photos.">
          Vacantless reads what you already have, and brightens the photos your crew takes on a phone.
        </SectionHead>
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <div className="grid gap-4">
            {LESS_TYPING.map((c) => (
              <div key={c.title} className="rounded-lg border border-[#d9e1dc] bg-white p-5">
                <h3 className="mb-1.5 text-[1.02rem] font-bold">
                  {c.title}
                  {c.plan ? <span className="ml-2 text-xs font-semibold text-[#5a6b64]">{c.plan}</span> : null}
                </h3>
                <p className="text-[0.92rem] leading-relaxed text-[#59655f]">{c.body}</p>
              </div>
            ))}
          </div>
          <figure className="m-0 rounded-lg border border-[#d9e1dc] bg-white p-4">
            <div className="grid grid-cols-2 gap-2">
              <div>
                {/* eslint-disable-next-line @next/next/no-img-element -- static marketing photo, already sized and lazy-loaded */}
                <img
                  src="/marketing/touchup-before.jpg"
                  alt="An empty room photo straight from a phone, a little dark"
                  loading="lazy"
                  decoding="async"
                  className="aspect-[3/4] w-full rounded-md object-cover"
                />
                <p className="mt-1.5 text-center text-[0.82rem] font-semibold text-[#59655f]">From the phone</p>
              </div>
              <div>
                {/* eslint-disable-next-line @next/next/no-img-element -- static marketing photo, already sized and lazy-loaded */}
                <img
                  src="/marketing/touchup-after.jpg"
                  alt="The same room photo after Vacantless touch-up, brighter"
                  loading="lazy"
                  decoding="async"
                  className="aspect-[3/4] w-full rounded-md object-cover"
                />
                <p className="mt-1.5 text-center text-[0.82rem] font-semibold text-[#15211d]">After touch-up</p>
              </div>
            </div>
            <figcaption className="mt-3 text-[0.88rem] leading-snug text-[#273832]">
              Phone photos you upload, or your crew drops in your Google Drive or Dropbox folder, come in brighter: shadows opened up, colour lifted, a light sharpen. Your original is kept, one click switches back, and a photo that still looks dark or blurry is flagged so you can retake it.
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}

/* S790b: a drawn copy of the crew link page (app/crew/[token]), the way a
   contractor sees it on a phone. Made-up units and names, same stage names,
   buttons per role and saved line as the app (lib/unit-progress tapsFor,
   lib/drive-import drivePullLine). */
const PREVIEW_UNITS: { address: string; stage: string; line?: string; when: string; taps: string[] }[] = [
  {
    address: "48 Maple Court, Unit 2",
    stage: "Being cleaned",
    line: "Ready by Dec 1",
    when: "Nov 13, 9:40 AM by Sam",
    taps: ["Under construction", "Ready for photos", "Photos are in"],
  },
  {
    address: "48 Maple Court, Unit 5",
    stage: "Photos are in",
    when: "Nov 13, 10:05 AM by Sam",
    taps: ["Under construction", "Being cleaned", "Ready for photos"],
  },
  {
    address: "210 Elm Street, Unit 1",
    stage: "Tenant gave notice",
    line: "Moving out Jan 31",
    when: "Nov 10, 2:20 PM by Dana",
    taps: ["Under construction", "Being cleaned", "Ready for photos", "Photos are in"],
  },
];

function TurnoverPreview({ label }: { label: string }) {
  return (
    <div role="img" aria-label={label} className="w-[min(360px,92%)] overflow-hidden rounded-[28px] border border-[#a4b5ac]/85 bg-[#f6f7f6] p-3 shadow-[0_18px_50px_rgba(16,40,32,0.12)]">
      <div className="mb-3 px-1.5 pt-1">
        <p className="text-[0.62rem] font-semibold uppercase tracking-wide text-[var(--color-accent)]">Maple Court Rentals</p>
        <p className="text-[0.95rem] font-extrabold text-[#15211d]">Unit progress</p>
        <p className="text-[0.72rem] leading-snug text-[#59655f]">Sam, contractor. Tap where each unit is at.</p>
        <p className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[0.7rem] leading-snug text-emerald-900">
          Saved: 48 Maple Court, Unit 5 is now photos are in. 12 photos pulled in from the folder.
        </p>
      </div>
      <div className="grid gap-2.5">
        {PREVIEW_UNITS.map((u) => (
          <div key={u.address} className="rounded-2xl border border-gray-200 bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="text-[0.82rem] font-semibold text-gray-900">{u.address}</span>
              <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[0.68rem] font-medium text-gray-700">{u.stage}</span>
            </div>
            {u.line ? <p className="mt-1 text-[0.74rem] text-gray-700">{u.line}</p> : null}
            <p className="mt-0.5 text-[0.68rem] text-gray-500">{u.when}</p>
            {u.taps.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {u.taps.map((t) => (
                  <span key={t} className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-[0.7rem] font-medium text-gray-800">{t}</span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/* S754d: the Ontario paperwork that comes after the lease. Every line is
   live: LTB forms N4, N5, N6, N8, N12, N13, L1, L2, L9, L10 filled from the
   tenancy (S748-S751), the rent increase tool with a filled N1 and the
   Ontario Standard Lease (public tools, S746-S743). S759 (Noam, 2026-11-06):
   offer everything that is built, backed by heavy testing, rather than
   waiting for a first outside user; rent collection, expenses and repairs
   were walked end to end on prod (Lakeview) before this card went up. */
const AFTER_LEASE: { title: string; body: string; href?: string; link?: string }[] = [
  {
    title: "Official LTB notices, filled in",
    body: "N4, N5, N8, N12, N13, L1, L2 and more, filled from the tenancy. Print or serve.",
    href: "/tools",
    link: "Free N4, N8 and N12 fillers",
  },
  {
    title: "The Ontario Standard Lease",
    body: "Filled from your rental. In Vacantless, everyone signs it online.",
    href: "/tools/standard-lease",
    link: "Fill one free",
  },
  {
    title: "Free tools, no sign-up",
    body: "The rent increase calculator with a filled N1, and the N4, N8 and N12 fillers.",
    href: "/tools/rent-increase",
    link: "Try the rent increase tool",
  },
];

/* S835h: "The paperwork, filled in" was its own section; it is now the first
   card in Little things (same three items, same links, same #paperwork
   anchor), to shorten the page without dropping a line. */
function PaperworkCard() {
  return (
    <div id="paperwork" className="rounded-lg border border-[#d9e1dc] bg-white p-5 md:col-span-2">
      <h3 className="mb-1 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">
        The paperwork, filled in
      </h3>
      <p className="mb-3 text-[0.9rem] leading-snug text-[#59655f]">
        For Ontario rentals. The forms come straight from the tenancy you already have.
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        {AFTER_LEASE.map((c) => (
          <div key={c.title}>
            <p className="mb-1 text-[0.95rem] font-bold text-[#15211d]">{c.title}</p>
            <p className="text-[0.9rem] leading-snug text-[#273832]">{c.body}</p>
            {c.href && c.link ? (
              <a href={c.href} className="mt-1.5 inline-block text-[0.9rem] font-semibold text-[var(--color-primary)] hover:underline">
                {c.link}
              </a>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/* S775: built features the site never named (claude/AUDIT-S775-HIDDEN-FEATURES.md).
   Noam approved the wording 2026-11-10 08:17 ("these must be mentioned somewhere
   on the site"). Each line was read live on Agile before shipping (S775): the
   screenshot card on Renters, Paste listing text and Drop a document on Add a
   rental, Quick replies "Next open", Suggest a new time and Nudge renter on
   Viewings, the video ad card and "brings you the most booked viewings" on a
   rental. The missed-call line follows app/api/sms/voice: a call to your
   texting number from a renter you know lands on their record.
   S777 coverage audit (claude/_s777_audit): ten more, each checked in code
   first: auto-release (organizations.auto_release_unconfirmed_*, lib/showing-
   release), the move-in gate (screening_max_movein_days + screening_gate_booking),
   coming vacant (lib/coming-vacant), sign-out email (app/api/cron/signin-lost),
   city pages (app/rentals/[city]), equipment end of life (lib/equipment-eol),
   inspections and receipts (tenancies/[id]), tenant files (documents-section),
   teammates (Growth, lib/team teammateLimit). Noam approved 2026-11-10 14:32. */
// S790b: the same lines under four headings so they read as breadth, not a
// long list; three lines from the old "What renters get" section moved here;
// the relist line now starts from the crew's notice tap (S789).
type LittleThing = { text: string; plan?: string };
const LITTLE_THING_GROUPS: { head: string; items: LittleThing[] }[] = [
  {
    head: "Renters and viewings",
    items: [
      { text: "Renter wrote in a chat? Upload the screenshot and they land in your list." },
      { text: "Quick replies on your phone. Booking links, next open times, and ready answers on pets, parking and utilities. Each reply is written for you in clear English. Tap Copy and paste it in the chat." },
      { text: "Time not working for a renter? Suggest up to three open times. They pick one." },
      { text: "Not sure a renter is coming? One tap nudges them to confirm." },
      { text: "Renter not confirming? The time opens up again after the hours you choose." },
      { text: "Need someone in by a date? Renters who want to move in too late can't book themselves." },
      { text: "Viewings at the same building get booked close together. One trip, not three." },
      { text: "Renters get the number to call when they arrive, so nobody stands outside." },
      { text: "Every renter gets a cancel link, so you hear about it instead of a no-show." },
      { text: "A quick question after each viewing keeps your renter list true." },
      { text: "Make a phone number required on your renter form, so you can always call back." },
      { text: "Missed a call from a renter? It shows on their record with a reminder to call back.", plan: "paid plans, with texting on" },
      { text: "Messages that look like scams are held, not filed as renters." },
      // S816: signed applications, co-applicants, agent send, offers, credit check link.
      { text: "Renters apply and sign online, each roommate on their own link. Your showing agent can send it from the doorstep.", plan: "Landlord and up" },
      { text: "Send an offer they sign too. When everyone signs, their tenant record fills itself in.", plan: "Landlord and up" },
      // S818: one credit check per vacancy; free LTB order search first (Ontario).
      { text: "Use any credit check company. Only the applicant you pick gets your link, so you pay for one check, not ten." },
      { text: "On Ontario rentals, search an applicant's Landlord and Tenant Board orders free, in one tap." },
      // S818b: an account's own application form (Buildium and the like).
      { text: "Already take applications in Buildium? Send your own form from each renter, with the rental's address." },
      // S818c: what each site costs you (Reports).
      { text: "Add what you paid each site and see what each renter and booked viewing cost you, before you boost again." },
    ],
  },
  {
    head: "Your ads",
    items: [
      { text: "Have an old ad or a realtor's data sheet? Paste it or drop the PDF. The form fills itself." },
      // S809: listing defaults (S808a) and the robot fills that use them (S809w).
      { text: "Set your building's parking and its fee, laundry, appliances and what's nearby once. Every ad and every site kit uses them." },
      { text: "A 15-second video ad made from your photos, ready for Facebook or Instagram." },
      { text: "Each rental shows which site brings renters who actually book." },
      { text: "Worried someone copied your ad to scam renters? One click opens a search of your cover photo, Kijiji and Marketplace near your price." },
      { text: "Your open rentals can also show on vacantless.com, where renters search by city." },
      { text: "Your name and colours on every page and email renters see." },
    ],
  },
  {
    head: "Turnovers and upkeep",
    items: [
      { text: "Tenant gave notice? Your crew taps it with the date, and one click relists the unit." },
      { text: "Phone photos you upload or pull from your Drive or Dropbox folder come in brighter. One click switches back to the originals." },
      { text: "Booked a photographer? They get a one-time link for that unit, and their photos come straight in." },
      { text: "Water heater or furnace near the end of its life? You get a reminder." },
      { text: "Move-in, move-out and routine inspections on your calendar, with a reminder." },
      { text: "Smoke alarms, Vacant Home Tax and winterizing on your calendar, with reminders." },
    ],
  },
  {
    head: "Tenants and money",
    items: [
      { text: "90 days before a lease ends, you get a link to ask the tenant: staying or leaving?" },
      { text: "Have the signed lease? Drop it in and the tenancy fills itself. ID numbers are never saved.", plan: "paid plans" },
      { text: "Log your tenant's insurance. Turn on the alert and you hear before it lapses." },
      { text: "Keep each tenant's files in one place. Share them by a link that expires." },
      { text: "A rent receipt for your tenant in one click." },
      { text: "Add a helper with their own login. No shared password. One on Free, more on paid plans." },
    ],
  },
];

// S799: the page ran about 15,000 pixels on a phone. Each group shows its
// first three lines; the rest fold under "Show N more" (a plain <details>, so
// every line stays in the page for search engines and needs no script).
const LITTLE_THINGS_SHOWN = 3;

function LittleThingList({ items }: { items: LittleThing[] }) {
  return (
    <ul className="grid list-none gap-2.5 p-0">
      {items.map((t) => (
        <li key={t.text} className="flex items-start gap-2 text-[0.9rem] leading-snug text-[#273832]">
          <CheckMark />
          <span>
            {t.text}
            {t.plan ? <span className="ml-1 text-xs text-[#5a6b64]">({t.plan})</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function LittleThings() {
  return (
    <section id="little-things" className="border-b border-[#d9e1dc] bg-[#f4f7f5] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Little things that save you time and money.">
          Small touches that save you a call, a trip, an hour or a bill.
        </SectionHead>
        <div className="grid gap-4 md:grid-cols-2">
          <PaperworkCard />
          {LITTLE_THING_GROUPS.map((g) => (
            <div key={g.head} className="rounded-lg border border-[#d9e1dc] bg-white p-5">
              <h3 className="mb-3 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[var(--color-accent)]">{g.head}</h3>
              <LittleThingList items={g.items.slice(0, LITTLE_THINGS_SHOWN)} />
              {g.items.length > LITTLE_THINGS_SHOWN ? (
                <details className="group mt-2.5">
                  <summary className="cursor-pointer list-none text-[0.88rem] font-bold text-[var(--color-accent)] hover:underline [&::-webkit-details-marker]:hidden">
                    <span className="group-open:hidden">Show {g.items.length - LITTLE_THINGS_SHOWN} more</span>
                    <span className="hidden group-open:inline">Show fewer</span>
                  </summary>
                  <div className="mt-2.5">
                    <LittleThingList items={g.items.slice(LITTLE_THINGS_SHOWN)} />
                  </div>
                </details>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- Pricing */

function Pricing() {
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

/* S799 (REVIEW-S799 item 4): the questions a landlord who has never heard of
   us asks before signing up. Every answer is checked: renters use links only
   (app/r, app/showing); the booking link works in any ad (Quick replies);
   Billing says "cancel anytime, no contract" and a cancelled plan runs to the
   period end (lib/billing cancel_at_period_end); Close this account is on
   Settings, Plan & admin; Free is TIERS.free; the LTB forms, Standard Lease
   and guideline are Ontario's; app/privacy says we do not sell personal
   information. */
const QUESTIONS: { q: string; a: string }[] = [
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

function Questions() {
  return (
    <section id="questions" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Questions landlords ask first.">
          Short answers. For anything else, write to hello@vacantless.com.
        </SectionHead>
        <dl className="grid gap-4 md:grid-cols-2">
          {QUESTIONS.map((item) => (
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
