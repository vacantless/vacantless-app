// S879e (Fable plan item 7): "This vacancy so far" on the rental page. One line
// from the rental's own renters, viewings, outcomes and ad spend since it came
// up for rent, and the same by site (lib/vacancy-result-server.ts).
import Link from "next/link";
import { dollarsShort } from "@/lib/vacancy-result";
import { loadVacancyResult } from "@/lib/vacancy-result-server";

export async function VacancyResultCard({
  propertyId,
  status,
  availableSince,
  organizationId,
}: {
  propertyId: string;
  status: string | null;
  availableSince: string | null;
  organizationId: string;
}) {
  const data = await loadVacancyResult({ propertyId, organizationId, status, availableSince });
  if (!data) return null;
  const r = data.result;

  return (
    <section id="vacancy-result" className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <h3 className="text-sm font-semibold text-gray-900">{data.leased ? "How this vacancy went" : "This vacancy so far"}</h3>
      <p className="mt-2 text-sm text-gray-700">{r.line}</p>
      {r.bySite.length > 0 && (
        <table className="mt-3 w-full text-left text-xs text-gray-600">
          <thead>
            <tr className="text-gray-500">
              <th className="py-1 font-medium">Site</th>
              <th className="py-1 text-right font-medium">Renters</th>
              <th className="py-1 text-right font-medium">Spent</th>
            </tr>
          </thead>
          <tbody>
            {r.bySite.map((s) => (
              <tr key={s.site} className="border-t border-gray-100">
                <td className="py-1">{s.site}</td>
                <td className="py-1 text-right">{s.renters}</td>
                <td className="py-1 text-right">{s.spentCents > 0 ? dollarsShort(s.spentCents) : "Free"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.gap && (
        <p className="mt-3 text-xs text-amber-800">
          {r.gap}{" "}
          {!data.textOn && (
            <Link href="/dashboard/automations/every-message#outcome_text_enabled" className="font-medium underline">
              Turn on the text
            </Link>
          )}
        </p>
      )}
    </section>
  );
}
