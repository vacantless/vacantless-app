// S882c round 4: what each message does with NO settings row, pinned against its send path.
// Run: npx tsx scripts/test-s882c-event-defaults.ts
//
// Two kinds. "sends": the sender goes ahead with no row (sendOrgNotification and
// isEventEnabled treat no row as on). "off": the sender needs a row with enabled
// true (isDripEnqueueEnabled, or fixCheckEmailOn), so with no row nothing goes.
// The Automations page and Every message we send must show the same thing, or a
// landlord sees "On" for something that never sends, and a Save with no change
// turns it on. A NEW event fails this test until it is added to the table with
// its kind and the file that sends it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { NOTIFICATION_EVENTS, isDripEnqueueEnabled, isEventEnabled } from "../lib/notifications";
import { OPT_IN_EVENT_KEYS, eventIsOn, eventNoRowBehaviour } from "../lib/message-catalog";

type Kind = "sends" | "off";
/** event key -> [what happens with no row, the file whose code decides it, the text in that file that proves it] */
const TABLE: Record<string, [Kind, string, string]> = {
  // Repairs: sent straight through sendOrgNotification.
  "dispatch.trade_update": ["sends", "app/job/[token]/actions.ts", 'eventKey: "dispatch.trade_update"'],
  "dispatch.scheduled.trade": ["sends", "app/dashboard/maintenance/actions.ts", 'eventKey: "dispatch.scheduled.trade"'],
  "dispatch.scheduled.tenant": ["sends", "app/dashboard/maintenance/actions.ts", 'eventKey: "dispatch.scheduled.tenant"'],
  "dispatch.completed.tenant": ["sends", "app/dashboard/maintenance/actions.ts", 'eventKey: "dispatch.completed.tenant"'],
  "dispatch.cancelled.trade": ["sends", "app/dashboard/maintenance/actions.ts", 'eventKey: "dispatch.cancelled.trade"'],
  "dispatch.question.operator": ["sends", "app/job/[token]/actions.ts", 'eventKey: "dispatch.question.operator"'],
  "dispatch.reply.trade": ["sends", "app/dashboard/maintenance/actions.ts", 'eventKey: "dispatch.reply.trade"'],
  "dispatch.followup.operator": ["sends", "app/api/cron/visit-outcome-followups/route.ts", "if (!isEventEnabled(settingByOrg.get(org.id) ?? null))"],
  "dispatch.fix_check.tenant": ["off", "app/dashboard/maintenance/actions.ts", "fixCheckEmailOn(fixSwitch"],
  // Leasing, sent through sendOrgNotification or gated by isEventEnabled.
  "leasing.repair_appointment_reminder": ["sends", "app/api/cron/appointment-reminder/route.ts", "isRepairReminderEnabled("],
  "leasing.new_lead": ["sends", "lib/notify-new-lead-server.ts", "sendOrgNotification("],
  "leasing.renter_text_reply": ["sends", "lib/sms-reply-notify-server.ts", "sendOrgNotification("],
  "leasing.viewing_booked": ["sends", "lib/showing-booked-server.ts", "sendOrgNotification("],
  "leasing.showing_outcome_nudge": ["sends", "app/api/cron/showing-outcome-nudge/route.ts", "isOutcomeNudgeEnabled(setting)"],
  "leasing.relist_radar": ["sends", "app/api/cron/distribution-freshness/route.ts", "eventKey: RELIST_RADAR_EMAIL_EVENT_KEY"],
  "leasing.relist_radar_last_chance": ["sends", "app/api/cron/distribution-freshness/route.ts", "eventKey: RELIST_RADAR_LAST_CHANCE_EVENT_KEY"],
  "leasing.relist_radar_paid_lapse": ["sends", "app/api/cron/distribution-freshness/route.ts", "eventKey: RELIST_RADAR_PAID_LAPSE_EVENT_KEY"],
  "leasing.relist_radar_autopilot_recap": ["sends", "app/api/cron/distribution-freshness/route.ts", "eventKey: RELIST_RADAR_AUTOPILOT_RECAP_EVENT_KEY"],
  "leasing.distribution_job_needs_action": ["sends", "app/api/cron/distribution-worker/route.ts", "sendOrgNotification("],
  "leasing.unit_progress_update": ["sends", "lib/unit-progress-notify.ts", "sendOrgNotification("],
  "leasing.unit_progress_stuck": ["sends", "lib/unit-progress-notify.ts", "sendOrgNotification("],
  "leasing.crew_progress_reminder": ["sends", "lib/unit-progress-notify.ts", "sendOrgNotification("],
  "leasing.distribution_takedown_needed": ["sends", "lib/leaseup-takedown.ts", "sendOrgNotification("],
  "leasing.ads_still_up": ["sends", "lib/ads-still-up-server.ts", "sendOrgNotification("],
  "leasing.showing_cancelled": ["sends", "app/showing/cancel/[token]/actions.ts", "sendOrgNotification("],
  "leasing.viewing_feedback": ["sends", "app/f/[showingId]/actions.ts", "sendOrgNotification("],
  "leasing.showing_assigned": ["sends", "lib/showing-booked-server.ts", "sendOrgNotification("],
  "leasing.marketplace_kit": ["sends", "app/dashboard/properties/[id]/marketplace-actions.ts", "sendOrgNotification("],
  "leasing.showing_rescheduled": ["sends", "app/dashboard/showings/actions.ts", "sendOrgNotification("],
  "leasing.reschedule_accepted": ["sends", "app/showing/reschedule/[token]/actions.ts", "sendOrgNotification("],
  "leasing.showing_auto_released": ["sends", "lib/showing-release.ts", "sendOrgNotification("],
  "leasing.showing_cancelled_by_team": ["sends", "lib/showing-release.ts", "sendOrgNotification("],
  "leasing.agent_cant_make_it": ["sends", "app/agent/[token]/actions.ts", "sendOrgNotification("],
  "leasing.daily_snapshot": ["sends", "app/api/cron/leasing-snapshot/route.ts", 'const EVENT_KEY = "leasing.daily_snapshot";'],
  "leasing.viewing_availability_reminder": ["sends", "app/api/cron/viewing-reminder/route.ts", "sendOrgNotification("],
  "leasing.viewing_availability_dropped": ["sends", "app/api/cron/availability-tripwire/route.ts", "sendOrgNotification("],
  "leasing.rent_increase": ["sends", "app/api/cron/rent-increase/route.ts", 'const EVENT_KEY = "leasing.rent_increase";'],
  "leasing.landlord_service_visit_due": ["sends", "lib/service-visits-server.ts", "sendOrgNotification("],
  // Needs a row with enabled true. With no row nothing goes.
  "leasing.listing_health": ["off", "app/api/cron/leasing-snapshot/route.ts", "const listingHealthEnabled = isDripEnqueueEnabled(listingHealthSetting);"],
  "leasing.showing_unconfirmed_nudge": ["off", "app/api/cron/showing-confirmation-nudge/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.rent_increase_tenant_notice": ["off", "app/api/cron/rent-increase/route.ts", "isDripEnqueueEnabled(tenantNoticeSetting)"],
  "leasing.seasonal_furnace_filter": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_water_shutoff": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_smoke_co_test": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_water_turnon": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_dryer_vent": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_heat_on": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_ac_startup": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_eavestrough": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.seasonal_winter_walkways": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_furnace_service": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_fire_safety": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_vacant_home_tax_60d": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_vacant_home_tax_30d": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_vacant_home_tax_open": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_winter_water_shutoff": ["off", "app/api/cron/compliance-calendar/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_detector_eol": ["off", "app/api/cron/detector-eol/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_equipment_eol": ["off", "app/api/cron/equipment-eol/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_smart_lock_battery": ["off", "lib/smart-lock-battery-sweep.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_appliance_warranty": ["off", "app/api/cron/appliance-care/route.ts", "const warrantyOn = isDripEnqueueEnabled(warrantySetting);"],
  "leasing.landlord_appliance_consumable": ["off", "app/api/cron/appliance-care/route.ts", "const consumableOn = isDripEnqueueEnabled(consumableSetting);"],
  "leasing.landlord_insurance_lapse": ["off", "app/api/cron/tenancy-insurance/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_violation_followup": ["off", "app/api/cron/violation-followup/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  "leasing.landlord_inspection_due": ["off", "app/api/cron/inspection-reminder/route.ts", "if (!isDripEnqueueEnabled(setting)) {"],
  // S882d: late rent is opt-in. With no row nothing is read, claimed or sent.
  "leasing.landlord_rent_late": ["off", "lib/late-rent-server.ts", "return isDripEnqueueEnabled((data as NotificationSettingRow | null) ?? null);"],
};

// The two sender rules themselves: no row is on for one, off for the other.
assert.equal(isEventEnabled(null), true);
assert.equal(isDripEnqueueEnabled(null), false);

// Every registered event is in the table, and the table has no event that is gone.
const keys = NOTIFICATION_EVENTS.map((e) => e.key);
assert.deepEqual(keys.filter((k) => !(k in TABLE)), [], "a new event must be added to TABLE with its kind and its send path");
assert.deepEqual(Object.keys(TABLE).filter((k) => !keys.includes(k)), [], "TABLE names an event that no longer exists");
assert.equal(keys.length, 65);

const cache = new Map<string, string>();
const read = (f: string) => cache.get(f) ?? (cache.set(f, readFileSync(f, "utf8")), cache.get(f) as string);
const mismatches: string[] = [];
for (const e of NOTIFICATION_EVENTS) {
  const [kind, file, proof] = TABLE[e.key];
  // The send path still says what the table says.
  assert.ok(read(file).includes(proof), `${e.key}: ${file} no longer contains: ${proof}`);
  // The compliance calendar names its events in lib/compliance-calendar.ts; the route gates each one.
  if (file === "app/api/cron/compliance-calendar/route.ts") assert.ok(read("lib/compliance-calendar.ts").includes(`"${e.key}"`), `${e.key} is a calendar item`);
  // What the pages show with no row is what really happens.
  if (eventNoRowBehaviour(e) !== kind) mismatches.push(`${e.key}: really ${kind}, shown ${eventNoRowBehaviour(e)}`);
  assert.equal(eventIsOn(e, { enabled: true }), true, `${e.key} with an on row`);
  assert.equal(eventIsOn(e, { enabled: false }), false, `${e.key} with an off row`);
}
assert.deepEqual(mismatches, [], "what is shown with no row must match the send path");

// The opt-in list holds exactly the "off" events that are not drafts (drafts are off by their send mode).
const offNotDraft = NOTIFICATION_EVENTS.filter((e) => TABLE[e.key][0] === "off" && e.sendMode !== "approve_to_send").map((e) => e.key).sort();
assert.deepEqual([...OPT_IN_EVENT_KEYS].sort(), offNotDraft);
assert.equal(offNotDraft.length, 18);
assert.equal(NOTIFICATION_EVENTS.filter((e) => e.sendMode === "approve_to_send").length, 10);
assert.equal(NOTIFICATION_EVENTS.filter((e) => TABLE[e.key][0] === "sends").length, 37);

// The round 3 gate's blocker, for all fifteen it missed: the Automations page shows them off with no row.
for (const k of [
  "leasing.showing_unconfirmed_nudge", "leasing.landlord_furnace_service", "leasing.landlord_fire_safety", "leasing.landlord_vacant_home_tax_60d",
  "leasing.landlord_vacant_home_tax_30d", "leasing.landlord_vacant_home_tax_open", "leasing.landlord_winter_water_shutoff", "leasing.landlord_detector_eol",
  "leasing.landlord_equipment_eol", "leasing.landlord_inspection_due", "leasing.landlord_appliance_warranty", "leasing.landlord_appliance_consumable",
  "leasing.landlord_insurance_lapse", "leasing.landlord_violation_followup", "leasing.landlord_smart_lock_battery",
]) {
  assert.equal(eventIsOn({ key: k }, null), false, `${k} must read off with no row`);
}
// leasing.landlord_insurance_review is not a registered event: there is nothing to show or send.
assert.ok(!keys.includes("leasing.landlord_insurance_review"));

// Display only: no sender reads the list or eventIsOn.
const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const p = `${dir}/${name}`;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
};
const users = [...walk("app"), ...walk("lib")].filter((f) => f !== "lib/message-catalog.ts" && /import[^;]*\b(eventIsOn|OPT_IN_EVENT_KEYS|eventNoRowBehaviour)\b[^;]*message-catalog/.test(read(f))).sort();
assert.deepEqual(users, ["app/dashboard/automations/every-message/page.tsx", "app/dashboard/automations/page.tsx"], "only the two pages read the display rule");

console.log(`test-s882c-event-defaults: ok (${keys.length} events)`);
