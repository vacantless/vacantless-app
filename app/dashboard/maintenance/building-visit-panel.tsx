import {
  emailBuildingUnits,
  moveBuildingVisit,
  cancelBuildingVisit,
  saveVisitUnits,
  confirmAppointment,
  sendOnTheWay,
  applyVisitPlanTimes,
  foldJobIntoVisit,
  unfoldJobFromVisit,
} from "./actions";
import { FOLD_STATUS_LABEL, type FoldStatus } from "@/lib/visit-fold";
import { formatIsoDateShort, formatWindowClock, sortWindows, windowKey, matchSupplierWindows, type DayWindow } from "@/lib/repair-scheduling";
import { unitStatus, UNIT_STATUS_LABEL, unitAnswerLine } from "@/lib/visit-units";
import { unitFit, unitAccess, UNIT_FIT_LABEL, daysThatWorkLine, HEADS_UP_MINUTES } from "@/lib/entry-notice";
import { planVisit, planSummary, stopLine, type VisitPlan } from "@/lib/visit-plan";

// S864 (after Fable's review): one visit for every rented unit in a building.
// Server component; every change posts to a server action. Shows each unit's
// answer, a grid of who is home in each of the trade's windows (no ranking:
// the landlord picks), the "days that work" line for the trade, booking,
// move and cancel, and the notice log.

export type VisitUnitView = {
  id: string;
  address: string | null;
  answered_at: string | null;
  link_sent_at: string | null;
  windows: DayWindow[];
  has_email: boolean;
  entry_ok: boolean | null;
  heads_up: boolean;
  access_note: string | null;
  must_access: boolean;
  visit_order: number | null;
  expected_minute: number | null;
  job_minutes?: number | null;
  move_asked_at: string | null;
  move_answer: "yes" | "no" | null;
  email_notice_consent: boolean;
  followup_count?: number;
  followup_last_at?: string | null;
  blocker_asked_key?: string | null;
  blocker_asked_at?: string | null;
};

/** "Dec 9, 8:30 AM to 12:30 PM" from a stored "date|start|end" key. */
function askedWindowLabel(key: string | null | undefined): string | null {
  const [date, a, b] = (key ?? "").split("|");
  const start = parseInt(a ?? "", 10);
  const end = parseInt(b ?? "", 10);
  if (!date || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  return `${formatIsoDateShort(date)} ${formatWindowClock(start, end)}`;
}

/** S866: other open jobs at the building, and the ones added to this visit. */
export type VisitJobsView = {
  foldable: { id: string; title: string; where: string }[];
  otherTrade: number;
  folded: { id: string; title: string; where: string; status: FoldStatus | null }[];
};

export type NoticeLogView = {
  unit_id: string | null;
  kind: string;
  valid_notice: boolean;
  method: string;
  created_at: string;
  reason?: string | null;
};

const HEADS_UP_METHOD: Record<string, string> = {
  text: "texted",
  email: "emailed (no phone to text)",
  none: "no phone or email on file: call or knock",
};

function hhmm(min: number | null): string {
  if (min == null) return "";
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

const FIT_TONE: Record<string, string> = {
  whole: "text-green-700",
  part: "text-amber-700",
  no: "text-gray-500",
  no_answer: "text-gray-400",
};

/** S866: the order, job lengths and start times walked through one window. */
function PlanBlock({ plan, workOrderId, booked }: { plan: VisitPlan; workOrderId: string; booked: boolean }) {
  const sum = planSummary(plan);
  return (
    <div className="mt-2">
      <p className={sum.tone === "ok" ? "text-green-700" : "text-amber-700"}>{sum.text}</p>
      <ul className="mt-1 space-y-0.5 text-gray-600">
        {plan.stops.map((st) => (
          <li key={st.id} className={st.issues.length ? "text-amber-700" : undefined}>
            {stopLine(st)}
          </li>
        ))}
      </ul>
      <form action={applyVisitPlanTimes} className="mt-1">
        <input type="hidden" name="work_order_id" value={workOrderId} />
        {plan.stops.map((st) => (
          <span key={st.id}>
            <input type="hidden" name="unit_id" value={st.id} />
            <input type="hidden" name={`planned_${st.id}`} value={st.start} />
          </span>
        ))}
        <button type="submit" className="text-xs font-semibold text-brand hover:underline">
          Use these as each unit&rsquo;s expected time
        </button>
        {booked ? <span className="ml-1 text-gray-500">(notices already sent keep their times)</span> : null}
      </form>
    </div>
  );
}

export function BuildingVisitPanel({
  workOrderId,
  units,
  supplier,
  chosen,
  notices,
  jobs,
  printHref,
  todayIso,
  inputCls,
  labelCls,
}: {
  workOrderId: string;
  units: VisitUnitView[];
  supplier: DayWindow[];
  chosen: { date: string; start: number; end: number } | null;
  notices: NoticeLogView[];
  jobs?: VisitJobsView;
  printHref: string;
  todayIso: string;
  inputCls: string;
  labelCls: string;
}) {
  const answers = units.map((u) => ({ answered_at: u.answered_at, availability: u.windows }));
  const planUnits = units.map((u) => ({
    id: u.id,
    address: u.address,
    visit_order: u.visit_order,
    expected_minute: u.expected_minute,
    job_minutes: u.job_minutes ?? null,
    answered_at: u.answered_at,
    availability: u.windows,
    entry_ok: u.entry_ok,
    must_access: u.must_access,
  }));
  const bookedPlan = chosen ? planVisit(planUnits, { date: chosen.date, start_minute: chosen.start, end_minute: chosen.end }) : null;
  const daysLine = daysThatWorkLine(answers);
  const addr = (id: string | null) => units.find((u) => u.id === id)?.address ?? "Unit";
  const latestByUnit = new Map<string, NoticeLogView>();
  const headsUps: NoticeLogView[] = [];
  for (const n of [...notices].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (n.kind === "heads_up") {
      headsUps.push(n);
      continue;
    }
    if (n.kind === "added_ask") continue; // S866: shown with the added jobs
    if (n.unit_id) latestByUnit.set(n.unit_id, n);
  }
  const lastHeadsUps = (() => {
    const last = headsUps[headsUps.length - 1];
    if (!last) return [] as NoticeLogView[];
    const t = Date.parse(last.created_at);
    return headsUps.filter((n) => Math.abs(Date.parse(n.created_at) - t) < 120_000);
  })();
  const askedHeadsUp = units.filter((u) => u.heads_up);
  const isVisitDay = !!chosen && chosen.date === todayIso;
  const clock = (iso: string) =>
    new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" });
  const toPrint = [
    ...[...latestByUnit.values()].filter((n) => n.method === "print" && (n.kind === "notice" || n.kind === "info" || n.kind === "update")),
    ...notices.filter((n) => n.kind === "added_ask" && n.method === "print"),
  ];

  return (
    <div className="space-y-4">
      {/* Units */}
      <div>
        <p className={labelCls}>Units in this visit</p>
        {units.length > 0 ? (
          <form action={saveVisitUnits} className="mt-1 space-y-2">
            <input type="hidden" name="work_order_id" value={workOrderId} />
            <p className="text-xs text-gray-600">{unitAnswerLine(units)}</p>
            {units.map((u) => {
              const st = unitStatus(u);
              return (
                <div key={u.id} className="rounded-lg border border-gray-100 p-2 text-xs">
                  <input type="hidden" name="unit_id" value={u.id} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-gray-800">{u.address ?? "Unit"}</span>
                    <span className={st === "answered" ? "text-green-700" : st === "no_email" ? "text-amber-700" : "text-gray-500"}>
                      {UNIT_STATUS_LABEL[st]}
                    </span>
                  </div>
                  {u.answered_at ? (
                    <p className="mt-1 text-gray-600">
                      {u.windows.map((w) => `${formatIsoDateShort(w.date)} ${formatWindowClock(w.start_minute, w.end_minute)}`).join("; ") || "No times"}
                      {u.entry_ok === true ? " · OK to enter if out" : u.entry_ok === false ? " · wants to be home" : ""}
                      {u.heads_up ? " · wants a heads-up" : ""}
                    </p>
                  ) : null}
                  {u.access_note ? <p className="mt-1 text-gray-600">Note: {u.access_note}</p> : null}
                  {!u.answered_at && (u.followup_count ?? 0) > 0 ? (
                    <p className="mt-1 text-gray-500">
                      Reminded {u.followup_count === 1 ? "once" : `${u.followup_count} times`} automatically
                      {(u.followup_count ?? 0) >= 2 ? ". No more reminders: call or knock." : "."}
                    </p>
                  ) : null}
                  {u.blocker_asked_key && !chosen && askedWindowLabel(u.blocker_asked_key) ? (
                    <p className="mt-1 text-gray-500">
                      Asked if they can be home or OK entry for {askedWindowLabel(u.blocker_asked_key)}. A yes only counts once they update their answer.
                    </p>
                  ) : null}
                  {u.move_asked_at ? (
                    <p className={`mt-1 ${u.move_answer === "yes" ? "text-green-700" : "text-amber-700"}`}>
                      New time: {u.move_answer === "yes" ? "said yes" : u.move_answer === "no" ? "said no: go in only if home" : "no answer yet: go in only if home"}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-end gap-3">
                    <label className="block">
                      <span className={labelCls}>Order</span>
                      <input type="number" min={1} max={50} name={`order_${u.id}`} defaultValue={u.visit_order ?? ""} className={`${inputCls} w-16`} />
                    </label>
                    <label className="block">
                      <span className={labelCls}>Expected (estimate)</span>
                      <input type="time" name={`expected_${u.id}`} defaultValue={hhmm(u.expected_minute)} className={inputCls} />
                    </label>
                    <label className="block">
                      <span className={labelCls}>Job length (min)</span>
                      <input type="number" min={5} max={480} step={5} name={`minutes_${u.id}`} defaultValue={u.job_minutes ?? ""} placeholder="same as above" className={`${inputCls} w-24`} />
                    </label>
                    <label className="flex items-center gap-1">
                      <input type="checkbox" name={`must_${u.id}`} value="1" defaultChecked={u.must_access} /> Must reach (shared equipment)
                    </label>
                    <label className="flex items-center gap-1">
                      <input type="checkbox" name={`consent_${u.id}`} value="1" defaultChecked={u.email_notice_consent} /> Tenant agreed in writing to notices by email
                    </label>
                    {u.entry_ok !== true ? (
                      <label className="flex items-center gap-1">
                        <input type="checkbox" name={`told_${u.id}`} value="1" /> Tenant told me it is OK to enter while they are out
                      </label>
                    ) : null}
                  </div>
                </div>
              );
            })}
            <button type="submit" className="text-xs font-semibold text-brand hover:underline">Save units</button>
            <p className="text-xs text-gray-500">
              Give each unit a job length and the order, and each of the trade&rsquo;s windows shows when the trade would finish, with a warning if it runs past the window. A blank length is the same as the unit above.
            </p>
          </form>
        ) : (
          <p className="mt-1 text-xs text-gray-500">Ask every rented unit for the days and times they can be home, so the trade does them all in one visit.</p>
        )}
        <form action={emailBuildingUnits} className="mt-2">
          <input type="hidden" name="work_order_id" value={workOrderId} />
          <button type="submit" className="text-xs font-semibold text-brand hover:underline">
            {units.some((u) => !!u.link_sent_at) ? "Email the units that haven’t answered" : "Email each unit a link to pick their days and times"}
          </button>
        </form>
        {units.some((u) => !!u.link_sent_at) && !chosen ? (
          <p className="mt-1 text-xs text-gray-500">
            Units that don&rsquo;t answer get up to 2 reminders by themselves. Units blocking the best time are asked once.{" "}
            <a href="/dashboard/automations/every-message#visit_followup_enabled" className="underline">Turn off</a>
          </p>
        ) : null}
        {daysLine ? (
          <div className="mt-2 rounded-lg bg-gray-50 p-2 text-xs">
            <p className="text-gray-500">To send the trade (no names, just days):</p>
            <input readOnly value={daysLine} aria-label="Days that work" className="mt-1 w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700" />
          </div>
        ) : null}
      </div>

      {/* S866: does the booked visit fit its window */}
      {bookedPlan ? (
        <div className="rounded-lg border border-gray-100 p-2 text-xs">
          <p className={labelCls}>Timing of the booked visit</p>
          <PlanBlock plan={bookedPlan} workOrderId={workOrderId} booked />
        </div>
      ) : null}

      {/* Who is home in each of the trade's windows */}
      {supplier.length > 0 && !chosen ? (
        <div>
          <p className={labelCls}>Who is home in each of the trade&rsquo;s windows</p>
          <ul className="mt-1 space-y-2">
            {sortWindows(supplier).map((w) => (
              <li key={windowKey(w)} className="rounded-lg bg-gray-50 p-2 text-xs">
                <p className="font-medium">
                  {formatIsoDateShort(w.date)} {formatWindowClock(w.start_minute, w.end_minute)}
                </p>
                <ul className="mt-1 space-y-0.5">
                  {units.map((u) => {
                    const fit = unitFit(u.answered_at ? { answered_at: u.answered_at, availability: u.windows } : { answered_at: null, availability: [] }, w);
                    const access = unitAccess(fit, u.entry_ok);
                    return (
                      <li key={u.id} className={FIT_TONE[fit]}>
                        {u.address ?? "Unit"}: {UNIT_FIT_LABEL[fit]}
                        {fit === "part"
                          ? ` (${(matchSupplierWindows([w], u.windows)[0]?.covered ?? []).map((c) => formatWindowClock(c.start_minute, c.end_minute)).join(", ")})`
                          : ""}
                        {fit !== "whole" && access === "entry_ok" ? " (OK to enter if out)" : ""}
                        {u.must_access ? " · must reach" : ""}
                      </li>
                    );
                  })}
                </ul>
                {(() => {
                  const plan = planVisit(planUnits, w);
                  return plan ? <PlanBlock plan={plan} workOrderId={workOrderId} booked={false} /> : null;
                })()}
                <form action={confirmAppointment} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="work_order_id" value={workOrderId} />
                  <input type="hidden" name="chosen_date" value={w.date} />
                  <input type="hidden" name="chosen_start" value={hhmm(w.start_minute)} />
                  <input type="hidden" name="chosen_end" value={hhmm(w.end_minute)} />
                  <button type="submit" className="text-xs font-semibold text-brand hover:underline">
                    The trade confirmed this window: book it
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Book, move or cancel */}
      <div className="rounded-lg border border-gray-100 p-2">
        <p className={labelCls}>{chosen ? "The trade moved the visit" : "The trade gave you a time"}</p>
        <form action={moveBuildingVisit} className="mt-1 flex flex-wrap items-end gap-2">
          <input type="hidden" name="work_order_id" value={workOrderId} />
          <div>
            <label className={labelCls}>Date</label>
            <input type="date" name="date" required defaultValue={chosen?.date ?? ""} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Entry window from</label>
            <input type="time" name="start" required defaultValue={hhmm(chosen?.start ?? null)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>To</label>
            <input type="time" name="end" required defaultValue={hhmm(chosen?.end ?? null)} className={inputCls} />
          </div>
          <button type="submit" className="text-xs font-semibold text-brand hover:underline">{chosen ? "Save the new time" : "Book it"}</button>
        </form>
        <p className="mt-1 text-xs text-gray-500">
          Use a wide entry window (e.g. 8:30 to 12:30) and put each unit&rsquo;s expected time above. Every unit gets a written notice; under 24 hours ahead it is only a heads-up, and a move outside the window asks each unit to say yes.
        </p>
        {chosen ? (
          <form action={cancelBuildingVisit} className="mt-2">
            <input type="hidden" name="work_order_id" value={workOrderId} />
            <button type="submit" className="text-xs font-medium text-red-700 hover:underline">The trade cancelled: tell every unit and ask their days again</button>
          </form>
        ) : null}
      </div>

      {/* S866: other jobs at the building, on the same trip */}
      {chosen && jobs && (jobs.folded.length > 0 || jobs.foldable.length > 0 || jobs.otherTrade > 0) ? (
        <div className="rounded-lg border border-gray-100 p-2 text-xs">
          <p className={labelCls}>Other jobs on this visit</p>
          {jobs.folded.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {jobs.folded.map((j) => (
                <li key={j.id} className={j.status === "ask" ? "text-amber-700" : "text-gray-700"}>
                  {j.title} ({j.where}){j.status ? `: ${FOLD_STATUS_LABEL[j.status]}` : ""}
                  <form action={unfoldJobFromVisit} className="inline">
                    <input type="hidden" name="work_order_id" value={workOrderId} />
                    <input type="hidden" name="job_id" value={j.id} />
                    <button type="submit" className="ml-2 text-gray-500 hover:underline">Take off this visit</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : null}
          {jobs.foldable.length > 0 ? (
            <>
              <p className="mt-2 text-gray-600">Open jobs at this building the same trade could do on this trip:</p>
              <ul className="mt-1 space-y-1">
                {jobs.foldable.map((j) => (
                  <li key={j.id}>
                    <form action={foldJobIntoVisit} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="work_order_id" value={workOrderId} />
                      <input type="hidden" name="job_id" value={j.id} />
                      <span className="text-gray-700">{j.title} ({j.where})</span>
                      {j.where === "building-wide" ? (
                        <label className="flex items-center gap-1 text-gray-600">
                          <input type="checkbox" name="enters_units" value="1" defaultChecked /> goes into the units
                        </label>
                      ) : null}
                      <button type="submit" className="font-semibold text-brand hover:underline">Add to this visit</button>
                    </form>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-gray-500">
                Each unit the job goes into gets a fresh notice that names it, or under 24 hours, a message saying it is done only if they are home or agree. The trade gets an updated email.
              </p>
            </>
          ) : null}
          {jobs.otherTrade > 0 ? (
            <p className="mt-1 text-gray-500">
              {jobs.otherTrade} other open job{jobs.otherTrade === 1 ? "" : "s"} at this building {jobs.otherTrade === 1 ? "has" : "have"} a different trade: book {jobs.otherTrade === 1 ? "it" : "them"} with that trade for the same morning if you want one trip for you.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* S865: heads-up relay on the visit day */}
      {isVisitDay ? (
        <div className="rounded-lg border border-gray-100 p-2">
          <p className={labelCls}>On the way</p>
          {askedHeadsUp.length > 0 ? (
            <form action={sendOnTheWay} className="mt-1 flex flex-wrap items-end gap-2">
              <input type="hidden" name="work_order_id" value={workOrderId} />
              <label className="block">
                <span className={labelCls}>About</span>
                <select name="minutes" defaultValue="20" className={inputCls}>
                  {HEADS_UP_MINUTES.map((m) => (
                    <option key={m} value={m}>{m} minutes away</option>
                  ))}
                </select>
              </label>
              <button type="submit" className="text-xs font-semibold text-brand hover:underline">
                The technician is on the way: tell the {askedHeadsUp.length === 1 ? "unit" : `${askedHeadsUp.length} units`} that asked
              </button>
            </form>
          ) : (
            <p className="mt-1 text-xs text-gray-500">No unit asked for a heads-up before the technician arrives.</p>
          )}
          {askedHeadsUp.length > 0 ? (
            <p className="mt-1 text-xs text-gray-500">
              Asked: {askedHeadsUp.map((u) => u.address ?? "Unit").join(", ")}. The trade can also press this on its job link. A text, not a notice.
            </p>
          ) : null}
          {lastHeadsUps.length > 0 ? (
            <ul className="mt-1 space-y-0.5 text-xs">
              {lastHeadsUps.map((n) => (
                <li key={`${n.unit_id}-${n.created_at}`} className={n.method === "none" ? "text-amber-700" : "text-gray-600"}>
                  {addr(n.unit_id)}: {HEADS_UP_METHOD[n.method] ?? n.method} ({clock(n.created_at)}{n.reason === "pressed by the trade" ? ", by the trade" : ""})
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* Notice log */}
      {latestByUnit.size > 0 ? (
        <div>
          <p className={labelCls}>Notices sent</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {[...latestByUnit.values()].map((n) => (
              <li key={`${n.unit_id}-${n.created_at}`} className={n.method === "print" ? "text-amber-700" : "text-gray-600"}>
                {addr(n.unit_id)}: {n.kind === "notice" ? "notice of entry" : n.kind === "info" ? "heads-up (not a valid notice)" : n.kind === "move_ask" ? "asked to OK a new time" : n.kind}
                {n.method === "print" ? ", print and post or hand it over" : ", emailed"} ({new Date(n.created_at).toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })})
              </li>
            ))}
          </ul>
          {toPrint.length > 0 ? (
            <a href={printHref} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs font-semibold text-brand hover:underline">
              Print the notices to post or hand over
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
