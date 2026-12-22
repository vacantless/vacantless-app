// S881k: the read behind "Who paid" (lib/who-paid). Reads through the client
// it is given (the signed-in session, so row security applies). Every query
// carries the account id. Writes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildWhoPaid, returnNoteWords, returnPeriodFromNote, shiftMonth, type WhoPaid, type WhoPaidRail } from "@/lib/who-paid";

type TenancyRow = {
  id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  move_out_date: string | null;
  rent_cents: number | null;
  deposit_cents: number | null;
  last_rent_increase_date: string | null;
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
  const [tenancyRes, paymentRes, returnRes, waitingRes, outsideRes] = await Promise.all([
    supabase
      .from("tenancies")
      .select(
        "id,status,start_date,end_date,move_out_date,rent_cents,deposit_cents,last_rent_increase_date,rotessa_customer_id,stripe_subscription_status,property:properties(address),tenants(name,is_primary)",
      )
      .eq("organization_id", orgId)
      .in("status", ["active", "upcoming", "ended"])
      .limit(5000),
    supabase
      .from("rent_payments")
      .select("id,tenancy_id,amount_cents,period_month,paid_on,source,method")
      .eq("organization_id", orgId)
      // S882d: last month's payments come too, so a returned payment can be told apart from this month's.
      .or(`period_month.eq.${month},period_month.eq.${shiftMonth(month, -1)},and(period_month.is.null,paid_on.gte.${month},paid_on.lt.${monthEnd})`)
      .limit(5000),
    supabase
      .from("tenancy_nsf_charges")
      .select("id,tenancy_id,incurred_on,note,source,external_ref")
      .eq("organization_id", orgId)
      .gte("incurred_on", month)
      // S882d: a return dated next month may have been answered as this month's.
      .lt("incurred_on", shiftMonth(month, 2))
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
    // S882d: leases whose rent is collected outside Vacantless. Read on its own
    // so the page still loads before migration 0378 adds the column: an error
    // here means no lease is marked.
    supabase.from("tenancies").select("id").eq("organization_id", orgId).eq("rent_collected_outside", true).limit(5000),
  ]);
  // S882d: the first month each lease ever had a payment recorded for, read
  // in pages. A month before it is "not recorded here", never unpaid.
  const firstRecorded: Record<string, string | null> = {};
  let ledgerFailed = false;
  for (let page = 0; page < 10; page++) {
    const ledger = await supabase
      .from("rent_payments")
      .select("id,tenancy_id,period_month,amount_cents")
      .eq("organization_id", orgId)
      .order("id", { ascending: true })
      .range(page * 1000, page * 1000 + 999);
    if (ledger.error) {
      ledgerFailed = true;
      break;
    }
    const rows = (ledger.data ?? []) as { tenancy_id: string; period_month: string | null; amount_cents: number }[];
    for (const r of rows) {
      // Only a payment that carries a month counts. Money saved with no month
      // set proves nothing about any month (it is shown as "no month set").
      const m = (r.period_month ?? "").slice(0, 7);
      if (!(r.amount_cents > 0) || !/^\d{4}-\d{2}$/.test(m)) continue;
      const first = `${m}-01`;
      const seen = firstRecorded[r.tenancy_id];
      if (seen == null || first < seen) firstRecorded[r.tenancy_id] = first;
    }
    if (rows.length < 1000) break;
  }
  const { data: tenancyData } = tenancyRes;
  const { data: paymentData } = paymentRes;
  const { data: returnData } = returnRes;
  const { data: waitingData } = waitingRes;
  // S882d: a read that failed must never look like "nobody paid" or "no
  // leases". The picture is marked failed; the page and the late rent sweep
  // then say so and judge nothing. The outside read may fail only because
  // migration 0378 is not applied yet (a missing column), which is not a fault.
  const missingColumn = (e: { code?: string; message?: string } | null) =>
    !!e && (e.code === "42703" || e.code === "PGRST204" || /column .*rent_collected_outside.* does not exist|rent_collected_outside.*schema cache/i.test(e.message ?? ""));
  const failed =
    ledgerFailed ||
    !!tenancyRes.error || !!paymentRes.error || !!returnRes.error || !!waitingRes.error || (!!outsideRes.error && !missingColumn(outsideRes.error));
  if (failed) {
    console.error(
      "[who-paid] a read failed:",
      [tenancyRes.error, paymentRes.error, returnRes.error, waitingRes.error, outsideRes.error].map((e) => e?.message).filter(Boolean).join(" | "),
    );
  }
  const outside = new Set<string>(outsideRes.error ? [] : ((outsideRes.data ?? []) as { id: string }[]).map((r) => r.id));

  return buildWhoPaid({
    month,
    today,
    failed,
    firstRecorded,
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
      collectedOutside: outside.has(t.id),
      moveOutDate: t.move_out_date,
      termEndDate: t.end_date,
      rentChangedOn: t.last_rent_increase_date,
      depositCents: t.deposit_cents,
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
    returns: ((returnData ?? []) as { id: string; tenancy_id: string; incurred_on: string | null; note: string | null; source: string | null; external_ref: string | null }[]).map((r) => ({
      tenancyId: r.tenancy_id,
      id: r.id,
      incurredOn: r.incurred_on,
      // The answer marker is never shown raw: it reads "Counted for December 2026."
      note: returnNoteWords(r.note),
      periodMonth: r.source === "manual" && !r.external_ref ? returnPeriodFromNote(r.note, r.incurred_on) : null,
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

/**
 * One line for Today and for Who paid: "2 of 3 paid for January 2027. $1,750
 * not recorded as paid." It says "Everyone" or "Every lease" ONLY when every
 * lease in view is paid or settled by its deposit. A lease that is not
 * recorded here, or collected outside Vacantless, is named in its own
 * sentence, never folded into an all-clear.
 */
export function whoPaidHeadline(p: WhoPaid, monthName: string, money: (cents: number) => string): string | null {
  // Leases collected outside Vacantless, not recorded here, or past their
  // move-out date are not counted as paid or unpaid.
  const total = p.lines.length - p.counts.outside - p.counts.move_out_passed - p.counts.not_recorded;
  // A picture whose reads failed makes no claim at all.
  if (p.failed || total <= 0) return null;
  // A last month covered by the deposit on file is settled.
  const paid = p.counts.paid + p.counts.deposit;
  const word = p.counts.deposit > 0 ? "settled" : "paid";
  if (paid === p.lines.length) return p.counts.deposit > 0 ? `Every lease is settled for ${monthName}.` : `Everyone has paid for ${monthName}.`;
  const some = (n: number, one: string, many: string) => (n === 1 ? ` 1 lease ${one}` : n > 1 ? ` ${n} leases ${many}` : "");
  return (
    `${paid} of ${total} ${word} for ${monthName}.` +
    (p.owingCents > 0 ? ` ${money(p.owingCents)} not recorded as paid.` : "") +
    some(p.counts.not_recorded, "is not recorded here.", "are not recorded here.") +
    some(p.counts.outside, "is collected outside Vacantless.", "are collected outside Vacantless.") +
    some(p.counts.move_out_passed, "has a move-out date that passed.", "have a move-out date that passed.")
  );
}
