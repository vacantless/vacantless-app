"use server";

import { randomBytes } from "crypto";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import {
  BILLINGS,
  JOB_KEYS,
  PAYERS,
  YOU,
  defaultCoverage,
  parseDollarsToCents,
  parsePct,
  DEFAULT_COORDINATION_PCT,
  DEFAULT_BUSINESS_HOURS,
  type Billing,
  type CoverageJob,
  type Payer,
} from "@/lib/repair-coverage";

// S852 "Who handles what" (migration 0337). Same capability as repairs and the
// trade list (manage_work_orders). REDIRECT-based like the other maintenance
// actions (the S170 revalidate-503 WATCH).

const BASE = "/dashboard/maintenance/who-handles-what";

function s(formData: FormData, name: string, max = 120): string {
  return String(formData.get(name) ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function back(buildingKey: string | null, msg: string): never {
  const p = new URLSearchParams();
  if (buildingKey) p.set("b", buildingKey);
  p.set("msg", msg);
  redirect(`${BASE}?${p.toString()}`);
}

function scopeFrom(formData: FormData): string | null {
  return s(formData, "building_key", 300) || null;
}

async function findRow(orgId: string, buildingKey: string | null) {
  const supabase = createClient();
  let q = supabase
    .from("repair_coverage")
    .select("id, owner_token")
    .eq("organization_id", orgId);
  q = buildingKey ? q.eq("building_key", buildingKey) : q.is("building_key", null);
  const { data } = await q.maybeSingle();
  return (data as { id: string; owner_token: string | null } | null) ?? null;
}

export async function saveRepairCoverage(formData: FormData) {
  const buildingKey = scopeFrom(formData);
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();

  const managed = s(formData, "managed_for_owner") === "yes";
  const fallback = defaultCoverage(managed).jobs;

  const { data: tradeData } = await supabase
    .from("trade_contacts")
    .select("id, name, trade_type")
    .eq("organization_id", org.id)
    .eq("archived", false);
  const trades = new Map(
    ((tradeData ?? []) as { id: string; name: string; trade_type: string | null }[]).map((t) => [t.id, t]),
  );

  const jobs: CoverageJob[] = JOB_KEYS.map((job) => {
    const d = fallback.find((f) => f.job === job)!;
    const pick = s(formData, `${job}_who_pick`, 80);
    const typed = s(formData, `${job}_who_text`);
    let who = d.who;
    let tradeId: string | null = null;
    if (pick === "you") who = YOU;
    else if (pick.startsWith("trade:") && trades.has(pick.slice(6))) {
      const t = trades.get(pick.slice(6))!;
      tradeId = t.id;
      who = t.trade_type ? `${t.name} (${t.trade_type})` : t.name;
    } else if (typed) who = typed;
    const payer = s(formData, `${job}_payer`);
    const billing = s(formData, `${job}_billing`);
    return {
      job,
      who,
      trade_contact_id: tradeId,
      payer: (PAYERS as readonly string[]).includes(payer) ? (payer as Payer) : d.payer,
      billing: (BILLINGS as readonly string[]).includes(billing) ? (billing as Billing) : d.billing,
      response: s(formData, `${job}_response`),
      note: s(formData, `${job}_note`, 200),
    };
  });

  const coordinationRaw = s(formData, "coordination_pct");
  const coordination = coordinationRaw ? parsePct(coordinationRaw) : DEFAULT_COORDINATION_PCT;
  const feeRaw = s(formData, "management_fee_pct");
  const fee = feeRaw ? parsePct(feeRaw) : null;
  if (coordination === null || (feeRaw && fee === null)) back(buildingKey, "bad_pct");
  const limitRaw = s(formData, "emergency_limit");
  const limit = limitRaw ? parseDollarsToCents(limitRaw) : null;
  const afterRaw = s(formData, "after_hours_fee");
  const after = afterRaw ? parseDollarsToCents(afterRaw) : null;
  if ((limitRaw && limit === null) || (afterRaw && after === null)) back(buildingKey, "bad_money");

  const row = {
    managed_for_owner: managed,
    owner_name: s(formData, "owner_name") || null,
    management_fee_pct: managed ? fee : null,
    coordination_pct: coordination,
    emergency_limit_cents: managed ? limit : null,
    after_hours_fee_cents: managed ? after : null,
    business_hours: s(formData, "business_hours") || DEFAULT_BUSINESS_HOURS,
    jobs,
    updated_at: new Date().toISOString(),
  };

  const existing = await findRow(org.id, buildingKey);
  const { error } = existing
    ? await supabase.from("repair_coverage").update(row).eq("id", existing.id).eq("organization_id", org.id)
    : await supabase
        .from("repair_coverage")
        .insert({ ...row, organization_id: org.id, building_key: buildingKey });
  if (error) {
    console.error("[repair-coverage] save failed", error.message);
    back(buildingKey, "failed");
  }
  back(buildingKey, "saved");
}

/** A building goes back to the account's rows. */
export async function resetBuildingToAccount(formData: FormData) {
  const buildingKey = scopeFrom(formData);
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  if (!buildingKey) back(null, "failed");
  const supabase = createClient();
  const { error } = await supabase
    .from("repair_coverage")
    .delete()
    .eq("organization_id", org.id)
    .eq("building_key", buildingKey);
  if (error) back(buildingKey, "failed");
  back(buildingKey, "reset");
}

export async function makeOwnerLink(formData: FormData) {
  const buildingKey = scopeFrom(formData);
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const existing = await findRow(org.id, buildingKey);
  if (!existing) back(buildingKey, "save_first");
  const supabase = createClient();
  const { error } = await supabase
    .from("repair_coverage")
    .update({ owner_token: randomBytes(24).toString("base64url") })
    .eq("id", existing.id)
    .eq("organization_id", org.id);
  if (error) back(buildingKey, "failed");
  back(buildingKey, "link_on");
}

export async function turnOffOwnerLink(formData: FormData) {
  const buildingKey = scopeFrom(formData);
  await requireCapability("manage_work_orders", `${BASE}?msg=forbidden`);
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const existing = await findRow(org.id, buildingKey);
  if (!existing) back(buildingKey, "failed");
  const supabase = createClient();
  const { error } = await supabase
    .from("repair_coverage")
    .update({ owner_token: null })
    .eq("id", existing.id)
    .eq("organization_id", org.id);
  if (error) back(buildingKey, "failed");
  back(buildingKey, "link_off");
}
