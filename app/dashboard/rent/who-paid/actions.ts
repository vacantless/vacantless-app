"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { parseAmountToCents, parseDateOrNull, validatePaymentInput } from "@/lib/payments";

// S881k: record a payment from the Who paid page. Money the landlord received
// by e-transfer, cheque or cash; nothing is moved. Same guard as the lease
// page (manage_tenancies). The month comes from the page being looked at.

const BASE = "/dashboard/rent/who-paid";

function s(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

export async function markPaidFromWhoPaid(formData: FormData) {
  const month = /^\d{4}-\d{2}-01$/.test(s(formData, "month")) ? s(formData, "month") : "";
  const back = (code: string) => `${BASE}?${month ? `month=${month.slice(0, 7)}&` : ""}paid=${code}`;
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

  const { error } = await supabase.from("rent_payments").insert({
    organization_id: org.id,
    tenancy_id: tenancyId,
    amount_cents: check.value.amountCents,
    method: check.value.method,
    paid_on: check.value.paidOn,
    period_month: month,
    reference: null,
    note: null,
  });
  if (error) {
    console.error("[who-paid] rent payment not saved:", error.message);
    redirect(back("notsaved"));
  }
  revalidatePath(BASE);
  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(back("recorded"));
}
