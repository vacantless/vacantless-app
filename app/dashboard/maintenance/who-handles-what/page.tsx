import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { Card, PageHeader, SectionHeading, SECONDARY_ACTION_CLASS, PRIMARY_ACTION_CLASS } from "@/components/ui";
import { Icons } from "@/components/icons";
import { CopyTextButton } from "@/components/copy-text-button";
import { buildBuildingOptions, buildingLabelFor } from "@/lib/building-notices";
import {
  BILLINGS,
  JOB_LABELS,
  PAYERS,
  YOU,
  EMERGENCY_JOBS,
  costPlusExample,
  coverageFromRow,
  defaultCoverage,
  money,
  tenantRows,
  type Coverage,
} from "@/lib/repair-coverage";
import {
  saveRepairCoverage,
  resetBuildingToAccount,
  makeOwnerLink,
  turnOffOwnerLink,
} from "./actions";
import { invoiceMonths, loadOwnerInvoice } from "@/lib/owner-invoice-server";
import { rotessaAmount } from "@/lib/owner-invoice";

// S852 "Who handles what" (migration 0337): who goes, who pays, how it is
// billed and how fast, for the account and per building. The owner reads it
// through a read-only link (/owner/[token]); tenants see who comes and when on
// their repair link, never a cost.

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, { ok: boolean; text: string }> = {
  saved: { ok: true, text: "Saved." },
  reset: { ok: true, text: "This building now follows your account's rows." },
  link_on: { ok: true, text: "Owner link is on. Copy it below and send it to the owner." },
  link_off: { ok: true, text: "Owner link is off. The old link no longer opens." },
  save_first: { ok: false, text: "Save these rows first, then make the owner link." },
  bad_pct: { ok: false, text: "A percent must be a number from 0 to 50." },
  bad_money: { ok: false, text: "A dollar amount must be a number, like 1500." },
  forbidden: { ok: false, text: "Only someone who can manage repairs can change this." },
  failed: { ok: false, text: "That didn't save. Try again." },
};

// Short words so the boxes fit beside each other on a laptop.
const PAYER_SHORT = { owner: "Owner", manager: "Manager (in fee)", tenant: "Tenant" } as const;
const BILLING_SHORT = {
  cost_plus: "Cost +",
  at_cost: "At cost",
  included: "In the fee",
  per_call: "Per call-out",
  fixed: "Fixed price",
} as const;

type Row = {
  id: string;
  building_key: string | null;
  owner_token: string | null;
  updated_at: string;
} & Record<string, unknown>;

export default async function WhoHandlesWhatPage(
  props: {
    searchParams: Promise<{ b?: string; msg?: string; fresh?: string; m?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) return null;
  const supabase = createClient();

  const [rowsRes, propsRes, tradesRes] = await Promise.all([
    supabase.from("repair_coverage").select("*").eq("organization_id", org.id),
    supabase
      .from("properties")
      .select("id, address, building_key")
      .eq("organization_id", org.id)
      .is("archived_at", null),
    supabase
      .from("trade_contacts")
      .select("id, name, trade_type")
      .eq("organization_id", org.id)
      .eq("archived", false)
      .order("name"),
  ]);
  const rows = (rowsRes.data ?? []) as Row[];
  const buildings = buildBuildingOptions(
    (propsRes.data ?? []) as { id: string; address: string; building_key: string | null }[],
  );
  const trades = (tradesRes.data ?? []) as { id: string; name: string; trade_type: string | null }[];

  const scope = (searchParams.b ?? "").trim() || null;
  const scopeLabel = scope ? buildingLabelFor(buildings, scope) : "All your rentals";
  const accountRow = rows.find((r) => r.building_key === null) ?? null;
  const ownRow = rows.find((r) => r.building_key === scope) ?? null;
  const fresh = searchParams.fresh === "managed" || searchParams.fresh === "self" ? searchParams.fresh : null;

  // What the form starts from: a fresh default if asked, else this scope's own
  // row, else (a building) the account's row, else the self-managed default.
  const c: Coverage = fresh
    ? defaultCoverage(fresh === "managed")
    : ownRow
      ? coverageFromRow(ownRow)
      : accountRow
        ? coverageFromRow(accountRow)
        : defaultCoverage(false);
  const followsAccount = Boolean(scope && !ownRow);

  // S854 part 2: the month's owner invoice, from the saved rows (not the form).
  const months = invoiceMonths();
  const invoiceMonth = searchParams.m === "this" ? months.thisMonth : months.lastMonth;
  const savedManaged = (ownRow ?? accountRow) ? coverageFromRow(ownRow ?? accountRow).managed_for_owner : false;
  const invoice = savedManaged ? await loadOwnerInvoice(supabase, org.id, invoiceMonth, scope) : null;
  const monthLabel = new Date(`${invoiceMonth}-15T12:00:00Z`).toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "long", year: "numeric" });
  const monthHref = (m: "this" | "last") => {
    const q = new URLSearchParams();
    if (scope) q.set("b", scope);
    if (m === "this") q.set("m", "this");
    const qs = q.toString();
    return qs ? `/dashboard/maintenance/who-handles-what?${qs}` : "/dashboard/maintenance/who-handles-what";
  };

  const flash = searchParams.msg ? MESSAGES[searchParams.msg] ?? null : null;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com").replace(/\/+$/, "");
  const ownerUrl = ownRow?.owner_token ? `${appUrl}/owner/${ownRow.owner_token}` : null;
  const scopeHref = (key: string | null, extra?: string) => {
    const p = new URLSearchParams();
    if (key) p.set("b", key);
    if (extra) p.set("fresh", extra);
    const q = p.toString();
    return q ? `/dashboard/maintenance/who-handles-what?${q}` : "/dashboard/maintenance/who-handles-what";
  };

  const inputCls =
    "w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm shadow-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
  const labelCls = "block text-xs font-medium text-gray-600";

  const whoPick = (j: Coverage["jobs"][number]) => {
    if (j.trade_contact_id && trades.some((t) => t.id === j.trade_contact_id)) return `trade:${j.trade_contact_id}`;
    if (j.who === YOU) return "you";
    return "other";
  };

  const preview = tenantRows(c.jobs, org.name);

  return (
    <div>
      <PageHeader
        eyebrow="Repairs"
        title="Who handles what"
        subtitle="Write down who goes to each kind of repair, who pays, how it is billed and how fast. Owners can read it from a link. Tenants see who comes and when on their repair link, never what it costs."
        icon={<Icons.bolt className="h-6 w-6" />}
        action={
          <Link href="/dashboard/maintenance" className={SECONDARY_ACTION_CLASS}>
            Back to Repairs
          </Link>
        }
      />

      {flash && (
        <div
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
            flash.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {flash.text}
        </div>
      )}

      {buildings.length > 0 && (
        <div className="mb-5 flex flex-wrap gap-2" aria-label="Which rentals">
          <Link
            href={scopeHref(null)}
            className={`rounded-full border px-3 py-1 text-sm ${!scope ? "border-brand bg-brand/10 font-semibold text-gray-900" : "border-gray-300 text-gray-700"}`}
          >
            All your rentals
          </Link>
          {buildings.map((b) => {
            const own = rows.some((r) => r.building_key === b.buildingKey);
            return (
              <Link
                key={b.buildingKey}
                href={scopeHref(b.buildingKey)}
                className={`rounded-full border px-3 py-1 text-sm ${scope === b.buildingKey ? "border-brand bg-brand/10 font-semibold text-gray-900" : "border-gray-300 text-gray-700"}`}
              >
                {b.label}
                {own ? " · own rows" : ""}
              </Link>
            );
          })}
        </div>
      )}

      {followsAccount && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {scopeLabel} follows your account&apos;s rows{accountRow ? "" : " (none saved yet)"}. Save below to give this building its own.
        </p>
      )}

      <form action={saveRepairCoverage}>
        <input type="hidden" name="building_key" value={scope ?? ""} />

        <Card className="mb-5">
          <SectionHeading>Terms for {scopeLabel}</SectionHeading>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelCls}>
              Who owns these rentals?
              <select name="managed_for_owner" defaultValue={c.managed_for_owner ? "yes" : "no"} className={`${inputCls} mt-1`}>
                <option value="no">I own them and run them myself</option>
                <option value="yes">I manage them for an owner</option>
              </select>
            </label>
            <label className={labelCls}>
              Owner&apos;s name (if you manage for one)
              <input name="owner_name" defaultValue={c.owner_name} className={`${inputCls} mt-1`} />
            </label>
            <label className={labelCls}>
              Management fee, % of gross monthly rent
              <input name="management_fee_pct" inputMode="decimal" defaultValue={c.management_fee_pct ?? ""} placeholder="e.g. 6" className={`${inputCls} mt-1`} />
            </label>
            <label className={labelCls}>
              Coordination fee on on-site work, %
              <input name="coordination_pct" inputMode="decimal" defaultValue={c.coordination_pct} className={`${inputCls} mt-1`} />
            </label>
            <label className={labelCls}>
              Emergency spending limit without the owner, $
              <input name="emergency_limit" inputMode="decimal" defaultValue={c.emergency_limit_cents !== null ? c.emergency_limit_cents / 100 : ""} placeholder="e.g. 1500" className={`${inputCls} mt-1`} />
            </label>
            <label className={labelCls}>
              After-hours call-out fee, $
              <input name="after_hours_fee" inputMode="decimal" defaultValue={c.after_hours_fee_cents !== null ? c.after_hours_fee_cents / 100 : ""} placeholder="Leave blank if none" className={`${inputCls} mt-1`} />
            </label>
            <label className={`${labelCls} sm:col-span-2`}>
              Business hours
              <input name="business_hours" defaultValue={c.business_hours} className={`${inputCls} mt-1`} />
            </label>
          </div>
          <p className="mt-3 text-xs text-gray-500">
            The fee, limit and after-hours lines only apply when you manage for an owner. {costPlusExample(c.coordination_pct)}
          </p>
        </Card>

        <Card className="mb-5" padded={false}>
          <div className="p-5 pb-2">
            <SectionHeading>Jobs</SectionHeading>
            <p className="text-xs text-gray-500">
              Pick who goes from your trades{trades.length ? "" : " (add trades on the Repairs page)"}, or type a name.
            </p>
          </div>
          <div className="divide-y divide-gray-100">
            {c.jobs.map((j) => (
              <div key={j.job} className="grid gap-3 p-5 lg:grid-cols-12">
                <div className="lg:col-span-3">
                  <p className="text-sm font-semibold text-gray-900">{JOB_LABELS[j.job]}</p>
                  {EMERGENCY_JOBS.has(j.job) && <p className="text-xs font-medium text-red-700">Emergency</p>}
                </div>
                <label className={`${labelCls} lg:col-span-3`}>
                  Who goes
                  <select name={`${j.job}_who_pick`} defaultValue={whoPick(j)} className={`${inputCls} mt-1`}>
                    <option value="you">You</option>
                    {trades.map((t) => (
                      <option key={t.id} value={`trade:${t.id}`}>
                        {t.name}
                        {t.trade_type ? ` (${t.trade_type})` : ""}
                      </option>
                    ))}
                    <option value="other">Someone else (type below)</option>
                  </select>
                  <input
                    name={`${j.job}_who_text`}
                    defaultValue={whoPick(j) === "other" ? j.who : ""}
                    placeholder="e.g. 24/7 plumber"
                    className={`${inputCls} mt-1`}
                  />
                </label>
                <label className={`${labelCls} lg:col-span-2`}>
                  Who pays
                  <select name={`${j.job}_payer`} defaultValue={j.payer} className={`${inputCls} mt-1`}>
                    {PAYERS.map((p) => (
                      <option key={p} value={p}>
                        {PAYER_SHORT[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`${labelCls} lg:col-span-2`}>
                  How billed
                  <select name={`${j.job}_billing`} defaultValue={j.billing} className={`${inputCls} mt-1`}>
                    {BILLINGS.map((b) => (
                      <option key={b} value={b}>
                        {b === "cost_plus" ? `Cost + ${c.coordination_pct}%` : BILLING_SHORT[b]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`${labelCls} lg:col-span-2`}>
                  How fast
                  <input name={`${j.job}_response`} defaultValue={j.response} className={`${inputCls} mt-1`} />
                </label>
                <label className={`${labelCls} lg:col-span-12`}>
                  Note (owner sees it, tenants don&apos;t)
                  <input name={`${j.job}_note`} defaultValue={j.note} className={`${inputCls} mt-1`} />
                </label>
              </div>
            ))}
          </div>
        </Card>

        <div className="mb-8 flex flex-wrap items-center gap-3">
          <button type="submit" className={PRIMARY_ACTION_CLASS} style={{ background: "var(--brand-gradient, var(--brand-color))" }}>
            Save {scope ? `for ${scopeLabel}` : "for all your rentals"}
          </button>
          <Link href={scopeHref(scope, "managed")} className="text-sm text-brand hover:underline">
            Start from the manager defaults
          </Link>
          <Link href={scopeHref(scope, "self")} className="text-sm text-brand hover:underline">
            Start from the &quot;I do it all&quot; defaults
          </Link>
        </div>
      </form>

      {scope && ownRow && (
        <form action={resetBuildingToAccount} className="mb-8">
          <input type="hidden" name="building_key" value={scope} />
          <button type="submit" className={SECONDARY_ACTION_CLASS}>
            Use the account&apos;s rows for {scopeLabel} instead
          </button>
        </form>
      )}

      {invoice && (
        <Card className="mb-5">
          <SectionHeading>Owner invoice for {monthLabel}</SectionHeading>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <Link href={monthHref("last")} className={`rounded-full border px-3 py-1 ${searchParams.m !== "this" ? "border-brand bg-brand/10 font-semibold text-gray-900" : "border-gray-300 text-gray-700"}`}>
              Last month
            </Link>
            <Link href={monthHref("this")} className={`rounded-full border px-3 py-1 ${searchParams.m === "this" ? "border-brand bg-brand/10 font-semibold text-gray-900" : "border-gray-300 text-gray-700"}`}>
              This month so far
            </Link>
          </div>
          <p className="mb-3 text-xs text-gray-500">
            Your fee on the gross rent of rented units, the coordination % on each finished job billed Cost + and paid by the owner, and the after-hours fee on each finished job ticked after-hours. Trades bill the owner directly, so their invoices are shown but not added.
          </p>
          {invoice.buildings.length === 0 ? (
            <p className="text-sm text-gray-600">No managed buildings here yet.</p>
          ) : (
            <div className="space-y-4">
              {invoice.buildings.map((b) => (
                <div key={b.buildingKey ?? b.label}>
                  <p className="text-sm font-semibold text-gray-900">
                    {b.label} <span className="font-normal text-gray-500">({b.rentedUnits} of {b.units} rented)</span>
                  </p>
                  {b.lines.length === 0 ? (
                    <p className="text-sm text-gray-600">Nothing to bill this month.</p>
                  ) : (
                    <table className="mt-1 w-full text-sm">
                      <tbody className="divide-y divide-gray-100">
                        {b.lines.map((l, i) => (
                          <tr key={i}>
                            <td className="py-1.5 pr-3 text-gray-800">
                              {l.label}
                              <span className="block text-xs text-gray-500">{l.basis}</span>
                            </td>
                            <td className="py-1.5 text-right font-medium text-gray-900">{money(l.cents)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {b.tradeCents > 0 && (
                    <p className="mt-1 text-xs text-gray-500">Trade invoices the owner pays directly: {money(b.tradeCents)} (not in this total).</p>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-3">
                <p className="text-base font-semibold text-gray-900">Total to bill: {money(invoice.totalCents)}</p>
                <CopyTextButton value={rotessaAmount(invoice.totalCents)} label="Copy amount for Rotessa" />
              </div>
            </div>
          )}
          {invoice.warnings.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 rounded-lg border border-amber-200 bg-amber-50 py-2 pl-8 pr-3 text-xs text-amber-900">
              {invoice.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionHeading>Owner link</SectionHeading>
          {!ownRow ? (
            <p className="text-sm text-gray-600">Save the rows above first. Then you can make a read-only link for the owner.</p>
          ) : ownerUrl ? (
            <>
              <p className="text-sm text-gray-600">
                Anyone with this link can read these terms and jobs for {scopeLabel}. They cannot change anything.
              </p>
              <p className="mt-2 break-all rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-800">{ownerUrl}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <CopyTextButton value={ownerUrl} label="Copy link" />
                <a href={ownerUrl} target="_blank" rel="noopener" className={SECONDARY_ACTION_CLASS}>
                  Open it
                </a>
              </div>
              <form action={turnOffOwnerLink} className="mt-3">
                <input type="hidden" name="building_key" value={scope ?? ""} />
                <button type="submit" className="text-sm text-red-700 hover:underline">
                  Turn the link off
                </button>
              </form>
            </>
          ) : (
            <form action={makeOwnerLink}>
              <input type="hidden" name="building_key" value={scope ?? ""} />
              <p className="mb-3 text-sm text-gray-600">Make a read-only link you can send to the owner.</p>
              <button type="submit" className={SECONDARY_ACTION_CLASS}>
                Make an owner link
              </button>
            </form>
          )}
        </Card>

        <Card>
          <SectionHeading>What tenants see on their repair link</SectionHeading>
          {!ownRow && !accountRow ? (
            <p className="text-sm text-gray-600">Nothing yet. Tenants see this once you save.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {preview.map((r) => (
                <li key={r.label} className="text-gray-700">
                  <span className="font-medium text-gray-900">{r.label}:</span> {r.who}
                  {r.when ? `, ${r.when.charAt(0).toLowerCase()}${r.when.slice(1)}` : ""}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-gray-500">No costs, fees or who pays are ever shown to tenants.</p>
        </Card>
      </div>
      {c.managed_for_owner && c.emergency_limit_cents !== null && (
        <p className="mt-4 text-xs text-gray-500">
          Emergency limit on file: {money(c.emergency_limit_cents)}.
        </p>
      )}
    </div>
  );
}
