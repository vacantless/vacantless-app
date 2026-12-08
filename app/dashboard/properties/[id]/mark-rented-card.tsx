// S845: one-tap "Mark as rented" on the rental page, with the warning first.
import { createClient } from "@/lib/supabase/server";
import { loadRentedPlan, loadRentedViewings } from "@/lib/mark-rented-server";
import { loadRentedPickOptions } from "@/lib/lease-winner-server";
import { LEASE_PICK_OUTSIDE } from "@/lib/lease-winner";
import { markPropertyRented } from "../actions";

export async function MarkRentedCard({
  propertyId,
  organizationId,
  posts,
  crewMarked,
}: {
  propertyId: string;
  organizationId: string;
  posts: { id: string; portal: string; status: string | null; url: string | null }[];
  /** The crew already tapped a rented stage: open the warning straight away. */
  crewMarked: boolean;
}) {
  const supabase = createClient();
  const [plan, viewings, pick] = await Promise.all([
    loadRentedPlan({ supabase, organizationId, propertyId, posts }),
    loadRentedViewings({ supabase, organizationId, propertyId }),
    loadRentedPickOptions({ client: supabase, organizationId, propertyId, openOnly: true }),
  ]);
  return (
    <details id="mark-rented" open={crewMarked} className="mb-4 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-semibold text-brand">Mark as rented</summary>
      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="font-semibold">Before you press: this takes the rental off the market.</p>
        {plan.length === 0 ? (
          <p className="mt-1">No ads are up, so there is nothing to take down.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {plan.map((l) => (
              <li key={l.postId}>
                <span className="font-medium">{l.site}:</span> <span className={l.byUs ? "text-green-800" : ""}>{l.line}</span>
                {l.signInHref && (
                  <>
                    {" "}
                    <a href={l.signInHref} className="font-semibold text-brand underline">
                      Sign in to {l.site}
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2">Waiting renters get the rented notice, if that message is on.</p>
        <form action={markPropertyRented} className="mt-3">
          <input type="hidden" name="id" value={propertyId} />
          {pick.options.length > 0 && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-white px-3 py-2">
              <label htmlFor={`rented-by-${propertyId}`} className="font-semibold">
                Who rented it?
              </label>
              <p className="text-xs text-amber-800">
                They are marked Rented and do not get the rented notice. Your report then shows which site found your tenant.
              </p>
              <select
                id={`rented-by-${propertyId}`}
                name="rented_by"
                defaultValue={pick.offerPick ?? ""}
                className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
              >
                <option value="">Not sure yet</option>
                {pick.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label} ({o.hint})
                  </option>
                ))}
                <option value={LEASE_PICK_OUTSIDE}>Someone who did not come through Vacantless</option>
              </select>
            </div>
          )}
          {viewings.length > 0 && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-white px-3 py-2">
              <p className="font-semibold">Booked viewings to cancel</p>
              <p className="text-xs text-amber-800">Each ticked renter is emailed that the home is rented. Untick any you want to keep.</p>
              <ul className="mt-1.5 space-y-1">
                {viewings.map((v) => (
                  <li key={v.id}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="cancel_showing" value={v.id} defaultChecked />
                      <span>
                        <span translate="no" className="notranslate font-medium">{v.who}</span>, {v.when}
                        {v.confirmed ? ", confirmed" : ""}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <label className="mt-2 flex items-center gap-2 text-xs">
                <input type="checkbox" name="suggest" value="1" defaultChecked />
                Suggest our open units in that email
              </label>
            </div>
          )}
          <button type="submit" className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
            {plan.length === 0 ? "Yes, mark it rented" : "Yes, mark it rented and take the ads down"}
          </button>
        </form>
      </div>
    </details>
  );
}
