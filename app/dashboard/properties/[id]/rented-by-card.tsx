// S873: a rental already marked rented, with no renter marked Leased: ask who
// rented it, so the report can say which site found the tenant.
import { createClient } from "@/lib/supabase/server";
import { loadRentedPickOptions } from "@/lib/lease-winner-server";
import { setPropertyRentedBy } from "../actions";

export async function RentedByCard({ propertyId, organizationId }: { propertyId: string; organizationId: string }) {
  const supabase = createClient();
  const pick = await loadRentedPickOptions({ client: supabase, organizationId, propertyId });
  if (pick.hasLeased || pick.options.length === 0) return null;
  const inputId = `rented-by-after-${propertyId}`;
  return (
    <details id="rented-by" className="mb-4 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-semibold text-brand">Who rented it?</summary>
      <form action={setPropertyRentedBy} className="mt-3 text-sm">
        <input type="hidden" name="id" value={propertyId} />
        <label htmlFor={inputId} className="text-gray-700">
          Pick the renter who signed the lease. They are marked Rented and your report shows which site found them. Nobody is emailed.
        </label>
        <select id={inputId} name="rented_by" required defaultValue="" className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5">
          <option value="" disabled>
            Pick a renter
          </option>
          {pick.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label} ({o.hint})
            </option>
          ))}
        </select>
        <button type="submit" className="mt-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
          Save
        </button>
      </form>
    </details>
  );
}
