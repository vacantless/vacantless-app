import { redirect } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { Icons } from "@/components/icons";
import { getCurrentOrg } from "@/lib/org";
import { currentUserCan } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLeadNotifyEmailsPreferMemberFallback } from "@/lib/leads-notify";
import {
  activeNotificationEvents,
  notificationFamilyLabel,
  type NotificationEvent,
  type NotificationLane,
  type NotificationSettingRow,
} from "@/lib/notifications";
import {
  complianceApplicabilityForEventKey,
  complianceItemEligibleForProperties,
  summarizeReminderLog,
  type ComplianceCalendarProperty,
  type ComplianceReminderLogRow,
  type ReminderLogSummary,
} from "@/lib/compliance-calendar";
import { AccentColorField } from "@/components/accent-color-field";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import { saveNotificationSetting, saveNotificationLane } from "./actions";
import { eventIsOn } from "@/lib/message-catalog";

// The operator lanes (S554), in display order. Each label names WHO handles that
// kind of alert; the helper copy on the card explains how the fallback works.
const LANES: { lane: NotificationLane; label: string; hint: string }[] = [
  {
    lane: "showing",
    label: "Renters and viewings",
    hint: "New renters, booked and cancelled viewings, viewing times, and the daily summary.",
  },
  {
    lane: "listing",
    label: "Ads and posting",
    hint: "Your ads on rental sites. Ads about to expire, and ads to take down.",
  },
  {
    lane: "owner",
    label: "Owner reminders",
    hint: "Rent increases, detectors and equipment to replace, inspections, and other yearly jobs.",
  },
];
const LANE_LABEL: Record<NotificationLane, string> = {
  showing: "Renters and viewings",
  listing: "Ads and posting",
  owner: "Owner reminders",
};

// Global fallback when an event has no code default accent and the org has no
// brand color set — keeps the color picker seeded with a valid hex.
const DEFAULT_ACCENT = "#0f172a";

// Automations & Templates (Slice 6 substrate, S327). The operator surface to
// turn each transition notification on/off, edit its copy, and set extra
// recipients. Some operators work entirely in the portal (toggle the email off);
// others (e.g. Aaliyah) work FROM their inbox, so the operator-facing emails
// carry a deep link back into the dashboard. Defaults are baked into the code —
// a blank field here means "use the default", so an empty config still sends the
// right email to the right people.

export const dynamic = "force-dynamic";

// The TRUE inquiry/viewing operator events - a new inquiry, the post-showing
// outcome nudge, and the daily leads/showings digest. These are the only leasing
// operator events whose empty-recipients fallback should read "members who manage
// inquiries". The rest of the `leasing` family that reaches an operator is
// landlord/compliance/asset reminders (rent increase, detector / equipment EOL,
// appliance warranty, inspections, ...) which do NOT route through
// inquiry managers - those take the neutral "manage this account" hint.
const INQUIRY_OPERATOR_EVENTS = new Set<string>([
  "leasing.new_lead",
  "leasing.showing_outcome_nudge",
  "leasing.daily_snapshot",
]);

// Hint under the recipients field. For operator events the default-recipient
// wording is EVENT-aware, not just family-aware: dispatch (maintenance) events say
// "manage maintenance"; genuine inquiry/viewing events say "manage inquiries"; every
// other leasing operator event (compliance/asset/landlord reminders) uses a neutral
// team hint so it never implies compliance reminders route to inquiry managers.
// trade/tenant hints are audience-only and unchanged.
function audienceHint(event: NotificationEvent): string {
  switch (event.audience) {
    case "operator":
      if (event.family === "dispatch") {
        return "Goes to your team. If you leave recipients empty, it goes to members who manage maintenance.";
      }
      // S554: a leasing operator event with a lane falls back to that lane's
      // recipients (set once at the top) before the capability-member default.
      if (event.lane) {
        const memberHint = INQUIRY_OPERATOR_EVENTS.has(event.key)
          ? "members who manage inquiries"
          : "members who manage this account";
        return `Goes to your team. Empty list? It uses the "${LANE_LABEL[event.lane]}" box at the top. Else ${memberHint}.`;
      }
      return INQUIRY_OPERATOR_EVENTS.has(event.key)
        ? "Goes to your team. If you leave recipients empty, it goes to members who manage inquiries."
        : "Goes to your team. If you leave recipients empty, it goes to members who manage this account.";
    case "trade":
      return "Always goes to the trade on the job. Anyone you add below is cc'd as well.";
    case "tenant":
      return "Always goes to the tenant who reported it. Anyone you add below is cc'd as well.";
  }
}

// Format a compliance_reminder_log sent_at for the "Last reminded" line, in the
// org's booking timezone so it matches the operator's calendar (falls back to
// Toronto, then to a tz-less render if Intl rejects the zone).
function formatReminderDate(iso: string, tz?: string | null): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
  try {
    return d.toLocaleDateString("en-CA", { ...opts, timeZone: tz || "America/Toronto" });
  } catch {
    return d.toLocaleDateString("en-CA", opts);
  }
}

function errorBanner(code: string | undefined): string | null {
  switch (code) {
    case undefined:
    case "":
      return null;
    case "forbidden":
      return "You don't have permission to change notification settings.";
    case "unknown":
      return "That notification could not be found.";
    case "bad_email":
      return "One of the recipient addresses isn't a valid email. Please fix it and save again.";
    case "too_many":
      return "That's too many recipients. Please keep the list to 20 addresses or fewer.";
    case "bad_color":
      return "The accent color isn't a valid hex value (like #dc2626). Please fix it and save again.";
    case "save":
      return "Something went wrong saving. Please try again.";
    default:
      return "Something went wrong. Please try again.";
  }
}

function missingStructureTypeColumn(error: { message?: string | null } | null | undefined): boolean {
  return /structure_type/i.test(error?.message ?? "");
}

function toComplianceProperties(rows: readonly any[]): ComplianceCalendarProperty[] {
  return (rows ?? []).map((r) => ({
    id: typeof r.id === "string" ? r.id : null,
    address: typeof r.address === "string" ? r.address : null,
    city: typeof r.city === "string" ? r.city : null,
    structure_type: typeof r.structure_type === "string" ? r.structure_type : null,
  }));
}

async function loadComplianceProperties(
  supabase: any,
  orgId: string,
): Promise<ComplianceCalendarProperty[]> {
  const { data, error } = await supabase
    .from("properties")
    .select("id, address, structure_type")
    .eq("organization_id", orgId);
  if (!error) return toComplianceProperties(data ?? []);
  if (!missingStructureTypeColumn(error)) return [];

  const fallback = await supabase
    .from("properties")
    .select("id, address")
    .eq("organization_id", orgId);
  if (fallback.error) return [];
  return toComplianceProperties(fallback.data ?? []);
}

function complianceUnavailableCopy(eventKey: string): string {
  const applicability = complianceApplicabilityForEventKey(eventKey);
  switch (applicability) {
    case "freehold_only":
      return "Add at least one property marked Freehold before enabling this reminder.";
    case "toronto_residential":
      return "Add at least one Toronto property before enabling this reminder.";
    case "all_properties":
      return "Add a property before enabling this reminder.";
    default:
      return "";
  }
}

export default async function AutomationsPage(
  props: {
    searchParams: Promise<{ saved?: string; saved_lane?: string; error?: string; ev?: string; lane?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  if (!(await currentUserCan("manage_settings"))) {
    redirect("/dashboard/settings?forbidden=1");
  }

  const supabase = createClient();
  const { data: rows } = await supabase
    .from("notification_settings")
    .select("event_key, enabled, subject_template, body_template, recipients, accent_color")
    .eq("organization_id", org.id);
  const byKey = new Map<string, NotificationSettingRow>();
  for (const r of (rows ?? []) as NotificationSettingRow[]) byKey.set(r.event_key, r);

  // The org's operator-lane recipient lists (S554). Absent lane == empty box ==
  // fall back to the capability default. Defensive: a null/errored read (e.g. a
  // deploy that landed before migration 0179) just yields empty lanes.
  const { data: laneRows } = await supabase
    .from("org_notification_lanes")
    .select("lane, recipients")
    .eq("organization_id", org.id);
  const laneByKey = new Map<string, string[]>();
  for (const r of (laneRows ?? []) as { lane: string; recipients: string[] }[]) {
    laneByKey.set(r.lane, r.recipients ?? []);
  }

  // "Last reminded" view over the landlord-notify compliance log (0079). RLS
  // scopes the rows to this org; summarizeReminderLog seeds every landlord-notify
  // event (so never-fired ones still show the line) and folds in the newest send
  // per event. Only those events appear in the map, so the per-card line shows
  // exactly on the annual landlord reminders.
  const { data: reminderRows } = await supabase
    .from("compliance_reminder_log")
    .select("event_key, sent_at")
    .eq("organization_id", org.id)
    .order("sent_at", { ascending: false });
  const reminderByKey = new Map<string, ReminderLogSummary>();
  for (const s of summarizeReminderLog((reminderRows ?? []) as ComplianceReminderLogRow[])) {
    reminderByKey.set(s.eventKey, s);
  }

  const complianceProperties = await loadComplianceProperties(supabase, org.id);

  // "Default recipients today" for the new-inquiry alert (P3, post-S402): show
  // the landlord the exact address(es) that receive the first real inquiry when
  // they've left the recipients field blank. Resolved the SAME way the send path
  // does (leasing-role member emails, else reply-to / public contact), so the
  // preview can't drift from what actually happens. Best-effort: needs the admin
  // client to read member auth emails; without it we show a generic description.
  let newLeadDefaultRecipients: string[] = [];
  const admin = createAdminClient();
  if (admin) {
    const { data: memberRows } = await admin
      .from("memberships")
      .select("user_id, role")
      .eq("organization_id", org.id);
    const members: { role: string | null; email: string | null }[] = [];
    for (const m of (memberRows ?? []) as { user_id: string; role: string }[]) {
      const { data: u } = await admin.auth.admin.getUserById(m.user_id);
      members.push({ role: m.role, email: u?.user?.email ?? null });
    }
    newLeadDefaultRecipients = resolveLeadNotifyEmailsPreferMemberFallback(members, [
      org.reply_to_email,
      org.public_contact_email,
    ]);
  }

  // Group active events by family for display.
  // S710 audit: leasing comes first. A leasing-only org (no tenancies, repairs
  // or money yet) sees only the alerts about renters, viewings and ads; repair
  // dispatch, owner reminders and tenant notes appear once that data exists.
  const postLease = await orgShowsPostLease(supabase, org.id);
  // Within a family, renter and viewing emails first, then ads, then owner
  // reminders, so related emails sit together (S710 audit).
  const laneRank = (lane: NotificationLane | undefined) =>
    lane === "showing" ? 0 : lane === "listing" ? 1 : lane === "owner" ? 2 : 3;
  const events = activeNotificationEvents()
    .filter(
      (e) =>
        postLease ||
        (e.family === "leasing" && (e.lane === "showing" || e.lane === "listing")),
    )
    .map((e, i) => ({ e, i }))
    .sort((a, b) => laneRank(a.e.lane) - laneRank(b.e.lane) || a.i - b.i)
    .map(({ e }) => e);
  const families = [...new Set(events.map((e) => e.family))].sort((a, b) =>
    a === b ? 0 : a === "leasing" ? -1 : 1,
  );
  const lanes = postLease ? LANES : LANES.filter((l) => l.lane !== "owner");

  const savedKey = searchParams.saved;
  const savedLane = searchParams.saved_lane;
  const errMsg = errorBanner(searchParams.error);

  return (
    <div>
      <PageHeader
        icon={<Icons.chat />}
        title="Messages & reminders"
        subtitle="Choose which reminders and updates send automatically, who receives them, and what they say."
      />

      {/* S824e: the full list, by who gets it, with timing and texts. */}
      <Link
        href="/dashboard/automations/every-message"
        className="mt-6 block rounded-xl border border-brand bg-white px-4 py-3 text-sm shadow-sm hover:bg-gray-50"
      >
        <span className="font-medium text-gray-900">See every message we send</span>
        <span className="block text-gray-600">Renters, tenants, agents, trades and you. When each goes out, by email or text.</span>
      </Link>

      <div className="mt-6 space-y-6">
        {errMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errMsg}
          </div>
        )}
        {(savedKey || savedLane) && !errMsg && (
          <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            {savedLane ? "Operator lane saved." : "Notification saved."}
          </div>
        )}

        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
          Turn each email off, change its words, or add people. Leave the
          wording blank to use ours.
        </div>

        <p className="text-sm text-gray-500">
          Looking for the sending address, text messaging, or
          viewing-confirmation rules? Those live in{" "}
          <Link
            href="/dashboard/settings?tab=comms"
            className="font-medium text-brand underline"
          >
            Settings → Message setup
          </Link>
          .
        </p>

        {/* Operator lanes (S554): set who handles each KIND of alert once. Any
            event below with its own recipients still overrides its lane. */}
        <section className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
              Who gets each kind of email
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Say once who gets each kind of email. An email below with its own
              list still uses that list. Leave a box empty to send to your team.
            </p>
          </div>

          <div className={`grid gap-4 ${lanes.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
            {lanes.map(({ lane, label, hint }) => {
              const current = (laneByKey.get(lane) ?? []).join("\n");
              const laneFieldId = `lane-${lane}-recipients`;
              const highlight = savedLane === lane;
              return (
                <form
                  key={lane}
                  action={saveNotificationLane}
                  className={[
                    "flex flex-col rounded-xl border bg-white p-5 shadow-sm",
                    highlight ? "border-brand" : "border-gray-200",
                  ].join(" ")}
                >
                  <input type="hidden" name="lane" value={lane} />
                  <label
                    htmlFor={laneFieldId}
                    className="block text-base font-semibold text-gray-900"
                  >
                    {label}
                  </label>
                  <p className="mt-1 text-xs text-gray-500">{hint}</p>
                  <textarea
                    id={laneFieldId}
                    name="recipients"
                    defaultValue={current}
                    placeholder={"name@example.com\nanother@example.com"}
                    rows={3}
                    className="mt-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:ring-brand"
                  />
                  <p className="mt-1.5 text-xs text-gray-500">
                    One email address per line. Empty sends to your team.
                  </p>
                  <div className="mt-3 flex justify-end">
                    <button
                      type="submit"
                      className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
                    >
                      Save
                    </button>
                  </div>
                </form>
              );
            })}
          </div>
        </section>

        {families.map((family, familyIndex) => {
          // S792: each kind of email folds under its heading, with how many are on.
          const inFamily = events.filter((e) => e.family === family);
          const onCount = inFamily.filter((e) => {
            const a = complianceApplicabilityForEventKey(e.key);
            if (a != null && !complianceItemEligibleForProperties(e.key, complianceProperties)) return false;
            const r = byKey.get(e.key) ?? null;
            // S882c: the same rule the senders and Every message use. An opt-in
            // message with no row is off, not on.
            return eventIsOn(e, r);
          }).length;
          const holdsSaved = inFamily.some((e) => e.key === savedKey);
          return (
            <details key={family} className="group" open={holdsSaved || (!savedKey && familyIndex === 0)}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm hover:bg-gray-50">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-700">
                  {notificationFamilyLabel(family)}
                </h2>
                <span className="text-xs text-gray-500">
                  {onCount} of {inFamily.length} on
                  <span className="ml-2 group-open:hidden">Show</span>
                  <span className="ml-2 hidden group-open:inline">Hide</span>
                </span>
              </summary>
              <section className="mt-4 space-y-4">

                {events
                  .filter((e) => e.family === family)
                  .map((event) => {
                    const row = byKey.get(event.key) ?? null;
                    const calendarApplicability = complianceApplicabilityForEventKey(event.key);
                    const calendarEligible = calendarApplicability
                      ? complianceItemEligibleForProperties(event.key, complianceProperties)
                      : true;
                    const calendarUnavailable = calendarApplicability != null && !calendarEligible;
                    // S882c: eventIsOn, not "no row means on". An opt-in message shown
                    // as on here would be switched on by Save when only its wording was edited.
                    const enabled = calendarUnavailable ? false : eventIsOn(event, row);
                    const recipients = (row?.recipients ?? []).join("\n");
                    const highlight = savedKey === event.key;
                    // Basic mode (S602): the wording / recipients / colour fields
                    // collapse by default so the everyday view is just on/off. Auto-
                    // expand for an event that already carries a customization (or one
                    // just saved) so an operator never "loses" edits behind the fold.
                    const advancedOpen = Boolean(
                      row?.subject_template ||
                        row?.body_template ||
                        (row?.recipients && row.recipients.length > 0) ||
                        row?.accent_color ||
                        highlight,
                    );
                    const fieldIdPrefix = `notification-${event.key.replace(
                      /[^a-zA-Z0-9_-]/g,
                      "-",
                    )}`;
                    const enabledId = `${fieldIdPrefix}-enabled`;
                    const subjectId = `${fieldIdPrefix}-subject`;
                    const bodyId = `${fieldIdPrefix}-body`;
                    const recipientsId = `${fieldIdPrefix}-recipients`;
                    return (
                      <form
                        key={event.key}
                        id={`event-${event.key}`}
                        action={saveNotificationSetting}
                        className={[
                          "rounded-xl border bg-white p-5 shadow-sm",
                          calendarUnavailable ? "opacity-70" : "",
                          highlight ? "border-brand" : "border-gray-200",
                        ].join(" ")}
                      >
                        <input type="hidden" name="event_key" value={event.key} />

                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <h3 className="text-base font-semibold text-gray-900">
                              {event.label}
                            </h3>
                            {event.lane && (
                              <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                                Goes to: {LANE_LABEL[event.lane]}
                              </span>
                            )}
                            <p className="mt-1 text-sm text-gray-600">{event.description}</p>
                            {calendarUnavailable && (
                              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                                {complianceUnavailableCopy(event.key)}
                              </p>
                            )}
                            {reminderByKey.has(event.key) && (
                              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600">
                                {reminderByKey.get(event.key)!.lastSentAt
                                  ? `Last reminded ${formatReminderDate(
                                      reminderByKey.get(event.key)!.lastSentAt!,
                                      org.booking_timezone,
                                    )}`
                                  : "Not sent yet - sends once a year when it's due"}
                              </p>
                            )}
                          </div>
                          <label
                            htmlFor={enabledId}
                            className="flex shrink-0 items-center gap-2 text-sm text-gray-700"
                          >
                            <input
                              id={enabledId}
                              type="checkbox"
                              name="enabled"
                              defaultChecked={enabled}
                              disabled={calendarUnavailable}
                              className="h-4 w-4 rounded border-gray-300 text-brand focus:ring-brand"
                            />
                            On
                          </label>
                        </div>

                        <details
                          open={advancedOpen}
                          className="mt-4 rounded-lg border border-gray-100 bg-gray-50/40"
                        >
                          <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-gray-600 hover:text-gray-800">
                            Edit wording, recipients &amp; colour
                          </summary>
                          <div className="space-y-4 px-3 pb-4 pt-1">
                          <div>
                            <label
                              htmlFor={subjectId}
                              className="block text-sm font-medium text-gray-700"
                            >
                              Subject
                            </label>
                            <input
                              id={subjectId}
                              type="text"
                              name="subject_template"
                              defaultValue={row?.subject_template ?? ""}
                              placeholder={event.defaultSubject}
                              disabled={calendarUnavailable}
                              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:ring-brand"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={bodyId}
                              className="block text-sm font-medium text-gray-700"
                            >
                              Message
                            </label>
                            <textarea
                              id={bodyId}
                              name="body_template"
                              defaultValue={row?.body_template ?? ""}
                              placeholder={event.defaultBody}
                              rows={5}
                              disabled={calendarUnavailable}
                              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:ring-brand"
                            />
                            <p className="mt-1.5 text-xs text-gray-500">
                              Available placeholders:{" "}
                              {event.tokens.map((t, i) => (
                                <span key={t}>
                                  {i > 0 && ", "}
                                  <code className="rounded bg-gray-100 px-1 py-0.5 text-gray-700">{`{{${t}}}`}</code>
                                </span>
                              ))}
                            </p>
                          </div>

                          <div>
                            <label
                              htmlFor={recipientsId}
                              className="block text-sm font-medium text-gray-700"
                            >
                              {event.audience === "operator" ? "Recipients" : "Also send to (cc)"}
                            </label>
                            <textarea
                              id={recipientsId}
                              name="recipients"
                              defaultValue={recipients}
                              placeholder={"name@example.com\nanother@example.com"}
                              rows={2}
                              disabled={calendarUnavailable}
                              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:ring-brand"
                            />
                            <p className="mt-1.5 text-xs text-gray-500">
                              {audienceHint(event)} One address per line (or comma-separated).
                            </p>
                            {event.key === "leasing.new_lead" &&
                              (() => {
                                const configured = row?.recipients ?? [];
                                const resolvedToday =
                                  configured.length > 0
                                    ? configured
                                    : newLeadDefaultRecipients;
                                return (
                                  <p className="mt-1.5 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-600">
                                    <span className="font-medium">
                                      Default recipients today:
                                    </span>{" "}
                                    {resolvedToday.length > 0
                                      ? resolvedToday.join(", ")
                                      : "your leasing team members and your reply-to email"}
                                    {configured.length === 0 && (
                                      <span className="text-gray-400">
                                        {" "}
                                        (from your team and reply-to - add addresses
                                        above to change this)
                                      </span>
                                    )}
                                  </p>
                                );
                              })()}
                          </div>

                          {event.key === "leasing.showing_outcome_nudge" && (
                            <div>
                              <label
                                htmlFor={`${fieldIdPrefix}-cadence`}
                                className="block text-sm font-medium text-gray-700"
                              >
                                How often to remind
                              </label>
                              <select
                                id={`${fieldIdPrefix}-cadence`}
                                name="outcome_nudge_max"
                                defaultValue={String(org.outcome_nudge_max ?? 3)}
                                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:ring-brand"
                              >
                                <option value="1">Just once</option>
                                <option value="3">Follow up until answered</option>
                              </select>
                              <p className="mt-1.5 text-xs text-gray-500">
                                Reminders stop the moment the outcome is recorded. To
                                turn them off entirely, use the On switch above.
                              </p>
                            </div>
                          )}

                          <AccentColorField
                            name="accent_color"
                            saved={row?.accent_color ?? ""}
                            fallback={
                              event.defaultAccent ?? org.brand_color ?? DEFAULT_ACCENT
                            }
                          />
                          </div>
                        </details>

                        <div className="mt-4 flex justify-end">
                          <button
                            type="submit"
                            disabled={calendarUnavailable}
                            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
                          >
                            Save
                          </button>
                        </div>
                      </form>
                    );
                  })}
              </section>
            </details>
          );
        })}
      </div>
    </div>
  );
}
