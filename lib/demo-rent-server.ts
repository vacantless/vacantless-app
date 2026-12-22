import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEMO_ORG_ID } from "@/lib/demo-account";
import { DEMO_RENT_LEASES, demoRentMonths, demoRentTopUps, type DemoRentExisting, type DemoRentRow } from "@/lib/demo-rent";
import { isoDateInTz } from "@/lib/entry-notice";

/** The longest a demo visitor is ever kept waiting for this. */
const DEMO_RENT_TIME_LIMIT_MS = 1500;

/**
 * One fixed row id per lease, month and slot. Two visitors opening the demo at
 * the same moment both try to add the same ids, and the second is ignored, so
 * a month can never be paid twice.
 */
export function demoRentRowId(row: Pick<DemoRentRow, "tenancy_id" | "period_month" | "slot">): string {
  const h = createHash("sha256").update(`demo-rent:${row.tenancy_id}:${row.period_month}:${row.slot}`).digest("hex");
  // Shaped as a version 4 uuid so the uuid column takes it.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function topUp(admin: SupabaseClient, nowMs: number): Promise<number> {
  const today = isoDateInTz(nowMs, "America/Toronto");
  const months = demoRentMonths(today);
  if (!months) return 0;
  const ids = DEMO_RENT_LEASES.map((l) => l.tenancyId);
  const { data: leases, error: leaseError } = await admin
    .from("tenancies")
    .select("id")
    .eq("organization_id", DEMO_ORG_ID)
    .in("id", ids);
  if (leaseError || !leases) {
    console.error("[demo-rent] lease read failed", leaseError?.message ?? "no rows");
    return 0;
  }
  const present = new Set(leases.map((l) => l.id as string));
  const wanted = DEMO_RENT_LEASES.filter((l) => present.has(l.tenancyId));
  if (wanted.length === 0) return 0;

  // Only the two months the rule judges, so old rows can never crowd them out.
  const { data: existing, error: payError } = await admin
    .from("rent_payments")
    .select("tenancy_id,period_month,amount_cents")
    .eq("organization_id", DEMO_ORG_ID)
    .in("tenancy_id", wanted.map((l) => l.tenancyId))
    .gte("period_month", months.lastMonth)
    .lte("period_month", months.thisMonth);
  if (payError || !existing) {
    console.error("[demo-rent] payment read failed", payError?.message ?? "no rows");
    return 0;
  }

  const rows = demoRentTopUps(today, existing as DemoRentExisting[], wanted);
  if (rows.length === 0) return 0;
  // Add-only: a row whose id is already there is left exactly as it is.
  const { error } = await admin.from("rent_payments").upsert(
    rows.map((r) => ({
      id: demoRentRowId(r),
      organization_id: DEMO_ORG_ID,
      tenancy_id: r.tenancy_id,
      amount_cents: r.amount_cents,
      method: "e_transfer",
      paid_on: r.paid_on,
      period_month: r.period_month,
      source: "manual",
      note: "Demo data",
    })),
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (error) {
    console.error("[demo-rent] write failed", error.message);
    return 0;
  }
  return rows.length;
}

/**
 * S883d: keep the demo account's made-up rent current (lib/demo-rent.ts).
 * Called when a visitor opens the demo. Every read and write is pinned to the
 * demo account and its three named leases; a lease that is not in the demo
 * account is left out. Never throws and never holds the visitor longer than
 * DEMO_RENT_TIME_LIMIT_MS: the demo must open even if this fails or hangs.
 * Returns how many rows it tried to add.
 */
export async function ensureDemoRent(admin: SupabaseClient, nowMs: number, limitMs: number = DEMO_RENT_TIME_LIMIT_MS): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const gaveUp = new Promise<number>((resolve) => {
      timer = setTimeout(() => {
        console.error("[demo-rent] gave up after", limitMs, "ms");
        resolve(0);
      }, limitMs);
    });
    return await Promise.race([topUp(admin, nowMs), gaveUp]);
  } catch (e) {
    console.error("[demo-rent] failed", e instanceof Error ? e.message : String(e));
    return 0;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
