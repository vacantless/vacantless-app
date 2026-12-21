import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { longDate } from "@/lib/keep-fresh";
import { formatMoneyCents, paymentErrorMessage, PAYMENT_METHODS, paymentMethodLabel } from "@/lib/payments";
import { WHO_PAID_STATUS_WORDS, monthWords, shiftMonth, whoPaidMonth, type WhoPaidLine, type WhoPaidStatus } from "@/lib/who-paid";
import { loadWhoPaid } from "@/lib/who-paid-server";
import { etransferAutoLeaseLimit } from "@/lib/billing";
import { Card, EmptyState, PageHeader, StatCard, StatusChip, type ChipTone } from "@/components/ui";
import { Icons } from "@/components/icons";
import { markPaidFromWhoPaid } from "./actions";

export const dynamic = "force-dynamic";

// S881k: who paid this month (lib/who-paid). Reads through the signed-in
// session (RLS). The only write is the "Mark paid" form (actions.ts).

const TONE: Record<WhoPaidStatus, ChipTone> = {
  paid: "success",
  part: "warn",
  late: "danger",
  returned: "danger",
  settling: "info",
  due: "neutral",
  no_rent: "warn",
};

export default async function WhoPaidPage(props: { searchParams: Promise<{ month?: string; paid?: string }> }) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const month = whoPaidMonth(searchParams.month, today);

  const picture = await loadWhoPaid(supabase, org.id, month, today);

  const everyLease = etransferAutoLeaseLimit(org.plan) == null;
  const c = picture.counts;
  const total = picture.lines.length;
  const needs = picture.lines.filter((l) => ["returned", "late", "part", "no_rent"].includes(l.status));
  const headline =
    total === 0
      ? ""
      : c.paid === total
        ? `Everyone has paid for ${monthWords(month)}.`
        : `${c.paid} of ${total} paid for ${monthWords(month)}.${picture.owingCents > 0 ? ` ${formatMoneyCents(picture.owingCents)} outstanding.` : ""}`;
  const prev = shiftMonth(month, -1).slice(0, 7);
  const next = shiftMonth(month, 1).slice(0, 7);
  const flash =
    searchParams.paid === "recorded"
      ? { ok: true, text: "Payment recorded." }
      : searchParams.paid
        ? { ok: false, text: paymentErrorMessage(searchParams.paid) ?? "That did not save." }
        : null;

  return (
    <div>
      <PageHeader
        icon={<Icons.check />}
        eyebrow="Rent"
        title="Who paid"
        subtitle={headline || "Every lease for the month: paid, part paid, not paid, and what was recorded for you."}
      />

      <div className="mt-4 flex items-center gap-3 text-sm">
        <Link href={`/dashboard/rent/who-paid?month=${prev}`} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50">
          Earlier
        </Link>
        <span className="font-semibold text-gray-900">{monthWords(month)}</span>
        <Link href={`/dashboard/rent/who-paid?month=${next}`} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50">
          Later
        </Link>
      </div>

      {flash && (
        <p className={`mt-4 rounded-lg px-3 py-2 text-sm ${flash.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`} role="status">
          {flash.text}
        </p>
      )}

      {total === 0 ? (
        <div className="mt-6">
          <EmptyState
            icon={<Icons.check />}
            title="No leases for this month"
            description="Add a tenant, or paste your rent roll, and each lease shows here with what has been paid."
            cta={{ href: "/dashboard/properties/import", label: "Paste your rent roll" }}
          />
        </div>
      ) : (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <StatCard label="Received" value={formatMoneyCents(picture.receivedCents)} hint={`of ${formatMoneyCents(picture.expectedCents)} for the month`} />
            <StatCard label="Outstanding" value={formatMoneyCents(picture.owingCents)} hint={c.settling > 0 ? `${c.settling} bank ${c.settling === 1 ? "debit" : "debits"} not settled yet` : undefined} />
            <StatCard
              label="Recorded for you"
              value={String(picture.recordedByItself)}
              hint={picture.recordedByItself === 1 ? "payment nobody had to type" : "payments nobody had to type"}
            />
          </div>

          {(needs.length > 0 || picture.waiting.length > 0 || picture.unassigned.length > 0) && (
            <Card className="mt-4 border-amber-200 bg-amber-50">
              <h2 className="font-semibold text-gray-900">Needs you</h2>
              <ul className="mt-2 space-y-1.5 text-sm text-gray-800">
                {needs.map((l) => (
                  <li key={l.tenancyId}>
                    <a href={`#lease-${l.tenancyId}`} className="font-medium text-brand hover:underline">
                      {l.label}
                    </a>
                    : {WHO_PAID_STATUS_WORDS[l.status].toLowerCase()}
                    {l.owingCents > 0 ? `, ${formatMoneyCents(l.owingCents)} owing` : ""}
                  </li>
                ))}
                {picture.waiting.map((w) => (
                  <li key={w.id}>
                    An e-Transfer of {formatMoneyCents(w.amountCents)} from {w.counterpartyName}
                    {w.txnDate ? ` on ${longDate(w.txnDate)}` : ""} is waiting.{" "}
                    <Link href="/dashboard/expenses" className="font-medium text-brand hover:underline">
                      Say whose rent it is
                    </Link>
                    {!everyLease && (
                      <>
                        {" "}
                        Your plan records one lease by itself.{" "}
                        <Link href="/dashboard/billing" className="font-medium text-brand hover:underline">
                          See plans
                        </Link>{" "}
                        to have every lease recorded.
                      </>
                    )}
                  </li>
                ))}
                {picture.unassigned.map((u) => (
                  <li key={`u-${u.tenancyId}`}>
                    {u.label}: {formatMoneyCents(u.amountCents)} received this month has no month set, so it is not counted above.{" "}
                    <Link href={`/dashboard/tenancies/${u.tenancyId}`} className="font-medium text-brand hover:underline">
                      Open the lease
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="mt-4" padded={false}>
            <ul className="divide-y divide-gray-100">
              {picture.lines.map((l) => (
                <LeaseRow key={l.tenancyId} line={l} month={month} today={today} />
              ))}
            </ul>
          </Card>

          <p className="mt-3 text-xs text-gray-500">
            Rent is counted as due on the 1st. A bank debit shows as paid when the bank settles it, and comes off again if the bank sends it back.
          </p>
        </>
      )}
    </div>
  );
}

function LeaseRow({ line, month, today }: { line: WhoPaidLine; month: string; today: string }) {
  const canMark = line.status !== "paid" && line.status !== "no_rent";
  const suggest = line.owingCents > 0 ? line.owingCents : Math.max(0, (line.rentCents ?? 0) - line.paidCents);
  return (
    <li id={`lease-${line.tenancyId}`} className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/dashboard/tenancies/${line.tenancyId}`} className="text-sm font-semibold text-gray-900 hover:underline">
            <span translate="no">{line.label}</span>
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <StatusChip tone={TONE[line.status]}>{WHO_PAID_STATUS_WORDS[line.status]}</StatusChip>
            {line.overCents > 0 && <StatusChip tone="info">{formatMoneyCents(line.overCents)} over</StatusChip>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-medium text-gray-900">
            {formatMoneyCents(line.paidCents)}
            {line.rentCents != null ? <span className="text-gray-500"> of {formatMoneyCents(line.rentCents)}</span> : null}
          </p>
          {line.owingCents > 0 && <p className="text-xs font-medium text-red-700">{formatMoneyCents(line.owingCents)} owing</p>}
        </div>
      </div>

      {line.note && <p className="mt-2 text-xs text-gray-600">{line.note}</p>}

      {line.payments.length > 0 && (
        <ul className="mt-2 space-y-1">
          {line.payments.map((p) => (
            <li key={p.id} className="text-xs text-gray-600">
              {formatMoneyCents(p.amountCents)}
              {p.paidOn ? ` on ${longDate(p.paidOn)}` : ""}. {p.how}.
            </li>
          ))}
        </ul>
      )}
      {line.returns.map((r, i) => (
        <p key={i} className="mt-1 text-xs text-red-700">
          Sent back by the bank{r.incurredOn ? ` on ${longDate(r.incurredOn)}` : ""}.{r.note ? ` ${r.note}` : ""}
        </p>
      ))}

      {canMark && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-brand">Mark a payment received</summary>
          <form action={markPaidFromWhoPaid} className="mt-2 flex flex-wrap items-end gap-2">
            <input type="hidden" name="tenancy_id" value={line.tenancyId} />
            <input type="hidden" name="month" value={month} />
            <label className="text-xs text-gray-600">
              Amount
              <input
                name="amount"
                inputMode="decimal"
                required
                defaultValue={suggest > 0 ? (suggest / 100).toFixed(2) : ""}
                className="mt-1 block w-28 rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs text-gray-600">
              How
              <select name="method" defaultValue="e_transfer" className="mt-1 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {paymentMethodLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-gray-600">
              Received on
              <input type="date" name="paid_on" required defaultValue={today} max={today} className="mt-1 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
            </label>
            <button type="submit" className="rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white hover:opacity-90">
              Save
            </button>
          </form>
        </details>
      )}
    </li>
  );
}
