import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { accessibleBrand, brandGradientCss, DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import {
  JOB_LABELS,
  EMERGENCY_JOBS,
  billingLabel,
  costPlusExample,
  coverageFromRow,
  ownerTermsLines,
  payerLabel,
} from "@/lib/repair-coverage";

// S852: the owner's read-only "Who handles what" (migration 0337). The token is
// the only handle; get_repair_coverage_owner re-derives everything from it.
// Nothing here writes.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Who handles what",
  robots: { index: false, follow: false },
};

type Ctx = {
  org_name: string;
  brand_color: string | null;
  brand_color_secondary: string | null;
  logo_url: string | null;
  building_key: string | null;
  building_address: string | null;
  updated_at: string | null;
} & Record<string, unknown>;

function buildingLine(address: string | null): string {
  if (!address) return "all rentals";
  return address.split(",")[0]?.replace(/\s*(unit|suite|apt\.?|#)\s*\S+$/i, "").trim() || address;
}

export default async function OwnerCoveragePage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const supabase = createClient();
  const { data } = await supabase.rpc("get_repair_coverage_owner", { p_token: params.token });
  if (!data) notFound();
  const ctx = data as Ctx;
  const c = coverageFromRow(ctx);
  const brand = accessibleBrand(ctx.brand_color || DEFAULT_BRAND_COLOR);
  const brandBg = brandGradientCss(ctx.brand_color, ctx.brand_color_secondary);
  const where = ctx.building_key ? buildingLine(ctx.building_address) : "all rentals";
  const terms = ownerTermsLines(c);
  const updated = ctx.updated_at
    ? new Date(ctx.updated_at).toLocaleDateString("en-CA", {
        timeZone: "America/Toronto",
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

  return (
    <div
      className="min-h-screen bg-gray-50"
      style={{ ["--brand-color" as string]: brand, ["--brand-gradient" as string]: brandBg }}
    >
      <header className="relative text-white shadow-md" style={{ background: brandBg }}>
        <div className="mx-auto max-w-4xl px-6 py-5">
          {ctx.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ctx.logo_url} alt={ctx.org_name} className="h-8" />
          ) : (
            <p className="text-lg font-bold">{ctx.org_name}</p>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-10">
        <h1 className="text-2xl font-bold text-gray-900">Who handles what</h1>
        <p className="mt-1 text-sm text-gray-600">
          Repairs and emergencies at <span className="font-medium text-gray-800">{where}</span>
          {c.managed_for_owner && c.owner_name ? `, managed for ${c.owner_name}` : ""}, by {ctx.org_name}.
          {updated ? ` Last changed ${updated}.` : ""}
        </p>

        {terms.length > 0 && (
          <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">Terms</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-800">
              {terms.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-gray-500">{costPlusExample(c.coordination_pct)}</p>
          </section>
        )}

        <section className="mt-6 overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 py-3">Job</th>
                <th className="px-4 py-3">Who goes</th>
                <th className="px-4 py-3">Who pays</th>
                <th className="px-4 py-3">How billed</th>
                <th className="px-4 py-3">How fast</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {c.jobs.map((j) => (
                <tr key={j.job} className="align-top">
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-900">{JOB_LABELS[j.job]}</p>
                    {EMERGENCY_JOBS.has(j.job) && <p className="text-xs font-medium text-red-700">Emergency</p>}
                    {j.note && <p className="mt-1 text-xs text-gray-500">{j.note}</p>}
                  </td>
                  <td className="px-4 py-3 text-gray-800">{j.who === "You" ? ctx.org_name : j.who}</td>
                  <td className="px-4 py-3 text-gray-800">{payerLabel(j.payer, c.managed_for_owner, c.owner_name)}</td>
                  <td className="px-4 py-3 text-gray-800">{billingLabel(j.billing, c)}</td>
                  <td className="px-4 py-3 text-gray-800">{j.response}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <p className="mt-6 text-xs text-gray-500">
          Read only. Shared by {ctx.org_name} through Vacantless. Questions go to {ctx.org_name}.
        </p>
      </main>
    </div>
  );
}
