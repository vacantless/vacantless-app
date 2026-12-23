import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ACTIVITY_STATE_LABEL, briefingDay, briefingHeadline, greeting, shortActivityDay, type ActivityItem, type ActivityState } from "@/lib/activity-record";
import { loadActivityRecord } from "@/lib/activity-record-server";
import { isDemoEmail } from "@/lib/demo-account";
import { currentUserCan } from "@/lib/membership";
import type { BriefingBack } from "@/lib/briefing-return";
import { DecisionCard, type DecisionRights } from "./decision-card";

// S884b: the briefing (Direction F). One component, two places: the top of the
// home page (variant "home": the greeting, what needs the landlord, and the
// latest finished work) and the full record (variant "record": everything).
// What needs the landlord is always first. Reads through the signed-in session
// (RLS); writes nothing. Decisions are acted on in place (decision-card.tsx).
//
// Colour code: mint is done for you, an outline is waiting on someone, sand is
// your decision. The header takes the account's own colour.

const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17362F] focus-visible:ring-offset-2";

const DONE_WORDS: Record<string, { ok: boolean; title: string; body: string }> = {
  quote: { ok: true, title: "Approved. The visit is booked.", body: "The repair stays open until it is finished." },
  quote_changed: { ok: false, title: "That quote has changed.", body: "The visit is not booked yet. Review the quote again." },
  rent: { ok: true, title: "Payment recorded.", body: "It is on the lease and on Who paid." },
  quote_locked: { ok: false, title: "Booking a trade needs a paid account.", body: "The visit is not booked yet." },
  quote_date: { ok: false, title: "Pick a visit day first.", body: "The visit is not booked yet." },
  quote_forbidden: { ok: false, title: "Your sign-in cannot approve repairs.", body: "The visit is not booked yet." },
  rent_forbidden: { ok: false, title: "Your sign-in cannot record payments.", body: "The payment is not recorded yet." },
};

function Tick() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 h-5 w-5 flex-none">
      <circle cx="12" cy="12" r="11" fill="#9BE8C8" />
      <path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#10241F" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Ring() {
  return <span aria-hidden="true" className="mt-1 h-4 w-4 flex-none rounded-full border-2 border-[#4A5852]" />;
}

function Row({ item, mark }: { item: ActivityItem; mark: "tick" | "ring" }) {
  return (
    <li>
      <Link href={item.href} className="flex min-h-[44px] items-start gap-3 rounded-xl px-2 py-2.5 hover:bg-[#EEF1EC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17362F]">
        {mark === "tick" ? <Tick /> : <Ring />}
        <span className="min-w-0 flex-1 text-[15px] leading-snug text-[#18231F]">
          {item.what}
          {item.detail && <span className="block text-sm text-[#4A5852]">{item.detail}</span>}
        </span>
        {item.day && <span className="flex-none pt-0.5 text-sm text-[#4A5852]">{shortActivityDay(item.day)}</span>}
      </Link>
    </li>
  );
}

function Group({ title, items, mark, more }: { title: string; items: ActivityItem[]; mark: "tick" | "ring"; more?: { href: string; label: string } | null }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h2 className="px-2 text-sm font-bold text-[#1D5B4F]">{title}</h2>
      <ul className="mt-2 divide-y divide-[#DADFD7] rounded-2xl border border-[#DADFD7] bg-white px-2 py-1">
        {items.map((i) => (
          <Row key={i.key} item={i} mark={mark} />
        ))}
      </ul>
      {more && (
        <Link href={more.href} className={`mt-2 inline-block rounded px-2 py-2 text-sm font-bold text-[#1D5B4F] underline ${FOCUS}`}>
          {more.label}
        </Link>
      )}
    </section>
  );
}

const SAMPLE_DONE = ["Picked up a renter's inquiry from Kijiji", "A renter picked a viewing time for Thursday", "Recorded $1,400 of rent from an e-Transfer"];

function Welcome({ firstName }: { firstName: string | null }) {
  const tiles = [
    { href: "/dashboard/properties/new", title: "I have a vacancy", body: "Add the rental. Your ad is written and ready for each site.", time: "About 5 minutes" },
    { href: "/dashboard/tenancies", title: "I have tenants", body: "Add a lease. Rent, dates and the next increase are tracked from day one.", time: "About 3 minutes" },
    { href: "/tools", title: "I need a form", body: "N4, N1 and the Ontario lease, filled in and ready to print.", time: "No setup" },
  ];
  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-12">
      <section className="lg:col-span-7">
        <h2 className="text-xl font-bold text-[#18231F]">Let&apos;s get started{firstName ? `, ${firstName}` : ""}</h2>
        <p className="mt-1 text-[15px] text-[#4A5852]">Pick the one that fits today. You can add the rest later.</p>
        <div className="mt-4 space-y-3">
          {tiles.map((t) => (
            <Link key={t.href} href={t.href} className={`flex items-center justify-between gap-4 rounded-2xl border border-[#DADFD7] bg-white px-5 py-5 hover:border-[#17362F] ${FOCUS}`}>
              <span className="min-w-0">
                <span className="block text-lg font-bold text-[#18231F]">{t.title}</span>
                <span className="mt-0.5 block text-[15px] text-[#4A5852]">{t.body}</span>
              </span>
              <span className="flex-none rounded-full bg-[#F1E7D3] px-3 py-1 text-xs font-bold text-[#4A3B1C]">{t.time}</span>
            </Link>
          ))}
        </div>
      </section>
      <section className="lg:col-span-5" aria-label="A sample of your briefing">
        <div className="rounded-3xl bg-[#1E4239] px-5 py-5 text-white">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-[#DCE9E3]">What your mornings look like</p>
            <span className="rounded-full bg-[#9BE8C8] px-2.5 py-1 text-xs font-bold text-[#10241F]">Sample</span>
          </div>
          <p className="mt-2 text-2xl font-bold leading-tight">
            <span className="block text-[#9BE8C8]">3 tasks completed for you.</span>
            <span className="block">1 decision for you.</span>
          </p>
          <ul className="mt-4 space-y-2.5">
            {SAMPLE_DONE.map((s) => (
              <li key={s} className="flex items-start gap-2.5 text-[15px] leading-snug">
                <Tick />
                <span>{s}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 rounded-2xl bg-[#F1E7D3] px-4 py-3 text-[#18231F]">
            <p className="text-xs font-bold text-[#4A3B1C]">Your decision</p>
            <p className="text-[15px] font-bold">Approve the dishwasher repair?</p>
            <p className="text-sm text-[#4A3B1C]">A trade quoted $165 and can come Tuesday.</p>
          </div>
          <p className="mt-3 text-xs text-[#C3D6CD]">Invented people and numbers. Yours fills in as you add a rental or a lease.</p>
        </div>
      </section>
    </div>
  );
}

export async function Briefing({ orgId, variant, done }: { orgId: string; variant: BriefingBack; done?: string | null }) {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  const meta = (auth.user?.user_metadata ?? {}) as { first_name?: string; full_name?: string; name?: string };
  const firstName = meta.first_name || (meta.full_name ?? meta.name ?? "").trim().split(/\s+/)[0] || null;
  const readOnly = isDemoEmail(auth.user?.email, process.env.DEMO_ACCOUNT_EMAIL);

  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const hour = parseInt(now.toLocaleTimeString("en-CA", { hour: "2-digit", hour12: false, timeZone: "America/Toronto" }), 10);
  // A failure here must never take the whole home page down with it.
  let loaded: Awaited<ReturnType<typeof loadActivityRecord>> | null = null;
  let rights: DecisionRights = { readOnly, canApproveRepairs: false, canRecordRent: false };
  try {
    const [l, canRepairs, canRent] = await Promise.all([loadActivityRecord(supabase, orgId, today, now.getTime()), currentUserCan("manage_work_orders"), currentUserCan("manage_tenancies")]);
    loaded = l;
    rights = { readOnly, canApproveRepairs: canRepairs, canRecordRent: canRent };
  } catch (e) {
    console.error("[briefing] did not load:", e instanceof Error ? e.message : e);
  }
  if (!loaded) {
    return (
      <div className={variant === "home" ? "mb-8" : "mx-auto max-w-6xl"}>
        <header className="rounded-3xl bg-brand px-5 py-6 text-white sm:px-8 sm:py-8">
          <p className="text-base">{greeting(Number.isFinite(hour) ? hour : 9, firstName)}</p>
          <h1 className="mt-2 text-3xl font-bold leading-tight tracking-tight">Your briefing did not load.</h1>
          <p className="mt-2 text-sm">Reload the page. Everything below still works.</p>
        </header>
      </div>
    );
  }
  const { record, hasAnyRecord } = loaded;
  const day = briefingDay(record, hasAnyRecord);
  const head = briefingHeadline(record, day);
  const by = (s: ActivityState) => record.items.filter((i) => i.state === s);
  // Urgent first, whoever has the next step; then what is the landlord's to decide.
  const urgentElsewhere = record.items.filter((i) => i.urgent && (i.state === "waiting_other" || i.state === "scheduled"));
  const decisions = [...by("needs_you").filter((i) => i.urgent), ...urgentElsewhere, ...by("needs_you").filter((i) => !i.urgent), ...by("waiting_approval")];
  const rest = (s: ActivityState) => by(s).filter((i) => !i.urgent);
  const home = variant === "home";
  const doneForYou = by("done_vacantless");
  const result = done ? ((Object.hasOwn(DONE_WORDS, done) ? DONE_WORDS[done] : null) ?? (done.startsWith("rent_") || done.startsWith("quote_") ? { ok: false, title: "That did not save.", body: "Your records are unchanged. Try again." } : null)) : null;

  return (
    <div className={home ? "mb-8" : "mx-auto max-w-6xl"}>
      <header className="rounded-3xl bg-brand px-5 py-6 text-white sm:px-8 sm:py-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-base">{greeting(Number.isFinite(hour) ? hour : 9, firstName)}</p>
          <p className="text-sm">{now.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Toronto" })}</p>
        </div>
        <h1 className="mt-2 text-3xl font-bold leading-tight tracking-tight sm:text-[2.6rem]">
          {head.handled && <span className="block text-[#9BE8C8]">{head.handled}</span>}
          <span className="block">{head.decisions}</span>
        </h1>
      </header>

      {result && (
        <div className={`mt-4 rounded-2xl px-5 py-4 ${result.ok ? "bg-[#9BE8C8] text-[#10241F]" : "border border-[#8A3B12] bg-white text-[#8A3B12]"}`} role="status">
          <p className="text-base font-bold">{result.title}</p>
          <p className="text-sm">{result.body}</p>
        </div>
      )}

      {record.incomplete && (
        <p className="mt-4 rounded-2xl border border-[#8A3B12] bg-white px-4 py-3 text-sm text-[#8A3B12]" role="alert">
          Some records did not load, so this may be missing things. Reload the page.
        </p>
      )}

      {day === "new_account" ? (
        <Welcome firstName={firstName} />
      ) : (
        <div className="mt-6 grid gap-8 lg:grid-cols-12">
          <div className="space-y-8 lg:col-span-7">
            {decisions.length > 0 && (
              <section>
                <h2 className="px-2 text-sm font-bold text-[#4A3B1C]">For you</h2>
                <ul className="mt-2 space-y-3">
                  {decisions.map((i) => (
                    <DecisionCard key={i.key} item={i} today={today} back={variant} rights={rights} />
                  ))}
                </ul>
              </section>
            )}
            {day === "all_clear" && (
              <p className="rounded-2xl bg-[#9BE8C8] px-5 py-4 text-[15px] font-bold text-[#10241F]" role="status">
                No step is waiting on you today.
              </p>
            )}
            {day === "quiet" && (
              <section className="rounded-2xl border border-[#DADFD7] bg-white px-5 py-6">
                <h2 className="text-lg font-bold text-[#18231F]">A quiet week.</h2>
                <p className="mt-1 text-[15px] text-[#4A5852]">No rent, repairs or renters came in. Anything that needs you shows here first.</p>
                <Link href="/dashboard/dates" className={`mt-3 inline-block rounded text-sm font-bold text-[#1D5B4F] underline ${FOCUS}`}>
                  See your dates
                </Link>
              </section>
            )}
            {!home && <Group title={ACTIVITY_STATE_LABEL.waiting_other} items={rest("waiting_other")} mark="ring" />}
            {home && rest("waiting_other").length + rest("scheduled").length > 0 && (
              <Link href="/dashboard/open" className={`flex items-center justify-between gap-3 rounded-2xl border border-[#DADFD7] bg-white px-5 py-4 text-[15px] hover:border-[#17362F] ${FOCUS}`}>
                <span className="text-[#18231F]">
                  <span className="font-bold">{rest("waiting_other").length} waiting on someone else.</span> {rest("scheduled").length} coming up.
                </span>
                <span className="flex-none font-bold text-[#1D5B4F]">See them</span>
              </Link>
            )}
          </div>
          <div className="space-y-8 lg:col-span-5">
            <Group
              title={home ? "Done for you this week" : ACTIVITY_STATE_LABEL.done_vacantless}
              items={home ? doneForYou.slice(0, 4) : doneForYou}
              mark="tick"
              more={home && (doneForYou.length > 4 || by("done_you").length > 0) ? { href: "/dashboard/activity", label: "See everything that got done" } : null}
            />
            {!home && <Group title={ACTIVITY_STATE_LABEL.scheduled} items={rest("scheduled")} mark="ring" />}
            {!home && <Group title={ACTIVITY_STATE_LABEL.done_you} items={by("done_you")} mark="tick" />}
            {home && doneForYou.length === 0 && by("done_you").length > 0 && (
              <Link href="/dashboard/activity" className={`inline-block rounded px-2 py-2 text-sm font-bold text-[#1D5B4F] underline ${FOCUS}`}>
                See everything that got done
              </Link>
            )}
          </div>
        </div>
      )}

      {!home && day !== "new_account" && (
        <details className="mt-10 rounded-2xl border border-[#DADFD7] bg-white px-5 py-4 text-sm text-[#4A5852]">
          <summary className={`cursor-pointer rounded font-bold text-[#1D5B4F] ${FOCUS}`}>How this is counted</summary>
          <p className="mt-2">This covers the last 7 days. Each line opens the record it came from.</p>
          <p className="mt-2">A task counts only when it is finished. The record must show nobody did it by hand.</p>
          <p className="mt-2">Replies, reminders and viewings booked on your booking page are not counted yet.</p>
        </details>
      )}
    </div>
  );
}
