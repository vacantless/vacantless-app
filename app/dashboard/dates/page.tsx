import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { longDate } from "@/lib/keep-fresh";
import { loadGuidelineLookup } from "@/lib/guideline-server";
import { buildClock, CLOCK_GAP_WORDS } from "@/lib/ontario-clock";
import { loadClockTenancies } from "@/lib/ontario-clock-server";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { Icons } from "@/components/icons";

export const dynamic = "force-dynamic";

// S878h: the Ontario clock (lib/ontario-clock). Every legal date for every
// active lease in the next 120 days, late ones first, and what is missing.
// Reads through the signed-in session (RLS); writes nothing.

function whenWords(days: number, late: boolean): string {
  if (late && days <= 0) return "Now";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

export default async function DatesPage() {
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const [tenancies, guideline] = await Promise.all([loadClockTenancies(supabase, org.id), loadGuidelineLookup(supabase)]);
  const byId = new Map(tenancies.map((t) => [t.id, t]));
  const clock = buildClock(tenancies, today, guideline);
  const gapsByTenancy = new Map<string, string[]>();
  for (const g of clock.gaps) gapsByTenancy.set(g.tenancyId, [...(gapsByTenancy.get(g.tenancyId) ?? []), CLOCK_GAP_WORDS[g.gap]]);
  const label = (id: string) => {
    const t = byId.get(id);
    return [t?.address, t?.tenantNames.join(" & ")].filter(Boolean).join(" · ") || "Lease";
  };

  return (
    <div>
      <PageHeader
        icon={<Icons.calendar />}
        eyebrow="Leases and tenants"
        title="Dates"
        subtitle="Ontario dates for your leases, 120 days ahead. N1s, rent increases, deposit interest, lease terms and tenant insurance."
      />

      {tenancies.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            icon={<Icons.calendar />}
            title="No active leases yet"
            description="Add a tenant, or paste your rent roll, and their dates show up here."
            cta={{ href: "/dashboard/properties/import", label: "Paste your rent roll" }}
          />
        </div>
      ) : (
        <>
          <Card className="mt-6">
            {clock.dates.length === 0 ? (
              <p className="text-sm text-gray-600">All clear for the next 120 days.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {clock.dates.map((d) => (
                  <li key={`${d.tenancyId}-${d.kind}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className={`text-sm font-semibold ${d.late ? "text-red-700" : "text-gray-900"}`}>{d.title}</p>
                      <p className="mt-0.5 text-sm text-gray-600">
                        <Link href={`/dashboard/tenancies/${d.tenancyId}`} className="hover:underline">
                          {label(d.tenancyId)}
                        </Link>
                      </p>
                      <p className="mt-0.5 text-xs text-gray-500">{d.detail}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={`text-sm font-medium ${d.late ? "text-red-700" : "text-gray-900"}`}>{whenWords(d.days, d.late)}</p>
                      <p className="text-xs text-gray-500">{longDate(d.date)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {gapsByTenancy.size > 0 && (
            <Card className="mt-4 bg-gray-50">
              <h2 className="font-semibold text-gray-900">Fill these in so the dates are right</h2>
              <ul className="mt-2 space-y-1.5">
                {[...gapsByTenancy.entries()].map(([id, words]) => (
                  <li key={id} className="text-sm text-gray-700">
                    <Link href={`/dashboard/tenancies/${id}`} className="font-medium text-brand hover:underline">
                      {label(id)}
                    </Link>
                    : {words.join(", ")}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-gray-500">
                Several at once? <Link href="/dashboard/properties/import" className="text-brand hover:underline">Paste your rent roll</Link>; it fills blanks only.
              </p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
