"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { approveDispatchSchedule } from "@/app/dashboard/maintenance/actions";
import { markPaidFromWhoPaid } from "@/app/dashboard/rent/who-paid/actions";
import { SubmitButton } from "@/components/submit-button";
import { actLabel, dollars, shortActivityDay, type ActivityItem } from "@/lib/activity-record";
import type { BriefingBack } from "@/lib/briefing-return";

// S884b: one decision on the briefing. Where the app can do the thing safely,
// the card opens a short panel that says exactly what will happen, and the
// landlord approves it there. Nothing is saved until the last button.

const PILL = "inline-flex min-h-[46px] items-center justify-center rounded-full px-5 text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17362F] focus-visible:ring-offset-2";
const PRIMARY = `${PILL} bg-[#17362F] text-white hover:bg-[#1E4239] disabled:opacity-60`;
const QUIET = `${PILL} border border-[#B9A77F] bg-transparent text-[#18231F] hover:bg-white/50`;
const FIELD = "mt-1 block min-h-[46px] w-full rounded-xl border border-[#B9A77F] bg-white px-3 text-base text-[#18231F] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#17362F]";

function WhatHappens({ lines }: { lines: string[] }) {
  return (
    <div className="mt-4 rounded-xl bg-white/70 px-4 py-3">
      <p className="text-sm font-bold text-[#18231F]">What happens next</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-[#4A3B1C]">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

export type DecisionRights = { readOnly: boolean; canApproveRepairs: boolean; canRecordRent: boolean };

export function DecisionCard({ item, today, back, rights }: { item: ActivityItem; today: string; back: BriefingBack; rights: DecisionRights }) {
  const { readOnly } = rights;
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // A sign-in that may not do the thing gets the link, not a form that would be refused.
  const allowed = item.act?.kind === "approve_quote" ? rights.canApproveRepairs : item.act?.kind === "record_rent" ? rights.canRecordRent : true;
  const act = allowed ? item.act : null;
  const label = item.urgent ? "Urgent" : item.state === "waiting_approval" ? "Your decision" : "Needs you";
  const demoNote = readOnly ? <p className="mt-3 text-sm font-bold text-[#8A3B12]">This is the demo account, so nothing is saved.</p> : null;

  return (
    <li className={`rounded-2xl px-4 py-4 sm:px-5 ${item.urgent ? "border-2 border-[#8A3B12] bg-white" : "bg-[#F1E7D3]"}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className={`text-xs font-bold ${item.urgent ? "text-[#8A3B12]" : "text-[#4A3B1C]"}`}>{label}</p>
          <p className="mt-0.5 text-base font-bold text-[#18231F]">{item.what}</p>
          {item.detail && <p className="mt-0.5 text-sm text-[#4A3B1C]">{item.detail}</p>}
          {item.day && item.day >= today && <p className="mt-0.5 text-sm text-[#4A3B1C]">By {shortActivityDay(item.day)}</p>}
        </div>
        {act ? (
          !open && (
            <button type="button" className={`${PRIMARY} flex-none`} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(true)}>
              {actLabel(act, item.nextLabel)}
            </button>
          )
        ) : (
          <Link href={item.href} className={`${PRIMARY} flex-none`}>
            {item.nextLabel ?? "Open it"}
          </Link>
        )}
      </div>

      {act && open && (
        <div id={panelId} className="mt-4 border-t border-[#B9A77F] pt-4">
          {act.kind === "approve_quote" && (
            <form action={approveDispatchSchedule}>
              <input type="hidden" name="dispatch_id" value={act.dispatchId} />
              <input type="hidden" name="quote_cents" value={act.quoteCents ?? ""} />
              <input type="hidden" name="back" value={back} />
              <p className="text-[15px] text-[#18231F]">
                {act.trade} {act.quoteCents != null ? `quoted ${dollars(act.quoteCents)}` : "sent a quote"} for {act.jobTitle}.
              </p>
              {act.quoteNote && <p className="mt-1 text-sm italic text-[#4A3B1C]">{`"${act.quoteNote}"`}</p>}
              <label className="mt-3 block max-w-xs text-sm font-bold text-[#18231F]">
                Visit day
                <input type="date" name="scheduled_for" required min={today} defaultValue={act.proposedDate ?? ""} className={FIELD} />
              </label>
              <WhatHappens
                lines={[
                  `The visit is booked with ${act.trade} for the day above.`,
                  "The trade and your tenant are emailed, if those messages are on.",
                  "Anyone you copy on those messages gets one too.",
                  "You pay the trade directly. No money moves here.",
                  "The repair stays open until it is marked finished.",
                ]}
              />
              {demoNote}
              <div className="mt-4 flex flex-wrap gap-2">
                <SubmitButton className={PRIMARY} disabled={readOnly} pendingLabel="Booking">
                  Approve and book
                </SubmitButton>
                <button type="button" className={QUIET} onClick={() => setOpen(false)}>
                  Not now
                </button>
                <Link href={item.href} className={`${QUIET} border-transparent underline`}>
                  See the whole job
                </Link>
              </div>
            </form>
          )}

          {act.kind === "record_rent" && (
            <form action={markPaidFromWhoPaid}>
              <input type="hidden" name="tenancy_id" value={act.tenancyId} />
              <input type="hidden" name="month" value={act.month} />
              <input type="hidden" name="back" value={back} />
              <p className="text-[15px] text-[#18231F]">Did the {act.monthName} rent come in? Record it here.</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="block text-sm font-bold text-[#18231F]">
                  Amount
                  <input type="text" inputMode="decimal" name="amount" required defaultValue={(act.owingCents / 100).toFixed(2)} className={FIELD} />
                </label>
                <label className="block text-sm font-bold text-[#18231F]">
                  Received on
                  <input type="date" name="paid_on" required max={today} defaultValue={today} className={FIELD} />
                </label>
                <label className="block text-sm font-bold text-[#18231F]">
                  How it was paid
                  <select name="method" defaultValue="e_transfer" className={FIELD}>
                    <option value="e_transfer">E-transfer</option>
                    <option value="cheque">Cheque</option>
                    <option value="cash">Cash</option>
                    <option value="other">Other</option>
                  </select>
                </label>
              </div>
              <WhatHappens lines={["This records money you already received. No money moves.", "If rent comes by bank debit, check the debit first.", "No message goes to your tenant."]} />
              {demoNote}
              <div className="mt-4 flex flex-wrap gap-2">
                <SubmitButton className={PRIMARY} disabled={readOnly} pendingLabel="Saving">
                  Record payment
                </SubmitButton>
                <button type="button" className={QUIET} onClick={() => setOpen(false)}>
                  Not now
                </button>
                <Link href={item.href} className={`${QUIET} border-transparent underline`}>
                  See the whole month
                </Link>
              </div>
            </form>
          )}

          {act.kind === "rent_increase" && (
            <div>
              <p className="text-[15px] text-[#18231F]">The N1 is filled in from the lease, ready for you to check.</p>
              <WhatHappens
                lines={[
                  `You check it, sign it and serve it by ${shortActivityDay(act.serveBy)}.`,
                  "No message goes to your tenant from here.",
                  "It stays on your list until you record the day you served it.",
                ]}
              />
              <div className="mt-4 flex flex-wrap gap-2">
                <a href={`/dashboard/tenancies/${act.tenancyId}/n1`} target="_blank" rel="noopener" className={PRIMARY}>
                  Open the filled-in N1
                </a>
                <Link href={`/dashboard/tenancies/${act.tenancyId}`} className={QUIET}>
                  Record that you served it
                </Link>
                <button type="button" className={QUIET} onClick={() => setOpen(false)}>
                  Not now
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
