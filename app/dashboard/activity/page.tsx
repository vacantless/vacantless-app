import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { ACTIVITY_STATE_LABEL, briefingDay, briefingHeadline, greeting, shortActivityDay, type ActivityItem, type ActivityState } from "@/lib/activity-record";
import { ACTIVITY_WINDOW_DAYS, loadActivityRecord } from "@/lib/activity-record-server";

export const dynamic = "force-dynamic";

// S884a: the daily briefing and the activity record behind it (Direction F).
// What needs the landlord is always first. Then what was done for them, with
// every line opening the page that shows the row it was counted from.
// Reads through the signed-in session (RLS); writes nothing.
//
// Colour code (Direction F): mint is done for you, an outline is waiting on
// someone, sand is your decision. The header takes the account's own colour,
// which the layout keeps dark enough for solid white text.

const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17362F] focus-visible:ring-offset-2";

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

function DecisionCard({ item, today }: { item: ActivityItem; today: string }) {
  const label = item.urgent ? "Urgent" : item.state === "waiting_approval" ? "Your decision" : "Needs you";
  return (
    <li className={`rounded-2xl px-4 py-4 sm:px-5 ${item.urgent ? "border-2 border-[#8A3B12] bg-white" : "bg-[#F1E7D3]"}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className={`text-xs font-bold ${item.urgent ? "text-[#8A3B12]" : "text-[#4A3B1C]"}`}>{label}</p>
          <p className="mt-0.5 text-base font-bold text-[#18231F]">{item.what}</p>
          {item.detail && <p className="mt-0.5 text-sm text-[#4A3B1C]">{item.detail}</p>}
          {item.day && item.day >= today && <p className="mt-0.5 text-sm text-[#4A3B1C]">By {shortActivityDay(item.day)}</p>}
        </div>
        <Link href={item.href} className={`inline-flex min-h-[46px] flex-none items-center justify-center rounded-full bg-[#17362F] px-5 text-sm font-bold text-white hover:bg-[#1E4239] ${FOCUS}`}>
          {item.nextLabel ?? "Open it"}
        </Link>
      </div>
    </li>
  );
}

function Row({ item, mark }: { item: ActivityItem; mark: "tick" | "ring" }) {
  return (
    <li>
      <Link href={item.href} className="flex min-h-[44px] items-start gap-3 rounded-xl px-2 py-2 hover:bg-[#EEF1EC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17362F] focus-visible:ring-offset-2">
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

function Group({ state, items, mark, hint }: { state: ActivityState; items: ActivityItem[]; mark: "tick" | "ring"; hint: string }) {
  if (items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="px-2 text-sm font-bold text-[#1D5B4F]">
        {ACTIVITY_STATE_LABEL[state]} <span className="font-normal text-[#4A5852]">({items.length})</span>
      </h2>
      <p className="px-2 text-sm text-[#4A5852]">{hint}</p>
      <ul className="mt-2 divide-y divide-[#DADFD7] rounded-2xl border border-[#DADFD7] bg-white px-2 py-1">
        {items.map((i) => (
          <Row key={i.key} item={i} mark={mark} />
        ))}
      </ul>
    </section>
  );
}

export default async function ActivityPage() {
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  const meta = (auth.user?.user_metadata ?? {}) as { first_name?: string; full_name?: string; name?: string };
  const firstName = meta.first_name || (meta.full_name ?? meta.name ?? "").trim().split(/\s+/)[0] || null;

  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const hour = parseInt(now.toLocaleTimeString("en-CA", { hour: "2-digit", hour12: false, timeZone: "America/Toronto" }), 10);
  const { record, hasAnyRecord } = await loadActivityRecord(supabase, org.id, today, now.getTime());
  const day = briefingDay(record, hasAnyRecord);
  const head = briefingHeadline(record, day);
  const by = (s: ActivityState) => record.items.filter((i) => i.state === s);
  // Urgent first, whoever has the next step; then what is the landlord's to decide.
  const urgentElsewhere = record.items.filter((i) => i.urgent && (i.state === "waiting_other" || i.state === "scheduled"));
  const decisions = [...by("needs_you").filter((i) => i.urgent), ...urgentElsewhere, ...by("needs_you").filter((i) => !i.urgent), ...by("waiting_approval")];
  const rest = (s: ActivityState) => by(s).filter((i) => !i.urgent);
  const listed = record.items.length > 0;

  return (
    <div className="mx-auto max-w-3xl">
      <header className="rounded-3xl bg-brand px-5 py-6 text-white sm:px-8 sm:py-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-base">{greeting(Number.isFinite(hour) ? hour : 9, firstName)}</p>
          <p className="text-sm">{now.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Toronto" })}</p>
        </div>
        <h1 className="mt-2 text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
          {head.handled && <span className="block text-[#9BE8C8]">{head.handled}</span>}
          <span className="block">{head.decisions}</span>
        </h1>
        {listed && (
          <p className="mt-3 text-sm">
            The last {ACTIVITY_WINDOW_DAYS} days. Each line opens the record it was counted from.
          </p>
        )}
      </header>

      {record.incomplete && (
        <p className="mt-4 rounded-2xl border border-[#8A3B12] bg-white px-4 py-3 text-sm text-[#8A3B12]" role="alert">
          Some records did not load, so this page may be missing things. Reload the page.
        </p>
      )}

      {day === "new_account" && (
        <section className="mt-6 rounded-2xl border border-[#DADFD7] bg-white px-5 py-6">
          <h2 className="text-lg font-bold text-[#18231F]">Pick where you are</h2>
          <p className="mt-1 text-[15px] text-[#4A5852]">Pick one. Each takes a few minutes, and this page shows what gets done after.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {[
              { href: "/dashboard/properties", title: "I have a vacancy", body: "Add the rental and get the ad ready." },
              { href: "/dashboard/tenancies", title: "I have tenants", body: "Add a lease to track rent and dates." },
              { href: "/tools", title: "I need a form", body: "N4, N1 and the lease, filled in." },
            ].map((t) => (
              <Link key={t.href} href={t.href} className={`rounded-2xl border border-[#DADFD7] px-4 py-4 hover:bg-[#F7F8F5] ${FOCUS}`}>
                <span className="block text-base font-bold text-[#18231F]">{t.title}</span>
                <span className="mt-1 block text-sm text-[#4A5852]">{t.body}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {decisions.length > 0 && (
        <section className="mt-6">
          <h2 className="sr-only">Urgent, and your decisions</h2>
          <ul className="space-y-3">
            {decisions.map((i) => (
              <DecisionCard key={i.key} item={i} today={today} />
            ))}
          </ul>
        </section>
      )}

      {day === "quiet" && (
        <section className="mt-6 rounded-2xl border border-[#DADFD7] bg-white px-5 py-6">
          <h2 className="text-lg font-bold text-[#18231F]">No rent, repairs or renters came in this week.</h2>
          <p className="mt-1 text-[15px] text-[#4A5852]">Anything that needs you shows here first. Your dates, rent and open repairs are one tap away.</p>
          <Link href="/dashboard/dates" className={`mt-3 inline-block rounded text-sm font-bold text-[#1D5B4F] underline ${FOCUS}`}>
            See your dates
          </Link>
        </section>
      )}

      {day === "all_clear" && (
        <p className="mt-6 rounded-2xl bg-[#9BE8C8] px-5 py-4 text-[15px] font-bold text-[#10241F]" role="status">
          All clear. No step is waiting on you today.
        </p>
      )}

      <Group state="done_vacantless" items={by("done_vacantless")} mark="tick" hint="Finished without you. Only finished things are counted, one line each." />
      <Group state="waiting_other" items={rest("waiting_other")} mark="ring" hint="A tenant, renter or trade has the next step." />
      <Group state="scheduled" items={rest("scheduled")} mark="ring" hint="Dates ahead, soonest first." />
      <Group state="done_you" items={by("done_you")} mark="tick" hint="What you or your team finished." />

      {day !== "new_account" && (
        <p className="mt-8 px-2 text-sm text-[#4A5852]">
          Replies, reminders and booking-page viewings are not counted yet.{" "}
          <Link href="/dashboard/open" className={`rounded font-bold text-[#1D5B4F] underline ${FOCUS}`}>
            See everything still open
          </Link>
        </p>
      )}
    </div>
  );
}
