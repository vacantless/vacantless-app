// S856b: Toronto Vacant Home Tax on the rental page (Toronto rentals only).
// Shows the year to declare and its due date, what the tenancies in Vacantless
// suggest, the City's two numbers, a link to the City's page and "I declared".
import { createClient } from "@/lib/supabase/server";
import { torontoDateHour } from "@/lib/health-digest";
import { propertyIsToronto } from "@/lib/compliance-calendar";
import { longDate } from "@/lib/keep-fresh";
import { VHT_PAGE_URL, vhtPeriod, vhtSuggestion, type VhtTenancy } from "@/lib/vacant-home-tax";
import { markVhtDeclared, saveVhtNumbers, setVhtOwnerDeclares, undoVhtDeclared } from "./vht-actions";

const RESULT: Record<string, { tone: "good" | "bad"; text: string }> = {
  numbers_saved: { tone: "good", text: "Numbers saved." },
  declared: { tone: "good", text: "Marked as declared. No more reminders for this rental this year." },
  undone: { tone: "good", text: "Marked as not declared." },
  owner_on: { tone: "good", text: "Saved. The owner declares this one, so it is left out of your reminders." },
  owner_off: { tone: "good", text: "Saved. This rental is back in your reminders." },
  error: { tone: "bad", text: "That did not save. Try again." },
  forbidden: { tone: "bad", text: "Only someone who can edit rentals can do this." },
};

type Row = {
  vht_roll_number?: string | null;
  vht_customer_number?: string | null;
  vht_declared_year?: number | null;
  vht_declared_on?: string | null;
  vht_owner_declares?: boolean | null;
};

export async function VacantHomeTaxCard({
  propertyId,
  address,
  result,
}: {
  propertyId: string;
  address: string | null;
  result?: string;
}) {
  if (!propertyIsToronto({ address })) return null;
  const today = torontoDateHour(new Date()).date;
  const period = vhtPeriod(today);
  if (!period) return null;
  const supabase = createClient();
  const [{ data }, { data: tenancies }] = await Promise.all([
    supabase
      .from("properties")
      .select("vht_roll_number, vht_customer_number, vht_declared_year, vht_declared_on, vht_owner_declares")
      .eq("id", propertyId)
      .maybeSingle(),
    supabase.from("tenancies").select("start_date, end_date").eq("property_id", propertyId),
  ]);
  const row = (data ?? {}) as Row;
  const r = result ? RESULT[result] : undefined;
  // S856c: a client's rental whose owner files it: one line and a way back.
  if (row.vht_owner_declares) {
    return (
      <div id="vacant-home-tax" className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
        <p className="text-sm font-semibold text-gray-900">Toronto Vacant Home Tax</p>
        <p className="mt-1 text-xs text-gray-600">The owner declares this rental, so it is left out of your reminders.</p>
        {r && (
          <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${r.tone === "good" ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>
            {r.text}
          </p>
        )}
        <form action={setVhtOwnerDeclares} className="mt-2">
          <input type="hidden" name="property_id" value={propertyId} />
          <input type="hidden" name="on" value="0" />
          <button type="submit" className="text-xs text-gray-600 underline">
            I declare this one
          </button>
        </form>
      </div>
    );
  }
  const declared = (row.vht_declared_year ?? 0) >= period.year;
  const lastYearDone = (row.vht_declared_year ?? 0) >= period.year - 1;
  const suggestion = vhtSuggestion((tenancies ?? []) as VhtTenancy[], period.year);

  let status: string;
  if (declared) {
    status = `Declared for ${period.year}.${row.vht_declared_on ? ` Marked on ${longDate(row.vht_declared_on)}.` : ""}`;
  } else if (period.open) {
    status = `The ${period.year} declaration is due ${longDate(period.due)}. With no declaration, the City treats the home as vacant and bills the tax.`;
  } else {
    status = `${lastYearDone ? `Declared for ${period.year - 1}. ` : ""}The City opens the ${period.year} declaration in early November.`;
  }

  return (
    <div id="vacant-home-tax" className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-sm font-semibold text-gray-900">Toronto Vacant Home Tax</p>
      <p className="mt-1 text-xs text-gray-500">One declaration covers the whole property. Marking it here marks every unit at this address.</p>
      <p className={`mt-1 text-xs ${declared ? "text-green-800" : period.open ? "text-amber-800" : "text-gray-600"}`}>{status}</p>
      {period.open && !declared && (
        <p className="mt-2 text-xs text-gray-700">
          <span className="font-medium">Suggested status:</span> {suggestion.line} This comes from the tenants on file
          in Vacantless. You declare on the City&apos;s site.
        </p>
      )}
      {r && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${r.tone === "good" ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>
          {r.text}
        </p>
      )}
      <form action={saveVhtNumbers} className="mt-3 grid gap-2 sm:grid-cols-2">
        <input type="hidden" name="property_id" value={propertyId} />
        <div>
          <label htmlFor="vht-customer" className="text-xs font-medium text-gray-700">
            Customer number
          </label>
          <input
            id="vht-customer"
            name="customer"
            inputMode="numeric"
            defaultValue={row.vht_customer_number ?? ""}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor="vht-roll" className="text-xs font-medium text-gray-700">
            Assessment roll number
          </label>
          <input
            id="vht-roll"
            name="roll"
            inputMode="numeric"
            defaultValue={row.vht_roll_number ?? ""}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <p className="text-xs text-gray-500 sm:col-span-2">Both are on the property tax bill. Save them once; they are here when you declare.</p>
        <div className="sm:col-span-2">
          <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800">
            Save numbers
          </button>
        </div>
      </form>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <a
          href={VHT_PAGE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white"
        >
          Declare on the City&apos;s site
        </a>
        {period.open && !declared && (
          <form action={markVhtDeclared}>
            <input type="hidden" name="property_id" value={propertyId} />
            <input type="hidden" name="year" value={period.year} />
            <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800">
              I declared {period.year}
            </button>
          </form>
        )}
        <form action={setVhtOwnerDeclares}>
          <input type="hidden" name="property_id" value={propertyId} />
          <input type="hidden" name="on" value="1" />
          <button type="submit" className="text-xs text-gray-600 underline">
            The owner declares this one
          </button>
        </form>
        {declared && (
          <form action={undoVhtDeclared}>
            <input type="hidden" name="property_id" value={propertyId} />
            <input type="hidden" name="year" value={period.year} />
            <button type="submit" className="text-xs text-gray-600 underline">
              Not declared after all
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
