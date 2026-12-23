import { HELPER_FILL_SITES } from "@/lib/posting-copy";
import { CheckMark, Eyebrow, SectionHead } from "@/components/marketing-ui";

// S875 (REVIEW-S875-FABLE finding 3, Noam's go 2026-12-10): the home page now
// sells one job, answering and booking renters. These sections sold the rest.
// They are moved here unchanged and are not shown on any page today, so the
// checked wording is kept for a later features page. Nothing imports this file.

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

export function StopDoing() {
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

export function Automations() {
  return (
    <section id="automations" className="border-b border-[#d9e1dc] py-16 sm:py-[76px]">
      <div className="mx-auto w-[min(1120px,calc(100%-32px))]">
        <SectionHead title="Then it runs the rest.">
          One ad, filled in for {HELPER_FILL_SITES}, with a ready kit for every other site. Renters answered and booked. Every turnover tracked by your crew. Once the unit is rented: rent recorded, the rent increase notice filled in, repairs lined up for your OK, and tax papers ready for your accountant, on any paid plan.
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

export function LessTyping() {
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

export function LittleThings() {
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
