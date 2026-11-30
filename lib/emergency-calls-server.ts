// S853b/S853c: reads, the press-1 record and the missed-call alerts for
// emergency calls (lib/emergency-calls.ts).

import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePhoneE164, sendSms } from "@/lib/sms";
import { emergencyTextTarget } from "@/lib/tenant-emergency";
import { sendNotificationEmail } from "@/lib/email";
import { getUserByIdCached } from "@/lib/auth-email-cache";

export type RingTargets = { target: string; backup: string | null; orgName: string | null };

/** The phones to ring for a call to this account's texting number, or null (switch off or no usable phone). */
export async function emergencyRingTarget(
  admin: SupabaseClient,
  orgId: string,
  textingNumber: string | null,
): Promise<RingTargets | null> {
  const { data } = await admin
    .from("organizations")
    .select("name, calls_ring_emergency_phone, emergency_phone, emergency_backup_phone, showing_arrival_phone, public_contact_phone")
    .eq("id", orgId)
    .maybeSingle();
  const o = data as {
    name: string | null;
    calls_ring_emergency_phone: boolean | null;
    emergency_phone: string | null;
    emergency_backup_phone: string | null;
    showing_arrival_phone: string | null;
    public_contact_phone: string | null;
  } | null;
  if (!o || o.calls_ring_emergency_phone !== true) return null;
  const own = normalizePhoneE164(textingNumber);
  const target = emergencyTextTarget(o, own, normalizePhoneE164);
  if (!target) return null;
  const backup = emergencyTextTarget({ emergency_phone: o.emergency_backup_phone }, own, normalizePhoneE164);
  return { target, backup: backup && backup !== target ? backup : null, orgName: o.name };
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

/** The voice base URL Twilio signs, and this request's signed URL. */
export function voiceUrls(req: NextRequest, suffix: string): { base: string; signed: string } {
  const proto = req.headers.get("x-forwarded-proto") ?? "https";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const base = (process.env.TWILIO_VOICE_URL || `${proto}://${host}/api/sms/voice`).replace(/\/+$/, "");
  return { base, signed: `${base}${suffix}${new URL(req.url).search}` };
}

export async function formParams(req: NextRequest): Promise<Record<string, string> | null> {
  try {
    const form = await req.formData();
    const params: Record<string, string> = {};
    for (const [k, v] of form.entries()) params[k] = typeof v === "string" ? v : "";
    return params;
  } catch {
    return null;
  }
}

export async function recordPressedOne(admin: SupabaseClient, callSid: string, orgId: string | null): Promise<void> {
  if (!callSid) return;
  await admin.from("emergency_call_accepts").upsert({ dial_call_sid: callSid, organization_id: orgId }, { onConflict: "dial_call_sid", ignoreDuplicates: true });
}

export async function pressedOneOn(admin: SupabaseClient, callSid: string | null | undefined): Promise<boolean> {
  if (!callSid) return false;
  const { data } = await admin.from("emergency_call_accepts").select("dial_call_sid").eq("dial_call_sid", callSid).maybeSingle();
  return !!data;
}

/** A missed call: a text to each phone that rang, and an email to the account's owners and admins. */
export async function alertMissedCall(
  admin: SupabaseClient,
  p: { orgId: string; phones: string[]; text: string },
): Promise<void> {
  for (const to of Array.from(new Set(p.phones))) {
    await sendSms({ to, body: p.text, organizationId: p.orgId }).catch(() => null);
  }
  try {
    const { data: org } = await admin.from("organizations").select("name, brand_color, logo_url").eq("id", p.orgId).maybeSingle();
    const o = (org ?? {}) as { name?: string | null; brand_color?: string | null; logo_url?: string | null };
    const { data: rows } = await admin.from("memberships").select("user_id, role").eq("organization_id", p.orgId).eq("role", "owner_admin");
    for (const m of (rows ?? []) as { user_id: string }[]) {
      const { data: u } = await getUserByIdCached(admin, m.user_id);
      const email = u?.user?.email;
      if (!email) continue;
      await sendNotificationEmail({
        to_email: email,
        subject: "Missed call on your emergency line",
        body: `${p.text}\n\nThe caller was asked to text this number instead.`,
        action_label: "Open Repairs",
        action_url: "https://app.vacantless.com/dashboard/maintenance",
        org_name: o.name ?? null,
        brand_color: o.brand_color ?? null,
        logo_url: o.logo_url ?? null,
        reply_to_email: null,
      }).catch(() => null);
    }
  } catch {
    // The texts above already went; an email failure never blocks them.
  }
}
