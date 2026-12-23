"use server";

import { createHash } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCapability } from "@/lib/membership";
import {
  buildN4NoticeSnapshot,
  n4SnapshotBlocker,
  n4HandServiceProblem,
  n4DraftChange,
  n4MinimumDaysOn,
  n4SnapshotOnCurrentForm,
  rebuildN4Draft,
  snapshotToN4Fill,
  type N4Snapshot,
} from "@/lib/n4-snapshot";
import { fillOfficialN4, N4_TEMPLATE_VERSION } from "@/lib/n4-official-pdf";
import { n4RentHistory, resolveN4TerminationDate } from "@/lib/n4";
import { loadN4Ledger, paymentsThrough, receivedThrough } from "@/lib/n4-notices-server";
import { torontoDayOf } from "@/lib/toronto-month";
import { parseAmountToCents, parseDateOrNull } from "@/lib/payments";
import { documentStoragePath } from "@/lib/documents";
import { DOCUMENTS_BUCKET } from "@/lib/documents-server";

// N4 (arrears termination) operator flow — Slice C of the N-form library
// (N-FORM-LIBRARY-DESIGN-2026-07-12.md). PREPARE-FIRST: the app derives + freezes
// the operator's reviewed figures into an immutable notices.snapshot and produces
// the official Board-approved Form N4 for the OPERATOR to serve themselves. There
// is NO serve-on-behalf here — serve-on-behalf stays gated behind the per-form
// legal-verify pass (design section 6).
//
// SECURITY (KI744/748): every write authorizes against, and stamps
// organization_id from, the RESOURCE's own org (the tenancy / the notice row read
// under RLS) — never getCurrentOrg(). manage_tenancies gates every action.

function s(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

const anchor = (id: string, q: string) =>
  `/dashboard/tenancies/${id}?n4=${q}#notices`;

function todayOntario(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
}

// ---------------------------------------------------------------------------
// Prepare an N4: derive arrears from the rent + payment ledger, freeze the
// reviewed snapshot, and create a DRAFT notice. Blocks (no serve) when the
// ledger can't produce a valid, non-overstated N4.
// ---------------------------------------------------------------------------
export async function prepareN4(formData: FormData) {
  const tenancyId = s(formData, "tenancy_id");
  if (!tenancyId) redirect("/dashboard/tenancies");
  await requireCapability("manage_tenancies", anchor(tenancyId, "forbidden"));

  const noticeDateISO = parseDateOrNull(s(formData, "notice_date")) ?? todayOntario();
  // S884k: no notice dated before today. The count takes money received up to
  // the notice date, so a past date would leave out money that has come in
  // since, and a notice cannot be given on a day that has gone by. The free
  // tool refuses the same way (lib/n4-tool.ts computeN4Tool).
  if (noticeDateISO < todayOntario()) redirect(anchor(tenancyId, "pastdate"));
  const overrideOwingCents = parseAmountToCents(s(formData, "override_owing")); // null if blank
  // S884k: an optional later termination date. Never earlier than the minimum.
  const laterRaw = s(formData, "later_date");
  const chosenTerminationISO = laterRaw ? parseDateOrNull(laterRaw) : null;
  if (laterRaw && !chosenTerminationISO) redirect(anchor(tenancyId, "endtoosoon"));
  // S884k round 3: Vacantless stores no rent due day and counts rent as due on
  // the 1st of each month. The landlord must confirm that is so, or no notice
  // is prepared: rent due on another day, or weekly rent, would be misjudged.
  if (s(formData, "rent_due_first") !== "yes") redirect(anchor(tenancyId, "notfirst"));
  // Optional: the rent before the first day the records know, as the landlord
  // states it. Asked for only when the history does not reach back far enough.
  const earlierRaw = s(formData, "earlier_rent");
  const earlierRentCents = earlierRaw ? parseAmountToCents(earlierRaw) : null;
  if (earlierRaw && (earlierRentCents == null || earlierRentCents <= 0)) redirect(anchor(tenancyId, "badearlier"));

  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();

  // Read the tenancy + its OWN org under RLS. Every id + the org we stamp comes
  // from this resource read, never a client value or getCurrentOrg().
  const { data: tRow } = await supabase
    .from("tenancies")
    .select(
      "id, organization_id, status, rent_cents, start_date, " +
        "property:properties(address), " +
        "tenants(name, is_primary), " +
        "organization:organizations(name, public_contact_phone)",
    )
    .eq("id", tenancyId)
    .maybeSingle();
  if (!tRow) redirect("/dashboard/tenancies");

  const t = tRow as unknown as {
    id: string;
    organization_id: string;
    status: string;
    rent_cents: number | null;
    start_date: string | null;
    property: { address: string | null } | null;
    tenants: { name: string | null; is_primary: boolean }[];
    organization: { name: string | null; public_contact_phone: string | null } | null;
  };

  if (t.status !== "active" || t.rent_cents == null || !t.start_date) {
    redirect(anchor(tenancyId, "notready"));
  }

  // S884k round 3: payments and the rent history, read together. If any part
  // cannot be read, nothing is prepared: an amount is never guessed.
  const ledger = await loadN4Ledger(supabase, tenancyId);
  if (!ledger) redirect(anchor(tenancyId, "noledger"));
  const safeLedger = ledger as NonNullable<typeof ledger>;
  const history = n4RentHistory({ ...safeLedger.rentFacts, earlierRentCents });
  // S884k: an earlier rent above the first rent on record could only raise the claim. Refused.
  if (history.earlierTooHigh) redirect(anchor(tenancyId, "earliertoohigh"));

  const tenantNames = (t.tenants ?? [])
    .slice()
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((x) => (x.name ?? "").trim())
    .filter((n) => n.length > 0);

  // S884k: a chosen termination date before the minimum is refused, not moved.
  if (resolveN4TerminationDate(noticeDateISO, "monthly", chosenTerminationISO).problem) {
    redirect(anchor(tenancyId, "endtoosoon"));
  }

  // S884k: the amount follows THE RULE (lib/n4.ts deriveN4NoticeArrears): rent
  // that fell due before the notice date, minus all money received by then.
  const snapshot: N4Snapshot = buildN4NoticeSnapshot({
    landlordName: t.organization?.name ?? "",
    landlordPhone: t.organization?.public_contact_phone ?? null,
    rentalUnitAddress: t.property?.address?.trim() || null,
    tenantNames,
    rentCents: t.rent_cents as number,
    startDateISO: t.start_date as string,
    noticeDateISO,
    payments: safeLedger.datedPayments,
    overrideOwingCents,
    chosenTerminationISO,
    rentOn: history.rentOn,
    rentHistoryMismatch: history.mismatch,
    earlierRentCents,
    rentDueOnFirstConfirmed: true,
    formVersion: N4_TEMPLATE_VERSION,
    capturedAtIso: new Date().toISOString(),
  });

  // Fail-closed: never persist a notice the ledger can't back (overstated /
  // unresolved credits / no arrears). The operator resolves payments or sets an
  // override, then re-prepares.
  const blocker = n4SnapshotBlocker(snapshot);
  if (blocker) redirect(anchor(tenancyId, blocker));

  const { error } = await supabase.from("notices").insert({
    organization_id: t.organization_id, // resource org (KI748)
    tenancy_id: tenancyId,
    type: "N4",
    status: "draft",
    snapshot,
    termination_date: snapshot.terminationDateISO,
    total_owing_cents: snapshot.totalOwingCents,
    created_by: user?.id ?? null,
  });
  if (error) redirect(anchor(tenancyId, "error"));

  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(anchor(tenancyId, "prepared"));
}

// ---------------------------------------------------------------------------
// Record that the operator served a prepared N4 themselves (hand / mail /
// courier). Lights up the public /notice/[token] view for the tenant.
// ---------------------------------------------------------------------------
export async function recordN4Service(formData: FormData) {
  const tenancyId = s(formData, "tenancy_id");
  if (!tenancyId) redirect("/dashboard/tenancies");
  await requireCapability("manage_tenancies", anchor(tenancyId, "forbidden"));

  const noticeId = s(formData, "notice_id");
  const method = s(formData, "method");
  if (!noticeId) redirect(anchor(tenancyId, "error"));
  // v1 supports IN-PERSON (hand) service only: termination = notice date + the
  // minimum notice days, no deemed-service add-on. Mail/courier shift the deemed
  // service date (and thus the termination date) and are deferred to the per-form
  // legal-verify gate (design section 6) - so we never record a mail/courier N4
  // whose frozen PDF used hand-service timing.
  if (method !== "hand") {
    redirect(anchor(tenancyId, "badmethod"));
  }

  const supabase = createClient();
  // RLS scopes to the caller's org; also pin to this tenancy + a draft N4.
  const { data: n } = await supabase
    .from("notices")
    .select("id, status, type, snapshot")
    .eq("id", noticeId)
    .eq("tenancy_id", tenancyId)
    .maybeSingle();
  const notice = n as { id: string; status: string; type: string; snapshot: N4Snapshot | null } | null;
  if (!notice || notice.type !== "N4") redirect(anchor(tenancyId, "error"));
  if (notice.status !== "draft") redirect(anchor(tenancyId, "notdraft"));

  // S884k: the notice is frozen, so the day the tenant really got it decides
  // whether it stands (lib/n4-snapshot n4HandServiceProblem): the rent on it
  // must have been late that day, the termination date must still leave the
  // minimum days (RTA s. 59 (1)), and a notice given on or after September 21,
  // 2026 must be on the Board's current form (O. Reg. 308/26). A notice on the
  // earlier form handed over before that day was right for its day: record it.
  const draftSnap = (notice as NonNullable<typeof notice>).snapshot;
  if (!draftSnap) redirect(anchor(tenancyId, "error"));
  const safeDraft = draftSnap as N4Snapshot;
  const handedISO = parseDateOrNull(s(formData, "handed_date")) ?? todayOntario();
  // The day the draft was made, in Toronto. A notice cannot be handed over before it existed.
  const frozenDay = torontoDayOf(safeDraft.capturedAtIso) ?? safeDraft.noticeDateISO;
  const handProblem = n4HandServiceProblem(safeDraft, handedISO, todayOntario(), N4_TEMPLATE_VERSION, frozenDay);
  if (handProblem === "before_prepared") redirect(anchor(tenancyId, "beforeprepared"));
  if (handProblem === "too_early") {
    redirect(anchor(tenancyId, n4MinimumDaysOn(safeDraft, handedISO) === 14 ? "tooearly14" : "tooearly"));
  }
  if (handProblem === "rent_not_due") redirect(anchor(tenancyId, "rentnotdue"));
  if (handProblem === "old_form") redirect(anchor(tenancyId, "oldform"));
  if (handProblem) redirect(anchor(tenancyId, "badday"));

  // S884k: a draft made before the due-day question existed must answer it now.
  if (safeDraft.rentDueOnFirstConfirmed !== true && s(formData, "rent_due_first") !== "yes") {
    redirect(anchor(tenancyId, "notfirst"));
  }

  // S884k: the amount is counted again, the same way, with the money received
  // by the day the notice was handed over. A payment dated after that day does
  // not count (RTA s. 59 (3) deals with what is paid later). A payment dated
  // that very day counts unless the landlord says it came after the hand-over.
  const ledgerNow = await loadN4Ledger(supabase, tenancyId);
  if (!ledgerNow || ledgerNow.rentCents == null || !ledgerNow.startDateISO) redirect(anchor(tenancyId, "noledger"));
  const safeNow = ledgerNow as NonNullable<typeof ledgerNow>;
  const sameDay = s(formData, "same_day_payment") === "after" ? "after" : "before";
  const historyNow = n4RentHistory({ ...safeNow.rentFacts, earlierRentCents: safeDraft.earlierRentCents ?? null });
  const fresh = rebuildN4Draft(safeDraft, {
    rentCents: safeNow.rentCents as number,
    startDateISO: safeNow.startDateISO as string,
    payments: paymentsThrough(safeNow.datedPayments, handedISO, sameDay),
    rentOn: historyNow.rentOn,
    rentHistoryMismatch: historyNow.mismatch,
  });
  // For a draft that did not store its own figure: the money on record dated up
  // to the day the draft was made.
  const change = n4DraftChange(safeDraft, fresh, receivedThrough(safeNow.datedPayments, frozenDay));
  if (change === "paid") redirect(anchor(tenancyId, "paidsince"));
  if (change === "changed") redirect(anchor(tenancyId, "ledgerchanged"));

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("notices")
    .update({
      status: "served",
      served_at: nowIso,
      served_method: method,
      updated_at: nowIso,
    })
    .eq("id", noticeId)
    .eq("status", "draft"); // idempotent: only a draft flips to served
  if (error) redirect(anchor(tenancyId, "error"));

  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(anchor(tenancyId, "served"));
}

// ---------------------------------------------------------------------------
// File the official served N4 PDF into the document vault (source=
// in_app_generated). Idempotent. Must be served first (the vault copy is the
// operator's record of the served notice).
// ---------------------------------------------------------------------------
export async function fileN4ToVault(formData: FormData) {
  const tenancyId = s(formData, "tenancy_id");
  if (!tenancyId) redirect("/dashboard/tenancies");
  await requireCapability("manage_tenancies", anchor(tenancyId, "forbidden"));

  const noticeId = s(formData, "notice_id");
  if (!noticeId) redirect(anchor(tenancyId, "error"));

  const supabase = createClient();
  const { data: n } = await supabase
    .from("notices")
    .select("id, organization_id, type, status, snapshot, filed_document_id")
    .eq("id", noticeId)
    .eq("tenancy_id", tenancyId)
    .maybeSingle();
  const notice = n as {
    id: string;
    organization_id: string;
    type: string;
    status: string;
    snapshot: N4Snapshot | null;
    filed_document_id: string | null;
  } | null;
  if (!notice || notice.type !== "N4" || !notice.snapshot) {
    redirect(anchor(tenancyId, "error"));
  }
  const safeNotice = notice as NonNullable<typeof notice>;
  if (safeNotice.filed_document_id) redirect(anchor(tenancyId, "filed")); // idempotent
  if (safeNotice.status !== "served" && safeNotice.status !== "filed") {
    redirect(anchor(tenancyId, "notserved"));
  }

  const snap = safeNotice.snapshot as N4Snapshot;
  // S884k: never fill a notice from an earlier Board form onto today's form.
  if (!n4SnapshotOnCurrentForm(snap, N4_TEMPLATE_VERSION)) redirect(anchor(tenancyId, "oldcopy"));
  const docId = crypto.randomUUID();
  const path = documentStoragePath(safeNotice.organization_id, docId, "pdf");

  // Create the artifact FIRST, then claim the slot. notices.filed_document_id is
  // an IMMEDIATE FK to documents(id) (migration 0140), so the notice can only be
  // pointed at a document that already exists — reserving with a not-yet-inserted
  // docId would violate the FK. So: fill -> upload -> insert the documents row,
  // THEN a state-conditional CAS claims the (still-null) filed_document_id. A
  // concurrent double-submit that also created a doc LOSES the CAS and rolls its
  // own orphan back, so exactly one vault document is ever referenced.
  let buf: Buffer;
  try {
    buf = Buffer.from(await fillOfficialN4(snapshotToN4Fill(snap)));
  } catch {
    redirect(anchor(tenancyId, "failed"));
  }

  const { error: upErr } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(path, buf, { contentType: "application/pdf", upsert: false });
  if (upErr) redirect(anchor(tenancyId, "failed"));

  let sha256: string | null = null;
  try {
    sha256 = createHash("sha256").update(buf).digest("hex");
  } catch {
    sha256 = null;
  }

  const title = `Form N4 — ${snap.rentalUnitAddress?.trim() || "Notice"} (${snap.noticeDateISO})`;
  const { error: insErr } = await supabase.from("documents").insert({
    id: docId,
    organization_id: safeNotice.organization_id, // resource org (KI748)
    tenancy_id: tenancyId,
    title,
    doc_type: "notice",
    storage_path: path,
    mime_type: "application/pdf",
    size_bytes: buf.length,
    sha256,
    source: "in_app_generated",
  });
  if (insErr) {
    const { error: rbErr } = await supabase.storage.from(DOCUMENTS_BUCKET).remove([path]);
    if (rbErr) {
      console.error("fileN4ToVault: rollback remove failed", { path, error: rbErr.message });
    }
    redirect(anchor(tenancyId, "failed"));
  }

  // Claim the filing slot now that the document EXISTS (FK satisfied). Exactly one
  // filing wins: the CAS matches only while filed_document_id IS NULL.
  const nowIso = new Date().toISOString();
  const { data: claimed } = await supabase
    .from("notices")
    .update({ filed_document_id: docId, status: "filed", updated_at: nowIso })
    .eq("id", noticeId)
    .eq("tenancy_id", tenancyId)
    .eq("type", "N4")
    .in("status", ["served", "filed"])
    .is("filed_document_id", null)
    .select("id");

  if (!claimed || claimed.length === 0) {
    // Lost the race (another submit already filed) OR the notice moved out of a
    // fileable state. Roll back OUR orphan document + bytes so only the winner's
    // doc remains; the notice already points at exactly one document.
    await supabase.from("documents").delete().eq("id", docId);
    const { error: rbErr } = await supabase.storage.from(DOCUMENTS_BUCKET).remove([path]);
    if (rbErr) {
      console.error("fileN4ToVault: race rollback remove failed", { path, error: rbErr.message });
    }
    redirect(anchor(tenancyId, "filed"));
  }

  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(anchor(tenancyId, "filed"));
}

// ---------------------------------------------------------------------------
// Void a prepared/served N4 (e.g. paid in full, or an error). Keeps the row for
// the audit trail; the public view stops rendering (status no longer served).
// ---------------------------------------------------------------------------
export async function voidN4(formData: FormData) {
  const tenancyId = s(formData, "tenancy_id");
  if (!tenancyId) redirect("/dashboard/tenancies");
  await requireCapability("manage_tenancies", anchor(tenancyId, "forbidden"));

  const noticeId = s(formData, "notice_id");
  if (!noticeId) redirect(anchor(tenancyId, "error"));

  const supabase = createClient();
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("notices")
    .update({ status: "void", updated_at: nowIso })
    .eq("id", noticeId)
    .eq("tenancy_id", tenancyId)
    .eq("type", "N4");
  if (error) redirect(anchor(tenancyId, "error"));

  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(anchor(tenancyId, "voided"));
}
