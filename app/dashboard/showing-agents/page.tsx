import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import {
  PageHeader,
  SectionHeading,
  EmptyState,
  PRIMARY_ACTION_CLASS,
  SECONDARY_ACTION_CLASS,
} from "@/components/ui";
import { Icons } from "@/components/icons";
import { RENTAL_SHAPE_LABEL, RENTAL_SHAPE_TYPES, rentalShapeLabels } from "@/lib/showing-agents";
import {
  createShowingAgent,
  updateShowingAgent,
  setShowingAgentArchived,
  setAutoAssign,
} from "./actions";
import { CalendarFeedLink } from "@/components/calendar-feed-link";
import { calendarFeedUrl } from "@/lib/calendar-feed-server";

export const dynamic = "force-dynamic";

// S745b: each agent's private viewings page (/agent/<token>, no login). The
// owner can send it any time, not only when a viewing is assigned.
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com").replace(/\/+$/, "");

type Agent = {
  id: string;
  agent_token: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  tier: string | null;
  service_area: string | null;
  product_types: string[] | null;
  weekly_capacity: number | null;
  note: string | null;
  archived: boolean;
};

const FLASH: Record<string, { tone: "ok" | "err"; text: string }> = {
  saved: { tone: "ok", text: "Showing agent saved." },
  archived: { tone: "ok", text: "Agent archived. They no longer appear in the assignment picker." },
  restored: { tone: "ok", text: "Agent restored." },
  auto_on: { tone: "ok", text: "Auto-assign is on. New online bookings will be routed to the load-balanced agent automatically." },
  auto_off: { tone: "ok", text: "Auto-assign is off. Route each viewing yourself from the Viewings page." },
  name_required: { tone: "err", text: "A name is required." },
  name_too_long: { tone: "err", text: "That name is too long." },
  email_invalid: { tone: "err", text: "That email doesn't look right." },
  capacity_invalid: { tone: "err", text: "Weekly capacity must be a whole number, 0 or more." },
  forbidden: { tone: "err", text: "You don't have permission to manage showing agents." },
  missing: { tone: "err", text: "That agent could not be found." },
};

const FIELD =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";
const LABEL = "block text-xs font-medium text-gray-600 mb-1";

export default async function ShowingAgentsPage(
  props: {
    searchParams: Promise<{ agent?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  await requireCapability("manage_settings", "/dashboard/showings?forbidden=1");
  const supabase = createClient();
  const org = await getCurrentOrg();
  if (!org) return null;
  const { data } = await supabase
    .from("showing_agents")
    .select(
      "id, agent_token, name, email, phone, tier, service_area, product_types, weekly_capacity, note, archived",
    )
    .eq("organization_id", org.id)
    .order("name", { ascending: true });
  const agents = (data ?? []) as Agent[];
  const active = agents.filter((a) => !a.archived);
  const archived = agents.filter((a) => a.archived);
  const autoAssign = org.auto_assign_agents ?? false;

  const flash = searchParams.agent ? FLASH[searchParams.agent] : null;

  return (
    <div>
      <PageHeader
        icon={<Icons.users />}
        title="Showing agents"
        subtitle="Your team of showing agents. Add the people who run viewings for you, then assign each viewing to one from the Viewings page. Assigning emails them the renter, property, and time so they can coordinate it."
      />

      {flash && (
        <div
          className={`mb-6 rounded-lg border px-4 py-3 text-sm ${
            flash.tone === "ok"
              ? "border-green-200 bg-green-50 text-green-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {flash.text}
        </div>
      )}

      {/* Auto-assign toggle (S443) — route new online bookings automatically */}
      <div className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <SectionHeading>Automatic assignment</SectionHeading>
        <form action={setAutoAssign} className="mt-3">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              name="auto_assign_agents"
              defaultChecked={autoAssign}
              className="mt-0.5 rounded border-gray-300 text-brand focus:ring-brand"
            />
            <span className="text-sm text-gray-700">
              <span className="font-medium text-gray-900">
                Automatically assign new viewings to a showing agent
              </span>
              <br />
              When a renter books a viewing online, route it to the agent with the
              most room this week and email them the renter, property, and time. If
              every agent is at their weekly capacity (or you have no agents yet), the
              viewing stays unassigned so you can route it yourself.
            </span>
          </label>
          <button type="submit" className={`${PRIMARY_ACTION_CLASS} mt-4 bg-brand`}>
            Save
          </button>
        </form>
      </div>

      {/* Add an agent */}
      <div className="mb-8 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <SectionHeading>Add a showing agent</SectionHeading>
        <AgentFields action={createShowingAgent} submitLabel="Add agent" />
      </div>

      {/* Active roster */}
      <div className="mb-8">
        <SectionHeading>Your agents ({active.length})</SectionHeading>
        {active.length === 0 ? (
          <EmptyState
            icon={<Icons.users className="h-5 w-5" />}
            title="No showing agents yet"
            description="Add your first showing agent above. Once you have agents, you can route each viewing to the right person from the Viewings page."
          />
        ) : (
          <ul className="space-y-3">
            {active.map((a) => (
              <li
                key={a.id}
                className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">
                      {a.name}
                    </p>
                    <CalendarFeedLink
                      url={calendarFeedUrl({ kind: "agent", orgId: org.id, agentId: a.id })}
                      label="Calendar link for this agent"
                    />
                    {a.agent_token ? (
                      <p className="mt-1 text-xs text-gray-500">
                        Their viewings page, no sign-in needed:{" "}
                        <a
                          href={`${APP_URL}/agent/${a.agent_token}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all font-medium text-brand underline"
                        >
                          {`${APP_URL}/agent/${a.agent_token}`}
                        </a>
                      </p>
                    ) : null}
                    <p className="mt-0.5 text-xs text-gray-500">
                      {[
                        a.email,
                        a.phone,
                        a.weekly_capacity != null
                          ? `${a.weekly_capacity}/week`
                          : null,
                        rentalShapeLabels(a.product_types),
                      ]
                        .filter(Boolean)
                        .join(" · ") || "No contact details yet"}
                    </p>
                    {a.note ? (
                      <p className="mt-1 text-xs text-gray-500">{a.note}</p>
                    ) : null}
                  </div>
                  <form action={setShowingAgentArchived}>
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="archived" value="true" />
                    <button type="submit" className={SECONDARY_ACTION_CLASS}>
                      Archive
                    </button>
                  </form>
                </div>
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-medium text-brand">
                    Edit
                  </summary>
                  <div className="mt-3 border-t border-gray-100 pt-3">
                    <AgentFields
                      action={updateShowingAgent}
                      submitLabel="Save changes"
                      agent={a}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Archived */}
      {archived.length > 0 && (
        <div className="mb-8">
          <SectionHeading>Archived ({archived.length})</SectionHeading>
          <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
            {archived.map((a) => (
              <li
                key={a.id}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <span className="text-sm text-gray-500">{a.name}</span>
                <form action={setShowingAgentArchived}>
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="archived" value="false" />
                  <button
                    type="submit"
                    className="text-xs font-medium text-brand hover:underline"
                  >
                    Restore
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Shared field set for create + edit. On edit, `agent` prefills the inputs and a
// hidden id is posted.
function AgentFields({
  action,
  submitLabel,
  agent,
}: {
  action: (formData: FormData) => void;
  submitLabel: string;
  agent?: Agent;
}) {
  const selected = new Set(agent?.product_types ?? []);
  return (
    <form action={action} className="mt-3 space-y-3">
      {agent ? <input type="hidden" name="id" value={agent.id} /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={LABEL}>Name *</label>
          <input name="name" required defaultValue={agent?.name ?? ""} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Email</label>
          <input
            name="email"
            type="email"
            defaultValue={agent?.email ?? ""}
            className={FIELD}
            placeholder="Where their assignment emails go"
          />
        </div>
        <div>
          <label className={LABEL}>Phone</label>
          <input name="phone" defaultValue={agent?.phone ?? ""} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Weekly capacity</label>
          <input
            name="weekly_capacity"
            type="number"
            min={0}
            step={1}
            defaultValue={agent?.weekly_capacity ?? ""}
            className={FIELD}
            placeholder="Max viewings a week (optional)"
          />
          <p className="mt-1 text-xs text-gray-500">Once full, automatic assignment skips them.</p>
        </div>
      </div>
      <div>
        <label className={LABEL}>Handles</label>
        <p className="mb-1.5 text-xs text-gray-500">
          Automatic assignment sends them only these kinds of rentals. Leave all unticked for every rental.
        </p>
        <div className="flex flex-wrap gap-3">
          {RENTAL_SHAPE_TYPES.map((p) => (
            <label key={p} className="inline-flex items-center gap-1.5 text-sm text-gray-700">
              <input
                type="checkbox"
                name="product_types"
                value={p}
                defaultChecked={selected.has(p)}
                className="rounded border-gray-300 text-brand focus:ring-brand"
              />
              {RENTAL_SHAPE_LABEL[p]}
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className={LABEL}>Note</label>
        <input name="note" defaultValue={agent?.note ?? ""} className={FIELD} />
      </div>
      <button type="submit" className={`${PRIMARY_ACTION_CLASS} bg-brand`}>
        {submitLabel}
      </button>
    </form>
  );
}
