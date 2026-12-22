import { factChip } from "@/lib/property-facts";
import type { FactRow } from "@/lib/property-facts-server";
import { correctedLine, factDate, findConflicts, staleFacts } from "@/lib/property-facts-conflicts";

// S881m: what Vacantless already knows about this unit, shown where a
// decision is made. Each line says where it came from. Nothing here was typed
// for this screen: it is read from the ad, the equipment list, past repairs,
// the building notes and the lease.
// S881s: lines read by AI that nobody has confirmed are grey, with Keep and
// Not useful buttons when the page passes the two actions.
// S882e: when two facts about the same thing disagree, both are shown with
// their source and date and one tap keeps one. Fix rewrites any line in the
// landlord's words. What was replaced stays readable under Earlier versions.
export function WhatWeKnow({
  facts,
  total,
  title = "What we know about this unit",
  propertyId,
  keep,
  dismiss,
  add,
  all,
  history,
  resolve,
  fix,
  today,
}: {
  facts: FactRow[];
  total: number;
  title?: string;
  propertyId?: string;
  keep?: (formData: FormData) => Promise<void>;
  dismiss?: (formData: FormData) => Promise<void>;
  /** S881v: shows the "worth remembering" box. */
  add?: (formData: FormData) => Promise<void>;
  /** S882e: every current fact for this rental, so a disagreement outside the top lines still shows. */
  all?: FactRow[];
  /** S882e: facts that were replaced, newest first. */
  history?: FactRow[];
  resolve?: (formData: FormData) => Promise<void>;
  fix?: (formData: FormData) => Promise<void>;
  /** S882e: today in Toronto, YYYY-MM-DD, for the stale check. */
  today?: string;
}) {
  const conflicts = resolve && propertyId ? findConflicts(all ?? facts) : [];
  const staleWhy = new Map((today ? staleFacts(all ?? facts, today) : []).map((s) => [s.fact.id, s.why]));
  const past = history ?? [];
  const fixBox = (f: FactRow) =>
    fix && propertyId ? (
      <details className="ml-2 inline-block align-top">
        <summary className="inline cursor-pointer font-medium text-gray-600 hover:underline">Fix</summary>
        <form action={fix} className="mt-1 flex flex-wrap items-center gap-2">
          <input type="hidden" name="fact_id" value={f.id} />
          <input type="hidden" name="property_id" value={propertyId} />
          <input
            type="text"
            name="body"
            maxLength={300}
            required
            defaultValue={f.body}
            aria-label="The right wording for this fact"
            className="min-w-64 flex-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900"
          />
          <button type="submit" className="rounded-md bg-brand px-2 py-1 text-xs font-semibold text-white">
            Save the fix
          </button>
        </form>
      </details>
    ) : null;
  const disagreeBlock =
    conflicts.length > 0 && resolve && propertyId ? (
      <div className="mt-1.5 space-y-2">
        {conflicts.map((c) => (
          <div key={`${c.a.id}-${c.b.id}`} className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5">
            <p className="font-semibold text-gray-900">These two disagree about the {c.topic}.</p>
            <p className="text-gray-600">Keep the one that is right. The other moves to earlier versions.</p>
            <ul className="mt-1 space-y-1">
              {[c.a, c.b].map((side) => {
                const other = side.id === c.a.id ? c.b : c.a;
                const when = factDate(side);
                return (
                  <li key={side.id}>
                    {side.body}{" "}
                    <span className="text-gray-500">
                      {factChip(side)}
                      {when ? `, ${when}` : ""}.
                    </span>
                    {c.suggestedId === side.id && c.why ? <span className="ml-1 text-gray-700">{c.why}</span> : null}
                    <form action={resolve} className="ml-2 inline">
                      <input type="hidden" name="keep_id" value={side.id} />
                      <input type="hidden" name="drop_id" value={other.id} />
                      <input type="hidden" name="property_id" value={propertyId} />
                      <button type="submit" className="font-medium text-brand hover:underline">
                        Keep this one
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    ) : null;
  const historyBlock =
    past.length > 0 ? (
      <details className="mt-1.5">
        <summary className="cursor-pointer text-gray-600">Earlier versions ({past.length})</summary>
        <ul className="mt-1 space-y-1 text-gray-500">
          {past.map((f) => (
            <li key={f.id}>
              <span className="line-through">{f.body}</span> {correctedLine(f) ?? "Replaced."}
            </li>
          ))}
        </ul>
      </details>
    ) : null;
  const addBox =
    add && propertyId ? (
      <form action={add} className="mt-2 flex flex-wrap items-center gap-2">
        <input type="hidden" name="property_id" value={propertyId} />
        <input
          type="text"
          name="body"
          maxLength={300}
          required
          placeholder="Worth remembering: where the water shut-off is, who to call, what broke before"
          aria-label="Something worth remembering about this rental"
          className="min-w-64 flex-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs"
        />
        <button type="submit" className="rounded-md bg-brand px-2 py-1 text-xs font-semibold text-white">
          Remember this
        </button>
      </form>
    ) : null;
  if (facts.length === 0) {
    if (!addBox && past.length === 0) return null;
    return (
      <div id="what-we-know" className="mt-2 rounded-md bg-sky-50 px-3 py-2 text-xs text-gray-800">
        <p className="font-semibold text-gray-900">{title}</p>
        <p className="mt-1 text-gray-600">Nothing yet. Add the first thing below.</p>
        {historyBlock}
        {addBox}
      </div>
    );
  }
  return (
    <details id="what-we-know" className="mt-2 rounded-md bg-sky-50 px-3 py-2 text-xs text-gray-800" open={facts.length <= 4 || conflicts.length > 0}>
      <summary className="cursor-pointer font-semibold text-gray-900">
        {title} ({total}){conflicts.length > 0 ? `. ${conflicts.length === 1 ? "Two facts disagree" : `${conflicts.length} pairs disagree`}.` : ""}
      </summary>
      {disagreeBlock}
      <ul className="mt-1.5 space-y-1">
        {facts.map((f) => {
          const proposed = f.readBy === "ai" && !f.confirmedAt;
          return (
            <li key={f.id} className={proposed ? "text-gray-500" : undefined}>
              {f.body} <span className="text-gray-500">{factChip(f)}.</span>
              {staleWhy.has(f.id) ? <span className="ml-1 text-amber-700">{staleWhy.get(f.id)}</span> : null}
              {proposed && f.sourceQuote ? <span className="ml-1 italic text-gray-500">It said: &ldquo;{f.sourceQuote}&rdquo;</span> : null}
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
              {f.readBy === "person" && dismiss && propertyId ? (
                <form action={dismiss} className="ml-2 inline">
                  <input type="hidden" name="fact_id" value={f.id} />
                  <input type="hidden" name="property_id" value={propertyId} />
                  <button type="submit" className="font-medium text-gray-600 hover:underline">
                    Remove
                  </button>
                </form>
              ) : null}
              {fixBox(f)}
            </li>
          );
        })}
      </ul>
      {total > facts.length && <p className="mt-1 text-gray-500">{total - facts.length} more on the rental&rsquo;s page.</p>}
      {historyBlock}
      {addBox}
    </details>
  );
}
