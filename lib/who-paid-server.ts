// S881k: the read behind "Who paid" (lib/who-paid). Reads through the client
// it is given (the signed-in session, so row security applies). Every query
// carries the account id. Writes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildWhoPaid, shiftMonth, type WhoPaid, type WhoPaidRail } from "@/lib/who-paid";

type TenancyRow = {
  id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  move_out_date: string | null;
  rent_cents: number | null;
  rotessa_customer_id: string | null;
  stripe_subscription_status: string | null;
  property: { address: string | null } | null;
  tenants: { name: string | null; is_primary: boolean }[] | null;
};

function railOf(t: TenancyRow): WhoPaidRail {
  // A linked Rotessa customer is enough: the debit schedule may live in Rotessa itself.
  if (t.rotessa_customer_id) return "rotessa";
  if (["active", "trialing", "past_due"].includes(t.stripe_subscription_status ?? "")) return "stripe";
  return "none";
}

export async function loadWhoPaid(supabase: SupabaseClient, orgId: string, month: string, today: string): Promise<WhoPaid> {
  const monthEnd = shiftMonth(month, 1);
  const [{ data: tenancyData }, { data: paymentData }, { data: returnData }, { data: waitingData }] = await Promise.all([
    supabase
      .from("tenancies")
      .select(
        "id,status,start_date,end_date,move_out_date,rent_cents,rotessa_customer_id,stripe_subscription_status,property:properties(address),tenants(name,is_primary)",
      )
      .eq("organization_id", orgId)
      .in("status", ["active", "upcoming", "ended"])
      .limit(5000),
    supabase
      .from("rent_payments")
      .select("id,tenancy_id,amount_cents,period_month,paid_on,source,method")
      .eq("organization_id", orgId)
      .or(`period_month.eq.${month},and(period_month.is.null,paid_on.gte.${month},paid_on.lt.${monthEnd})`)
      .limit(5000),
    supabase
      .from("tenancy_nsf_charges")
      .select("tenancy_id,incurred_on,note,source,external_ref")
      .eq("organization_id", orgId)
      .gte("incurred_on", month)
      .lt("incurred_on", monthEnd)
      .limit(1000),
    supabase
      .from("etransfer_captures")
      .select("id,counterparty_name,amount_cents,txn_date,suggested_tenancy_id")
      .eq("organization_id", orgId)
      .eq("status", "pending")
      .eq("direction", "received")
      // Only what could still be this month's rent; older ones stay in Expenses.
      .gte("txn_date", shiftMonth(month, -1))
      .order("txn_date", { ascending: false })
      .limit(50),
  ]);

  return buildWhoPaid({
    month,
    today,
    tenancies: ((tenancyData ?? []) as unknown as TenancyRow[]).map((t) => ({
      id: t.id,
      address: t.property?.address ?? null,
      tenantNames: [...(t.tenants ?? [])]
        .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
        .map((x) => (x.name ?? "").trim())
        .filter(Boolean),
      status: t.status,
      startDate: t.start_date,
      endDate: t.move_out_date ?? t.end_date,
      rentCents: t.rent_cents,
      rail: railOf(t),
    })),
    payments: ((paymentData ?? []) as { id: string; tenancy_id: string; amount_cents: number; period_month: string | null; paid_on: string | null; source: string | null; method: string | null }[]).map((p) => ({
      id: p.id,
      tenancyId: p.tenancy_id,
      amountCents: p.amount_cents,
      periodMonth: p.period_month,
      paidOn: p.paid_on,
      source: p.source,
      method: p.method,
    })),
    returns: ((returnData ?? []) as { tenancy_id: string; incurred_on: string | null; note: string | null; source: string | null; external_ref: string | null }[]).map((r) => ({
      tenancyId: r.tenancy_id,
      incurredOn: r.incurred_on,
      note: r.note,
      // A Rotessa or Stripe return carries a reference and has no payment row left to undo.
      byHand: r.source === "manual" && !r.external_ref,
    })),
    waiting: ((waitingData ?? []) as { id: string; counterparty_name: string; amount_cents: number; txn_date: string | null; suggested_tenancy_id: string | null }[]).map((w) => ({
      id: w.id,
      counterpartyName: w.counterparty_name,
      amountCents: w.amount_cents,
      txnDate: w.txn_date,
      suggestedTenancyId: w.suggested_tenancy_id,
    })),
  });
}

/** One line for Today: "2 of 3 paid for January 2027. $1,750 outstanding." */
export function whoPaidHeadline(p: WhoPaid, monthName: string, money: (cents: number) => string): string | null {
  const total = p.lines.length;
  if (total === 0) return null;
  if (p.counts.paid === total) return `Everyone has paid for ${monthName}.`;
  return `${p.counts.paid} of ${total} paid for ${monthName}.${p.owingCents > 0 ? ` ${money(p.owingCents)} outstanding.` : ""}`;
}
