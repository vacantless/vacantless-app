import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isRepairReminderEnabled, type NotificationSettingRow } from "@/lib/notifications";
import { canUseRepairSms } from "@/lib/billing";
import {
  PageHeader,
  Card,
  StatCard,
  StatusChip,
  EmptyState,
  SectionHeading,
  PRIMARY_ACTION_CLASS,
  SECONDARY_ACTION_CLASS,
  type ChipTone,
} from "@/components/ui";
import { Icons } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import {
  WORK_ORDER_CATEGORIES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  workOrderStatusLabel,
  workOrderCategoryLabel,
  workOrderPriorityLabel,
  workOrderStatusTone,
  workOrderPriorityTone,
  nextStatuses,
  isActiveStatus,
  effectiveBuildingKey,
  formatMoneyCents,
  formatExpectedWindow,
  workOrderErrorMessage,
} from "@/lib/work-orders";
import {
  publicListingView,
  rankListings,
  directoryErrorMessage,
  type DirectoryListing,
} from "@/lib/directory";
import { splitAddressUnit } from "@/lib/address-unit";
import { getCurrentOrg } from "@/lib/org";
import {
  isFeatureEnabledForOrg,
  loadOrganizationFeatureFlags,
} from "@/lib/feature-entitlements";
import {
  incidentCategoryLabel,
  incidentReportStatusLabel,
  workOrderTitleFromReport,
  isMessageCategory,
  repeatReportLine,
  REPEAT_WINDOW_DAYS,
} from "@/lib/incident-reports";
import {
  dispatchStatusLabel,
  dispatchStatusTone,
  isActiveDispatchStatus,
  formatDispatchDate,
  dispatchErrorMessage,
} from "@/lib/work-order-dispatch";
import { createIncidentMediaDownloadUrls } from "@/lib/incident-media-server";
import {
  createDocumentDownloadUrls,
  listDocumentsForWorkOrdersById,
} from "@/lib/documents-server";
import { formatBytes } from "@/lib/documents";
import {
  normalizeWindows,
  sortWindows,
  windowKey,
  matchSupplierWindows,
  matchStatusLabel,
  matchStatusTone,
  formatWindowClock,
  formatIsoDateShort,
  tenantScheduleLinkPath,
  isTenantScheduleLinkExpired,
  type DayWindow as RsDayWindow,
  type Interval as RsInterval,
} from "@/lib/repair-scheduling";
import {
  operatorSenderLabel,
  awaitsOperatorReply,
  type DispatchMessage,
} from "@/lib/dispatch-messages";
import {
  createWorkOrder,
  updateWorkOrder,
  setWorkOrderStatus,
  deleteWorkOrder,
  approveIncidentReport,
  declineIncidentReport,
  createTradeContact,
  updateTradeContact,
  archiveTradeContact,
  promoteTradeToDirectory,
  unlistDirectoryTrade,
  addDirectoryTradeToRolodex,
  dispatchWorkOrderToTrade,
  sendToStandin,
  approveDispatchSchedule,
  completeDispatch,
  cancelDispatch,
  acknowledgeDispatchTerms,
  replyToDispatchQuestion,
  uploadWorkOrderPhoto,
  deleteWorkOrderPhoto,
  uploadWorkOrderReceipt,
  addAppointmentWindow,
  removeAppointmentWindow,
  fillSupplierWindowsFromRules,
  rememberSupplierWindows,
  confirmAppointment,
  clearAppointment,
  provisionTenantLink,
  emailTenantLink,
  updateEmergencyPhone,
  updateEmergencyCalls,
  updateEmergencyBackupPhone,
  rateTradeOnJob,
} from "./actions";
import { unitWindows } from "@/lib/visit-units";
import { BuildingVisitPanel, type VisitUnitView, type NoticeLogView, type VisitJobsView } from "./building-visit-panel";
import { foldCandidates, type FoldStatus } from "@/lib/visit-fold";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { coverageForJob, coverageLine } from "@/lib/building-book";
import { bookToday as bookTodayFor, loadBuildingNotes, loadCoveragePlans } from "@/lib/building-book-server";
import { OUTCOME_FLASH, OUTCOME_ERROR, calledOffLine } from "@/lib/visit-outcome";
import { VisitOutcomePanel } from "./visit-outcome-panel";
import { factsForUnit, loadFactsFor } from "@/lib/property-facts-server";
import { WhatWeKnow } from "@/components/what-we-know";
import { emergencyLabel, emergencyTextTarget } from "@/lib/tenant-emergency";
import { normalizePhoneE164 } from "@/lib/sms";
import {
  STAR_VALUES,
  canRateWorkOrder,
  ratingLine,
  yourRatingLine,
} from "@/lib/trade-ratings";
import { requestNow } from "@/lib/request-time";
import { standinReason, standinLine } from "@/lib/standin";
import { isoDateInTz } from "@/lib/entry-notice";

// Public app origin for the tenant pick-your-times link (matches lib/email.ts).
const APP_ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com";

export const dynamic = "force-dynamic";

// ============================================================================
// Maintenance — work-order module Slice 2 (S305). The keystone surface of the
// self-managed-owner wedge: the owner logs a maintenance issue, assigns it to
// one of THEIR OWN trades, tracks it through a status lifecycle, and records
// the cost (which feeds the future financial-statement export). We never
// dispatch a trade or move money.
//
// Server component, native server-action forms — no client state. Filters are
// query params (server-side .eq). Status changes go through setWorkOrderStatus
// which validates the lifecycle (lib/work-orders).
// ============================================================================

type WorkOrderRow = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  priority: string;
  status: string;
  cost_cents: number | null;
  after_hours?: boolean | null;
  quote_cents: number | null;
  expected_start: string | null;
  expected_finish: string | null;
  reported_on: string | null;
  scheduled_for: string | null;
  completed_on: string | null;
  property_id: string | null;
  building_key: string | null;
  tenancy_id: string | null;
  trade_contact_id: string | null;
  visit_appointment_id?: string | null;
  visit_fold_status?: string | null;
  visit_enters_units?: boolean | null;
  property: { address: string } | null;
  trade: { name: string; trade_type: string | null } | null;
};

type WorkOrderReceiptView = {
  id: string;
  title: string;
  size_bytes: number;
  created_at: string;
  signedUrl: string | null;
};

type TradeRow = {
  id: string;
  name: string;
  trade_type: string | null;
  phone: string | null;
  email: string | null;
  note: string | null;
  archived: boolean;
  directory_opt_in: boolean;
  city: string | null;
  supplier_window_rules?: unknown;
  may_enter_alone?: boolean;
  standin_trade_contact_id?: string | null;
};


// A per-work-order repair-scheduling record (S386, migration 0095): both sides'
// window sets + the confirmed appointment.
type ApptRow = {
  id: string;
  work_order_id: string;
  supplier_windows: unknown;
  tenant_availability: unknown;
  chosen_date: string | null;
  chosen_start_minute: number | null;
  chosen_end_minute: number | null;
  status: string;
  tenant_access_token: string | null;
  token_expires_at: string | null;
  history?: unknown;
};

// A directory_trades row as read from the DB (before PII minimization). Carries
// the write-scoping fields the public view type omits.
type DirectoryRow = DirectoryListing & {
  listed: boolean;
  archived: boolean;
  contributed_by_org: string | null;
  source_trade_contact_id: string | null;
};

// An open tenant incident report awaiting triage (Option B Slice 3). Joined to
// the unit address + the tenancy's primary tenant for context.
type IncidentReportRow = {
  id: string;
  category: string;
  description: string;
  reporter_name: string | null;
  reporter_contact: string | null;
  status: string;
  submitted_at: string;
  /** S776 (0281): set when the tenant marked it an emergency. */
  emergency_kind: string | null;
  /** S881m: for "What we know about this unit". */
  property_id?: string | null;
  property: { address: string } | null;
  tenancy: { id: string; tenants: { name: string | null; is_primary: boolean }[] } | null;
};

type IncidentMediaRow = {
  id: string;
  incident_report_id: string;
  storage_path: string;
  mime_type: string;
  kind: string;
};

// A trade dispatch on a work order (Option B Slice 5). One active per work order
// (guaranteed by the partial-unique index in 0065).
type DispatchRow = {
  id: string;
  work_order_id: string;
  dispatch_status: string;
  trade_name_snapshot: string;
  quote_cents: number | null;
  quote_note: string | null;
  proposed_date: string | null;
  scheduled_for: string | null;
  decline_reason: string | null;
};

type PropertyRef = { id: string; address: string; building_key: string | null };
type TenancyRef = { id: string; label: string };
type BuildingOption = { key: string; label: string };

// The expense-scope control (migration 0057): a cost is for one specific unit,
// the whole building (a shared cost), or nothing unit-specific.
const SCOPE_OPTIONS = [
  { value: "unit", label: "A specific unit" },
  { value: "building", label: "The whole building" },
  { value: "none", label: "Not unit-specific" },
] as const;

// Map the lib's tone vocabulary onto the shared StatusChip ChipTone set.
function chipTone(tone: string): ChipTone {
  switch (tone) {
    case "green":
      return "success";
    case "blue":
      return "info";
    case "amber":
      return "warn";
    case "red":
      return "danger";
    default:
      return "neutral";
  }
}

const WO_SUCCESS: Record<string, string> = {
  created: "Repair added.",
  saved: "Repair updated.",
  status: "Repair status updated.",
  deleted: "Repair deleted.",
  rated: "Rating saved. Thanks: it helps other landlords near you.",
  photo_added: "Photo added to the repair.",
  photo_removed: "Photo removed.",
  receipt_added: "Receipt filed to the repair and property vault.",
};
const TRADE_SUCCESS: Record<string, string> = {
  created: "Trade contact added.",
  saved: "Trade contact updated.",
  archived: "Trade contact archived.",
  restored: "Trade contact restored.",
};
const DIR_SUCCESS: Record<string, string> = {
  listed: "Trade listed in the network. Other landlords nearby can now find them.",
  unlisted: "Trade removed from the network.",
  added: "Added to your trades. You contact and pay them directly.",
};
// Benign, non-error outcomes (informational, not a red banner).
const DIR_INFO: Record<string, string> = {
  already_added: "You already have this trade in your rolodex.",
  own: "That's your own listing - it's already in your trades.",
};
// Incident-report triage (Slice 3) outcomes.
const REPORT_SUCCESS: Record<string, string> = {
  approved: "Report approved as a repair. Assign a trade and cost below.",
  declined: "Report declined.",
  handled: "Marked handled.",
  emergency_phone: "Emergency phone saved.",
  emergency_calls_on: "Calls to your texting number now ring your emergency phone.",
  emergency_calls_off: "Calls to your texting number now hear that it takes texts only.",
  emergency_backup: "Backup phone saved.",
};
const REPORT_INFO: Record<string, string> = {
  notopen: "That report was already handled by you or a teammate.",
};
const REPORT_ERROR: Record<string, string> = {
  forbidden: "You don't have permission to triage tenant reports.",
  notfound: "That report could not be found.",
  locked: "Tenant issue reporting comes with Landlord and up. Upgrade to turn it on.",
  failed: "Something went wrong handling that report. Please try again.",
  message: "That one is a message, not a repair. Mark it handled instead.",
};
// In-app trade dispatch (Slice 5) outcomes. Success codes show a green banner;
// every other code maps through dispatchErrorMessage to a red banner.
const DISP_SUCCESS: Record<string, string> = {
  dispatched: "Job dispatched. We emailed the trade a link to accept and quote.",
  approved: "Quote approved and the job is scheduled.",
  completed: "Dispatch marked complete.",
  cancelled: "Dispatch cancelled.",
  terms_accepted: "Trade dispatch enabled. You can now send jobs to your trades.",
  replied: "Reply sent to the trade.",
};

// Repair-scheduling (S386) outcomes. Success/info codes -> neutral banner; the
// rest -> a short error line (SCHED_ERROR, with a generic fallback).
const SCHED_SUCCESS: Record<string, string> = {
  added: "Window added.",
  removed: "Window removed.",
  filled: "Filled the supplier's offered windows from their saved times. Edit as needed.",
  remembered: "Saved these windows as this supplier's default.",
  confirmed: "Visit confirmed. The date is on the repair.",
  cleared: "Cleared the confirmed visit.",
  link_ready: "Tenant scheduling link ready. Email it to the tenant below, or copy it.",
  link_emailed: "Emailed the tenant their link to pick times.",
  confirmed_told: "Visit confirmed and the tenant was emailed the time.",
  units_emailed: "Emailed each unit that hasn't answered its own link to pick times.",
  visit_booked: "Booked. Every unit was emailed its written notice of entry, and the trade got one email with the units and access.",
  visit_booked_print: "Booked. Units with email consent were emailed their notice; print the others below and post or hand them over.",
  visit_booked_not_notice: "Booked, but it is under 24 hours away or outside 8 am to 8 pm: units got a heads-up, not a valid notice. Go in only where the tenant is home or agrees, or in an emergency.",
  visit_moved_inside: "Moved inside the window already noticed. Every unit was told.",
  visit_moved_ask: "Moved to under 24 hours away: every unit was asked to say yes. A unit that doesn't say yes is entry only if home.",
  visit_cancelled: "Cancelled. Every unit was told and asked for its days again.",
  visit_same: "That is already the booked time.",
  visit_units_saved: "Units saved.",
  visit_plan_used: "Expected times set from the plan. Notices already sent keep their times.",
  fold_notice: "Added to the visit. The unit got a fresh notice that names it, and the trade got an updated email.",
  fold_ask: "Added to the visit. Less than 24 hours away, so the unit was told it is done only if they are home or agree. The trade got an updated email.",
  fold_common: "Added to the visit (common areas, no unit notice). The trade got an updated email.",
  fold_no_tenant: "Added to the visit. That unit has no tenant, so no notice was needed. The trade got an updated email.",
  fold_removed: "Taken off the visit. The trade got an updated email.",
  fold_invalid: "That job cannot go on this visit: it must be open, at this building, and have no trade or the same trade.",
  visit_nothing: "There is no booked visit to cancel.",
  headsup_sent: "Sent. Every unit that asked for a heads-up was texted (or emailed where no phone could be texted).",
  headsup_sent_some_none: "Sent, but at least one unit that asked has no phone or email on file: call or knock.",
};
const SCHED_ERROR: Record<string, string> = {
  date: "Enter a valid date.",
  range: "Enter valid times.",
  order: "The start time must be before the end time.",
  bad_side: "Something went wrong adding that window.",
  no_trade: "Assign a trade to this job first.",
  no_rules: "This supplier has no saved times yet.",
  no_dates: "Add the tenant's availability first, then fill the supplier's windows.",
  no_windows: "Add the supplier's offered windows first.",
  notfound: "That repair could not be found.",
  no_tenant_email: "This job has no tenant with an email on file. Copy the link and send it yourself.",
  email_failed: "The email didn't go through. Copy the link and send it yourself.",
  not_building: "That works on a building-wide job only.",
  no_units: "No rented unit in this building has a current tenancy in Vacantless, so there is nobody to ask.",
  no_unit_email: "No unit left to ask has a tenant email on file (or every unit has answered).",
  forbidden: "You don't have permission to manage repairs.",
  save_failed: "Couldn't save. Please try again.",
  headsup_not_booked: "Book the visit first.",
  headsup_not_today: "The heads-up works on the day of the visit only.",
  headsup_none_asked: "No unit asked for a heads-up.",
  headsup_recent: "A heads-up went in the last 15 minutes, so this one was not sent (no double texts).",
};

function fmtDate(d: string | null): string {
  if (!d) return "-";
  // d is a plain "YYYY-MM-DD" date string; render without timezone drift.
  const [y, m, day] = d.split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !day) return d;
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// A timestamptz (incident report submitted_at) -> short local datetime.
function fmtDateTime(ts: string | null): string {
  if (!ts) return "-";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return ts;
  return d.toLocaleString("en-CA", { timeZone: DEFAULT_TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const STATUS_FILTERS = ["all", "active", ...WORK_ORDER_STATUSES] as const;

// minutes-of-day → "HH:MM" for an <input type="time"> defaultValue.
function toTimeInput(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

// --- Repair-scheduling section (S386, Slice 2) ------------------------------
// One per work order. Holds the supplier's offered arrival windows + the
// tenant's availability, shows where they line up (matchSupplierWindows), and
// lets the operator confirm one slot. The tenant self-serve pick-your-times link
// is Slice 3; here the operator enters the tenant's availability directly.
function SchedulingBlock({
  workOrderId,
  appt,
  isBuildingJob = false,
  visitUnits = [],
  visitNotices = [],
  visitJobs,
  todayIso = "",
  assignedTradeId,
  assignedTradeName,
  assignedTradeHasRules,
  inputCls,
  labelCls,
}: {
  workOrderId: string;
  appt: ApptRow | undefined;
  isBuildingJob?: boolean;
  visitUnits?: VisitUnitView[];
  visitNotices?: NoticeLogView[];
  visitJobs?: VisitJobsView;
  todayIso?: string;
  assignedTradeId: string | null;
  assignedTradeName: string | null;
  assignedTradeHasRules: boolean;
  inputCls: string;
  labelCls: string;
}) {
  const supplier = normalizeWindows(
    Array.isArray(appt?.supplier_windows) ? (appt!.supplier_windows as RsDayWindow[]) : [],
  );
  const tenant = normalizeWindows(
    Array.isArray(appt?.tenant_availability) ? (appt!.tenant_availability as RsDayWindow[]) : [],
  );
  const sortedSupplier = sortWindows(supplier);
  const sortedTenant = sortWindows(tenant);
  const matches = matchSupplierWindows(supplier, tenant);
  const hasChosen =
    !!appt?.chosen_date && appt.chosen_start_minute != null && appt.chosen_end_minute != null;
  const tenantToken = appt?.tenant_access_token ?? null;
  const tenantLinkExpired = isTenantScheduleLinkExpired(appt?.token_expires_at ?? null);
  const tenantLink = tenantToken ? `${APP_ORIGIN}${tenantScheduleLinkPath(tenantToken)}` : null;
  // S793: a confirmed visit starts folded; the summary line carries the date.
  const startOpen = !hasChosen && (supplier.length > 0 || tenant.length > 0 || !!tenantToken || visitUnits.length > 0);

  const windowRow = (w: RsDayWindow, side: "supplier" | "tenant") => (
    <li key={windowKey(w)} className="flex items-center justify-between gap-2 text-xs">
      <span>
        <span className="font-medium">{formatIsoDateShort(w.date)}</span>{" "}
        {formatWindowClock(w.start_minute, w.end_minute)}
        {w.label ? <span className="text-gray-500"> · {w.label}</span> : null}
      </span>
      <form action={removeAppointmentWindow}>
        <input type="hidden" name="work_order_id" value={workOrderId} />
        <input type="hidden" name="side" value={side} />
        <input type="hidden" name="window_key" value={windowKey(w)} />
        <button type="submit" className="text-gray-400 hover:text-red-600" aria-label="Remove">
          ✕
        </button>
      </form>
    </li>
  );

  const addForm = (side: "supplier" | "tenant") => (
    <form action={addAppointmentWindow} className="mt-1 flex flex-wrap items-end gap-2">
      <input type="hidden" name="work_order_id" value={workOrderId} />
      <input type="hidden" name="side" value={side} />
      <div>
        <label className={labelCls}>Date</label>
        <input type="date" name="date" required className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>From</label>
        <input type="time" name="start" required className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>To</label>
        <input type="time" name="end" required className={inputCls} />
      </div>
      {side === "supplier" && (
        <div className="min-w-[7rem]">
          <label className={labelCls}>Label (optional)</label>
          <input name="label" placeholder="e.g. Morning" className={inputCls} />
        </div>
      )}
      <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="Adding…">
        Add
      </SubmitButton>
    </form>
  );

  const gapText = (gaps: RsInterval[]) =>
    gaps.map((g) => formatWindowClock(g.start_minute, g.end_minute)).join(", ");

  return (
    <div id={`sched-${workOrderId}`} className="mt-4 border-t border-gray-100 pt-4">
      <details open={startOpen}>
        <summary className="cursor-pointer text-sm font-semibold text-gray-800">
          Schedule the visit
          {hasChosen ? (
            <span className="ml-2 text-xs font-normal text-green-700">
              · confirmed for {fmtDate(appt!.chosen_date)},{" "}
              {formatWindowClock(appt!.chosen_start_minute!, appt!.chosen_end_minute!)}
            </span>
          ) : null}
        </summary>

        <div className="mt-3 space-y-4">
          {hasChosen && !isBuildingJob && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-green-50 p-2 text-xs">
              <span>
                <span className="font-medium text-green-800">Confirmed visit:</span>{" "}
                {fmtDate(appt!.chosen_date)} ·{" "}
                {formatWindowClock(appt!.chosen_start_minute!, appt!.chosen_end_minute!)}
              </span>
              <form action={clearAppointment}>
                <input type="hidden" name="work_order_id" value={workOrderId} />
                <button type="submit" className="font-medium text-gray-500 hover:text-red-600">
                  Clear
                </button>
              </form>
            </div>
          )}

          {isBuildingJob ? (
            <BuildingVisitPanel
              workOrderId={workOrderId}
              units={visitUnits}
              supplier={supplier}
              chosen={hasChosen ? { date: appt!.chosen_date as string, start: appt!.chosen_start_minute as number, end: appt!.chosen_end_minute as number } : null}
              notices={visitNotices}
              jobs={visitJobs}
              printHref={`/dashboard/maintenance/notices/${appt?.id ?? ""}`}
              todayIso={todayIso}
              inputCls={inputCls}
              labelCls={labelCls}
            />
          ) : (
          <>
          {/* Tenant availability */}
          <div>
            <p className={labelCls}>Tenant availability</p>
            {sortedTenant.length > 0 ? (
              <ul className="mt-1 space-y-1">{sortedTenant.map((w) => windowRow(w, "tenant"))}</ul>
            ) : (
              <p className="mt-1 text-xs text-gray-500">
                Add the times the tenant is free, or send them a link to pick their own.
              </p>
            )}
            {addForm("tenant")}

            {/* Self-serve tenant pick-your-times link */}
            <div className="mt-2">
              {tenantLink && !tenantLinkExpired ? (
                <div className="rounded-lg bg-gray-50 p-2">
                  <p className="text-xs font-medium text-gray-600">Tenant pick-your-times link</p>
                  <input
                    readOnly
                    value={tenantLink}
                    aria-label="Tenant scheduling link"
                    className="mt-1 w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700"
                  />
                  <div className="mt-1 flex flex-wrap items-center gap-3">
                    <a href={tenantLink} target="_blank" rel="noreferrer" className="text-xs font-medium text-brand hover:underline">
                      Open
                    </a>
                    <form action={emailTenantLink}>
                      <input type="hidden" name="work_order_id" value={workOrderId} />
                      <button type="submit" className="text-xs font-semibold text-brand hover:underline">
                        Email it to the tenant
                      </button>
                    </form>
                    <form action={provisionTenantLink}>
                      <input type="hidden" name="work_order_id" value={workOrderId} />
                      <button type="submit" className="text-xs font-medium text-gray-500 hover:underline">
                        Regenerate link
                      </button>
                    </form>
                  </div>
                </div>
              ) : (
                <form action={provisionTenantLink}>
                  <input type="hidden" name="work_order_id" value={workOrderId} />
                  <button type="submit" className="text-xs font-medium text-brand hover:underline">
                    {tenantLinkExpired ? "Tenant link expired. Get a new one" : "Get a link for the tenant to pick their times"}
                  </button>
                </form>
              )}
            </div>
          </div>

          </>
          )}

          {/* Supplier offered windows */}
          <div>
            <p className={labelCls}>Supplier offered windows</p>
            {sortedSupplier.length > 0 ? (
              <ul className="mt-1 space-y-1">{sortedSupplier.map((w) => windowRow(w, "supplier"))}</ul>
            ) : (
              <p className="mt-1 text-xs text-gray-500">
                Add the arrival windows the supplier offered for those dates.
              </p>
            )}
            {addForm("supplier")}
            {(assignedTradeId && (assignedTradeHasRules || sortedSupplier.length > 0)) && (
              <div className="mt-2 flex flex-wrap gap-2">
                {assignedTradeId && assignedTradeHasRules && (
                  <form action={fillSupplierWindowsFromRules}>
                    <input type="hidden" name="work_order_id" value={workOrderId} />
                    <input type="hidden" name="trade_contact_id" value={assignedTradeId} />
                    <button type="submit" className="text-xs font-medium text-brand hover:underline">
                      Fill from {assignedTradeName ?? "the supplier"}&rsquo;s saved times
                    </button>
                  </form>
                )}
                {assignedTradeId && sortedSupplier.length > 0 && (
                  <form action={rememberSupplierWindows}>
                    <input type="hidden" name="work_order_id" value={workOrderId} />
                    <input type="hidden" name="trade_contact_id" value={assignedTradeId} />
                    <button type="submit" className="text-xs font-medium text-gray-600 hover:underline">
                      Remember these for {assignedTradeName ?? "the supplier"}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Match result */}
          {!isBuildingJob && matches.length > 0 && (
            <div>
              <p className={labelCls}>What works for both</p>
              <ul className="mt-1 space-y-2">
                {matches.map((m) => {
                  const prefill =
                    m.status === "available"
                      ? { s: m.window.start_minute, e: m.window.end_minute }
                      : m.covered[0]
                        ? { s: m.covered[0].start_minute, e: m.covered[0].end_minute }
                        : null;
                  return (
                    <li key={windowKey(m.window)} className="rounded-lg bg-gray-50 p-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          <span className="font-medium">{formatIsoDateShort(m.window.date)}</span>{" "}
                          {formatWindowClock(m.window.start_minute, m.window.end_minute)}
                          {m.window.label ? <span className="text-gray-500"> · {m.window.label}</span> : null}
                        </span>
                        <StatusChip tone={chipTone(matchStatusTone(m.status))}>
                          {matchStatusLabel(m.status)}
                        </StatusChip>
                      </div>
                      {m.status === "partial" && m.gaps.length > 0 && (
                        <p className="mt-1 text-amber-700">
                          Tenant not free: {gapText(m.gaps)}. Ask them to cover the gap.
                        </p>
                      )}
                      {prefill && m.status !== "unavailable" && (
                        <form action={confirmAppointment} className="mt-2 flex flex-wrap items-end gap-2">
                          <input type="hidden" name="work_order_id" value={workOrderId} />
                          <input type="hidden" name="chosen_date" value={m.window.date} />
                          <div>
                            <label className={labelCls}>From</label>
                            <input
                              type="time"
                              name="chosen_start"
                              defaultValue={toTimeInput(prefill.s)}
                              required
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>To</label>
                            <input
                              type="time"
                              name="chosen_end"
                              defaultValue={toTimeInput(prefill.e)}
                              required
                              className={inputCls}
                            />
                          </div>
                          <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="Confirming…">
                            Confirm this time
                          </SubmitButton>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

export default async function MaintenancePage(
  props: {
    searchParams: Promise<{
      wo?: string;
      new?: string;
      trade?: string;
      report?: string;
      status?: string;
      property?: string;
      priority?: string;
      edit?: string;
      notify?: string;
      to?: string;
      wo_id?: string;
      dir?: string;
      dirType?: string;
      dirArea?: string;
      dirCity?: string;
      tradeCity?: string;
      disp?: string;
      sched?: string;
      outcome?: string;
      told?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;
  const featureFlags = await loadOrganizationFeatureFlags(supabase, org.id, [
    "incident_intake",
    "incident_dispatch",
  ]);

  const [
    { data: woData },
    { data: tradeData },
    { data: propData },
    { data: tenData },
    { data: dirData },
    { data: reportData },
  ] = await Promise.all([
    supabase
      .from("work_orders")
      .select(
        "id, title, description, category, priority, status, cost_cents, after_hours, quote_cents, expected_start, expected_finish, reported_on, scheduled_for, completed_on, property_id, building_key, tenancy_id, trade_contact_id, visit_appointment_id, visit_fold_status, visit_enters_units, property:properties(address), trade:trade_contacts(name, trade_type)",
      )
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("trade_contacts")
      .select("id, name, trade_type, phone, email, note, archived, directory_opt_in, supplier_window_rules, city, may_enter_alone, standin_trade_contact_id")
      .eq("organization_id", org.id)
      .order("archived", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("properties")
      .select("id, address, building_key")
      .eq("organization_id", org.id)
      .order("address", { ascending: true }),
    supabase
      .from("tenancies")
      .select("id, property:properties(address), tenants(name, is_primary)")
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false }),
    // The directory read policy (0055) returns LISTED, non-archived rows from
    // ANY org, plus this org's own contributed rows (even unlisted). We filter
    // to the browse set in memory below.
    supabase
      .from("directory_trades")
      .select(
        "id, source, business_name, trade_type, service_area, city, blurb, phone, email, contact_public, verified, used_count, listed, archived, contributed_by_org, source_trade_contact_id",
      )
      .order("used_count", { ascending: false }),
    // Open tenant incident reports awaiting triage (Slice 3), scoped to the
    // selected org; oldest first so the operator works the backlog top-down.
    supabase
      .from("incident_reports")
      .select(
        "id, category, description, reporter_name, reporter_contact, status, submitted_at, emergency_kind, property_id, property:properties(address), tenancy:tenancies(id, tenants(name, is_primary))",
      )
      .eq("organization_id", org.id)
      .in("status", ["submitted", "under_review"])
      .order("submitted_at", { ascending: true }),
  ]);

  const allOrders = (woData ?? []) as unknown as WorkOrderRow[];

  // Operator-attached work-order photos (S328), with a freshly-signed preview URL
  // per object. Parent work orders are selected-org scoped; the media SELECT
  // policy also scopes storage paths to this org's folder.
  const woPhotos = new Map<string, { id: string; url: string }[]>();
  if (allOrders.length > 0) {
    const { data: woMediaData } = await supabase
      .from("work_order_media")
      .select("id, work_order_id, storage_path")
      .eq("organization_id", org.id)
      .in(
        "work_order_id",
        allOrders.map((o) => o.id),
      )
      .order("created_at", { ascending: true });
    const woMedia = (woMediaData ?? []) as {
      id: string;
      work_order_id: string;
      storage_path: string;
    }[];
    if (woMedia.length > 0) {
      const signed = await createIncidentMediaDownloadUrls(
        supabase,
        woMedia.map((m) => m.storage_path),
      );
      const urlByPath = new Map<string, string | null>();
      if (signed.ok) for (const u of signed.urls) urlByPath.set(u.path, u.signedUrl);
      for (const m of woMedia) {
        const url = urlByPath.get(m.storage_path);
        if (!url) continue;
        const list = woPhotos.get(m.work_order_id) ?? [];
        list.push({ id: m.id, url });
        woPhotos.set(m.work_order_id, list);
      }
    }
  }

  // Work-order receipts are stored in the private document vault, linked to the
  // work order and its property. Download URLs use the same short-lived signed
  // document URL path as tenancy vault files.
  const woReceipts = new Map<string, WorkOrderReceiptView[]>();
  if (allOrders.length > 0) {
    const receiptDocsByWo = await listDocumentsForWorkOrdersById(
      supabase,
      org.id,
      allOrders.map((o) => o.id),
    );
    const receiptDocs = Array.from(receiptDocsByWo.values())
      .flat()
      .filter((doc) => doc.doc_type === "receipt");
    if (receiptDocs.length > 0) {
      const signed = await createDocumentDownloadUrls(
        supabase,
        receiptDocs.map((d) => d.storage_path),
      );
      const urlByPath = new Map<string, string | null>();
      if (signed.ok) {
        for (const u of signed.urls) urlByPath.set(u.path, u.signedUrl);
      }
      for (const d of receiptDocs) {
        if (!d.work_order_id) continue;
        const list = woReceipts.get(d.work_order_id) ?? [];
        list.push({
          id: d.id,
          title: d.title,
          size_bytes: d.size_bytes,
          created_at: d.created_at,
          signedUrl: urlByPath.get(d.storage_path) ?? null,
        });
        woReceipts.set(d.work_order_id, list);
      }
    }
  }

  const trades = (tradeData ?? []) as TradeRow[];
  const properties = (propData ?? []) as PropertyRef[];
  const activeTrades = trades.filter((t) => !t.archived);
  const orgId = org.id;

  // --- Tenant incident reports: triage inbox (Option B Slice 3) --------------
  // Gated on the incident_intake entitlement (Growth+). When entitled we surface
  // the open queue + the tenant's attached photos/video (signed preview URLs,
  // minted with the operator's RLS client — the 0060 SELECT policy scopes them to
  // this org's folder). When not entitled we show a locked upsell instead.
  const canIntake = isFeatureEnabledForOrg(
    "incident_intake",
    { ...org, featureFlags },
    { env: process.env },
  );
  // S776: emergencies first, then oldest first.
  const openReports = ((reportData ?? []) as unknown as IncidentReportRow[])
    .slice()
    .sort((a, b) => Number(!!b.emergency_kind) - Number(!!a.emergency_kind));

  // S776c: how often each open report's unit reported the same kind of problem.
  const repeatCount = new Map<string, number>();
  if (canIntake && openReports.length > 0) {
    const since = new Date(requestNow() - REPEAT_WINDOW_DAYS * 86400000).toISOString();
    const { data: recent } = await supabase
      .from("incident_reports")
      .select("id, property_id, category, submitted_at")
      .eq("organization_id", org.id)
      .gte("submitted_at", since);
    const rows = (recent ?? []) as {
      id: string;
      property_id: string | null;
      category: string;
      submitted_at: string;
    }[];
    const byId = new Map(rows.map((x) => [x.id, x]));
    for (const r of openReports) {
      const me = byId.get(r.id);
      if (!me?.property_id) continue;
      repeatCount.set(
        r.id,
        rows.filter(
          (x) =>
            x.id !== r.id &&
            x.property_id === me.property_id &&
            x.category === me.category &&
            x.submitted_at <= me.submitted_at,
        ).length,
      );
    }
  }

  // S776: where emergency texts go (lib/tenant-emergency emergencyTextTarget).
  const { data: emergencyOrg } = canIntake
    ? await supabase
        .from("organizations")
        .select("emergency_phone, showing_arrival_phone, public_contact_phone, calls_ring_emergency_phone, emergency_backup_phone")
        .eq("id", org.id)
        .maybeSingle()
    : { data: null };
  const eo = (emergencyOrg ?? {}) as {
    emergency_phone?: string | null;
    showing_arrival_phone?: string | null;
    public_contact_phone?: string | null;
    calls_ring_emergency_phone?: boolean | null;
    emergency_backup_phone?: string | null;
  };
  const { data: ownNumberRow } = canIntake
    ? await supabase
        .from("org_sms_numbers")
        .select("phone_e164")
        .eq("organization_id", org.id)
        .maybeSingle()
    : { data: null };
  const emergencyTextTo = emergencyTextTarget(
    eo,
    (ownNumberRow as { phone_e164?: string | null } | null)?.phone_e164 ?? null,
    normalizePhoneE164,
  );

  // Map report id -> its media (with a freshly-signed preview URL per object).
  const reportMedia = new Map<string, { url: string; kind: string }[]>();
  if (canIntake && openReports.length > 0) {
    const { data: mediaData } = await supabase
      .from("incident_media")
      .select("id, incident_report_id, storage_path, mime_type, kind")
      .eq("organization_id", org.id)
      .in(
        "incident_report_id",
        openReports.map((r) => r.id),
      );
    const media = (mediaData ?? []) as IncidentMediaRow[];
    if (media.length > 0) {
      const signed = await createIncidentMediaDownloadUrls(
        supabase,
        media.map((m) => m.storage_path),
      );
      const urlByPath = new Map<string, string | null>();
      if (signed.ok) for (const u of signed.urls) urlByPath.set(u.path, u.signedUrl);
      for (const m of media) {
        const url = urlByPath.get(m.storage_path);
        if (!url) continue;
        const list = reportMedia.get(m.incident_report_id) ?? [];
        list.push({ url, kind: m.kind });
        reportMedia.set(m.incident_report_id, list);
      }
    }
  }

  function reportReporter(r: IncidentReportRow): string {
    if (r.reporter_name) return r.reporter_name;
    const primary =
      r.tenancy?.tenants?.find((t) => t.is_primary) ?? r.tenancy?.tenants?.[0];
    return primary?.name ?? "Tenant";
  }

  // --- In-app trade dispatch (Option B Slice 5) ------------------------------
  // Premium+ only (incident_dispatch). When entitled, load the ACTIVE dispatch
  // (if any) for each work order so the row can show its state + the operator
  // controls (approve+schedule a quote, mark complete, cancel) and otherwise
  // offer "dispatch to a trade". The partial-unique index guarantees at most one
  // active dispatch per work order. When NOT entitled the row shows a locked
  // upsell (show-locked, never hide — the two-axis visibility rule).
  const canDispatch = isFeatureEnabledForOrg(
    "incident_dispatch",
    { ...org, featureFlags },
    { env: process.env },
  );
  // Slice 0 Block C: the org's one-time dispatch acknowledgment. Until it's
  // accepted, an entitled org sees the acknowledgment card instead of the
  // per-work-order dispatch form (and the server action refuses to dispatch).
  const dispatchTermsAccepted = !!org.dispatch_terms_accepted_at;
  const activeDispatchByWo = new Map<string, DispatchRow>();
  const dispatchMessagesByDispatch = new Map<string, DispatchMessage[]>();
  if (canDispatch && allOrders.length > 0) {
    const { data: dispData } = await supabase
      .from("work_order_dispatches")
      .select(
        "id, work_order_id, dispatch_status, trade_name_snapshot, quote_cents, quote_note, proposed_date, scheduled_for, decline_reason",
      )
      .eq("organization_id", org.id)
      .in(
        "work_order_id",
        allOrders.map((o) => o.id),
      )
      .in("dispatch_status", ["offered", "accepted", "quoted", "scheduled"]);
    for (const d of (dispData ?? []) as DispatchRow[]) {
      activeDispatchByWo.set(d.work_order_id, d);
    }

    // S329: the message thread for each active dispatch (trade questions +
    // operator replies), oldest-first, grouped by dispatch id. We only fetch
    // threads for the selected-org dispatches we just loaded.
    const activeDispatchIds = Array.from(activeDispatchByWo.values()).map((d) => d.id);
    if (activeDispatchIds.length > 0) {
      const { data: msgData } = await supabase
        .from("dispatch_messages")
        .select("id, dispatch_id, sender, body, created_at")
        .eq("organization_id", org.id)
        .in("dispatch_id", activeDispatchIds)
        .order("created_at", { ascending: true });
      for (const m of (msgData ?? []) as (DispatchMessage & { dispatch_id: string })[]) {
        const list = dispatchMessagesByDispatch.get(m.dispatch_id) ?? [];
        list.push({ id: m.id, sender: m.sender, body: m.body, created_at: m.created_at });
        dispatchMessagesByDispatch.set(m.dispatch_id, list);
      }
    }
  }

  // S867 (phase 2 item 5): urgent jobs whose usual trade declined, has not
  // accepted within an hour, or offered a date past tomorrow. The card offers
  // one tap to the trade's stand-in; nothing is sent by itself.
  const standinByWo = new Map<string, { line: string; standin: TradeRow | null; usualName: string; open: boolean }>();
  const standinCandidates = canDispatch ? allOrders.filter((o) => o.priority === "urgent" && isActiveStatus(o.status)) : [];
  if (standinCandidates.length > 0) {
    const { data: lastData } = await supabase
      .from("work_order_dispatches")
      .select("work_order_id, trade_contact_id, trade_name_snapshot, dispatch_status, offered_at, proposed_date, scheduled_for")
      .eq("organization_id", org.id)
      .in("work_order_id", standinCandidates.map((o) => o.id))
      .order("offered_at", { ascending: false });
    type LastRow = {
      work_order_id: string;
      trade_contact_id: string | null;
      trade_name_snapshot: string | null;
      dispatch_status: string;
      offered_at: string | null;
      proposed_date: string | null;
      scheduled_for: string | null;
    };
    const lastByWo = new Map<string, LastRow>();
    for (const d of (lastData ?? []) as LastRow[]) if (!lastByWo.has(d.work_order_id)) lastByWo.set(d.work_order_id, d);
    const nowMs = requestNow();
    const todayLocal = isoDateInTz(nowMs, (org as { booking_timezone?: string | null }).booking_timezone ?? null);
    for (const o of standinCandidates) {
      const latest = lastByWo.get(o.id) ?? null;
      const reason = standinReason({ priority: o.priority, jobOpen: true, latest, todayLocal, nowMs });
      if (!reason || !latest) continue;
      const usual = trades.find((t) => t.id === latest.trade_contact_id) ?? null;
      const cand = usual?.standin_trade_contact_id ? trades.find((t) => t.id === usual.standin_trade_contact_id) ?? null : null;
      const standin = cand && !cand.archived && !!cand.email?.trim() ? cand : null;
      standinByWo.set(o.id, {
        line: standinLine(latest.trade_name_snapshot ?? usual?.name ?? "", reason, latest),
        standin,
        usualName: usual?.name ?? latest.trade_name_snapshot ?? "this trade",
        open: latest.dispatch_status !== "declined",
      });
    }
  }

  // --- Repair scheduling (S386, Slice 2) -------------------------------------
  // Per-work-order appointment record: both sides' window sets + the confirmed
  // slot. We only fetch for the selected-org orders just loaded. Ships inert
  // (no rows until an operator opens scheduling on a job).
  const appointmentByWo = new Map<string, ApptRow>();
  if (allOrders.length > 0) {
    const { data: apptData } = await supabase
      .from("work_order_appointments")
      .select(
        "id, work_order_id, supplier_windows, tenant_availability, chosen_date, chosen_start_minute, chosen_end_minute, status, tenant_access_token, token_expires_at, history",
      )
      .eq("organization_id", org.id)
      .in(
        "work_order_id",
        allOrders.map((o) => o.id),
      );
    for (const a of (apptData ?? []) as ApptRow[]) appointmentByWo.set(a.work_order_id, a);
  }
  // S864 (ownership item 4): per-unit answers on building-wide visits.
  const visitUnitsByWo = new Map<string, VisitUnitView[]>();
  const visitNoticesByWo = new Map<string, NoticeLogView[]>();
  {
    const buildingAppts = allOrders
      .filter((o) => !o.property_id && !!o.building_key)
      .map((o) => appointmentByWo.get(o.id))
      .filter((a): a is ApptRow => !!a);
    if (buildingAppts.length > 0) {
      const woByAppt = new Map(buildingAppts.map((a) => [a.id, a.work_order_id]));
      const { data: unitData } = await supabase
        .from("work_order_appointment_units")
        .select("id, appointment_id, availability, answered_at, link_sent_at, entry_ok, heads_up, access_note, must_access, visit_order, expected_minute, job_minutes, move_asked_at, move_answer, followup_count, followup_last_at, blocker_asked_key, blocker_asked_at, property:properties(address), tenancy:tenancies(email_notice_consent, tenants(email))")
        .in("appointment_id", buildingAppts.map((a) => a.id));
      for (const u of (unitData ?? []) as any[]) {
        const woId = woByAppt.get(u.appointment_id);
        if (!woId) continue;
        const prop = Array.isArray(u.property) ? u.property[0] : u.property;
        const ten = Array.isArray(u.tenancy) ? u.tenancy[0] : u.tenancy;
        const hasEmail = ((ten?.tenants ?? []) as { email: string | null }[]).some((t) => /@/.test(t.email ?? ""));
        const list = visitUnitsByWo.get(woId) ?? [];
        list.push({
          id: u.id,
          address: prop?.address ?? null,
          answered_at: u.answered_at ?? null,
          link_sent_at: u.link_sent_at ?? null,
          windows: unitWindows(u.availability),
          has_email: hasEmail,
          entry_ok: u.entry_ok ?? null,
          heads_up: !!u.heads_up,
          access_note: u.access_note ?? null,
          must_access: !!u.must_access,
          visit_order: u.visit_order ?? null,
          expected_minute: u.expected_minute ?? null,
          job_minutes: u.job_minutes ?? null,
          move_asked_at: u.move_asked_at ?? null,
          move_answer: u.move_answer ?? null,
          email_notice_consent: !!ten?.email_notice_consent,
          followup_count: Number(u.followup_count ?? 0),
          followup_last_at: u.followup_last_at ?? null,
          blocker_asked_key: u.blocker_asked_key ?? null,
          blocker_asked_at: u.blocker_asked_at ?? null,
        });
        visitUnitsByWo.set(woId, list);
      }
      for (const list of visitUnitsByWo.values()) {
        list.sort(
          (a, b) =>
            (a.visit_order ?? 99) - (b.visit_order ?? 99) ||
            (a.address ?? "").localeCompare(b.address ?? "", "en", { numeric: true }),
        );
      }
      const { data: noticeData } = await supabase
        .from("entry_notices")
        .select("appointment_id, unit_id, kind, valid_notice, method, created_at, reason")
        .in("appointment_id", buildingAppts.map((a) => a.id))
        .order("created_at", { ascending: true })
        .limit(500);
      for (const n of (noticeData ?? []) as (NoticeLogView & { appointment_id: string })[]) {
        const woId = woByAppt.get(n.appointment_id);
        if (!woId) continue;
        const list = visitNoticesByWo.get(woId) ?? [];
        list.push(n);
        visitNoticesByWo.set(woId, list);
      }
    }
  }
  // Which trades have remembered booking rules (so the WO offers "fill from saved").
  const tradeRuleCount = new Map<string, number>();
  for (const t of trades) {
    const rules = Array.isArray(t.supplier_window_rules) ? t.supplier_window_rules : [];
    tradeRuleCount.set(t.id, rules.length);
  }

  // Trades that can actually receive a dispatch: active + have an email on file.
  const dispatchableTrades = activeTrades.filter(
    (t) => !!t.email && t.email.trim() !== "",
  );

  // Distinct buildings (for the "whole building" scope), each labeled by the
  // unit-stripped street address of a representative unit — not the raw key.
  const buildingLabels = new Map<string, string>();
  for (const p of properties) {
    if (!p.building_key) continue;
    if (!buildingLabels.has(p.building_key)) {
      buildingLabels.set(p.building_key, splitAddressUnit(p.address).street ?? p.address);
    }
  }
  const buildingOptions: BuildingOption[] = [...buildingLabels.entries()]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  // unit -> its building_key, so a unit-scoped work order can resolve the
  // building it belongs to for the "notify the building" action.
  const propertyBuildingMap: Record<string, string | null> = {};
  for (const p of properties) propertyBuildingMap[p.id] = p.building_key;
  // S881m: what is already known about each unit, read once for the page.
  const knownFacts = await loadFactsFor(
    supabase,
    org.id,
    { propertyIds: properties.map((p) => p.id), buildingKeys: [...new Set(properties.map((p) => p.building_key).filter((k): k is string => !!k))] },
    { audience: "landlord" },
  );
  // S866 (phase 2 item 4): other open jobs at a building visit's building, and
  // the jobs already added to it.
  const orderTitleWhere = (o: WorkOrderRow) => ({
    id: o.id,
    title: o.title,
    where: o.property?.address ?? (o.visit_enters_units ? "every unit" : "building-wide"),
  });
  const visitHostTitle = new Map<string, string>();
  for (const o of allOrders) {
    const a = appointmentByWo.get(o.id);
    if (a && !o.property_id && o.building_key) visitHostTitle.set(a.id, o.title);
  }
  const visitJobsFor = (o: WorkOrderRow): VisitJobsView | undefined => {
    if (o.property_id || !o.building_key) return undefined;
    const appt = appointmentByWo.get(o.id);
    const c = foldCandidates(
      { id: o.id, building_key: o.building_key, trade_contact_id: o.trade_contact_id },
      allOrders,
      propertyBuildingMap,
    );
    return {
      foldable: c.foldable.map(orderTitleWhere),
      otherTrade: c.otherTrade.length,
      folded: appt
        ? allOrders
            .filter((j) => j.visit_appointment_id === appt.id && ["open", "assigned", "in_progress"].includes(j.status))
            .map((j) => ({ ...orderTitleWhere(j), status: (j.visit_fold_status ?? null) as FoldStatus | null }))
        : [],
    };
  };
  // The scope line for a work-order row: a specific unit, a whole building, or
  // not unit-specific.
  function scopeLine(o: WorkOrderRow): { label: string; value: string } {
    if (o.property_id) return { label: "Unit", value: o.property?.address ?? "-" };
    if (o.building_key)
      return { label: "Building-wide", value: buildingLabels.get(o.building_key) ?? o.building_key };
    return { label: "Scope", value: "Not unit-specific" };
  }

  const tenancies: TenancyRef[] = (
    (tenData ?? []) as unknown as {
      id: string;
      property: { address: string } | null;
      tenants: { name: string | null; is_primary: boolean }[];
    }[]
  ).map((t) => {
    const primary = t.tenants?.find((x) => x.is_primary) ?? t.tenants?.[0];
    const who = primary?.name ?? "Tenant";
    return { id: t.id, label: `${t.property?.address ?? "Unit"} · ${who}` };
  });

  // --- Filters (applied in memory; the org's full set is already small) ------
  const fStatus = searchParams.status ?? "active";
  const fProperty = searchParams.property ?? "";
  const fPriority = searchParams.priority ?? "";

  const orders = allOrders.filter((o) => {
    if (fStatus === "active" && !isActiveStatus(o.status)) return false;
    if (fStatus !== "all" && fStatus !== "active" && o.status !== fStatus) return false;
    if (fProperty && o.property_id !== fProperty) return false;
    if (fPriority && o.priority !== fPriority) return false;
    return true;
  });

  // Priority-first inbox order (ESL Slice 7): active before closed, then
  // urgent -> high -> normal -> low, then oldest reported first so stale
  // repairs surface at the top. Pure display sort; stats below use allOrders.
  const PRIORITY_RANK: Record<string, number> = { urgent: 3, high: 2, normal: 1, low: 0 };
  orders.sort((a, b) => {
    const activeDelta = (isActiveStatus(b.status) ? 1 : 0) - (isActiveStatus(a.status) ? 1 : 0);
    if (activeDelta !== 0) return activeDelta;
    const priorityDelta = (PRIORITY_RANK[b.priority] ?? 1) - (PRIORITY_RANK[a.priority] ?? 1);
    if (priorityDelta !== 0) return priorityDelta;
    return (a.reported_on ?? "").localeCompare(b.reported_on ?? "");
  });

  // --- Stats (across all orders, not the filtered view) ----------------------
  const openCount = allOrders.filter((o) => isActiveStatus(o.status)).length;
  const urgentOpen = allOrders.filter(
    (o) => isActiveStatus(o.status) && o.priority === "urgent",
  ).length;
  const now = new Date();
  const monthStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const monthSpend = allOrders.reduce(
    (sum, o) =>
      o.completed_on && o.completed_on >= monthStart && o.cost_cents
        ? sum + o.cost_cents
        : sum,
    0,
  );

  const woFlash = searchParams.wo ? WO_SUCCESS[searchParams.wo] : null;
  const tradeFlash = searchParams.trade ? TRADE_SUCCESS[searchParams.trade] : null;
  const reportFlash = searchParams.report
    ? (REPORT_SUCCESS[searchParams.report] ?? REPORT_INFO[searchParams.report] ?? null)
    : null;
  const reportError =
    searchParams.report && !REPORT_SUCCESS[searchParams.report] && !REPORT_INFO[searchParams.report]
      ? (REPORT_ERROR[searchParams.report] ?? "Something went wrong.")
      : null;
  const woError =
    searchParams.wo && !WO_SUCCESS[searchParams.wo]
      ? workOrderErrorMessage(searchParams.wo)
      : null;
  const tradeError =
    searchParams.trade && !TRADE_SUCCESS[searchParams.trade]
      ? workOrderErrorMessage(searchParams.trade)
      : null;
  // S882c: a cancelled offer that had a confirmed visit says which day the tenant was told.
  const toldDay = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.told ?? "") ? (searchParams.told as string) : null;
  const dispFlash =
    searchParams.disp === "cancelled_told"
      ? `Dispatch cancelled. The visit is off. ${toldDay ? calledOffLine(toldDay) : "Let the tenant know."}`
      : searchParams.disp
        ? DISP_SUCCESS[searchParams.disp]
        : null;
  const dispError =
    searchParams.disp === "completed_job_open"
      ? "The offer is marked complete, but the job did not close. The tenant was not told. Close the job below."
      : searchParams.disp && searchParams.disp !== "cancelled_told" && !DISP_SUCCESS[searchParams.disp]
      ? dispatchErrorMessage(searchParams.disp)
      : null;

  // Repair-scheduling outcomes (S386). Success/info codes show a neutral banner;
  // the rest map to a short error line.
  // S864: building-visit codes can end in _notrade (no trade email on the job).
  const schedCode = (searchParams.sched ?? "").replace(/_notrade$/, "");
  let schedFlash = schedCode ? SCHED_SUCCESS[schedCode] : null;
  if (schedFlash && searchParams.sched?.endsWith("_notrade")) {
    schedFlash += " No email went to the trade: the job has no trade with an email.";
  }
  // S759o: say what happens next after a visit is confirmed, so the landlord
  // knows the reminders run on their own (and where to change them).
  if (schedFlash && (searchParams.sched === "confirmed" || searchParams.sched === "confirmed_told")) {
    const { data: remRow } = await supabase
      .from("notification_settings")
      .select("event_key, enabled")
      .eq("organization_id", org.id)
      .eq("event_key", "leasing.repair_appointment_reminder")
      .maybeSingle();
    if (isRepairReminderEnabled((remRow as NotificationSettingRow | null) ?? null)) {
      const byText = org.sms_enabled === true && canUseRepairSms(org.plan);
      schedFlash += ` The tenant also gets a reminder ${byText ? "by email and text" : "by email"} the day before and the same day. Change this in Automations.`;
    }
  }
  const schedError =
    searchParams.sched && !SCHED_SUCCESS[searchParams.sched]
      ? (SCHED_ERROR[searchParams.sched] ?? "Couldn't update the schedule. Check the times and try again.")
      : null;

  // S882c: how a visit went.
  const outcomeFlash = searchParams.outcome ? (OUTCOME_FLASH[searchParams.outcome] ?? null) : null;
  const outcomeError =
    searchParams.outcome && !OUTCOME_FLASH[searchParams.outcome]
      ? (OUTCOME_ERROR[searchParams.outcome] ?? OUTCOME_ERROR.save_failed)
      : null;

  const editId = searchParams.edit ?? "";

  // Comms tie-in (Slice 4): after a status change on a work order tied to a
  // tenancy, offer to message that tenant. The action sets ?notify=<tenancyId>
  // &to=<status>; we resolve the tenancy label here and deep-link to its message
  // composer with the matching maintenance template pre-loaded (#message anchor).
  const notifyTenancy =
    searchParams.notify && searchParams.to
      ? tenancies.find((t) => t.id === searchParams.notify)
      : null;
  const notifyStatusLabel =
    notifyTenancy && searchParams.to ? workOrderStatusLabel(searchParams.to) : null;

  // --- Trades directory (the local network) view model -----------------------
  // The browse set is the listed, non-archived rows; this org's own contributed
  // rows come back too (read_own policy) so we can label + manage them. Every
  // row is mapped through publicListingView, which strips phone/email unless the
  // viewer already added the trade (or it's their own / contact_public) — PII
  // minimization at the app layer, since RLS gates rows, not columns.
  const allListings = (dirData ?? []) as unknown as DirectoryRow[];
  const rolodexNames = new Set(
    trades.filter((t) => !t.archived).map((t) => t.name.trim().toLowerCase()),
  );
  const tradeCities = Array.from(
    new Set(trades.map((t) => t.city).filter((c): c is string => !!c)),
  ).sort((a, b) => a.localeCompare(b));
  const fTradeCity = (searchParams.tradeCity ?? "").trim();
  const dirType = (searchParams.dirType ?? "").trim();
  const dirArea = (searchParams.dirArea ?? "").trim().toLowerCase();
  const dirCity = (searchParams.dirCity ?? "").trim();
  const nearCities = new Set(tradeCities.map((c) => c.toLowerCase()));

  const browse = allListings.filter((l) => l.listed && !l.archived);
  const directoryTypes = Array.from(
    new Set(browse.map((l) => l.trade_type).filter((t): t is string => !!t)),
  ).sort((a, b) => a.localeCompare(b));
  const directoryCities = Array.from(
    new Set(browse.map((l) => l.city).filter((c): c is string => !!c)),
  ).sort((a, b) => a.localeCompare(b));

  // S863 (0354): how each building works, and the service plans a job checks.
  const [buildingNotes, coveragePlans] = await Promise.all([
    loadBuildingNotes(supabase, org.id),
    loadCoveragePlans(supabase, org.id),
  ]);
  const bookToday = bookTodayFor((org as any).booking_timezone || DEFAULT_TIME_ZONE);

  // S776e (0284): this account's ratings per job, and the network's averages.
  const [{ data: myRatings }, { data: scoreRows }] = await Promise.all([
    supabase
      .from("trade_ratings")
      .select("work_order_id, stars, hire_again")
      .eq("organization_id", org.id),
    supabase.rpc("directory_trade_scores"),
  ]);
  const ratingByWo = new Map(
    ((myRatings ?? []) as { work_order_id: string; stars: number; hire_again: boolean | null }[]).map(
      (r) => [r.work_order_id, r],
    ),
  );
  const scoreByListing = new Map(
    ((scoreRows ?? []) as {
      directory_trade_id: string;
      rating_avg: number | string | null;
      rating_count: number;
      landlord_count: number;
    }[]).map((r) => [r.directory_trade_id, r]),
  );

  const directoryCards = rankListings(
    browse.filter((l) => {
      if (dirType && (l.trade_type ?? "") !== dirType) return false;
      if (dirArea && !(l.service_area ?? "").toLowerCase().includes(dirArea)) return false;
      if (dirCity === "__all__") {
        // no city filter — every city
      } else if (dirCity) {
        if ((l.city ?? "").toLowerCase() !== dirCity.toLowerCase()) return false;
      } else if (nearCities.size > 0) {
        if (!l.city || !nearCities.has(l.city.toLowerCase())) return false;
      }
      return true;
    }),
  ).map((l) => {
    const isOwn = !!orgId && l.contributed_by_org === orgId;
    const isAdded = rolodexNames.has(l.business_name.trim().toLowerCase());
    const view = publicListingView(l, isOwn || isAdded);
    return {
      ...view,
      isOwn,
      isAdded,
      source_trade_contact_id: l.source_trade_contact_id,
      score: ratingLine(scoreByListing.get(l.id)),
    };
  });

  const dirFlash = searchParams.dir
    ? (DIR_SUCCESS[searchParams.dir] ?? DIR_INFO[searchParams.dir] ?? null)
    : null;
  const dirError =
    searchParams.dir && !DIR_SUCCESS[searchParams.dir] && !DIR_INFO[searchParams.dir]
      ? directoryErrorMessage(searchParams.dir)
      : null;

  // Network-filter href that preserves the work-order filters (separate section).
  const dirFilterHref = (patch: { dirType?: string; dirArea?: string }) => {
    const p = new URLSearchParams();
    if (fStatus && fStatus !== "active") p.set("status", fStatus);
    if (fProperty) p.set("property", fProperty);
    if (fPriority) p.set("priority", fPriority);
    const t = patch.dirType ?? dirType;
    const a = patch.dirArea ?? searchParams.dirArea ?? "";
    if (t) p.set("dirType", t);
    if (a) p.set("dirArea", a);
    const qs = p.toString();
    return qs ? `/dashboard/maintenance?${qs}#network` : "/dashboard/maintenance#network";
  };

  // Build a filter href preserving the other active filters.
  const filterHref = (patch: Record<string, string>) => {
    const p = new URLSearchParams();
    const merged = { status: fStatus, property: fProperty, priority: fPriority, ...patch };
    if (merged.status && merged.status !== "active") p.set("status", merged.status);
    if (merged.property) p.set("property", merged.property);
    if (merged.priority) p.set("priority", merged.priority);
    const qs = p.toString();
    return qs ? `/dashboard/maintenance?${qs}` : "/dashboard/maintenance";
  };

  const inputCls =
    "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
  const labelCls = "block text-xs font-medium text-gray-600";

  return (
    <div>
      <PageHeader
        eyebrow="Repairs"
        title="Repairs"
        subtitle="Log a repair issue, assign it to one of your own trades, and track it to done. Send a job to your trade to accept, quote and book from a link. Costs you record here feed your year-end statements. You pay your trades directly; Vacantless never moves money."
        icon={<Icons.bolt className="h-6 w-6" />}
        action={
          <>
            <Link href="/dashboard/maintenance/who-handles-what" className={SECONDARY_ACTION_CLASS}>
              Who handles what
            </Link>
            <Link href="/dashboard/maintenance/yearly" className={SECONDARY_ACTION_CLASS}>
              Yearly visits
            </Link>
            <Link href="/dashboard/maintenance/building-book" className={SECONDARY_ACTION_CLASS}>
              Building book
            </Link>
            <Link href="/dashboard/maintenance/notices" className={SECONDARY_ACTION_CLASS}>
              Building notices
            </Link>
            <a href="?new=1#new-work-order" className={PRIMARY_ACTION_CLASS} style={{ background: "var(--brand-gradient, var(--brand-color))" }}>
              New repair
            </a>
          </>
        }
      />

      {(woFlash || tradeFlash || dirFlash || reportFlash || dispFlash || schedFlash || outcomeFlash) && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {woFlash ?? tradeFlash ?? dirFlash ?? reportFlash ?? dispFlash ?? schedFlash ?? outcomeFlash}
        </div>
      )}
      {(woError || tradeError || dirError || reportError || dispError || schedError || outcomeError) && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {woError ?? tradeError ?? dirError ?? reportError ?? dispError ?? schedError ?? outcomeError}
        </div>
      )}

      {notifyTenancy && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm text-gray-700">
          <span>
            Status changed to{" "}
            <span className="font-medium text-gray-900">{notifyStatusLabel}</span>. Want to
            let the tenant know? We&rsquo;ll open a message with the matching template ready
            to review.
          </span>
          <Link
            href={`/dashboard/tenancies/${notifyTenancy.id}?wo_msg=${searchParams.to}${
              searchParams.wo_id ? `&wo_id=${searchParams.wo_id}` : ""
            }#message`}
            className={`${SECONDARY_ACTION_CLASS} shrink-0`}
          >
            Message the tenant →
          </Link>
        </div>
      )}

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Open repairs" value={openCount} hint="Not yet completed or cancelled" icon={<Icons.bolt className="h-4 w-4" />} />
        <StatCard label="Urgent & open" value={urgentOpen} hint="Marked urgent, still active" icon={<Icons.clock className="h-4 w-4" />} />
        <StatCard label="Spent this month" value={formatMoneyCents(monthSpend)} hint="Completed work, current month" icon={<Icons.card className="h-4 w-4" />} />
      </div>

      <div className="mt-3 text-sm text-gray-600">
        The costs you record here roll into your{" "}
        <Link href="/dashboard/rent/statement" className="font-medium text-brand hover:underline">
          owner statement
        </Link>
        : rent in minus maintenance out, per property, for year-end.
      </div>

      {/* Tenant-reported issues — triage inbox (Option B Slice 3) */}
      <div id="reports" className="mt-8 scroll-mt-6">
        <SectionHeading>
          Tenant-reported issues
          {canIntake && openReports.length > 0 ? ` (${openReports.length})` : ""}
        </SectionHeading>

        {!canIntake ? (
          <Card>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h3 className="font-semibold text-gray-900">Let tenants report issues themselves</h3>
                <p className="mt-1 text-sm text-gray-600">
                  Give each tenancy a private link to report a maintenance problem with photos or a
                  short video. Reports land here for you to approve as a repair. No tenant
                  account needed. Available on Landlord and up.
                </p>
              </div>
              <Link
                href="/dashboard/billing"
                className={`${PRIMARY_ACTION_CLASS} shrink-0`}
                style={{ background: "var(--brand-gradient, var(--brand-color))" }}
              >
                Upgrade
              </Link>
            </div>
          </Card>
        ) : null}

        {canIntake ? (
          <details className="mb-3 rounded-xl border border-gray-200 bg-white p-4 text-sm">
            <summary className="cursor-pointer font-semibold text-gray-900">
              Emergency alerts:{" "}
              <span className="font-normal text-gray-600">
                {emergencyTextTo
                  ? `texts go to ${emergencyTextTo} and an email to your team`
                  : "an email to your team (add a mobile number below for texts too)"}
              </span>
            </summary>
            <p className="mt-2 text-gray-600">
              When a tenant marks a report as an emergency (water leaking, no heat, gas smell, fire,
              no power, locked out, sewage), you get it at once, at any hour. Tenants also see this
              number to call. Each rental can name its own phone, like the super for that
              building, and its shut-off details: open the rental, then Emergency info for tenants.
            </p>
            <form action={updateEmergencyPhone} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="block max-w-xs flex-1">
                <span className="mb-1 block text-xs font-medium text-gray-600">Emergency phone (mobile)</span>
                <input
                  name="emergency_phone"
                  type="tel"
                  inputMode="tel"
                  defaultValue={eo.emergency_phone ?? ""}
                  placeholder="226-778-0014"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </label>
              <SubmitButton
                className={`${PRIMARY_ACTION_CLASS} justify-center`}
                style={{ background: "var(--brand-gradient, var(--brand-color))" }}
                pendingLabel="Saving…"
              >
                Save
              </SubmitButton>
            </form>
            <p className="mt-2 text-xs text-gray-500">
              Blank uses your arrival phone, then your listing contact phone. A number with an
              extension can be called but cannot get texts.
            </p>
            <form action={updateEmergencyCalls} className="mt-4 space-y-2 border-t border-gray-100 pt-3">
              <input type="hidden" name="on" value={eo.calls_ring_emergency_phone ? "0" : "1"} />
              <p className="text-gray-700">
                Calls to your texting number:{" "}
                <span className="font-semibold">
                  {eo.calls_ring_emergency_phone
                    ? `ring ${emergencyTextTo ?? "your emergency phone"}`
                    : "hear that the number takes texts only"}
                </span>
              </p>
              <p className="text-xs text-gray-500">
                Turn this on when you manage buildings and tenants should reach you by calling. When you
                pick up, you hear who is calling: press 1 to take it. If you don&apos;t, the backup phone
                rings. If nobody takes it, the caller is told to text instead, and you get a text and
                an email with who called. Needs your own texting number and an emergency mobile above.
              </p>
              <SubmitButton className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm" pendingLabel="Saving…">
                {eo.calls_ring_emergency_phone ? "Turn off" : "Ring my emergency phone"}
              </SubmitButton>
            </form>
            <form action={updateEmergencyBackupPhone} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="block max-w-xs flex-1">
                <span className="mb-1 block text-xs font-medium text-gray-600">Backup phone for calls (mobile)</span>
                <input
                  name="emergency_backup_phone"
                  type="tel"
                  inputMode="tel"
                  defaultValue={eo.emergency_backup_phone ?? ""}
                  placeholder="647-555-0100"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </label>
              <SubmitButton className="rounded-lg border border-gray-300 px-3 py-2 text-sm" pendingLabel="Saving…">
                Save
              </SubmitButton>
            </form>
          </details>
        ) : null}

        {!canIntake ? null : openReports.length === 0 ? (
          <EmptyState
            icon={<Icons.bolt className="h-5 w-5" />}
            title="No tenant reports waiting"
            description="When a tenant submits an issue through their reporting link, it shows up here to approve as a repair or decline. Share a tenancy's link from its page under Tenants."
          />
        ) : (
          <div className="space-y-3">
            {openReports.map((r) => {
              const media = reportMedia.get(r.id) ?? [];
              const previewTitle = workOrderTitleFromReport(r.category, r.description);
              return (
                <Card key={r.id}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {r.emergency_kind ? (
                          <StatusChip tone="danger">
                            Emergency: {emergencyLabel(r.emergency_kind)}
                          </StatusChip>
                        ) : null}
                        <StatusChip tone="warn">{incidentReportStatusLabel(r.status)}</StatusChip>
                        <StatusChip tone="neutral">{incidentCategoryLabel(r.category)}</StatusChip>
                        {repeatReportLine(repeatCount.get(r.id) ?? 0, incidentCategoryLabel(r.category)) ? (
                          <StatusChip tone="danger">
                            {repeatReportLine(repeatCount.get(r.id) ?? 0, incidentCategoryLabel(r.category))}
                          </StatusChip>
                        ) : null}
                        <span className="text-xs text-gray-500">{fmtDateTime(r.submitted_at)}</span>
                      </div>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-gray-700">
                        {r.description}
                      </p>
                      {(() => {
                        const k = factsForUnit(knownFacts, r.property_id ?? null, r.property_id ? propertyBuildingMap[r.property_id] ?? null : null, r.category, 6);
                        return <WhatWeKnow facts={k.top} total={k.total} />;
                      })()}
                      <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
                        <div>
                          <dt className="inline font-medium text-gray-600">From: </dt>
                          <dd className="inline">{reportReporter(r)}</dd>
                        </div>
                        {r.reporter_contact && (
                          <div>
                            <dt className="inline font-medium text-gray-600">Contact: </dt>
                            <dd className="inline">{r.reporter_contact}</dd>
                          </div>
                        )}
                        <div>
                          <dt className="inline font-medium text-gray-600">Unit: </dt>
                          <dd className="inline">{r.property?.address ?? "-"}</dd>
                        </div>
                      </dl>

                      {/* Tenant-attached media (signed preview URLs). */}
                      {media.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {media.map((m, i) =>
                            m.kind === "video" ? (
                              <video
                                key={i}
                                src={m.url}
                                controls
                                className="h-24 w-32 rounded-lg border border-gray-200 bg-black object-cover"
                              />
                            ) : (
                              <a key={i} href={m.url} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={m.url}
                                  alt="Tenant-attached photo"
                                  className="h-24 w-24 rounded-lg border border-gray-200 object-cover transition hover:opacity-90"
                                />
                              </a>
                            ),
                          )}
                        </div>
                      )}
                    </div>

                    {/* Triage actions */}
                    <div className="flex shrink-0 flex-col items-stretch gap-2 sm:w-56">
                      {isMessageCategory(r.category) ? (
                      <>
                      <p className="text-xs text-gray-500">
                        A message, not a repair. Reply to the tenant, then mark it handled.
                      </p>
                      <form action={declineIncidentReport}>
                        <input type="hidden" name="report_id" value={r.id} />
                        <input type="hidden" name="handled" value="1" />
                        <input type="hidden" name="decline_reason" value="Handled: a message, not a repair" />
                        <SubmitButton
                          className={`${PRIMARY_ACTION_CLASS} w-full justify-center`}
                          style={{ background: "var(--brand-gradient, var(--brand-color))" }}
                          pendingLabel="Saving…"
                        >
                          Mark handled
                        </SubmitButton>
                      </form>
                      </>
                      ) : (
                      <>
                      <form action={approveIncidentReport}>
                        <input type="hidden" name="report_id" value={r.id} />
                        <SubmitButton
                          className={`${PRIMARY_ACTION_CLASS} w-full justify-center`}
                          style={{ background: "var(--brand-gradient, var(--brand-color))" }}
                          pendingLabel="Approving…"
                        >
                          Approve as a repair
                        </SubmitButton>
                      </form>
                      <p className="text-xs text-gray-500">
                        Creates: <span className="font-medium text-gray-600">{previewTitle}</span>
                      </p>
                      <details className="rounded-lg bg-gray-50 p-2">
                        <summary className="cursor-pointer text-xs font-medium text-gray-600">
                          Decline instead
                        </summary>
                        <form action={declineIncidentReport} className="mt-2 flex flex-col gap-1.5">
                          <input type="hidden" name="report_id" value={r.id} />
                          <textarea
                            name="decline_reason"
                            rows={2}
                            placeholder="Reason (optional, kept for your records)"
                            className={inputCls}
                          />
                          <SubmitButton
                            className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50"
                            pendingLabel="Declining…"
                          >
                            Decline report
                          </SubmitButton>
                        </form>
                      </details>
                      </>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((sKey) => {
            const active = fStatus === sKey;
            const label =
              sKey === "all" ? "All" : sKey === "active" ? "Active" : workOrderStatusLabel(sKey);
            return (
              <Link
                key={sKey}
                href={filterHref({ status: sKey })}
                className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${
                  active
                    ? "bg-brand text-white ring-transparent"
                    : "bg-white text-gray-600 ring-gray-200 hover:bg-gray-50"
                }`}
                style={active ? { background: "var(--brand-color)" } : undefined}
              >
                {label}
              </Link>
            );
          })}
        </div>
        {(fProperty || fPriority) && (
          <Link href={filterHref({ property: "", priority: "" })} className="text-xs font-medium text-brand hover:underline">
            Clear filters
          </Link>
        )}
      </div>

      {/* Slice 0 Block C: one-time per-org acknowledgment before any job goes out
          to a trade. Shown only to an entitled org that hasn't accepted yet. */}
      {canDispatch && !dispatchTermsAccepted && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-gray-700">
          <p className="font-semibold text-gray-900">Before you dispatch a trade through Vacantless</p>
          <p className="mt-1 text-gray-600">
            Vacantless lets you offer a job to a contractor, capture their quote, and agree a time, all
            in one place. A few things to keep in mind:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-gray-600">
            <li>
              <span className="font-medium text-gray-800">You hire and pay the contractor directly.</span>{" "}
              Vacantless does not collect or move any money. The quote you see is a number for your records
              and for communication; payment is arranged between you and the contractor, off-platform.
            </li>
            <li>
              <span className="font-medium text-gray-800">You choose the contractor.</span> Vacantless does
              not vet, certify, insure, or guarantee any contractor or their work. Confirm their licensing
              and insurance yourself.
            </li>
            <li>
              <span className="font-medium text-gray-800">Vacantless is a coordination tool, not a party
              to the job.</span> The agreement for the work is between you and the contractor.
            </li>
            <li>
              <span className="font-medium text-gray-800">Media you forward is sensitive.</span> A
              tenant&apos;s photos may show the inside of their home. Share them only with the contractor
              doing the repair, and only for that repair.
            </li>
          </ul>
          <form action={acknowledgeDispatchTerms} className="mt-3">
            <SubmitButton className={PRIMARY_ACTION_CLASS} pendingLabel="Enabling…">
              I understand. Enable trade dispatch
            </SubmitButton>
          </form>
        </div>
      )}

      {/* Work-order list */}
      <div className="mt-4 space-y-3">
        {orders.length === 0 ? (
          <EmptyState
            icon={<Icons.bolt className="h-5 w-5" />}
            title="No repairs here"
            description={
              allOrders.length === 0
                ? "When a tenant reports an issue or you schedule maintenance, log it here so nothing slips."
                : "No repairs match these filters. Try Active or All above."
            }
          />
        ) : (
          orders.map((o) => {
            const transitions = nextStatuses(o.status);
            const isEditing = editId === o.id;
            // Offer a building-wide tenant notice for active work in a building
            // (its own building, or its unit's). Pre-fills the notice composer
            // from this work order — scheduled-work announcement (plan §10).
            const notifyBuildingKey = isActiveStatus(o.status)
              ? effectiveBuildingKey(o, propertyBuildingMap)
              : null;
            return (
              <Card key={o.id}>
                <div id={`wo-${o.id}`} className="flex scroll-mt-20 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-gray-900">{o.title}</h3>
                      <StatusChip tone={chipTone(workOrderStatusTone(o.status))}>
                        {workOrderStatusLabel(o.status)}
                      </StatusChip>
                      <StatusChip tone={chipTone(workOrderPriorityTone(o.priority))}>
                        {workOrderPriorityLabel(o.priority)}
                      </StatusChip>
                      <StatusChip tone="neutral">{workOrderCategoryLabel(o.category)}</StatusChip>
                    </div>
                    {o.description && (
                      <p className="mt-1.5 text-sm leading-relaxed text-gray-600">{o.description}</p>
                    )}
                    <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
                      <div>
                        <dt className="inline font-medium text-gray-600">{scopeLine(o).label}: </dt>
                        <dd className="inline">{scopeLine(o).value}</dd>
                      </div>
                      <div>
                        <dt className="inline font-medium text-gray-600">Trade: </dt>
                        <dd className="inline">
                          {o.trade
                            ? `${o.trade.name}${o.trade.trade_type ? ` (${o.trade.trade_type})` : ""}`
                            : "Unassigned"}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline font-medium text-gray-600">Reported: </dt>
                        <dd className="inline">{fmtDate(o.reported_on)}</dd>
                      </div>
                      {o.scheduled_for && (
                        <div>
                          <dt className="inline font-medium text-gray-600">Scheduled: </dt>
                          <dd className="inline">{fmtDate(o.scheduled_for)}</dd>
                        </div>
                      )}
                      {o.completed_on && (
                        <div>
                          <dt className="inline font-medium text-gray-600">Completed: </dt>
                          <dd className="inline">{fmtDate(o.completed_on)}</dd>
                        </div>
                      )}
                      <div>
                        <dt className="inline font-medium text-gray-600">Cost: </dt>
                        <dd className="inline">{o.cost_cents != null ? formatMoneyCents(o.cost_cents) : "-"}</dd>
                      </div>
                      {o.quote_cents != null && (
                        <div>
                          <dt className="inline font-medium text-gray-600">Quote: </dt>
                          <dd className="inline">{formatMoneyCents(o.quote_cents)}</dd>
                        </div>
                      )}
                      {formatExpectedWindow(o.expected_start, o.expected_finish) && (
                        <div>
                          <dt className="inline font-medium text-gray-600">Expected: </dt>
                          <dd className="inline">
                            {formatExpectedWindow(o.expected_start, o.expected_finish)}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {isActiveStatus(o.status) &&
                      (() => {
                        const k = factsForUnit(knownFacts, o.property_id, effectiveBuildingKey(o, propertyBuildingMap), o.category, 6);
                        return <WhatWeKnow facts={k.top} total={k.total} title={o.property_id ? "What we know about this unit" : "What we know about this building"} />;
                      })()}
                    {/* S863: the building book on an active job: plans first, then how the building works. */}
                    {isActiveStatus(o.status) &&
                      (() => {
                        const bk = effectiveBuildingKey(o, propertyBuildingMap);
                        const plans = coverageForJob(coveragePlans, { buildingKey: bk, category: o.category }, bookToday);
                        const notes = bk ? buildingNotes.get(bk) ?? [] : [];
                        if (plans.length === 0 && notes.length === 0) return null;
                        return (
                          <div className="mt-2 space-y-2">
                            {plans.map((pl) => (
                              <p
                                key={pl.id}
                                className={`rounded-md px-3 py-2 text-xs ${pl.lapsed ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-900"}`}
                              >
                                <span className="font-semibold">Check this plan before you send a trade: </span>
                                {coverageLine(pl)}
                              </p>
                            ))}
                            {notes.length > 0 && (
                              <details className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-700">
                                <summary className="cursor-pointer font-semibold text-gray-800">
                                  How this building works ({notes.length})
                                </summary>
                                <ul className="mt-1 space-y-1">
                                  {notes.map((n) => (
                                    <li key={n.id}>
                                      <span className="font-medium">{n.label}:</span> {n.body}
                                    </li>
                                  ))}
                                </ul>
                                <p className="mt-1 text-gray-500">
                                  Your trade sees these on the job link.{" "}
                                  <Link className="underline" href={`/dashboard/maintenance/building-book?b=${encodeURIComponent(bk ?? "")}`}>
                                    Edit
                                  </Link>
                                </p>
                              </details>
                            )}
                          </div>
                        );
                      })()}

                    {/* S776e: rate the trade once the job is done. */}
                    {canRateWorkOrder(o) ? (
                      ratingByWo.get(o.id) ? (
                        <p className="mt-2 text-xs font-medium text-amber-700">
                          ★ {yourRatingLine(ratingByWo.get(o.id)!.stars, ratingByWo.get(o.id)!.hire_again)}
                        </p>
                      ) : (
                        <form action={rateTradeOnJob} className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-600">
                          <input type="hidden" name="work_order_id" value={o.id} />
                          <span className="font-medium">Rate the trade:</span>
                          <select name="stars" defaultValue="" required className="rounded-md border border-gray-300 px-2 py-1">
                            <option value="" disabled>Stars</option>
                            {STAR_VALUES.map((n) => (
                              <option key={n} value={n}>
                                {n} out of 5
                              </option>
                            ))}
                          </select>
                          <select name="hire_again" defaultValue="" className="rounded-md border border-gray-300 px-2 py-1">
                            <option value="">Hire again?</option>
                            <option value="yes">Would hire again</option>
                            <option value="no">Would not hire again</option>
                          </select>
                          <SubmitButton className={`${SECONDARY_ACTION_CLASS} py-1`} pendingLabel="Saving…">
                            Save rating
                          </SubmitButton>
                          <span className="text-gray-400">Only the average is shared with other landlords.</span>
                        </form>
                      )
                    ) : null}

                    {/* Operator photos (S328): what the dispatched trade will see */}
                    {(() => {
                      const photos = woPhotos.get(o.id) ?? [];
                      return (
                        <div className="mt-3">
                          {photos.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {photos.map((p) => (
                                <div key={p.id} className="relative">
                                  <a href={p.url} target="_blank" rel="noopener noreferrer">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={p.url}
                                      alt="Repair photo"
                                      className="h-16 w-16 rounded-md border border-gray-200 object-cover"
                                    />
                                  </a>
                                  <form
                                    action={deleteWorkOrderPhoto}
                                    className="absolute -right-1.5 -top-1.5"
                                  >
                                    <input type="hidden" name="media_id" value={p.id} />
                                    <SubmitButton
                                      className="flex h-5 w-5 items-center justify-center rounded-full border border-gray-300 bg-white text-xs leading-none text-gray-500 shadow-sm hover:bg-gray-50"
                                      pendingLabel="·"
                                    >
                                      ×
                                    </SubmitButton>
                                  </form>
                                </div>
                              ))}
                            </div>
                          )}
                          <form
                            action={uploadWorkOrderPhoto}
                            className="mt-2 flex flex-wrap items-center gap-2"
                          >
                            <input type="hidden" name="work_order_id" value={o.id} />
                            <input
                              type="file"
                              name="photo"
                              accept="image/jpeg,image/png,image/webp"
                              required
                              className="block max-w-[15rem] text-xs text-gray-600 file:mr-2 file:rounded-md file:border file:border-gray-300 file:bg-white file:px-2 file:py-1 file:text-xs file:font-medium file:text-gray-700 hover:file:bg-gray-50"
                            />
                            <SubmitButton
                              className="inline-flex items-center justify-center rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                              pendingLabel="Adding…"
                            >
                              Add photo for the trade
                            </SubmitButton>
                          </form>
                        </div>
                      );
                    })()}

                    {/* Receipt vault links: private documents filed to this work order + property. */}
                    {(() => {
                      const receipts = woReceipts.get(o.id) ?? [];
                      return (
                        <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50/70 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                              Receipts
                            </span>
                            {o.property_id && (
                              <Link
                                href={`/dashboard/properties/${o.property_id}#documents`}
                                className="text-xs font-medium text-brand hover:underline"
                              >
                                Property vault →
                              </Link>
                            )}
                          </div>
                          {receipts.length > 0 ? (
                            <ul className="mt-2 divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
                              {receipts.map((r) => (
                                <li
                                  key={r.id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                                >
                                  <span className="min-w-0">
                                    <span className="font-medium text-gray-800">{r.title}</span>
                                    <span className="ml-2 text-gray-400">
                                      {formatBytes(r.size_bytes)} · {fmtDate(r.created_at)}
                                    </span>
                                  </span>
                                  {r.signedUrl ? (
                                    <a
                                      href={r.signedUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="rounded-md border border-gray-300 bg-white px-2 py-1 font-medium text-gray-700 hover:bg-gray-50"
                                    >
                                      Download
                                    </a>
                                  ) : (
                                    <span className="text-gray-400">Unavailable</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="mt-2 text-xs text-gray-500">No receipt filed yet.</p>
                          )}
                          <form
                            action={uploadWorkOrderReceipt}
                            className="mt-2 flex flex-wrap items-center gap-2"
                          >
                            <input type="hidden" name="work_order_id" value={o.id} />
                            <input
                              type="file"
                              name="receipt"
                              accept="application/pdf,image/jpeg,image/png,image/webp"
                              required
                              className="block max-w-[15rem] text-xs text-gray-600 file:mr-2 file:rounded-md file:border file:border-gray-300 file:bg-white file:px-2 file:py-1 file:text-xs file:font-medium file:text-gray-700 hover:file:bg-gray-50"
                            />
                            <input
                              name="receipt_title"
                              placeholder="Title (optional)"
                              className="min-w-[9rem] flex-1 rounded-md border border-gray-300 px-2 py-1 text-xs"
                            />
                            <SubmitButton
                              className="inline-flex items-center justify-center rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                              pendingLabel="Attaching…"
                            >
                              Attach receipt
                            </SubmitButton>
                          </form>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Status change + actions */}
                  <div className="flex shrink-0 flex-col items-stretch gap-2 sm:w-56">
                    {transitions.length > 0 && (
                      <form action={setWorkOrderStatus} className="flex flex-col gap-1.5 rounded-lg bg-gray-50 p-2">
                        <input type="hidden" name="id" value={o.id} />
                        <label className={labelCls} htmlFor={`status-${o.id}`}>
                          Move to
                        </label>
                        <select id={`status-${o.id}`} name="status" className={inputCls} defaultValue="">
                          <option value="" disabled>
                            Choose status…
                          </option>
                          {transitions.map((t) => (
                            <option key={t} value={t}>
                              {workOrderStatusLabel(t)}
                            </option>
                          ))}
                        </select>
                        <input
                          type="date"
                          name="completed_on"
                          className={inputCls}
                          aria-label="Completion date (used only when marking completed)"
                        />
                        <SubmitButton
                          className={`${SECONDARY_ACTION_CLASS} justify-center`}
                          pendingLabel="Updating…"
                        >
                          Update status
                        </SubmitButton>
                      </form>
                    )}
                    <div className="flex gap-2">
                      <Link
                        href={isEditing ? "/dashboard/maintenance" : `/dashboard/maintenance?edit=${o.id}`}
                        className={`${SECONDARY_ACTION_CLASS} flex-1 justify-center`}
                      >
                        {isEditing ? "Close" : "Edit"}
                      </Link>
                      <form action={deleteWorkOrder}>
                        <input type="hidden" name="id" value={o.id} />
                        <SubmitButton
                          className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50"
                          pendingLabel="…"
                        >
                          Delete
                        </SubmitButton>
                      </form>
                    </div>
                    {notifyBuildingKey && (
                      <Link
                        href={`/dashboard/maintenance/notices?from_wo=${o.id}`}
                        className="text-center text-xs font-medium text-brand hover:underline"
                      >
                        Notify the building of this work →
                      </Link>
                    )}
                  </div>
                </div>

                {/* In-app trade dispatch (Option B Slice 5). Premium only; shown
                    per work order. We never move money. The trade quotes, the
                    owner approves a date, the owner pays the trade directly. */}
                {canDispatch &&
                  (() => {
                    const disp = activeDispatchByWo.get(o.id);
                    const sb = standinByWo.get(o.id);
                    return (
                      <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                        {sb && (
                          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                            <p className="text-sm font-medium text-amber-900">{sb.line}</p>
                            {sb.standin ? (
                              <form action={sendToStandin} className="mt-2 flex flex-wrap items-center gap-2">
                                <input type="hidden" name="work_order_id" value={o.id} />
                                <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="Sending…">
                                  Send to {sb.standin.name}
                                </SubmitButton>
                                <span className="text-xs text-amber-900">
                                  {sb.open ? `This takes the job back from ${sb.usualName} and tells them.` : "Your stand-in for this trade."}
                                </span>
                              </form>
                            ) : (
                              <p className="mt-1 text-xs text-amber-900">
                                {sb.open ? "Cancel the dispatch to send it to another trade. " : "Send it to another trade below. "}
                                To make this one tap next time, pick a stand-in for {sb.usualName} under{" "}
                                <a href="#trades" className="font-medium underline">Trades, Edit</a>.
                              </p>
                            )}
                          </div>
                        )}
                        {disp ? (
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                  Trade dispatch
                                </span>
                                <StatusChip tone={chipTone(dispatchStatusTone(disp.dispatch_status))}>
                                  {dispatchStatusLabel(disp.dispatch_status)}
                                </StatusChip>
                              </div>
                              <span className="text-xs text-gray-500">{disp.trade_name_snapshot}</span>
                            </div>
                            {disp.quote_cents != null && (
                              <p className="mt-1 text-xs text-gray-600">
                                Quote: {formatMoneyCents(disp.quote_cents)}
                                {disp.proposed_date ? ` · proposed ${formatDispatchDate(disp.proposed_date)}` : ""}
                              </p>
                            )}
                            {disp.quote_note && (
                              <p className="mt-0.5 text-xs italic text-gray-500">“{disp.quote_note}”</p>
                            )}
                            {disp.scheduled_for && (
                              <p className="mt-1 text-xs text-gray-600">
                                Scheduled: {formatDispatchDate(disp.scheduled_for)}
                              </p>
                            )}
                            {(disp.dispatch_status === "offered" || disp.dispatch_status === "accepted") && (
                              <p className="mt-1 text-xs text-gray-500">
                                Waiting on the trade to{" "}
                                {disp.dispatch_status === "offered" ? "accept the job" : "send a quote"}.
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap items-end gap-2">
                              {disp.dispatch_status === "quoted" && (
                                <form action={approveDispatchSchedule} className="flex items-end gap-2">
                                  <input type="hidden" name="dispatch_id" value={disp.id} />
                                  <div>
                                    <label className={labelCls}>Confirm date</label>
                                    <input
                                      type="date"
                                      name="scheduled_for"
                                      defaultValue={disp.proposed_date ?? ""}
                                      required
                                      className={inputCls}
                                    />
                                  </div>
                                  <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="…">
                                    Approve &amp; schedule
                                  </SubmitButton>
                                </form>
                              )}
                              {disp.dispatch_status === "scheduled" && (
                                <form action={completeDispatch}>
                                  <input type="hidden" name="dispatch_id" value={disp.id} />
                                  <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="…">
                                    Mark complete
                                  </SubmitButton>
                                </form>
                              )}
                              <form action={cancelDispatch}>
                                <input type="hidden" name="dispatch_id" value={disp.id} />
                                <SubmitButton
                                  className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-600 shadow-sm transition hover:bg-gray-50"
                                  pendingLabel="…"
                                >
                                  Cancel dispatch
                                </SubmitButton>
                              </form>
                            </div>

                            {/* S329: trade<->operator question thread + reply. */}
                            {(() => {
                              const thread = dispatchMessagesByDispatch.get(disp.id) ?? [];
                              const needsReply = awaitsOperatorReply(thread);
                              return (
                                <div className="mt-3 border-t border-gray-200 pt-3">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                      Questions
                                    </span>
                                    {needsReply && (
                                      <StatusChip tone={chipTone("amber")}>Awaiting reply</StatusChip>
                                    )}
                                  </div>
                                  {thread.length > 0 ? (
                                    <div className="mt-2 space-y-2">
                                      {thread.map((m) => (
                                        <div key={m.id} className="text-xs">
                                          <span className="font-semibold text-gray-700">
                                            {operatorSenderLabel(m.sender, disp.trade_name_snapshot)}:
                                          </span>{" "}
                                          <span className="whitespace-pre-wrap text-gray-600">{m.body}</span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="mt-1 text-xs text-gray-500">
                                      No questions yet. The trade can ask one from their job link.
                                    </p>
                                  )}
                                  <form action={replyToDispatchQuestion} className="mt-2 space-y-2">
                                    <input type="hidden" name="dispatch_id" value={disp.id} />
                                    <textarea
                                      name="body"
                                      rows={2}
                                      required
                                      maxLength={2000}
                                      placeholder={
                                        needsReply ? "Answer the trade…" : "Send a message to the trade…"
                                      }
                                      className={inputCls}
                                    />
                                    <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="Sending…">
                                      Send reply
                                    </SubmitButton>
                                  </form>
                                </div>
                              );
                            })()}
                          </div>
                        ) : !dispatchTermsAccepted ? (
                          <p className="text-xs text-gray-500">
                            Enable trade dispatch above to send this job to a trade.
                          </p>
                        ) : dispatchableTrades.length > 0 ? (
                          <div className="space-y-2">
                            {!o.description?.trim() && (
                              <p className="text-xs text-amber-700">
                                Add a description (use <span className="font-medium">Edit</span>) so the
                                trade can see what the job is before they accept or quote it.
                              </p>
                            )}
                          <form action={dispatchWorkOrderToTrade} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name="work_order_id" value={o.id} />
                            <div className="min-w-[10rem] flex-1">
                              <label className={labelCls}>Dispatch to a trade</label>
                              <select name="trade_contact_id" required defaultValue="" className={inputCls}>
                                <option value="" disabled>
                                  Choose a trade…
                                </option>
                                {dispatchableTrades.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                    {t.trade_type ? ` (${t.trade_type})` : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="min-w-[10rem] flex-1">
                              <label className={labelCls}>Note to the trade (optional)</label>
                              <input name="operator_note" placeholder="Access details, scope…" className={inputCls} />
                            </div>
                            <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="Sending…">
                              Dispatch
                            </SubmitButton>
                          </form>
                          </div>
                        ) : (
                          <p className="text-xs text-gray-500">
                            Add a trade with an email to dispatch this job.{" "}
                            <a href="#trades" className="font-medium text-brand hover:underline">
                              Manage trades
                            </a>
                          </p>
                        )}
                      </div>
                    );
                  })()}

                {/* Repair scheduling: reconcile supplier windows + tenant availability (S386).
                    S866: a job added to a building visit is booked with that visit. */}
                {o.visit_appointment_id && visitHostTitle.has(o.visit_appointment_id) ? (
                  <p className="mt-2 text-xs text-gray-600">
                    On the building visit for {visitHostTitle.get(o.visit_appointment_id)}
                    {o.scheduled_for ? `, ${o.scheduled_for}` : ""}. Booking, moves and notices follow that visit.
                  </p>
                ) : (
                <SchedulingBlock
                  workOrderId={o.id}
                  appt={appointmentByWo.get(o.id)}
                  isBuildingJob={!o.property_id && !!o.building_key}
                  visitUnits={visitUnitsByWo.get(o.id) ?? []}
                  visitNotices={visitNoticesByWo.get(o.id) ?? []}
                  visitJobs={visitJobsFor(o)}
                  todayIso={bookToday}
                  assignedTradeId={o.trade_contact_id}
                  assignedTradeName={o.trade?.name ?? null}
                  assignedTradeHasRules={(tradeRuleCount.get(o.trade_contact_id ?? "") ?? 0) > 0}
                  inputCls={inputCls}
                  labelCls={labelCls}
                />
                )}

                {/* S882c: how the visit went, return visits, and the tenant's "Is it fixed?". */}
                {!o.visit_appointment_id &&
                  (() => {
                    const oa = appointmentByWo.get(o.id);
                    const od = activeDispatchByWo.get(o.id);
                    const booked =
                      oa && oa.status === "confirmed" && oa.chosen_date
                        ? oa.chosen_date
                        : od && od.dispatch_status === "scheduled" && od.scheduled_for
                          ? od.scheduled_for
                          : isActiveStatus(o.status)
                            ? o.scheduled_for
                            : null;
                    const isBuilding = !o.property_id && !!o.building_key;
                    return (
                      <VisitOutcomePanel
                        workOrderId={o.id}
                        jobStatus={o.status}
                        completedOn={o.completed_on}
                        history={oa?.history ?? []}
                        bookedDay={booked}
                        dispatchId={od?.id ?? null}
                        unitCount={isBuilding ? (visitUnitsByWo.get(o.id) ?? []).length : 1}
                        doneTellsTenant={!isBuilding && !!o.tenancy_id && od?.dispatch_status === "scheduled"}
                        tenantLink={
                          !isBuilding && oa?.tenant_access_token && !isTenantScheduleLinkExpired(oa.token_expires_at ?? null)
                            ? `${APP_ORIGIN}${tenantScheduleLinkPath(oa.tenant_access_token)}`
                            : null
                        }
                        hasTenant={!!o.tenancy_id || isBuilding}
                        isBuilding={isBuilding}
                        today={bookToday}
                        inputCls={inputCls}
                        labelCls={labelCls}
                        buttonCls={SECONDARY_ACTION_CLASS}
                      />
                    );
                  })()}

                {/* Inline edit form */}
                {isEditing && (
                  <form action={updateWorkOrder} className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-2">
                    <input type="hidden" name="id" value={o.id} />
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Title</label>
                      <input name="title" defaultValue={o.title} required className={inputCls} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Description</label>
                      <textarea name="description" defaultValue={o.description ?? ""} rows={2} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Category</label>
                      <select name="category" defaultValue={o.category} className={inputCls}>
                        {WORK_ORDER_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {workOrderCategoryLabel(c)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Priority</label>
                      <select name="priority" defaultValue={o.priority} className={inputCls}>
                        {WORK_ORDER_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {workOrderPriorityLabel(p)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>This expense is for</label>
                      <select
                        name="scope"
                        defaultValue={o.property_id ? "unit" : o.building_key ? "building" : "none"}
                        className={inputCls}
                      >
                        {SCOPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-xs text-gray-500">
                        Shared building costs (gardening, snow, roof) roll up at the building level, not onto one unit.
                      </p>
                    </div>
                    <div>
                      <label className={labelCls}>Unit (for a unit cost)</label>
                      <select name="property_id" defaultValue={o.property_id ?? ""} className={inputCls}>
                        <option value="">None</option>
                        {properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.address}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Building (for a shared cost)</label>
                      <select name="building_key" defaultValue={o.building_key ?? ""} className={inputCls}>
                        <option value="">None</option>
                        {buildingOptions.map((b) => (
                          <option key={b.key} value={b.key}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Tenancy (optional)</label>
                      <select name="tenancy_id" defaultValue={o.tenancy_id ?? ""} className={inputCls}>
                        <option value="">None</option>
                        {tenancies.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Trade (optional)</label>
                      <select name="trade_contact_id" defaultValue={o.trade_contact_id ?? ""} className={inputCls}>
                        <option value="">Unassigned</option>
                        {activeTrades.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.trade_type ? ` (${t.trade_type})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Final cost (optional)</label>
                      <input name="cost" defaultValue={o.cost_cents != null ? (o.cost_cents / 100).toFixed(2) : ""} inputMode="decimal" placeholder="0.00" className={inputCls} />
                    </div>
                    <label className="flex items-center gap-2 self-end text-sm text-gray-700">
                      <input type="checkbox" name="after_hours" defaultChecked={o.after_hours === true} className="h-4 w-4 rounded border-gray-300" />
                      After-hours call-out
                    </label>
                    <div>
                      <label className={labelCls}>Scheduled for (optional)</label>
                      <input type="date" name="scheduled_for" defaultValue={o.scheduled_for ?? ""} className={inputCls} />
                    </div>
                    <div className="sm:col-span-2 border-t border-gray-100 pt-3">
                      <p className="text-xs font-medium text-gray-600">Quote &amp; timeline for the tenant</p>
                      <p className="mt-0.5 text-xs text-gray-500">
                        An estimate and expected dates you can share with the tenant in a message. The
                        owner still pays the trade directly. Vacantless never moves money.
                      </p>
                    </div>
                    <div>
                      <label className={labelCls}>Quote / estimate (optional)</label>
                      <input name="quote" defaultValue={o.quote_cents != null ? (o.quote_cents / 100).toFixed(2) : ""} inputMode="decimal" placeholder="0.00" className={inputCls} />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className={labelCls}>Expected start</label>
                        <input type="date" name="expected_start" defaultValue={o.expected_start ?? ""} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Expected finish</label>
                        <input type="date" name="expected_finish" defaultValue={o.expected_finish ?? ""} className={inputCls} />
                      </div>
                    </div>
                    <div className="flex items-end gap-2 sm:col-span-2">
                      <SubmitButton
                        className={`${PRIMARY_ACTION_CLASS}`}
                        style={{ background: "var(--brand-gradient, var(--brand-color))" }}
                        pendingLabel="Saving…"
                      >
                        Save changes
                      </SubmitButton>
                      <Link href="/dashboard/maintenance" className={SECONDARY_ACTION_CLASS}>
                        Cancel
                      </Link>
                    </div>
                  </form>
                )}
              </Card>
            );
          })
        )}
      </div>

      {/* New work order */}
      {/* S793: the 14-field form folds. It opens from the header button, and by
          itself when there is no repair yet. */}
      <details
        id="new-work-order"
        className="group mt-8 scroll-mt-6"
        open={searchParams.new === "1" || allOrders.length === 0}
      >
        <summary className="mb-3 flex cursor-pointer list-none items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
          <span className="text-gray-400 group-open:rotate-90">›</span>
          New repair
        </summary>
        <Card>
          <form action={createWorkOrder} className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={labelCls}>Title</label>
              <input name="title" required placeholder="e.g. Kitchen faucet leaking" className={inputCls} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>Description (optional)</label>
              <textarea name="description" rows={2} placeholder="What needs doing, access notes, etc." className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Category</label>
              <select name="category" defaultValue="general" className={inputCls}>
                {WORK_ORDER_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {workOrderCategoryLabel(c)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Priority</label>
              <select name="priority" defaultValue="normal" className={inputCls}>
                {WORK_ORDER_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {workOrderPriorityLabel(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>This expense is for</label>
              <select name="scope" defaultValue="unit" className={inputCls}>
                {SCOPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-500">
                Pick a unit below for a unit cost, or a building for a shared cost (gardening, snow,
                roof). Shared costs roll up at the building level, not onto one unit.
              </p>
            </div>
            <div>
              <label className={labelCls}>Unit (for a unit cost)</label>
              <select name="property_id" defaultValue="" className={inputCls}>
                <option value="">None</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.address}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Building (for a shared cost)</label>
              <select name="building_key" defaultValue="" className={inputCls}>
                <option value="">None</option>
                {buildingOptions.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Tenancy (optional)</label>
              <select name="tenancy_id" defaultValue="" className={inputCls}>
                <option value="">None</option>
                {tenancies.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Assign trade (optional)</label>
              <select name="trade_contact_id" defaultValue="" className={inputCls}>
                <option value="">Unassigned</option>
                {activeTrades.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.trade_type ? ` (${t.trade_type})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Final cost (optional)</label>
              <input name="cost" inputMode="decimal" placeholder="0.00" className={inputCls} />
            </div>
            <label className="flex items-center gap-2 self-end text-sm text-gray-700">
              <input type="checkbox" name="after_hours" className="h-4 w-4 rounded border-gray-300" />
              After-hours call-out
            </label>
            <div>
              <label className={labelCls}>Reported on</label>
              <input type="date" name="reported_on" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Scheduled for (optional)</label>
              <input type="date" name="scheduled_for" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Quote / estimate (optional)</label>
              <input name="quote" inputMode="decimal" placeholder="0.00" className={inputCls} />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:col-span-2">
              <div>
                <label className={labelCls}>Expected start (optional)</label>
                <input type="date" name="expected_start" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Expected finish (optional)</label>
                <input type="date" name="expected_finish" className={inputCls} />
              </div>
            </div>
            <div className="sm:col-span-2">
              <SubmitButton
                className={PRIMARY_ACTION_CLASS}
                style={{ background: "var(--brand-gradient, var(--brand-color))" }}
                pendingLabel="Creating…"
              >
                Add repair
              </SubmitButton>
            </div>
          </form>
        </Card>
      </details>

      {/* Trade contacts rolodex */}
      <div id="trades" className="mt-8 scroll-mt-6">
        <SectionHeading>Your trades</SectionHeading>
        <p className="mb-3 text-sm text-gray-600">
          Your own roster of vendors. Add the people you already use; assign them to repairs. You pay your trades directly. Vacantless keeps the list and the history.
        </p>

        {tradeCities.length > 1 && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Link
              href="/dashboard/maintenance#trades"
              className={`rounded-full border px-3 py-1 text-xs font-medium ${!fTradeCity ? "border-brand bg-brand/10 text-brand" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
            >
              All cities
            </Link>
            {tradeCities.map((c) => (
              <Link
                key={c}
                href={`/dashboard/maintenance?tradeCity=${encodeURIComponent(c)}#trades`}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${fTradeCity === c ? "border-brand bg-brand/10 text-brand" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
              >
                {c}
              </Link>
            ))}
          </div>
        )}

        {activeTrades.length === 0 && trades.length === 0 ? null : (
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            {[...trades]
              .filter((t) => !fTradeCity || (t.city ?? "") === fTradeCity)
              .sort((a, b) => (a.city ?? "").localeCompare(b.city ?? "") || a.name.localeCompare(b.name))
              .map((t) => {
              return (
                <Card key={t.id} className={t.archived ? "opacity-60" : ""}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-gray-900">{t.name}</h3>
                        {t.trade_type && <StatusChip tone="info">{t.trade_type}</StatusChip>}
                        {t.city && <StatusChip tone="neutral">{t.city}</StatusChip>}
                        {t.archived && <StatusChip tone="neutral">Archived</StatusChip>}
                      </div>
                      <p className="mt-1 text-xs text-gray-500">
                        {[t.phone, t.email].filter(Boolean).join(" · ") || "No contact details"}
                      </p>
                      {t.note && <p className="mt-1 text-xs text-gray-500">{t.note}</p>}
                      {t.may_enter_alone && <p className="mt-1 text-xs text-gray-500">Can go in on their own when the tenant is out</p>}
                    </div>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-medium text-brand">Edit</summary>
                    <form action={updateTradeContact} className="mt-2 grid gap-2">
                      <input type="hidden" name="id" value={t.id} />
                      <input name="name" defaultValue={t.name} required placeholder="Name" className={inputCls} />
                      <input name="trade_type" defaultValue={t.trade_type ?? ""} placeholder="Trade (e.g. Plumber)" className={inputCls} />
                      <input name="phone" defaultValue={t.phone ?? ""} placeholder="Phone" className={inputCls} />
                      <input name="email" defaultValue={t.email ?? ""} placeholder="Email" className={inputCls} />
                      <input name="city" defaultValue={t.city ?? ""} placeholder="City" className={inputCls} />
                      <input name="note" defaultValue={t.note ?? ""} placeholder="Note" className={inputCls} />
                      <label className="flex items-start gap-2 text-xs text-gray-700">
                        <input type="checkbox" name="may_enter_alone" value="1" defaultChecked={!!t.may_enter_alone} className="mt-0.5" />
                        <span>I authorize this trade to go into a unit on their own when the tenant is out (after a proper notice of entry). Tenants are told who is coming in.</span>
                      </label>
                      <label className="grid gap-1 text-xs text-gray-700">
                        <span>Stand-in for urgent jobs</span>
                        <select name="standin_trade_contact_id" defaultValue={t.standin_trade_contact_id ?? ""} className={inputCls}>
                          <option value="">None</option>
                          {dispatchableTrades
                            .filter((x) => x.id !== t.id)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                                {x.trade_type ? `, ${x.trade_type}` : ""}
                              </option>
                            ))}
                        </select>
                        <span className="text-gray-500">If this trade can&apos;t take an urgent job within an hour, we offer this one. You press Send.</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <SubmitButton className={`${SECONDARY_ACTION_CLASS} justify-center`} pendingLabel="Saving…">
                          Save
                        </SubmitButton>
                      </div>
                    </form>
                    <form action={archiveTradeContact} className="mt-2">
                      <input type="hidden" name="id" value={t.id} />
                      <input type="hidden" name="archived" value={t.archived ? "0" : "1"} />
                      <SubmitButton className="text-xs font-medium text-gray-500 hover:text-gray-700" pendingLabel="…">
                        {t.archived ? "Restore" : "Archive"}
                      </SubmitButton>
                    </form>
                  </details>

                  {/* Directory opt-in (Slice 2): list this private trade in the
                      local network. Only the minimized fields go cross-org; the
                      note stays private. Consent is revocable. */}
                  {!t.archived && (
                    <div className="mt-2 border-t border-gray-100 pt-2">
                      {t.directory_opt_in ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                            <Icons.check className="h-3.5 w-3.5" /> Listed in the network
                          </span>
                          <form action={unlistDirectoryTrade}>
                            <input type="hidden" name="trade_contact_id" value={t.id} />
                            <SubmitButton className="text-xs font-medium text-gray-500 hover:text-gray-700" pendingLabel="…">
                              Remove from network
                            </SubmitButton>
                          </form>
                        </div>
                      ) : (
                        <details>
                          <summary className="cursor-pointer text-xs font-medium text-brand">
                            List in the trade network
                          </summary>
                          <form action={promoteTradeToDirectory} className="mt-2 grid gap-2">
                            <input type="hidden" name="trade_contact_id" value={t.id} />
                            <p className="text-xs text-gray-500">
                              Shows this trade&rsquo;s name, type, and service area to other
                              Vacantless landlords near you. Your private note is never shared.
                              Contact details stay hidden until someone adds them, unless you
                              tick the box below.
                            </p>
                            <input
                              name="service_area"
                              required
                              placeholder="Service area (e.g. Windsor, ON)"
                              className={inputCls}
                            />
                            <input
                              name="blurb"
                              placeholder="Short blurb (optional, e.g. Fast, reliable, fair rates)"
                              className={inputCls}
                            />
                            <label className="flex items-center gap-2 text-xs text-gray-600">
                              <input type="checkbox" name="contact_public" value="1" />
                              Show their phone and email to anyone browsing (otherwise revealed
                              only when a landlord adds them)
                            </label>
                            <SubmitButton className={`${SECONDARY_ACTION_CLASS} justify-center`} pendingLabel="Listing…">
                              List this trade
                            </SubmitButton>
                          </form>
                        </details>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}

        <Card>
          <form action={createTradeContact} className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Name</label>
              <input name="name" required placeholder="e.g. Dave's Plumbing" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Trade (optional)</label>
              <input name="trade_type" placeholder="Plumber, Roofer, HVAC…" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Phone (optional)</label>
              <input name="phone" placeholder="(519) 555-0123" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Email (optional)</label>
              <input name="email" type="email" placeholder="name@example.com" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>City (optional)</label>
              <input name="city" list="trade-cities" placeholder="Toronto, Blue Mountains…" className={inputCls} />
              <datalist id="trade-cities">
                {tradeCities.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>Note (optional)</label>
              <input name="note" placeholder="Rates, hours, who to ask for…" className={inputCls} />
            </div>
            <div className="sm:col-span-2">
              <label className="flex items-start gap-2 text-xs text-gray-700">
                        <input type="checkbox" name="may_enter_alone" value="1" className="mt-0.5" />
                        <span>I authorize this trade to go into a unit on their own when the tenant is out (after a proper notice of entry). Tenants are told who is coming in.</span>
                      </label>
                      
            </div>
            <div className="sm:col-span-2">
              <SubmitButton className={SECONDARY_ACTION_CLASS} pendingLabel="Adding…">
                Add trade contact
              </SubmitButton>
            </div>
          </form>
        </Card>
      </div>

      {/* Trade network — the local directory (Slice 2) */}
      <div id="network" className="mt-8 scroll-mt-6">
        <SectionHeading>Find a trade</SectionHeading>
        <p className="mb-3 text-sm text-gray-600">
          Trades other Vacantless landlords near you already use. Add one to your trades
          and send them jobs from here; you pay them directly and Vacantless never
          handles the money. Listings show where each one came from; we only label
          a trade &ldquo;verified&rdquo; when we have actually vetted them.
        </p>

        {/* Filters */}
        {browse.length > 0 && (
          <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
            {fStatus && fStatus !== "active" && <input type="hidden" name="status" value={fStatus} />}
            {fProperty && <input type="hidden" name="property" value={fProperty} />}
            {fPriority && <input type="hidden" name="priority" value={fPriority} />}
            <div>
              <label className={labelCls}>Trade type</label>
              <select name="dirType" defaultValue={dirType} className={inputCls}>
                <option value="">All types</option>
                {directoryTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Service area</label>
              <input
                name="dirArea"
                defaultValue={searchParams.dirArea ?? ""}
                placeholder="e.g. Windsor"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>City</label>
              <select name="dirCity" defaultValue={dirCity} className={inputCls}>
                {nearCities.size > 0 && <option value="">Near you</option>}
                <option value="__all__">All cities</option>
                {directoryCities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <SubmitButton className={`${SECONDARY_ACTION_CLASS} justify-center`} pendingLabel="…">
              Filter
            </SubmitButton>
            {(dirType || dirArea || dirCity) && (
              <Link href="/dashboard/maintenance#network" className="text-xs font-medium text-brand hover:underline">
                Clear
              </Link>
            )}
          </form>
        )}

        {directoryCards.length === 0 ? (
          <EmptyState
            icon={<Icons.users className="h-5 w-5" />}
            title={browse.length === 0 ? "No trades listed yet" : "No trades match these filters"}
            description={
              browse.length === 0
                ? "As landlords list their trusted trades, they'll show up here. List one of your own from “Your trades” above to seed your local network."
                : "Try a different trade type or area, or clear the filters."
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {directoryCards.map((l) => (
              <Card key={l.id}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-gray-900">{l.business_name}</h3>
                      {l.trade_type && <StatusChip tone="info">{l.trade_type}</StatusChip>}
                      {l.city && <StatusChip tone="neutral">{l.city}</StatusChip>}
                      {l.verified && <StatusChip tone="success">Vacantless-verified</StatusChip>}
                      {l.isOwn && <StatusChip tone="neutral">Your listing</StatusChip>}
                    </div>
                    <p className="mt-1 text-xs font-medium text-gray-500">{l.provenance}</p>
                    {l.score && (
                      <p className="mt-0.5 text-xs font-semibold text-amber-700">★ {l.score}</p>
                    )}
                    {l.service_area && (
                      <p className="mt-0.5 text-xs text-gray-500">{l.service_area}</p>
                    )}
                    {l.blurb && <p className="mt-1 text-sm text-gray-600">{l.blurb}</p>}
                    <p className="mt-1 text-xs text-gray-500">
                      {l.phone || l.email
                        ? [l.phone, l.email].filter(Boolean).join(" · ")
                        : "Contact shared once you add them"}
                    </p>
                  </div>
                </div>
                <div className="mt-3">
                  {l.isOwn ? (
                    l.source_trade_contact_id ? (
                      <form action={unlistDirectoryTrade}>
                        <input type="hidden" name="trade_contact_id" value={l.source_trade_contact_id} />
                        <SubmitButton className="text-xs font-medium text-gray-500 hover:text-gray-700" pendingLabel="…">
                          Remove from network
                        </SubmitButton>
                      </form>
                    ) : null
                  ) : l.isAdded ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <Icons.check className="h-3.5 w-3.5" /> In your trades
                    </span>
                  ) : (
                    <form action={addDirectoryTradeToRolodex}>
                      <input type="hidden" name="directory_trade_id" value={l.id} />
                      <SubmitButton className={`${SECONDARY_ACTION_CLASS} justify-center`} pendingLabel="Adding…">
                        Add to my trades
                      </SubmitButton>
                    </form>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
