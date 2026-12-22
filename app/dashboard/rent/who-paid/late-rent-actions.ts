"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { returnNoteWithPeriod, returnPeriodFromNote, shiftMonth } from "@/lib/who-paid";
import { LATE_RENT_EVENT_KEY, LATE_RENT_FIRST_DAY_MAX, LATE_RENT_FIRST_DAY_MIN, LATE_RENT_SECOND_MAX, LATE_RENT_SECOND_MIN } from "@/lib/late-rent";

// S882d: the landlord's controls for late rent monitoring (lib/late-rent), on
// the Who paid page. Nothing here sends a message or touches a payment. Every
// write carries the account id and checks its error.

const BASE = "/dashboard/rent/who-paid";

function s(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function backTo(formData: FormData) {
  const month = /^\d{4}-\d{2}-01$/.test(s(formData, "month")) ? s(formData, "month") : "";
  return { month, back: (code: string) => `${BASE}?${month ? `month=${month.slice(0, 7)}&` : ""}late=${code}` };
}

async function ownLease(tenancyId: string, orgId: string): Promise<boolean> {
  if (!tenancyId) return false;
  const supabase = createClient();
  const { data, error } = await supabase.from("tenancies").select("id").eq("id", tenancyId).eq("organization_id", orgId).maybeSingle();
  return !error && !!data;
}

/** "I have this in hand": no more late rent notices for this lease this month. `on=0` takes it back. */
export async function setLateRentInHand(formData: FormData) {
  const { month, back } = backTo(formData);
  await requireCapability("manage_tenancies", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const tenancyId = s(formData, "tenancy_id");
  if (!month || !(await ownLease(tenancyId, org.id))) redirect(back("notsaved"));
  const supabase = createClient();
  if (s(formData, "on") === "0") {
    const { error } = await supabase
      .from("late_rent_notices")
      .delete()
      .eq("organization_id", org.id)
      .eq("tenancy_id", tenancyId)
      .eq("period_month", month)
      .eq("stage", "in_hand");
    if (error) {
      console.error("[late-rent] in hand not cleared:", error.message);
      redirect(back("notsaved"));
    }
    revalidatePath(BASE);
    redirect(back("inhandoff"));
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase.from("late_rent_notices").insert({
    organization_id: org.id,
    tenancy_id: tenancyId,
    period_month: month,
    stage: "in_hand",
    decided_by: user?.id ?? null,
  });
  // 23505: it was already marked. That is the result asked for.
  if (error && error.code !== "23505") {
    console.error("[late-rent] in hand not saved:", error.message);
    redirect(back("notsaved"));
  }
  revalidatePath(BASE);
  redirect(back("inhand"));
}

/** The lease switch: rent for this lease is collected outside Vacantless. */
export async function setRentCollectedOutside(formData: FormData) {
  const { back } = backTo(formData);
  await requireCapability("manage_tenancies", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const tenancyId = s(formData, "tenancy_id");
  if (!(await ownLease(tenancyId, org.id))) redirect(back("notsaved"));
  const on = s(formData, "on") === "1";
  const supabase = createClient();
  const { data, error } = await supabase
    .from("tenancies")
    .update({ rent_collected_outside: on })
    .eq("organization_id", org.id)
    .eq("id", tenancyId)
    .select("id");
  if (error || (data ?? []).length !== 1) {
    console.error("[late-rent] outside switch not saved:", error?.message ?? "no row");
    redirect(back("notsaved"));
  }
  revalidatePath(BASE);
  revalidatePath(`/dashboard/tenancies/${tenancyId}`);
  redirect(back(on ? "outside" : "outsideoff"));
}

/** The account settings: on or off, the day of the first notice, the days to the second. */
export async function saveLateRentSettings(formData: FormData) {
  const { back } = backTo(formData);
  await requireCapability("manage_settings", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const first = Number(s(formData, "first_day"));
  const second = Number(s(formData, "second_after_days"));
  if (
    !Number.isInteger(first) ||
    first < LATE_RENT_FIRST_DAY_MIN ||
    first > LATE_RENT_FIRST_DAY_MAX ||
    !Number.isInteger(second) ||
    second < LATE_RENT_SECOND_MIN ||
    second > LATE_RENT_SECOND_MAX
  ) {
    redirect(back("badday"));
  }
  const supabase = createClient();
  const on = s(formData, "enabled") === "1";
  // The days live on the account. Turning notices ON also clears the account
  // column, so the switch below is the only thing left to decide.
  const { data, error } = await supabase
    .from("organizations")
    .update({ late_rent_first_day: first, late_rent_second_after_days: second, ...(on ? { late_rent_enabled: true } : {}) })
    .eq("id", org.id)
    .select("id");
  if (error || (data ?? []).length !== 1) {
    console.error("[late-rent] settings not saved:", error?.message ?? "no row");
    redirect(back("notsaved"));
  }
  // On or off is ONE switch: the message row that "Every message we send"
  // shows and the sweep reads (lib/late-rent-server lateRentMessageOn). With
  // no row the message is off. Only the switch is written, never the wording.
  const sw = await supabase
    .from("notification_settings")
    .upsert({ organization_id: org.id, event_key: LATE_RENT_EVENT_KEY, enabled: on, updated_at: new Date().toISOString() }, { onConflict: "organization_id,event_key" })
    .select("event_key");
  if (sw.error || (sw.data ?? []).length !== 1) {
    console.error("[late-rent] switch not saved:", sw.error?.message ?? "no row");
    redirect(back("notsaved"));
  }
  revalidatePath("/dashboard/automations");
  revalidatePath(BASE);
  redirect(back("saved"));
}

/**
 * The landlord's answer to "which month was this returned payment for?". Saved
 * as a marker at the end of the return's own note (lib/who-paid
 * returnPeriodFromNote), so no new column is needed. Only a return a person
 * entered can be answered: a Rotessa or Stripe return is dated by its debit.
 * `month` is the month on the page; `which` is "this" or "last".
 */
export async function setReturnPeriod(formData: FormData) {
  const { month, back } = backTo(formData);
  await requireCapability("manage_tenancies", back("forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const returnId = s(formData, "return_id");
  const which = s(formData, "which");
  if (!returnId || !month || (which !== "this" && which !== "last")) redirect(back("notsaved"));
  const supabase = createClient();
  const { data: row, error: readErr } = await supabase
    .from("tenancy_nsf_charges")
    .select("id,tenancy_id,incurred_on,note,source,external_ref,updated_at")
    .eq("organization_id", org.id)
    .eq("id", returnId)
    .maybeSingle();
  const found = row as {
    id: string;
    tenancy_id: string;
    incurred_on: string | null;
    note: string | null;
    source: string | null;
    external_ref: string | null;
    updated_at: string;
  } | null;
  if (readErr || !found || found.source !== "manual" || found.external_ref) redirect(back("notsaved"));
  const note = returnNoteWithPeriod(found.note, which === "this" ? month : shiftMonth(month, -1));
  // The answer must name the return's own month or the one before, or it would not be read back.
  if (!returnPeriodFromNote(note, found.incurred_on)) redirect(back("notsaved"));
  // Guarded on the row as it was read: if someone edited it in between, no
  // row matches, nothing is overwritten, and the landlord is told.
  const { data, error } = await supabase
    .from("tenancy_nsf_charges")
    .update({ note, updated_at: new Date().toISOString() })
    .eq("organization_id", org.id)
    .eq("id", returnId)
    .eq("updated_at", found.updated_at)
    .select("id");
  if (error) {
    console.error("[late-rent] return answer not saved:", error.message);
    redirect(back("notsaved"));
  }
  if ((data ?? []).length !== 1) redirect(back("returnchanged"));
  revalidatePath(BASE);
  revalidatePath(`/dashboard/tenancies/${found.tenancy_id}`);
  redirect(back("returnsaved"));
}
