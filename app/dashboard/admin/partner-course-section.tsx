import type { SupabaseClient } from "@supabase/supabase-js";
import { LESSONS } from "@/lib/partner-course";
import { loadPartnerProgress } from "@/lib/partner-course-server";

// S853: everyone who has opened the partner course, and where they are.
export async function PartnerCourseSection({ admin }: { admin: SupabaseClient | null }) {
  if (!admin) return null;
  let rows: Awaited<ReturnType<typeof loadPartnerProgress>> = [];
  let error: string | null = null;
  try {
    rows = await loadPartnerProgress(admin);
  } catch (e) {
    error = (e as Error).message;
  }
  const day = (s: string | null) =>
    s ? new Date(s).toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric" }) : "";
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-700">Partner course</h2>
      <p className="text-xs text-slate-500">
        Lessons done, test tries and best score, pass and signature. Pass plus signature turns on the sales partner switch.
      </p>
      {error && <p className="text-xs text-red-700">Could not read the course: {error}</p>}
      {!error && rows.length === 0 && <p className="text-xs text-slate-500">Nobody has opened the course yet.</p>}
      {rows.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="py-1 font-medium">Person</th>
              <th className="py-1 text-right font-medium">Lessons</th>
              <th className="py-1 text-right font-medium">Tries</th>
              <th className="py-1 text-right font-medium">Best</th>
              <th className="py-1 text-right font-medium">Passed</th>
              <th className="py-1 text-right font-medium">Signed</th>
              <th className="py-1 text-right font-medium">Partner</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.user_id} className="border-t border-slate-100">
                <td className="py-1">
                  {r.email ?? r.user_id}
                  {r.org_name ? <span className="text-xs text-slate-400"> ({r.org_name})</span> : null}
                </td>
                <td className="py-1 text-right">
                  {r.lessons_done} of {LESSONS.length}
                </td>
                <td className="py-1 text-right">{r.tries}</td>
                <td className="py-1 text-right">{r.best_score === null ? "" : `${r.best_score}%`}</td>
                <td className="py-1 text-right">{day(r.passed_at)}</td>
                <td className="py-1 text-right">{day(r.signed_at)}</td>
                <td className="py-1 text-right">{r.is_partner ? "On" : "Off"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
