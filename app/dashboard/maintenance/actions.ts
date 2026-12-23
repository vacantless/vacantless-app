"use server";

import { refreshFactsForCurrentOrg } from "@/lib/property-facts-refresh";
import { landlordRecordedEntryNote } from "@/lib/visit-units";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { parseAmountToCents, parseDateOrNull } from "@/lib/payments";
import {
  validateWorkOrderInput,
  validateStatusChange,
  validateTradeContactInput,
  validateQuoteTimeline,
  statusOffersTenantUpdate,
} from "@/lib/work-orders";
import { validateDirectoryListingInput, minimizeForDirectory } from "@/lib/directory";
import {
  isFeatureEnabledForOrg,
  loadOrganizationFeatureFlags,
  type OrgFeatureKey,
} from "@/lib/feature-entitlements";
import {
  workOrderTitleFromReport,
  normalizeDeclineReason,
} from "@/lib/incident-reports";
import {
  generateDispatchToken,
  dispatchTokenExpiry,
  normalizeOperatorNote,
  validateScheduleConfirmation,
  formatDispatchDate,
  tradeJobUrl,
  ACTIVE_DISPATCH_STATUSES,
  dispatchBriefOk,
} from "@/lib/work-order-dispatch";
import { sendTradeDispatchInvite, sendTenantMessageEmail } from "@/lib/email";
import { sendOrgNotification, type NotifyOrg } from "@/lib/notifications-server";
import { firstWord } from "@/lib/notifications";
import {
  validateDispatchMessage,
  canPostDispatchMessage,
} from "@/lib/dispatch-messages";
import { validateMediaUpload, extForType } from "@/lib/incident-media";
import {
  INCIDENT_MEDIA_BUCKET,
  createIncidentMediaDownloadUrls,
  removeIncidentMedia,
} from "@/lib/incident-media-server";
import { validateDocumentUpload } from "@/lib/documents";
import { createUploadedVaultDocument } from "@/lib/documents-server";
import {
  workOrderMediaStoragePath,
  MAX_PHOTOS_PER_WORK_ORDER,
} from "@/lib/work-order-media";
import { randomUUID, randomBytes } from "crypto";
import { fixCheckEmailOn, FIX_CHECK_EVENT_KEY, appendHistory } from "@/lib/visit-outcome";
import { ensureFixCheckToken, clearBookedDates, releaseVisitForEndedOffer, guardedVisitWrite } from "@/lib/visit-outcome-server";
import { ensureVisitUnits, visitRecipients, type VisitUnitRow } from "@/lib/visit-units-server";
import { sendVisitNotices, sendVisitMessage, sendTradeVisitEmail, windowStartMs, sendVisitHeadsUp, lastHeadsUpAt, checkNotice, type VisitWindow } from "@/lib/building-visit-server";
import { classifyMove, headsUpCheck, headsUpMinutes, isoDateInTz } from "@/lib/entry-notice";
import { briefingBack, briefingUrl } from "@/lib/briefing-return";
import { splitAddressUnit } from "@/lib/address-unit";
import { parseJobMinutes } from "@/lib/visit-plan";
import { canFold, foldStatus, addedJobAskText, type FoldOrder } from "@/lib/visit-fold";
import { parseStars, parseHireAgain, canRateWorkOrder } from "@/lib/trade-ratings";
import { standinReason, validStandin } from "@/lib/standin";
import { isActiveStatus as isOpenWorkOrderStatus } from "@/lib/work-orders";
import { timeStrToMinutes, minutesToLabel } from "@/lib/booking";
import {
  validateDayWindow,
  normalizeWindows,
  dedupeWindows,
  windowKey,
  windowsToRules,
  datesInPlay,
  expandRulesToDates,
  type DayWindow as RsDayWindow,
  type SupplierWindowRule as RsSupplierRule,
} from "@/lib/repair-scheduling";

// The public app origin for deep links in notifications (matches lib/email.ts).
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://vacantless-app.vercel.app";

// The branding fields the notification shell needs, narrowed from getCurrentOrg.
function notifyOrgOf(org: {
  id: string;
  name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
}): NotifyOrg {
  return {
    id: org.id,
    name: org.name,
    brand_color: org.brand_color,
    logo_url: org.logo_url,
    reply_to_email: org.reply_to_email,
  };
}

async function orgFeatureEnabled(
  org: { id: string; plan?: string | null },
  featureKey: OrgFeatureKey,
): Promise<boolean> {
  const supabase = createClient();
  const featureFlags = await loadOrganizationFeatureFlags(supabase, org.id, [
    featureKey,
  ]);
  return isFeatureEnabledForOrg(
    featureKey,
    { ...org, featureFlags },
    { env: process.env },
  );
}

// Job title + property address + the tenancy's primary-tenant contact for a work
// order, used to fill dispatch transition notifications. The operator's RLS
// client scopes both reads to their org. Returns nulls when a piece is missing
// (a job with no tenancy still notifies the trade; the tenant legs just skip).
async function dispatchPartyContext(
  supabase: ReturnType<typeof createClient>,
  workOrderId: string,
): Promise<{
  jobTitle: string;
  propertyAddress: string | null;
  tenantEmail: string | null;
  tenantName: string | null;
}> {
  const { data: wo } = await supabase
    .from("work_orders")
    .select("title, tenancy_id, property:properties(address)")
    .eq("id", workOrderId)
    .maybeSingle();
  const w = (wo as unknown as {
    title: string;
    tenancy_id: string | null;
    property: { address: string } | null;
  } | null) ?? null;

  let tenantEmail: string | null = null;
  let tenantName: string | null = null;
  if (w?.tenancy_id) {
    const { data: tenant } = await supabase
      .from("tenants")
      .select("email, name")
      .eq("tenancy_id", w.tenancy_id)
      .eq("is_primary", true)
      .maybeSingle();
    const t = tenant as { email: string | null; name: string | null } | null;
    tenantEmail = t?.email ?? null;
    tenantName = t?.name ?? null;
  }

  return {
    jobTitle: w?.title ?? "your maintenance request",
    propertyAddress: w?.property?.address ?? null,
    tenantEmail,
    tenantName,
  };
}

// Maintenance work-order + trade-contact actions (self-managed-owner wedge,
// Slice 2 of the work-order module — see VACANTLESS-WORKORDERS-MODULE-SPEC).
//
// We record the owner's maintenance work; we never dispatch a trade or move
// money. Every action is guarded on the manage_work_orders capability
// (owner_admin + operator). Writes set organization_id from getCurrentOrg and
// rely on the per-org RLS WITH CHECK (migration 0054) as the backstop. Optional
// property/tenancy/trade FKs are confirmed to belong to the caller's org before
// they're stored (RLS scopes the lookups), so a forged id can't attach.
//
// REDIRECT-based, like payment-actions.ts (the S170 revalidate-503 WATCH).

const BASE = "/dashboard/maintenance";

function s(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

// "" -> null; otherwise the trimmed value. Used for the optional UUID selects.
function orNull(formData: FormData, name: string): string | null {
  const v = s(formData, name);
  return v === "" ? null : v;
}

// Confirm an optional FK id belongs to the caller's org (RLS scopes the read).
// Returns true when the id is blank (nothing to attach) or it resolves to a row.
async function fkOk(
  supabase: ReturnType<typeof createClient>,
  table: "properties" | "tenancies" | "trade_contacts",
  id: string | null,
): Promise<boolean> {
  if (!id) return true;
  const { data } = await supabase.from(table).select("id").eq("id", id).maybeSingle();
  return !!data;
}

// Confirm a building_key actually names a building the org has at least one unit
// in (RLS scopes the read), so a forged key can't attach a shared cost to a
// building the owner doesn't have. Blank passes (nothing to attach).
async function buildingKeyOk(
  supabase: ReturnType<typeof createClient>,
  buildingKey: string | null,
): Promise<boolean> {
  if (!buildingKey) return true;
  const { data } = await supabase
    .from("properties")
    .select("id")
    .eq("building_key", buildingKey)
    .limit(1);
  return !!(data && data.length > 0);
}

// Expense scope (migration 0057): exactly one of unit / building / none. We
// derive property_id vs building_key from the chosen scope (never read both), so
// the DB CHECK can't be violated, and clear tenancy_id when the cost isn't tied
// to a unit. Returns an error code for a building scope with no building chosen.
type ResolvedScope =
  | { ok: true; propertyId: string | null; buildingKey: string | null; tenancyId: string | null }
  | { ok: false; code: string };

function resolveScope(formData: FormData): ResolvedScope {
  const scope = s(formData, "scope") || "unit"; // default unit (back-compat)
  if (scope === "building") {
    const buildingKey = s(formData, "building_key");
    if (!buildingKey) return { ok: false, code: "scope_building" };
    return { ok: true, propertyId: null, buildingKey, tenancyId: null };
  }
  if (scope === "none") {
    return { ok: true, propertyId: null, buildingKey: null, tenancyId: null };
  }
  // unit (default): honor the property + tenancy selects, ignore any building_key.
  return {
    ok: true,
    propertyId: orNull(formData, "property_id"),
    buildingKey: null,
    tenancyId: orNull(formData, "tenancy_id"),
  };
}

// --- Work orders ------------------------------------------------------------

export async function createWorkOrder(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const check = validateWorkOrderInput({
    title: s(formData, "title"),
    category: s(formData, "category"),
    priority: s(formData, "priority"),
    costCents: parseAmountToCents(s(formData, "cost")),
  });
  if (!check.ok) redirect(`${BASE}?wo=${check.code}`);

  const scope = resolveScope(formData);
  if (!scope.ok) redirect(`${BASE}?wo=${scope.code}`);

  // Quote + expected window (Slice 4). Optional; validated together so a finish
  // before a start (or a negative quote) is caught before the insert.
  const qt = validateQuoteTimeline({
    quoteCents: parseAmountToCents(s(formData, "quote")),
    expectedStart: s(formData, "expected_start"),
    expectedFinish: s(formData, "expected_finish"),
  });
  if (!qt.ok) redirect(`${BASE}?wo=${qt.code}`);

  const supabase = createClient();
  const propertyId = scope.propertyId;
  const buildingKey = scope.buildingKey;
  const tenancyId = scope.tenancyId;
  const tradeContactId = orNull(formData, "trade_contact_id");

  if (
    !(await fkOk(supabase, "properties", propertyId)) ||
    !(await fkOk(supabase, "tenancies", tenancyId)) ||
    !(await fkOk(supabase, "trade_contacts", tradeContactId)) ||
    !(await buildingKeyOk(supabase, buildingKey))
  ) {
    redirect(`${BASE}?wo=notfound`);
  }

  // A trade attached at creation means the job is at least "assigned".
  const status = tradeContactId ? "assigned" : "open";

  await supabase.from("work_orders").insert({
    organization_id: org.id,
    property_id: propertyId,
    building_key: buildingKey,
    tenancy_id: tenancyId,
    trade_contact_id: tradeContactId,
    title: check.value.title,
    description: s(formData, "description") || null,
    category: check.value.category,
    priority: check.value.priority,
    status,
    cost_cents: check.value.costCents,
    after_hours: formData.get("after_hours") === "on",
    quote_cents: qt.value.quoteCents,
    expected_start: qt.value.expectedStart,
    expected_finish: qt.value.expectedFinish,
    reported_on: parseDateOrNull(s(formData, "reported_on")) ?? undefined,
    scheduled_for: parseDateOrNull(s(formData, "scheduled_for")),
  });

  // S881w: property memory keeps up with the work.
  await refreshFactsForCurrentOrg();
  revalidatePath(BASE);
  redirect(`${BASE}?wo=created`);
}

// Attach an operator photo to a work order (S328 dispatch-brief completion). For
// a job that did NOT come from a tenant report, this is the only way to give the
// dispatched trade a picture of the problem. Photos only; bytes land in the
// shared private incident-media bucket under the org's work-orders/ path (the
// bucket's org-folder RLS covers it), and the row points at them. The operator
// has a session, so this is a direct server-side upload (no anon signed-URL
// dance) — bodySizeLimit is already 30mb, comfortably over the 10 MB photo cap.
export async function uploadWorkOrderPhoto(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const workOrderId = s(formData, "work_order_id");
  if (!workOrderId) redirect(`${BASE}?wo=notfound`);

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) {
    redirect(`${BASE}?wo=photo_empty#wo-${workOrderId}`);
  }

  const check = validateMediaUpload({ type: file.type, size: file.size });
  if (!check.ok) redirect(`${BASE}?wo=photo_${check.reason}#wo-${workOrderId}`);
  // Operator attachments are photos; video is the tenant-intake concern.
  if (check.kind !== "image") redirect(`${BASE}?wo=photo_type#wo-${workOrderId}`);

  const supabase = createClient();
  // RLS scopes this read to the caller's org — a forged id resolves to nothing.
  const { data: wo } = await supabase
    .from("work_orders")
    .select("id")
    .eq("id", workOrderId)
    .maybeSingle();
  if (!wo) redirect(`${BASE}?wo=notfound`);

  const { count } = await supabase
    .from("work_order_media")
    .select("id", { count: "exact", head: true })
    .eq("work_order_id", workOrderId);
  if ((count ?? 0) >= MAX_PHOTOS_PER_WORK_ORDER) {
    redirect(`${BASE}?wo=photo_too_many#wo-${workOrderId}`);
  }

  const path = workOrderMediaStoragePath(org.id, workOrderId, randomUUID(), extForType(file.type));
  const bytes = Buffer.from(await file.arrayBuffer());

  const { error: upErr } = await supabase.storage
    .from(INCIDENT_MEDIA_BUCKET)
    .upload(path, bytes, { contentType: file.type, upsert: false });
  if (upErr) redirect(`${BASE}?wo=photo_failed#wo-${workOrderId}`);

  const { error: insErr } = await supabase.from("work_order_media").insert({
    organization_id: org.id,
    work_order_id: workOrderId,
    storage_path: path,
    mime_type: file.type,
    size_bytes: file.size,
    kind: "image",
  });
  if (insErr) {
    // Don't leak an orphaned object if the metadata insert fails.
    await removeIncidentMedia(supabase, [path]);
    redirect(`${BASE}?wo=photo_failed#wo-${workOrderId}`);
  }

  revalidatePath(BASE);
  redirect(`${BASE}?wo=photo_added#wo-${workOrderId}`);
}

export async function uploadWorkOrderReceipt(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const workOrderId = s(formData, "work_order_id");
  if (!workOrderId) redirect(`${BASE}?wo=notfound`);

  const file = formData.get("receipt");
  if (!(file instanceof File) || file.size === 0) {
    redirect(`${BASE}?wo=receipt_empty#wo-${workOrderId}`);
  }
  const check = validateDocumentUpload({ type: file.type, size: file.size });
  if (!check.ok) redirect(`${BASE}?wo=receipt_${check.reason}#wo-${workOrderId}`);

  const supabase = createClient();
  const { data: wo } = await supabase
    .from("work_orders")
    .select("id, title, property_id")
    .eq("id", workOrderId)
    .maybeSingle();
  if (!wo) redirect(`${BASE}?wo=notfound`);
  const workOrder = wo as {
    id: string;
    title: string | null;
    property_id: string | null;
  };

  const titleOverride = s(formData, "receipt_title");
  const result = await createUploadedVaultDocument(supabase, {
    organizationId: org.id,
    file,
    docType: "receipt",
    title:
      titleOverride ||
      (workOrder.title ? `${workOrder.title} receipt` : null),
    workOrderId: workOrder.id,
    propertyId: workOrder.property_id,
  });
  if (!result.ok) redirect(`${BASE}?wo=receipt_failed#wo-${workOrderId}`);

  revalidatePath(BASE);
  if (workOrder.property_id) {
    revalidatePath(`/dashboard/properties/${workOrder.property_id}`);
  }
  redirect(`${BASE}?wo=receipt_added#wo-${workOrderId}`);
}

// Remove an operator-attached work-order photo (bytes + row). RLS scopes the
// lookup/delete to the caller's org.
export async function deleteWorkOrderPhoto(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const mediaId = s(formData, "media_id");
  if (!mediaId) redirect(`${BASE}?wo=notfound`);

  const supabase = createClient();
  const { data: media } = await supabase
    .from("work_order_media")
    .select("work_order_id, storage_path")
    .eq("id", mediaId)
    .maybeSingle();
  if (!media) redirect(`${BASE}?wo=notfound`);
  const m = media as { work_order_id: string; storage_path: string };

  await supabase.from("work_order_media").delete().eq("id", mediaId);
  await removeIncidentMedia(supabase, [m.storage_path]);

  revalidatePath(BASE);
  redirect(`${BASE}?wo=photo_removed#wo-${m.work_order_id}`);
}

export async function updateWorkOrder(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const id = s(formData, "id");
  if (!id) redirect(BASE);

  const check = validateWorkOrderInput({
    title: s(formData, "title"),
    category: s(formData, "category"),
    priority: s(formData, "priority"),
    costCents: parseAmountToCents(s(formData, "cost")),
  });
  if (!check.ok) redirect(`${BASE}?wo=${check.code}`);

  const scope = resolveScope(formData);
  if (!scope.ok) redirect(`${BASE}?wo=${scope.code}`);

  const qt = validateQuoteTimeline({
    quoteCents: parseAmountToCents(s(formData, "quote")),
    expectedStart: s(formData, "expected_start"),
    expectedFinish: s(formData, "expected_finish"),
  });
  if (!qt.ok) redirect(`${BASE}?wo=${qt.code}`);

  const supabase = createClient();
  const propertyId = scope.propertyId;
  const buildingKey = scope.buildingKey;
  const tenancyId = scope.tenancyId;
  const tradeContactId = orNull(formData, "trade_contact_id");

  if (
    !(await fkOk(supabase, "properties", propertyId)) ||
    !(await fkOk(supabase, "tenancies", tenancyId)) ||
    !(await fkOk(supabase, "trade_contacts", tradeContactId)) ||
    !(await buildingKeyOk(supabase, buildingKey))
  ) {
    redirect(`${BASE}?wo=notfound`);
  }

  // RLS scopes the update to the caller's org. status/completed_on are changed
  // only through setWorkOrderStatus (which validates the lifecycle). property_id
  // and building_key are set as an exactly-one-of pair from the chosen scope, so
  // switching a cost from unit to building (or back) never leaves both set.
  await supabase
    .from("work_orders")
    .update({
      property_id: propertyId,
      building_key: buildingKey,
      tenancy_id: tenancyId,
      trade_contact_id: tradeContactId,
      title: check.value.title,
      description: s(formData, "description") || null,
      category: check.value.category,
      priority: check.value.priority,
      cost_cents: check.value.costCents,
      after_hours: formData.get("after_hours") === "on",
      quote_cents: qt.value.quoteCents,
      expected_start: qt.value.expectedStart,
      expected_finish: qt.value.expectedFinish,
      scheduled_for: parseDateOrNull(s(formData, "scheduled_for")),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  // S881w: property memory keeps up with the work.
  await refreshFactsForCurrentOrg();
  revalidatePath(BASE);
  redirect(`${BASE}?wo=saved`);
}

export async function setWorkOrderStatus(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);

  const id = s(formData, "id");
  const to = s(formData, "status");
  if (!id || !to) redirect(BASE);

  const supabase = createClient();
  const statusOrg = await getCurrentOrg();
  if (!statusOrg) redirect(`${BASE}?wo=forbidden`);
  const { data: row } = await supabase
    .from("work_orders")
    .select("status, completed_on, tenancy_id, property_id, building_key")
    .eq("organization_id", statusOrg.id)
    .eq("id", id)
    .maybeSingle();
  if (!row) redirect(`${BASE}?wo=notfound`);

  // When completing, take the completion date from the form (default today).
  const completedOn =
    to === "completed"
      ? (parseDateOrNull(s(formData, "completed_on")) ??
        new Date().toISOString().slice(0, 10))
      : null;

  const check = validateStatusChange(row.status as string, to, completedOn);
  if (!check.ok) redirect(`${BASE}?wo=${check.code}`);

  const { error: statusErr } = await supabase
    .from("work_orders")
    .update({
      status: check.value.status,
      completed_on: check.value.completedOn,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", statusOrg.id)
    .eq("id", id);
  if (statusErr) redirect(`${BASE}?outcome=save_failed#wo-${id}`);

  // S882c: a closed job with a tenant keeps a link that lasts through the
  // "Is it fixed?" window (best-effort; the landlord can also make one).
  const closing = row as { tenancy_id: string | null; property_id: string | null; building_key: string | null };
  if (check.value.status === "completed" && (closing.tenancy_id || (!closing.property_id && closing.building_key))) {
    await ensureFixCheckToken(supabase, {
      orgId: statusOrg.id,
      workOrderId: id,
      nowMs: Date.now(),
      newToken: () => randomBytes(24).toString("base64url"),
    });
  }

  // S881w: property memory keeps up with the work.
  await refreshFactsForCurrentOrg();
  revalidatePath(BASE);

  // Comms tie-in (Slice 4): when the job is tied to a tenancy and the new status
  // is one a tenant would want to hear about, surface a "let the tenant know"
  // offer on return — the maintenance page deep-links to that tenancy's message
  // composer with the matching maintenance template pre-loaded. We never send
  // automatically; the owner reviews and sends.
  const tenancyId = (row as { tenancy_id: string | null }).tenancy_id;
  if (tenancyId && statusOffersTenantUpdate(check.value.status)) {
    // Carry the work-order id so the message offer can pre-fill the tenant note
    // with this job's quote + expected window (Slice 4).
    redirect(`${BASE}?wo=status&notify=${tenancyId}&to=${check.value.status}&wo_id=${id}`);
  }
  redirect(`${BASE}?wo=status`);
}

export async function deleteWorkOrder(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);

  const id = s(formData, "id");
  if (!id) redirect(BASE);

  const supabase = createClient();
  await supabase.from("work_orders").delete().eq("id", id);

  revalidatePath(BASE);
  redirect(`${BASE}?wo=deleted`);
}

// --- Tenant incident reports: operator triage (Option B Slice 3) ------------
//
// Slice 2 let an account-less tenant FILE an incident_report (lands OFF the
// work_orders queue). These two actions are the operator side: APPROVE promotes
// a report to a real work_orders row (atomically, via the approve_incident_report
// SQL fn — migration 0062 — so a double click can't create two work orders) and
// marks the report converted; DECLINE records a reason and closes it. Both reuse
// manage_work_orders (same job: managing the owner's maintenance work) and are
// gated on the incident_intake entitlement (Growth+) — the feature's enforcement
// point, mirroring generateTenantReportLink. We still never dispatch a trade or
// move money: an approved report becomes a normal work order the owner runs the
// same way as any other (Slice 5 is the future trade-dispatch leap).

// Confirm the org may use incident intake (Growth+); redirect to a locked banner
// otherwise. Returns the org so callers can keep using it.
async function requireIncidentIntake(suffix: string) {
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  if (!(await orgFeatureEnabled(org, "incident_intake"))) {
    redirect(`${BASE}?report=locked${suffix}`);
  }
  return org;
}

export async function approveIncidentReport(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?report=forbidden#reports`);
  await requireIncidentIntake("#reports");

  const id = s(formData, "report_id");
  if (!id) redirect(`${BASE}#reports`);

  const supabase = createClient();
  // RLS scopes this to the caller's org; a forged/other-org id finds nothing.
  // We read category + description here so the work-order title is derived in the
  // tested TS helper (the SQL fn only guards/falls back).
  const { data: report } = await supabase
    .from("incident_reports")
    .select("id, category, description, status")
    .eq("id", id)
    .maybeSingle();
  if (!report) redirect(`${BASE}?report=notfound#reports`);
  const r = report as { category: string; description: string; status: string };

  const title = workOrderTitleFromReport(r.category, r.description);

  const { data, error } = await supabase.rpc("approve_incident_report", {
    p_report_id: id,
    p_title: title,
  });
  const result = data as { ok?: boolean; reason?: string; work_order_id?: string } | null;
  if (error || !result?.ok) {
    // not_open = someone already approved/declined it (race or stale page).
    redirect(
      `${BASE}?report=${
        result?.reason === "not_open" ? "notopen" : result?.reason === "message" ? "message" : "failed"
      }#reports`,
    );
  }

  // S881w: property memory keeps up with the work.
  await refreshFactsForCurrentOrg();
  revalidatePath(BASE);
  redirect(`${BASE}?report=approved#reports`);
}

export async function declineIncidentReport(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?report=forbidden#reports`);
  await requireIncidentIntake("#reports");

  const id = s(formData, "report_id");
  if (!id) redirect(`${BASE}#reports`);

  const reason = normalizeDeclineReason(s(formData, "decline_reason"));
  const now = new Date().toISOString();

  const supabase = createClient();
  // RLS scopes the update to the caller's org. The status guard makes the decline
  // a no-op (0 rows) if the report was already converted/declined — surfaced as a
  // "no longer open" notice rather than silently overwriting a converted report.
  const { data: updated } = await supabase
    .from("incident_reports")
    .update({
      status: "declined",
      decline_reason: reason,
      reviewed_at: now,
      updated_at: now,
    })
    .eq("id", id)
    .in("status", ["submitted", "under_review"])
    .select("id");

  revalidatePath(BASE);
  // S776c: a message (noise, not a repair) is closed as "handled", not declined.
  const done = s(formData, "handled") === "1" ? "handled" : "declined";
  redirect(`${BASE}?report=${updated && updated.length > 0 ? done : "notopen"}#reports`);
}

// --- Trade contacts (the owner's own vendor rolodex) ------------------------

export async function createTradeContact(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?trade=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const check = validateTradeContactInput({
    name: s(formData, "name"),
    email: s(formData, "email") || null,
  });
  if (!check.ok) redirect(`${BASE}?trade=${check.code}`);

  const supabase = createClient();
  await supabase.from("trade_contacts").insert({
    organization_id: org.id,
    name: check.value.name,
    trade_type: s(formData, "trade_type") || null,
    phone: s(formData, "phone") || null,
    email: check.value.email,
    note: s(formData, "note") || null,
    city: s(formData, "city") || null,
    // S864g: written authorization to enter on its own when the tenant is out.
    may_enter_alone: formData.get("may_enter_alone") === "1",
    may_enter_alone_at: formData.get("may_enter_alone") === "1" ? new Date().toISOString() : null,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?trade=created#trades`);
}

export async function updateTradeContact(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?trade=forbidden`);

  const id = s(formData, "id");
  if (!id) redirect(BASE);

  const check = validateTradeContactInput({
    name: s(formData, "name"),
    email: s(formData, "email") || null,
  });
  if (!check.ok) redirect(`${BASE}?trade=${check.code}`);

  const supabase = createClient();
  // S867: the stand-in must be another live trade of this account with an
  // email (RLS scopes the read to the caller's org).
  const { data: candRows } = await supabase.from("trade_contacts").select("id, archived, email");
  const standinId = validStandin(id, s(formData, "standin_trade_contact_id"), (candRows ?? []) as { id: string; archived: boolean; email: string | null }[]);
  await supabase
    .from("trade_contacts")
    .update({
      name: check.value.name,
      trade_type: s(formData, "trade_type") || null,
      phone: s(formData, "phone") || null,
      email: check.value.email,
      note: s(formData, "note") || null,
      city: s(formData, "city") || null,
      // S864g: written authorization to enter on its own when the tenant is out.
      may_enter_alone: formData.get("may_enter_alone") === "1",
      may_enter_alone_at: formData.get("may_enter_alone") === "1" ? new Date().toISOString() : null,
      standin_trade_contact_id: standinId,
    })
    .eq("id", id);

  revalidatePath(BASE);
  redirect(`${BASE}?trade=saved#trades`);
}

// Soft-hide a vendor (archived=true) so it drops out of the picker without
// breaking the cost history of past work orders that referenced it.
export async function archiveTradeContact(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?trade=forbidden`);

  const id = s(formData, "id");
  if (!id) redirect(BASE);
  const archived = s(formData, "archived") === "1";

  const supabase = createClient();
  await supabase.from("trade_contacts").update({ archived }).eq("id", id);

  revalidatePath(BASE);
  redirect(`${BASE}?trade=${archived ? "archived" : "restored"}#trades`);
}

// --- Trades directory: the local network (Slice 2) --------------------------
//
// The guardrail holds here exactly as it does for work orders: the owner stays
// the one who chooses, contracts, and pays. These actions only LIST a private
// trade into a cross-org phonebook (opt-in, revocable), pull it back, or COPY a
// network listing into the org's own rolodex. They never dispatch a trade and
// never move money. All three reuse manage_work_orders (same job: managing the
// owner's trades). Writes are org-scoped; the directory_trades RLS (0055) is the
// backstop, and the one cross-org write (used_count++) goes through the
// narrowly-scoped SECURITY DEFINER fn from 0056.

// List one of the org's private trades into the directory (opt-in consent).
// Copies only the minimized public fields across (minimizeForDirectory drops the
// private note); re-lists in place if it was promoted then unlisted before, so
// toggling never leaves duplicate rows.
export async function promoteTradeToDirectory(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?trade=forbidden#trades`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const tradeContactId = s(formData, "trade_contact_id");
  if (!tradeContactId) redirect(`${BASE}?dir=notfound#trades`);

  const supabase = createClient();
  // RLS scopes this read to the caller's org — a forged id resolves to nothing.
  const { data: trade } = await supabase
    .from("trade_contacts")
    .select("id, name, trade_type, phone, email, city")
    .eq("id", tradeContactId)
    .maybeSingle();
  if (!trade) redirect(`${BASE}?dir=notfound#trades`);

  const minimized = minimizeForDirectory({
    name: trade.name,
    trade_type: trade.trade_type,
    phone: trade.phone,
    email: trade.email,
    service_area: s(formData, "service_area"),
  });
  const check = validateDirectoryListingInput({
    businessName: minimized.businessName,
    tradeType: minimized.tradeType,
    serviceArea: minimized.serviceArea,
    blurb: s(formData, "blurb"),
    phone: minimized.phone,
    email: minimized.email,
  });
  if (!check.ok) redirect(`${BASE}?dir=${check.code}#trades`);

  // Owner may let contact details show before an add (default: hidden).
  const contactPublic = s(formData, "contact_public") === "1";

  // Re-list an existing (org, source trade) row instead of inserting a dup.
  const { data: existingRows } = await supabase
    .from("directory_trades")
    .select("id")
    .eq("contributed_by_org", org.id)
    .eq("source_trade_contact_id", tradeContactId)
    .eq("archived", false)
    .limit(1);
  const existing = existingRows?.[0];

  const fields = {
    business_name: check.value.businessName,
    trade_type: check.value.tradeType,
    service_area: check.value.serviceArea,
    blurb: check.value.blurb,
    phone: check.value.phone,
    email: check.value.email,
    city: trade.city ?? null,
    contact_public: contactPublic,
    listed: true,
  };

  if (existing) {
    await supabase
      .from("directory_trades")
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
  } else {
    await supabase.from("directory_trades").insert({
      source: "landlord",
      contributed_by_org: org.id,
      source_trade_contact_id: tradeContactId,
      ...fields,
    });
  }

  await supabase
    .from("trade_contacts")
    .update({ directory_opt_in: true })
    .eq("id", tradeContactId);

  revalidatePath(BASE);
  redirect(`${BASE}?dir=listed#trades`);
}

// Pull the org's listing(s) for a trade back out of the directory (consent is
// revocable). Own-org write (RLS); also clears the rolodex opt-in marker.
export async function unlistDirectoryTrade(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?trade=forbidden#trades`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const tradeContactId = s(formData, "trade_contact_id");
  if (!tradeContactId) redirect(`${BASE}#trades`);

  const supabase = createClient();
  await supabase
    .from("directory_trades")
    .update({ listed: false, updated_at: new Date().toISOString() })
    .eq("contributed_by_org", org.id)
    .eq("source_trade_contact_id", tradeContactId);

  await supabase
    .from("trade_contacts")
    .update({ directory_opt_in: false })
    .eq("id", tradeContactId);

  revalidatePath(BASE);
  redirect(`${BASE}?dir=unlisted#trades`);
}

// The core v1 verb: copy a network listing into the org's private rolodex. From
// there it behaves like any trade the owner added themselves (they call,
// schedule, and pay directly). Reveals contact on this explicit add, dedupes by
// name so a double-add neither duplicates nor inflates the use count, and bumps
// the listing's used_count through the SECURITY DEFINER fn (0056).
export async function addDirectoryTradeToRolodex(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?dir=forbidden#network`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const id = s(formData, "directory_trade_id");
  if (!id) redirect(`${BASE}#network`);

  const supabase = createClient();
  // The directory read policy returns any LISTED, non-archived row including its
  // contact (RLS gates rows, not columns — the browse view strips PII via
  // publicListingView; on an explicit add we DO copy the contact across).
  const { data: listing } = await supabase
    .from("directory_trades")
    .select(
      "id, business_name, trade_type, service_area, phone, email, listed, archived, contributed_by_org",
    )
    .eq("id", id)
    .maybeSingle();
  if (!listing || listing.listed !== true || listing.archived === true) {
    redirect(`${BASE}?dir=notfound#network`);
  }

  // An org's own listing is already in its rolodex — nothing to add.
  if (listing.contributed_by_org && listing.contributed_by_org === org.id) {
    redirect(`${BASE}?dir=own#network`);
  }

  // Honest dedupe: if the org already has a live rolodex entry with this name,
  // don't add a second or inflate the proof-loop count.
  const { data: dupes } = await supabase
    .from("trade_contacts")
    .select("id")
    .eq("organization_id", org.id)
    .eq("archived", false)
    .ilike("name", listing.business_name)
    .limit(1);
  if (dupes && dupes.length > 0) redirect(`${BASE}?dir=already_added#network`);

  await supabase.from("trade_contacts").insert({
    organization_id: org.id,
    name: listing.business_name,
    trade_type: listing.trade_type,
    phone: listing.phone,
    email: listing.email,
    note: listing.service_area
      ? `From the Vacantless trade network · ${listing.service_area}`
      : "From the Vacantless trade network",
    // S776e (0284): ratings of this trade count toward the listing.
    directory_trade_id: id,
  });

  // Proof-loop flywheel (cross-org write via the SECURITY DEFINER fn from 0056;
  // it re-checks listed + not-archived and ignores self-adds).
  await supabase.rpc("increment_directory_trade_use", { p_id: id });

  revalidatePath(BASE);
  redirect(`${BASE}?dir=added#trades`);
}

// --- In-app trade dispatch (Option B Slice 5 — the guardrail amendment) ------
//
// THE leap past the old "directory + handoff only" guardrail (Noam-authorized,
// S313): the operator DISPATCHES a work order to one of their own trades, the
// trade accepts/declines + quotes + proposes a date via /job/[token], and the
// operator approves the quote by confirming a date, then marks it complete. We
// STILL never move money — the quote is a recorded number, the owner pays the
// trade DIRECTLY. Gated on incident_dispatch (Premium+) on TOP of the
// manage_work_orders capability, so it lands DARK for every non-Premium org. The
// trade side is account-less (token RPCs in 0065); the operator side here is
// ordinary authenticated, RLS-scoped, guarded UPDATEs (the declineIncidentReport
// pattern) — no new SECURITY DEFINER surface beyond the four token RPCs.

// Premium-gate the dispatch surface; redirect to a locked banner otherwise.
async function requireIncidentDispatch(suffix: string) {
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  if (!(await orgFeatureEnabled(org, "incident_dispatch"))) {
    redirect(`${BASE}?disp=locked${suffix}`);
  }
  return org;
}

// Slice 0 Block C: a one-time per-org acknowledgment that the operator hires +
// pays the trade directly, vets them, and that Vacantless is not a party. Stamps
// the org so dispatchWorkOrderToTrade can proceed. Premium-gated like the rest of
// the dispatch surface; manage_work_orders required.
export async function acknowledgeDispatchTerms() {
  await requireCapability("manage_work_orders", `${BASE}?disp=forbidden`);
  const org = await requireIncidentDispatch("");

  const supabase = createClient();
  // The acting member's auth uid is recorded for the audit trail (best-effort).
  const { data: auth } = await supabase.auth.getUser();
  await supabase
    .from("organizations")
    .update({
      dispatch_terms_accepted_at: new Date().toISOString(),
      dispatch_terms_accepted_by: auth?.user?.id ?? null,
    })
    .eq("id", org.id);

  revalidatePath(BASE);
  redirect(`${BASE}?disp=terms_accepted`);
}

// Dispatch a work order to one of the org's own trade contacts. Creates a
// work_order_dispatches row (status 'offered') with a single-job magic-link
// token, snapshots who it went to, and emails the trade the /job link
// (best-effort). The partial-unique index (0065) is the hard backstop against a
// second active dispatch; we also check first for a clean error.
export async function dispatchWorkOrderToTrade(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?disp=forbidden`);
  const org = await requireIncidentDispatch("");

  // Slice 0 Block C: the org must have accepted the one-time dispatch terms
  // before any job goes out to a trade.
  if (!org.dispatch_terms_accepted_at) redirect(`${BASE}?disp=terms_required`);

  const workOrderId = s(formData, "work_order_id");
  const tradeContactId = s(formData, "trade_contact_id");
  if (!workOrderId || !tradeContactId) redirect(`${BASE}?disp=notfound`);

  const supabase = createClient();

  // RLS scopes both reads to the caller's org — a forged id resolves to nothing.
  const { data: wo } = await supabase
    .from("work_orders")
    .select("id, title, description, status, property_id, building_key, property:properties(address)")
    .eq("id", workOrderId)
    .maybeSingle();
  if (!wo) redirect(`${BASE}?disp=notfound`);
  const w = wo as unknown as {
    id: string;
    title: string;
    description: string | null;
    status: string;
    property_id: string | null;
    building_key: string | null;
    property: { address: string } | null;
  };

  // The brief gate: don't send a job to a trade with nothing to act on. A trade
  // accepts/quotes from the job page; a blank description makes that impossible
  // (S328 dogfood). The work order can exist bare for the owner's own tracking —
  // this is only the outbound-to-a-trade boundary.
  // S759: a note typed next to Dispatch counts as the brief when the job has no
  // description yet; it is saved as the description so the trade's page shows it.
  if (!dispatchBriefOk(w.description)) {
    const note = s(formData, "operator_note").trim();
    if (!dispatchBriefOk(note)) redirect(`${BASE}?disp=needs_brief`);
    await supabase.from("work_orders").update({ description: note }).eq("id", w.id);
    w.description = note;
  }

  const { data: trade } = await supabase
    .from("trade_contacts")
    .select("id, name, email")
    .eq("id", tradeContactId)
    .maybeSingle();
  if (!trade) redirect(`${BASE}?disp=notfound`);
  const tc = trade as { id: string; name: string; email: string | null };
  if (!tc.email || tc.email.trim() === "") redirect(`${BASE}?disp=no_email`);

  // Reject a second active dispatch up front (the index is the backstop).
  const { data: active } = await supabase
    .from("work_order_dispatches")
    .select("id")
    .eq("work_order_id", workOrderId)
    .in("dispatch_status", ACTIVE_DISPATCH_STATUSES as unknown as string[])
    .limit(1);
  if (active && active.length > 0) redirect(`${BASE}?disp=active_exists`);

  const token = generateDispatchToken();
  const { error: insErr } = await supabase.from("work_order_dispatches").insert({
    organization_id: org.id,
    work_order_id: workOrderId,
    trade_contact_id: tc.id,
    trade_name_snapshot: tc.name,
    trade_email_snapshot: tc.email,
    operator_note: normalizeOperatorNote(s(formData, "operator_note")),
    dispatch_status: "offered",
    trade_access_token: token,
    token_expires_at: dispatchTokenExpiry().toISOString(),
  });
  // A unique-violation here means a race lost to the partial-unique index.
  if (insErr) redirect(`${BASE}?disp=active_exists`);

  // Email the trade the job link (best-effort; never fails the dispatch).
  try {
    await sendTradeDispatchInvite({
      trade_email: tc.email,
      trade_name: tc.name,
      token,
      job_title: w.title,
      property_address: w.property?.address ?? w.building_key ?? null,
      org_name: org.name,
      brand_color: org.brand_color,
      logo_url: org.logo_url,
      reply_to_email: org.reply_to_email,
    });
  } catch {
    // swallow — the dispatch is recorded; the operator can re-send/copy the link
  }

  revalidatePath(BASE);
  redirect(`${BASE}?disp=dispatched`);
}

// Operator approves a submitted quote BY confirming the agreed date (quoted ->
// scheduled in one step). Guarded so a stale page can't approve a dispatch that
// already moved on.
export async function approveDispatchSchedule(formData: FormData) {
  // S884b: the briefing approves a quote in place and comes back to itself.
  const back = briefingBack(formData.get("back"));
  await requireCapability("manage_work_orders", back ? briefingUrl(back, "quote_forbidden") : `${BASE}?disp=forbidden`);
  const orgNow = await getCurrentOrg();
  if (back && orgNow && !(await orgFeatureEnabled(orgNow, "incident_dispatch"))) redirect(briefingUrl(back, "quote_locked"));
  const org = await requireIncidentDispatch("");

  const id = s(formData, "dispatch_id");
  if (!id) redirect(back ? briefingUrl(back, "quote_failed") : BASE);

  const check = validateScheduleConfirmation({ scheduledFor: s(formData, "scheduled_for") });
  if (!check.ok) redirect(back ? briefingUrl(back, "quote_date") : `${BASE}?disp=${check.code}`);
  // From the briefing, the landlord approved the price the card showed. If the
  // trade has changed it since, nothing is booked and the card is shown again.
  const shownRaw = s(formData, "quote_cents");
  const shownCents = /^\d{1,9}$/.test(shownRaw) ? parseInt(shownRaw, 10) : null;
  if (back && check.ok && check.value.scheduledFor < new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" })) redirect(briefingUrl(back, "quote_date"));

  const now = new Date().toISOString();
  const supabase = createClient();
  let approve = supabase
    .from("work_order_dispatches")
    .update({
      dispatch_status: "scheduled",
      scheduled_for: check.value.scheduledFor,
      proposed_by: "operator",
      schedule_confirmed_at: now,
      updated_at: now,
    })
    .eq("id", id)
    .eq("organization_id", org.id)
    .eq("dispatch_status", "quoted");
  if (back) approve = shownCents == null ? approve.is("quote_cents", null) : approve.eq("quote_cents", shownCents);
  const { data: updated } = await approve
    .select("id, work_order_id, trade_email_snapshot, trade_name_snapshot, trade_access_token, scheduled_for");

  // Slice 6: tell the trade they're booked and the tenant the date (best-effort;
  // a mail failure never reverses the schedule). Both events are operator-
  // customizable (copy + cc recipients) via notification_settings.
  const d = updated && updated.length > 0 ? (updated[0] as {
    work_order_id: string;
    trade_email_snapshot: string | null;
    trade_name_snapshot: string | null;
    trade_access_token: string | null;
    scheduled_for: string | null;
  }) : null;
  if (d) {
    const ctx = await dispatchPartyContext(supabase, d.work_order_id);
    const notifyOrg = notifyOrgOf(org);
    const scheduledDate = formatDispatchDate(d.scheduled_for);
    const propertyAddress = ctx.propertyAddress ?? "the property";

    await sendOrgNotification({
      client: supabase,
      org: notifyOrg,
      eventKey: "dispatch.scheduled.trade",
      audienceEmail: d.trade_email_snapshot,
      vars: {
        org_name: org.name ?? "Your property manager",
        property_address: propertyAddress,
        trade_name: d.trade_name_snapshot ?? "there",
        job_title: ctx.jobTitle,
        scheduled_date: scheduledDate,
        job_url: d.trade_access_token ? tradeJobUrl(APP_URL, d.trade_access_token) : "",
      },
    });

    if (ctx.tenantEmail) {
      await sendOrgNotification({
        client: supabase,
        org: notifyOrg,
        eventKey: "dispatch.scheduled.tenant",
        audienceEmail: ctx.tenantEmail,
        vars: {
          org_name: org.name ?? "Your property manager",
          property_address: propertyAddress,
          tenant_first_name: firstWord(ctx.tenantName),
          job_title: ctx.jobTitle,
          scheduled_date: scheduledDate,
        },
      });
    }
  }

  revalidatePath(BASE);
  if (back) {
    revalidatePath("/dashboard");
    redirect(briefingUrl(back, d ? "quote" : "quote_changed"));
  }
  redirect(`${BASE}?disp=${d ? "approved" : "wrong_state"}`);
}

// Operator marks a scheduled dispatch complete.
export async function completeDispatch(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?disp=forbidden`);
  const org = await requireIncidentDispatch("");

  const id = s(formData, "dispatch_id");
  if (!id) redirect(BASE);

  const now = new Date().toISOString();
  const supabase = createClient();
  const { data: updated } = await supabase
    .from("work_order_dispatches")
    .update({ dispatch_status: "completed", completed_at: now, updated_at: now })
    .eq("organization_id", org.id)
    .eq("id", id)
    .eq("dispatch_status", "scheduled")
    .select("id, work_order_id, quote_cents");

  // Slice 6: tell the tenant the work is done (best-effort, customizable).
  const d = updated && updated.length > 0 ? (updated[0] as { work_order_id: string; quote_cents: number | null }) : null;
  if (d) {
    // S759: the trade finished, so the job is done too. Close it today and,
    // when the landlord has not entered a cost, use the trade's quote so the
    // repair reaches the owner statement without retyping it.
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const { data: woRow } = await supabase
      .from("work_orders").select("cost_cents, status").eq("organization_id", org.id).eq("id", d.work_order_id).maybeSingle();
    const wo = woRow as { cost_cents: number | null; status: string } | null;
    // S882c: the tenant is told "done" only when the job really closed. A
    // failed write stops here, before any email.
    let jobClosed = false;
    if (wo && wo.status !== "cancelled") {
      const { error: closeErr } = await supabase
        .from("work_orders")
        .update({
          status: "completed",
          completed_on: today,
          ...(wo.cost_cents == null && d.quote_cents != null ? { cost_cents: d.quote_cents } : {}),
        })
        .eq("organization_id", org.id)
        .eq("id", d.work_order_id);
      if (closeErr) {
        revalidatePath(BASE);
        redirect(`${BASE}?disp=completed_job_open#wo-${d.work_order_id}`);
      }
      jobClosed = true;
    }
    const ctx = await dispatchPartyContext(supabase, d.work_order_id);
    if (jobClosed && ctx.tenantEmail) {
      // S882c: the tenant link is kept alive through the "Is it fixed?" window
      // either way, so the landlord can send it by hand.
      const fixToken = await ensureFixCheckToken(supabase, {
        orgId: org.id,
        workOrderId: d.work_order_id,
        nowMs: Date.now(),
        newToken: () => randomBytes(24).toString("base64url"),
      });
      const tenantVars = {
        org_name: org.name ?? "Your property manager",
        property_address: ctx.propertyAddress ?? "the property",
        tenant_first_name: firstWord(ctx.tenantName),
        job_title: ctx.jobTitle,
      };
      await sendOrgNotification({
        client: supabase,
        org: notifyOrgOf(org),
        eventKey: "dispatch.completed.tenant",
        audienceEmail: ctx.tenantEmail,
        vars: tenantVars,
      });
      // The "Is it fixed?" email is its own message with its own switch on
      // Every message we send. It is OFF until the account turns it on: no
      // row means off, so the row is read here before anything is sent.
      if (fixToken) {
        const { data: fixSwitch, error: fixSwitchErr } = await supabase
          .from("notification_settings")
          .select("enabled")
          .eq("organization_id", org.id)
          .eq("event_key", FIX_CHECK_EVENT_KEY)
          .maybeSingle();
        if (!fixSwitchErr && fixCheckEmailOn(fixSwitch as { enabled: boolean } | null)) {
          const fixUrl = `${APP_URL}/repair/${fixToken}`;
          await sendOrgNotification({
            client: supabase,
            org: notifyOrgOf(org),
            eventKey: FIX_CHECK_EVENT_KEY,
            audienceEmail: ctx.tenantEmail,
            vars: { ...tenantVars, fix_url: fixUrl },
            action: { label: "Tell us if it is fixed", url: fixUrl },
          });
        }
      }
    }
  }

  // S881w: property memory keeps up with the work.
  await refreshFactsForCurrentOrg();
  revalidatePath(BASE);
  redirect(`${BASE}?disp=${d ? "completed" : "wrong_state"}`);
}

// Operator pulls a dispatch back any time before it's terminal.
export async function cancelDispatch(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?disp=forbidden`);
  const org = await requireIncidentDispatch("");

  const id = s(formData, "dispatch_id");
  if (!id) redirect(BASE);

  const now = new Date().toISOString();
  const supabase = createClient();
  const { data: updated } = await supabase
    .from("work_order_dispatches")
    .update({ dispatch_status: "cancelled", updated_at: now })
    .eq("organization_id", org.id)
    .eq("id", id)
    .in("dispatch_status", ACTIVE_DISPATCH_STATUSES as unknown as string[])
    .select("id, work_order_id, trade_email_snapshot, trade_name_snapshot");

  // Slice 6: tell the trade the job's been pulled (best-effort, customizable).
  const d = updated && updated.length > 0 ? (updated[0] as {
    work_order_id: string;
    trade_email_snapshot: string | null;
    trade_name_snapshot: string | null;
  }) : null;
  let toldDay: string | null = null;
  if (d) {
    // S882c: a cancelled offer does not leave its booked day on the job.
    const jobDateCleared = await clearBookedDates(supabase, {
      orgId: org.id,
      workOrderId: d.work_order_id,
      nowIso: now,
      job: true,
      offer: false,
    });
    if (!jobDateCleared) console.error("cancelDispatch: could not clear the job's booked day", d.work_order_id);
    // S882c: a visit confirmed with that trade is off too, or the tenant keeps
    // getting reminders for a visit with no trade. Nobody is messaged here:
    // the landlord is shown the day the tenant was told.
    const released = await releaseVisitForEndedOffer(supabase, { orgId: org.id, workOrderId: d.work_order_id, nowIso: now, reason: "offer_cancelled" });
    if (!released.ok) console.error("cancelDispatch: could not release the confirmed visit", d.work_order_id);
    toldDay = released.toldDay;
    const ctx = await dispatchPartyContext(supabase, d.work_order_id);
    await sendOrgNotification({
      client: supabase,
      org: notifyOrgOf(org),
      eventKey: "dispatch.cancelled.trade",
      audienceEmail: d.trade_email_snapshot,
      vars: {
        org_name: org.name ?? "Your property manager",
        property_address: ctx.propertyAddress ?? "the property",
        trade_name: d.trade_name_snapshot ?? "there",
        job_title: ctx.jobTitle,
      },
    });
  }

  revalidatePath(BASE);
  if (d && toldDay) redirect(`${BASE}?disp=cancelled_told&told=${toldDay}#wo-${d.work_order_id}`);
  redirect(`${BASE}?disp=${d ? "cancelled" : "wrong_state"}`);
}

// S867 (phase 2 item 5): one tap to send an urgent job to the usual trade's
// stand-in when the usual trade declined, has not accepted within an hour, or
// offered a date later than tomorrow. Cancels the open offer (the trade is
// told, as with Cancel dispatch), then dispatches to the stand-in through the
// normal path. Never runs by itself.
export async function sendToStandin(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?disp=forbidden`);
  const org = await requireIncidentDispatch("");
  if (!org.dispatch_terms_accepted_at) redirect(`${BASE}?disp=terms_required`);

  const workOrderId = s(formData, "work_order_id");
  if (!workOrderId) redirect(`${BASE}?disp=notfound`);
  const supabase = createClient();

  const { data: wo } = await supabase
    .from("work_orders")
    .select("id, status, priority")
    .eq("id", workOrderId)
    .maybeSingle();
  if (!wo) redirect(`${BASE}?disp=notfound`);
  const w = wo as { id: string; status: string; priority: string };

  const { data: lastRows } = await supabase
    .from("work_order_dispatches")
    .select("id, trade_contact_id, dispatch_status, offered_at, proposed_date, scheduled_for, operator_note, trade_email_snapshot, trade_name_snapshot")
    .eq("work_order_id", workOrderId)
    .order("offered_at", { ascending: false })
    .limit(1);
  const latest = ((lastRows ?? []) as {
    id: string;
    trade_contact_id: string | null;
    dispatch_status: string;
    offered_at: string | null;
    proposed_date: string | null;
    scheduled_for: string | null;
    operator_note: string | null;
    trade_email_snapshot: string | null;
    trade_name_snapshot: string | null;
  }[])[0] ?? null;
  const reason = standinReason({
    priority: w.priority,
    jobOpen: isOpenWorkOrderStatus(w.status),
    latest,
    todayLocal: isoDateInTz(Date.now(), org.booking_timezone),
    nowMs: Date.now(),
  });
  if (!reason || !latest?.trade_contact_id) redirect(`${BASE}?disp=standin_not_needed#wo-${workOrderId}`);

  const { data: usual } = await supabase
    .from("trade_contacts")
    .select("standin_trade_contact_id")
    .eq("id", latest!.trade_contact_id as string)
    .maybeSingle();
  const standinId = (usual as { standin_trade_contact_id: string | null } | null)?.standin_trade_contact_id ?? null;
  const { data: st } = standinId
    ? await supabase.from("trade_contacts").select("id, archived, email").eq("id", standinId).maybeSingle()
    : { data: null };
  const stand = st as { id: string; archived: boolean; email: string | null } | null;
  if (!stand || stand.archived || !/@/.test(stand.email ?? "")) redirect(`${BASE}?disp=standin_missing#wo-${workOrderId}`);

  // Pull the open offer first (the one-active-dispatch index requires it).
  if (latest!.dispatch_status !== "declined") {
    const { data: pulled } = await supabase
      .from("work_order_dispatches")
      .update({ dispatch_status: "cancelled", updated_at: new Date().toISOString() })
      .eq("organization_id", org.id)
      .eq("id", latest!.id)
      .in("dispatch_status", ACTIVE_DISPATCH_STATUSES as unknown as string[])
      .select("id");
    if (!pulled || pulled.length === 0) redirect(`${BASE}?disp=wrong_state#wo-${workOrderId}`);
    // S882c: the old trade's booked day and confirmed visit go with the offer.
    // The landlord's job card then says which day the tenant was told.
    const standinNow = new Date().toISOString();
    const standinDates = await clearBookedDates(supabase, { orgId: org.id, workOrderId, nowIso: standinNow, job: true, offer: false });
    const standinVisit = await releaseVisitForEndedOffer(supabase, { orgId: org.id, workOrderId, nowIso: standinNow, reason: "sent_to_standin" });
    if (!standinDates || !standinVisit.ok) console.error("sendToStandin: could not clear the old booking", workOrderId);
    const ctx = await dispatchPartyContext(supabase, workOrderId);
    await sendOrgNotification({
      client: supabase,
      org: notifyOrgOf(org),
      eventKey: "dispatch.cancelled.trade",
      audienceEmail: latest!.trade_email_snapshot,
      vars: {
        org_name: org.name ?? "Your property manager",
        property_address: ctx.propertyAddress ?? "the property",
        trade_name: latest!.trade_name_snapshot ?? "there",
        job_title: ctx.jobTitle,
      },
    });
  }

  const fd = new FormData();
  fd.set("work_order_id", workOrderId);
  fd.set("trade_contact_id", stand!.id);
  fd.set("operator_note", latest!.operator_note ?? "");
  await dispatchWorkOrderToTrade(fd);
}

// S329: the operator replies to a trade's question on a dispatch (the dashboard
// side of the "ask a question" back-channel). Authenticated + RLS-scoped — no
// token RPC. Inserts a sender='operator' message (the RLS policy + the org match
// gate it to the caller's org), then notifies the trade so they come back to the
// job. Text only; no state change, no money. Allowed only while the dispatch is
// live (canPostDispatchMessage); a stale page replying to a closed job is a no-op.
export async function replyToDispatchQuestion(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?disp=forbidden`);
  const org = await requireIncidentDispatch("");

  const dispatchId = s(formData, "dispatch_id");
  if (!dispatchId) redirect(BASE);

  const check = validateDispatchMessage(s(formData, "body"));
  if (!check.ok) redirect(`${BASE}?disp=reply_${check.code}`);

  const supabase = createClient();
  // RLS scopes this read to the caller's org — a forged id resolves to nothing.
  const { data: disp } = await supabase
    .from("work_order_dispatches")
    .select("id, organization_id, work_order_id, dispatch_status, trade_email_snapshot, trade_name_snapshot, trade_access_token")
    .eq("id", dispatchId)
    .maybeSingle();
  const d = disp as {
    id: string;
    organization_id: string;
    work_order_id: string;
    dispatch_status: string;
    trade_email_snapshot: string | null;
    trade_name_snapshot: string | null;
    trade_access_token: string | null;
  } | null;
  if (!d) redirect(`${BASE}?disp=notfound`);
  // The thread is read-only once the job is terminal.
  if (!canPostDispatchMessage(d.dispatch_status)) redirect(`${BASE}?disp=wrong_state`);

  const { error: insErr } = await supabase.from("dispatch_messages").insert({
    organization_id: d.organization_id,
    dispatch_id: d.id,
    sender: "operator",
    body: check.value,
  });
  if (insErr) redirect(`${BASE}?disp=reply_failed`);

  // Tell the trade there's a reply (best-effort, operator-customizable copy + cc).
  const ctx = await dispatchPartyContext(supabase, d.work_order_id);
  await sendOrgNotification({
    client: supabase,
    org: notifyOrgOf(org),
    eventKey: "dispatch.reply.trade",
    audienceEmail: d.trade_email_snapshot,
    vars: {
      org_name: org.name ?? "Your property manager",
      property_address: ctx.propertyAddress ?? "the property",
      trade_name: d.trade_name_snapshot ?? "there",
      job_title: ctx.jobTitle,
      reply: check.value,
      job_url: d.trade_access_token ? tradeJobUrl(APP_URL, d.trade_access_token) : "",
    },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?disp=replied`);
}

// --- Repair scheduling (S386, Slice 2) --------------------------------------
//
// A per-work-order appointment record holds the supplier's offered windows AND
// the tenant's availability (JSONB DayWindow arrays); lib/repair-scheduling.ts
// reconciles them and the operator confirms one agreed slot. We never book the
// supplier's system (the operator types the windows the supplier offered) and
// move no money. All guarded on manage_work_orders + org-scoped; the appointment
// row's organization_id is set from getCurrentOrg and backstopped by RLS (0095).
// The tenant self-serve pick-your-times link is Slice 3; here the operator can
// enter the tenant's availability directly.

// Parse a <input type="time"> "HH:MM" to minutes-of-day, or null.
function timeMin(formData: FormData, name: string): number | null {
  return timeStrToMinutes(s(formData, name));
}

// Load the appointment row for a work order the caller's org owns, creating it
// on first touch. Verifies the work order belongs to the org (RLS-scoped read)
// before any write. Returns null when the work order isn't the caller's.
async function loadOrCreateAppointment(
  supabase: ReturnType<typeof createClient>,
  organizationId: string,
  workOrderId: string,
): Promise<{
  id: string;
  supplier_windows: RsDayWindow[];
  tenant_availability: RsDayWindow[];
  status: string;
} | null> {
  const { data: wo } = await supabase
    .from("work_orders")
    .select("id")
    .eq("id", workOrderId)
    .maybeSingle();
  if (!wo) return null;

  const { data: existing } = await supabase
    .from("work_order_appointments")
    .select("id, supplier_windows, tenant_availability, status")
    .eq("work_order_id", workOrderId)
    .maybeSingle();
  if (existing) {
    const e = existing as {
      id: string;
      supplier_windows: unknown;
      tenant_availability: unknown;
      status: string;
    };
    return {
      id: e.id,
      supplier_windows: normalizeWindows(Array.isArray(e.supplier_windows) ? (e.supplier_windows as RsDayWindow[]) : []),
      tenant_availability: normalizeWindows(Array.isArray(e.tenant_availability) ? (e.tenant_availability as RsDayWindow[]) : []),
      status: e.status,
    };
  }

  const { data: created, error } = await supabase
    .from("work_order_appointments")
    .insert({ organization_id: organizationId, work_order_id: workOrderId })
    .select("id")
    .single();
  if (error || !created) return null;
  return { id: (created as { id: string }).id, supplier_windows: [], tenant_availability: [], status: "collecting" };
}

// Add one window to either side (supplier offered / tenant available).
export async function addAppointmentWindow(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const side = s(formData, "side"); // "supplier" | "tenant"
  if (side !== "supplier" && side !== "tenant") redirect(`${BASE}?sched=bad_side#sched-${workOrderId}`);

  const v = validateDayWindow({
    date: s(formData, "date"),
    start_minute: timeMin(formData, "start") ?? -1,
    end_minute: timeMin(formData, "end") ?? -1,
    label: s(formData, "label") || null,
  });
  if (!v.ok) redirect(`${BASE}?sched=${v.code}#sched-${workOrderId}`);

  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const column = side === "supplier" ? "supplier_windows" : "tenant_availability";
  const current = side === "supplier" ? appt.supplier_windows : appt.tenant_availability;
  const next = dedupeWindows([...current, v.value]);

  const { error } = await supabase
    .from("work_order_appointments")
    .update({ [column]: next, updated_at: new Date().toISOString() })
    .eq("id", appt.id);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  revalidatePath(BASE);
  redirect(`${BASE}?sched=added#sched-${workOrderId}`);
}

// Remove one window (by its date|start|end key) from either side.
export async function removeAppointmentWindow(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const side = s(formData, "side");
  const key = s(formData, "window_key");
  if (side !== "supplier" && side !== "tenant") redirect(`${BASE}?sched=bad_side#sched-${workOrderId}`);

  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const column = side === "supplier" ? "supplier_windows" : "tenant_availability";
  const current = side === "supplier" ? appt.supplier_windows : appt.tenant_availability;
  const next = current.filter((w) => windowKey(w) !== key);

  const { error } = await supabase
    .from("work_order_appointments")
    .update({ [column]: next, updated_at: new Date().toISOString() })
    .eq("id", appt.id);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  revalidatePath(BASE);
  redirect(`${BASE}?sched=removed#sched-${workOrderId}`);
}

// Fill the supplier windows from a trade's REMEMBERED rules, expanded onto the
// dates the tenant said they're available (the dates in play). Merges with any
// existing supplier windows. No-op (with a code) when the trade has no saved
// rules or there are no tenant dates yet.
export async function fillSupplierWindowsFromRules(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const tradeContactId = s(formData, "trade_contact_id");
  if (!tradeContactId) redirect(`${BASE}?sched=no_trade#sched-${workOrderId}`);

  const { data: trade } = await supabase
    .from("trade_contacts")
    .select("supplier_window_rules")
    .eq("id", tradeContactId)
    .maybeSingle();
  const rules = (trade && Array.isArray((trade as { supplier_window_rules: unknown }).supplier_window_rules)
    ? ((trade as { supplier_window_rules: RsSupplierRule[] }).supplier_window_rules)
    : []) as RsSupplierRule[];
  if (rules.length === 0) redirect(`${BASE}?sched=no_rules#sched-${workOrderId}`);

  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const dates = datesInPlay(appt.tenant_availability);
  if (dates.length === 0) redirect(`${BASE}?sched=no_dates#sched-${workOrderId}`);

  const expanded = expandRulesToDates(rules, dates);
  const next = dedupeWindows([...appt.supplier_windows, ...expanded]);

  const { error } = await supabase
    .from("work_order_appointments")
    .update({ supplier_windows: next, updated_at: new Date().toISOString() })
    .eq("id", appt.id);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  revalidatePath(BASE);
  redirect(`${BASE}?sched=filled#sched-${workOrderId}`);
}

// Remember the job's current supplier windows as this trade's default rules
// (converted to weekday rules). "Understand these change" — it's a starting
// default the operator re-edits per job.
export async function rememberSupplierWindows(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const tradeContactId = s(formData, "trade_contact_id");
  if (!tradeContactId) redirect(`${BASE}?sched=no_trade#sched-${workOrderId}`);

  // Confirm the trade belongs to the org (RLS-scoped).
  if (!(await fkOk(supabase, "trade_contacts", tradeContactId))) {
    redirect(`${BASE}?sched=no_trade#sched-${workOrderId}`);
  }

  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);
  if (appt.supplier_windows.length === 0) redirect(`${BASE}?sched=no_windows#sched-${workOrderId}`);

  const rules = windowsToRules(appt.supplier_windows);
  const { error } = await supabase
    .from("trade_contacts")
    .update({ supplier_window_rules: rules })
    .eq("id", tradeContactId);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  revalidatePath(BASE);
  redirect(`${BASE}?sched=remembered#sched-${workOrderId}`);
}

// Confirm one agreed appointment (a date + a minute window). Writes chosen_* +
// status='confirmed', mirrors the date onto work_orders.scheduled_for, and (when
// the job has an active dispatch) onto the dispatch's scheduled_for.

// S759: the tenants of the job's own tenancy (Agile keeps no tenancies here, so
// this never reaches a Buildium tenant). Best-effort; never blocks the save.
// S864: a building-wide job (building_key, no unit) reaches the tenants of every
// rented unit in the building, each told their own unit's address.
type JobTenant = { name: string | null; email: string; address: string | null };
type JobTenants = { title: string; address: string | null; tenants: JobTenant[]; building?: boolean };
async function tenantsForWorkOrder(
  supabase: ReturnType<typeof createClient>,
  workOrderId: string,
  building?: { orgId: string; appointmentId: string },
): Promise<JobTenants | null> {
  const { data } = await supabase
    .from("work_orders")
    .select("title, tenancy_id, property_id, building_key, property:properties(address), tenancy:tenancies(tenants(name, email))")
    .eq("id", workOrderId)
    .maybeSingle();
  if (!data) return null;
  const row = data as unknown as {
    title: string | null;
    tenancy_id: string | null;
    property_id: string | null;
    building_key: string | null;
    property: { address: string | null } | null;
    tenancy: { tenants: { name: string | null; email: string | null }[] | null } | null;
  };
  const title = row.title ?? "the repair";
  if (!row.tenancy_id && !row.property_id && row.building_key && building) {
    const units = await ensureVisitUnits(supabase as any, building.orgId, building.appointmentId, row.building_key);
    const tenants = visitRecipients(units).map((r) => ({ name: r.name, email: r.email, address: r.address }));
    const street = splitAddressUnit(units[0]?.address ?? null).street;
    return { title, address: street, tenants, building: true };
  }
  if (!row.tenancy_id) return null;
  const address = row.property?.address ?? null;
  const tenants = (row.tenancy?.tenants ?? [])
    .filter((t) => !!t.email && /@/.test(t.email as string))
    .map((t) => ({ name: t.name, email: (t.email as string).trim(), address }));
  return { title, address, tenants };
}

async function emailJobTenants(
  org: NonNullable<Awaited<ReturnType<typeof getCurrentOrg>>>,
  job: JobTenants,
  subject: string,
  body: (firstName: string, address: string | null) => string,
  cta?: { url: string; label: string },
): Promise<number> {
  let sent = 0;
  for (const t of job.tenants) {
    const first = (t.name ?? "").trim().split(/\s+/)[0] || "there";
    const r = await sendTenantMessageEmail({
      tenant_email: t.email,
      tenant_name: t.name,
      org_name: org.name,
      brand_color: org.brand_color,
      logo_url: org.logo_url,
      reply_to_email: org.reply_to_email,
      subject,
      body: body(first, t.address ?? job.address),
      cta_url: cta?.url ?? null,
      cta_label: cta?.label ?? null,
    });
    if (r.sent) sent++;
  }
  return sent;
}

function visitDateLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

export async function confirmAppointment(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const date = s(formData, "chosen_date");
  const start = timeMin(formData, "chosen_start");
  const end = timeMin(formData, "chosen_end");

  const v = validateDayWindow({ date, start_minute: start ?? -1, end_minute: end ?? -1 });
  if (!v.ok) redirect(`${BASE}?sched=${v.code}#sched-${workOrderId}`);

  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  // S864: a building-wide job books every rented unit at once (notices, log,
  // one trade email). Confirming means the trade confirmed this time.
  const { data: woRow } = await supabase
    .from("work_orders")
    .select("title, description, property_id, building_key, trade_contact_id")
    .eq("id", workOrderId)
    .maybeSingle();
  const wo = woRow as {
    title: string | null;
    description: string | null;
    property_id: string | null;
    building_key: string | null;
    trade_contact_id: string | null;
  } | null;
  if (wo && !wo.property_id && wo.building_key) {
    const code = await applyBuildingTime(supabase, org, workOrderId, appt.id, wo, {
      date: v.value.date,
      start: v.value.start_minute,
      end: v.value.end_minute,
    });
    revalidatePath(BASE);
    redirect(`${BASE}?sched=${code}#sched-${workOrderId}`);
  }

  const { error } = await supabase
    .from("work_order_appointments")
    .update({
      chosen_date: v.value.date,
      chosen_start_minute: v.value.start_minute,
      chosen_end_minute: v.value.end_minute,
      status: "confirmed",
      updated_at: new Date().toISOString(),
    })
    .eq("id", appt.id);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  // Mirror the date onto the job + any active dispatch (date-granularity fields).
  await supabase.from("work_orders").update({ scheduled_for: v.value.date }).eq("id", workOrderId);
  await supabase
    .from("work_order_dispatches")
    .update({ scheduled_for: v.value.date, schedule_confirmed_at: new Date().toISOString() })
    .eq("work_order_id", workOrderId)
    .in("dispatch_status", ["offered", "accepted", "quoted", "scheduled"]);

  // S759: tell the tenant the booked time (the pick-your-times page promises it).
  let told = 0;
  const job = await tenantsForWorkOrder(supabase, workOrderId);
  if (job && job.tenants.length > 0) {
    const when = `${visitDateLabel(v.value.date)}, between ${minutesToLabel(v.value.start_minute)} and ${minutesToLabel(v.value.end_minute)}`;
    told = await emailJobTenants(org, job, "Your repair visit is booked", (first, address) =>
      `Hi ${first},\n\nThe visit for ${job.title}${address ? ` at ${address}` : ""} is booked for ${when}.\n\nIf that time no longer works, reply to this email.`,
    );
  }

  revalidatePath(BASE);
  redirect(`${BASE}?sched=${told > 0 ? "confirmed_told" : "confirmed"}#sched-${workOrderId}`);
}

// Clear a confirmed appointment back to collecting (keeps both window sets).
export async function clearAppointment(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const { error } = await supabase
    .from("work_order_appointments")
    .update({
      chosen_date: null,
      chosen_start_minute: null,
      chosen_end_minute: null,
      status: "collecting",
      trade_confirmed_at: null,
      // S882c: a new time gets its own reminders.
      ...REMINDER_RESET,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", org.id)
    .eq("id", appt.id);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  // S882c: the old day must not stay on the job or on the open offer, or the
  // job still looks booked.
  const datesCleared = await clearBookedDates(supabase, {
    orgId: org.id,
    workOrderId,
    nowIso: new Date().toISOString(),
    job: true,
    offer: true,
  });
  if (!datesCleared) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  revalidatePath(BASE);
  redirect(`${BASE}?sched=cleared#sched-${workOrderId}`);
}

// Provision (or rotate) the tenant self-serve pick-your-times link (Slice 3). A
// 192-bit url-safe token + a 14-day expiry, stored on the appointment row; the
// public /repair/[token] page reads/writes only that row via the admin client.
export async function provisionTenantLink(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const token = randomBytes(24).toString("base64url");
  const expiry = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const { error } = await supabase
    .from("work_order_appointments")
    .update({ tenant_access_token: token, token_expires_at: expiry, updated_at: new Date().toISOString() })
    .eq("id", appt.id);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  revalidatePath(BASE);
  redirect(`${BASE}?sched=link_ready#sched-${workOrderId}`);
}

// S759: email the tenant their pick-your-times link (creating one if needed),
// so the landlord never copies and pastes it.
export async function emailTenantLink(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const { data: tok } = await supabase
    .from("work_order_appointments")
    .select("tenant_access_token, token_expires_at")
    .eq("id", appt.id)
    .maybeSingle();
  let token = (tok as { tenant_access_token: string | null; token_expires_at: string | null } | null)?.tenant_access_token ?? null;
  const exp = (tok as { token_expires_at: string | null } | null)?.token_expires_at ?? null;
  if (!token || !exp || Date.parse(exp) < Date.now()) {
    token = randomBytes(24).toString("base64url");
    const { error } = await supabase
      .from("work_order_appointments")
      .update({
        tenant_access_token: token,
        token_expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", appt.id);
    if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);
  }

  const job = await tenantsForWorkOrder(supabase, workOrderId);
  if (!job || job.tenants.length === 0) redirect(`${BASE}?sched=no_tenant_email#sched-${workOrderId}`);
  const sent = await emailJobTenants(
    org,
    job,
    "When can you be home for the repair?",
    (first, address) =>
      `Hi ${first},\n\nWe're arranging ${job.title}${address ? ` at ${address}` : ""}. Pick the times you can be home and we'll match them with the technician, then confirm the visit by email.`,
    { url: `${APP_URL}/repair/${token}`, label: "Pick my times" },
  );

  revalidatePath(BASE);
  redirect(`${BASE}?sched=${sent > 0 ? "link_emailed" : "email_failed"}#sched-${workOrderId}`);
}

// S864 (ownership item 4): one visit, several units. On a building-wide job,
// email each rented unit's tenants their OWN pick-your-times link (one row per
// unit in work_order_appointment_units). Units that already answered are not
// emailed again. The job then shows, for each of the trade's windows, which units
// are free (lib/visit-units buildingWindowMatches). Units match by building_key.
export async function emailBuildingUnits(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();

  const workOrderId = s(formData, "work_order_id");
  const { data: wo } = await supabase
    .from("work_orders")
    .select("id, title, property_id, building_key")
    .eq("id", workOrderId)
    .maybeSingle();
  const w = wo as { id: string; title: string | null; property_id: string | null; building_key: string | null } | null;
  if (!w || w.property_id || !w.building_key) redirect(`${BASE}?sched=not_building#sched-${workOrderId}`);

  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);

  const units = await ensureVisitUnits(supabase as any, org.id, appt.id, w!.building_key as string);
  if (units.length === 0) redirect(`${BASE}?sched=no_units#sched-${workOrderId}`);

  const title = (w!.title ?? "").trim() || "a visit";
  let sent = 0;
  for (const u of units) {
    if (u.answered_at) continue;
    const recipients = visitRecipients([u]);
    if (recipients.length === 0) continue;
    let token = u.access_token;
    let expires = u.token_expires_at;
    if (!token || !expires || Date.parse(expires) < Date.now()) {
      token = randomBytes(24).toString("base64url");
      expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
    }
    let unitSent = 0;
    for (const r of recipients) {
      const first = (r.name ?? "").trim().split(/\s+/)[0] || "there";
      const res = await sendTenantMessageEmail({
        tenant_email: r.email,
        tenant_name: r.name,
        org_name: org.name,
        brand_color: org.brand_color,
        logo_url: org.logo_url,
        reply_to_email: org.reply_to_email,
        subject: "When can you be home for the visit?",
        body:
          `Hi ${first},\n\nWe're arranging ${title}${r.address ? ` at ${r.address}` : ""}. ` +
          `The technician will do every unit in the building on the same visit. ` +
          `Pick the times you can be home and we'll fit you in, then confirm the visit by email.`,
        cta_url: `${APP_URL}/repair/${token}`,
        cta_label: "Pick my times",
      });
      if (res.sent) unitSent++;
    }
    const nowIso = new Date().toISOString();
    await supabase
      .from("work_order_appointment_units")
      .update({
        access_token: token,
        token_expires_at: expires,
        ...(unitSent > 0 ? { link_sent_at: nowIso } : {}),
        updated_at: nowIso,
      })
      .eq("id", u.id);
    sent += unitSent;
  }

  revalidatePath(BASE);
  redirect(`${BASE}?sched=${sent > 0 ? "units_emailed" : "no_unit_email"}#sched-${workOrderId}`);
}

// ---------------------------------------------------------------------------
// S864 building visits (after Fable's review): book, move, cancel, unit setup.
// Rules in lib/entry-notice.ts; sending and the notice log in
// lib/building-visit-server.ts. Every unit gets the written notice every time;
// a move under 24 hours outside the noticed window asks each unit to say yes.
// ---------------------------------------------------------------------------

type BuildingJob = {
  title: string | null;
  description: string | null;
  building_key: string | null;
  trade_contact_id: string | null;
};

const REMINDER_RESET = {
  reminder_1d_sent_at: null,
  reminder_sameday_sent_at: null,
  reminder_1d_sms_sent_at: null,
  reminder_sameday_sms_sent_at: null,
};

async function unitLink(
  supabase: ReturnType<typeof createClient>,
  u: VisitUnitRow,
): Promise<string> {
  let token = u.access_token;
  if (!token || !u.token_expires_at || Date.parse(u.token_expires_at) < Date.now()) {
    token = randomBytes(24).toString("base64url");
    await supabase
      .from("work_order_appointment_units")
      .update({ access_token: token, token_expires_at: new Date(Date.now() + 21 * 86_400_000).toISOString() })
      .eq("id", u.id);
  }
  return `${APP_URL}/repair/${token}`;
}

async function applyBuildingTime(
  supabase: ReturnType<typeof createClient>,
  org: NonNullable<Awaited<ReturnType<typeof getCurrentOrg>>>,
  workOrderId: string,
  appointmentId: string,
  wo: BuildingJob,
  w: VisitWindow,
): Promise<string> {
  const { data: cur } = await supabase
    .from("work_order_appointments")
    .select("chosen_date, chosen_start_minute, chosen_end_minute, status, history")
    .eq("id", appointmentId)
    .maybeSingle();
  const c = cur as {
    chosen_date: string | null;
    chosen_start_minute: number | null;
    chosen_end_minute: number | null;
    status: string;
    history: unknown;
  } | null;
  const old =
    c && c.status === "confirmed" && c.chosen_date && c.chosen_start_minute != null && c.chosen_end_minute != null
      ? { date: c.chosen_date, start: c.chosen_start_minute, end: c.chosen_end_minute }
      : null;
  const nowMs = Date.now();
  const kind = old
    ? classifyMove({ old, next: w, nextStartMs: windowStartMs(w, org.booking_timezone), nowMs })
    : "first";
  if (kind === "same") return "visit_same";

  const nowIso = new Date(nowMs).toISOString();
  // S882c: the history is added to on the row as it is now, under the same
  // updated_at guard and the same cap as the visit outcome code, so this write
  // cannot drop an outcome or a tenant's answer saved a moment earlier.
  const moved = await guardedVisitWrite<true>(supabase, { orgId: org.id, appointmentId, nowIso }, (row) => ({
    payload: {
      chosen_date: w.date,
      chosen_start_minute: w.start,
      chosen_end_minute: w.end,
      status: "confirmed",
      trade_confirmed_at: nowIso,
      ...(old ? { history: appendHistory(row.history, { ...old, replaced_at: nowIso }) } : {}),
      ...REMINDER_RESET,
    },
    result: true,
  }));
  if (!moved.ok) return "save_failed";

  await supabase.from("work_orders").update({ scheduled_for: w.date }).eq("id", workOrderId);
  // S866: jobs added to this visit move with it.
  await supabase.from("work_orders").update({ scheduled_for: w.date }).eq("visit_appointment_id", appointmentId);
  await supabase
    .from("work_order_dispatches")
    .update({ scheduled_for: w.date, schedule_confirmed_at: nowIso })
    .eq("work_order_id", workOrderId)
    .in("dispatch_status", ["offered", "accepted", "quoted", "scheduled"]);

  const units = await ensureVisitUnits(supabase as any, org.id, appointmentId, wo.building_key as string);
  const title = (wo.title ?? "").trim() || "a visit";
  let code: string;
  if (kind === "inside_notice") {
    await sendVisitMessage(supabase as any, org, appointmentId, units, "update", (u, first) => ({
      subject: `Update: ${title}`,
      body:
        `Hi ${first},\n\nThe technician now expects to come between ${minutesToLabel(w.start)} and ${minutesToLabel(w.end)} on the same day. ` +
        `That is inside the window in the notice you already have.\n\nReply to this email with any questions.`,
    }));
    code = "visit_moved_inside";
  } else if (kind === "ask_units") {
    await supabase
      .from("work_order_appointment_units")
      .update({ move_asked_at: nowIso, move_answer: null, updated_at: nowIso })
      .eq("appointment_id", appointmentId);
    const fresh = await ensureVisitUnits(supabase as any, org.id, appointmentId, wo.building_key as string);
    const links = new Map<string, string>();
    for (const u of fresh) links.set(u.id, await unitLink(supabase, u));
    await sendVisitMessage(supabase as any, org, appointmentId, fresh, "move_ask", (u, first) => ({
      subject: `Can the visit move? ${title}`,
      body:
        `Hi ${first},\n\nThe technician has asked to come ${visitDateLabel(w.date)}, between ${minutesToLabel(w.start)} and ${minutesToLabel(w.end)}. ` +
        `That is less than 24 hours away, so we need your OK. Please answer Yes or No on the page below. ` +
        `If we don't hear from you, we will only go in if you are home.`,
      cta: { url: links.get(u.id) as string, label: "Answer yes or no" },
    }));
    code = "visit_moved_ask";
  } else {
    const r = await sendVisitNotices(supabase as any, org, appointmentId, title, w, units, kind === "first" ? "notice" : "update", wo.trade_contact_id);
    code = r.valid ? (r.toPrint > 0 ? "visit_booked_print" : "visit_booked") : "visit_booked_not_notice";
  }

  const tradeSent = await sendTradeVisitEmail(supabase as any, org, {
    tradeContactId: wo.trade_contact_id,
    workOrderId,
    appointmentId,
    jobTitle: title,
    scope: (wo.description ?? "").trim().slice(0, 600) || null,
    buildingKey: wo.building_key as string,
    w,
    units: await ensureVisitUnits(supabase as any, org.id, appointmentId, wo.building_key as string),
  });
  return tradeSent ? code : `${code}_notrade`;
}

async function loadBuildingJob(
  supabase: ReturnType<typeof createClient>,
  workOrderId: string,
): Promise<(BuildingJob & { property_id: string | null }) | null> {
  const { data } = await supabase
    .from("work_orders")
    .select("title, description, property_id, building_key, trade_contact_id")
    .eq("id", workOrderId)
    .maybeSingle();
  const w = data as (BuildingJob & { property_id: string | null }) | null;
  if (!w || w.property_id || !w.building_key) return null;
  return w;
}

// The trade moved the visit (late, rebooked). Same rules as booking.
export async function moveBuildingVisit(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const v = validateDayWindow({
    date: s(formData, "date"),
    start_minute: timeMin(formData, "start") ?? -1,
    end_minute: timeMin(formData, "end") ?? -1,
  });
  if (!v.ok) redirect(`${BASE}?sched=${v.code}#sched-${workOrderId}`);
  const wo = await loadBuildingJob(supabase, workOrderId);
  if (!wo) redirect(`${BASE}?sched=not_building#sched-${workOrderId}`);
  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);
  const code = await applyBuildingTime(supabase, org, workOrderId, appt.id, wo!, {
    date: v.value.date,
    start: v.value.start_minute,
    end: v.value.end_minute,
  });
  revalidatePath(BASE);
  redirect(`${BASE}?sched=${code}#sched-${workOrderId}`);
}

// The trade cancelled. Every unit is told and asked for its days again.
// S866 (phase 2 item 4): add another open job at the building to a booked
// building visit, so the same trade does it on the same trip. Units the job
// goes into get a fresh notice that names it (24 hours or more ahead), or,
// under 24 hours, are told and asked: it is done only if they are home or
// agree. Common-area work and units with no tenant need no notice.
async function loadBookedVisit(
  supabase: ReturnType<typeof createClient>,
  orgId: string,
  workOrderId: string,
): Promise<{ wo: BuildingJob; appointmentId: string; w: VisitWindow } | null> {
  const wo = await loadBuildingJob(supabase, workOrderId);
  if (!wo) return null;
  const appt = await loadOrCreateAppointment(supabase, orgId, workOrderId);
  if (!appt) return null;
  const { data: cur } = await supabase
    .from("work_order_appointments")
    .select("chosen_date, chosen_start_minute, chosen_end_minute, status")
    .eq("id", appt.id)
    .maybeSingle();
  const c = cur as { chosen_date: string | null; chosen_start_minute: number | null; chosen_end_minute: number | null; status: string } | null;
  if (!c?.chosen_date || c.chosen_start_minute == null || c.chosen_end_minute == null || c.status !== "confirmed") return null;
  return { wo, appointmentId: appt.id, w: { date: c.chosen_date, start: c.chosen_start_minute, end: c.chosen_end_minute } };
}

export async function foldJobIntoVisit(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const jobId = s(formData, "job_id");
  const visit = await loadBookedVisit(supabase, org.id, workOrderId);
  if (!visit) redirect(`${BASE}?sched=visit_nothing#sched-${workOrderId}`);
  const { wo, appointmentId, w } = visit!;
  const { data: jobData } = await supabase
    .from("work_orders")
    .select("id, title, status, property_id, building_key, trade_contact_id, visit_appointment_id")
    .eq("id", jobId)
    .eq("organization_id", org.id)
    .maybeSingle();
  const job = jobData as FoldOrder | null;
  if (!job) redirect(`${BASE}?sched=fold_invalid#sched-${workOrderId}`);
  const propertyBuilding: Record<string, string | null> = {};
  if (job!.property_id) {
    const { data: p } = await supabase.from("properties").select("id, building_key").eq("id", job!.property_id).maybeSingle();
    const pr = p as { id: string; building_key: string | null } | null;
    if (pr) propertyBuilding[pr.id] = pr.building_key;
  }
  const host = { id: workOrderId, building_key: wo.building_key as string, trade_contact_id: wo.trade_contact_id };
  if (!canFold(host, job!, propertyBuilding)) redirect(`${BASE}?sched=fold_invalid#sched-${workOrderId}`);

  const entersUnits = !job!.property_id && formData.get("enters_units") === "1";
  const units = await ensureVisitUnits(supabase as any, org.id, appointmentId, wo.building_key as string);
  const affected = job!.property_id ? units.filter((u) => u.property_id === job!.property_id) : entersUnits ? units : [];
  const valid = checkNotice(w, org.booking_timezone).valid;
  const status = foldStatus({ affectedUnits: affected.length, unitJob: !!job!.property_id, validNotice: valid });
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("work_orders")
    .update({
      visit_appointment_id: appointmentId,
      visit_folded_at: nowIso,
      visit_enters_units: entersUnits,
      visit_fold_status: status,
      scheduled_for: w.date,
      trade_contact_id: job!.trade_contact_id ?? wo.trade_contact_id,
    })
    .eq("id", jobId)
    .eq("organization_id", org.id)
    .is("visit_appointment_id", null);
  if (error) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);

  const hostTitle = (wo.title ?? "").trim() || "a visit";
  const addedTitle = (job!.title ?? "").trim() || "another job";
  if (status === "notice") {
    // A fresh notice for the whole visit; it names every added job for that unit.
    await sendVisitNotices(supabase as any, org, appointmentId, hostTitle, w, affected, "update", wo.trade_contact_id);
  } else if (status === "ask") {
    await sendVisitMessage(supabase as any, org, appointmentId, affected, "added_ask", (u, first) =>
      addedJobAskText({
        firstName: first,
        hostTitle,
        addedTitle,
        unitAddress: u.address,
        dateLabel: visitDateLabel(w.date),
        start: w.start,
        end: w.end,
      }),
    );
  }
  await sendTradeVisitEmail(supabase as any, org, {
    tradeContactId: wo.trade_contact_id,
    workOrderId,
    appointmentId,
    jobTitle: hostTitle,
    scope: (wo.description ?? "").trim().slice(0, 600) || null,
    buildingKey: wo.building_key as string,
    w,
    units,
    updated: true,
  });
  revalidatePath(BASE);
  redirect(`${BASE}?sched=fold_${status}#sched-${workOrderId}`);
}

export async function unfoldJobFromVisit(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const jobId = s(formData, "job_id");
  const visit = await loadBookedVisit(supabase, org.id, workOrderId);
  if (!visit) redirect(`${BASE}?sched=visit_nothing#sched-${workOrderId}`);
  const { wo, appointmentId, w } = visit!;
  await supabase
    .from("work_orders")
    .update({ visit_appointment_id: null, visit_folded_at: null, visit_enters_units: false, visit_fold_status: null, scheduled_for: null })
    .eq("id", jobId)
    .eq("organization_id", org.id)
    .eq("visit_appointment_id", appointmentId);
  await sendTradeVisitEmail(supabase as any, org, {
    tradeContactId: wo.trade_contact_id,
    workOrderId,
    appointmentId,
    jobTitle: (wo.title ?? "").trim() || "a visit",
    scope: (wo.description ?? "").trim().slice(0, 600) || null,
    buildingKey: wo.building_key as string,
    w,
    units: await ensureVisitUnits(supabase as any, org.id, appointmentId, wo.building_key as string),
    updated: true,
  });
  revalidatePath(BASE);
  redirect(`${BASE}?sched=fold_removed#sched-${workOrderId}`);
}

export async function cancelBuildingVisit(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const wo = await loadBuildingJob(supabase, workOrderId);
  if (!wo) redirect(`${BASE}?sched=not_building#sched-${workOrderId}`);
  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);
  const { data: cur } = await supabase
    .from("work_order_appointments")
    .select("chosen_date, chosen_start_minute, chosen_end_minute, history")
    .eq("id", appt.id)
    .maybeSingle();
  const c = cur as { chosen_date: string | null; chosen_start_minute: number | null; chosen_end_minute: number | null; history: unknown } | null;
  if (!c?.chosen_date) redirect(`${BASE}?sched=visit_nothing#sched-${workOrderId}`);
  const nowIso = new Date().toISOString();
  // S882c: guarded append, same cap as the outcome code (see applyBuildingTime).
  const dropped = await guardedVisitWrite<true>(supabase, { orgId: org.id, appointmentId: appt.id, nowIso }, (row) => ({
    payload: {
      chosen_date: null,
      chosen_start_minute: null,
      chosen_end_minute: null,
      status: "collecting",
      trade_confirmed_at: null,
      history: appendHistory(row.history, { date: c!.chosen_date, start: c!.chosen_start_minute, end: c!.chosen_end_minute, cancelled_at: nowIso }),
      ...REMINDER_RESET,
    },
    result: true,
  }));
  if (!dropped.ok) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);
  // S882c: the job and the open offer lose the old day too, each write checked.
  const visitDatesCleared = await clearBookedDates(supabase, { orgId: org.id, workOrderId, nowIso, job: true, offer: true });
  if (!visitDatesCleared) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);
  // S866: added jobs stay on the visit and are rebooked with it.
  const { error: foldedErr } = await supabase
    .from("work_orders")
    .update({ scheduled_for: null })
    .eq("organization_id", org.id)
    .eq("visit_appointment_id", appt.id);
  if (foldedErr) redirect(`${BASE}?sched=save_failed#sched-${workOrderId}`);
  await supabase
    .from("work_order_appointment_units")
    .update({
      answered_at: null,
      move_asked_at: null,
      move_answer: null,
      link_sent_at: nowIso,
      // S865: a fresh round of follow-ups for the new date.
      followup_count: 0,
      followup_last_at: null,
      blocker_asked_key: null,
      blocker_asked_at: null,
      updated_at: nowIso,
    })
    .eq("organization_id", org.id)
    .eq("appointment_id", appt.id);
  const units = await ensureVisitUnits(supabase as any, org.id, appt.id, wo!.building_key as string);
  const links = new Map<string, string>();
  for (const u of units) links.set(u.id, await unitLink(supabase, u));
  const title = (wo!.title ?? "").trim() || "the visit";
  await sendVisitMessage(supabase as any, org, appt.id, units, "cancel", (u, first) => ({
    subject: `Cancelled: ${title}`,
    body:
      `Hi ${first},\n\nThe technician cancelled the visit on ${visitDateLabel(c!.chosen_date as string)}. Nobody will come that day.\n\n` +
      `Please pick the days and times you can be home for the new visit on the page below.`,
    cta: { url: links.get(u.id) as string, label: "Pick my times" },
  }));
  revalidatePath(BASE);
  redirect(`${BASE}?sched=visit_cancelled#sched-${workOrderId}`);
}

// S865: the trade is on the way. Units that asked for a heads-up get a text
// (or an email when no phone can be texted). Visit day only; one press per 15
// minutes.
export async function sendOnTheWay(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const minutes = headsUpMinutes(s(formData, "minutes"));
  const wo = await loadBuildingJob(supabase, workOrderId);
  if (!wo) redirect(`${BASE}?sched=not_building#sched-${workOrderId}`);
  const appt = await loadOrCreateAppointment(supabase, org.id, workOrderId);
  if (!appt) redirect(`${BASE}?sched=notfound`);
  const { data: cur } = await supabase
    .from("work_order_appointments")
    .select("chosen_date")
    .eq("id", appt.id)
    .maybeSingle();
  const chosenDate = (cur as { chosen_date: string | null } | null)?.chosen_date ?? null;
  const units = await ensureVisitUnits(supabase as any, org.id, appt.id, wo!.building_key as string);
  const nowMs = Date.now();
  const check = headsUpCheck({
    chosenDate,
    todayIso: isoDateInTz(nowMs, org.booking_timezone),
    units,
    lastHeadsUpAtMs: await lastHeadsUpAt(supabase as any, appt.id),
    nowMs,
  });
  if (!check.ok) redirect(`${BASE}?sched=headsup_${check.block}#sched-${workOrderId}`);
  const sum = await sendVisitHeadsUp(supabase as any, org, appt.id, units, minutes, "landlord");
  revalidatePath(BASE);
  const code = sum.nothing > 0 ? "headsup_sent_some_none" : "headsup_sent";
  redirect(`${BASE}?sched=${code}#sched-${workOrderId}`);
}

// Order, expected time, must-reach and email-notice consent for each unit.
export async function saveVisitUnits(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const ids = formData.getAll("unit_id").map((x) => String(x));
  for (const id of ids) {
    const orderRaw = parseInt(s(formData, `order_${id}`), 10);
    const expected = timeMin(formData, `expected_${id}`);
    const { data: row } = await supabase
      .from("work_order_appointment_units")
      .update({
        visit_order: Number.isFinite(orderRaw) && orderRaw >= 1 && orderRaw <= 50 ? orderRaw : null,
        expected_minute: expected,
        job_minutes: parseJobMinutes(formData.get(`minutes_${id}`)),
        must_access: formData.get(`must_${id}`) === "1",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("tenancy_id, access_note, entry_ok")
      .maybeSingle();
    const tenancyId = (row as { tenancy_id: string | null } | null)?.tenancy_id;
    // S881u: the tenant told the landlord, not the page, that entry is OK.
    if (row && formData.get(`told_${id}`) === "1" && (row as { entry_ok: boolean | null }).entry_ok !== true) {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      await supabase
        .from("work_order_appointment_units")
        .update({
          entry_ok: true,
          access_note: landlordRecordedEntryNote((row as { access_note: string | null }).access_note, today),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
    }
    if (tenancyId) {
      await supabase
        .from("tenancies")
        .update({ email_notice_consent: formData.get(`consent_${id}`) === "1" })
        .eq("id", tenancyId);
    }
  }
  revalidatePath(BASE);
  redirect(`${BASE}?sched=visit_units_saved#sched-${workOrderId}`);
}

// S866 (phase 2 item 3): copy the planned start of each unit (order + job
// lengths, lib/visit-plan.ts) into its expected time. The form carries the
// times the landlord saw; only whole minutes of the day are accepted, and RLS
// keeps the rows to the caller's account. Notices already sent are not resent.
export async function applyVisitPlanTimes(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?sched=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?sched=forbidden`);
  const supabase = createClient();
  const workOrderId = s(formData, "work_order_id");
  const ids = formData.getAll("unit_id").map((x) => String(x));
  for (const id of ids) {
    const m = parseInt(s(formData, `planned_${id}`), 10);
    if (!Number.isFinite(m) || m < 0 || m > 1440) continue;
    await supabase
      .from("work_order_appointment_units")
      .update({ expected_minute: m, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", org.id);
  }
  revalidatePath(BASE);
  redirect(`${BASE}?sched=visit_plan_used#sched-${workOrderId}`);
}

// S776 (0281): the account's Emergency phone, where emergency texts go and the
// number tenants are told to call. Free text like the arrival phone; blank
// falls back to the arrival phone, then the listing contact phone.
export async function updateEmergencyPhone(formData: FormData) {
  await requireCapability("manage_settings", `${BASE}?report=forbidden#reports`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const phone = String(formData.get("emergency_phone") ?? "").trim().slice(0, 40) || null;
  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ emergency_phone: phone })
    .eq("id", org.id);
  if (error) redirect(`${BASE}?report=failed#reports`);
  revalidatePath(BASE);
  redirect(`${BASE}?report=emergency_phone#reports`);
}

// S776e (0284): rate the trade on a finished job (1 to 5 stars, would hire
// again). One rating per job; saving again changes it. The insert policy only
// accepts a completed work order done by that trade in this account.
export async function rateTradeOnJob(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?wo=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const id = s(formData, "work_order_id");
  const stars = parseStars(formData.get("stars"));
  if (!id || stars == null) redirect(`${BASE}?wo=rate_invalid`);
  const supabase = createClient();
  const { data: wo } = await supabase
    .from("work_orders")
    .select("id, status, trade_contact_id")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();
  const w = wo as { id: string; status: string; trade_contact_id: string | null } | null;
  if (!w || !canRateWorkOrder(w)) redirect(`${BASE}?wo=rate_invalid`);
  const { error } = await supabase.from("trade_ratings").upsert(
    {
      organization_id: org.id,
      work_order_id: w!.id,
      trade_contact_id: w!.trade_contact_id,
      stars,
      hire_again: parseHireAgain(formData.get("hire_again")),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "work_order_id" },
  );
  if (error) redirect(`${BASE}?wo=rate_failed`);
  revalidatePath(BASE);
  redirect(`${BASE}?wo=rated`);
}

// S853b (0339): calls to the texting number ring the emergency phone, or not.
export async function updateEmergencyCalls(formData: FormData) {
  await requireCapability("manage_settings", `${BASE}?report=forbidden#reports`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const on = String(formData.get("on") ?? "") === "1";
  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ calls_ring_emergency_phone: on })
    .eq("id", org.id);
  if (error) redirect(`${BASE}?report=failed#reports`);
  revalidatePath(BASE);
  redirect(`${BASE}?report=${on ? "emergency_calls_on" : "emergency_calls_off"}#reports`);
}

// S853c (0340): the backup phone rung when the emergency phone doesn't press 1.
export async function updateEmergencyBackupPhone(formData: FormData) {
  await requireCapability("manage_settings", `${BASE}?report=forbidden#reports`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const phone = String(formData.get("emergency_backup_phone") ?? "").trim().slice(0, 40) || null;
  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ emergency_backup_phone: phone })
    .eq("id", org.id);
  if (error) redirect(`${BASE}?report=failed#reports`);
  revalidatePath(BASE);
  redirect(`${BASE}?report=emergency_backup#reports`);
}
