import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { Card, PageHeader, SectionHeading, SECONDARY_ACTION_CLASS, PRIMARY_ACTION_CLASS } from "@/components/ui";
import { Icons } from "@/components/icons";
import { buildBuildingOptions, buildingLabelFor } from "@/lib/building-notices";
import { BUILDING_NOTE_SUGGESTIONS, NOTE_BODY_MAX, NOTE_LABEL_MAX, coverageLine, renewingSoon } from "@/lib/building-book";
import { bookToday, loadBuildingNotes, loadBuyListsByBuilding, loadCoveragePlans } from "@/lib/building-book-server";
import { WORK_ORDER_CATEGORIES, workOrderCategoryLabel } from "@/lib/work-orders";
import {
  addBuildingNote,
  addCoveragePlan,
  removeBuildingNote,
  removeCoveragePlan,
  updateBuildingNote,
} from "./actions";

// S863: the building book (migration 0354). Per building: how it works (shown
// on repair jobs, the trade's job link and the crew link), what to buy before
// a yearly visit, and the service plans and warranties a repair job checks.

export const dynamic = "force-dynamic";

const BASE = "/dashboard/maintenance/building-book";

const MESSAGES: Record<string, { ok: boolean; text: string }> = {
  note_added: { ok: true, text: "Line added. Your trades and crew see it on their links." },
  note_saved: { ok: true, text: "Line saved." },
  note_removed: { ok: true, text: "Line removed." },
  note_missing: { ok: false, text: "Give the line a name and say how it works." },
  plan_added: { ok: true, text: "Plan added. Repair jobs it covers now show it." },
  plan_removed: { ok: true, text: "Plan removed." },
  plan_missing: { ok: false, text: "Add who the plan is with and what it covers." },
  forbidden: { ok: false, text: "Only someone who can manage repairs can change this." },
  failed: { ok: false, text: "That didn't save. Try again." },
};

const inputCls = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";
const labelCls = "block text-xs font-medium text-gray-600";

export default async function BuildingBookPage(props: { searchParams: Promise<{ b?: string; msg?: string }> }) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) return null;
  const supabase = createClient();

  const { data: propData } = await supabase
    .from("properties")
    .select("id, address, building_key")
    .eq("organization_id", org.id)
    .is("archived_at", null);
  const props_ = (propData ?? []) as { id: string; address: string; building_key: string | null }[];
  const buildings = buildBuildingOptions(props_);
  const asked = (searchParams.b ?? "").trim();
  const scope = buildings.find((b) => b.buildingKey === asked)?.buildingKey ?? buildings[0]?.buildingKey ?? null;
  const flash = searchParams.msg ? MESSAGES[searchParams.msg] ?? null : null;
  const today = bookToday((org as any).booking_timezone);

  const [notesBy, plans, buyBy] = await Promise.all([
    loadBuildingNotes(supabase, org.id),
    loadCoveragePlans(supabase, org.id),
    loadBuyListsByBuilding(supabase, org.id, props_),
  ]);
  const notes = scope ? notesBy.get(scope) ?? [] : [];
  const scopePlans = scope
    ? plans.filter((p) => p.building_key == null || p.building_key === scope)
    : plans.filter((p) => p.building_key == null);
  const supplies = scope ? buyBy.get(scope) ?? null : null;
  const soon = renewingSoon(scopePlans, today);
  const chipHref = (key: string) => `${BASE}?b=${encodeURIComponent(key)}`;

  return (
    <div>
      <PageHeader
        eyebrow="Repairs"
        title="Building book"
        subtitle="How each building works, what to buy before a yearly visit, and the service plans that cover repairs. Your trades see the building lines on the job link, your crew on the crew link, and every repair job checks the plans first."
        icon={<Icons.bolt className="h-6 w-6" />}
        action={
          <Link href="/dashboard/maintenance" className={SECONDARY_ACTION_CLASS}>
            Back to Repairs
          </Link>
        }
      />

      {flash && (
        <p className={`mb-4 rounded-md px-3 py-2 text-sm ${flash.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>
          {flash.text}
        </p>
      )}

      {buildings.length === 0 || !scope ? (
        <Card>
          <p className="text-sm text-gray-600">Add a rental first. The building book is kept per building.</p>
        </Card>
      ) : (
        <>
          {buildings.length > 1 && (
            <div className="mb-5 flex flex-wrap gap-2">
              {buildings.map((b) => (
                <Link
                  key={b.buildingKey}
                  href={chipHref(b.buildingKey)}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    b.buildingKey === scope ? "border-gray-900 bg-gray-900 text-white" : "border-gray-300 bg-white text-gray-700"
                  }`}
                >
                  {b.label}
                </Link>
              ))}
            </div>
          )}

          <div id="notes" className="scroll-mt-20">
            <SectionHeading>How {buildingLabelFor(buildings, scope)} works</SectionHeading>
            <Card>
              {notes.length === 0 ? (
                <p className="text-sm text-gray-600">
                  Nothing yet. Start with what a trade or a new tenant always asks: which thermostat runs which unit, where the water shuts off, where the filters are.
                </p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {notes.map((n) => (
                    <li key={n.id} className="py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="min-w-0 text-sm text-gray-800">
                          <span className="font-semibold text-gray-900">{n.label}:</span>{" "}
                          <span className="whitespace-pre-line">{n.body}</span>
                        </p>
                        <div className="flex shrink-0 items-center gap-3">
                          <details>
                            <summary className="cursor-pointer list-none text-sm font-medium text-brand hover:underline [&::-webkit-details-marker]:hidden">
                              Edit
                            </summary>
                            <form action={updateBuildingNote} className="mt-2 grid w-72 gap-2 sm:w-96">
                              <input type="hidden" name="id" value={n.id} />
                              <input type="hidden" name="building_key" value={scope} />
                              <input name="label" defaultValue={n.label} maxLength={NOTE_LABEL_MAX} required className={inputCls} aria-label="Name" />
                              <textarea name="body" defaultValue={n.body} maxLength={NOTE_BODY_MAX} rows={3} required className={inputCls} aria-label="How it works" />
                              <button className={SECONDARY_ACTION_CLASS}>Save</button>
                            </form>
                          </details>
                          <form action={removeBuildingNote}>
                            <input type="hidden" name="id" value={n.id} />
                            <input type="hidden" name="building_key" value={scope} />
                            <button className="text-sm font-medium text-gray-400 hover:text-red-600">Remove</button>
                          </form>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <form action={addBuildingNote} className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-3">
                <input type="hidden" name="building_key" value={scope} />
                <div>
                  <label className={labelCls} htmlFor="bn-label">What</label>
                  <input id="bn-label" name="label" list="bn-suggestions" maxLength={NOTE_LABEL_MAX} required placeholder="Thermostat" className={inputCls} />
                  <datalist id="bn-suggestions">
                    {BUILDING_NOTE_SUGGESTIONS.map((x) => (
                      <option key={x} value={x} />
                    ))}
                  </datalist>
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls} htmlFor="bn-body">How it works</label>
                  <textarea
                    id="bn-body"
                    name="body"
                    rows={2}
                    maxLength={NOTE_BODY_MAX}
                    required
                    placeholder="On the Main floor. It runs the basement furnace, which heats the Lower and Main floor units."
                    className={inputCls}
                  />
                </div>
                <div className="sm:col-span-3">
                  <button className={PRIMARY_ACTION_CLASS} style={{ background: "var(--brand-gradient, var(--brand-color))" }}>
                    Add line
                  </button>
                </div>
              </form>
            </Card>
          </div>

          <div id="buy" className="mt-8 scroll-mt-20">
            <SectionHeading>Buy before the visit</SectionHeading>
            <Card>
              {supplies && supplies.lines.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-sm text-gray-800">
                  {supplies.lines.map((l) => (
                    <li key={`${l.kind}-${l.spec}`}>{l.text}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-gray-600">
                  No list yet. Add the filter size on each furnace and the battery type on each detector (on each rental&apos;s page), and the list adds them up for the whole building.
                </p>
              )}
              {supplies && (supplies.furnacesNoFilter > 0 || supplies.detectorsNoBattery > 0) && (
                <p className="mt-2 text-xs text-gray-500">
                  Still missing:{" "}
                  {[
                    supplies.furnacesNoFilter > 0 ? `${supplies.furnacesNoFilter} furnace${supplies.furnacesNoFilter === 1 ? "" : "s"} with no filter size` : null,
                    supplies.detectorsNoBattery > 0 ? `${supplies.detectorsNoBattery} detector record${supplies.detectorsNoBattery === 1 ? "" : "s"} with no battery type` : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  .
                </p>
              )}
              <p className="mt-2 text-xs text-gray-500">
                This list is added to each yearly visit&apos;s repair job for this building.{" "}
                <Link className="underline" href="/dashboard/maintenance/yearly">Yearly visits</Link>
              </p>
            </Card>
          </div>

          <div id="coverage" className="mt-8 scroll-mt-20">
            <SectionHeading>Service plans and warranties</SectionHeading>
            <Card>
              {scopePlans.length === 0 ? (
                <p className="text-sm text-gray-600">
                  None yet. Add any plan that pays for a repair, like a rented water heater, a furnace protection plan or an appliance warranty. A repair job it covers shows the claim phone before you send a trade.
                </p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {scopePlans.map((p) => {
                    const lapsed = p.renewal_on != null && p.renewal_on < today;
                    return (
                      <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                        <div className="min-w-0 text-sm">
                          <p className={lapsed ? "text-amber-800" : "text-gray-800"}>{coverageLine({ ...p, lapsed })}</p>
                          <p className="mt-0.5 text-xs text-gray-500">
                            {p.building_key == null ? "Every building" : "This building"}
                            {" · "}
                            {(p.categories ?? []).length === 0
                              ? "Any repair"
                              : (p.categories ?? []).map((c) => workOrderCategoryLabel(c)).join(", ")}
                            {p.notes ? ` · ${p.notes}` : ""}
                          </p>
                        </div>
                        <form action={removeCoveragePlan}>
                          <input type="hidden" name="id" value={p.id} />
                          <input type="hidden" name="building_key" value={scope} />
                          <button className="text-sm font-medium text-gray-400 hover:text-red-600">Remove</button>
                        </form>
                      </li>
                    );
                  })}
                </ul>
              )}
              {soon.length > 0 && (
                <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Renewing within 45 days: {soon.map((p) => `${p.provider} on ${p.renewal_on}`).join(", ")}.
                </p>
              )}

              <details className="mt-4 border-t border-gray-100 pt-4">
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">+ Add a plan</summary>
                <form action={addCoveragePlan} className="mt-3 grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="building_key" value={scope} />
                  <div>
                    <label className={labelCls} htmlFor="cp-provider">With</label>
                    <input id="cp-provider" name="provider" maxLength={80} required placeholder="Enercare" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="cp-covers">What it covers</label>
                    <input id="cp-covers" name="covers" maxLength={300} required placeholder="water heater repairs and replacement" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="cp-phone">Claim phone</label>
                    <input id="cp-phone" name="claim_phone" maxLength={40} placeholder="1-855-..." className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="cp-acct">Account or policy number</label>
                    <input id="cp-acct" name="account_number" maxLength={60} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="cp-renew">Renewal date</label>
                    <input id="cp-renew" name="renewal_on" type="date" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="cp-scope">Which buildings</label>
                    <select id="cp-scope" name="plan_scope" defaultValue="this" className={inputCls}>
                      <option value="this">This building</option>
                      <option value="all">Every building</option>
                    </select>
                  </div>
                  <fieldset className="sm:col-span-2">
                    <legend className={labelCls}>Kinds of repair it covers (none ticked = any)</legend>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {WORK_ORDER_CATEGORIES.map((c) => (
                        <label key={c} className="flex items-center gap-1.5 text-sm text-gray-700">
                          <input type="checkbox" name="categories" value={c} />
                          {workOrderCategoryLabel(c)}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="sm:col-span-2">
                    <label className={labelCls} htmlFor="cp-notes">Note (optional)</label>
                    <input id="cp-notes" name="notes" maxLength={500} placeholder="Rented, not owned. Call them before any plumber." className={inputCls} />
                  </div>
                  <div className="sm:col-span-2">
                    <button className={PRIMARY_ACTION_CLASS} style={{ background: "var(--brand-gradient, var(--brand-color))" }}>
                      Add plan
                    </button>
                  </div>
                </form>
              </details>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
