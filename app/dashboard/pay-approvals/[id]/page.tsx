import Link from "next/link";
import { ownAccountGate } from "@/lib/own-account-gate";
import { notFound } from "next/navigation";
import { createClient, getRequestUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRoleForOrg } from "@/lib/membership";
import { roleCan } from "@/lib/roles";
import { getUserByIdCached } from "@/lib/auth-email-cache";
import { loadPaySettings } from "@/lib/helper-pay-server";
import {
  canApprovePay,
  payAuditLines,
  payDollars,
  payLiveState,
  payRefusalLine,
  paySiteLabel,
  payStateLabel,
  payWhere,
  type PayItem,
  type PayRefusal,
  type PayStatus,
} from "@/lib/helper-pay";
import { decideHelperPay } from "./actions";

// S869g: the page the email, phone alert and text open. One payment, the
// lines the helper read on the site, and two big buttons. Built for a phone.
export const dynamic = "force-dynamic";

type Row = {
  id: string;
  organization_id: string;
  property_id: string;
  channel: string;
  amount_cents: number;
  items: unknown;
  status: PayStatus;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  expires_at: string | null;
  paid_at: string | null;
  outcome_note: string | null;
  external_url: string | null;
};

export default async function PayApprovalPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; no?: string }> }) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const user = await getRequestUser();
  if (!user || !/^[0-9a-f-]{36}$/i.test(id)) notFound();

  // Read as the signed-in person: the row shows only to members of its account.
  const supabase = createClient();
  const { data } = await supabase
    .from("helper_pay_requests")
    .select("id, organization_id, property_id, channel, amount_cents, items, status, requested_by, requested_at, decided_by, decided_at, expires_at, paid_at, outcome_note, external_url")
    .eq("id", id)
    .maybeSingle();
  const row = data as Row | null;
  if (!row) notFound();
  // S879c: a record from another account of this login opens in its own account.
  const ownGate = await ownAccountGate(row.organization_id);
  if (ownGate) return ownGate;

  const [{ data: prop }, role] = await Promise.all([
    supabase.from("properties").select("address").eq("id", row.property_id).maybeSingle(),
    getRoleForOrg(row.organization_id),
  ]);
  const admin = createAdminClient();
  const settings = admin ? await loadPaySettings(admin, row.organization_id) : null;
  const mayApprove =
    !!settings && !!role && canApprovePay({ userId: user.id, caps: { manageBilling: roleCan(role, "manage_billing"), manageSettings: roleCan(role, "manage_settings") }, settings });
  const nameOf = async (uid: string | null) => (uid && admin ? ((await getUserByIdCached(admin, uid)).data.user?.email ?? null) : null);
  const [askedBy, decidedBy] = await Promise.all([nameOf(row.requested_by), nameOf(row.decided_by)]);

  const address = (prop as { address: string | null } | null)?.address ?? null;
  const where = payWhere(address);
  const site = paySiteLabel(row.channel);
  const money = payDollars(row.amount_cents);
  const state = payLiveState({ status: row.status, requestedAt: row.requested_at, expiresAt: row.expires_at }, new Date().getTime());
  const items = (Array.isArray(row.items) ? row.items : []) as PayItem[];
  const when = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const audit = payAuditLines({
    amountCents: row.amount_cents,
    site: row.channel,
    askedBy,
    askedAt: row.requested_at,
    decidedBy,
    decidedAt: row.decided_at,
    status: row.status,
    paidAt: row.paid_at,
    note: row.outcome_note,
    adUrl: row.external_url,
    when,
  });

  return (
    <main className="mx-auto max-w-md px-4 py-6">
      <p className="text-sm text-gray-600">{site} ad fee</p>
      <h1 className="mt-1 text-2xl font-semibold">
        Approve {money} for {where}?
      </h1>
      {address ? <p className="mt-1 text-sm text-gray-600">{address}</p> : null}

      {sp.done === "approved" ? <p className="mt-4 rounded-lg bg-green-50 p-3 text-sm text-green-900">Approved. The helper can now pay {money}, once, in the next 24 hours.</p> : null}
      {sp.done === "declined" ? <p className="mt-4 rounded-lg bg-gray-100 p-3 text-sm">Declined. The helper will not pay this.</p> : null}
      {sp.no ? <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{payRefusalLine(sp.no as PayRefusal) ?? "That did not go through."}</p> : null}

      <section className="mt-5 rounded-xl border border-gray-200 p-4">
        <h2 className="text-sm font-semibold">What the {site} page shows</h2>
        <dl className="mt-2 space-y-1 text-sm">
          {items.map((it, i) => (
            <div key={i} className="flex justify-between gap-4">
              <dt>{it.label}</dt>
              <dd className="tabular-nums">{payDollars(it.cents)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-gray-600">
          The helper pays this exact amount with the card already saved on {site}. If the total changes, or a paid extra is added, it stops and asks again.
        </p>
      </section>

      <p className="mt-5 text-sm font-medium">{payStateLabel(state)}</p>

      {state === "pending" && mayApprove ? (
        <form action={decideHelperPay} className="mt-3 grid grid-cols-1 gap-3">
          <input type="hidden" name="id" value={row.id} />
          <button name="decision" value="approve" className="min-h-12 rounded-xl bg-green-700 px-4 py-3 text-base font-semibold text-white">
            Approve {money}
          </button>
          <button name="decision" value="decline" className="min-h-12 rounded-xl border border-gray-300 px-4 py-3 text-base font-semibold">
            Decline
          </button>
        </form>
      ) : null}
      {state === "pending" && !mayApprove ? <p className="mt-3 text-sm text-gray-700">Only the account owner, or a teammate the owner chose, can approve this.</p> : null}

      <section className="mt-6">
        <h2 className="text-sm font-semibold">History</h2>
        <ul className="mt-2 space-y-1 text-sm text-gray-800">
          {audit.map((line, i) => (
            <li key={i} className="break-words">{line}</li>
          ))}
        </ul>
      </section>

      <p className="mt-6 text-sm">
        <Link href={`/dashboard/properties/${row.property_id}?tab=distribute`} className="underline">
          Open the rental
        </Link>
      </p>
    </main>
  );
}
