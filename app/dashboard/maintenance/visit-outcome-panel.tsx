// S882c: how the visit went, on the landlord's job card. A server component:
// plain forms that post to outcome-actions.ts. Rules and words come from
// lib/visit-outcome.ts.
import { SubmitButton } from "@/components/submit-button";
import { CopyTextButton } from "@/components/copy-text-button";
import {
  canRecordOutcome,
  doneChoiceHint,
  fixSummary,
  fixSummaryLine,
  landlordOutcomeBanner,
  landlordVisitLines,
  outcomeEntries,
  shortDay,
  tradeSaysDone,
} from "@/lib/visit-outcome";
import { recordVisitOutcome, makeFixCheckLink } from "./outcome-actions";

const TONE: Record<string, string> = {
  amber: "border-amber-200 bg-amber-50 text-amber-900",
  red: "border-red-200 bg-red-50 text-red-900",
  green: "border-green-200 bg-green-50 text-green-900",
};

export function VisitOutcomePanel({
  workOrderId,
  jobStatus,
  completedOn,
  history,
  bookedDay,
  dispatchId,
  unitCount,
  doneTellsTenant,
  tenantLink,
  hasTenant,
  isBuilding,
  today,
  inputCls,
  labelCls,
  buttonCls,
}: {
  workOrderId: string;
  jobStatus: string;
  completedOn: string | null;
  history: unknown;
  /** The day a visit is booked for now, or null. */
  bookedDay: string | null;
  /** The open offer's id, or null. */
  dispatchId: string | null;
  /** Units on a building visit; 1 for a single-unit job. */
  unitCount: number;
  /** Closing through "done" emails the tenant: a single-unit job with a booked offer. */
  doneTellsTenant: boolean;
  /** The tenant's link for a single-unit job, when one exists. */
  tenantLink: string | null;
  hasTenant: boolean;
  isBuilding: boolean;
  today: string;
  inputCls: string;
  labelCls: string;
  buttonCls: string;
}) {
  const open = canRecordOutcome(jobStatus);
  const visits = landlordVisitLines(history);
  const banner = landlordOutcomeBanner({ history, jobStatus, bookedDay, dispatchId });
  const saidDone = !!tradeSaysDone(history, jobStatus, { dispatchId, bookedDay });
  const fix = fixSummary({ jobStatus, completedOn, history, today, unitCount });
  const fixLine = fixSummaryLine(fix);
  const visitPassed = !!bookedDay && bookedDay <= today;
  const showForm = open && (!!bookedDay || visits.length > 0);
  const noResultYet = !!bookedDay && bookedDay < today && !outcomeEntries(history).some((e) => e.visit_date >= bookedDay);

  if (!showForm && visits.length === 0 && !banner && (jobStatus !== "completed" || fix.state === "none" || !hasTenant)) return null;

  return (
    <div className="mt-4 border-t border-gray-100 pt-4">
      {banner && (
        <div className={`rounded-lg border p-3 text-sm ${TONE[banner.tone]}`}>
          {banner.lines.map((l, i) => (
            <p key={i} className={i === 0 ? "font-medium" : "mt-0.5"}>
              {l}
            </p>
          ))}
        </div>
      )}
      {!banner && noResultYet && (
        <div className={`rounded-lg border p-3 text-sm ${TONE.amber}`}>
          <p className="font-medium">The visit on {shortDay(bookedDay as string)} has no result yet.</p>
          <p className="mt-0.5">Say how it went below.</p>
        </div>
      )}

      {visits.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Visits so far</p>
          <ul className="mt-1 space-y-1.5 text-xs text-gray-700">
            {visits.map((v, i) => (
              <li key={i}>
                <span>{v.line}</span>
                {v.note && (
                  <span className="block text-gray-500">
                    {v.noteFrom === "trade" ? "Trade's note: " : "Your note, not shown to the trade: "}
                    {v.note}
                  </span>
                )}
                {v.tradeNote && <span className="block text-gray-500">You told the trade: {v.tradeNote}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {showForm && (
        <details className="mt-3" open={saidDone || noResultYet}>
          <summary className="cursor-pointer text-sm font-semibold text-gray-800">How did the visit go?</summary>
          <form action={recordVisitOutcome} className="mt-2 space-y-3 rounded-lg bg-gray-50 p-3">
            <input type="hidden" name="work_order_id" value={workOrderId} />
            <fieldset className="space-y-1.5 text-sm text-gray-800">
              <label className="flex items-start gap-2">
                <input type="radio" name="outcome" value="done" required defaultChecked={saidDone} className="mt-1" />
                <span>
                  The work is done
                  <span className="block text-xs text-gray-500">{doneChoiceHint(doneTellsTenant)}</span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="outcome" value="not_finished" className="mt-1" />
                <span>
                  They came but did not finish
                  <span className="block text-xs text-gray-500">The job stays open. The tenant is not told it is done.</span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="outcome" value="no_show" className="mt-1" />
                <span>
                  Nobody came
                  <span className="block text-xs text-gray-500">Goes on the record for this trade. The job comes back to you.</span>
                </span>
              </label>
            </fieldset>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Waiting on a part? Expected date</label>
                <input type="date" name="part_due_on" min={today} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Your note. The trade does not see it.</label>
                <input name="note" maxLength={500} className={inputCls} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Tell the trade for the return visit</label>
                <input name="trade_note" maxLength={500} className={inputCls} />
              </div>
            </div>
            {!visitPassed && bookedDay && (
              <p className="text-xs text-gray-500">The visit is booked for {shortDay(bookedDay)}. Save only if it already happened.</p>
            )}
            <SubmitButton className={buttonCls} pendingLabel="Saving…">
              Save
            </SubmitButton>
          </form>
        </details>
      )}

      {jobStatus === "completed" && hasTenant && fixLine && (fix.state === "verified" || fix.state === "units") && (
        <p className="mt-3 text-xs font-medium text-green-700">{fixLine}</p>
      )}
      {jobStatus === "completed" && hasTenant && fix.state === "waiting" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-600">
          <span>{isBuilding ? "No unit has said if it is fixed." : fixLine}</span>
          {isBuilding ? (
            <span>Each unit can answer on its own visit link.</span>
          ) : tenantLink ? (
            <>
              <span>Send them this link:</span>
              <CopyTextButton value={tenantLink} label="Copy link" />
            </>
          ) : (
            <form action={makeFixCheckLink}>
              <input type="hidden" name="work_order_id" value={workOrderId} />
              <button type="submit" className="font-medium text-gray-700 underline">
                Make a link to ask them
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
