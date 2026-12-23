"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { parseAmountToCents, parseDateOrNull, validatePaymentInput } from "@/lib/payments";
import { heldNoticeFor } from "@/lib/who-paid";
import { briefingBack, briefingUrl } from "@/lib/briefing-return";

// S881k: record a payment from the Who paid page. Money the landlord received
// by e-transfer, cheque or cash; nothing is moved. Same guard as the lease
// page (manage_tenancies). The month comes from the page being looked at.

const BASE = "/dashboard/rent/who-paid";

function s(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

export async function markPaidFromWhoPaid(formData: FormData) {
  const month = /^\d{4}-\d{2}-01$/.test(s(formData, "month")) ? s(formData, "month") : "";
  // S884b: the briefing records a payment in place and comes back to itself.
  const from = briefingBack(formData.get("back"));
  const back = (code: string) => (from ? briefingUrl(from, code === "recorded" ? "rent" : `rent_${code}`) : `${BASE}?${month ? `month=${month.slice(0, 7)}&` : ""}paid=${code}`);
  await requireCapability("manage_tenancies", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const tenancyId = s(formData, "tenancy_id");
  if (!tenancyId || !month) redirect(back("notsaved"));

  const check = validatePaymentInput({
    amountCents: parseAmountToCents(s(formData, "amount")),
    method: s(formData, "method"),
    paidOn: parseDateOrNull(s(formData, "paid_on")),
  });
  if (!check.ok) redirect(back(check.code));

  const supabase = createClient();
  const { data: lease } = await supabase
    .from("tenancies")
    .select("id")
    .eq("id", tenancyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!lease) redirect(back("notfound"));

  // S881u: when this is the e-Transfer a held bank notice is about, the notice
  // is closed with it, so the same money is never recorded a second time.
  let heldId: string | null = null;
  if (check.value.method === "e_transfer") {
    const { data: held, error: heldErr } = await supabase
      .from("etransfer_captures")
      .select("id,amount_cents,txn_date,suggested_tenancy_id")
      .eq("organization_id", org.id)
      .eq("status", "pending")
      .eq("direction", "received")
      .eq("amount_cents", check.value.amountCents)
      .limit(20);
    if (heldErr) redirect(back("notsaved"));
    heldId = heldNoticeFor(
      { tenancyId, amountCents: check.value.amountCents, paidOn: check.value.paidOn },
      ((held ?? []) as { id: string; amount_cents: number; txn_date: string | null; suggested_tenancy_id: string | null }[]).map((h) => ({
        id: h.id,
        amountCents: h.amount_cents,
        txnDate: h.txn_date,
        suggestedTenancyId: h.suggested_tenancy_id,
      })),
    );
  }

  const { data: saved, error } = await supabase
    .from("rent_payments")
    .insert({
      organization_id: org.id,
      tenancy_id: tenancyId,
      amount_cents: check.value.amountCents,
      method: check.value.method,
      paid_on: check.value.paidOn,
      period_month: month,
      reference: null,
      note: null,
      ...(heldId ? { source: "etransfer" } : {}),
    })
    .select("id")
    .single();
  if (error || !saved) {
    console.error("[who-paid] rent payment not saved:", error?.message);
    redirect(back("notsaved"));
  }
  if (heldId) {
    const now = new Date().toISOString();
    const closed = await supabase
      .from("etransfer_captures")
      .update({ status: "confirmed", rent_payment_id: saved.id, confirmed_at: now, updated_at: now })
      .eq("organization_id", org.id)
      .eq("id", heldId)
      .eq("status", "pending");
    if (closed.error) console.error("[who-paid] held e-Transfer not closed:", closed.error.message);
  }
  revalidatePath(BASE);
  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(back("recorded"));
}
