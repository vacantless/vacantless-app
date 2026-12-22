"use server";

// S882c: the landlord records how a booked visit went, and can make the
// tenant's "Is it fixed?" link. Rules are in lib/visit-outcome.ts; the writes
// are in lib/visit-outcome-server.ts.
//
// "Done" closes the job through the same two actions the page already uses
// (completeDispatch for a booked offer, setWorkOrderStatus otherwise), so the
// tenant's "work is done" message stays exactly where it was. "Not finished"
// and "nobody came" never reach that code: they send nothing to anyone.
import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { refreshFactsForCurrentOrg } from "@/lib/property-facts-refresh";
import { validateOutcomeInput } from "@/lib/visit-outcome";
import { applyVisitOutcome, ensureFixCheckToken, torontoToday } from "@/lib/visit-outcome-server";
import { completeDispatch, setWorkOrderStatus } from "./actions";

const BASE = "/dashboard/maintenance";

function field(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v.trim() : "";
}

export async function recordVisitOutcome(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?outcome=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?outcome=forbidden`);

  const workOrderId = field(formData, "work_order_id");
  if (!workOrderId) redirect(`${BASE}?outcome=notfound`);
  const back = (code: string) => `${BASE}?outcome=${code}#wo-${workOrderId}`;

  const today = torontoToday();
  const check = validateOutcomeInput(
    {
      outcome: field(formData, "outcome"),
      note: field(formData, "note"),
      tradeNote: field(formData, "trade_note"),
      partDueOn: field(formData, "part_due_on"),
    },
    "landlord",
    today,
  );
  if (!check.ok) redirect(back(check.code));

  const supabase = createClient();
  const result = await applyVisitOutcome(supabase, {
    orgId: org.id,
    workOrderId,
    value: check.value,
    by: "landlord",
    today,
    nowIso: new Date().toISOString(),
  });
  if (!result.ok) redirect(back(result.code));

  if (result.effects.closeJob) {
    // Each of these ends in its own redirect, with its own message.
    const fd = new FormData();
    if (result.scheduledDispatchId) {
      fd.set("dispatch_id", result.scheduledDispatchId);
      await completeDispatch(fd);
    }
    fd.set("id", workOrderId);
    fd.set("status", "completed");
    await setWorkOrderStatus(fd);
  }

  await refreshFactsForCurrentOrg();
  revalidatePath(BASE);
  redirect(back(`outcome_${result.outcome}`));
}

/** Make (or extend) the tenant's link for a closed job, so the landlord can send it. */
export async function makeFixCheckLink(formData: FormData) {
  await requireCapability("manage_work_orders", `${BASE}?outcome=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect(`${BASE}?outcome=forbidden`);
  const workOrderId = field(formData, "work_order_id");
  if (!workOrderId) redirect(`${BASE}?outcome=notfound`);

  const supabase = createClient();
  const { data: job, error } = await supabase
    .from("work_orders")
    .select("id, status")
    .eq("organization_id", org.id)
    .eq("id", workOrderId)
    .maybeSingle();
  if (error || !job) redirect(`${BASE}?outcome=notfound`);
  if ((job as { status: string }).status !== "completed") redirect(`${BASE}?outcome=fix_not_closed#wo-${workOrderId}`);

  const token = await ensureFixCheckToken(supabase, {
    orgId: org.id,
    workOrderId,
    nowMs: Date.now(),
    newToken: () => randomBytes(24).toString("base64url"),
  });
  revalidatePath(BASE);
  redirect(`${BASE}?outcome=${token ? "fix_link_ready" : "save_failed"}#wo-${workOrderId}`);
}
