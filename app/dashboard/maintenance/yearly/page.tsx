import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { Card, PageHeader, SectionHeading, SECONDARY_ACTION_CLASS, PRIMARY_ACTION_CLASS } from "@/components/ui";
import { Icons } from "@/components/icons";
import { buildBuildingOptions, buildingLabelFor } from "@/lib/building-notices";
import { MONTH_NAMES, SERVICE_VISIT_SUGGESTIONS, isVisitJobDue } from "@/lib/service-visits";
import { localDateString } from "@/lib/leasing-snapshot";
import { loadBuyListsByBuilding } from "@/lib/building-book-server";
import { addServiceVisit, removeServiceVisit, setServiceVisitActive } from "./actions";
import { requestNow } from "@/lib/request-time";

// S859e: yearly service visits per building (migration 0350). About a month
// before each visit, we open the repair job for the trade and email you.

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, { ok: boolean; text: string }> = {
  added: { ok: true, text: "Visit added. We open the job about a month before it is due." },
  on: { ok: true, text: "Visit is on again." },
  paused: { ok: true, text: "Visit is paused. No job opens until you turn it back on." },
  removed: { ok: true, text: "Visit removed." },
  missing: { ok: false, text: "Pick a building, a name and a month." },
  forbidden: { ok: false, text: "Only someone who can manage repairs can change this." },
  failed: { ok: false, text: "That didn't save. Try again." },
};

const CATEGORY_LABELS: Record<string, string> = {
  hvac: "Heating and cooling",
  plumbing: "Plumbing",
  electrical: "Electrical",
  general: "General",
};

type VisitRow = {
  id: string;
  building_key: string;
  label: string;
  category: string;
  trade_contact_id: string | null;
  due_month: number;
  notes: string | null;
  active: boolean;
  last_created_on: string | null;
  last_work_order_id: string | null;
};

const inputCls = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";
const labelCls = "block text-xs font-medium text-gray-600";

export default async function YearlyVisitsPage(props: { searchParams: Promise<{ msg?: string }> }) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) return null;
  const supabase = createClient();

  const [{ data: propData }, { data: tradeData }, { data: visitData }] = await Promise.all([
    supabase.from("properties").select("id, address, building_key").eq("organization_id", org.id),
    supabase
      .from("trade_contacts")
      .select("id, name, trade_type")
      .eq("organization_id", org.id)
      .eq("archived", false)
      .order("name"),
    supabase
      .from("service_visits")
      .select(
        "id, building_key, label, category, trade_contact_id, due_month, notes, active, last_created_on, last_work_order_id",
      )
      .eq("organization_id", org.id)
      .order("due_month"),
  ]);
  const buildings = buildBuildingOptions(
    (propData ?? []) as { id: string; address: string; building_key: string | null }[],
  );
  const trades = (tradeData ?? []) as { id: string; name: string; trade_type: string | null }[];
  const tradeName = new Map(trades.map((t) => [t.id, t.name]));
  const visits = (visitData ?? []) as VisitRow[];
  // S863: the buy-before-the-visit list per building (detector batteries, furnace filters).
  const buyBy = await loadBuyListsByBuilding(
    supabase,
    org.id,
    (propData ?? []) as { id: string; building_key: string | null }[],
  );
  const today = localDateString(requestNow(), (org as any).booking_timezone || "America/Toronto");
  const flash = searchParams.msg ? MESSAGES[searchParams.msg] : null;

  return (
    <div>
      <PageHeader
        eyebrow="Repairs"
        title="Yearly visits"
        subtitle="The visits a building needs every year, like a furnace service in the fall and an A/C check in the spring. About a month before each one, we open the repair job for your trade and email you. You send it to the trade, they pick a date, and you send the tenants the notice from the job."
        icon={<Icons.bolt className="h-6 w-6" />}
        action={
          <Link href="/dashboard/maintenance" className={SECONDARY_ACTION_CLASS}>
            Back to Repairs
          </Link>
        }
      />

      {flash && (
        <p
          className={`mb-4 rounded-md px-3 py-2 text-sm ${flash.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}
        >
          {flash.text}
        </p>
      )}

      <SectionHeading>Your visits</SectionHeading>
      {visits.length === 0 ? (
        <Card>
          <p className="text-sm text-gray-600">No yearly visits yet. Add one below.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {visits.map((v) => {
            const status = isVisitJobDue({
              today,
              dueMonth: v.due_month,
              lastCreatedOn: v.last_created_on,
              active: v.active,
            });
            return (
              <Card key={v.id}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-gray-900">
                      {v.label} <span className="font-normal text-gray-500">every {MONTH_NAMES[v.due_month - 1]}</span>
                    </h3>
                    <p className="text-sm text-gray-600">
                      {buildingLabelFor(buildings, v.building_key)}
                      {" · "}
                      {v.trade_contact_id ? tradeName.get(v.trade_contact_id) ?? "Trade removed" : "No trade picked"}
                    </p>
                    {!v.active && <p className="mt-1 text-sm text-amber-700">Paused.</p>}
                    {v.active && status.due && (
                      <p className="mt-1 text-sm text-gray-600">The job opens within the hour.</p>
                    )}
                    {v.last_created_on && (
                      <p className="mt-1 text-sm text-gray-600">
                        Last job opened {v.last_created_on}.
                        {v.last_work_order_id && (
                          <>
                            {" "}
                            <Link className="underline" href={`/dashboard/maintenance?status=all#wo-${v.last_work_order_id}`}>
                              Open it
                            </Link>
                          </>
                        )}
                      </p>
                    )}
                    {v.notes && <p className="mt-1 whitespace-pre-line text-sm text-gray-500">{v.notes}</p>}
                    {(() => {
                      const lines = buyBy.get(v.building_key)?.lines ?? [];
                      return lines.length > 0 ? (
                        <div className="mt-2 rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700">
                          <p className="font-medium text-gray-800">Buy before the visit</p>
                          <ul className="mt-1 list-disc pl-5">
                            {lines.map((l) => (
                              <li key={`${l.kind}-${l.spec}`}>{l.text}</li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-gray-500">
                          No buy list yet: add filter sizes and battery types to the rentals in this building.{" "}
                          <Link className="underline" href={`/dashboard/maintenance/building-book?b=${encodeURIComponent(v.building_key)}#buy`}>
                            Building book
                          </Link>
                        </p>
                      );
                    })()}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <form action={setServiceVisitActive}>
                      <input type="hidden" name="id" value={v.id} />
                      <input type="hidden" name="active" value={v.active ? "no" : "yes"} />
                      <button className={SECONDARY_ACTION_CLASS}>{v.active ? "Pause" : "Turn on"}</button>
                    </form>
                    <form action={removeServiceVisit}>
                      <input type="hidden" name="id" value={v.id} />
                      <button className={SECONDARY_ACTION_CLASS}>Remove</button>
                    </form>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-8">
        <SectionHeading>Add a visit</SectionHeading>
        {buildings.length === 0 ? (
          <Card>
            <p className="text-sm text-gray-600">Add a rental first. Visits are set per building.</p>
          </Card>
        ) : (
          <Card>
            <form action={addServiceVisit} className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="sv-building">Building</label>
                <select id="sv-building" name="building_key" className={inputCls} required defaultValue="">
                  <option value="" disabled>Choose a building</option>
                  {buildings.map((b) => (
                    <option key={b.buildingKey} value={b.buildingKey}>{b.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="sv-label">What it is</label>
                <input
                  id="sv-label"
                  name="label"
                  list="sv-suggestions"
                  maxLength={80}
                  required
                  placeholder="Furnace service"
                  className={inputCls}
                />
                <datalist id="sv-suggestions">
                  {SERVICE_VISIT_SUGGESTIONS.map((x) => (
                    <option key={x.label} value={x.label} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className={labelCls} htmlFor="sv-month">Month it is due</label>
                <select id="sv-month" name="due_month" className={inputCls} required defaultValue="10">
                  {MONTH_NAMES.map((m, i) => (
                    <option key={m} value={i + 1}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="sv-trade">Trade</label>
                <select id="sv-trade" name="trade_contact_id" className={inputCls} defaultValue="">
                  <option value="">No trade yet</option>
                  {trades.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.trade_type ? ` (${t.trade_type})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="sv-category">Kind of job</label>
                <select id="sv-category" name="category" className={inputCls} defaultValue="hvac">
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls} htmlFor="sv-notes">Note for the trade (optional)</label>
                <textarea id="sv-notes" name="notes" rows={2} maxLength={1000} className={inputCls} />
              </div>
              <div className="sm:col-span-2">
                <button className={PRIMARY_ACTION_CLASS} style={{ background: "var(--brand-gradient, var(--brand-color))" }}>
                  Add visit
                </button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
