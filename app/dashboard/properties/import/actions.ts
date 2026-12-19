"use server";

// S799d: add several rentals at once. The page previews the rows in the
// browser; this action reads the same pasted text again on the server, so what
// is saved never depends on what the browser claimed.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { isAnyPaidPlan } from "@/lib/billing";
import { normalizePhoneE164 } from "@/lib/sms";
import { resolvePersonId } from "@/lib/persons-server";
import { addressKey, parseBulkRentals, type BulkRentalRow } from "@/lib/bulk-rentals";

const PAGE = "/dashboard/properties/import";
const MAX_TEXT = 300_000;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function importRentals(formData: FormData) {
  await requireCapability("manage_properties", "/dashboard/properties?forbidden=1");
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");

  const text = String(formData.get("rows_text") ?? "").slice(0, MAX_TEXT);
  if (!text.trim()) redirect(`${PAGE}?err=empty`);

  const supabase = createClient();
  const { data: existing } = await supabase
    .from("properties")
    .select("id, address, rent_cents")
    .eq("organization_id", org.id)
    .is("archived_at", null);
  const existingRows = (existing ?? []) as { id: string; address: string | null; rent_cents: number | null }[];
  const existingAddresses = existingRows.map((p) => p.address ?? "").filter(Boolean);
  const byKey = new Map(existingRows.filter((p) => p.address).map((p) => [addressKey(p.address as string), p]));

  const parsed = parseBulkRentals(text, { existingAddresses, today: todayIso() });
  const ok = parsed.rows.filter((r) => r.problems.length === 0 && r.address);
  const skipped = parsed.rows.length - ok.length;
  if (ok.length === 0) redirect(`${PAGE}?err=none&skipped=${skipped}`);
  // S878e: rows already in the account fill their blank details; the rest are new.
  const updates = ok.filter((r) => r.existing);
  const good = ok.filter((r) => !r.existing);

  // The paid rental limit (organizations.rental_cap, S779). Null means no
  // limit. Free has no limit here: its rule is one LIVE rental, and nothing
  // this page saves is live. Rows past the limit are left out and counted.
  let room = good.length;
  if (isAnyPaidPlan(org.plan)) {
    const { data: capRow, error: capErr } = await supabase
      .from("organizations")
      .select("rental_cap")
      .eq("id", org.id)
      .maybeSingle();
    const cap = capErr ? null : ((capRow as { rental_cap?: number | null } | null)?.rental_cap ?? null);
    if (cap != null) room = Math.max(0, cap - existingAddresses.length);
  }
  const toSave = good.slice(0, room);
  const over = good.length - toSave.length;
  if (toSave.length === 0 && updates.length === 0) redirect(`${PAGE}?err=full&over=${over}`);

  // Tenancies need their own permission. Without it the rentals still save.
  const wantsTenancies = toSave.some((r) => r.tenantName && r.leaseStart) || updates.length > 0;
  if (wantsTenancies) await requireCapability("manage_tenancies", `${PAGE}?err=forbidden`);

  const today = todayIso();
  let saved = 0;
  let tenancies = 0;
  let failed = 0;

  for (const r of toSave) {
    const { data: inserted, error } = await supabase
      .from("properties")
      .insert({
        organization_id: org.id,
        // A rental with a tenant is leased. One without is a private draft.
        // Neither is public, and no ad is posted from this page.
        status: r.tenantName ? "leased" : "draft",
        address: r.address,
        rent_cents: r.rentCents,
        beds: r.beds == null ? null : Math.floor(r.beds),
        baths: r.baths,
      })
      .select("id")
      .maybeSingle();
    const propertyId = (inserted as { id: string } | null)?.id ?? null;
    if (error || !propertyId) {
      failed++;
      continue;
    }
    saved++;

    if (!r.tenantName || !r.leaseStart) continue;
    const { data: ten, error: tenErr } = await supabase
      .from("tenancies")
      .insert({
        organization_id: org.id,
        property_id: propertyId,
        rent_cents: r.rentCents,
        start_date: r.leaseStart,
        end_date: r.leaseEnd,
        status: r.leaseStart > today ? "upcoming" : "active",
        last_rent_increase_date: r.lastIncrease,
        deposit_cents: r.depositCents,
      })
      .select("id")
      .maybeSingle();
    const tenancyId = (ten as { id: string } | null)?.id ?? null;
    if (tenErr || !tenancyId) continue;
    tenancies++;

    const phone_e164 = normalizePhoneE164(r.tenantPhone);
    const personId = await resolvePersonId(supabase, org.id, {
      name: r.tenantName,
      email: r.tenantEmail,
      phone: r.tenantPhone,
      phone_e164,
    });
    await supabase.from("tenants").insert({
      organization_id: org.id,
      tenancy_id: tenancyId,
      name: r.tenantName,
      email: r.tenantEmail,
      phone: r.tenantPhone,
      phone_e164,
      is_primary: true,
      person_id: personId,
    });
  }

  let filled = 0;
  for (const r of updates) {
    const prop = byKey.get(addressKey(r.address as string));
    if (!prop) continue;
    if (await fillExistingRental(supabase, org.id, prop, r, today)) filled++;
  }

  revalidatePath("/dashboard/properties");
  revalidatePath("/dashboard/tenancies");
  revalidatePath("/dashboard");
  redirect(
    `${PAGE}?saved=${saved}&tenancies=${tenancies}&filled=${filled}&skipped=${skipped}&over=${over}&failed=${failed}`,
  );
}

type Db = ReturnType<typeof createClient>;

/**
 * S878e: a pasted row for a rental already in the account. Only blank
 * details are filled: the rent, and on its current tenancy the last increase
 * date, the deposit, the lease end and the main tenant's email and phone.
 * Nothing already entered is changed. A rented row with no tenancy yet gets
 * one, the same way a new rental does. True when anything was written.
 */
async function fillExistingRental(
  supabase: Db,
  orgId: string,
  prop: { id: string; rent_cents: number | null },
  r: BulkRentalRow,
  today: string,
): Promise<boolean> {
  let wrote = false;
  if (prop.rent_cents == null && r.rentCents != null) {
    const { error } = await supabase.from("properties").update({ rent_cents: r.rentCents }).eq("id", prop.id).is("rent_cents", null);
    if (!error) wrote = true;
  }
  const { data: tRows } = await supabase
    .from("tenancies")
    .select("id, last_rent_increase_date, deposit_cents, end_date, rent_cents")
    .eq("property_id", prop.id)
    .in("status", ["active", "upcoming"])
    .order("start_date", { ascending: false })
    .limit(1);
  const t = (tRows?.[0] ?? null) as
    | { id: string; last_rent_increase_date: string | null; deposit_cents: number | null; end_date: string | null; rent_cents: number | null }
    | null;

  if (!t) {
    if (!r.tenantName || !r.leaseStart) return wrote;
    const { data: ten, error } = await supabase
      .from("tenancies")
      .insert({
        organization_id: orgId,
        property_id: prop.id,
        rent_cents: r.rentCents ?? prop.rent_cents,
        start_date: r.leaseStart,
        end_date: r.leaseEnd,
        status: r.leaseStart > today ? "upcoming" : "active",
        last_rent_increase_date: r.lastIncrease,
        deposit_cents: r.depositCents,
      })
      .select("id")
      .maybeSingle();
    const tenancyId = (ten as { id: string } | null)?.id ?? null;
    if (error || !tenancyId) return wrote;
    await addTenant(supabase, orgId, tenancyId, r);
    return true;
  }

  const patch: Record<string, unknown> = {};
  if (!t.last_rent_increase_date && r.lastIncrease) patch.last_rent_increase_date = r.lastIncrease;
  if (t.deposit_cents == null && r.depositCents != null) patch.deposit_cents = r.depositCents;
  if (!t.end_date && r.leaseEnd) patch.end_date = r.leaseEnd;
  if (t.rent_cents == null && r.rentCents != null) patch.rent_cents = r.rentCents;
  if (Object.keys(patch).length) {
    const { error } = await supabase.from("tenancies").update(patch).eq("id", t.id);
    if (!error) wrote = true;
  }

  if (r.tenantName || r.tenantEmail || r.tenantPhone) {
    const { data: people } = await supabase
      .from("tenants")
      .select("id, email, phone, is_primary")
      .eq("tenancy_id", t.id)
      .order("is_primary", { ascending: false })
      .limit(1);
    const main = (people?.[0] ?? null) as { id: string; email: string | null; phone: string | null } | null;
    if (!main) {
      if (r.tenantName) {
        await addTenant(supabase, orgId, t.id, r);
        wrote = true;
      }
    } else {
      const tp: Record<string, unknown> = {};
      if (!main.email && r.tenantEmail) tp.email = r.tenantEmail;
      if (!main.phone && r.tenantPhone) {
        tp.phone = r.tenantPhone;
        tp.phone_e164 = normalizePhoneE164(r.tenantPhone);
      }
      if (Object.keys(tp).length) {
        const { error } = await supabase.from("tenants").update(tp).eq("id", main.id);
        if (!error) wrote = true;
      }
    }
  }
  return wrote;
}

async function addTenant(supabase: Db, orgId: string, tenancyId: string, r: BulkRentalRow): Promise<void> {
  if (!r.tenantName) return;
  const phone_e164 = normalizePhoneE164(r.tenantPhone);
  const personId = await resolvePersonId(supabase, orgId, {
    name: r.tenantName,
    email: r.tenantEmail,
    phone: r.tenantPhone,
    phone_e164,
  });
  await supabase.from("tenants").insert({
    organization_id: orgId,
    tenancy_id: tenancyId,
    name: r.tenantName,
    email: r.tenantEmail,
    phone: r.tenantPhone,
    phone_e164,
    is_primary: true,
    person_id: personId,
  });
}
