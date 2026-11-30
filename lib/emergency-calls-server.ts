// S853b: reads for "Calls ring my emergency phone" (lib/emergency-calls.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePhoneE164 } from "@/lib/sms";
import { emergencyTextTarget } from "@/lib/tenant-emergency";

/** The phone to ring for a call to this account's texting number, or null (switch off or no usable phone). */
export async function emergencyRingTarget(
  admin: SupabaseClient,
  orgId: string,
  textingNumber: string | null,
): Promise<{ target: string; orgName: string | null } | null> {
  const { data } = await admin
    .from("organizations")
    .select("name, calls_ring_emergency_phone, emergency_phone, showing_arrival_phone, public_contact_phone")
    .eq("id", orgId)
    .maybeSingle();
  const o = data as {
    name: string | null;
    calls_ring_emergency_phone: boolean | null;
    emergency_phone: string | null;
    showing_arrival_phone: string | null;
    public_contact_phone: string | null;
  } | null;
  if (!o || o.calls_ring_emergency_phone !== true) return null;
  const target = emergencyTextTarget(o, normalizePhoneE164(textingNumber), normalizePhoneE164);
  return target ? { target, orgName: o.name } : null;
}

/** "Ethan, 18 Shorncliffe Ave Unit 2" when the caller is a tenant on this account. */
export async function tenantCallerLabel(admin: SupabaseClient, orgId: string, from: string | null): Promise<string | null> {
  const e164 = normalizePhoneE164(from);
  if (!e164) return null;
  const { data } = await admin
    .from("tenants")
    .select("name, tenancy:tenancies(status, property:properties(address))")
    .eq("organization_id", orgId)
    .eq("phone_e164", e164)
    .limit(5);
  const rows = (data ?? []) as unknown as Array<{ name: string | null; tenancy: { status: string; property: { address: string } | null } | null }>;
  const live = rows.find((r) => r.tenancy && ["active", "upcoming"].includes(r.tenancy.status)) ?? rows[0];
  if (!live) return null;
  const addr = live.tenancy?.property?.address ?? null;
  return [live.name, addr].filter(Boolean).join(", ") || null;
}
