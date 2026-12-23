// S884k: what the N4 section and its actions need beyond what the page passes:
// each prepared notice's frozen snapshot, and the rent history for the tenancy.
// Read through the signed-in client. The account is the TENANCY'S OWN account,
// read from the tenancy row, not the account picked in the menu: a person in
// two accounts can open a tenancy of either. The rules are pure, in
// lib/n4.ts and lib/n4-snapshot.ts.
import { createClient } from "@/lib/supabase/server";
import { N4_TEMPLATE_VERSION } from "@/lib/n4-official-pdf";
import { n4RentHistory, type N4DatedPayment, type N4RentAdjustment, type N4RentHistory } from "@/lib/n4";
import { n4HandOverWindow, n4SnapshotOnCurrentForm, type N4Snapshot } from "@/lib/n4-snapshot";

type Client = ReturnType<typeof createClient>;

export type N4NoticeFacts = {
  /** False when the notice was prepared on an earlier Board form. */
  onCurrentForm: boolean;
  noticeDateISO: string | null;
  /** The last day the notice can be handed over for its termination date to stand. Null for an earlier form. */
  handOverByISO: string | null;
  snapshot: N4Snapshot;
};

/** Pure: the facts for one stored snapshot. */
export function n4NoticeFacts(snap: N4Snapshot | null | undefined): N4NoticeFacts | null {
  if (!snap || !snap.terminationDateISO) return null;
  const onCurrentForm = n4SnapshotOnCurrentForm(snap, N4_TEMPLATE_VERSION);
  return {
    onCurrentForm,
    noticeDateISO: snap.noticeDateISO ?? null,
    // An earlier form was good only for notices given before September 21,
    // 2026, so a "hand it over by" day worked out from today's rule would mislead.
    handOverByISO: onCurrentForm ? n4HandOverWindow(snap).lastDayISO : null,
    snapshot: snap,
  };
}

export type N4Ledger = {
  organizationId: string;
  status: string;
  rentCents: number | null;
  startDateISO: string | null;
  /** Every payment on the tenancy, with the day it was received. */
  datedPayments: N4DatedPayment[];
  /** What the account has recorded about the rent over time, before any earlier rent the landlord states. */
  rentFacts: { currentRentCents: number; lastIncreaseDateISO: string | null; adjustments: N4RentAdjustment[] };
  /** The rent history from those facts alone (lib/n4.ts n4RentHistory). */
  history: N4RentHistory;
};

/**
 * The tenancy's rent record as it stands now: rent, start, payments and the
 * rent history. Null when any part cannot be read, so callers refuse instead
 * of guessing.
 *
 * Payments are read by tenancy only, exactly as the rest of the app reads
 * them (row security already limits them to the person's accounts). A payment
 * row can carry the person's OTHER account when it was recorded from there;
 * filtering by account would drop it and a paid month would be claimed.
 */
export async function loadN4Ledger(supabase: Client, tenancyId: string): Promise<N4Ledger | null> {
  const { data: tRow, error: tErr } = await supabase
    .from("tenancies")
    .select("id, organization_id, status, rent_cents, start_date, last_rent_increase_date")
    .eq("id", tenancyId)
    .maybeSingle();
  if (tErr || !tRow) return null;
  const t = tRow as {
    organization_id: string;
    status: string;
    rent_cents: number | null;
    start_date: string | null;
    last_rent_increase_date: string | null;
  };
  const { data: payRows, error: pErr } = await supabase
    .from("rent_payments")
    .select("amount_cents, period_month, paid_on")
    .eq("tenancy_id", tenancyId);
  if (pErr) return null;
  const { data: adjRows, error: aErr } = await supabase
    .from("tenancy_rent_adjustments")
    .select("effective_date, rent_cents, created_at")
    .eq("organization_id", t.organization_id)
    .eq("tenancy_id", tenancyId);
  if (aErr) return null;
  const rentFacts = {
    currentRentCents: t.rent_cents ?? 0,
    lastIncreaseDateISO: t.last_rent_increase_date,
    adjustments: (adjRows ?? []) as N4RentAdjustment[],
  };
  return {
    organizationId: t.organization_id,
    status: t.status,
    rentCents: t.rent_cents,
    startDateISO: t.start_date,
    datedPayments: ((payRows ?? []) as N4DatedPayment[]).map((p) => ({
      amount_cents: p.amount_cents,
      period_month: p.period_month,
      paid_on: p.paid_on ?? null,
    })),
    rentFacts,
    history: n4RentHistory(rentFacts),
  };
}

export type N4SectionData = {
  /** Null when the rent record could not be read. */
  ledger: N4Ledger | null;
  /** By notice id. A notice missing here could not be read: show no download for it. */
  facts: Record<string, N4NoticeFacts>;
};

/** Everything the section reads for itself, scoped to the tenancy's own account. */
export async function loadN4SectionData(tenancyId: string): Promise<N4SectionData> {
  const out: N4SectionData = { ledger: null, facts: {} };
  try {
    const supabase = createClient();
    out.ledger = await loadN4Ledger(supabase, tenancyId);
    if (!out.ledger) return out;
    const { data } = await supabase
      .from("notices")
      .select("id, snapshot")
      .eq("organization_id", out.ledger.organizationId)
      .eq("tenancy_id", tenancyId)
      .eq("type", "N4");
    for (const row of (data ?? []) as { id: string; snapshot: N4Snapshot | null }[]) {
      const facts = n4NoticeFacts(row.snapshot);
      if (facts) out.facts[row.id] = facts;
    }
  } catch {
    // Nothing read: the section shows no preview and no downloads, and says so.
  }
  return out;
}

/**
 * Pure: the money on record as of `dayISO`. Payments dated after that day are
 * left out (a post-dated payment has not been received yet). A payment with no
 * day is kept: it cannot be shown to be later. `sameDay` says what to do with
 * a payment dated that very day: "before" counts it (the safe side). "after"
 * leaves out EVERY payment of that day, so it is for a tenant who paid only
 * after being handed the notice; with one payment before and one after, the
 * answer is "before".
 */
export function paymentsThrough(
  dated: N4DatedPayment[],
  dayISO: string,
  sameDay: "before" | "after" = "before",
): N4DatedPayment[] {
  return dated.filter((p) => {
    const on = typeof p.paid_on === "string" ? p.paid_on.slice(0, 10) : null;
    if (!on) return true;
    return sameDay === "after" ? on < dayISO : on <= dayISO;
  });
}

/** Pure: the total of those payments, in cents. */
export function receivedThrough(dated: N4DatedPayment[], dayISO: string, sameDay: "before" | "after" = "before"): number {
  return paymentsThrough(dated, dayISO, sameDay).reduce((t, p) => t + Math.max(0, Math.round(p.amount_cents || 0)), 0);
}

/** Pure: the total of payments dated AFTER `dayISO`, in cents. They are not counted; a mistyped year lands here. */
export function receivedAfter(dated: N4DatedPayment[], dayISO: string): number {
  return dated
    .filter((p) => typeof p.paid_on === "string" && p.paid_on.slice(0, 10) > dayISO)
    .reduce((t, p) => t + Math.max(0, Math.round(p.amount_cents || 0)), 0);
}

/** Pure: true when a payment on record is dated exactly `dayISO`. */
export function hasPaymentOn(dated: N4DatedPayment[], dayISO: string): boolean {
  return dated.some((p) => typeof p.paid_on === "string" && p.paid_on.slice(0, 10) === dayISO);
}
