import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { longDate } from "@/lib/keep-fresh";
import { awayCheck, awayDays, mattersHeadline, type Matter } from "@/lib/matters";
import { loadMatters } from "@/lib/matters-server";
import { Card, EmptyState, PageHeader, StatusChip } from "@/components/ui";
import { Icons } from "@/components/icons";

export const dynamic = "force-dynamic";

// S882a: everything still open on the account, in one list (lib/matters).
// Reads through the signed-in session (RLS); writes nothing. Every button
// opens the page where the work is done.

const WAITING_ON: Record<Matter["owner"], string> = {
  you: "You",
  tenant: "Waiting on the tenant",
  trade: "Waiting on the trade",
  vacantless: "Vacantless is watching it",
};

function MatterRow({ m }: { m: Matter }) {
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-y-3 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4">
        <div className="min-w-0 sm:flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{m.where}</p>
          <p className="mt-0.5 font-semibold text-gray-900">{m.what}</p>
          <p className="mt-1 text-sm text-gray-700">{m.status}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {m.urgent && <StatusChip tone="danger">Urgent</StatusChip>}
            {m.needsYes && <StatusChip tone="warn">Needs your yes</StatusChip>}
            {m.owner !== "you" && <StatusChip tone="info">{WAITING_ON[m.owner]}</StatusChip>}
            {m.due && <span className="text-gray-600">{m.lane === "coming_up" ? "On" : "Date"}: {longDate(m.due)}</span>}
          </div>
          {m.followUp && <p className="mt-2 text-xs text-gray-600">Next, by itself: {m.followUp}</p>}
          <p className="mt-1 text-xs text-gray-500">Closed when: {m.doneWhen}</p>
        </div>
        <Link href={m.next.href} className="self-start rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-brand hover:bg-gray-50 sm:shrink-0">
          {m.next.label}
        </Link>
      </div>
    </li>
  );
}

function Lane({ title, hint, items }: { title: string; hint: string; items: Matter[] }) {
  if (items.length === 0) return null;
  return (
    <Card className="mt-4">
      <h2 className="font-semibold text-gray-900">
        {title} <span className="font-normal text-gray-500">({items.length})</span>
      </h2>
      <p className="mt-0.5 text-sm text-gray-600">{hint}</p>
      <ul className="mt-4 divide-y divide-gray-100">
        {items.map((m) => (
          <MatterRow key={m.key} m={m} />
        ))}
      </ul>
    </Card>
  );
}

export default async function OpenMattersPage(props: { searchParams: Promise<{ away?: string }> }) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const picture = await loadMatters(supabase, org.id, today, now.getTime());
  const total = picture.needsYou.length + picture.waiting.length + picture.comingUp.length;
  const days = awayDays(searchParams.away);
  const away = days ? awayCheck(picture, today, days) : null;

  return (
    <div>
      <PageHeader icon={<Icons.check />} eyebrow="Today" title="What's open" subtitle={mattersHeadline(picture)} />

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-600">Going away?</span>
        {[7, 10, 14].map((d) => (
          <Link
            key={d}
            href={`/dashboard/open?away=${d}`}
            className={`rounded-lg border px-3 py-1.5 font-medium ${days === d ? "border-brand bg-brand text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`}
          >
            {d} days
          </Link>
        ))}
        {days && (
          <Link href="/dashboard/open" className="px-2 py-1.5 font-medium text-brand hover:underline">
            Show everything
          </Link>
        )}
      </div>

      {picture.incomplete && (
        <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          Some records did not load, so this list may be missing things. Reload the page.
        </p>
      )}

      {total === 0 && picture.incomplete ? null : total === 0 ? (
        <div className="mt-6">
          <EmptyState
            icon={<Icons.check />}
            title="All clear"
            description="Repairs, rent, legal dates and messages waiting for your yes show here. Each one says who it is waiting on."
          />
        </div>
      ) : away && days ? (
        <>
          <Lane title="Decide before you go" hint="These are waiting on you now. They stay put while you are away." items={away.beforeYouGo} />
          <Lane title={`Comes due in the next ${days} days`} hint="Deal with these early, or they will be waiting when you are back." items={away.dueWhileAway} />
          <Lane title="With someone else" hint="These keep moving without you." items={away.mayComeBack} />
          {away.beforeYouGo.length + away.dueWhileAway.length + away.mayComeBack.length === 0 && !picture.incomplete && (
            <p className="mt-6 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">No step is waiting on you. No legal date falls in the next {days} days.</p>
          )}
        </>
      ) : (
        <>
          <Lane title="Needs you" hint="The next step on each of these is yours. Rent covers this month and last month." items={picture.needsYou} />
          <Lane title="Waiting on someone else" hint="No step for you yet. Each says who has it and what comes next." items={picture.waiting} />
          <Lane title="Coming up" hint="Dates in the next 45 days, and records worth filling in." items={picture.comingUp} />
        </>
      )}
    </div>
  );
}
