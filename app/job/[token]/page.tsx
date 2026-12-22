import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createIncidentMediaDownloadUrls } from "@/lib/incident-media-server";
import { accessibleBrand, brandGradientCss, DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import { workOrderCategoryLabel, workOrderPriorityLabel } from "@/lib/work-orders";
import {
  dispatchStatusLabel,
  tradeStatusHeadline,
  formatDispatchQuote,
  formatDispatchDate,
} from "@/lib/work-order-dispatch";
import type { DispatchMessage } from "@/lib/dispatch-messages";
import { JobForm } from "./job-form";
import { JobMessages } from "./job-messages";
import { tradeOnTheWay, tradeRecordOutcome } from "./actions";
import { loadTradeOutcomeView, torontoToday, type TradeOutcomeView } from "@/lib/visit-outcome-server";
import { MAX_OUTCOME_NOTE_LEN } from "@/lib/visit-outcome";
import { tradeHeadsUpState } from "@/lib/visit-heads-up-server";
import { HEADS_UP_MINUTES } from "@/lib/entry-notice";

const ON_WAY_TEXT: Record<string, string> = {
  sent: "Done. The units that asked were told you are on the way.",
  recent: "They were already told in the last 15 minutes.",
  not_today: "This works on the day of the visit only.",
  none_asked: "No unit asked for a heads-up.",
  not_booked: "The visit is not booked yet.",
  not_found: "This link can't send that. Please call the landlord.",
  failed: "That didn't go through. Please call the landlord.",
};

const OUTCOME_TEXT: Record<string, { ok: boolean; text: string }> = {
  saved_done: { ok: true, text: "Thanks. The landlord was told the work is done." },
  saved_not_finished: { ok: true, text: "Thanks. The landlord was told and will confirm the return visit." },
  outcome: { ok: false, text: "Please choose how the visit went." },
  part_date: { ok: false, text: "The part date must be today or later." },
  not_booked: { ok: false, text: "This visit is not booked right now. Please call the landlord." },
  closed: { ok: false, text: "This job is already closed." },
  not_found: { ok: false, text: "This link can't send that. Please call the landlord." },
  failed: { ok: false, text: "That didn't go through. Please try again or call the landlord." },
  save_failed: { ok: false, text: "That didn't go through. Please try again or call the landlord." },
};

export const dynamic = "force-dynamic";

// Public TRADE job surface (Option B incident-dispatch, Slice 5 — the guardrail
// amendment). The dispatch's `trade_access_token` is the trade's only handle: no
// account, the same magic-link pattern as /sign and /report. Brand-themed like
// the other public pages. The trade can accept / decline / quote / propose a date
// — every action goes through a SECURITY DEFINER RPC that re-derives the dispatch
// from the token. No money moves here: a quote is a recorded number, paid
// directly by the owner off-platform.

type Context =
  | {
      expired: true;
      org_name: string;
      brand_color: string | null;
      brand_color_secondary: string | null;
      logo_url: string | null;
    }
  | {
      expired: false;
      token: string;
      dispatch_status: string;
      trade_name: string | null;
      operator_note: string | null;
      decline_reason: string | null;
      quote_cents: number | null;
      quote_note: string | null;
      proposed_date: string | null;
      scheduled_for: string | null;
      job_title: string;
      job_description: string | null;
      job_category: string;
      job_priority: string;
      job_photos: { path: string }[] | null;
      messages: DispatchMessage[] | null;
      property_address: string | null;
      org_name: string;
      brand_color: string | null;
      brand_color_secondary: string | null;
      logo_url: string | null;
    };

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-gray-100 py-2 text-sm last:border-0">
      <span className="text-gray-500">{label}</span>
      <span className="text-right font-medium text-gray-900">{value}</span>
    </div>
  );
}

export default async function TradeJobPage(
  props: {
    params: Promise<{ token: string }>;
    searchParams?: Promise<{ onway?: string; outcome?: string }>;
  }
) {
  const params = await props.params;
  const onway = (await props.searchParams)?.onway ?? null;
  const outcomeCode = (await props.searchParams)?.outcome ?? null;
  const supabase = createClient();
  const { data } = await supabase.rpc("get_dispatch_context", {
    p_token: params.token,
  });
  if (!data) notFound();
  const c = data as Context;

  const brand = accessibleBrand(c.brand_color || DEFAULT_BRAND_COLOR);
  const brandBg = brandGradientCss(c.brand_color, c.brand_color_secondary);

  const Header = (
    <header className="relative text-white shadow-md" style={{ background: brandBg }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/25" />
      <div className="mx-auto max-w-2xl px-6 py-5">
        {c.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.logo_url} alt={c.org_name} className="h-8" />
        ) : (
          <p className="text-lg font-bold">{c.org_name}</p>
        )}
      </div>
    </header>
  );

  if (c.expired) {
    return (
      <div className="min-h-screen bg-gray-50" style={{ ["--brand-color" as string]: brand }}>
        {Header}
        <main className="mx-auto max-w-2xl px-6 py-10">
          <div className="rounded-xl border border-gray-200 bg-white p-6 text-center shadow-sm">
            <h1 className="text-xl font-bold text-gray-900">This job link has expired.</h1>
            <p className="mt-2 text-sm text-gray-600">
              Please contact {c.org_name} for an up-to-date link.
            </p>
          </div>
        </main>
      </div>
    );
  }

  // S863 (0354): how the building works, re-derived from the token in the
  // database. Best-effort: an error (or a deploy before 0354) shows nothing.
  let buildingNotes: { label: string; body: string }[] = [];
  try {
    const { data: notesData } = await supabase.rpc("get_building_notes_for_dispatch", { p_token: params.token });
    if (Array.isArray(notesData)) buildingNotes = notesData as { label: string; body: string }[];
  } catch {
    buildingNotes = [];
  }

  const isTerminal =
    c.dispatch_status === "completed" ||
    c.dispatch_status === "declined" ||
    c.dispatch_status === "cancelled";

  // S865: "On my way" for a booked building visit (best-effort; hidden on error).
  let headsUp: { asked: number; today: boolean } | null = null;
  if (!isTerminal) {
    try {
      const adminForHeadsUp = createAdminClient();
      if (adminForHeadsUp) headsUp = await tradeHeadsUpState(adminForHeadsUp, params.token);
    } catch {
      headsUp = null;
    }
  }

  // S882c: earlier visits on this job, and whether the trade can say how the
  // booked visit went. Read with the service client from the token alone;
  // only what a trade may see comes back (best-effort; hidden on error).
  let visitView: TradeOutcomeView | null = null;
  if (!isTerminal) {
    try {
      const adminForOutcome = createAdminClient();
      if (adminForOutcome) visitView = await loadTradeOutcomeView(adminForOutcome, params.token, torontoToday());
    } catch {
      visitView = null;
    }
  }
  const outcomeNote = outcomeCode ? (OUTCOME_TEXT[outcomeCode] ?? null) : null;

  // The tenant's photos of the problem (if the job came from an incident report).
  // Mint short-lived signed URLs from the PRIVATE incident-media bucket: the trade
  // is account-less, so we sign with the service-role admin client. This is safe
  // because get_dispatch_context already re-derived these paths from the token and
  // returned ONLY this job's photos — we sign exactly what the RPC authorized, and
  // never read paths off the request (feedback_anon_rpc_revalidate_server_side).
  // Best-effort: a signing failure just hides the gallery, never breaks the page.
  const photoUrls: string[] = [];
  if (c.job_photos && c.job_photos.length > 0) {
    const admin = createAdminClient();
    if (admin) {
      const signed = await createIncidentMediaDownloadUrls(
        admin,
        c.job_photos.map((p) => p.path),
      );
      if (signed.ok) {
        for (const u of signed.urls) if (u.signedUrl) photoUrls.push(u.signedUrl);
      }
    }
  }

  return (
    <div
      className="min-h-screen bg-gray-50"
      style={{
        ["--brand-color" as string]: brand,
        ["--brand-gradient" as string]: brandBg,
      }}
    >
      {Header}

      <main className="mx-auto max-w-2xl px-6 py-10">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
          {dispatchStatusLabel(c.dispatch_status)}
        </div>
        <h1 className="text-2xl font-bold text-gray-900">{c.job_title}</h1>
        <p className="mt-1 text-sm text-gray-600">{tradeStatusHeadline(c.dispatch_status)}</p>

        {/* Job detail card */}
        <div className="mt-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <Detail label="Type" value={workOrderCategoryLabel(c.job_category)} />
          <Detail label="Priority" value={workOrderPriorityLabel(c.job_priority)} />
          {c.property_address ? <Detail label="Location" value={c.property_address} /> : null}
          {c.scheduled_for ? (
            <Detail label="Scheduled" value={formatDispatchDate(c.scheduled_for)} />
          ) : c.proposed_date ? (
            <Detail label="Proposed date" value={formatDispatchDate(c.proposed_date)} />
          ) : null}
          {c.quote_cents != null ? (
            <Detail label="Your quote" value={formatDispatchQuote(c.quote_cents)} />
          ) : null}
          {c.job_description ? (
            <div className="mt-3 border-t border-gray-100 pt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Details</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-gray-800">{c.job_description}</p>
            </div>
          ) : null}
          {photoUrls.length > 0 ? (
            <div className="mt-3 border-t border-gray-100 pt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Photos
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {photoUrls.map((url, i) => (
                  <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={url}
                      alt={`Job photo ${i + 1}`}
                      className="h-28 w-full rounded-lg border border-gray-200 object-cover"
                    />
                  </a>
                ))}
              </div>
            </div>
          ) : null}
          {c.operator_note ? (
            <div className="mt-3 border-t border-gray-100 pt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Note from {c.org_name}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-gray-800">{c.operator_note}</p>
            </div>
          ) : null}
        </div>

        {buildingNotes.length > 0 && !isTerminal ? (
          <div className="mt-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">How the building works</p>
            <ul className="mt-2 space-y-1.5 text-sm text-gray-800">
              {buildingNotes.map((n, i) => (
                <li key={i}>
                  <span className="font-semibold">{n.label}:</span>{" "}
                  <span className="whitespace-pre-line">{n.body}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {headsUp ? (
          <div id="on-the-way" className="mt-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">On your way?</p>
            {onway && ON_WAY_TEXT[onway] ? (
              <p className={`mt-2 text-sm ${onway === "sent" ? "text-green-700" : "text-amber-700"}`}>{ON_WAY_TEXT[onway]}</p>
            ) : null}
            {headsUp.today ? (
              <form action={tradeOnTheWay} className="mt-2 flex flex-wrap items-end gap-3">
                <input type="hidden" name="token" value={c.token} />
                <select name="minutes" defaultValue="20" className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
                  {HEADS_UP_MINUTES.map((m) => (
                    <option key={m} value={m}>About {m} minutes away</option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-lg px-4 py-2 text-sm font-semibold text-white"
                  style={{ background: brandBg }}
                >
                  Tell the {headsUp.asked === 1 ? "unit" : `${headsUp.asked} units`} that asked
                </button>
              </form>
            ) : (
              <p className="mt-2 text-sm text-gray-600">
                On the day of the visit, press this when you leave and the {headsUp.asked === 1 ? "unit that asked" : `${headsUp.asked} units that asked`} will get a text.
              </p>
            )}
          </div>
        ) : null}

        {/* Terminal states: a closing line, no actions. */}
        {isTerminal ? (
          <div className="mt-6 rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600 shadow-sm">
            {c.dispatch_status === "declined" && c.decline_reason ? (
              <p>You declined this job: &ldquo;{c.decline_reason}&rdquo;</p>
            ) : c.dispatch_status === "completed" ? (
              <p>Thanks — {c.org_name} marked this job complete.</p>
            ) : c.dispatch_status === "cancelled" ? (
              <p>{c.org_name} cancelled this job. No action is needed.</p>
            ) : (
              <p>No further action is needed.</p>
            )}
          </div>
        ) : c.dispatch_status === "scheduled" ? (
          <>
            {visitView?.saidDone ? (
              <div className="mt-6 rounded-xl border border-green-200 bg-green-50 p-5 text-sm text-green-800 shadow-sm">
                You told {c.org_name} the work is done. They will confirm and close the job.
              </div>
            ) : c.scheduled_for ? (
              <div className="mt-6 rounded-xl border border-green-200 bg-green-50 p-5 text-sm text-green-800 shadow-sm">
                You&apos;re booked for {formatDispatchDate(c.scheduled_for)}. {c.org_name} will see you then.
              </div>
            ) : (
              <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 shadow-sm">
                A new visit is needed. {c.org_name} will confirm the date with you.
              </div>
            )}
            {visitView && visitView.carry.length > 0 ? (
              <div className="mt-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Earlier visits on this job</p>
                <ul className="mt-2 space-y-1.5 text-sm text-gray-800">
                  {visitView.carry.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {visitView?.canReport || outcomeNote ? (
              <div id="outcome" className="mt-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">How did the visit go?</p>
                {outcomeNote ? (
                  <p className={`mt-2 text-sm ${outcomeNote.ok ? "text-green-700" : "text-amber-700"}`}>{outcomeNote.text}</p>
                ) : null}
                {visitView?.canReport ? (
                  <form action={tradeRecordOutcome} className="mt-3 space-y-3">
                    <input type="hidden" name="token" value={c.token} />
                    <div className="space-y-2 text-sm text-gray-800">
                      <label className="flex items-center gap-2">
                        <input type="radio" name="outcome" value="done" required /> The work is done
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="radio" name="outcome" value="not_finished" /> I came but it is not finished
                      </label>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600">What is left to do</label>
                      <textarea name="note" rows={2} maxLength={MAX_OUTCOME_NOTE_LEN} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600">Waiting on a part? When do you expect it</label>
                      <input type="date" name="part_due_on" className="mt-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                    </div>
                    <button type="submit" className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: brandBg }}>
                      Send to {c.org_name}
                    </button>
                  </form>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <JobForm
            token={c.token}
            status={c.dispatch_status}
            brandBg={brandBg}
            existingQuote={c.quote_cents}
            existingNote={c.quote_note}
            existingProposedDate={c.proposed_date}
          />
        )}

        {/* S329: ask-a-question thread. Visible in every non-expired state — a
            trade can ask BEFORE accepting; the thread stays read-only once the
            job is terminal. */}
        <JobMessages
          token={c.token}
          status={c.dispatch_status}
          orgName={c.org_name}
          brandBg={brandBg}
          messages={c.messages ?? []}
        />
      </main>
    </div>
  );
}
