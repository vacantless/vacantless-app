import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { currentUserCan } from "@/lib/membership";
import { canUseCaptureEmailIn, canUseCaptureTextIn } from "@/lib/billing";
import { ingestAddressFromToken, DEFAULT_INGEST_DOMAIN } from "@/lib/email-ingest";
import { CopyTextButton } from "@/components/copy-text-button";
import { createDocumentDownloadUrls } from "@/lib/documents-server";
import {
  plateFieldsToQuery,
  appliancePrefillFromQuery,
  scanExpensePrefillFromQuery,
  type AssetDraft,
} from "@/lib/asset-capture";
import { addAppliance, logScanExpense } from "@/app/dashboard/properties/actions";
import {
  provisionIngestAddress,
  rotateIngestAddress,
  addIngestSender,
  removeIngestSender,
  resendIngestSenderConfirmation,
  discardCapture,
  attachCaptureToJob,
} from "./actions";
import {
  suggestJobsForInvoice,
  isInvoiceCandidate,
  costPlan,
  costPlanLine,
  costChoiceLabels,
  DOUBLE_COUNT_WARNING,
  type InvoiceJob,
} from "@/lib/work-order-invoice-match";
import { outcomeEntries } from "@/lib/visit-outcome";
import { torontoToday } from "@/lib/visit-outcome-server";

const APPLIANCE_TYPES = ["fridge", "stove", "dishwasher", "washer", "dryer", "microwave", "other"] as const;

export const dynamic = "force-dynamic";

// Capture Phase 3, Slice 2 — the "Captures" surface: provision the email-in
// address + manage the verified-sender allow-list (this page), and review
// inbound captures (the queue, Slice 2b).
//
// TIER-GATED (S368): email-in is Growth+. A Free org sees the feature LOCKED with
// an upsell (never hidden — feedback_feature_visibility_two_axes). The gate is
// also enforced in every action, so the lock isn't just cosmetic.
//
// Ships DARK: not linked in the nav yet; reachable by direct URL for QA. Nothing
// actually flows in until the provider + MX + INBOUND_WEBHOOK_SECRET are set
// (Slice 3 go-live).
export default async function CapturesPage(
  props: {
    searchParams?: Promise<Record<string, string | undefined>>;
  }
) {
  const searchParams = await props.searchParams;
  const sp = searchParams ?? {};
  const org = await getCurrentOrg();
  if (!org) {
    return (
      <div className="mx-auto max-w-3xl py-6">
        <p className="text-sm text-slate-400">Sign in with your landlord account to set up capture.</p>
      </div>
    );
  }

  // A2 (Codex 2026-06-29 audit): gate the PAGE on the capability BEFORE it reads
  // the private ingest address, the verified-sender list, the pending captures,
  // and mints 1-hour signed preview URLs. The provisioning/discard actions are
  // already capability-gated, but the page itself was only org + plan gated, so a
  // member with the direct URL but without manage_settings (e.g. showing_helper)
  // could read all of it. currentUserCan() is the non-redirecting check so we
  // render a forbidden panel instead of looping a redirect back to this page.
  if (!(await currentUserCan("manage_settings"))) {
    return (
      <div className="mx-auto max-w-3xl space-y-6 py-6">
        <Header />
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-5">
          <p className="text-sm text-slate-600">
            You don&rsquo;t have permission to manage capture settings. Ask an
            owner or admin on your team to set this up.
          </p>
        </div>
      </div>
    );
  }

  const emailAllowed = canUseCaptureEmailIn(org.plan);
  const textAllowed = canUseCaptureTextIn(org.plan);

  const supabase = createClient();
  const { data: addr } = await supabase
    .from("org_ingest_addresses")
    .select("token, created_at")
    .eq("organization_id", org.id)
    .eq("channel", "email")
    .eq("active", true)
    .maybeSingle();

  const { data: senderRows } = await supabase
    .from("org_ingest_senders")
    .select("id, address, verified_at, created_at")
    .eq("organization_id", org.id)
    .eq("channel", "email")
    .order("created_at", { ascending: true });
  const senders = senderRows ?? [];

  const domain = process.env.INGEST_EMAIL_DOMAIN || DEFAULT_INGEST_DOMAIN;
  const address = addr?.token ? ingestAddressFromToken(addr.token, domain) : null;

  // --- Review queue: unconfirmed inbound captures -------------------------
  const { data: captureRows } = await supabase
    .from("documents")
    .select("id, title, mime_type, storage_path, source, ingest_draft, created_at")
    .eq("organization_id", org.id)
    .in("source", ["ingest_email", "ingest_sms"])
    .not("pending_until", "is", null)
    .is("appliance_id", null)
    .is("expense_id", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(50);
  const captures = captureRows ?? [];

  // One batched signed-URL mint for the previews.
  const signedByPath = new Map<string, string>();
  if (captures.length > 0) {
    const paths = captures.map((c: { storage_path: string }) => c.storage_path).filter(Boolean);
    const signed = await createDocumentDownloadUrls(supabase, paths);
    if (signed.ok) for (const u of signed.urls) if (u.signedUrl) signedByPath.set(u.path, u.signedUrl);
  }

  // Properties for the "save to unit" picker.
  const { data: propRows } = await supabase
    .from("properties")
    .select("id, address")
    .eq("organization_id", org.id)
    .order("address", { ascending: true });
  const properties = (propRows ?? []) as Array<{ id: string; address: string }>;

  // S882c: open and recently closed repair jobs, so a receipt or invoice can be
  // filed on the job it belongs to (one cost, not a second expense). Read only
  // when something is waiting. Needs manage_work_orders to act, so no jobs are
  // read without it.
  const today = torontoToday();
  let invoiceJobs: InvoiceJob[] = [];
  if (captures.length > 0 && (await currentUserCan("manage_work_orders"))) {
    const { data: jobRows } = await supabase
      .from("work_orders")
      .select(
        "id, title, status, cost_cents, quote_cents, scheduled_for, completed_on, building_key, property:properties(address), trade:trade_contacts(name)",
      )
      .eq("organization_id", org.id)
      .in("status", ["open", "assigned", "in_progress", "completed"])
      .order("created_at", { ascending: false })
      .limit(300);
    const rows = ((jobRows ?? []) as unknown as Array<{
      id: string;
      title: string | null;
      status: string;
      cost_cents: number | null;
      quote_cents: number | null;
      scheduled_for: string | null;
      completed_on: string | null;
      building_key: string | null;
      property: { address: string | null } | { address: string | null }[] | null;
      trade: { name: string | null } | { name: string | null }[] | null;
    }>).filter((r) => isInvoiceCandidate({ status: r.status, completedOn: r.completed_on }, today));
    const ids = rows.map((r) => r.id);
    const offersByJob = new Map<string, { name: string | null; quote: number | null; day: string | null }[]>();
    const visitsByJob = new Map<string, string[]>();
    if (ids.length > 0) {
      const [{ data: offerRows }, { data: apptRows }] = await Promise.all([
        supabase
          .from("work_order_dispatches")
          .select("work_order_id, trade_name_snapshot, quote_cents, scheduled_for, dispatch_status")
          .eq("organization_id", org.id)
          .in("work_order_id", ids)
          .not("dispatch_status", "in", "(declined,cancelled)"),
        supabase.from("work_order_appointments").select("work_order_id, chosen_date, history").eq("organization_id", org.id).in("work_order_id", ids),
      ]);
      for (const o of (offerRows ?? []) as Array<{ work_order_id: string; trade_name_snapshot: string | null; quote_cents: number | null; scheduled_for: string | null }>) {
        offersByJob.set(o.work_order_id, [...(offersByJob.get(o.work_order_id) ?? []), { name: o.trade_name_snapshot, quote: o.quote_cents, day: o.scheduled_for }]);
      }
      for (const a of (apptRows ?? []) as Array<{ work_order_id: string; chosen_date: string | null; history: unknown }>) {
        visitsByJob.set(a.work_order_id, [...(a.chosen_date ? [a.chosen_date] : []), ...outcomeEntries(a.history).map((e) => e.visit_date)]);
      }
    }
    invoiceJobs = rows.map((r) => {
      const prop = Array.isArray(r.property) ? r.property[0] : r.property;
      const trade = Array.isArray(r.trade) ? r.trade[0] : r.trade;
      const offers = offersByJob.get(r.id) ?? [];
      return {
        id: r.id,
        title: r.title,
        status: r.status,
        where: prop?.address ?? (r.building_key ? "Whole building" : null),
        tradeNames: [trade?.name, ...offers.map((o) => o.name)],
        quoteCents: [r.quote_cents, ...offers.map((o) => o.quote)],
        costCents: r.cost_cents,
        visitDates: [r.scheduled_for, r.completed_on, ...offers.map((o) => o.day), ...(visitsByJob.get(r.id) ?? [])],
        completedOn: r.completed_on,
      };
    });
  }
  const invoiceJobById = new Map(invoiceJobs.map((j) => [j.id, j]));
  // A job picked from the list that already has a different cost comes back here to ask add or replace.
  const askDoc = sp.review === "job_has_cost" || sp.review === "job_cost_changed" ? (sp.doc ?? null) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-8 py-6">
      <Header />

      {flash(sp) && (
        <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">{flash(sp)}</p>
      )}

      {/* S881p: every plan gets the address for bank e-Transfer notices. */}
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5">
        <h2 className="text-sm font-semibold text-emerald-900">Rent that marks itself paid</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-emerald-900">
          <li>Generate your private address below.</li>
          <li>Add the email your bank&rsquo;s Interac e-Transfer notices arrive at, and confirm it.</li>
          <li>When a tenant pays, forward the bank&rsquo;s &ldquo;deposited&rdquo; email to your address.</li>
        </ol>
        <p className="mt-2 text-sm text-emerald-900">
          When the sender&rsquo;s name matches your tenant, the rent shows as paid on{" "}
          <Link href="/dashboard/rent/who-paid" className="font-medium underline">
            Who paid
          </Link>
          . Anything unclear waits for you.
        </p>
        {!emailAllowed && (
          <p className="mt-3 text-sm text-emerald-900">
            Your plan records rent this way for one lease. The Landlord plan records every lease, files receipts and
            appliance plates you forward, and adds rent by bank debit.{" "}
            <Link href="/dashboard/billing" className="font-medium underline">
              See plans
            </Link>
          </p>
        )}
      </div>

      {/* Address panel */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700">Your capture address</h2>
        {!address ? (
          <div className="rounded-lg border border-slate-200 p-4">
            <p className="text-sm text-slate-500">
              Generate a private address. Then forward a plate or receipt photo to
              it from a verified sender below and it&rsquo;ll appear in your review
              queue.
            </p>
            <form action={provisionIngestAddress} className="mt-3">
              <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800">
                Generate address
              </button>
            </form>
          </div>
        ) : (
          <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-slate-50 px-2 py-1 text-sm text-slate-800">{address}</code>
              <CopyTextButton value={address} />
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Forward photos here from a verified sender. Keep it private, if it
              ever leaks, rotate it. If a rental site account uses this address,
              change that account to the new one after you rotate.
            </p>
            <form action={rotateIngestAddress} className="mt-3">
              <button className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
                Rotate address
              </button>
            </form>
          </div>
        )}
      </section>

      {/* Allowed senders */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700">Allowed senders</h2>
        <p className="text-sm text-slate-500">
          Only mail from a confirmed address creates a capture. Anything else is
          held aside, not acted on. Add the email you&rsquo;ll forward from and
          we&rsquo;ll send it a one-time link to confirm it&rsquo;s yours.
        </p>

        <form action={addIngestSender} className="flex flex-wrap items-center gap-2">
          <input
            type="email"
            name="address"
            required
            placeholder="you@example.com"
            className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
          />
          <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800">
            Add sender
          </button>
        </form>

        {senders.length === 0 ? (
          <p className="text-sm text-slate-400">No senders yet. Add yours above.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {senders.map((s: { id: string; address: string; verified_at: string | null }) => (
              <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate text-sm text-slate-800">{s.address}</span>
                <div className="flex shrink-0 items-center gap-2">
                  {s.verified_at ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      Confirmed
                    </span>
                  ) : (
                    <>
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                        Pending confirmation
                      </span>
                      <form action={resendIngestSenderConfirmation}>
                        <input type="hidden" name="id" value={s.id} />
                        <button className="text-xs font-medium text-slate-500 hover:text-slate-800">
                          Resend
                        </button>
                      </form>
                    </>
                  )}
                  <form action={removeIngestSender}>
                    <input type="hidden" name="id" value={s.id} />
                    <button className="text-xs font-medium text-slate-400 hover:text-red-600">Remove</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Review queue */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700">
          Captures awaiting review{captures.length > 0 ? ` (${captures.length})` : ""}
        </h2>
        {captures.length === 0 ? (
          <p className="text-sm text-slate-400">
            Nothing waiting. Forwarded photos will appear here for you to file into
            a unit.
          </p>
        ) : (
          <ul className="space-y-3">
            {captures.map((c: {
              id: string;
              title: string;
              storage_path: string;
              ingest_draft: unknown;
            }) => {
              const raw = (c.ingest_draft ?? null) as AssetDraft | null;
              const draft = raw && (raw.kind === "plate" || raw.kind === "receipt") ? raw : null;
              const q = draft ? plateFieldsToQuery(draft) : {};
              const ap = draft ? appliancePrefillFromQuery(q) : null;
              const exp = draft ? scanExpensePrefillFromQuery(q) : null;
              const preview = signedByPath.get(c.storage_path) ?? null;
              const jobSuggestions = exp
                ? suggestJobsForInvoice({ merchant: exp.merchant, totalCents: exp.total_cents, date: exp.purchase_date }, invoiceJobs, today)
                : [];
              const strongJobMatch = jobSuggestions.some((sg) => sg.strong);
              const askJob = askDoc === c.id && sp.job ? (invoiceJobById.get(sp.job) ?? null) : null;
              const askPlan = askJob && exp ? costPlan(exp.total_cents, askJob.costCents) : null;
              return (
                <li key={c.id} className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">{c.title}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {ap
                          ? [ap.appliance_type, ap.make, ap.model].filter(Boolean).join(" · ") ||
                            "Couldn't read details. File it to a unit below."
                          : "Couldn't auto-read this one. File it to a unit below."}
                        {exp ? ` · $${(exp.total_cents / 100).toFixed(2)}` : ""}
                      </p>
                    </div>
                    {preview && (
                      <a
                        href={preview}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        View
                      </a>
                    )}
                  </div>

                  {/* Save as an appliance to a unit (reuses addAppliance + its promote) */}
                  <form action={addAppliance} className="mt-3 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="pending_doc_id" value={c.id} />
                    <input type="hidden" name="install_year" value={ap?.install_year ?? ""} />
                    <input type="hidden" name="warranty_months" value={ap?.warranty_months ?? ""} />
                    <input type="hidden" name="consumable_label" value={ap?.consumable_label ?? ""} />
                    <input
                      type="hidden"
                      name="consumable_interval_months"
                      value={ap?.consumable_interval_months ?? ""}
                    />
                    <label className="text-xs text-slate-500">
                      Unit
                      <select
                        name="property_id"
                        required
                        defaultValue=""
                        className="mt-0.5 block rounded-md border border-slate-300 px-2 py-1 text-sm"
                      >
                        <option value="" disabled>
                          Choose a unit…
                        </option>
                        {properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.address}
                          </option>
                        ))}
                      </select>
                    </label>
                    <select
                      name="appliance_type"
                      defaultValue={ap?.appliance_type ?? "other"}
                      aria-label="Appliance type"
                      className="rounded-md border border-slate-300 px-2 py-1 text-sm"
                    >
                      {APPLIANCE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <input
                      name="make"
                      defaultValue={ap?.make ?? ""}
                      placeholder="Make"
                      aria-label="Appliance make"
                      className="w-24 rounded-md border border-slate-300 px-2 py-1 text-sm"
                    />
                    <input
                      name="model"
                      defaultValue={ap?.model ?? ""}
                      placeholder="Model"
                      aria-label="Appliance model"
                      className="w-28 rounded-md border border-slate-300 px-2 py-1 text-sm"
                    />
                    <input
                      name="serial"
                      defaultValue={ap?.serial ?? ""}
                      placeholder="Serial"
                      aria-label="Appliance serial number"
                      className="w-28 rounded-md border border-slate-300 px-2 py-1 text-sm"
                    />
                    <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800">
                      Save to unit
                    </button>
                  </form>

                  {/* S882c: a receipt or invoice that looks like a repair job is offered that job first. */}
                  {jobSuggestions.length > 0 && (
                    <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-xs font-semibold text-emerald-900">This looks like the bill for a repair</p>
                      <ul className="mt-2 space-y-2">
                        {jobSuggestions.map((sg) => {
                          const job = invoiceJobById.get(sg.jobId);
                          if (!job) return null;
                          return (
                            <li key={sg.jobId} className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 text-xs text-emerald-900">
                                <p className="font-medium">
                                  {job.title || "Repair"}
                                  {job.where ? `, ${job.where}` : ""}
                                </p>
                                <p>{sg.reasons.join(". ")}.</p>
                                <p>{costPlanLine(sg.cost)}</p>
                              </div>
                              {sg.cost.kind === "choose" ? (
                                <div className="flex flex-wrap gap-2">
                                  {(["add", "replace"] as const).map((choice) => (
                                    <form key={choice} action={attachCaptureToJob}>
                                      <input type="hidden" name="doc_id" value={c.id} />
                                      <input type="hidden" name="work_order_id" value={sg.jobId} />
                                      <input type="hidden" name="cost_choice" value={choice} />
                                      <input type="hidden" name="shown_cost_cents" value={sg.cost.kind === "choose" ? sg.cost.wasCents : ""} />
                                      <button className="rounded-md border border-emerald-700 bg-white px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100">
                                        {sg.cost.kind === "choose" ? costChoiceLabels(sg.cost)[choice] : ""}
                                      </button>
                                    </form>
                                  ))}
                                </div>
                              ) : (
                                <form action={attachCaptureToJob}>
                                  <input type="hidden" name="doc_id" value={c.id} />
                                  <input type="hidden" name="work_order_id" value={sg.jobId} />
                                  <button className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800">
                                    File on this job
                                  </button>
                                </form>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      <p className="mt-2 text-xs text-emerald-900">
                        Filing on a job makes no separate expense. If you file it here, do not also log it below.
                      </p>
                    </div>
                  )}
                  {/* The job picked below already has a different cost: the landlord chooses. */}
                  {askDoc === c.id && askJob && askPlan && askPlan.kind === "choose" && (
                    <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      <p className="font-medium">
                        {askJob.title || "Repair"}
                        {askJob.where ? `, ${askJob.where}` : ""}
                      </p>
                      <p>
                        {sp.review === "job_cost_changed" ? "The job's cost changed since this page loaded. " : ""}
                        {costPlanLine(askPlan)} Choose one.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(["add", "replace"] as const).map((choice) => (
                          <form key={choice} action={attachCaptureToJob}>
                            <input type="hidden" name="doc_id" value={c.id} />
                            <input type="hidden" name="work_order_id" value={askJob.id} />
                            <input type="hidden" name="cost_choice" value={choice} />
                            <input type="hidden" name="shown_cost_cents" value={askPlan.wasCents} />
                            <button className="rounded-md border border-amber-700 bg-white px-3 py-1.5 text-sm font-medium text-amber-900 hover:bg-amber-100">
                              {costChoiceLabels(askPlan)[choice]}
                            </button>
                          </form>
                        ))}
                      </div>
                    </div>
                  )}
                  {exp && invoiceJobs.length > 0 && (
                    <form action={attachCaptureToJob} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="doc_id" value={c.id} />
                      <label className="text-xs text-slate-500">
                        {jobSuggestions.length > 0 ? "Or file it on another repair job" : "File it on a repair job"}
                        <select
                          name="work_order_id"
                          required
                          defaultValue=""
                          className="mt-0.5 ml-2 inline-block max-w-xs rounded-md border border-slate-300 px-2 py-1 text-sm"
                        >
                          <option value="" disabled>
                            Choose a job…
                          </option>
                          {invoiceJobs.map((j) => (
                            <option key={j.id} value={j.id}>
                              {(j.title || "Repair") + (j.where ? `, ${j.where}` : "")}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                        File on job
                      </button>
                    </form>
                  )}

                  {/* If a receipt total was read, also offer logging it as an expense */}
                  {exp && strongJobMatch && (
                    <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">{DOUBLE_COUNT_WARNING}</p>
                  )}
                  {exp && (
                    <form action={logScanExpense} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="pending_doc_id" value={c.id} />
                      <input type="hidden" name="merchant" value={exp.merchant ?? ""} />
                      <input type="hidden" name="incurred_on" value={exp.purchase_date ?? ""} />
                      <input type="hidden" name="amount" value={(exp.total_cents / 100).toFixed(2)} />
                      <input type="hidden" name="category" value="maintenance" />
                      <label className="text-xs text-slate-500">
                        Or log as a ${(exp.total_cents / 100).toFixed(2)} expense on unit
                        <select
                          name="property_id"
                          required
                          defaultValue=""
                          className="mt-0.5 ml-2 inline-block rounded-md border border-slate-300 px-2 py-1 text-sm"
                        >
                          <option value="" disabled>
                            Choose a unit…
                          </option>
                          {properties.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.address}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                        Log expense
                      </button>
                    </form>
                  )}

                  <form action={discardCapture} className="mt-2">
                    <input type="hidden" name="doc_id" value={c.id} />
                    <button className="text-xs font-medium text-slate-400 hover:text-red-600">
                      Discard
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </section>

    </div>
  );
}

function Header() {
  return (
    <header className="space-y-1">
      <h1 className="text-xl font-semibold text-slate-900">Captures</h1>
      <p className="text-sm text-slate-500">
        Forward an appliance plate or a store receipt photo to your private
        address and Vacantless reads it and files it into the right unit.
      </p>
    </header>
  );
}

function flash(sp: Record<string, string | undefined>): string | null {
  if (sp.provisioned === "1") return "Address generated. Forward photos to it from a verified sender.";
  if (sp.provisioned === "already") return "You already have an active address.";
  if (sp.rotated === "1") return "Address rotated. Use the new one from now on.";
  if (sp.sender === "pending") return "We emailed that address a one-time link. It can forward captures once it's confirmed.";
  if (sp.sender === "resent") return "Confirmation link resent.";
  if (sp.sender === "already") return "That address is already confirmed.";
  if (sp.sender === "throttled") return "Just sent a link to that address - give it a minute before resending.";
  if (sp.sender === "removed") return "Sender removed.";
  if (sp.sender === "invalid") return "That doesn't look like a valid email address.";
  if (sp.sender === "error") return "Sorry, that didn't work. Please try again.";
  if (sp.review === "discarded") return "Capture discarded.";
  if (sp.review === "job_filed") return "Filed on the job. Check the job's cost there.";
  if (sp.review === "job_has_cost") return "That job already has a cost. Choose add or replace below. Not filed yet.";
  if (sp.review === "job_cost_changed") return "The job's cost changed. Look again and choose. Not filed yet.";
  if (sp.review === "job_filed_doc") return "Filed on the job. No amount was read, so the cost did not change.";
  if (sp.review === "job_filed_no_cost") return "Filed on the job, but the cost did not save. Enter it on the job.";
  if (sp.review === "job_gone") return "That job is closed or gone. Pick another job.";
  if (sp.review === "gone") return "That capture was already filed or removed.";
  if (sp.review === "error") return "Sorry, that didn't work. Please try again.";
  if (sp.error === "provision" || sp.error === "rotate") return "Sorry, that didn't work. Please try again.";
  if (sp.locked === "1") return "Email-in capture comes with Landlord and up.";
  if (sp.forbidden === "1") return "You don't have permission to manage capture settings.";
  return null;
}
