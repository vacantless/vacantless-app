import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { longDate } from "@/lib/keep-fresh";
import { formatMoneyCents, paymentErrorMessage, PAYMENT_METHODS, paymentMethodLabel } from "@/lib/payments";
import { WHO_PAID_STATUS_WORDS, monthWords, shiftMonth, whoPaidMonth, type WhoPaidLine, type WhoPaidStatus } from "@/lib/who-paid";
import { loadWhoPaid, whoPaidHeadline } from "@/lib/who-paid-server";
import { etransferAutoLeaseLimit } from "@/lib/billing";
import { Card, EmptyState, PageHeader, StatCard, StatusChip, type ChipTone } from "@/components/ui";
import { Icons } from "@/components/icons";
import { markPaidFromWhoPaid } from "./actions";
import { loadLateRentView } from "@/lib/late-rent-server";
import {
  LATE_RENT_FIRST_DAY_MAX,
  LATE_RENT_FIRST_DAY_MIN,
  LATE_RENT_SECOND_MAX,
  LATE_RENT_SECOND_MIN,
  type LateRentDecision,
} from "@/lib/late-rent";
import { saveLateRentSettings, setLateRentInHand, setRentCollectedOutside, setReturnPeriod } from "./late-rent-actions";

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
  outside: "neutral",
  deposit: "success",
  move_out_passed: "warn",
  return_unclear: "danger",
  not_recorded: "neutral",
};

// S882d: what the late rent controls answer with.
const LATE_FLASH: Record<string, { ok: boolean; text: string }> = {
  saved: { ok: true, text: "Late rent settings saved." },
  inhand: { ok: true, text: "Noted. No more late rent notices for that lease this month." },
  inhandoff: { ok: true, text: "Late rent notices are back on for that lease." },
  outside: { ok: true, text: "Noted. That lease is not checked for late rent." },
  outsideoff: { ok: true, text: "That lease is checked for late rent again." },
  returnsaved: { ok: true, text: "Saved. That returned payment now counts for the month you chose." },
  returnchanged: { ok: false, text: "That returned payment was changed just now. Your answer was not saved. Try again." },
  badday: { ok: false, text: "Pick a day from 2 to 28, and 1 to 21 days after." },
  forbidden: { ok: false, text: "Your role cannot change this." },
  notsaved: { ok: false, text: "That did not save." },
};

export default async function WhoPaidPage(props: { searchParams: Promise<{ month?: string; paid?: string; late?: string }> }) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const month = whoPaidMonth(searchParams.month, today);

  const picture = await loadWhoPaid(supabase, org.id, month, today);
  // S882d: the late rent monitoring state for each lease. Not ready means
  // migration 0378 is not applied yet: the page then shows as it did before.
  const late = await loadLateRentView(supabase, org.id, picture, today);
  const lateByLease = new Map(late.decisions.map((x) => [x.tenancyId, x]));

  const everyLease = etransferAutoLeaseLimit(org.plan) == null;
  const c = picture.counts;
  const total = picture.lines.length;
  // Leases collected outside Vacantless are not counted either way.
  const counted = total - c.outside - c.move_out_passed - c.not_recorded;
  const needs = picture.lines.filter((l) => ["returned", "return_unclear", "late", "part", "no_rent", "move_out_passed"].includes(l.status));
  // One wording for Today and for this page (lib/who-paid-server whoPaidHeadline).
  const headline = whoPaidHeadline(picture, monthWords(month), formatMoneyCents) ?? "";
  const prev = shiftMonth(month, -1).slice(0, 7);
  const next = shiftMonth(month, 1).slice(0, 7);
  const flash =
    searchParams.paid === "recorded"
      ? { ok: true, text: "Payment recorded." }
      : searchParams.paid
        ? { ok: false, text: paymentErrorMessage(searchParams.paid) ?? "That did not save." }
        : searchParams.late
          ? (LATE_FLASH[searchParams.late] ?? null)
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

      {late.ready && !late.settings.enabled && total > 0 && !picture.failed && (
        <p className="mt-4 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          Late-rent emails are off.{" "}
          <a href="#late-rent" className="font-medium text-brand hover:underline">
            Turn them on here.
          </a>
        </p>
      )}

      {flash && (
        <p className={`mt-4 rounded-lg px-3 py-2 text-sm ${flash.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`} role="status">
          {flash.text}
        </p>
      )}

      {picture.failed ? (
        <p className="mt-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          Some records did not load. Reload the page.
        </p>
      ) : total === 0 ? (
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
            <StatCard label="Not recorded as paid" value={formatMoneyCents(picture.owingCents)} hint={c.settling > 0 ? `${c.settling} bank ${c.settling === 1 ? "debit" : "debits"} not settled yet` : undefined} />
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
                    {l.owingMaxCents > l.owingCents
                      ? `, ${formatMoneyCents(l.owingCents)} to ${formatMoneyCents(l.owingMaxCents)} may be unpaid`
                      : l.owingCents > 0
                        ? `, ${formatMoneyCents(l.owingCents)} ${l.status === "returned" && l.returns.some((r) => !r.byHand) ? "owing" : "not recorded as paid"}`
                        : ""}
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
                <LeaseRow key={l.tenancyId} line={l} month={month} today={today} late={lateByLease.get(l.tenancyId) ?? null} lateReady={late.ready} />
              ))}
            </ul>
          </Card>

          <p className="mt-3 text-xs text-gray-500">
            Rent is counted as due on the 1st. A bank debit shows as paid when the bank settles it, and comes off again if the bank sends it back.
          </p>

          {late.ready && (
            <div id="late-rent">
            <Card className="mt-4">
              <h2 className="font-semibold text-gray-900">Late rent notices</h2>
              <p className="mt-1 text-sm text-gray-600">
                When on, Vacantless emails you when rent is not recorded in full. It never contacts your tenants. You get one message a day at most.
              </p>
              {!late.settings.enabled ? (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Late-rent emails are off. Choose On below, then Save.</p>
              ) : !late.sending ? (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Notices are not being sent for this account yet.</p>
              ) : null}
              <form action={saveLateRentSettings} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="month" value={month} />
                <label className="text-xs text-gray-600">
                  Notices
                  <select name="enabled" defaultValue={late.settings.enabled ? "1" : "0"} className="mt-1 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
                    <option value="1">On</option>
                    <option value="0">Off</option>
                  </select>
                </label>
                <label className="text-xs text-gray-600">
                  First notice on day
                  <input
                    type="number"
                    name="first_day"
                    required
                    min={LATE_RENT_FIRST_DAY_MIN}
                    max={LATE_RENT_FIRST_DAY_MAX}
                    defaultValue={late.settings.firstDay}
                    className="mt-1 block w-24 rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs text-gray-600">
                  Reminder after this many days
                  <input
                    type="number"
                    name="second_after_days"
                    required
                    min={LATE_RENT_SECOND_MIN}
                    max={LATE_RENT_SECOND_MAX}
                    defaultValue={late.settings.secondAfterDays}
                    className="mt-1 block w-24 rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
                  />
                </label>
                <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50">
                  Save
                </button>
              </form>
              <p className="mt-2 text-xs text-gray-500">
                The first notice is never before the 2nd. A notice waits while a bank debit is still settling. It also waits while an e-Transfer is waiting for you.
              </p>
            </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function LeaseRow({
  line,
  month,
  today,
  late,
  lateReady,
}: {
  line: WhoPaidLine;
  month: string;
  today: string;
  late: LateRentDecision | null;
  lateReady: boolean;
}) {
  // The lease switch, not the status: a paid month on an outside lease can still be switched back.
  const isOutside = line.collectedOutside;
  const inHand = late?.reason === "in_hand";
  const canHand = lateReady && !inHand && ["late", "part", "returned", "return_unclear", "settling"].includes(line.status);
  const canMark = line.status !== "paid" && line.status !== "no_rent" && line.status !== "deposit";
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
          {line.owingMaxCents > line.owingCents ? (
            <p className="text-xs font-medium text-red-700">
              {formatMoneyCents(line.owingCents)} to {formatMoneyCents(line.owingMaxCents)} may be unpaid
            </p>
          ) : line.owingCents > 0 ? (
            <p className="text-xs font-medium text-red-700">
              {formatMoneyCents(line.owingCents)} {line.status === "returned" && line.returns.some((r) => !r.byHand) ? "owing" : "not recorded as paid"}
            </p>
          ) : null}
        </div>
      </div>

      {line.note && <p className="mt-2 text-xs text-gray-600">{line.note}</p>}
      {late?.words && line.status !== "outside" && <p className="mt-1 text-xs text-gray-600">{late.words}</p>}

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

      {line.unknownReturns.map((r, i) => (
        <div key={`u${i}`} className="mt-2 rounded-lg bg-amber-50 px-3 py-2">
          <p className="text-xs text-amber-900">
            A payment came back{r.incurredOn ? ` on ${longDate(r.incurredOn)}` : ""}. Which month was it for?
          </p>
          {r.id && (
            <div className="mt-2 flex flex-wrap gap-2">
              {(["this", "last"] as const).map((which) => (
                <form key={which} action={setReturnPeriod}>
                  <input type="hidden" name="return_id" value={r.id} />
                  <input type="hidden" name="month" value={month} />
                  <input type="hidden" name="which" value={which} />
                  <button type="submit" className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-amber-100">
                    {which === "this" ? "It was this month's" : "It was last month's"}
                  </button>
                </form>
              ))}
            </div>
          )}
        </div>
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

      {lateReady && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {(canHand || inHand) && (
            <form action={setLateRentInHand}>
              <input type="hidden" name="tenancy_id" value={line.tenancyId} />
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="on" value={inHand ? "0" : "1"} />
              <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                {inHand ? "Send me notices again" : "I have this in hand"}
              </button>
            </form>
          )}
          <details>
            <summary className="cursor-pointer text-xs font-medium text-gray-600">Where this rent is collected</summary>
            <form action={setRentCollectedOutside} className="mt-2">
              <input type="hidden" name="tenancy_id" value={line.tenancyId} />
              <input type="hidden" name="month" value={month} />
              <input type="hidden" name="on" value={isOutside ? "0" : "1"} />
              <p className="max-w-md text-xs text-gray-600">
                {isOutside
                  ? "You collect this rent outside Vacantless. It is never shown as unpaid. You get no late rent notices for it."
                  : "Do you collect this rent outside Vacantless? Then it is never shown as unpaid. You get no late rent notices for it."}
              </p>
              <button type="submit" className="mt-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                {isOutside ? "Check this lease for late rent again" : "I collect this rent outside Vacantless"}
              </button>
            </form>
          </details>
        </div>
      )}
    </li>
  );
}
