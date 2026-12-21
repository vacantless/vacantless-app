import { factChip } from "@/lib/property-facts";
import type { FactRow } from "@/lib/property-facts-server";

// S881m: what Vacantless already knows about this unit, shown where a
// decision is made. Each line says where it came from. Nothing here was typed
// for this screen: it is read from the ad, the equipment list, past repairs,
// the building notes and the lease.
// S881s: lines read by AI that nobody has confirmed are grey, with Keep and
// Not useful buttons when the page passes the two actions.
export function WhatWeKnow({
  facts,
  total,
  title = "What we know about this unit",
  propertyId,
  keep,
  dismiss,
}: {
  facts: FactRow[];
  total: number;
  title?: string;
  propertyId?: string;
  keep?: (formData: FormData) => Promise<void>;
  dismiss?: (formData: FormData) => Promise<void>;
}) {
  if (facts.length === 0) return null;
  return (
    <details id="what-we-know" className="mt-2 rounded-md bg-sky-50 px-3 py-2 text-xs text-gray-800" open={facts.length <= 4}>
      <summary className="cursor-pointer font-semibold text-gray-900">
        {title} ({total})
      </summary>
      <ul className="mt-1.5 space-y-1">
        {facts.map((f) => {
          const proposed = f.readBy === "ai" && !f.confirmedAt;
          return (
            <li key={f.id} className={proposed ? "text-gray-500" : undefined}>
              {f.body} <span className="text-gray-500">{factChip(f)}.</span>
              {proposed && keep && dismiss && propertyId ? (
                <span className="ml-2 inline-flex gap-2">
                  <form action={keep} className="inline">
                    <input type="hidden" name="fact_id" value={f.id} />
                    <input type="hidden" name="property_id" value={propertyId} />
                    <button type="submit" className="font-medium text-brand hover:underline">
                      Keep
                    </button>
                  </form>
                  <form action={dismiss} className="inline">
                    <input type="hidden" name="fact_id" value={f.id} />
                    <input type="hidden" name="property_id" value={propertyId} />
                    <button type="submit" className="font-medium text-gray-600 hover:underline">
                      Not useful
                    </button>
                  </form>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {total > facts.length && <p className="mt-1 text-gray-500">{total - facts.length} more on the rental&rsquo;s page.</p>}
    </details>
  );
}
