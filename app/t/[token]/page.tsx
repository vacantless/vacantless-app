import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { accessibleBrand, brandGradientCss, DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import { MOVE_IN_CHECKLIST, checklistProgress, receiptYears } from "@/lib/tenant-page";
import { resolveTenantPage } from "@/lib/tenant-page-server";
import { tenantReportPath } from "@/lib/incident-reports";
import { toggleChecklistItem } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

// S878i (PLAN-S878-FABLE-INDISPENSABLE item 4): the tenant's one page. No
// login; the token in the link is the only handle. Rent, receipts, the
// move-in checklist, repairs and the emergency number, for one lease.

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default async function TenantPage(props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const admin = createAdminClient();
  if (!admin) notFound();
  const lease = await resolveTenantPage(admin, token);
  if (!lease) notFound();

  const [{ data: doneRows }, { data: payRows }] = await Promise.all([
    admin.from("tenant_checklist").select("item_key").eq("tenancy_id", lease.id),
    admin.from("rent_payments").select("paid_on").eq("tenancy_id", lease.id).limit(2000),
  ]);
  const done = new Set(((doneRows ?? []) as { item_key: string }[]).map((r) => r.item_key));
  const progress = checklistProgress([...done]);
  const years = receiptYears(((payRows ?? []) as { paid_on: string }[]).map((p) => p.paid_on));
  const brand = accessibleBrand(lease.org.brand_color || DEFAULT_BRAND_COLOR);
  const brandBg = brandGradientCss(lease.org.brand_color, lease.org.brand_color_secondary);
  const callNumber = lease.org.emergency_phone?.trim() || lease.org.public_contact_phone?.trim() || null;

  return (
    <div className="min-h-screen bg-gray-50" style={{ ["--brand-color" as string]: brand, ["--brand-gradient" as string]: brandBg }}>
      <header className="text-white shadow-md" style={{ background: brandBg }}>
        <div className="mx-auto max-w-2xl px-6 py-5">
          {lease.org.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={lease.org.logo_url} alt={lease.org.name} className="h-8" />
          ) : (
            <p className="text-lg font-bold">{lease.org.name}</p>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-6 py-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Your home</h1>
          {lease.address && <p className="mt-1 text-sm text-gray-600">{lease.address}</p>}
          {lease.tenantNames.length > 0 && <p className="text-sm text-gray-500">{lease.tenantNames.join(" & ")}</p>}
        </div>

        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-gray-900">In an emergency</h2>
          {callNumber ? (
            <p className="mt-1 text-sm text-gray-700">
              Call{" "}
              <a href={`tel:${callNumber.replace(/[^\d+]/g, "")}`} className="font-semibold" style={{ color: brand }}>
                {callNumber}
              </a>
              . For fire or danger to life, call 911 first.
            </p>
          ) : (
            <p className="mt-1 text-sm text-gray-700">For fire or danger to life, call 911. Then contact {lease.org.name}.</p>
          )}
          {lease.emergency_info && <p className="mt-2 whitespace-pre-line text-sm text-gray-600">{lease.emergency_info}</p>}
          {lease.report_token && (
            <a
              href={tenantReportPath(lease.report_token)}
              className="mt-3 inline-block rounded-lg px-4 py-2 text-sm font-semibold text-white"
              style={{ background: brandBg }}
            >
              Report a repair
            </a>
          )}
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-gray-900">Rent</h2>
          {lease.rent_cents != null && <p className="mt-1 text-sm text-gray-700">{money(lease.rent_cents)} a month.</p>}
          {years.length > 0 ? (
            <div className="mt-3">
              <p className="text-sm text-gray-600">Rent receipts, for your taxes and the Ontario Trillium Benefit:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {years.map((y) => (
                  <a
                    key={y}
                    href={`/t/${encodeURIComponent(token)}/receipt?year=${y}`}
                    target="_blank"
                    rel="noopener"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    {y} receipt
                  </a>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-1 text-sm text-gray-500">Receipts show here once rent is recorded.</p>
          )}
          {(lease.org.public_contact_email || lease.org.public_contact_phone) && (
            <p className="mt-3 text-xs text-gray-500">
              Questions about rent: {[lease.org.public_contact_email, lease.org.public_contact_phone].filter(Boolean).join(" or ")}.
            </p>
          )}
        </section>

        <section id="checklist" className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-semibold text-gray-900">Moving in</h2>
            <p className="text-sm text-gray-500">
              {progress.done} of {progress.total} done
            </p>
          </div>
          <ul className="mt-3 divide-y divide-gray-100">
            {MOVE_IN_CHECKLIST.map((item) => {
              const isDone = done.has(item.key);
              return (
                <li key={item.key} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className={`text-sm font-medium ${isDone ? "text-gray-400 line-through" : "text-gray-900"}`}>{item.title}</p>
                    <p className="mt-0.5 text-xs text-gray-500">{item.help}</p>
                  </div>
                  <form action={toggleChecklistItem} className="shrink-0">
                    <input type="hidden" name="token" value={token} />
                    <input type="hidden" name="item" value={item.key} />
                    <input type="hidden" name="done" value={isDone ? "0" : "1"} />
                    <button
                      type="submit"
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${isDone ? "border border-gray-300 bg-white text-gray-600" : "text-white"}`}
                      style={isDone ? undefined : { background: brandBg }}
                    >
                      {isDone ? "Undo" : "Done"}
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-gray-500">Your landlord sees what you have ticked.</p>
        </section>

        <p className="text-center text-xs text-gray-400">Keep this link. It is just for your home.</p>
      </main>
    </div>
  );
}
