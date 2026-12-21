// ============================================================================
// One visit, several units (S864): the DB side. See lib/visit-units.ts for the
// pure rules. Callers pass either the signed-in client (RLS scopes to the org)
// or the service-role admin client (the public /repair/[token] page and the
// reminder cron, which have no session).
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { unionUnitAvailability, unitWindows } from "@/lib/visit-units";
import type { DayWindow } from "@/lib/repair-scheduling";

export type VisitTenant = { name: string | null; email: string | null; phone: string | null; is_primary: boolean | null; sms_opt_out?: boolean | null };

export type VisitUnitRow = {
  id: string;
  property_id: string;
  tenancy_id: string | null;
  address: string | null;
  availability: DayWindow[];
  answered_at: string | null;
  link_sent_at: string | null;
  access_token: string | null;
  token_expires_at: string | null;
  tenants: VisitTenant[];
  entry_ok: boolean | null;
  heads_up: boolean;
  access_note: string | null;
  must_access: boolean;
  visit_order: number | null;
  expected_minute: number | null;
  job_minutes: number | null;
  move_asked_at: string | null;
  move_answer: "yes" | "no" | null;
  email_notice_consent: boolean;
  followup_count: number;
  followup_last_at: string | null;
  blocker_asked_key: string | null;
  blocker_asked_at: string | null;
};

const UNIT_SELECT =
  "id, property_id, tenancy_id, availability, answered_at, link_sent_at, access_token, token_expires_at, " +
  "entry_ok, heads_up, access_note, must_access, visit_order, expected_minute, job_minutes, move_asked_at, move_answer, " +
  "followup_count, followup_last_at, blocker_asked_key, blocker_asked_at, " +
  "property:properties(address), tenancy:tenancies(email_notice_consent, tenants(name, email, phone, is_primary, sms_opt_out))";

function one<T>(v: unknown): T | null {
  if (Array.isArray(v)) return (v[0] ?? null) as T | null;
  return (v ?? null) as T | null;
}

function shapeRow(r: any): VisitUnitRow {
  const prop = one<{ address: string | null }>(r.property);
  const ten = one<{ tenants: VisitTenant[] | null; email_notice_consent?: boolean | null }>(r.tenancy);
  return {
    id: r.id,
    property_id: r.property_id,
    tenancy_id: r.tenancy_id ?? null,
    address: prop?.address ?? null,
    availability: unitWindows(r.availability),
    answered_at: r.answered_at ?? null,
    link_sent_at: r.link_sent_at ?? null,
    access_token: r.access_token ?? null,
    token_expires_at: r.token_expires_at ?? null,
    tenants: (ten?.tenants ?? []) as VisitTenant[],
    entry_ok: r.entry_ok ?? null,
    heads_up: !!r.heads_up,
    access_note: r.access_note ?? null,
    must_access: !!r.must_access,
    visit_order: r.visit_order ?? null,
    expected_minute: r.expected_minute ?? null,
    job_minutes: r.job_minutes ?? null,
    move_asked_at: r.move_asked_at ?? null,
    move_answer: r.move_answer ?? null,
    email_notice_consent: !!ten?.email_notice_consent,
    followup_count: Number(r.followup_count ?? 0),
    followup_last_at: r.followup_last_at ?? null,
    blocker_asked_key: r.blocker_asked_key ?? null,
    blocker_asked_at: r.blocker_asked_at ?? null,
  };
}

/** The unit rows of one appointment, in address order. */
export async function loadVisitUnits(db: SupabaseClient, appointmentId: string): Promise<VisitUnitRow[]> {
  const { data } = await db
    .from("work_order_appointment_units")
    .select(UNIT_SELECT)
    .eq("appointment_id", appointmentId);
  return ((data ?? []) as any[])
    .map(shapeRow)
    .sort(
      (a, b) =>
        (a.visit_order ?? 99) - (b.visit_order ?? 99) ||
        (a.address ?? "").localeCompare(b.address ?? "", "en", { numeric: true }),
    );
}

/**
 * Make sure every rented unit in the building has a row on this appointment.
 * Rented = a tenancy with status 'active' on a unit that is not archived. A unit
 * whose tenancy changed gets its tenancy_id refreshed; an answer already given is
 * kept. Units that are no longer rented are left alone (their answer still counts
 * until the landlord clears it; in practice a visit is booked within days).
 */
export async function ensureVisitUnits(
  db: SupabaseClient,
  orgId: string,
  appointmentId: string,
  buildingKey: string,
): Promise<VisitUnitRow[]> {
  const { data: props } = await db
    .from("properties")
    .select("id")
    .eq("organization_id", orgId)
    .eq("building_key", buildingKey)
    .is("archived_at", null);
  const propIds = ((props ?? []) as { id: string }[]).map((p) => p.id);
  if (propIds.length > 0) {
    const { data: tens } = await db
      .from("tenancies")
      .select("id, property_id, start_date")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .in("property_id", propIds)
      .order("start_date", { ascending: false });
    const tenancyByProp = new Map<string, string>();
    for (const t of (tens ?? []) as { id: string; property_id: string }[]) {
      if (!tenancyByProp.has(t.property_id)) tenancyByProp.set(t.property_id, t.id);
    }
    const existing = await loadVisitUnits(db, appointmentId);
    const byProp = new Map(existing.map((u) => [u.property_id, u]));
    const now = new Date().toISOString();
    for (const [propertyId, tenancyId] of tenancyByProp) {
      const have = byProp.get(propertyId);
      if (!have) {
        await db.from("work_order_appointment_units").insert({
          organization_id: orgId,
          appointment_id: appointmentId,
          property_id: propertyId,
          tenancy_id: tenancyId,
        });
      } else if (have.tenancy_id !== tenancyId) {
        await db
          .from("work_order_appointment_units")
          .update({ tenancy_id: tenancyId, updated_at: now })
          .eq("id", have.id);
      }
    }
  }
  return loadVisitUnits(db, appointmentId);
}

/** Rewrite the appointment's tenant availability as every time at least one
 * answered unit can do (the union). The per-unit match on the repair job reads
 * the unit rows themselves. Returns the list written. */
export async function recomputeCombinedAvailability(
  db: SupabaseClient,
  appointmentId: string,
): Promise<DayWindow[]> {
  const { data } = await db
    .from("work_order_appointment_units")
    .select("availability, answered_at")
    .eq("appointment_id", appointmentId);
  const combined = unionUnitAvailability((data ?? []) as { availability: unknown; answered_at: string | null }[]);
  await db
    .from("work_order_appointments")
    .update({ tenant_availability: combined, updated_at: new Date().toISOString() })
    .eq("id", appointmentId);
  return combined;
}

/** Each unit's primary tenant with an email, for a building visit's emails. */
export function visitRecipients(units: ReadonlyArray<VisitUnitRow>): {
  unitId: string;
  address: string | null;
  name: string | null;
  email: string;
}[] {
  const out: { unitId: string; address: string | null; name: string | null; email: string }[] = [];
  for (const u of units) {
    for (const t of u.tenants) {
      const email = (t.email ?? "").trim();
      if (!email || !/@/.test(email)) continue;
      out.push({ unitId: u.id, address: u.address, name: t.name, email });
    }
  }
  return out;
}

// --- Public token lookup (/repair/[token]) -----------------------------------

export type ScheduleTokenView = {
  kind: "appointment" | "unit";
  appointmentId: string;
  unitId: string | null;
  supplier_windows: unknown;
  /** The person's OWN times: the appointment's list for a single-unit job, the
   * unit's list for a building visit. */
  own_availability: unknown;
  chosen_date: string | null;
  chosen_start_minute: number | null;
  chosen_end_minute: number | null;
  status: string;
  token_expires_at: string | null;
  organization: { name: string | null; brand_color: string | null; brand_color_secondary: string | null; logo_url: string | null } | null;
  jobTitle: string | null;
  address: string | null;
  unit: {
    entry_ok: boolean | null;
    heads_up: boolean;
    access_note: string | null;
    expected_minute: number | null;
    move_asked_at: string | null;
    move_answer: "yes" | "no" | null;
  } | null;
};

const APPT_PUBLIC_SELECT =
  "id, supplier_windows, tenant_availability, chosen_date, chosen_start_minute, chosen_end_minute, status, token_expires_at, " +
  "organization:organizations(name, brand_color, brand_color_secondary, logo_url), " +
  "work_order:work_orders!work_order_appointments_work_order_id_fkey(title, property:properties(address))";

/** Find what a /repair/<token> link points at: a single-unit job's appointment,
 * or one unit of a building visit. Null when the token matches nothing. */
export async function resolveScheduleToken(admin: SupabaseClient, token: string): Promise<ScheduleTokenView | null> {
  if (!token) return null;
  const { data: appt } = await admin
    .from("work_order_appointments")
    .select(APPT_PUBLIC_SELECT)
    .eq("tenant_access_token", token)
    .maybeSingle();
  if (appt) {
    const a = appt as any;
    const wo = one<{ title: string | null; property: unknown }>(a.work_order);
    const prop = one<{ address: string | null }>(wo?.property);
    return {
      kind: "appointment",
      appointmentId: a.id,
      unitId: null,
      supplier_windows: a.supplier_windows,
      own_availability: a.tenant_availability,
      chosen_date: a.chosen_date,
      chosen_start_minute: a.chosen_start_minute,
      chosen_end_minute: a.chosen_end_minute,
      status: a.status,
      token_expires_at: a.token_expires_at,
      organization: one(a.organization),
      jobTitle: wo?.title ?? null,
      address: prop?.address ?? null,
      unit: null,
    };
  }

  const { data: unit } = await admin
    .from("work_order_appointment_units")
    .select(
      "id, appointment_id, availability, token_expires_at, entry_ok, heads_up, access_note, expected_minute, move_asked_at, move_answer, property:properties(address)",
    )
    .eq("access_token", token)
    .maybeSingle();
  if (!unit) return null;
  const u = unit as any;
  const { data: parent } = await admin
    .from("work_order_appointments")
    .select(APPT_PUBLIC_SELECT)
    .eq("id", u.appointment_id)
    .maybeSingle();
  if (!parent) return null;
  const a = parent as any;
  const wo = one<{ title: string | null }>(a.work_order);
  return {
    kind: "unit",
    appointmentId: a.id,
    unitId: u.id,
    supplier_windows: a.supplier_windows,
    own_availability: u.availability,
    chosen_date: a.chosen_date,
    chosen_start_minute: a.chosen_start_minute,
    chosen_end_minute: a.chosen_end_minute,
    status: a.status,
    token_expires_at: u.token_expires_at,
    organization: one(a.organization),
    jobTitle: wo?.title ?? null,
    address: one<{ address: string | null }>(u.property)?.address ?? null,
    unit: {
      entry_ok: u.entry_ok ?? null,
      heads_up: !!u.heads_up,
      access_note: u.access_note ?? null,
      expected_minute: u.expected_minute ?? null,
      move_asked_at: u.move_asked_at ?? null,
      move_answer: u.move_answer ?? null,
    },
  };
}
