import Link from "next/link";

// S857c: the search box over the Renters and Rentals lists. A plain GET form
// (no script), so it works the moment the page shows. The other filters ride
// along as hidden fields, so a search keeps the chips you picked. The Phone
// book box (app/dashboard/numbers/phone-search.tsx) set the look.
export function ListSearchBox({
  action,
  q,
  placeholder,
  label,
  keep = {},
}: {
  action: string;
  q: string;
  placeholder: string;
  label: string;
  /** Other ?params to keep on a search (null or empty are left off). */
  keep?: Record<string, string | null | undefined>;
}) {
  return (
    <form action={action} method="get" role="search" className="mb-4 flex gap-2">
      {Object.entries(keep).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
      <input
        type="search"
        name="q"
        defaultValue={q}
        placeholder={placeholder}
        aria-label={label}
        enterKeyHint="search"
        autoComplete="off"
        className="min-w-0 flex-1 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-base"
      />
      <button
        type="submit"
        className="shrink-0 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        Search
      </button>
    </form>
  );
}

/** "No renters match "x"" with a link that clears the search. */
export function NoSearchMatch({
  what,
  q,
  clearHref,
}: {
  what: string;
  q: string;
  clearHref: string;
}) {
  return (
    <p className="mb-8 rounded-2xl border border-dashed border-gray-200 bg-white px-5 py-8 text-sm text-gray-600">
      {`No ${what} match "${q}". `}
      <Link href={clearHref} className="font-medium text-brand hover:underline">
        Clear search
      </Link>
    </p>
  );
}
