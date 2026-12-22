"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { canUseEtransferRent } from "@/lib/billing";
import {
  generateIngestToken,
  normalizeIngestSender,
  generateSenderConfirmToken,
  hashSenderConfirmToken,
  canResendSenderConfirm,
} from "@/lib/email-ingest";
import { sendSenderConfirmation } from "@/lib/email";
import { normalizePendingDocId, plateFieldsToQuery, scanExpensePrefillFromQuery, type AssetDraft } from "@/lib/asset-capture";
import { costPlan, decideCost } from "@/lib/work-order-invoice-match";
import { retentionUntil } from "@/lib/document-retention";
import { DOCUMENTS_BUCKET } from "@/lib/documents-server";

// ============================================================================
// Capture Phase 3, Slice 2 — provisioning actions for the email-in capture
// address + the per-org verified-sender allow-list.
//
// TIER-GATED (S368): email-in capture is Growth+ (canUseCaptureEmailIn). The gate
// is enforced HERE (the provisioning action), not just hidden in the UI, so a
// Free org cannot mint an address by posting the form directly. The inbound
// webhook itself stays org-scoped regardless of plan — the gate is on PROVISIONING.
//
// These run as the authenticated operator (RLS server client); the 0086 RLS
// policies scope every read/write to the caller's org. manage_settings is the
// capability (provisioning an org address is a settings-level act).
// ============================================================================

const BASE = "/dashboard/captures";

async function gateEmailCapture() {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_settings", `${BASE}?forbidden=1`);
  // S881p: the address is for every plan now (e-Transfer rent). What it
  // accepts beyond bank notices is decided at the webhook, by plan.
  if (!canUseEtransferRent(org.plan)) redirect(`${BASE}?locked=1`);
  return org;
}

/** Mint the org's active email-in address if it doesn't have one. Idempotent:
 * the 0086 partial-unique (one active per org+channel) makes a double-submit a
 * no-op rather than a second address. */
export async function provisionIngestAddress() {
  const org = await gateEmailCapture();
  const supabase = createClient();

  const { data: existing } = await supabase
    .from("org_ingest_addresses")
    .select("id")
    .eq("organization_id", org.id)
    .eq("channel", "email")
    .eq("active", true)
    .maybeSingle();
  if (existing?.id) redirect(`${BASE}?provisioned=already`);

  const { error } = await supabase.from("org_ingest_addresses").insert({
    organization_id: org.id,
    channel: "email",
    token: generateIngestToken(),
    active: true,
  });
  if (error) redirect(`${BASE}?error=provision`);

  revalidatePath(BASE);
  redirect(`${BASE}?provisioned=1`);
}

/** Rotate the address: deactivate the current active one (kept for audit) and
 * mint a fresh token. Used if an address leaks or gets spammed. */
export async function rotateIngestAddress() {
  const org = await gateEmailCapture();
  const supabase = createClient();

  await supabase
    .from("org_ingest_addresses")
    .update({ active: false, rotated_at: new Date().toISOString() })
    .eq("organization_id", org.id)
    .eq("channel", "email")
    .eq("active", true);

  const { error } = await supabase.from("org_ingest_addresses").insert({
    organization_id: org.id,
    channel: "email",
    token: generateIngestToken(),
    active: true,
  });
  if (error) redirect(`${BASE}?error=rotate`);

  revalidatePath(BASE);
  redirect(`${BASE}?rotated=1`);
}

/** Add a sender to the allow-list. The address is normalized the SAME way the
 * webhook normalizes an inbound From (so they compare equal). F4 (S379 audit):
 * the sender is added UNVERIFIED and emailed a one-time confirmation link; it
 * only becomes trusted (verified_at set, so the webhook admits it) once that link
 * is clicked. Re-adding an unverified address re-issues + resends the link;
 * re-adding an already-verified one is a no-op. */
export async function addIngestSender(formData: FormData) {
  const org = await gateEmailCapture();
  const raw = String(formData.get("address") ?? "");
  const address = normalizeIngestSender("email", raw);
  if (!address) redirect(`${BASE}?sender=invalid`);

  const supabase = createClient();

  // What state is this address already in for the org?
  const { data: existing } = await supabase
    .from("org_ingest_senders")
    .select("id, verified_at")
    .eq("organization_id", org.id)
    .eq("channel", "email")
    .eq("address", address)
    .maybeSingle();
  if (existing?.verified_at) redirect(`${BASE}?sender=already`);

  // Add (or refresh) an UNVERIFIED row with a fresh single-use confirm token. We
  // store only sha256(token); the raw token lives only in the emailed link.
  const rawToken = generateSenderConfirmToken();
  const tokenHash = hashSenderConfirmToken(rawToken);
  const nowIso = new Date().toISOString();

  if (existing?.id) {
    const { error } = await supabase
      .from("org_ingest_senders")
      .update({ confirm_token_sha256: tokenHash, confirm_sent_at: nowIso })
      .eq("id", existing.id)
      .eq("organization_id", org.id);
    if (error) redirect(`${BASE}?sender=error`);
  } else {
    const { error } = await supabase.from("org_ingest_senders").insert({
      organization_id: org.id,
      channel: "email",
      address,
      verified_at: null,
      confirm_token_sha256: tokenHash,
      confirm_sent_at: nowIso,
    });
    if (error) redirect(`${BASE}?sender=error`);
  }

  // Email the address its confirmation link (best-effort; the row is already
  // pending, and Resend covers a transient send failure).
  await sendSenderConfirmation({
    to_email: address,
    token: rawToken,
    org_name: org.name,
    brand_color: org.brand_color,
    logo_url: org.logo_url,
    reply_to_email: org.reply_to_email,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?sender=pending`);
}

/** Resend the confirmation link for a still-pending sender (re-issues the token).
 * Throttled (canResendSenderConfirm) so the button can't be used to spam the
 * address. A verified sender needs nothing; a missing row is an error. */
export async function resendIngestSenderConfirmation(formData: FormData) {
  const org = await gateEmailCapture();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(`${BASE}?sender=error`);

  const supabase = createClient();
  const { data: row } = await supabase
    .from("org_ingest_senders")
    .select("id, address, verified_at, confirm_sent_at")
    .eq("id", id)
    .eq("organization_id", org.id)
    .eq("channel", "email")
    .maybeSingle();
  if (!row) redirect(`${BASE}?sender=error`);
  if (row.verified_at) redirect(`${BASE}?sender=already`);
  if (!canResendSenderConfirm(row.confirm_sent_at)) redirect(`${BASE}?sender=throttled`);

  const rawToken = generateSenderConfirmToken();
  const { error } = await supabase
    .from("org_ingest_senders")
    .update({
      confirm_token_sha256: hashSenderConfirmToken(rawToken),
      confirm_sent_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .eq("organization_id", org.id);
  if (error) redirect(`${BASE}?sender=error`);

  await sendSenderConfirmation({
    to_email: row.address,
    token: rawToken,
    org_name: org.name,
    brand_color: org.brand_color,
    logo_url: org.logo_url,
    reply_to_email: org.reply_to_email,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?sender=resent`);
}

/** Remove a verified sender. RLS scopes the delete to the caller's org; the id
 * targets one row. A no-longer-trusted sender's future mail then quarantines. */
export async function removeIngestSender(formData: FormData) {
  await gateEmailCapture();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(`${BASE}?sender=error`);

  const supabase = createClient();
  const { error } = await supabase.from("org_ingest_senders").delete().eq("id", id);
  if (error) redirect(`${BASE}?sender=error`);

  revalidatePath(BASE);
  redirect(`${BASE}?sender=removed`);
}

/** Discard an inbound capture from the review queue: remove the stored bytes and
 * soft-delete the row (so it leaves the queue and the retention purge finishes
 * it). Guarded to a pending, unlinked, ingress capture in the caller's org (RLS
 * scopes the read/write; the filters make a stale/forged id a no-op). */
export async function discardCapture(formData: FormData) {
  const org = await gateEmailCapture();
  const docId = normalizePendingDocId(formData.get("doc_id"));
  if (!docId) redirect(`${BASE}?review=error`);

  const supabase = createClient();
  const { data: doc } = await supabase
    .from("documents")
    .select("id, storage_path, source, appliance_id, expense_id")
    .eq("id", docId)
    .eq("organization_id", org.id)
    .not("pending_until", "is", null)
    .is("appliance_id", null)
    .is("expense_id", null)
    .maybeSingle();
  if (!doc) redirect(`${BASE}?review=gone`); // already confirmed/discarded/reaped

  // Free the bytes now (best-effort), then soft-delete so the row leaves every
  // list query and the document-retention purge finishes it.
  if (doc.storage_path) {
    await supabase.storage.from(DOCUMENTS_BUCKET).remove([doc.storage_path]);
  }
  const nowIso = new Date().toISOString();
  await supabase
    .from("documents")
    .update({ deleted_at: nowIso, retention_until: retentionUntil(nowIso), pending_until: null })
    .eq("id", docId)
    .eq("organization_id", org.id);

  revalidatePath(BASE);
  redirect(`${BASE}?review=discarded`);
}

/** S882c: file a receipt or invoice capture on a repair job. One tap attaches
 * the document to the job and makes the invoice total the job's cost. It does
 * NOT create an expense: the expense report counts a job's cost already, so a
 * second expense row for the same invoice would be counted twice. When the job
 * already shows a different cost the landlord must choose to add or replace.
 *
 * The amount is read again from the stored capture, never from the form. The
 * document update is guarded to a pending, unlinked capture in the caller's
 * account and must change exactly one row, so a stale or repeated tap does
 * nothing. Needs manage_work_orders as well: it changes a job's cost. */
export async function attachCaptureToJob(formData: FormData) {
  const org = await gateEmailCapture();
  await requireCapability("manage_work_orders", `${BASE}?forbidden=1`);
  const docId = normalizePendingDocId(formData.get("doc_id"));
  const jobId = normalizePendingDocId(formData.get("work_order_id"));
  if (!docId || !jobId) redirect(`${BASE}?review=error`);

  const supabase = createClient();
  const { data: doc, error: docErr } = await supabase
    .from("documents")
    .select("id, ingest_draft, property_id")
    .eq("id", docId)
    .eq("organization_id", org.id)
    .not("pending_until", "is", null)
    .is("appliance_id", null)
    .is("expense_id", null)
    .is("work_order_id", null)
    .is("deleted_at", null)
    .maybeSingle();
  if (docErr) redirect(`${BASE}?review=error`);
  if (!doc) redirect(`${BASE}?review=gone`);

  const { data: job, error: jobErr } = await supabase
    .from("work_orders")
    .select("id, status, cost_cents, property_id")
    .eq("id", jobId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (jobErr) redirect(`${BASE}?review=error`);
  const j = job as { id: string; status: string; cost_cents: number | null; property_id: string | null } | null;
  if (!j || j.status === "cancelled") redirect(`${BASE}?review=job_gone`);

  const raw = ((doc as { ingest_draft: unknown }).ingest_draft ?? null) as AssetDraft | null;
  const draft = raw && (raw.kind === "plate" || raw.kind === "receipt") ? raw : null;
  const read = draft ? scanExpensePrefillFromQuery(plateFieldsToQuery(draft)) : null;
  const plan = costPlan(read?.total_cents ?? null, j.cost_cents);
  // A job that already shows a different cost: stop BEFORE the document is
  // linked unless the form carries the landlord's choice (add or replace) and
  // the cost they were shown. A second invoice never replaces the first silently.
  const shownRaw = String(formData.get("shown_cost_cents") ?? "").trim();
  const shown = /^\d{1,12}$/.test(shownRaw) ? parseInt(shownRaw, 10) : null;
  const decision = decideCost(plan, formData.get("cost_choice"), shown);
  if (!decision.ok) redirect(`${BASE}?review=${decision.code}&doc=${docId}&job=${jobId}`);

  // The document first: it is the guard. Exactly one row, or stop.
  const nowIso = new Date().toISOString();
  const { data: linked, error: linkErr } = await supabase
    .from("documents")
    .update({
      work_order_id: j.id,
      ...((doc as { property_id: string | null }).property_id == null && j.property_id ? { property_id: j.property_id } : {}),
      doc_type: "receipt",
      pending_until: null,
      updated_at: nowIso,
    })
    .eq("id", docId)
    .eq("organization_id", org.id)
    .not("pending_until", "is", null)
    .is("expense_id", null)
    .is("work_order_id", null)
    .select("id");
  if (linkErr) redirect(`${BASE}?review=error`);
  if (!linked || linked.length !== 1) redirect(`${BASE}?review=gone`);

  if (decision.write) {
    // Guarded on the cost that was read (and shown): if it changed in between,
    // no row matches and the landlord is told to enter it on the job.
    const base = supabase
      .from("work_orders")
      .update({ cost_cents: decision.write.cents, updated_at: nowIso })
      .eq("id", j.id)
      .eq("organization_id", org.id);
    const guarded = decision.write.expect == null ? base.is("cost_cents", null) : base.eq("cost_cents", decision.write.expect);
    const { data: costRows, error: costErr } = await guarded.select("id");
    if (costErr || !costRows || costRows.length !== 1) {
      revalidatePath(BASE);
      redirect(`${BASE}?review=job_filed_no_cost`);
    }
  }

  revalidatePath(BASE);
  revalidatePath("/dashboard/maintenance");
  redirect(`${BASE}?review=${plan.kind === "none" ? "job_filed_doc" : "job_filed"}`);
}
