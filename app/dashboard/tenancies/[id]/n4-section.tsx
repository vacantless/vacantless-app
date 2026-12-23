import { prepareN4, recordN4Service, fileN4ToVault, voidN4 } from "../n4-actions";
import { buildN4NoticeSnapshot, n4DraftChange, n4SnapshotBlocker, rebuildN4Draft } from "@/lib/n4-snapshot";
import { loadN4SectionData, paymentsThrough, receivedAfter, receivedThrough } from "@/lib/n4-notices-server";
import { n4RentHistory } from "@/lib/n4";
import { torontoDayOf } from "@/lib/toronto-month";
import { N4_TEMPLATE_VERSION } from "@/lib/n4-official-pdf";
import { formatMoneyCents, type PaymentRow } from "@/lib/payments";
import { formatLongDate } from "@/lib/n1-render";

// Operator "Prepare N4" surface — Slice C of the N-form library
// (N-FORM-LIBRARY-DESIGN-2026-07-12.md). PREPARE-FIRST: the operator reviews the
// derived arrears + termination date, prepares an immutable notice, downloads the
// official Board-approved Form N4, serves the tenant THEMSELVES, then records the
// service and (optionally) files the served copy to the vault. No serve-on-behalf.
// Server component: every form posts to a server action (../n4-actions); the
// preview is derived here from the same pure libs the action freezes into the
// snapshot, so what the operator sees is what gets prepared.

export type N4NoticeView = {
  id: string;
  status: string;
  service_token: string;
  total_owing_cents: number | null;
  termination_date: string | null;
  created_at: string;
  filed_document_id: string | null;
};

const INPUT_CLS =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const LABEL_CLS = "block text-xs font-medium text-gray-600 mb-1";
const BTN_PRIMARY =
  "inline-flex items-center rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white hover:opacity-90";
const BTN_SECONDARY =
  "inline-flex items-center rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50";

const STATUS_META: Record<string, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "bg-gray-100 text-gray-700" },
  served: { label: "Served", cls: "bg-amber-100 text-amber-800" },
  filed: { label: "Filed", cls: "bg-green-100 text-green-800" },
  void: { label: "Void", cls: "bg-red-100 text-red-700" },
};

const MSG_META: Record<string, { cls: string; text: string }> = {
  prepared: { cls: "bg-green-50 text-green-800 border-green-200", text: "N4 prepared. Download the official form to serve it, then record how you served it." },
  served: { cls: "bg-green-50 text-green-800 border-green-200", text: "Service recorded. The tenant can now view the notice." },
  filed: { cls: "bg-green-50 text-green-800 border-green-200", text: "Filed the served N4 to the document vault." },
  voided: { cls: "bg-gray-50 text-gray-700 border-gray-200", text: "Notice voided." },
  no_arrears: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Nothing is owing as of that day." },
  unresolved_credits: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Some payments aren't assigned to a rental period. Assign them under Rent first, so the N4 can't overstate arrears." },
  not_reconciling: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "The arrears table doesn't reconcile. Review the rent ledger before preparing an N4." },
  overstated: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That override is higher than the arrears the ledger supports. An override can only LOWER the total (to settle a disputed period), never raise it, an overstated N4 is void." },
  notready: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "An N4 needs an active tenancy with a rent and start date." },
  notdraft: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That notice was already served." },
  notserved: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Record service before filing the notice to the vault." },
  tooearly: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That day leaves the tenant fewer than 7 days to pay. Void this notice and prepare a new N4." },
  tooearly14: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That day leaves the tenant fewer than 14 days to pay. Before September 21, 2026 the rule was 14 days. Void this notice and prepare a new N4." },
  rentnotdue: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "On that day some rent on this notice was not late yet. Void this notice and prepare a new N4 dated the day you gave it." },
  notfirst: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "The N4 here handles rent due on the 1st of each month only, for now. Tick the box if that is your rent. If not, use the Board's own form." },
  rent_unknown: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "The rent changed, and Vacantless does not know the rent before that day. Enter the earlier rent in the form below." },
  rent_mismatch: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "The rent on file does not match the rent history, so no amount can be worked out. Use the Board's own form for now." },
  paidsince: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "The tenant has paid since this was prepared. Prepare a new notice." },
  ledgerchanged: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Less is owing now than this notice says, because the rent record changed. Prepare a new notice." },
  noledger: { cls: "bg-red-50 text-red-700 border-red-200", text: "Vacantless could not read the rent record just now, so nothing was changed. Try again." },
  pastdate: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "The notice date can't be in the past. Use today or a later day." },
  beforeprepared: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That day is before this notice was prepared. Pick the day you handed it over." },
  badearlier: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Enter the earlier rent as an amount, for example 1950." },
  earliertoohigh: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That is more than the first rent on record. If the rent went down, use the Board's own form." },
  endtoosoon: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "That end date is too soon. Leave it blank for the earliest date, or pick a later one." },
  badday: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Pick the day you handed the notice over. It can't be after today." },
  oldform: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "This notice is on the Board's earlier N4. A notice given on or after September 21, 2026 must use the current form. Void it and prepare a new one." },
  oldcopy: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "This notice is on the Board's earlier N4, so Vacantless can't fill it again. Add the copy you served under Documents." },
  badmethod: { cls: "bg-amber-50 text-amber-800 border-amber-200", text: "Pick how the notice was served." },
  forbidden: { cls: "bg-red-50 text-red-700 border-red-200", text: "You don't have permission to prepare notices." },
  error: { cls: "bg-red-50 text-red-700 border-red-200", text: "Something went wrong. Please try again." },
  failed: { cls: "bg-red-50 text-red-700 border-red-200", text: "Could not file the notice to the vault." },
};

export async function TenancyN4Section({
  tenancyId,
  active,
  rentCents,
  startDate,
  address,
  tenantNames,
  landlordName,
  landlordPhone,
  payments,
  notices,
  appUrl,
  today,
  msg,
}: {
  tenancyId: string;
  active: boolean;
  rentCents: number | null;
  startDate: string | null;
  address: string | null;
  tenantNames: string[];
  landlordName: string;
  landlordPhone: string | null;
  payments: PaymentRow[];
  notices: N4NoticeView[];
  appUrl: string;
  today: string;
  msg?: string;
}) {
  const canPrepare = active && rentCents != null && !!startDate;

  // S884k: each notice's frozen snapshot and the rent history, read for the
  // tenancy's own account. With no rent record read, nothing is previewed.
  const { ledger, facts } = await loadN4SectionData(tenancyId);

  // Live preview from the SAME pure libs the action freezes — no override.
  let preview: {
    computedOwingCents: number;
    conservativeOwingCents: number;
    terminationDateISO: string;
    rows: { fromISO: string; toISO: string; chargedCents: number; paidCents: number; owingCents: number }[];
    blocker: ReturnType<typeof n4SnapshotBlocker>;
    hadUnresolvedCredits: boolean;
    unassignedPaidCents: number;
    outOfWindowPaidCents: number;
  } | null = null;

  if (canPrepare && ledger) {
    const snap = buildN4NoticeSnapshot({
      landlordName,
      landlordPhone,
      rentalUnitAddress: address,
      tenantNames,
      rentCents: rentCents as number,
      startDateISO: startDate as string,
      noticeDateISO: today,
      payments: ledger.datedPayments,
      rentOn: ledger.history.rentOn,
      rentHistoryMismatch: ledger.history.mismatch,
      formVersion: N4_TEMPLATE_VERSION,
      capturedAtIso: new Date().toISOString(),
    });
    preview = {
      computedOwingCents: snap.computedOwingCents,
      conservativeOwingCents: snap.conservativeOwingCents,
      terminationDateISO: snap.terminationDateISO,
      rows: snap.arrearsRows,
      blocker: n4SnapshotBlocker(snap),
      hadUnresolvedCredits: snap.hadUnresolvedCredits,
      unassignedPaidCents: snap.unassignedPaidCents,
      outOfWindowPaidCents: snap.outOfWindowPaidCents,
    };
  }

  // S884k: no headline total unless the amount can be worked out. A "$0.00"
  // beside "rent unknown" would read as nothing owing.
  const amountKnown = !!preview && preview.blocker !== "rent_unknown" && preview.blocker !== "rent_mismatch";
  // S884k: money dated after today is not counted. Say so: a mistyped year lands here.
  const datedAfterToday = ledger ? receivedAfter(ledger.datedPayments, today) : 0;
  const AFTER_TODAY_LINE = datedAfterToday > 0 ? `${formatMoneyCents(datedAfterToday)} dated after today is not counted. Check the date.` : null;

  const banner = msg ? MSG_META[msg] : null;
  const openNotices = notices.filter((n) => n.status !== "void");
  const voidNotices = notices.filter((n) => n.status === "void");

  return (
    <div className="space-y-5">
      {banner && (
        <div className={`rounded-lg border px-3 py-2 text-sm ${banner.cls}`}>{banner.text}</div>
      )}

      <p className="text-sm text-gray-600">
        Prepare an Ontario <strong>Form N4</strong> (Notice to End a Tenancy Early for Non-payment
        of Rent) from this tenancy&apos;s rent ledger. Vacantless fills the official Board-approved form
        for you to review and <strong>serve yourself</strong>. It does not serve the tenant on your
        behalf. An N4 that overstates arrears or gives too little notice is void, so review every
        figure.
      </p>

      <p className="text-xs text-gray-500">
        For a notice given on or after September 21, 2026, the pay-by date can be 7 days after
        the day you give it. That day itself is not counted. Notices given before then needed 14
        days for monthly rent. After the pay-by date you can apply to the Board. Only the Board
        can order a tenant to leave. Vacantless fills the Board&apos;s current N4, dated 2026/09.
        Notices given on or after September 21, 2026 must use this form.
      </p>

      <p className="text-xs text-gray-500">
        You can give an N4 from the day after rent was due. Rent due on the day you give the
        notice is not late yet. It is left off.
      </p>

      <p className="text-xs text-gray-500">
        Vacantless records <strong>in-person</strong> service only. Mail and courier change the
        day the notice counts as given, so for now hand it over yourself.
      </p>

      {/* Arrears preview + prepare form */}
      {!canPrepare ? (
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-3 text-sm text-gray-600">
          An N4 is available once the tenancy is active with a rent and start date set.
        </div>
      ) : (
        <div className="rounded-xl border border-gray-200 p-4">
          <div className="mb-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            {amountKnown && (
              <div>
                <div className="text-xs uppercase tracking-wide text-gray-500">Total owing (default)</div>
                <div className="text-2xl font-bold text-gray-900">
                  {formatMoneyCents(preview?.conservativeOwingCents ?? 0)}
                </div>
              </div>
            )}
            {preview && preview.computedOwingCents !== preview.conservativeOwingCents && (
              <div className="text-xs text-gray-500">
                Itemized (upper bound): {formatMoneyCents(preview.computedOwingCents)}
              </div>
            )}
            {preview && (
              <div>
                <div className="text-xs uppercase tracking-wide text-gray-500">Pay-by / termination</div>
                <div className="text-sm font-medium text-gray-900">
                  {formatLongDate(preview.terminationDateISO) ?? "-"}{" "}
                  <span className="text-gray-400">(as of a notice served today)</span>
                </div>
              </div>
            )}
          </div>

          {amountKnown && preview && preview.rows.length > 0 && (
            <table className="mb-3 w-full border-collapse text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="border-b border-gray-200 py-1 pr-2">Rental period</th>
                  <th className="border-b border-gray-200 py-1 pr-2 text-right">Charged</th>
                  <th className="border-b border-gray-200 py-1 pr-2 text-right">Paid</th>
                  <th className="border-b border-gray-200 py-1 text-right">Owing</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r, i) => (
                  <tr key={i} className="text-gray-800">
                    <td className="border-b border-gray-100 py-1 pr-2">
                      {formatLongDate(r.fromISO)} – {formatLongDate(r.toISO)}
                    </td>
                    <td className="border-b border-gray-100 py-1 pr-2 text-right tabular-nums">{formatMoneyCents(r.chargedCents)}</td>
                    <td className="border-b border-gray-100 py-1 pr-2 text-right tabular-nums">{formatMoneyCents(r.paidCents)}</td>
                    <td className="border-b border-gray-100 py-1 text-right tabular-nums">{formatMoneyCents(r.owingCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {preview?.blocker === "unresolved_credits" && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {formatMoneyCents(preview.unassignedPaidCents + preview.outOfWindowPaidCents)} of payments
              aren&apos;t assigned to a rental period in the window. Assign them under{" "}
              <a href="#rent" className="font-medium underline">Rent</a> so the N4 can&apos;t overstate arrears, then re-check here.
            </div>
          )}
          {!ledger && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Vacantless could not read the rent record just now, so no amount is shown. Reload the page.
            </div>
          )}
          {AFTER_TODAY_LINE && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{AFTER_TODAY_LINE}</div>
          )}
          {preview?.blocker === "rent_unknown" && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              The rent changed on {formatLongDate(ledger?.history.unknownBeforeISO ?? null) ?? "a recorded day"}, and
              Vacantless does not know the rent before that day. Enter the earlier rent below.
            </div>
          )}
          {preview?.blocker === "rent_mismatch" && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {MSG_META.rent_mismatch.text}
            </div>
          )}
          {preview?.blocker === "no_arrears" && (
            <div className="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-600">
              Nothing is owing as of today, so there is nothing to serve.
            </div>
          )}

          <form action={prepareN4} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="tenancy_id" value={tenancyId} />
            <div>
              <label className={LABEL_CLS}>Notice (service) date</label>
              <input type="date" name="notice_date" defaultValue={today} min={today} className={INPUT_CLS} />
            </div>
            <div>
              <label className={LABEL_CLS}>Override total owing (optional)</label>
              <input
                name="override_owing"
                inputMode="decimal"
                placeholder="e.g. 2400.00"
                className={INPUT_CLS}
              />
            </div>
            {ledger?.history.unknownBeforeISO && !ledger.history.mismatch && (
              <div>
                <label className={LABEL_CLS} htmlFor="n4-earlier-rent">
                  Rent before {formatLongDate(ledger.history.unknownBeforeISO)}
                </label>
                <input id="n4-earlier-rent" name="earlier_rent" inputMode="decimal" placeholder="e.g. 1950.00" className={INPUT_CLS} />
                <p className="mt-1 text-xs text-gray-500">
                  If the rent changed more than once before then, enter the lowest rent.
                </p>
              </div>
            )}
            <div>
              <label className={LABEL_CLS} htmlFor="n4-later-date">Later end date (optional)</label>
              <input
                id="n4-later-date"
                type="date"
                name="later_date"
                min={preview?.terminationDateISO}
                className={INPUT_CLS}
              />
            </div>
            <label className="flex min-h-[44px] items-start gap-2 text-sm text-gray-800 sm:col-span-2 lg:col-span-4">
              <input type="checkbox" name="rent_due_first" value="yes" required className="mt-1 h-5 w-5" />
              <span>
                Rent is due on the 1st of each month.
                <span className="block text-xs text-gray-500">
                  The N4 here handles that rent only, for now. For weekly rent, or rent due on
                  another day, use the{" "}
                  <a href="https://tribunalsontario.ca/ltb/forms/" target="_blank" rel="noopener noreferrer" className="underline">
                    Board&apos;s own form
                  </a>
                  .
                </span>
              </span>
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                className={BTN_PRIMARY}
                disabled={!ledger || preview?.blocker === "rent_mismatch" || preview?.blocker === "no_arrears"}
              >
                Prepare N4
              </button>
            </div>
          </form>
          <p className="mt-2 text-xs text-gray-400">
            The default uses the tenant-protective figure. An override can only LOWER the total (to
            settle a disputed period). A total above the ledger arrears is rejected. Preparing freezes
            an immutable copy of these figures.
          </p>
          <p className="mt-2 text-xs text-gray-500">
            How the amount is worked out: the rent for every month that fell due before the notice
            date, each at the rent in force that month, less all money received by that date. The
            money goes to the oldest month first, whatever month it was recorded for.
          </p>
          <p className="mt-2 text-xs text-gray-500">
            Leave the later end date blank to use the earliest date the law allows. You may give
            the tenant more time. You may not give less.
          </p>
        </div>
      )}

      {/* Prepared / served notices */}
      {openNotices.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-gray-900">Prepared notices</h4>
          {openNotices.map((n) => {
            const meta = STATUS_META[n.status] ?? STATUS_META.draft;
            const served = n.status === "served" || n.status === "filed";
            const pdfUrl = `/dashboard/tenancies/${tenancyId}/n4/official?notice=${n.id}`;
            const tenantUrl = `${appUrl}/notice/${n.service_token}`;
            const fact = facts[n.id];
            // S884k: a notice prepared on the Board's earlier form is never filled again.
            const earlierForm = fact ? !fact.onCurrentForm : false;
            // The server refuses a PDF it cannot stand behind. Show a button only
            // when this page read the notice and knows the server will fill it.
            const canFill = !!fact && fact.onCurrentForm;
            // S884k: is less owing today than this draft says? Counted the same
            // way, with all money received to date (post-dated payments left out).
            let change: ReturnType<typeof n4DraftChange> = null;
            if (n.status === "draft" && fact && ledger && ledger.rentCents != null && ledger.startDateISO) {
              const h = n4RentHistory({ ...ledger.rentFacts, earlierRentCents: fact.snapshot.earlierRentCents ?? null });
              const frozenDay = torontoDayOf(fact.snapshot.capturedAtIso) ?? fact.snapshot.noticeDateISO;
              change = n4DraftChange(
                fact.snapshot,
                rebuildN4Draft(fact.snapshot, {
                  rentCents: ledger.rentCents,
                  startDateISO: ledger.startDateISO,
                  payments: paymentsThrough(ledger.datedPayments, today),
                  rentOn: h.rentOn,
                  rentHistoryMismatch: h.mismatch,
                }),
                receivedThrough(ledger.datedPayments, frozenDay),
              );
            }
            const needsDueDay = n.status === "draft" && !!fact && fact.snapshot.rentDueOnFirstConfirmed !== true;
            return (
              <div key={n.id} className="rounded-lg border border-gray-200 p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${meta.cls}`}>{meta.label}</span>
                  <span className="text-sm font-medium text-gray-900">{formatMoneyCents(n.total_owing_cents)}</span>
                  <span className="text-xs text-gray-500">
                    pay-by {formatLongDate(n.termination_date) ?? "-"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canFill && (
                    <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className={BTN_SECONDARY}>
                      Download official N4 (PDF)
                    </a>
                  )}

                  {n.status === "draft" && (
                    <form action={recordN4Service} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="tenancy_id" value={tenancyId} />
                      <input type="hidden" name="notice_id" value={n.id} />
                      <input type="hidden" name="method" value="hand" />
                      <label className="flex items-center gap-2 text-xs text-gray-600">
                        Day you handed it over
                        <input
                          type="date"
                          name="handed_date"
                          defaultValue={today}
                          max={today}
                          required
                          className="min-h-[44px] rounded-lg border border-gray-300 px-2 py-1 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs text-gray-600">
                        Did the tenant pay that same day?
                        <select
                          name="same_day_payment"
                          defaultValue="before"
                          className="min-h-[44px] rounded-lg border border-gray-300 px-2 py-1 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                        >
                          <option value="before">No, or they paid before I handed it over</option>
                          <option value="after">Yes, only after I handed it over</option>
                        </select>
                      </label>
                      {needsDueDay && (
                        <label className="flex min-h-[44px] items-center gap-2 text-xs text-gray-800">
                          <input type="checkbox" name="rent_due_first" value="yes" required className="h-5 w-5" />
                          Rent is due on the 1st of each month.
                        </label>
                      )}
                      <button type="submit" className={BTN_PRIMARY}>Record service</button>
                    </form>
                  )}

                  {served && (
                    <a href={tenantUrl} target="_blank" rel="noopener noreferrer" className={BTN_SECONDARY}>
                      View tenant page
                    </a>
                  )}

                  {n.status === "served" && !n.filed_document_id && canFill && (
                    <form action={fileN4ToVault}>
                      <input type="hidden" name="tenancy_id" value={tenancyId} />
                      <input type="hidden" name="notice_id" value={n.id} />
                      <button type="submit" className={BTN_SECONDARY}>File to vault</button>
                    </form>
                  )}
                  {n.filed_document_id && (
                    <span className="text-xs text-green-700">Filed to vault ✓</span>
                  )}

                  <form action={voidN4} className="ml-auto">
                    <input type="hidden" name="tenancy_id" value={tenancyId} />
                    <input type="hidden" name="notice_id" value={n.id} />
                    <button type="submit" className="text-xs text-gray-400 hover:text-red-600">Void</button>
                  </form>
                </div>
                {!fact && (
                  <p className="mt-2 text-xs text-red-700">
                    Vacantless could not read this notice just now, so there is no download. Reload the page.
                  </p>
                )}
                {change && (
                  <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {change === "paid"
                      ? "The rent record shows money that is not counted on this notice. If the tenant paid before you handed this over, prepare a new one. If you already handed it over, record that day."
                      : "Less is owing now than this notice says, because the rent record changed. Prepare a new one."}
                  </p>
                )}
                {n.status === "draft" && (
                  <p className="mt-2 text-xs text-gray-600">
                    If the tenant pays anything before you hand this over, prepare a new one.
                  </p>
                )}
                {n.status === "draft" && AFTER_TODAY_LINE && (
                  <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{AFTER_TODAY_LINE}</p>
                )}
                {n.status === "draft" && fact?.handOverByISO && (
                  <p className="mt-2 text-xs text-gray-600">
                    Hand it over by {formatLongDate(fact.handOverByISO)} for this end date to stand.
                    {fact.noticeDateISO ? ` It is dated ${formatLongDate(fact.noticeDateISO)}.` : ""}
                  </p>
                )}
                {n.status === "draft" && (
                  <p className="mt-1 text-xs text-gray-500">
                    Vacantless checks the day you enter but does not keep it. Write it on your
                    Certificate of Service.
                  </p>
                )}
                {earlierForm && (
                  <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    This notice was prepared on the Board&apos;s earlier N4. Vacantless does not fill it
                    again on the newer form, so there is no download here. If you handed it over
                    before September 21, 2026, record that day.{" "}
                    <a href="#documents" className="font-medium underline">
                      Add the copy you served under Documents
                    </a>
                    . If you never served it, void it and prepare a new one.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {voidNotices.length > 0 && (
        <p className="text-xs text-gray-400">{voidNotices.length} voided notice{voidNotices.length > 1 ? "s" : ""} hidden.</p>
      )}
    </div>
  );
}
