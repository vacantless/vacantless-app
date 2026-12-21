import { longDate } from "@/lib/keep-fresh";
import { ownAccountGate } from "@/lib/own-account-gate";
import { SignedPapers } from "@/components/signed-papers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { early } from "@/lib/early";
import {
  fixedTermEndISO,
  TENANCY_STATUSES,
  tenancyStatusLabel,
  tenancyErrorMessage,
  formatRentCents,
  MAX_TENANTS_PER_TENANCY,
} from "@/lib/tenancy";
import {
  PageHeader,
  StatusChip,
  tenancyStatusTone,
  SECONDARY_ACTION_CLASS,
} from "@/components/ui";
import { Icons } from "@/components/icons";
import { CollapsibleSection } from "@/components/collapsible-section";
import { LTB_CHECK_BEFORE_SERVING } from "@/lib/ltb-check";
import {
  updateTenancy,
  endTenancy,
  deleteTenancy,
  addTenant,
  removeTenant,
  makePrimaryTenant,
  recordRentIncrease,
  watchLease,
  setRenewalAutopilot,
  requestRenewalCheckin,
  recordMoveOut,
  serveN1,
  fileN1Pdf,
} from "../actions";
import {
  createRotessaCustomer,
  createRotessaSchedule,
  linkRotessaCustomer,
  stopRotessaRent,
  scheduleRotessaRentStop,
  cancelScheduledRotessaRentStop,
} from "../rotessa-actions";
import { loadRotessaConn, fetchRotessaRentSummary, rotessaLastPaymentOptions } from "@/lib/rotessa-rent";
import { defaultFirstProcessDate, minProcessDate, formatProcessDate } from "@/lib/rotessa";
import TenancyStripeRentSection, {
  type TenancyStripeRentView,
} from "@/components/tenancy-stripe-rent-section";
import { getStripe } from "@/lib/stripe";
import { shouldPromptRentRailSync, subscriptionIsLive, upcomingChargeDates, reusableSetupLink, billedDiffersFromRent } from "@/lib/stripe-connect";
import { fetchRentPaymentSummary } from "@/lib/stripe-rent-stop";
import TenancyNsfCharges from "@/components/tenancy-nsf-charges";
import type { NsfChargeRow } from "@/lib/nsf-charge";
import { recordPayment, deletePayment } from "../payment-actions";
import { reportTenancyIssue, generateTenantReportLink } from "../maintenance-actions";
import { CopyLinkButton } from "@/components/copy-link-button";
import { createTenantPage } from "../tenant-page-actions";
import { MOVE_IN_CHECKLIST, checklistProgress, tenantPagePath } from "@/lib/tenant-page";
import { tenantReportPath } from "@/lib/incident-reports";
import {
  cancelScheduledTenantMessage,
  enqueueTenantMessageForUndo,
  flushScheduledTenantMessage,
  sendShowingHeadsUp,
  sendTenantMessage,
} from "../comms-actions";
import { deriveComingVacant } from "@/lib/coming-vacant";
import { updateStripeRentAmount } from "../stripe-rent-actions";
import {
  WORK_ORDER_CATEGORIES,
  WORK_ORDER_PRIORITIES,
  workOrderCategoryLabel,
  workOrderPriorityLabel,
  workOrderStatusLabel,
  workOrderStatusTone,
  workOrderPriorityTone,
  workOrderErrorMessage,
  isActiveStatus,
  maintenanceTemplateNameForStatus,
  statusOffersTenantUpdate,
  findTemplateIdByName,
  tenantScheduleDetails,
} from "@/lib/work-orders";
import {
  PAYMENT_METHODS,
  paymentMethodLabel,
  paymentErrorMessage,
  formatMoneyCents,
  formatPeriodMonth,
  reconcilePayments,
  type PaymentRow,
} from "@/lib/payments";
import { channelLabel, commsErrorMessage, formatCommsDateTime } from "@/lib/tenant-comms";
import {
  UNDO_WINDOW_SECONDS,
  tenantCommsOutboxEnabled,
} from "@/lib/tenant-comms-schedule";
import { getCurrentOrg } from "@/lib/org";
import { canUseSms, canUseMarketRent, PAD_PLAN_LINE, PAD_PLAN_HREF } from "@/lib/billing";
import TenantMessageComposer, {
  type ComposerTenant,
  type ComposerTemplate,
} from "@/components/tenant-message-composer";
import {
  TenancyLeaseSection,
  type LeaseDocView,
  type LeaseSignerView,
} from "@/components/tenancy-lease-section";
import type {
  WizardClause,
  LeaseSeedInfo,
} from "@/components/lease-clause-wizard";
import {
  resolveCurrentClauses,
  buildLeaseVars,
  seedSelectionFromSnapshot,
  type ExecutedClauseRef,
  type ClauseRowLike,
  type ClauseVersionRowLike,
  type RiskLevel,
} from "@/lib/clauses";
import { deriveRentIncrease, lastIncreaseUnknown } from "@/lib/rent-increase";
import { loadGuidelineLookup } from "@/lib/guideline-server";
import {
  deriveRenewalCheckin,
  n1ServedForCurrentCycle,
  n1FiledForCurrentCycle,
} from "@/lib/renewal";
import type { N1Snapshot } from "@/lib/n1-render";
import { RentIncreaseCard } from "@/components/rent-increase-card";
import { RentIncreaseMarketNote } from "@/components/rent-increase-market-note";
import { deriveRentIncreaseMarketContext } from "@/lib/rent-increase-market";
import { RentReconciliationFields } from "@/components/rent-reconciliation-fields";
import {
  hasConfirmedRentLedger,
  leaseTermShiftEnabled,
} from "@/lib/rent-adjustments-server";
import {
  benchmarksFor,
  cityFromBenchmarkAddress,
} from "@/lib/rent-benchmarks";
import {
  ownComps,
  suggestRentRange,
  type ActiveListingComp,
  type LeasedOutcomeComp,
  type MarketRentSuggestion,
} from "@/lib/market-rent";
import {
  pickDefaultOpenSection,
  type LeaseDocStatusLabel,
  type RentCollectionStatusLabel,
} from "@/lib/tenancy-section";
import {
  TenancyDocumentsSection,
  type DocumentView,
  type DocumentTenantOption,
  type InAppLeaseView,
} from "./documents-section";
import {
  TenancyN4Section,
  type N4NoticeView,
} from "./n4-section";
import { TenancyN12Section, type N12NoticeView } from "./n12-section";
import { TenancyN13Section, type N13NoticeView } from "./n13-section";
import { TenancyN6Section, type N6NoticeView } from "./n6-section";
import { TenancyL1Section } from "./l1-section";
import { TenancyL9Section } from "./l9-section";
import { TenancyL10Section } from "./l10-section";
import { computeL9 } from "@/lib/l9";
import { TenancyN5Section, type N5NoticeView } from "./n5-section";
import { TenancyL2Section, type L2NoticeView } from "./l2-section";
import { TenancyN8Section, type N8NoticeView } from "./n8-section";
import { findLatePeriods } from "@/lib/n8";
import { earliestL2FilingDate, l2LandlordPrefill, type L2NoticeSnap } from "@/lib/l2";
import { createDocumentDownloadUrls } from "@/lib/documents-server";
import {
  TenancyInsuranceSection,
  type InsuranceView,
} from "./insurance-section";
import { insuranceStatusFor } from "@/lib/tenancy-insurance";
import {
  TenancyViolationSection,
  type ViolationView,
} from "./violation-section";
import { followupStatusFor } from "@/lib/lease-violations";
import {
  TenancyInspectionSection,
  type ChecklistItemRow,
  type InspectionView,
} from "./inspection-section";
import {
  TenancyUtilitySection,
  type UtilityTaskView,
} from "./utility-tasks-section";
import { dueStatusFor } from "@/lib/property-inspections";
import { envFlagEnabled } from "@/lib/auto-listing-copy";
import { availableReceiptYears, defaultReceiptYear } from "@/lib/rent-receipt";
import {
  shareLinkStatus,
  executedLeaseVaultEntries,
  partitionVaultDocuments,
} from "@/lib/documents";
import { personDisplayName } from "@/lib/persons";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { requestNow } from "@/lib/request-time";

export const dynamic = "force-dynamic";

type Tenant = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
  sms_opt_out: boolean;
};
type Tenancy = {
  id: string;
  status: string;
  rent_cents: number | null;
  deposit_cents: number | null;
  start_date: string;
  end_date: string | null;
  term_months: number | null;
  last_rent_increase_date: string | null;
  payment_notes: string | null;
  move_in_notes: string | null;
  notes: string | null;
  lead_id: string | null;
  rotessa_customer_id: string | null;
  rotessa_customer_synced_at: string | null;
  rotessa_schedule_id: string | null;
  rotessa_schedule_synced_at: string | null;
  stripe_customer_id: string | null;
  stripe_payment_method_id: string | null;
  stripe_mandate_status: string | null;
  stripe_setup_session_id: string | null;
  stripe_rent_synced_at: string | null;
  stripe_rent_amount_synced_cents: number | null;
  stripe_subscription_id: string | null;
  stripe_subscription_status: string | null;
  rent_stop_after: string | null;
  report_token: string | null;
  tenant_page_token: string | null;
  renewal_autopilot: boolean | null;
  renewal_intent: string | null;
  renewal_intent_at: string | null;
  renewal_intent_requested_at: string | null;
  renewal_intent_token: string | null;
  move_out_date: string | null;
  move_out_source: string | null;
  n1_served_at: string | null;
  n1_served_method: string | null;
  n1_effective_date: string | null;
  n1_filed_document_id: string | null;
  electronic_service_consent: boolean | null;
  n1_snapshot: N1Snapshot | null;
  property: {
    id: string;
    address: string;
    beds: number | null;
    rent_control_exempt: boolean | null;
    first_occupancy_date: string | null;
    status: string | null;
    available_date: string | null;
    viewing_earliest_date: string | null;
  } | null;
  tenants: Tenant[];
};

type Payment = {
  id: string;
  amount_cents: number;
  method: string;
  paid_on: string;
  period_month: string | null;
  reference: string | null;
  note: string | null;
};

type TenantMessageRow = {
  id: string;
  channel: string;
  subject: string | null;
  body: string;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  created_at: string;
};

type ScheduledTenantMessageRow = {
  id: string;
  channel: string;
  subject: string | null;
  body: string;
  scheduled_send_at: string;
  origin: string;
  created_at: string;
};

const labelCls = "mb-1 block text-xs font-medium text-gray-600";
const inputCls = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

function dollars(cents: number | null): string {
  return cents != null ? (cents / 100).toString() : "";
}

const FLASH: Record<string, string> = {
  saved: "Tenancy saved.",
  created: "Tenancy created.",
  ended: "Tenancy marked ended.",
};
// Lease-document outcomes (?lease=...). `generated`/`deleted` are success-toned;
// the rest are errors handled below.
const LEASE_SUCCESS: Record<string, string> = {
  generated: "Lease generated from your current clause library.",
  deleted: "Lease document deleted.",
  sent: "Lease sent for signature. Each signer has a private signing link.",
  withdrawn: "Lease withdrawn back to draft. You can edit and resend it.",
};
const LEASE_ERROR: Record<string, string> = {
  noclauses:
    "Add at least one clause in Settings → Lease Clauses before generating a lease.",
  noselection:
    "Select at least one clause to include before generating the lease.",
  notfound: "That tenancy could no longer be found.",
  error: "Something went wrong generating the lease. Please try again.",
  notdraft: "That lease was already sent. Refresh to see its signing status.",
  incomplete:
    "Fill every {{value}} in the lease before sending it for signature.",
  cannotwithdraw:
    "This lease can't be withdrawn. Someone has already signed it. Generate a new version to make changes.",
};
const TENANT_FLASH: Record<string, string> = {
  added: "Tenant added.",
  removed: "Tenant removed.",
  primary: "Primary tenant updated.",
};
// Manual payment outcomes (?paid=...). `recorded`/`deleted` are success-toned;
// the rest are validation errors handled by paymentErrorMessage.
const PAYMENT_FLASH: Record<string, string> = {
  recorded: "Payment recorded.",
  deleted: "Payment removed.",
};
// Maintenance "Report an issue" outcome (?wo=...). `reported` is success-toned;
// the rest are validation errors handled by workOrderErrorMessage.
const WO_FLASH: Record<string, string> = {
  reported: "Repair issue logged. Track it in Repairs.",
};
// Map the lib/work-orders tone vocabulary onto the shared StatusChip ChipTone.
function woChipTone(
  tone: string,
): "neutral" | "info" | "success" | "warn" | "danger" {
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
// Rotessa customer-creation outcomes (?rotessa=...). `created`/`already` are
// success-toned; the rest are errors.
const ROTESSA_SUCCESS: Record<string, string> = {
  created: "Rotessa customer created from the primary tenant. You can now set up rent collection for this tenancy.",
  already: "This tenancy already has a Rotessa customer.",
  scheduled: "Monthly rent schedule created in Rotessa. Payments will run automatically on the schedule.",
  schedalready: "This tenancy already has a rent schedule.",
  linked: "Linked to the existing Rotessa customer. They have no single rent schedule in Rotessa yet, so set one up below.",
  linkedsched: "Linked to the existing Rotessa customer and their rent schedule.",
  stopped: "Rotessa rent stopped. The schedule was deleted in Rotessa, so no more payments will be pulled.",
  nothingtostop: "There is no Rotessa rent schedule running on this tenancy.",
  stopscheduled: "Last payment saved. Rotessa rent stops on its own once that payment is taken.",
  stopcleared: "Rent keeps collecting on Rotessa as before.",
};
const ROTESSA_ERROR: Record<string, string> = {
  // S868e: PAD rent is on paid plans (lib/billing PAD_PLAN_LINE).
  plan: PAD_PLAN_LINE,
  notconnected: "Connect your Rotessa account in Settings before creating a customer.",
  noprimary: "This tenancy needs a primary tenant first.",
  noname: "Give the primary tenant a name before creating a Rotessa customer.",
  decfail: "We couldn't read your stored Rotessa key. Reconnect it in Settings.",
  createfail: "Rotessa couldn't create the customer. Check your connection in Settings and try again.",
  forbidden: "You don't have permission to manage rent collection.",
  nocustomer: "Create the Rotessa customer first, then set up the rent schedule.",
  norent: "Set a monthly rent amount on this tenancy before scheduling rent.",
  baddate: "Pick a first payment date at least 2 business days from today.",
  schedfail: "Rotessa couldn't create the rent schedule. The tenant may still need to authorize their bank in Rotessa. Check Settings and try again.",
  linkbademail: "Enter the email the tenant uses in Rotessa.",
  linknomatch: "No Rotessa customer has that email. Check it in your Rotessa customers list.",
  linkmany: "More than one Rotessa customer has that email. Archive the extra one in Rotessa, then try again.",
  linkarchived: "That Rotessa customer is archived. Unarchive them in Rotessa first.",
  linktaken: "That Rotessa customer is already linked to another tenancy.",
  linklistfail: "We couldn't read your Rotessa customers. Re-test the connection in Settings.",
  linknotconnected: "Connect your Rotessa account in Settings first.",
  stopfail: "Rotessa didn't delete the schedule, so rent is still running. A payment already in progress can't be stopped.",
  archivefail: "Rotessa didn't archive the customer.",
  nonext: "We couldn't read the next Rotessa payment date. Try again.",
  badlastdate: "Pick one of the listed payment dates.",
  keepended: "This tenancy has ended, so rent can't go back to collecting with no end.",
  endnonext: "We couldn't save that last payment with Rotessa, so the tenancy was not ended.",
  endstopfail: "Rotessa didn't stop the rent, so the tenancy was not ended.",
  stopfirst: "Stop the Rotessa rent schedule before deleting this tenancy.",
};
// Stripe Connect rent outcomes (?striperent=...). `synced` is success-toned.
const STRIPE_RENT_SUCCESS: Record<string, string> = {
  synced: "Stripe rent status refreshed.",
  linkready: "The bank link is ready below. Copy it and send it to your tenant.",
  subscribed: "Monthly rent scheduled. Stripe will bill the saved bank account automatically.",
  subsynced: "Subscription status refreshed.",
  subadopted: "Monthly rent was already set up at Stripe for this tenant. It is showing here now. No second debit was made.",
  stopped: "Monthly rent stopped. No more debits will run. The bank authorization is kept, so you can restart rent any time.",
  nothingtostop: "There was no active monthly rent to stop.",
  stopscheduled: "Done. Rent keeps collecting through the last payment you picked, then stops on its own once that payment goes through.",
  stopcleared: "The scheduled stop is cancelled. Monthly rent carries on.",
};
const STRIPE_RENT_ERROR: Record<string, string> = {
  // S868e: PAD rent is on paid plans (lib/billing PAD_PLAN_LINE).
  plan: PAD_PLAN_LINE,
  notconfigured: "Payments aren't configured on this deployment yet.",
  notconnected: "Set up Stripe rent collection in Settings first.",
  notready: "Finish your Stripe onboarding in Settings. It can't collect payments yet.",
  noprimary: "This tenancy needs a primary tenant first.",
  noname: "Give the primary tenant a name before starting Stripe authorization.",
  noemail: "The primary tenant needs an email. Bank mandates and notices are sent there.",
  nosession: "Start the bank authorization before refreshing.",
  createfail: "Stripe couldn't start the authorization. Try again.",
  linkfail: "Stripe couldn't create the authorization link. Try again.",
  syncfail: "We couldn't refresh the Stripe status just now. Try again.",
  forbidden: "You don't have permission to manage rent collection.",
  subalready: "This tenancy already has a rent subscription.",
  nocustomer: "Authorize the tenant's bank account before scheduling rent.",
  nomandate: "The tenant needs to authorize their bank (mandate) before scheduling rent.",
  reauthorize: "This bank authorization was made before monthly rent could use it. Send the tenant the bank link again, then schedule rent.",
  nopm: "No saved payment method yet. Finish the bank authorization first.",
  norent: "Set a monthly rent amount on this tenancy before scheduling rent.",
  baddate: "Pick a first charge date at least 2 business days from today.",
  subfail: "Stripe couldn't create the rent subscription. Try again.",
  mandatecheck: "We couldn't check the bank authorization with Stripe just now, so rent was not scheduled. Try again in a minute.",
  useend: "Nothing was saved. Monthly rent is still collecting, so this can't be set to Ended here. Use End tenancy below. It stops the rent too.",
  subsavefail: "Stripe set up the monthly rent, but we couldn't save it here. Press Set up monthly rent again. It will find the one Stripe has, and no second debit is made.",
  nosub: "Set up the monthly rent subscription before refreshing.",
  stopfail: "Stripe couldn't stop the monthly rent just now. Nothing changed. Try again.",
  endstopfail: "This tenancy was not ended. Stripe couldn't stop its monthly rent debit, and we won't end a tenancy while the debit is still running. Try again.",
  badlastdate: "That last payment date isn't one of this tenancy's upcoming payment dates. Nothing changed. Pick one from the list.",
  nonext: "We couldn't read the next payment date from Stripe just now. Nothing changed. Try again, or stop rent now.",
  endnonext: "This tenancy was not ended. We couldn't read the next payment date from Stripe to set the last payment. Try again, or choose to stop rent now.",
  keepended: "This tenancy has ended, so rent can't go back to collecting every month. It takes the last payment and stops, or you can stop it now.",
  stopfirst: "Stop the monthly rent first (Rent collection, Stop monthly rent). Then you can delete this tenancy.",
};

export default async function TenancyDetailPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{
      saved?: string;
      created?: string;
      // Set when creating this tenancy took its rental off the public page (B2).
      offmarket?: string;
      // S834a: the tenancy was added for rent collection (typed address).
      rent?: string;
      ended?: string;
      tenant?: string;
      err?: string;
      rotessa?: string;
      striperent?: string;
      nsf?: string;
      rentstopped?: string;
      rentstopafter?: string;
      serve?: string;
      renewal?: string;
      moveout?: string;
      reason?: string;
      paid?: string;
      msg?: string;
      n12?: string;
      l1?: string;
      l9?: string;
      l10?: string;
      n13?: string;
      n6?: string;
      n5?: string;
      l2?: string;
      n8?: string;
      s?: string;
      k?: string;
      f?: string;
      lease?: string;
      wo?: string;
      wo_msg?: string;
      wo_id?: string;
      report?: string;
      tenantpage?: string;
      docs?: string;
      increase?: string;
      insurance?: string;
      violation?: string;
      inspection?: string;
      checklist?: string;
      utility?: string;
      n4?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const supabase = createClient();
  const { data } = await supabase
    .from("tenancies")
    .select(
      "id, organization_id, status, rent_cents, deposit_cents, start_date, end_date, term_months, last_rent_increase_date, payment_notes, move_in_notes, notes, lead_id, rotessa_customer_id, rotessa_customer_synced_at, rotessa_schedule_id, rotessa_schedule_synced_at, stripe_customer_id, stripe_payment_method_id, stripe_mandate_status, stripe_setup_session_id, stripe_rent_synced_at, stripe_rent_amount_synced_cents, stripe_subscription_id, stripe_subscription_status, rent_stop_after, renewal_autopilot, renewal_intent, renewal_intent_at, renewal_intent_requested_at, renewal_intent_token, move_out_date, move_out_source, n1_served_at, n1_served_method, n1_effective_date, n1_filed_document_id, electronic_service_consent, n1_snapshot, report_token, tenant_page_token, property:properties(id, address, beds, rent_control_exempt, first_occupancy_date, status, available_date, viewing_earliest_date), tenants(id, name, email, phone, is_primary, sms_opt_out)",
    )
    .eq("id", params.id)
    .maybeSingle();

  if (!data) notFound();
  // S879c: a record from another account of this login opens in its own account.
  const ownGate = await ownAccountGate((data as { organization_id?: string | null }).organization_id);
  if (ownGate) return ownGate;
  const t = data as unknown as Tenancy;
  const tenants = (t.tenants ?? [])
    .slice()
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
  const primary = tenants.find((x) => x.is_primary) ?? tenants[0] ?? null;
  const org = await getCurrentOrg();
  if (!org) return null;
  // S839c: these do not depend on each other, so they start together here
  // and are awaited where they are used (lib/early.ts).
  const rotessaRowsEarly = early(supabase
    .from("rotessa_accounts")
    .select("connection_status, api_key_encrypted")
    .eq("organization_id", org.id)
    .limit(1));
  const stripeConnectRowsEarly = early(supabase
    .from("stripe_connect_accounts")
    .select("connected_account_id, country, charges_enabled, onboarding_state")
    .eq("organization_id", org.id)
    .limit(1));
  const nsfDataEarly = early(supabase
    .from("tenancy_nsf_charges")
    .select("id, incurred_on, bank_charge_cents, admin_charge_cents, note, source, paid_at")
    .eq("tenancy_id", t.id)
    .order("incurred_on", { ascending: false })
    .limit(50));
  const paymentRowsEarly = early(supabase
    .from("rent_payments")
    .select("id, amount_cents, method, paid_on, period_month, reference, note")
    .eq("tenancy_id", t.id)
    .order("paid_on", { ascending: false })
    .order("created_at", { ascending: false }));
  const woRowsEarly = early(supabase
    .from("work_orders")
    .select(
      "id, title, status, priority, category, scheduled_for, quote_cents, expected_start, expected_finish, trade:trade_contacts(name)",
    )
    .eq("tenancy_id", t.id)
    .order("created_at", { ascending: false }));
  const templateRowsEarly = early(supabase
    .from("tenant_message_templates")
    .select("id, name, channel, subject, body")
    .eq("organization_id", org.id)
    .order("name", { ascending: true }));
  const n4RowsEarly = early(supabase
    .from("notices")
    .select(
      "id, status, service_token, total_owing_cents, termination_date, created_at, filed_document_id",
    )
    .eq("tenancy_id", params.id)
    .eq("type", "N4")
    .order("created_at", { ascending: false }));
  const n12RowsEarly = early(supabase
    .from("notices")
    .select("id, status, termination_date, total_owing_cents, created_at, compensationRequired:snapshot->compensationRequired")
    .eq("tenancy_id", params.id)
    .eq("type", "N12")
    .order("created_at", { ascending: false }));
  const n13RowsEarly = early(supabase
    .from("notices")
    .select("id, status, termination_date, total_owing_cents, created_at, compensationRequired:snapshot->compensationRequired, reason:snapshot->reason")
    .eq("tenancy_id", params.id)
    .eq("type", "N13")
    .order("created_at", { ascending: false }));
  const n5RowsEarly = early(supabase
    .from("notices")
    .select("id, status, termination_date, created_at")
    .eq("tenancy_id", params.id)
    .eq("type", "N5")
    .order("created_at", { ascending: false }));
  const n6RowsEarly = early(supabase
    .from("notices")
    .select("id, status, termination_date, created_at")
    .eq("tenancy_id", params.id)
    .eq("type", "N6")
    .order("created_at", { ascending: false }));
  const n8RowsEarly = early(supabase
    .from("notices")
    .select("id, status, termination_date, created_at")
    .eq("tenancy_id", params.id)
    .eq("type", "N8")
    .order("created_at", { ascending: false }));
  const l2RowsEarly = early(supabase
    .from("notices")
    .select("id, type, status, termination_date, snapshot")
    .eq("tenancy_id", params.id)
    .in("type", ["N5", "N6", "N8", "N12", "N13"])
    .in("status", ["served", "filed"])
    .order("created_at", { ascending: false })
    .limit(10));
  const guidelineLookupEarly = early(loadGuidelineLookup(supabase));
  const messageRowsEarly = early(supabase
    .from("tenant_messages")
    .select(
      "id, channel, subject, body, recipient_count, sent_count, failed_count, skipped_count, created_at",
    )
    .eq("tenancy_id", t.id)
    .order("created_at", { ascending: false })
    .limit(20));
  const leaseRowsEarly = early(supabase
    .from("lease_documents")
    .select("id, title, status, assembled_body, executed_clause_versions, created_at, executed_at")
    .eq("tenancy_id", t.id)
    .order("created_at", { ascending: false }));
  const clauseRowsEarly = early(supabase
    .from("lease_clauses")
    .select("id, key, title, applicable_to, category, risk_level, notes_for_landlord")
    .eq("organization_id", org.id)
    .order("category", { ascending: true })
    .order("key", { ascending: true }));
  const clauseVersionRowsEarly = early(supabase
    .from("lease_clause_versions")
    .select("id, clause_id, version, is_current, body")
    .eq("organization_id", org.id));
  const checklistRowsEarly = early(supabase
    .from("tenant_checklist")
    .select("item_key")
    .eq("tenancy_id", t.id));
  const insRowsEarly = early(supabase
    .from("tenancy_insurance")
    .select(
      "id, provider, policy_number, coverage_amount_cents, effective_date, expiry_date, notes",
    )
    .eq("tenancy_id", t.id)
    .order("expiry_date", { ascending: true }));
  const vioRowsEarly = early(supabase
    .from("tenancy_violations")
    .select(
      "id, violation_type, occurred_on, description, notice_type, notice_served_on, remedy_due_on, status, resolved_on, notes",
    )
    .eq("tenancy_id", t.id)
    .order("created_at", { ascending: false }));
  const inspRowsEarly = early(supabase
    .from("tenancy_inspections")
    .select(
      "id, inspection_type, scheduled_for, status, completed_on, condition_notes, notes",
    )
    .eq("tenancy_id", t.id)
    .order("created_at", { ascending: false }));
  const checklistEnabled = envFlagEnabled(process.env.MOVE_IN_CHECKLIST_ENABLED);

  // The selected org's Rotessa connection state. We surface whether rent
  // collection is connected so the Rent-collection card below can show the
  // right call-to-action; the stored key is never read here.
  const { data: rotessaRows } = await rotessaRowsEarly;
  const rotessaRow = rotessaRows?.[0] as
    | { connection_status: string; api_key_encrypted: string | null }
    | undefined;
  const rotessaConnected = !!rotessaRow?.api_key_encrypted;
  const rotessaStatus = rotessaRow?.connection_status ?? "not_connected";
  // S798: Amount / Last payment / Next payment for Rotessa, read live.
  const rotessaConn = t.rotessa_customer_id && rotessaConnected ? await loadRotessaConn(supabase, org.id) : null;
  const rotessaSummary = await fetchRotessaRentSummary(rotessaConn, t.rotessa_customer_id, t.rotessa_schedule_id);
  const rotessaLive = !!t.rotessa_schedule_id;
  const rotessaLastOptions = rotessaLastPaymentOptions(rotessaSummary, 12).map((iso) => ({
    iso,
    label: formatProcessDate(iso),
  }));

  // The selected org's Stripe Connect rent rail state (sibling of Rotessa).
  // Drives the Stripe rent-collection section below.
  const { data: stripeConnectRows } = await stripeConnectRowsEarly;
  const stripeConnectRow = stripeConnectRows?.[0] as
    | { connected_account_id: string; country: string | null; charges_enabled: boolean; onboarding_state: string }
    | undefined;
  // S796: amount, last payment and next payment, read live from Stripe.
  const rentSummary = await fetchRentPaymentSummary(
    stripeConnectRow?.connected_account_id,
    t.stripe_subscription_id,
  );
  const rentLive = subscriptionIsLive(t.stripe_subscription_status) && !!t.stripe_subscription_id;
  // S835c: NSF charges on this tenancy, newest first.
  const { data: nsfData } = await nsfDataEarly;
  const nsfRows = (nsfData ?? []) as NsfChargeRow[];
  // S835b (finding 4): the bank link waiting on the tenant, shown with a Copy
  // button. Read from Stripe only while the authorization is pending.
  let bankLink: { url: string; expiresLabel: string | null } | null = null;
  let bankLinkGone = false;
  if (t.stripe_mandate_status === "pending" && t.stripe_setup_session_id && stripeConnectRow?.connected_account_id) {
    const stripeForLink = getStripe();
    if (stripeForLink) {
      try {
        const sess = await stripeForLink.checkout.sessions.retrieve(
          t.stripe_setup_session_id,
          {},
          { stripeAccount: stripeConnectRow.connected_account_id },
        );
        const link = reusableSetupLink(sess, Math.floor(requestNow() / 1000));
        if (link) {
          bankLink = {
            url: link.url,
            expiresLabel: link.expiresAtUnix
              ? new Date(link.expiresAtUnix * 1000).toLocaleString("en-CA", {
                  timeZone: DEFAULT_TIME_ZONE,
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })
              : null,
          };
        } else if (sess.status !== "complete") {
          bankLinkGone = true;
        }
      } catch {
        // Stripe could not be read: the card falls back to its buttons.
      }
    }
  }
  const stripeRentView: TenancyStripeRentView = {
    bankLinkUrl: bankLink?.url ?? null,
    bankLinkExpiresLabel: bankLink?.expiresLabel ?? null,
    bankLinkGone,
    billedLabel: rentSummary?.billedCents != null ? formatRentCents(rentSummary.billedCents) : null,
    billedDiffers: rentLive && billedDiffersFromRent(rentSummary?.billedCents, t.rent_cents),
    tenancyId: t.id,
    primaryName: primary?.name ?? null,
    primaryHasEmail: !!primary?.email,
    country: stripeConnectRow?.country ?? null,
    connectExists: !!stripeConnectRow?.connected_account_id,
    connectReady: !!stripeConnectRow?.charges_enabled,
    mandateStatus: t.stripe_mandate_status ?? "none",
    paymentMethodId: t.stripe_payment_method_id,
    syncedAt: t.stripe_rent_synced_at,
    stripeConfigured: !!getStripe(),
    rentCents: t.rent_cents,
    rentLabel: formatRentCents(t.rent_cents),
    subscriptionId: t.stripe_subscription_id,
    subscriptionStatus: t.stripe_subscription_status,
    firstChargeDefault: defaultFirstProcessDate(new Date().toISOString().slice(0, 10)),
    firstChargeMin: minProcessDate(new Date().toISOString().slice(0, 10)),
    firstChargeHint: formatProcessDate(defaultFirstProcessDate(new Date().toISOString().slice(0, 10))),
    nextChargeLabel: rentSummary?.nextChargeIso ? formatProcessDate(rentSummary.nextChargeIso) : null,
    lastPaymentLabel: rentSummary?.lastPaymentIso ? formatProcessDate(rentSummary.lastPaymentIso) : null,
    lastPaymentAmountLabel:
      rentSummary?.lastPaymentCents != null ? formatRentCents(rentSummary.lastPaymentCents) : null,
    lastPaymentState: rentSummary?.lastPaymentState ?? null,
    stopAfterLabel: t.rent_stop_after ? formatProcessDate(t.rent_stop_after) : null,
    stopAfterIso: t.rent_stop_after,
    lastPaymentOptions: upcomingChargeDates(rentSummary?.nextChargeIso, rentSummary?.anchorDay, 12).map(
      (iso) => ({ iso, label: formatProcessDate(iso) }),
    ),
  };
  const endLastPaymentOptions = rentLive ? stripeRentView.lastPaymentOptions : rotessaLastOptions;
  const todayIso = new Date().toISOString().slice(0, 10);
  const defaultProcessDate = defaultFirstProcessDate(todayIso);
  const minProcDate = minProcessDate(todayIso);
  const thisMonth = todayIso.slice(0, 7); // "YYYY-MM" for the period <input type="month">
  const rentRailSyncPrompt = shouldPromptRentRailSync({
    subscriptionId: t.stripe_subscription_id,
    subscriptionStatus: t.stripe_subscription_status,
    newAmountCents: t.n1_snapshot?.newRentCents ?? null,
    syncedAmountCents: t.stripe_rent_amount_synced_cents,
    effectiveIso: t.n1_snapshot?.effectiveDate ?? null,
    recordedEffectiveIso: t.last_rent_increase_date,
    todayIso,
  });
  const rentRailSyncTenantName = primary?.name?.trim() || "This tenant";
  const rentRailSyncNewRent =
    t.n1_snapshot?.newRent?.trim() ||
    (t.n1_snapshot?.newRentCents != null
      ? formatRentCents(t.n1_snapshot.newRentCents)
      : "");
  const rentRailSyncEffectiveDate = t.n1_snapshot?.effectiveDate ?? "";

  // Manual rent payments recorded against this tenancy (newest first). RLS
  // scopes to this org. We reconcile them against the monthly rent below.
  const { data: paymentRows } = await paymentRowsEarly;
  const payments = (paymentRows ?? []) as Payment[];
  const reconciliation = reconcilePayments(
    payments.map((p): PaymentRow => ({ amount_cents: p.amount_cents, period_month: p.period_month })),
    t.rent_cents,
  );
  // Annual rent-receipt (S382): years with logged payments, for the picker; the
  // receipt itself is rendered by the /receipt route from the same ledger.
  const receiptYears = availableReceiptYears(
    payments.map((p) => ({
      amount_cents: p.amount_cents,
      method: p.method,
      paid_on: p.paid_on,
      period_month: p.period_month,
      reference: null,
      note: null,
    })),
  );
  const receiptDefaultYear = defaultReceiptYear(
    payments.map((p) => ({
      amount_cents: p.amount_cents,
      method: p.method,
      paid_on: p.paid_on,
      period_month: p.period_month,
      reference: null,
      note: null,
    })),
    Number(
      new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" }).slice(0, 4),
    ),
  );

  // Maintenance work orders logged against this tenancy (newest first), for the
  // per-tenancy Maintenance panel (work-order module Slice 3). RLS scopes to
  // this org. Full management lives on /dashboard/maintenance.
  const { data: woRows } = await woRowsEarly;
  const workOrders = (woRows ?? []) as unknown as {
    id: string;
    title: string;
    status: string;
    priority: string;
    category: string;
    scheduled_for: string | null;
    quote_cents: number | null;
    expected_start: string | null;
    expected_finish: string | null;
    trade: { name: string } | null;
  }[];
  const openWorkOrders = workOrders.filter((w) => isActiveStatus(w.status));

  // Selected-org saved message templates for the composer's "start from
  // template" picker.
  const { data: templateRows } = await templateRowsEarly;
  const templates = (templateRows ?? []) as ComposerTemplate[];

  // Comms tie-in (Slice 4): when deep-linked from a work-order status change
  // (?wo_msg=<status>), resolve the matching maintenance template id so the
  // composer pre-loads it. Falls back to null (blank composer) when the status
  // maps to nothing or the operator renamed/deleted that template.
  const initialTemplateId = findTemplateIdByName(
    templates,
    maintenanceTemplateNameForStatus(searchParams.wo_msg ?? ""),
  );

  // Slice 4: when the message offer carries a work-order id (?wo_id=), pre-fill
  // the composer body with that job's quote + expected window so the operator
  // shares concrete numbers, not just the template's [bracket] gaps. Empty string
  // when the WO has neither set (or the id doesn't match a WO on this tenancy).
  const notifyWorkOrder = searchParams.wo_id
    ? workOrders.find((w) => w.id === searchParams.wo_id)
    : null;
  const initialDetails = notifyWorkOrder
    ? tenantScheduleDetails(notifyWorkOrder)
    : "";

  // Plan gate for the composer (S214): SMS is a paid-tier capability. The server
  // action enforces this regardless; here we mirror it so the composer can hide
  // the locked channels and show an upgrade nudge instead of a silent skip.
  const smsAllowed = canUseSms(org.plan);
  const schedulingEnabled = tenantCommsOutboxEnabled();

  // Rent-increase status (N1 v1, S282). "Today" is anchored to Ontario time —
  // this is an Ontario LTB feature, and server components run UTC on Vercel.
  // The stored last-increase anchor (tenancies.last_rent_increase_date) + the
  // owner-asserted exemption (properties.rent_control_exempt) are fed in so this
  // card matches the autopilot sweep exactly — both are set from the "Watch a
  // lease" confirm flow. Shown only for an active tenancy with a rent set.
  const todayOntario = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Toronto",
  });

  // LTB Form N4 (arrears termination) notices for this tenancy (N-form library
  // Slice C). Prepare-first; the operator serves themselves. Newest first.
  const { data: n4Rows } = await n4RowsEarly;
  const n4Notices: N4NoticeView[] = (n4Rows ?? []).map((r) => {
    const n = r as N4NoticeView;
    return {
      id: n.id,
      status: n.status,
      service_token: n.service_token,
      total_owing_cents: n.total_owing_cents,
      termination_date: n.termination_date,
      created_at: n.created_at,
      filed_document_id: n.filed_document_id,
    };
  });
  // S748g: Form N12 notices for this tenancy. Newest first.
  const { data: n12Rows } = await n12RowsEarly;
  const n12Notices: N12NoticeView[] = (n12Rows ?? []).map((r) => {
    const n = r as unknown as {
      id: string;
      status: string;
      termination_date: string | null;
      total_owing_cents: number | null;
      created_at: string;
      compensationRequired: boolean | null;
    };
    return {
      id: n.id,
      status: n.status,
      termination_date: n.termination_date,
      total_owing_cents: n.total_owing_cents,
      compensation_required: n.compensationRequired === true,
      created_at: n.created_at,
    };
  });
  // S751: Form N13 notices for this tenancy. Newest first.
  const { data: n13Rows } = await n13RowsEarly;
  const n13Notices: N13NoticeView[] = (n13Rows ?? []).map((r) => {
    const n = r as unknown as {
      id: string;
      status: string;
      termination_date: string | null;
      total_owing_cents: number | null;
      created_at: string;
      compensationRequired: boolean | null;
      reason: number | null;
    };
    return {
      id: n.id,
      status: n.status,
      termination_date: n.termination_date,
      total_owing_cents: n.total_owing_cents,
      compensation_required: n.compensationRequired !== false,
      reason: Number(n.reason ?? 1),
      created_at: n.created_at,
    };
  });
  // S748g: Form N5 notices for this tenancy. Newest first.
  const { data: n5Rows } = await n5RowsEarly;
  const n5Notices: N5NoticeView[] = (n5Rows ?? []).map((r) => r as N5NoticeView);
  // S751: Form N6 notices for this tenancy. Newest first.
  const { data: n6Rows } = await n6RowsEarly;
  const n6Notices: N6NoticeView[] = (n6Rows ?? []).map((r) => r as N6NoticeView);
  // S749: Form N8 notices for this tenancy, and the late payments the ledger shows.
  const { data: n8Rows } = await n8RowsEarly;
  const n8Notices: N8NoticeView[] = (n8Rows ?? []).map((r) => r as N8NoticeView);
  const n8LatePeriods = t.rent_cents
    ? findLatePeriods({
        rentCents: t.rent_cents,
        payments: payments.map((p) => ({ amount_cents: p.amount_cents, period_month: p.period_month ?? null, paid_on: p.paid_on ?? null })),
        asOfISO: todayOntario,
      })
    : [];
  // S749: served N5, N8, N12 and (S751) N6, N13 notices an L2 can be filed from. Newest first.
  const { data: l2Rows } = await l2RowsEarly;
  const l2Notices: L2NoticeView[] = (l2Rows ?? []).map((r) => {
    const n = r as unknown as { id: string; type: "N5" | "N6" | "N8" | "N12" | "N13"; status: string; termination_date: string | null; snapshot: L2NoticeSnap | null };
    return {
      id: n.id,
      type: n.type,
      status: n.status,
      termination_date: n.termination_date,
      earliest_filing: earliestL2FilingDate(n.type, n.snapshot),
      compensation_required: n.snapshot?.compensationRequired !== false,
      reason: n.snapshot?.reason === 2 ? 2 : n.snapshot?.reason === 3 ? 3 : 1,
      permits: n.snapshot?.permits ?? null,
      ordered: n.snapshot?.orderedUnderAct === true,
      landlord: l2LandlordPrefill(n.snapshot, org?.name ?? ""),
    };
  });
  const n4TenantNames = tenants
    .map((x) => (x.name ?? "").trim())
    .filter((nm) => nm.length > 0);
  const n4Payments = payments.map((p) => ({
    amount_cents: p.amount_cents,
    period_month: p.period_month,
  }));
  // S751: the L9 preview (rent owing up to today; same counting as the route).
  const l9Today =
    t.rent_cents != null && t.start_date
      ? computeL9({
          filingDateISO: todayOntario,
          todayISO: todayOntario,
          method: "portal",
          tenantInPossession: true,
          tenantCount: 1,
          rentCents: t.rent_cents,
          startDateISO: t.start_date,
          payments: n4Payments,
        })
      : null;
  const l9LedgerProblem =
    !l9Today
      ? ("not_reconciling" as const)
      : (l9Today.problems.find((p) => p !== "over_limit") ?? null);
  const n4AppUrl =
    process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com";
  const guidelineLookup = await guidelineLookupEarly;
  const leaseTermShiftOn = leaseTermShiftEnabled();
  const rentLedgerConfirmed = leaseTermShiftOn
    ? await hasConfirmedRentLedger(supabase, t.id)
    : true;
  const rentIncreaseReady =
    t.status === "active" && t.rent_cents != null && !!t.start_date;
  const rentIncrease =
    rentLedgerConfirmed && rentIncreaseReady
      ? deriveRentIncrease(
          {
            startDate: t.start_date,
            currentRentCents: t.rent_cents ?? 0,
            lastIncreaseDate: t.last_rent_increase_date ?? null,
            exempt: t.property?.rent_control_exempt === true,
            guideline: guidelineLookup,
          },
          todayOntario,
        )
      : null;
  const rentIncreasePendingConfirm =
    leaseTermShiftOn && rentIncreaseReady && !rentLedgerConfirmed;

  // Is the N1 served for the CURRENT annual cycle? (S460d: the frozen snapshot's
  // effective date must equal the currently-derived one, else the serve is stale.)
  const n1ServedThisCycle = rentIncrease
    ? n1ServedForCurrentCycle(
        t.n1_served_at,
        t.n1_snapshot?.effectiveDate,
        rentIncrease.effectiveDate,
      )
    : false;

  // S545: join the S544 market-rent range into the rent-increase decision so the
  // operator sees market vs the guideline-capped renewal rent. Same double gate
  // as the property-page panel (market_rent entitlement AND MARKET_RENT_ENABLED)
  // and the same resolution path (city from address, benchmark rows, own comps
  // from leased_outcomes + active listings). Display-only; honest-null when off
  // or when the unit has no benchmark. Only computed when a rent-increase card
  // shows (active tenancy with rent + start date).
  const marketRentEnabled =
    canUseMarketRent(org.plan) &&
    process.env.MARKET_RENT_ENABLED === "true";
  let marketRentSuggestion: MarketRentSuggestion | null = null;
  if (rentIncrease && marketRentEnabled && t.property) {
    const marketRentCity = cityFromBenchmarkAddress(t.property.address);
    const beds = t.property.beds;
    const benchmarkRows = benchmarksFor({
      country: "CA",
      city: marketRentCity,
      beds,
    });
    let leasedRows: LeasedOutcomeComp[] = [];
    let activeRows: ActiveListingComp[] = [];
    if (marketRentCity && beds != null) {
      const { data: leasedData } = await supabase
        .from("leased_outcomes")
        .select(
          "asking_rent_cents, beds, sqft, city, address, days_on_market, leased_at, available_since",
        )
        .eq("organization_id", org.id)
        .order("leased_at", { ascending: false })
        .limit(50);
      leasedRows = (leasedData ?? []) as LeasedOutcomeComp[];

      const { data: activeData } = await supabase
        .from("properties")
        .select("address, rent_cents, beds, sqft, status")
        .eq("organization_id", org.id)
        .eq("status", "available")
        .is("archived_at", null)
        .neq("id", t.property.id)
        .limit(100);
      activeRows = (activeData ?? []) as ActiveListingComp[];
    }
    const own = ownComps(
      { city: marketRentCity, beds },
      leasedRows,
      activeRows,
    );
    marketRentSuggestion = suggestRentRange({
      subject: {
        country: "CA",
        city: marketRentCity,
        beds,
        unitClass: "purpose_built",
      },
      // S807: own history only. The CMHC/TRREB averages covered three areas
      // and read low for a vacant unit; with fewer than 3 similar units of
      // the landlord's own, nothing shows (honest-null).
      benchmarks: [],
      own,
    });
    void benchmarkRows;
  }
  const marketContext = deriveRentIncreaseMarketContext({
    rentIncrease,
    suggestion: marketRentSuggestion,
  });

  const renewalCheckin =
    t.status === "active" && t.start_date
      ? deriveRenewalCheckin(
          {
            startDate: t.start_date,
            endDate: t.end_date ?? null,
            intent:
              (t.renewal_intent as "staying" | "leaving" | "unsure" | null) ??
              null,
          },
          todayOntario,
        )
      : null;
  const renewalLink = t.renewal_intent_token
    ? `${process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com"}/renewal/${t.renewal_intent_token}`
    : null;
  const renewalStatusLabel = renewalCheckin
    ? renewalCheckin.status === "answered"
      ? renewalCheckin.intent === "leaving"
        ? "Moving out"
        : renewalCheckin.intent === "staying"
          ? "Staying"
          : "Undecided"
      : renewalCheckin.status === "due"
        ? "Ask now"
        : renewalCheckin.status === "passed"
          ? "Overdue"
          : "Scheduled"
    : undefined;

  // S770 (REVIEW-S770 section 6): is this unit coming vacant? Same rule as Today.
  const comingVacant =
    t.status === "active" && t.property
      ? deriveComingVacant(
          {
            tenancyId: t.id,
            propertyId: t.property.id,
            address: t.property.address,
            startDate: t.start_date,
            endDate: t.end_date,
            renewalIntent: (t.renewal_intent as "staying" | "leaving" | "unsure" | null) ?? null,
            moveOutDate: t.move_out_date,
            propertyStatus: t.property.status,
            availableDate: t.property.available_date,
            viewingEarliestDate: t.property.viewing_earliest_date,
          },
          todayOntario,
        )
      : null;
  const moveOutFlash =
    searchParams.moveout === "set"
      ? "Move-out date saved. Today shows the unit as coming vacant, with one click to relist."
      : searchParams.moveout === "cleared"
        ? "Move-out date cleared."
        : null;

  const SERVE_FLASH: Record<string, string> = {
    emailed: "Notice emailed to the tenant and recorded as served.",
    recorded: "Recorded as served.",
    filed: "Filed to the document vault.",
    sendfail: "Could not email the notice. Check email is configured. Nothing was recorded as served.",
    noconsent: "Emailing needs the tenant's consent to electronic service. Tick the consent box, or serve by hand/mail.",
    noemail: "No tenant email on file. Add one, or serve by hand/mail.",
    upgrade: "Serving the notice for you comes with Landlord and up.",
    notoken: "Could not build the tenant link. Try again.",
    badmethod: "Pick how the notice was served.",
    noamount:
      "No new-rent amount yet. The rent-increase guideline for this notice's effective year isn't in the system (or the unit is exempt). It can't be served until an amount is available.",
    unconfirmed: "Confirm the current rent before serving an N1.",
    lastincrease: "Add the last rent increase date first. Never raised the rent? Use the move-in date.",
    filenone: "Attach the printed N1 PDF to file it.",
    filetype: "The vault accepts a PDF. Print the N1 and save it as PDF first.",
    filefail: "Could not file the notice. Try again.",
  };
  const serveFlash = searchParams.serve ? (SERVE_FLASH[searchParams.serve] ?? null) : null;

  const { data: messageRows } = await messageRowsEarly;
  const messages = (messageRows ?? []) as TenantMessageRow[];

  let scheduledMessages: ScheduledTenantMessageRow[] = [];
  if (schedulingEnabled) {
    const { data: scheduledRows } = await supabase
      .from("scheduled_tenant_messages")
      .select("id, channel, subject, body, scheduled_send_at, origin, created_at")
      .eq("organization_id", org.id)
      .eq("tenancy_id", t.id)
      .eq("status", "scheduled")
      .order("scheduled_send_at", { ascending: true });
    scheduledMessages = (scheduledRows ?? []) as ScheduledTenantMessageRow[];
  }

  // Generated lease documents for this tenancy (newest first). The two most
  // recent power the renewal diff (#11 slice 2).
  const { data: leaseRows } = await leaseRowsEarly;
  // Signers across all of this tenancy's leases (one query; grouped in code).
  // Selected-org signer rows power the per-signer status + magic-link UI.
  const { data: signerRows } = await supabase
    .from("lease_signers")
    .select("id, lease_document_id, role, name, status, token, sign_order")
    .eq("organization_id", org.id)
    .order("sign_order", { ascending: true });
  const signersByLease = new Map<string, LeaseSignerView[]>();
  for (const r of (signerRows ?? []) as {
    lease_document_id: string;
    role: string;
    name: string | null;
    status: string;
    token: string;
  }[]) {
    const arr = signersByLease.get(r.lease_document_id) ?? [];
    arr.push({ role: r.role, name: r.name, status: r.status, token: r.token });
    signersByLease.set(r.lease_document_id, arr);
  }
  const leaseRowsTyped = (leaseRows ?? []) as {
    id: string;
    title: string;
    status: string;
    assembled_body: string | null;
    executed_clause_versions: ExecutedClauseRef[] | null;
    created_at: string;
    executed_at: string | null;
  }[];
  const leaseDocs = leaseRowsTyped.map(
    (d): LeaseDocView => ({
      id: d.id,
      title: d.title,
      status: d.status,
      assembled_body: d.assembled_body,
      executed_clause_versions: d.executed_clause_versions ?? [],
      created_at: d.created_at,
      signers: signersByLease.get(d.id) ?? [],
    }),
  );
  // Slice 4: executed in-app leases surface in the document vault as read-only
  // linked entries (one unified history alongside uploaded files).
  const inAppLeaseEntries = executedLeaseVaultEntries(leaseRowsTyped);

  // Document vault (Slices 1+2): stored documents for this tenancy (newest
  // first, soft-deleted excluded) + their share links. RLS scopes both to this
  // org. We mint short-lived signed download URLs for the private bucket here
  // (the operator's RLS client; the 0076 SELECT policy authorizes it).
  const { data: docRows } = await supabase
    .from("documents")
    .select("id, title, doc_type, size_bytes, storage_path, created_at, person_id, source, lease_document_id")
    .eq("tenancy_id", t.id)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  const allDocList = (docRows ?? []) as {
    id: string;
    title: string;
    doc_type: string;
    size_bytes: number;
    storage_path: string;
    created_at: string;
    person_id: string | null;
    source: string | null;
    lease_document_id: string | null;
  }[];
  // Slice 4b (Option C): a stored PDF of an in-app executed lease folds into that
  // lease's "Signed in app" entry instead of the uploaded-files list, so each
  // executed lease shows exactly once. Everything else stays in `docList` (the
  // uploaded list). An orphaned in_app_executed row (lease no longer executed /
  // lease_document_id SET NULL) falls back into the uploaded list.
  const executedLeaseIds = inAppLeaseEntries.map((e) => e.id);
  const { uploaded: docList, executedPdfByLeaseId } = partitionVaultDocuments(
    allDocList,
    executedLeaseIds,
  );
  // Resolve a friendly display name for each document's filed-about person
  // (Slice 3 person filing). RLS scopes the persons read to this org.
  const docPersonIds = Array.from(
    new Set(docList.map((d) => d.person_id).filter((p): p is string => !!p)),
  );
  const personNameById = new Map<string, string>();
  if (docPersonIds.length > 0) {
    const { data: personRows } = await supabase
      .from("persons")
      .select("id, full_name, email, phone")
      .in("id", docPersonIds);
    for (const p of (personRows ?? []) as {
      id: string;
      full_name: string | null;
      email: string | null;
      phone: string | null;
    }[]) {
      personNameById.set(p.id, personDisplayName(p));
    }
  }
  // Share links + signed URLs cover ALL live docs (uploaded + the stored
  // executed-lease PDFs) so a folded PDF is downloadable + shareable too.
  const { data: shareRows } = await supabase
    .from("document_share_links")
    .select("id, document_id, token, expires_at, revoked_at")
    .in("document_id", allDocList.length > 0 ? allDocList.map((d) => d.id) : ["00000000-0000-0000-0000-000000000000"])
    .order("created_at", { ascending: false });
  const nowForShares = new Date();
  const sharesByDoc = new Map<
    string,
    { id: string; token: string; status: "active" | "expired" | "revoked"; expires_at: string | null }[]
  >();
  for (const r of (shareRows ?? []) as {
    id: string;
    document_id: string;
    token: string;
    expires_at: string | null;
    revoked_at: string | null;
  }[]) {
    const arr = sharesByDoc.get(r.document_id) ?? [];
    arr.push({
      id: r.id,
      token: r.token,
      status: shareLinkStatus(r, nowForShares),
      expires_at: r.expires_at,
    });
    sharesByDoc.set(r.document_id, arr);
  }
  const docSigned = await createDocumentDownloadUrls(
    supabase,
    allDocList.map((d) => d.storage_path),
  );
  const docUrlByPath = new Map<string, string | null>();
  if (docSigned.ok) {
    for (const u of docSigned.urls) docUrlByPath.set(u.path, u.signedUrl);
  }
  const documents: DocumentView[] = docList.map((d) => ({
    id: d.id,
    title: d.title,
    doc_type: d.doc_type,
    size_bytes: d.size_bytes,
    created_at: d.created_at,
    aboutPersonName: d.person_id ? personNameById.get(d.person_id) ?? null : null,
    signedUrl: docUrlByPath.get(d.storage_path) ?? null,
    shareLinks: sharesByDoc.get(d.id) ?? [],
  }));

  // Slice 4b (Option C): enrich each executed-lease vault entry with its stored
  // PDF (if the operator has filed one), so the "Signed in app" entry offers
  // Download + Share on the PDF — or a "File signed PDF" action when absent.
  const inAppLeases: InAppLeaseView[] = inAppLeaseEntries.map((e) => {
    const pdf = executedPdfByLeaseId.get(e.id);
    return {
      ...e,
      storedPdf: pdf
        ? {
            id: pdf.id,
            size_bytes: pdf.size_bytes,
            created_at: pdf.created_at,
            signedUrl: docUrlByPath.get(pdf.storage_path) ?? null,
            shareLinks: sharesByDoc.get(pdf.id) ?? [],
          }
        : null,
    };
  });

  // The selected-org clause library powers the clause-selection wizard (#11
  // slice 7). We resolve each clause to its current version and enrich with the
  // slice-6 display metadata (category / risk / landlord note) the wizard renders.
  const { data: clauseRows } = await clauseRowsEarly;
  const { data: clauseVersionRows } = await clauseVersionRowsEarly;
  const clauseMeta = new Map(
    ((clauseRows ?? []) as {
      id: string;
      category: string | null;
      risk_level: RiskLevel | null;
      notes_for_landlord: string | null;
    }[]).map((r) => [r.id, r]),
  );
  const wizardClauses: WizardClause[] = resolveCurrentClauses(
    (clauseRows ?? []) as ClauseRowLike[],
    (clauseVersionRows ?? []) as ClauseVersionRowLike[],
  ).map((c) => {
    const meta = clauseMeta.get(c.clauseId);
    return {
      clauseId: c.clauseId,
      key: c.key,
      title: c.title,
      applicableTo: c.applicableTo,
      versionId: c.versionId,
      version: c.version,
      body: c.body,
      category: meta?.category ?? "Other",
      riskLevel: meta?.risk_level ?? "standard",
      notesForLandlord: meta?.notes_for_landlord ?? null,
    };
  });
  // Canonical tokens the wizard fills automatically (preview only; the server
  // re-derives them) + the read-only "filled from this tenancy" summary.
  const recordVars = buildLeaseVars({
    propertyAddress: t.property?.address ?? null,
    tenantName: primary?.name ?? null,
    rent: t.rent_cents != null ? formatRentCents(t.rent_cents) : null,
    deposit: t.deposit_cents != null ? formatRentCents(t.deposit_cents) : null,
    startDate: t.start_date,
    endDate: fixedTermEndISO(t),
  });
  const recordSummary = [
    { label: "Property", value: t.property?.address ?? "" },
    { label: "Primary tenant", value: primary?.name ?? "" },
    { label: "Rent", value: t.rent_cents != null ? formatRentCents(t.rent_cents) : "" },
    { label: "Deposit", value: t.deposit_cents != null ? formatRentCents(t.deposit_cents) : "" },
    { label: "Start", value: t.start_date ?? "" },
    { label: "End", value: t.end_date ?? "" },
  ].filter((r) => r.value);
  // Suggest the prorated-rent fact when the lease starts mid-month.
  const proratedDefault = !!t.start_date && Number(t.start_date.slice(8, 10)) !== 1;

  // "Start from last signed lease" (REAL-WORLD-INTAKE item J): the org's most
  // recently SIGNED lease seeds a new lease's clause selection. Org-wide (not
  // just this tenancy) so it works for a brand-new unit, not only a renewal. We
  // read that snapshot + the unit/date for the affordance label; the pure
  // seedSelectionFromSnapshot maps it to the CURRENT library clauseIds (so the
  // new lease assembles current wording, never the old pinned version). RLS
  // scoped to the selected org.
  const { data: lastSignedRow } = await supabase
    .from("lease_documents")
    .select(
      "id, executed_at, created_at, executed_clause_versions, tenancy:tenancies(property:properties(address))",
    )
    .eq("organization_id", org.id)
    .eq("status", "executed")
    .order("executed_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const lastSigned = lastSignedRow as unknown as {
    id: string;
    executed_at: string | null;
    created_at: string;
    executed_clause_versions: ExecutedClauseRef[] | null;
    tenancy: { property: { address: string } | null } | null;
  } | null;
  let leaseSeed: LeaseSeedInfo | null = null;
  if (lastSigned) {
    const sel = seedSelectionFromSnapshot(
      wizardClauses,
      lastSigned.executed_clause_versions ?? [],
    );
    if (sel.clauseIds.length > 0) {
      leaseSeed = {
        clauseIds: sel.clauseIds,
        missingCount: sel.missingKeys.length,
        sourceAddress: lastSigned.tenancy?.property?.address ?? null,
        signedAt: lastSigned.executed_at ?? lastSigned.created_at,
      };
    }
  }

  const composerTenants: ComposerTenant[] = tenants.map((tn) => ({
    id: tn.id,
    name: tn.name,
    email: tn.email,
    phone: tn.phone,
    sms_opt_out: tn.sms_opt_out,
  }));

  // Tenant-message send outcome (?msg=...). `sent` is success (with counts);
  // `noone` means everyone selected was skipped; the rest are validation errors.
  const msgCounts = {
    s: parseInt(searchParams.s ?? "0", 10) || 0,
    k: parseInt(searchParams.k ?? "0", 10) || 0,
    f: parseInt(searchParams.f ?? "0", 10) || 0,
  };
  const msgFlash =
    searchParams.msg === "sent"
      ? `Message sent to ${msgCounts.s} recipient${msgCounts.s === 1 ? "" : "s"}.` +
        (msgCounts.k > 0 ? ` ${msgCounts.k} skipped (no contact details or opted out).` : "") +
        (msgCounts.f > 0 ? ` ${msgCounts.f} failed to send.` : "")
      : searchParams.msg === "scheduled"
        ? "Message scheduled."
      : null;
  const msgError =
    searchParams.msg === "failed"
      ? "We couldn't send the message. Check that email/SMS is configured and try again."
      : searchParams.msg === "noone"
        ? "Nobody was messaged. The selected tenants have no usable contact details for that channel (or opted out of texts)."
        : searchParams.msg && searchParams.msg !== "sent" && searchParams.msg !== "scheduled"
          ? commsErrorMessage(searchParams.msg)
          : null;

  // Document-vault outcome (?docs=...). `uploaded:N`/`deleted`/`shared`/`revoked`
  // are success-toned; the rest are errors.
  const docsParam = searchParams.docs ?? "";
  const docsUploadedMatch = /^uploaded:(\d+)$/.exec(docsParam);
  const docsFlash = docsUploadedMatch
    ? `${docsUploadedMatch[1]} document${docsUploadedMatch[1] === "1" ? "" : "s"} uploaded.`
    : docsParam === "deleted"
      ? "Document deleted."
      : docsParam === "shared"
        ? "Read-only share link created. Copy it from the document below."
        : docsParam === "revoked"
          ? "Share link revoked."
          : docsParam === "filed"
            ? "Signed lease PDF filed. It's stored under the lease below and ready to download or share."
            : null;
  const DOCS_ERROR: Record<string, string> = {
    none: "Choose at least one file to upload.",
    toomany: "Too many files at once. Upload up to 10 at a time.",
    failed: "We couldn't store that file. Please try again.",
    type: "Unsupported file. Upload a PDF, or a scan image (JPG, PNG, WebP).",
    size: "That file is too large. Documents must be under 25 MB.",
    empty: "That file appears to be empty.",
    shareerr: "We couldn't create the share link. Please try again.",
    notexecuted: "Only an executed (fully signed) lease can be filed as a PDF.",
    forbidden: "You don't have permission to manage documents.",
    error: "Something went wrong. Please try again.",
  };
  const docsError =
    docsParam && !docsFlash ? (DOCS_ERROR[docsParam] ?? null) : null;

  // Record-rent-increase outcome (?increase=...). `recorded` is success-toned.
  const INCREASE_ERROR: Record<string, string> = {
    baddate: "Pick the date the increase takes effect.",
    before_start: "The increase date can't be before the lease start.",
    unconfirmed: "Confirm the current rent before recording an increase.",
  };
  const increaseFlash =
    searchParams.increase === "recorded"
      ? "Rent increase recorded. The next eligible date has moved forward a year."
      : null;
  const increaseError =
    searchParams.increase && !increaseFlash
      ? (INCREASE_ERROR[searchParams.increase] ?? null)
      : null;

  const insuranceFlash =
    searchParams.insurance === "added"
      ? "Insurance policy added."
      : searchParams.insurance === "updated"
        ? "Insurance policy updated."
        : searchParams.insurance === "removed"
          ? "Insurance policy removed."
          : null;
  const insuranceError =
    searchParams.insurance === "forbidden"
      ? "You don't have permission to manage this tenancy's insurance."
      : searchParams.insurance === "notfound"
        ? "That insurance policy could not be found."
        : null;

  const violationFlash =
    searchParams.violation === "added"
      ? "Violation logged."
      : searchParams.violation === "updated"
        ? "Violation updated."
        : searchParams.violation === "removed"
          ? "Violation removed."
          : null;
  const violationError =
    searchParams.violation === "forbidden"
      ? "You don't have permission to manage this tenancy's violations."
      : searchParams.violation === "notfound"
        ? "That violation could not be found."
        : null;

  const inspectionFlash =
    searchParams.inspection === "added"
      ? "Inspection added."
      : searchParams.inspection === "updated"
        ? "Inspection updated."
        : searchParams.inspection === "removed"
          ? "Inspection removed."
          : null;
  const inspectionError =
    searchParams.inspection === "forbidden"
      ? "You don't have permission to manage this tenancy's inspections."
      : searchParams.inspection === "notfound"
        ? "That inspection could not be found."
        : null;
  const checklistFlash =
    checklistEnabled && searchParams.checklist === "added"
      ? "Checklist item added."
      : checklistEnabled && searchParams.checklist === "updated"
        ? "Checklist item updated."
        : checklistEnabled && searchParams.checklist === "removed"
          ? "Checklist item removed."
          : checklistEnabled && searchParams.checklist === "seeded"
            ? "Default checklist added."
            : checklistEnabled && searchParams.checklist === "exists"
              ? "This inspection already has checklist items."
              : null;
  const checklistError =
    checklistEnabled && searchParams.checklist === "forbidden"
      ? "You don't have permission to manage this inspection checklist."
      : checklistEnabled && searchParams.checklist === "notfound"
        ? "That inspection or checklist item could not be found."
        : checklistEnabled && searchParams.checklist === "invalid"
          ? "Add an item name before saving a checklist row."
          : null;
  const utilityFlash =
    checklistEnabled && searchParams.utility === "added"
      ? "Utility task added."
      : checklistEnabled && searchParams.utility === "updated"
        ? "Utility task updated."
        : checklistEnabled && searchParams.utility === "removed"
          ? "Utility task removed."
          : checklistEnabled && searchParams.utility === "seeded"
            ? "Standard utility tasks added."
            : checklistEnabled && searchParams.utility === "exists"
              ? "This tenancy already has utility tasks."
              : null;
  const utilityError =
    checklistEnabled && searchParams.utility === "forbidden"
      ? "You don't have permission to manage utility tasks."
      : checklistEnabled && searchParams.utility === "notfound"
        ? "That utility task could not be found."
        : checklistEnabled && searchParams.utility === "invalid"
          ? "Add a task label before saving a utility task."
          : null;

  const flash =
    docsFlash ||
    insuranceFlash ||
    violationFlash ||
    inspectionFlash ||
    checklistFlash ||
    utilityFlash ||
    increaseFlash ||
    (searchParams.saved && FLASH.saved) ||
    (searchParams.created &&
      searchParams.rent === "1" &&
      "Tenant added. Next: set up their monthly rent below.") ||
    (searchParams.created &&
      (searchParams.offmarket
        ? "Tenancy created. This rental is now marked Leased and off its public listing page - it won't take new inquiries or viewing bookings."
        : FLASH.created)) ||
    (searchParams.ended &&
      (searchParams.rentstopafter && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.rentstopafter)
        ? `Tenancy marked ended. The last rent payment is ${formatProcessDate(searchParams.rentstopafter)}. Rent stops on its own after it goes through.`
        : searchParams.rentstopped
          ? "Tenancy marked ended. Its automatic monthly rent debit was stopped too."
          : FLASH.ended)) ||
    (searchParams.tenant && TENANT_FLASH[searchParams.tenant]) ||
    (searchParams.rotessa && ROTESSA_SUCCESS[searchParams.rotessa]) ||
    (searchParams.striperent && STRIPE_RENT_SUCCESS[searchParams.striperent]) ||
    (searchParams.paid && PAYMENT_FLASH[searchParams.paid]) ||
    (searchParams.lease && LEASE_SUCCESS[searchParams.lease]) ||
    (searchParams.wo && WO_FLASH[searchParams.wo]) ||
    msgFlash ||
    null;
  const errMsg =
    tenancyErrorMessage(searchParams.err) ||
    (searchParams.rotessa && !ROTESSA_SUCCESS[searchParams.rotessa] && ROTESSA_ERROR[searchParams.rotessa]
      ? `${ROTESSA_ERROR[searchParams.rotessa]}${searchParams.reason ? ` (${searchParams.reason})` : ""}`
      : null) ||
    (searchParams.striperent && !STRIPE_RENT_SUCCESS[searchParams.striperent]
      ? (STRIPE_RENT_ERROR[searchParams.striperent] ?? null) &&
        `${STRIPE_RENT_ERROR[searchParams.striperent]}${
          searchParams.reason ? ` (${searchParams.reason})` : ""
        }`
      : null) ||
    (searchParams.paid && !PAYMENT_FLASH[searchParams.paid]
      ? paymentErrorMessage(searchParams.paid)
      : null) ||
    (searchParams.lease && !LEASE_SUCCESS[searchParams.lease]
      ? (LEASE_ERROR[searchParams.lease] ?? null)
      : null) ||
    (searchParams.wo && !WO_FLASH[searchParams.wo]
      ? workOrderErrorMessage(searchParams.wo)
      : null) ||
    increaseError ||
    docsError ||
    insuranceError ||
    violationError ||
    inspectionError ||
    checklistError ||
    utilityError ||
    msgError;

  // Section status lines (S283) — shown on each collapsed header so the
  // operator reads the tenancy's state without expanding every section.
  const tenantsStatus = `${tenants.length} on lease`;
  const leaseDetailsStatus = `${formatRentCents(t.rent_cents)}${t.rent_cents != null ? "/mo" : ""}`;
  const hasExecutedLease = leaseDocs.some((d) => d.status === "executed");
  // A signed lease PDF the operator UPLOADED to the vault (doc_type "lease")
  // instead of generating in-app: there IS a lease on file even with no
  // lease_documents row, so the card must not read "Not started" (S450, Codex #6
  // handoff-confidence). Only consulted when there is no in-app lease doc.
  const hasUploadedLease = allDocList.some((d) => d.doc_type === "lease");
  const leaseDocStatus: LeaseDocStatusLabel = hasExecutedLease
    ? "Signed"
    : leaseDocs.some((d) => d.status === "sent")
      ? "Sent for signature"
      : leaseDocs.some((d) => d.status === "draft")
        ? "Draft"
        : hasUploadedLease
          ? "Uploaded"
          : "Not started";
  const rentAutomatic =
    !!t.rotessa_schedule_id ||
    (!!stripeRentView.subscriptionId &&
      stripeRentView.subscriptionStatus === "active");
  const rentCollectionStatus: RentCollectionStatusLabel = rentAutomatic
    ? "Automatic monthly debit"
    : t.rotessa_customer_id || stripeRentView.paymentMethodId
      ? "Authorized, not scheduled"
      : "Not set up";
  const paymentsStatus =
    payments.length > 0
      ? `${payments.length} logged · ${formatMoneyCents(reconciliation.totalCollectedCents)}`
      : "None logged";
  const maintenanceStatus =
    openWorkOrders.length > 0
      ? `${openWorkOrders.length} open`
      : workOrders.length > 0
        ? "All clear"
        : "None logged";
  const messagesStatus =
    messages.length > 0 ? `${messages.length} sent` : "None sent";
  // Count uploaded files + executed in-app leases surfaced in the vault (Slice 4)
  // so the collapsed header reflects everything inside, not just uploads.
  const documentsCount = documents.length + inAppLeaseEntries.length;
  const documentsStatus =
    documentsCount > 0 ? `${documentsCount} stored` : "None stored";

  // Renter's-insurance policies (S382): logged proof-of-insurance for this
  // tenancy. RLS scopes the read to this org. Each policy's status is computed
  // here (expiring within the lead window / lapsed past expiry) so the section
  // stays presentational and the collapsed header reflects what needs attention.
  const { data: checklistRows } = await checklistRowsEarly;
  const tenantChecklistDone = new Set(((checklistRows ?? []) as { item_key: string }[]).map((r) => r.item_key));
  const tenantChecklist = checklistProgress([...tenantChecklistDone]);
  const { data: insRows } = await insRowsEarly;
  const insuranceViews: InsuranceView[] = ((insRows ?? []) as any[]).map((r) => ({
    id: r.id,
    provider: r.provider ?? null,
    policy_number: r.policy_number ?? null,
    coverage_amount_cents: r.coverage_amount_cents ?? null,
    effective_date: r.effective_date ?? null,
    expiry_date: r.expiry_date ?? null,
    notes: r.notes ?? null,
    status: insuranceStatusFor(
      { provider: r.provider, expiry_date: r.expiry_date },
      todayOntario,
    ),
  }));
  const insuranceAttention = insuranceViews.filter(
    (p) => p.status === "lapsed" || p.status === "expiring_soon",
  ).length;
  const insuranceStatusLabel =
    insuranceViews.length === 0
      ? "None logged"
      : insuranceAttention > 0
        ? `${insuranceAttention} need${insuranceAttention === 1 ? "s" : ""} attention`
        : "Active";

  // Lease violations / notices (S383): the breach + notice log for this tenancy.
  // RLS scopes the read to this org. The follow-up band (approaching/overdue, only
  // for OPEN records with a remedy deadline) is computed here so the section stays
  // presentational and the collapsed header reflects what needs attention.
  const { data: vioRows } = await vioRowsEarly;
  const violationViews: ViolationView[] = ((vioRows ?? []) as any[]).map((r) => ({
    id: r.id,
    violation_type: r.violation_type ?? null,
    occurred_on: r.occurred_on ?? null,
    description: r.description ?? null,
    notice_type: r.notice_type ?? null,
    notice_served_on: r.notice_served_on ?? null,
    remedy_due_on: r.remedy_due_on ?? null,
    status: r.status ?? null,
    resolved_on: r.resolved_on ?? null,
    notes: r.notes ?? null,
    followup: followupStatusFor(
      { status: r.status, remedy_due_on: r.remedy_due_on },
      todayOntario,
    ),
  }));
  const openViolations = violationViews.filter(
    (v) => (v.status ?? "open") === "open",
  ).length;
  const overdueViolations = violationViews.filter(
    (v) => v.followup === "overdue",
  ).length;
  const violationStatusLabel =
    violationViews.length === 0
      ? "None logged"
      : overdueViolations > 0
        ? `${openViolations} open · ${overdueViolations} overdue`
        : openViolations > 0
          ? `${openViolations} open`
          : "All clear";

  // Property inspections (S385): the move-in/move-out/periodic inspection log for
  // this tenancy. RLS scopes the read to this org. The due band (approaching/
  // overdue, only for SCHEDULED records with a planned date) is computed here so
  // the section stays presentational and the collapsed header reflects what needs
  // attention.
  const { data: inspRows } = await inspRowsEarly;
  const inspectionViews: InspectionView[] = ((inspRows ?? []) as any[]).map((r) => ({
    id: r.id,
    inspection_type: r.inspection_type ?? null,
    scheduled_for: r.scheduled_for ?? null,
    status: r.status ?? null,
    completed_on: r.completed_on ?? null,
    condition_notes: r.condition_notes ?? null,
    notes: r.notes ?? null,
    due: dueStatusFor(
      { status: r.status, scheduled_for: r.scheduled_for },
      todayOntario,
    ),
  }));
  const scheduledInspections = inspectionViews.filter(
    (v) => (v.status ?? "scheduled") === "scheduled",
  ).length;
  const overdueInspections = inspectionViews.filter(
    (v) => v.due === "overdue",
  ).length;
  const inspectionStatusLabel =
    inspectionViews.length === 0
      ? "None logged"
      : overdueInspections > 0
        ? `${scheduledInspections} scheduled · ${overdueInspections} overdue`
        : scheduledInspections > 0
          ? `${scheduledInspections} scheduled`
          : "All done";
  let checklistByInspection: Record<string, ChecklistItemRow[]> = {};
  let utilityViews: UtilityTaskView[] = [];

  if (checklistEnabled) {
    const inspectionIds = inspectionViews.map((inspection) => inspection.id);
    if (inspectionIds.length > 0) {
      const { data: checklistRows } = await supabase
        .from("inspection_checklist_items")
        .select("id, inspection_id, area, item, condition, note, sort_order")
        .eq("organization_id", org.id)
        .in("inspection_id", inspectionIds)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
      checklistByInspection = ((checklistRows ?? []) as any[]).reduce(
        (acc: Record<string, ChecklistItemRow[]>, row) => {
          const inspectionId = String(row.inspection_id ?? "");
          if (!inspectionId) return acc;
          acc[inspectionId] ??= [];
          acc[inspectionId].push({
            id: row.id,
            inspection_id: inspectionId,
            area: row.area ?? null,
            item: row.item ?? "",
            condition: row.condition ?? null,
            note: row.note ?? null,
            sort_order: row.sort_order ?? null,
          });
          return acc;
        },
        {},
      );
    }

    const { data: utilityRows } = await supabase
      .from("tenancy_utility_tasks")
      .select(
        "id, label, responsible_party, target_date, status, confirmation_note, sort_order",
      )
      .eq("organization_id", org.id)
      .eq("tenancy_id", t.id)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    utilityViews = ((utilityRows ?? []) as any[]).map((row) => ({
      id: row.id,
      label: row.label ?? "",
      responsible_party: row.responsible_party ?? null,
      target_date: row.target_date ?? null,
      status: row.status ?? null,
      confirmation_note: row.confirmation_note ?? null,
      sort_order: row.sort_order ?? null,
    }));
  }

  const openUtilityTasks = utilityViews.filter((task) => {
    const status = (task.status ?? "todo").trim();
    return status !== "done" && status !== "na";
  }).length;
  const utilityStatusLabel =
    utilityViews.length === 0
      ? "None tracked"
      : openUtilityTasks > 0
        ? `${openUtilityTasks} open`
        : "All done";

  const RENT_INCREASE_STATUS_LABEL: Record<string, string> = {
    scheduled: "Scheduled",
    serve_window: "Serve now",
    serve_late: "Serve now · late",
    overdue: "Overdue",
    exempt: "Exempt",
  };

  // Smart default-open (S286): open the one section that needs attention now,
  // instead of always-Tenants. Falls back to Tenants when nothing's pending.
  // S816: "Confirm rent" only opens itself when an increase could be due soon
  // (lease over ten months old). A new lease keeps it closed with its chip;
  // Noam 2026-11-18: "why is rent increase always expanded?"
  const confirmRentSoon =
    rentIncreasePendingConfirm &&
    !!t.start_date &&
    requestNow() - new Date(`${t.start_date}T12:00:00Z`).getTime() > 300 * 24 * 3600 * 1000;
  const openSection = confirmRentSoon
    ? "rent-increase"
    : pickDefaultOpenSection({
        tenantCount: tenants.length,
        // S834a: added from a typed address (rent-only path) or opened from a link to #rent-collection.
        rentFirst: searchParams.rent === "1",
        leaseDocStatus,
        rentCollectionStatus,
        rentIncreaseStatus: rentIncrease?.status ?? null,
      });

  return (
    <div>
      <Link
        href="/dashboard/tenancies"
        className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
      >
        ← Tenancies
      </Link>

      <PageHeader
        icon={<Icons.key />}
        eyebrow="Tenancy"
        title={primary?.name || primary?.email || "Tenancy"}
        titleNoTranslate={Boolean(primary?.name || primary?.email)}
        subtitle={
          <>
            {t.property ? (
              <Link
                href={`/dashboard/properties/${t.property.id}`}
                className="font-medium text-brand hover:underline"
              >
                {t.property.address}
              </Link>
            ) : (
              "Unit removed"
            )}
            {" · "}
            {formatRentCents(t.rent_cents)}
            {t.rent_cents != null ? "/mo" : ""} · from {longDate(t.start_date)}
            {t.end_date ? ` to ${t.end_date}` : ""}
          </>
        }
        action={
          <StatusChip tone={tenancyStatusTone(t.status)}>
            {tenancyStatusLabel(t.status)}
          </StatusChip>
        }
      />

      {flash && (
        <p className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          {flash}
        </p>
      )}
      {errMsg && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {errMsg}
          {(searchParams.rotessa === "plan" || searchParams.striperent === "plan") && (
            <>
              {" "}
              <Link href={PAD_PLAN_HREF} className="font-semibold underline">
                Open Billing
              </Link>
            </>
          )}
        </p>
      )}

      {/* S816: the signed application and offer this tenancy came from. */}
      {t.lead_id ? <SignedPapers supabase={supabase} leadIds={[t.lead_id]} /> : null}

      {/* Tenants roster --------------------------------------------------- */}
      <CollapsibleSection
        id="tenants"
        title="Tenants & contacts"
        status={tenantsStatus}
        defaultOpen={openSection === "tenants"}
      >
      <ul className="mb-3 divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        {tenants.map((tn) => (
          <li key={tn.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="min-w-0">
              <span className="text-gray-900">{tn.name || "Unnamed tenant"}</span>
              {tn.is_primary && (
                <StatusChip tone="brand">Primary</StatusChip>
              )}
              <span className="ml-2 block text-xs text-gray-500">
                {[tn.email, tn.phone].filter(Boolean).join(" · ") || "No contact details"}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {!tn.is_primary && (
                <form action={makePrimaryTenant}>
                  <input type="hidden" name="tenancy_id" value={t.id} />
                  <input type="hidden" name="tenant_id" value={tn.id} />
                  <button className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
                    Make primary
                  </button>
                </form>
              )}
              {tenants.length > 1 && (
                <form action={removeTenant}>
                  <input type="hidden" name="tenancy_id" value={t.id} />
                  <input type="hidden" name="tenant_id" value={tn.id} />
                  <button className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50">
                    Remove
                  </button>
                </form>
              )}
            </span>
          </li>
        ))}
      </ul>
      {tenants.length < MAX_TENANTS_PER_TENANCY && (
        <form
          action={addTenant}
          className="mb-8 flex flex-wrap items-end gap-2 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
        >
          <input type="hidden" name="tenancy_id" value={t.id} />
          <div className="min-w-[10rem] flex-1">
            <label className={labelCls}>Add co-tenant: name</label>
            <input name="name" placeholder="Full name" className={inputCls} />
          </div>
          <div className="min-w-[10rem] flex-1">
            <label className={labelCls}>Email</label>
            <input name="email" type="email" className={inputCls} />
          </div>
          <div className="w-36">
            <label className={labelCls}>Phone</label>
            <input name="phone" className={inputCls} />
          </div>
          <button className={SECONDARY_ACTION_CLASS}>Add tenant</button>
        </form>
      )}
      </CollapsibleSection>

      {/* Lease details (edit) -------------------------------------------- */}
      <CollapsibleSection title="Lease details" status={leaseDetailsStatus}>
      <form
        action={updateTenancy}
        className="mb-8 space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
      >
        <input type="hidden" name="id" value={t.id} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Lease start</label>
            <input type="date" name="start_date" required defaultValue={t.start_date} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Lease end (optional)</label>
            <input type="date" name="end_date" defaultValue={t.end_date ?? ""} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Term (months, blank = month-to-month)</label>
            <input
              type="number"
              name="term_months"
              step="1"
              min="1"
              defaultValue={t.term_months ?? ""}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Status</label>
            <select name="status" defaultValue={t.status} className={inputCls}>
              {TENANCY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {tenancyStatusLabel(s)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Monthly rent ($)</label>
            <input type="number" name="rent" step="0.01" min="0" defaultValue={dollars(t.rent_cents)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Deposit ($)</label>
            <input type="number" name="deposit" step="0.01" min="0" defaultValue={dollars(t.deposit_cents)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Payment / deposit notes</label>
            <textarea name="payment_notes" rows={2} defaultValue={t.payment_notes ?? ""} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Move-in notes</label>
            <textarea name="move_in_notes" rows={2} defaultValue={t.move_in_notes ?? ""} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls}>Other notes</label>
            <textarea name="notes" rows={2} defaultValue={t.notes ?? ""} className={inputCls} />
          </div>
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90"
          style={{ background: "var(--brand-gradient, var(--brand-color))" }}
        >
          Save changes
        </button>
      </form>
      </CollapsibleSection>

      {/* Lease document (clause-selection wizard + renewal diff) ---------- */}
      <CollapsibleSection
        id="lease-document"
        title="Lease document"
        status={leaseDocStatus}
        done={hasExecutedLease || hasUploadedLease}
        defaultOpen={openSection === "lease-document"}
      >
      <TenancyLeaseSection
        tenancyId={t.id}
        leaseDocs={leaseDocs}
        wizardClauses={wizardClauses}
        recordVars={recordVars}
        recordSummary={recordSummary}
        proratedDefault={proratedDefault}
        rentCents={t.rent_cents}
        startDate={t.start_date ?? null}
        seed={leaseSeed}
        headingHidden
      />
      </CollapsibleSection>

      {/* Document vault (Slices 1+2) ------------------------------------- */}
      <CollapsibleSection id="documents" title="Documents" status={documentsStatus}>
        <TenancyDocumentsSection
          tenancyId={t.id}
          documents={documents}
          inAppLeases={inAppLeases}
          tenants={tenants
            .filter((tn) => (tn.name ?? "").trim().length > 0)
            .map((tn): DocumentTenantOption => ({ id: tn.id, name: tn.name as string }))}
        />
      </CollapsibleSection>

      {/* LTB notices — Form N4 (arrears), N-form library Slice C -------- */}
      <CollapsibleSection
        id="notices"
        title="LTB notices"
        defaultOpen={(["n4", "n12", "n13", "n5", "n6", "n8", "l1", "l9", "l10", "l2"] as const).some((k) => !!(searchParams as Record<string, string | undefined>)[k])}
      >
        {/* S868 (REVIEW-S868 risk: LTB forms): one check-before-you-serve line
            for every form below. Vacantless fills the form; it does not pick
            the notice or give legal advice. */}
        <p id="ltb-check-before-serving" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {LTB_CHECK_BEFORE_SERVING}
        </p>
        <TenancyN4Section
          tenancyId={t.id}
          active={t.status === "active"}
          rentCents={t.rent_cents}
          startDate={t.start_date ?? null}
          address={t.property?.address ?? null}
          tenantNames={n4TenantNames}
          landlordName={org?.name ?? ""}
          landlordPhone={org?.public_contact_phone ?? null}
          payments={n4Payments}
          notices={n4Notices}
          appUrl={n4AppUrl}
          today={todayOntario}
          msg={searchParams.n4}
        />
        <TenancyN12Section
          tenancyId={t.id}
          active={t.status === "active"}
          rentCents={t.rent_cents}
          endDate={fixedTermEndISO(t)}
          landlordName={org?.name ?? ""}
          notices={n12Notices}
          today={todayOntario}
          msg={searchParams.n12}
        />
        <TenancyN13Section
          tenancyId={t.id}
          active={t.status === "active"}
          rentCents={t.rent_cents}
          endDate={fixedTermEndISO(t)}
          landlordName={org?.name ?? ""}
          notices={n13Notices}
          today={todayOntario}
          msg={searchParams.n13}
        />
        <TenancyL1Section
          tenancyId={t.id}
          servedN4s={n4Notices
            .filter((n) => n.status === "served" || n.status === "filed")
            .map((n) => ({
              id: n.id,
              status: n.status,
              termination_date: n.termination_date,
              total_owing_cents: n.total_owing_cents,
            }))}
          landlordName={org?.name ?? ""}
          landlordPhone={org?.public_contact_phone ?? null}
          depositCents={t.deposit_cents ?? null}
          today={todayOntario}
          msg={searchParams.l1}
        />
        <TenancyL9Section
          tenancyId={t.id}
          active={t.status === "active"}
          owingTodayCents={l9Today ? l9Today.rentOwingCents : null}
          ledgerProblem={l9LedgerProblem}
          landlordName={org?.name ?? ""}
          landlordPhone={org?.public_contact_phone ?? null}
          today={todayOntario}
          msg={searchParams.l9}
        />
        <TenancyL10Section
          tenancyId={t.id}
          endDate={fixedTermEndISO(t)}
          landlordName={org?.name ?? ""}
          landlordPhone={org?.public_contact_phone ?? null}
          depositCents={t.deposit_cents ?? null}
          today={todayOntario}
          msg={searchParams.l10}
        />
        <TenancyN5Section
          tenancyId={t.id}
          active={t.status === "active"}
          landlordName={org?.name ?? ""}
          notices={n5Notices}
          today={todayOntario}
          msg={searchParams.n5}
        />
        <TenancyN6Section
          tenancyId={t.id}
          active={t.status === "active"}
          landlordName={org?.name ?? ""}
          notices={n6Notices}
          today={todayOntario}
          msg={searchParams.n6}
        />
        <TenancyN8Section
          tenancyId={t.id}
          active={t.status === "active"}
          rentCents={t.rent_cents}
          endDate={fixedTermEndISO(t)}
          landlordName={org?.name ?? ""}
          latePeriods={n8LatePeriods}
          notices={n8Notices}
          today={todayOntario}
          msg={searchParams.n8}
        />
        <TenancyL2Section
          tenancyId={t.id}
          servedNotices={l2Notices}
          landlordName={org?.name ?? ""}
          landlordPhone={org?.public_contact_phone ?? null}
          depositCents={t.deposit_cents ?? null}
          today={todayOntario}
          msg={searchParams.l2}
        />
      </CollapsibleSection>

      {/* Renter's insurance (S382) --------------------------------------- */}
      <CollapsibleSection
        id="insurance"
        title="Renter's insurance"
        status={insuranceStatusLabel}
      >
        <TenancyInsuranceSection tenancyId={t.id} policies={insuranceViews} />
      </CollapsibleSection>

      {/* Lease violations / notices (S383) -------------------------------- */}
      <CollapsibleSection
        id="violations"
        title="Lease violations"
        status={violationStatusLabel}
      >
        <TenancyViolationSection tenancyId={t.id} violations={violationViews} />
      </CollapsibleSection>

      {/* Property inspections (S385) -------------------------------------- */}
      <CollapsibleSection
        id="inspections"
        title="Inspections"
        status={inspectionStatusLabel}
      >
        {checklistEnabled ? (
          <TenancyInspectionSection
            tenancyId={t.id}
            inspections={inspectionViews}
            checklistEnabled
            checklistByInspection={checklistByInspection}
          />
        ) : (
          <TenancyInspectionSection tenancyId={t.id} inspections={inspectionViews} />
        )}
      </CollapsibleSection>

      {checklistEnabled ? (
        <CollapsibleSection
          id="utilities"
          title="Utilities"
          status={utilityStatusLabel}
        >
          <TenancyUtilitySection tenancyId={t.id} utilities={utilityViews} />
        </CollapsibleSection>
      ) : null}

      {/* Renewal check-in (autopilot Slice A, S460) --------------------- */}
      {renewalCheckin && (
        <CollapsibleSection
          id="renewal"
          title="Renewal"
          status={renewalStatusLabel}
          defaultOpen={renewalCheckin.status === "due"}
        >
          <div className="mb-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-gray-800">
              Handle my renewal &amp; increase
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Turn this on once and Vacantless runs the yearly cycle for you: it
              checks in with your tenant about {String.fromCharCode(8220)}staying
              or leaving{String.fromCharCode(8221)} about 90 days before the lease
              is up, then walks you through the rent increase. Set it once; it
              re-arms every year.
            </p>
            <form action={setRenewalAutopilot} className="mt-3">
              <input type="hidden" name="id" value={t.id} />
              <input type="hidden" name="on" value={t.renewal_autopilot ? "0" : "1"} />
              <button
                type="submit"
                className={
                  t.renewal_autopilot
                    ? "rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800"
                    : "rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white hover:opacity-90"
                }
              >
                {t.renewal_autopilot
                  ? "Autopilot is ON. Turn off"
                  : "Turn on renewal autopilot"}
              </button>
            </form>
          </div>

          <div className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-gray-700">
              Lease completes{" "}
              <span className="font-medium">{renewalCheckin.completionDate}</span>.
              {renewalCheckin.status === "not_ready"
                ? ` The tenant check-in opens ${renewalCheckin.checkinOpensDate}.`
                : ""}
            </p>

            {renewalCheckin.intent ? (
              <div className="mt-3 rounded-xl bg-gray-50 p-3.5">
                <p className="text-sm font-medium text-gray-900">
                  {renewalCheckin.intent === "leaving"
                    ? "Your tenant is planning to move out."
                    : renewalCheckin.intent === "staying"
                      ? "Your tenant is staying."
                      : "Your tenant is not sure yet."}
                </p>
                <p className="mt-1 text-xs text-gray-600">
                  {renewalCheckin.branch === "handoff_turnover"
                    ? "Today shows this unit as coming vacant, with one click to relist it."
                    : "Next step: serve the rent increase in the section below."}
                </p>
              </div>
            ) : (
              <div className="mt-3">
                <form action={requestRenewalCheckin}>
                  <input type="hidden" name="id" value={t.id} />
                  <button
                    type="submit"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    {t.renewal_intent_requested_at
                      ? "Re-send the tenant check-in"
                      : "Ask my tenant: staying or leaving?"}
                  </button>
                </form>
                {t.renewal_intent_requested_at ? (
                  <p className="mt-2 text-xs text-gray-500">
                    Asked on {t.renewal_intent_requested_at.slice(0, 10)}. Send
                    your tenant this one-tap link:
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-gray-500">
                    Or send your tenant this one-tap link directly:
                  </p>
                )}
                {renewalLink && (
                  <code className="mt-1 block break-all rounded-md bg-gray-100 px-2 py-1.5 text-xs text-gray-700">
                    {renewalLink}
                  </code>
                )}
              </div>
            )}
          </div>

          {/* S770 (REVIEW-S770 section 6): the tenant gave notice. Record the
              day; Today gets the coming-vacant card and the one-click relist. */}
          <div className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-gray-800">Tenant gave notice?</p>
            <p className="mt-1 text-xs text-gray-500">
              Record the day they leave: an N9, a text, a conversation. Today then shows the unit
              as coming vacant. One click relists it, with viewings allowed from three weeks before.
              An N12 or N13 does not relist the unit. Those end in your own use or repairs. An N4,
              N5 or N8 can end with the tenant leaving. Record the date here when it is set.
            </p>
            {moveOutFlash ? (
              <p className="mt-2 text-xs font-medium text-emerald-700" role="status">
                {moveOutFlash}
              </p>
            ) : null}
            <form action={recordMoveOut} className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={t.id} />
              <input type="hidden" name="move_out_source" value="tenant_notice" />
              <label className="block text-xs font-medium text-gray-600">
                Move-out date
                <input
                  type="date"
                  name="move_out_date"
                  defaultValue={t.move_out_date ?? ""}
                  className="mt-1 block rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </label>
              <button
                type="submit"
                className="rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white hover:opacity-90"
              >
                {t.move_out_date ? "Update" : "Save"}
              </button>
            </form>
            {comingVacant ? (
              <div className={`mt-4 rounded-xl p-3.5 ${comingVacant.relisted ? "bg-emerald-50" : "bg-amber-50"}`}>
                <p className="text-sm font-medium text-gray-900">{comingVacant.title}</p>
                <p className="mt-1 text-xs text-gray-700">
                  {comingVacant.relisted
                    ? comingVacant.line
                    : "Relist it from Today, or open the rental. Viewings may open from " +
                      comingVacant.viewingsFrom +
                      "."}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href={
                      comingVacant.relisted
                        ? `/dashboard/properties/${t.property?.id}?tab=distribute#distribute-header`
                        : "/dashboard"
                    }
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    {comingVacant.relisted ? "See the rental" : "Relist from Today"}
                  </Link>
                  {t.tenants.length > 0 ? (
                    <form action={sendShowingHeadsUp}>
                      <input type="hidden" name="tenancy_id" value={t.id} />
                      <button
                        type="submit"
                        className="rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white hover:opacity-90"
                      >
                        Email the tenant: viewings from {comingVacant.viewingsFrom}
                      </button>
                    </form>
                  ) : null}
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  The email says viewings are coming. Each one gets 24 hours&apos; written notice.
                  It is saved in Messages below.
                </p>
              </div>
            ) : null}
          </div>
        </CollapsibleSection>
      )}

      {/* Rent increase (N1 v1) ------------------------------------------- */}
      {rentIncreasePendingConfirm && (
        <CollapsibleSection
          id="rent-increase"
          title="Rent increase"
          status="Confirm rent"
          defaultOpen={openSection === "rent-increase"}
        >
          <form
            action={watchLease}
            className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
          >
            <input type="hidden" name="tenancy_id" value={t.id} />
            <p className="text-sm font-semibold text-gray-700">
              Confirm current rent before tracking starts
            </p>
            <p className="mb-4 mt-1 text-xs text-gray-500">
              The N1 and reminder math will use the confirmed current rent, not a stale lease amount.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Lease start</label>
                <input
                  type="date"
                  name="start_date"
                  required
                  defaultValue={t.start_date ?? ""}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Lease rent ($)</label>
                <input
                  id="tenancy-detail-rent-confirm"
                  type="number"
                  name="rent"
                  step="0.01"
                  min="0"
                  defaultValue={dollars(t.rent_cents)}
                  className={inputCls}
                />
              </div>
            </div>
            <RentReconciliationFields
              rentInputId="tenancy-detail-rent-confirm"
              defaultRentCents={t.rent_cents}
              defaultCurrentEffectiveDate={t.last_rent_increase_date}
              className="mt-4"
            />
            <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3">
              <label className="flex items-start gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  name="rent_control_exempt"
                  defaultChecked={t.property?.rent_control_exempt === true}
                  className="mt-0.5"
                />
                <span>
                  This unit was first occupied after Nov 15, 2018 (rent-control exempt).
                  <span className="mt-0.5 block text-xs text-gray-500">
                    We store your classification and do not determine it for you.
                  </span>
                </span>
              </label>
              <div className="mt-3">
                <label className={labelCls}>First occupancy date (optional)</label>
                <input
                  type="date"
                  name="first_occupancy_date"
                  defaultValue={t.property?.first_occupancy_date ?? ""}
                  className={`${inputCls} max-w-xs`}
                />
              </div>
            </div>
            <button type="submit" className={`${SECONDARY_ACTION_CLASS} mt-4`}>
              Confirm &amp; track rent increases
            </button>
          </form>
        </CollapsibleSection>
      )}

      {rentIncrease && (
        <CollapsibleSection
          id="rent-increase"
          title="Rent increase"
          status={RENT_INCREASE_STATUS_LABEL[rentIncrease.status] ?? undefined}
          defaultOpen={openSection === "rent-increase"}
        >
          {lastIncreaseUnknown({ startDate: t.start_date, lastIncreaseDate: t.last_rent_increase_date }, todayOntario) && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Check before you serve. This lease is over a year old and has no last increase date, so the dates below
              are counted from move-in and may be too early. An increase that starts less than 12 months after the last
              one is void. Set the date with the link under this card. If rent has never gone up, use the move-in date.
            </p>
          )}
          <div className="mb-3">
            <RentIncreaseCard
              result={rentIncrease}
              n1Href={`/dashboard/tenancies/${t.id}/n1`}
            />
          </div>
          <RentIncreaseMarketNote context={marketContext} />
          {/* Set/confirm the inputs the autopilot derives from. The card +
              cron read last_rent_increase_date + the property exemption; this
              links to the prefilled "Watch a lease" confirm flow to set them. */}
          <p className="mb-8 text-xs text-gray-500">
            {t.last_rent_increase_date
              ? `Last increase on file: ${t.last_rent_increase_date}.`
              : "No last increase date on file. The dates are counted from move-in."}
            {t.property?.rent_control_exempt ? " Marked rent-control exempt." : ""}{" "}
            <Link
              href={`/dashboard/tenancies/watch?tenancy=${t.id}`}
              className="font-medium text-brand hover:underline"
            >
              Set the rent-increase clock &amp; exemption →
            </Link>
          </p>

          {/* Loop-closer: once you've served the increase, record it so the
              autopilot rolls the anniversary forward and re-arms next year.
              Prefilled from the derived effective date + new amount; both
              editable. Hidden for exempt units (no guideline amounts). */}
          {rentIncrease.status !== "exempt" && (
            <form
              action={recordRentIncrease}
              className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <input type="hidden" name="id" value={t.id} />
              <p className="text-sm font-semibold text-gray-700">
                Served this increase?
              </p>
              <p className="mb-3 text-xs text-gray-500">
                Record it to reset the clock. We&apos;ll start counting toward
                next year&apos;s eligible date from the effective date below.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className={labelCls}>Effective date</label>
                  <input
                    type="date"
                    name="effective_date"
                    required
                    defaultValue={rentIncrease.effectiveDate}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>New monthly rent ($)</label>
                  <input
                    type="number"
                    name="new_rent"
                    step="0.01"
                    min="0"
                    defaultValue={
                      rentIncrease.newRentCents != null
                        ? (rentIncrease.newRentCents / 100).toFixed(2)
                        : dollars(t.rent_cents)
                    }
                    className={inputCls}
                  />
                </div>
                <button
                  type="submit"
                  className={SECONDARY_ACTION_CLASS}
                >
                  Record increase
                </button>
              </div>
            </form>
          )}

          {/* Slice B: serve the N1 on the landlord's behalf + file to vault -- */}
          {rentIncrease.status !== "exempt" && (
            <div className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
              {serveFlash && (
                <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-700">
                  {serveFlash}
                </p>
              )}
              <p className="text-sm font-semibold text-gray-700">Serve the notice</p>
              {n1ServedThisCycle ? (
                <div className="mt-2">
                  <p className="text-sm text-gray-700">
                    Served {t.n1_served_at?.slice(0, 10)}
                    {t.n1_served_method ? ` by ${t.n1_served_method}` : ""}.
                  </p>
                  {n1FiledForCurrentCycle(n1ServedThisCycle, t.n1_filed_document_id) ? (
                    <p className="mt-2 text-xs text-emerald-700">Filed to the document vault.</p>
                  ) : (
                    <div className="mt-3">
                      <p className="mb-1 text-xs text-gray-500">
                        File the served notice to the vault:{" "}
                        <Link
                          href={`/dashboard/tenancies/${t.id}/n1`}
                          className="font-medium text-brand hover:underline"
                          target="_blank"
                        >
                          open the N1 to print &amp; save as PDF
                        </Link>
                        , then upload it.
                      </p>
                      <form action={fileN1Pdf} encType="multipart/form-data" className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="id" value={t.id} />
                        <input type="file" name="document" accept="application/pdf" className="text-xs" />
                        <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                          File to vault
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              ) : rentIncrease.newRentCents == null ? (
                <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {rentIncrease.exempt
                    ? "This unit is exempt from the guideline cap, so there is no guideline N1 amount to serve. Set the increase directly with the tenant."
                    : `The rent-increase guideline for ${rentIncrease.effectiveDate?.slice(0, 4) ?? "this year"} is not in the system yet, so this N1 has no new-rent amount to serve. Once the guideline is added it becomes servable.`}
                </div>
              ) : (
                <form action={serveN1} className="mt-2">
                  <input type="hidden" name="id" value={t.id} />
                  <input type="hidden" name="effective_date" value={rentIncrease.effectiveDate} />
                  <p className="mb-2 text-xs text-gray-500">
                    You stay the named landlord on the notice. Vacantless only delivers it at your direction.
                  </p>
                  <label className="block text-xs font-medium text-gray-600">How are you serving it?</label>
                  <select name="method" className={inputCls}>
                    <option value="email">Email the tenant for me</option>
                    <option value="hand">I served it by hand</option>
                    <option value="mail">I served it by mail</option>
                  </select>
                  <label className="mt-3 flex items-start gap-2 text-xs text-gray-600">
                    <input type="checkbox" name="consent" className="mt-0.5" />
                    <span>The tenant has consented to receive notices electronically (required to email).</span>
                  </label>
                  <button type="submit" className={`${SECONDARY_ACTION_CLASS} mt-3`}>
                    Serve the notice
                  </button>
                </form>
              )}
            </div>
          )}
        </CollapsibleSection>
      )}

      {/* Rent collection (Rotessa + Stripe) ------------------------------ */}
      <CollapsibleSection
        id="rent-collection"
        title="Rent collection"
        status={rentCollectionStatus}
        done={rentAutomatic}
        defaultOpen={openSection === "rent-collection"}
      >
      {rentRailSyncPrompt && (
        <form
          action={updateStripeRentAmount}
          className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm"
        >
          <input type="hidden" name="tenancy_id" value={t.id} />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-950">
                {rentRailSyncTenantName} is still on the old rent on autopay.
              </p>
              <p className="mt-1 text-sm text-emerald-900">
                Your served increase to{" "}
                <span className="font-semibold">{rentRailSyncNewRent}</span>{" "}
                takes effect{" "}
                <span className="font-semibold">{rentRailSyncEffectiveDate}</span>{" "}
                &mdash; update autopay now so they&apos;re billed the new amount automatically on that date.
              </p>
            </div>
            <button
              type="submit"
              className="inline-flex w-full shrink-0 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 sm:w-auto"
            >
              Update the rent on autopay <span aria-hidden="true">&rarr;</span>
            </button>
          </div>
        </form>
      )}

      {/* Stripe Connect — primary rent rail (shown first for now; Rotessa's
          multi-tenant Platform API is closed to new clients, so Stripe is the
          productized path). Rotessa stays below as the secondary rail. */}
      <TenancyStripeRentSection view={stripeRentView} />

      {/* S835c: what the tenant owes for failed rent payments (a record only). */}
      <TenancyNsfCharges
        tenancyId={t.id}
        tenantName={primary?.name ?? null}
        rows={nsfRows}
        todayIso={todayIso}
        message={searchParams.nsf ?? null}
      />

      {/* Rotessa (pre-authorized debit — secondary rail) ------------------ */}
      <div className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        {t.rotessa_customer_id ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip tone="success">Customer on file</StatusChip>
              <span className="text-sm text-gray-600">
                {primary?.name || "Primary tenant"} is set up as a Rotessa customer.
              </span>
            </div>
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-gray-500">Rotessa customer ID</dt>
                <dd className="font-mono text-xs text-gray-700">{t.rotessa_customer_id}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Created</dt>
                <dd className="font-medium text-gray-900">
                  {t.rotessa_customer_synced_at
                    ? new Date(t.rotessa_customer_synced_at).toLocaleString("en-US", { timeZone: DEFAULT_TIME_ZONE })
                    : "-"}
                </dd>
              </div>
            </dl>

            {/* Monthly rent schedule (increment 3) ------------------------ */}
            <div className="border-t border-gray-100 pt-4">
              {t.rotessa_schedule_id ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip tone="success">Rent schedule active</StatusChip>
                    <span className="text-sm text-gray-600">Billed monthly to the primary tenant through Rotessa.</span>
                  </div>
                  <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-gray-500">Amount</dt>
                      <dd className="font-medium text-gray-900">
                        {formatRentCents(rotessaSummary?.amountCents ?? t.rent_cents)}/mo
                      </dd>
                    </div>
                    <div>
                      <dt className="text-gray-500">Last payment</dt>
                      <dd className="font-medium text-gray-900">
                        {rotessaSummary?.lastPaymentIso
                          ? `${rotessaSummary.lastPaymentCents != null ? `${formatRentCents(rotessaSummary.lastPaymentCents)} on ` : ""}${formatProcessDate(rotessaSummary.lastPaymentIso)}${
                              rotessaSummary.lastPaymentState === "processing"
                                ? " (processing at the bank)"
                                : rotessaSummary.lastPaymentState === "failed"
                                  ? " (did not go through)"
                                  : ""
                            }`
                          : rotessaSummary
                            ? "None yet"
                            : "-"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-gray-500">Next payment</dt>
                      <dd className="font-medium text-gray-900">
                        {rotessaSummary?.nextChargeIso ? formatProcessDate(rotessaSummary.nextChargeIso) : "-"}
                      </dd>
                    </div>
                  </dl>
                  {!rotessaSummary && (
                    <p className="text-xs text-gray-500">We couldn&apos;t read this schedule from Rotessa just now.</p>
                  )}
                  {rotessaSummary && !rotessaSummary.scheduleFound && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      Rotessa no longer shows this schedule. It may have been removed in Rotessa.
                    </p>
                  )}
                  <p className="text-xs text-gray-400">
                    Rotessa schedule <span className="font-mono">{t.rotessa_schedule_id}</span>.
                  </p>
                  {t.rent_stop_after && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      Last payment: {formatProcessDate(t.rent_stop_after)}. Rent stops on its own once that payment is taken.
                    </p>
                  )}
                  <div className="flex flex-wrap items-start gap-3">
                    {t.rent_stop_after && (
                      <form action={cancelScheduledRotessaRentStop}>
                        <input type="hidden" name="tenancy_id" value={t.id} />
                        <button className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60">Keep collecting instead</button>
                      </form>
                    )}
                    <details className="text-sm">
                      <summary className="inline-flex cursor-pointer select-none list-none items-center rounded-lg border border-red-200 bg-white px-4 py-2 font-semibold text-red-600 transition hover:bg-red-50 [&::-webkit-details-marker]:hidden">
                        {t.rent_stop_after ? "Change or stop now" : "Stop monthly rent"}
                      </summary>
                      <div className="mt-2 space-y-3 rounded-lg border border-red-100 bg-red-50 p-3">
                        {rotessaLastOptions.length > 0 && (
                          <form action={scheduleRotessaRentStop} className="space-y-2">
                            <input type="hidden" name="tenancy_id" value={t.id} />
                            <label htmlFor="rotessa-last-payment" className="block text-sm text-gray-700">
                              Pick the last payment. Rent keeps collecting through it, then stops on its own.
                            </label>
                            <div className="flex flex-wrap items-center gap-3">
                              <select
                                id="rotessa-last-payment"
                                name="last_payment"
                                defaultValue={
                                  t.rent_stop_after && rotessaLastOptions.some((o) => o.iso === t.rent_stop_after)
                                    ? t.rent_stop_after
                                    : rotessaLastOptions[0].iso
                                }
                                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                              >
                                {rotessaLastOptions.map((o) => (
                                  <option key={o.iso} value={o.iso}>
                                    {o.label}
                                  </option>
                                ))}
                              </select>
                              <button className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60">
                                {t.rent_stop_after ? "Change the last payment" : "Stop after this payment"}
                              </button>
                            </div>
                          </form>
                        )}
                        <form action={stopRotessaRent} className="space-y-2">
                          <input type="hidden" name="tenancy_id" value={t.id} />
                          <p className="text-sm text-gray-700">
                            Or stop now. The schedule is deleted in Rotessa and no more payments are
                            pulled. A payment already in progress at the bank can&apos;t be stopped. The
                            tenant stays a Rotessa customer, so you can set rent up again later.
                          </p>
                          <button className="inline-flex items-center justify-center rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700">
                            Yes, stop rent now
                          </button>
                        </form>
                      </div>
                    </details>
                  </div>
                </div>
              ) : t.rent_cents == null ? (
                <p className="text-sm text-gray-600">
                  Set a monthly rent amount in Lease details below, then you can
                  schedule automatic rent collection.
                </p>
              ) : (
                <form action={createRotessaSchedule} className="space-y-3">
                  <input type="hidden" name="tenancy_id" value={t.id} />
                  <p className="text-sm text-gray-600">
                    Schedule automatic monthly rent of{" "}
                    <span className="font-medium text-gray-900">{formatRentCents(t.rent_cents)}</span>{" "}
                    starting on your chosen date. Your tenant must have authorized
                    their bank in Rotessa first.
                  </p>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label className={labelCls}>First payment date</label>
                      <input
                        type="date"
                        name="process_date"
                        required
                        min={minProcDate}
                        defaultValue={defaultProcessDate}
                        className={inputCls}
                      />
                      <span className="mt-1 block text-xs text-gray-400">
                        At least 2 business days out (e.g. {formatProcessDate(defaultProcessDate)}).
                      </span>
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90"
                      style={{ background: "var(--brand-gradient, var(--brand-color))" }}
                    >
                      Set up monthly rent
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        ) : !rotessaConnected ? (
          <p className="text-sm text-gray-600">
            Connect your Rotessa account in{" "}
            <Link href="/dashboard/settings?tab=banking#rotessa" className="font-medium text-brand hover:underline">
              Settings
            </Link>{" "}
            to collect rent by pre-authorized debit for this tenancy.
          </p>
        ) : !primary?.name ? (
          <p className="text-sm text-gray-600">
            Add a name to the primary tenant above before creating a Rotessa
            customer.
          </p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Create a Rotessa customer for{" "}
              <span className="font-medium text-gray-900">{primary.name}</span>{" "}
              (the primary tenant) to start collecting rent. We send only their
              name and contact details, never bank account numbers.
            </p>
            {rotessaStatus === "error" && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Your last Rotessa connection check reported an error. If creating
                the customer fails, re-test the connection in Settings.
              </p>
            )}
            <form action={createRotessaCustomer}>
              <input type="hidden" name="tenancy_id" value={t.id} />
              <button
                type="submit"
                className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90"
                style={{ background: "var(--brand-gradient, var(--brand-color))" }}
              >
                Create Rotessa customer
              </button>
            </form>
            <form action={linkRotessaCustomer} className="space-y-2 border-t border-gray-100 pt-3">
              <input type="hidden" name="tenancy_id" value={t.id} />
              <label htmlFor="rotessa-link-email" className="block text-sm text-gray-600">
                Already collecting from this tenant in Rotessa? Link them by the email on their
                Rotessa customer. Nothing changes in Rotessa.
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  id="rotessa-link-email"
                  type="email"
                  name="email"
                  required
                  defaultValue={primary?.email ?? ""}
                  className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <button className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60">Link existing customer</button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Chexy — tenant-initiated credit-card pay (a hand-off, NOT a pull
          rail). Opens Chexy's public site in a new tab; no money or bank data
          touches Vacantless. We have no referral or partner code with Chexy. */}
      <div className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-700">
            Pay by credit card
          </span>
          <span className="text-sm font-medium text-gray-900">Chexy</span>
        </div>
        <p className="text-sm text-gray-600">
          Let {primary?.name || "your tenant"} pay rent by Visa or Amex and earn
          card rewards. Chexy charges the renter about 1.75%; you receive rent as
          usual with no setup. Chexy is a third-party service and Vacantless
          charges nothing for this.
        </p>
        <a
          href="https://chexy.co/"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 shadow-sm transition hover:bg-gray-50"
        >
          Set up with Chexy →
        </a>
      </div>
      </CollapsibleSection>

      {/* Manual payments (e-transfer / cheque / cash) -------------------- */}
      <CollapsibleSection title="Payments received" status={paymentsStatus}>
      <div className="mb-8 space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-gray-600">
          Record rent you collected manually (e-transfer, cheque, or cash) and
          reconcile it against the monthly rent. This is a bookkeeping log. No
          money moves here. For automatic pre-authorized debit, use rent
          collection above.
        </p>

        {/* Annual rent receipt (S382) — a year-end Statement of Rent Paid the
            tenant can use for taxes, built from the payments below. */}
        {receiptYears.length > 0 && (
          <form
            method="get"
            action={`/dashboard/tenancies/${t.id}/receipt`}
            target="_blank"
            className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-100 bg-gray-50/60 p-4"
          >
            <div>
              <label
                htmlFor="receipt-year"
                className="block text-xs font-semibold uppercase tracking-wide text-gray-500"
              >
                Rent receipt
              </label>
              <p className="mt-0.5 text-xs text-gray-500">
                A year-end statement of rent paid for the tenant&apos;s taxes.
              </p>
            </div>
            <select
              id="receipt-year"
              name="year"
              defaultValue={String(receiptDefaultYear)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            >
              {receiptYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="rounded-lg border border-brand bg-white px-3 py-2 text-sm font-medium text-brand hover:bg-brand hover:text-white"
            >
              Open rent receipt
            </button>
          </form>
        )}

        {/* Reconcile summary by rent period */}
        {payments.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-gray-50/60 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Reconciliation
              </span>
              <span className="text-sm text-gray-700">
                Total collected:{" "}
                <span className="font-semibold text-gray-900">
                  {formatMoneyCents(reconciliation.totalCollectedCents)}
                </span>
              </span>
            </div>
            <ul className="divide-y divide-gray-100">
              {reconciliation.buckets.map((b) => (
                <li
                  key={b.period ?? "unassigned"}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="flex items-center gap-2">
                    <span className="text-gray-900">{b.label}</span>
                    {b.status === "paid" && b.expectedCents != null && (
                      <StatusChip tone="success">Paid</StatusChip>
                    )}
                    {b.status === "short" && <StatusChip tone="warn">Short</StatusChip>}
                    {b.status === "over" && <StatusChip tone="info">Over</StatusChip>}
                    {b.status === "unassigned" && (
                      <StatusChip tone="neutral">Unassigned</StatusChip>
                    )}
                    <span className="text-xs text-gray-400">
                      {b.count} payment{b.count === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="text-gray-700">
                    {formatMoneyCents(b.collectedCents)}
                    {b.expectedCents != null && (
                      <span className="text-gray-400">
                        {" / "}
                        {formatMoneyCents(b.expectedCents)}
                        {b.balanceCents != null && b.balanceCents !== 0 && (
                          <span
                            className={
                              b.balanceCents < 0 ? "text-amber-600" : "text-blue-600"
                            }
                          >
                            {" ("}
                            {b.balanceCents < 0 ? "" : "+"}
                            {formatMoneyCents(b.balanceCents)}
                            {")"}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Ledger of individual payments */}
        {payments.length > 0 && (
          <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
            {payments.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium text-gray-900">
                    {formatMoneyCents(p.amount_cents)}
                  </span>
                  <span className="ml-2 text-gray-500">
                    {paymentMethodLabel(p.method)} · {p.paid_on}
                  </span>
                  <span className="ml-2 block text-xs text-gray-400">
                    {formatPeriodMonth(p.period_month)}
                    {p.reference ? ` · Ref ${p.reference}` : ""}
                    {p.note ? ` · ${p.note}` : ""}
                  </span>
                </span>
                <form action={deletePayment} className="shrink-0">
                  <input type="hidden" name="tenancy_id" value={t.id} />
                  <input type="hidden" name="payment_id" value={p.id} />
                  <button className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50">
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}

        {/* Record-payment form */}
        <form
          action={recordPayment}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white p-4"
        >
          <input type="hidden" name="tenancy_id" value={t.id} />
          <div className="w-28">
            <label className={labelCls}>Amount ($)</label>
            <input
              name="amount"
              type="number"
              step="0.01"
              min="0"
              required
              defaultValue={dollars(t.rent_cents)}
              className={inputCls}
            />
          </div>
          <div className="w-36">
            <label className={labelCls}>Method</label>
            <select name="method" defaultValue="e_transfer" className={inputCls}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {paymentMethodLabel(m)}
                </option>
              ))}
            </select>
          </div>
          <div className="w-40">
            <label className={labelCls}>Date received</label>
            <input
              name="paid_on"
              type="date"
              required
              defaultValue={todayIso}
              className={inputCls}
            />
          </div>
          <div className="w-36">
            <label className={labelCls}>For month (optional)</label>
            <input name="period_month" type="month" defaultValue={thisMonth} className={inputCls} />
          </div>
          <div className="w-32">
            <label className={labelCls}>Reference (optional)</label>
            <input name="reference" placeholder="Cheque #" className={inputCls} />
          </div>
          <div className="min-w-[8rem] flex-1">
            <label className={labelCls}>Note (optional)</label>
            <input name="note" className={inputCls} />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90"
            style={{ background: "var(--brand-gradient, var(--brand-color))" }}
          >
            Record payment
          </button>
        </form>
      </div>
      </CollapsibleSection>

      {/* S878i: the tenant page (one link: rent, receipts, move-in checklist,
          repairs, emergency number). ---------------------------------------- */}
      <CollapsibleSection
        id="tenant-page"
        title="Tenant page"
        status={t.tenant_page_token ? `Move-in ${tenantChecklist.done} of ${tenantChecklist.total}` : "Not shared yet"}
      >
        <div className="mb-8 space-y-3 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-sm text-gray-600">
            One link for your tenant, no account. Their rent and yearly receipts, a move-in checklist, the emergency number and the repair form.
          </p>
          {t.tenant_page_token ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <CopyLinkButton path={tenantPagePath(t.tenant_page_token)} label="Copy tenant page link" />
                <Link
                  href={tenantPagePath(t.tenant_page_token)}
                  target="_blank"
                  className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Preview
                </Link>
              </div>
              <ul className="grid gap-1 text-sm sm:grid-cols-2">
                {MOVE_IN_CHECKLIST.map((item) => (
                  <li key={item.key} className={tenantChecklistDone.has(item.key) ? "text-green-700" : "text-gray-500"}>
                    {tenantChecklistDone.has(item.key) ? "Done: " : "Not yet: "}
                    {item.title}
                  </li>
                ))}
              </ul>
              {!t.report_token && (
                <p className="text-xs text-gray-500">To add the repair form to this page, make the reporting link under Repairs.</p>
              )}
            </>
          ) : (
            <form action={createTenantPage}>
              <input type="hidden" name="tenancy_id" value={t.id} />
              <button type="submit" className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
                Make the tenant page
              </button>
            </form>
          )}
          {searchParams.tenantpage === "ready" && t.tenant_page_token ? (
            <p className="text-xs text-green-700">Link ready. Copy it and send it to your tenant.</p>
          ) : searchParams.tenantpage === "forbidden" ? (
            <p className="text-xs text-amber-700">Ask the account owner to make this link.</p>
          ) : null}
        </div>
      </CollapsibleSection>

      {/* Maintenance (work-order module Slice 3) -------------------------- */}
      <CollapsibleSection id="maintenance" title="Repairs" status={maintenanceStatus}>
      <div className="mb-8 space-y-5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-gray-600">
            Repair and maintenance jobs for this unit. Log an issue here; assign a
            trade, set a cost, and track it to done in Repairs.
          </p>
          <Link
            href="/dashboard/maintenance"
            className="shrink-0 text-sm font-medium text-brand hover:underline"
          >
            Open in Repairs →
          </Link>
        </div>

        {/* Tenant report link (Option B Slice 2 — tokenized tenant intake). The
            tenant uses this stable link to report issues with no account. */}
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-800">Tenant reporting link</p>
              <p className="text-xs text-gray-500">
                Share this with the tenant so they can report maintenance issues
                (with photos or video). No account needed.
              </p>
            </div>
            {t.report_token ? (
              <div className="flex shrink-0 items-center gap-2">
                <CopyLinkButton
                  path={tenantReportPath(t.report_token)}
                  label="Copy tenant link"
                />
                <Link
                  href={tenantReportPath(t.report_token)}
                  target="_blank"
                  className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Preview →
                </Link>
              </div>
            ) : (
              <form action={generateTenantReportLink} className="shrink-0">
                <input type="hidden" name="tenancy_id" value={t.id} />
                <button
                  type="submit"
                  className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                >
                  Create reporting link
                </button>
              </form>
            )}
          </div>
          {searchParams.report === "locked" ? (
            <p className="mt-2 text-xs text-amber-700">
              Tenant reporting comes with Landlord and up.
            </p>
          ) : searchParams.report === "ready" && t.report_token ? (
            <p className="mt-2 text-xs text-green-700">
              Link ready. Copy it and send it to your tenant.
            </p>
          ) : null}
        </div>

        {workOrders.length > 0 ? (
          <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
            {workOrders.map((w) => (
              <li
                key={w.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium text-gray-900">{w.title}</span>
                  <span className="ml-2 block text-xs text-gray-400">
                    {workOrderCategoryLabel(w.category)}
                    {w.trade ? ` · ${w.trade.name}` : " · Unassigned"}
                    {w.scheduled_for ? ` · scheduled ${w.scheduled_for}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="flex items-center gap-1.5">
                    <StatusChip tone={woChipTone(workOrderPriorityTone(w.priority))}>
                      {workOrderPriorityLabel(w.priority)}
                    </StatusChip>
                    <StatusChip tone={woChipTone(workOrderStatusTone(w.status))}>
                      {workOrderStatusLabel(w.status)}
                    </StatusChip>
                  </span>
                  {statusOffersTenantUpdate(w.status) && (
                    <Link
                      href={`/dashboard/tenancies/${t.id}?wo_msg=${w.status}&wo_id=${w.id}#message`}
                      className="text-xs font-medium text-brand hover:underline"
                    >
                      Tell the tenant →
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-6 text-center text-sm text-gray-500">
            No maintenance logged for this unit yet.
          </p>
        )}

        {/* Report-an-issue form */}
        <form
          action={reportTenancyIssue}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white p-4"
        >
          <input type="hidden" name="tenancy_id" value={t.id} />
          <div className="min-w-[12rem] flex-1">
            <label className={labelCls}>Issue</label>
            <input
              name="title"
              required
              placeholder="e.g. Kitchen faucet leaking"
              className={inputCls}
            />
          </div>
          <div className="w-40">
            <label className={labelCls}>Category</label>
            <select name="category" defaultValue="general" className={inputCls}>
              {WORK_ORDER_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {workOrderCategoryLabel(c)}
                </option>
              ))}
            </select>
          </div>
          <div className="w-32">
            <label className={labelCls}>Priority</label>
            <select name="priority" defaultValue="normal" className={inputCls}>
              {WORK_ORDER_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {workOrderPriorityLabel(p)}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-[10rem] flex-1">
            <label className={labelCls}>Details (optional)</label>
            <input name="description" placeholder="Access notes, what's needed…" className={inputCls} />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:opacity-90"
            style={{ background: "var(--brand-gradient, var(--brand-color))" }}
          >
            Report issue
          </button>
        </form>
      </div>
      </CollapsibleSection>

      {/* Tenant messages (email / SMS) ----------------------------------- */}
      <CollapsibleSection
        id="message"
        title="Tenant messages"
        status={messagesStatus}
        defaultOpen={!!initialTemplateId || !!initialDetails}
      >
      <div className="mb-8 space-y-5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-gray-600">
          Message the tenants on this tenancy by email and/or text, rent
          reminders, maintenance notices, or general updates. Messages send under
          your brand; replies come back to your reply-to address.{" "}
          <Link href="/dashboard/tenancies/message-templates" className="font-medium text-brand hover:underline">
            Manage saved templates
          </Link>
          .
        </p>

        {(initialTemplateId || initialDetails) && (
          <div className="rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm text-gray-700">
            A maintenance update is loaded below
            {initialDetails ? ", with this job's quote and expected dates filled in" : ""}, ready
            for you to review, fill in any remaining details in [brackets], and send.
          </div>
        )}

        {tenants.length === 0 ? (
          <p className="text-sm text-gray-500">Add a tenant above to send a message.</p>
        ) : (
          <TenantMessageComposer
            tenancyId={t.id}
            tenants={composerTenants}
            templates={templates}
            smsAllowed={smsAllowed}
            orgName={org?.name ?? null}
            propertyAddress={t.property?.address ?? null}
            rentCents={t.rent_cents}
            orgContactEmail={org?.public_contact_email ?? null}
            orgContactPhone={org?.public_contact_phone ?? null}
            initialTemplateId={initialTemplateId}
            initialDetails={initialDetails}
            sendAction={sendTenantMessage}
            schedulingEnabled={schedulingEnabled}
            undoSeconds={UNDO_WINDOW_SECONDS}
            enqueueUndoAction={enqueueTenantMessageForUndo}
            flushScheduledAction={flushScheduledTenantMessage}
            cancelScheduledAction={cancelScheduledTenantMessage}
          />
        )}

        {schedulingEnabled && scheduledMessages.length > 0 && (
          <div className="border-t border-gray-100 pt-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
              Scheduled messages
            </h3>
            <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
              {scheduledMessages.map((m) => (
                <li key={m.id} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="font-medium text-gray-900">
                        {m.subject || (m.channel === "sms" ? "Text message" : "(no subject)")}
                      </span>
                      <span className="ml-2 text-xs text-gray-400">
                        {channelLabel(m.channel)} · {formatCommsDateTime(m.scheduled_send_at, org?.booking_timezone ?? "America/Toronto")}
                      </span>
                    </span>
                    <form
                      action={async () => {
                        "use server";
                        await cancelScheduledTenantMessage(m.id);
                      }}
                    >
                      <button className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50">
                        Cancel
                      </button>
                    </form>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-gray-500">{m.body}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Message history */}
        {messages.length > 0 && (
          <div className="border-t border-gray-100 pt-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
              Sent history
            </h3>
            <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
              {messages.map((m) => (
                <li key={m.id} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="font-medium text-gray-900">
                        {m.subject || (m.channel === "sms" ? "Text message" : "(no subject)")}
                      </span>
                      <span className="ml-2 text-xs text-gray-400">
                        {channelLabel(m.channel)} · {formatCommsDateTime(m.created_at, org?.booking_timezone ?? "America/Toronto")}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">
                      {m.sent_count} sent
                      {m.failed_count > 0 ? `, ${m.failed_count} failed` : ""}
                      {m.skipped_count > 0 ? `, ${m.skipped_count} skipped` : ""}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-gray-500">{m.body}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      </CollapsibleSection>

      {/* Lifecycle actions ----------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        {t.status !== "ended" && !rentLive && !rotessaLive && (
          <form action={endTenancy}>
            <input type="hidden" name="id" value={t.id} />
            <button className={SECONDARY_ACTION_CLASS}>End tenancy</button>
          </form>
        )}
        {t.status !== "ended" && (rentLive || rotessaLive) && (
          <details className="w-full sm:w-auto">
            <summary className={`${SECONDARY_ACTION_CLASS} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
              End tenancy
            </summary>
            <form action={endTenancy} className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <input type="hidden" name="id" value={t.id} />
              <div>
                <label htmlFor="end-tenancy-date" className="mb-1 block text-xs font-medium text-gray-600">
                  Tenancy end date
                </label>
                <input
                  id="end-tenancy-date"
                  type="date"
                  name="end_date"
                  defaultValue={t.end_date ?? todayIso}
                  className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="end-tenancy-last-payment" className="mb-1 block text-xs font-medium text-gray-600">
                  Last rent payment ({formatRentCents(t.rent_cents)} automatic monthly debit)
                </label>
                <select
                  id="end-tenancy-last-payment"
                  name="last_payment"
                  defaultValue={
                    t.rent_stop_after && endLastPaymentOptions.some((o) => o.iso === t.rent_stop_after)
                      ? t.rent_stop_after
                      : "now"
                  }
                  className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                >
                  <option value="now">No more payments. Stop rent now.</option>
                  {endLastPaymentOptions.map((o) => (
                    <option key={o.iso} value={o.iso}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-gray-500">
                  Pick a date and rent keeps collecting through that payment, then stops on its own.
                  {t.rotessa_customer_id && " The tenant's Rotessa customer is archived once rent stops."}
                </span>
              </div>
              <button className={SECONDARY_ACTION_CLASS}>End tenancy</button>
            </form>
          </details>
        )}
        <form action={deleteTenancy}>
          <input type="hidden" name="id" value={t.id} />
          <button className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50">
            Delete tenancy
          </button>
        </form>
        <p className="text-xs text-gray-400">
          Ending keeps the record; deleting removes it and its tenants permanently.
          {(rentLive || rotessaLive) && " A tenancy with automatic rent running can't be deleted until the rent has stopped."}
        </p>
      </div>
    </div>
  );
}
