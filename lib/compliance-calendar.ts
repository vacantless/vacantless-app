// Pure scheduling logic for the SEASONAL compliance calendar (S343 — the first
// build-out of the send-mode axis after the S341 approve_to_send keystone). NO
// DB / env / I/O here so it unit-tests cleanly via
// `npx tsx scripts/test-compliance-calendar.ts`. The impure pieces (per-org
// tenancy queries, the enqueue into pending_tenant_messages) live in
// app/api/cron/compliance-calendar/route.ts; the COPY (subject/body/tokens/
// audience/sendMode) lives in lib/notifications.ts as registered events. This
// module owns only WHEN each seasonal item is due.
//
// The model is intentionally simple for v1: each item recurs ANNUALLY on a fixed
// (month, day) anchor, with a lead window that opens `leadDays` before the anchor
// and stays open through `anchorDay + graceDays`. The cron, on each tick, asks
// dueComplianceItems(today) which items are inside their window, then drafts one
// soft tenant courtesy note per active tenancy (idempotent per season via the
// pending_tenant_messages dedupe key). A quarterly/monthly recurrence and the
// formal LTB-form items (notify-the-landlord) are deliberately out of this slice.
//
// Dates are plain YYYY-MM-DD strings anchored to the org's LOCAL date (the cron
// passes localDateString(now, org.booking_timezone) — the same value the rent-
// increase sweep uses), so the seasonal windows match the operator's calendar
// rather than the UTC server clock (KI443).

// One scheduled seasonal item. eventKey ties to a registered NotificationEvent
// (lib/notifications.ts) for the actual copy; this row is purely the schedule.
export type ComplianceCalendarItem = {
  /** The registered leasing.* event key whose copy this schedule drives. */
  eventKey: string;
  /** Anchor month (1-12) the reminder is built around. */
  anchorMonth: number;
  /** Anchor day-of-month (1-31). */
  anchorDay: number;
  /** Days BEFORE the anchor the draft window opens. */
  leadDays: number;
  /** Days AFTER the anchor the window stays open (default 0). */
  graceDays?: number;
};

// There are TWO tiers of calendar item, both scheduled by this same pure logic
// and swept by the same cron, but routed differently:
//   - COMPLIANCE_CALENDAR_ITEMS — SOFT tenant courtesy notes (audience tenant,
//     sendMode approve_to_send). The cron DRAFTS one per active tenancy into the
//     pending_tenant_messages approval queue; idempotency = that table's unique
//     dedupe index (one draft per tenancy/event/season).
//   - LANDLORD_CALENDAR_ITEMS — ANNUAL landlord-side reminders (audience
//     operator, sendMode notify). The cron EMAILS the operator directly (like
//     leasing.rent_increase), ONE per org per season — no tenant message. Because
//     these are org-wide (no per-tenancy stamp) and draft no pending row, their
//     at-most-once guard is the dedicated compliance_reminder_log table (0079),
//     keyed (org, event, complianceReminderDedupeKey(season)).
// Both tiers are OPT-IN per org (isDripEnqueueEnabled) so the whole calendar
// ships dark until an operator turns an individual item on.

// The v1 seasonal set — all SOFT, approve_to_send tenant courtesy notes. Spread
// across the year so the calendar feels real: a fall cluster (filter / water-off
// / alarm test as the heating season starts) + a spring item (water back on).
// Ontario-appropriate timing; the lead windows are generous so a fortnightly
// glance still catches them. Extend by adding a row here AND registering the
// matching event in lib/notifications.ts — no cron/UI changes needed.
export const COMPLIANCE_CALENDAR_ITEMS: readonly ComplianceCalendarItem[] = [
  // S859c: heating season starts (Toronto requires heat from Sept 15) — switch to heat.
  { eventKey: "leasing.seasonal_heat_on", anchorMonth: 9, anchorDay: 25, leadDays: 14, graceDays: 14 },
  // Heating season begins — change the furnace filter.
  { eventKey: "leasing.seasonal_furnace_filter", anchorMonth: 10, anchorDay: 1, leadDays: 14, graceDays: 7 },
  // Before first frost — winterize the outdoor faucets.
  { eventKey: "leasing.seasonal_water_shutoff", anchorMonth: 10, anchorDay: 20, leadDays: 21, graceDays: 7 },
  // Start of heating season / clocks change — test smoke + CO alarms.
  { eventKey: "leasing.seasonal_smoke_co_test", anchorMonth: 11, anchorDay: 1, leadDays: 14, graceDays: 7 },
  // After frost risk passes — outdoor water back on for spring.
  { eventKey: "leasing.seasonal_water_turnon", anchorMonth: 4, anchorDay: 20, leadDays: 21, graceDays: 7 },
  // Deep winter — clear dryer lint/vent (fire safety; fills the Jan–Feb gap).
  { eventKey: "leasing.seasonal_dryer_vent", anchorMonth: 2, anchorDay: 1, leadDays: 14, graceDays: 14 },
  // Before the cooling season — test the AC and swap the filter.
  { eventKey: "leasing.seasonal_ac_startup", anchorMonth: 5, anchorDay: 15, leadDays: 14, graceDays: 7 },
  // After leaf-fall, before winter — clear eavestroughs + downspouts.
  { eventKey: "leasing.seasonal_eavestrough", anchorMonth: 11, anchorDay: 15, leadDays: 14, graceDays: 14 },
  // Winter sets in — keep walkways/steps clear of snow + ice (fills the Dec gap).
  { eventKey: "leasing.seasonal_winter_walkways", anchorMonth: 12, anchorDay: 1, leadDays: 14, graceDays: 30 },
] as const;

// The LANDLORD-NOTIFY set — ANNUAL landlord-side compliance reminders that email
// the operator directly (audience operator, sendMode notify), NOT the tenant.
// One per org per season; the cron gates them with the compliance_reminder_log
// (0079) idempotency table. These are the landlord's OWN recurring obligations,
// so they fire independent of occupancy. Extend by adding a row here AND
// registering the matching operator event in lib/notifications.ts AND classifying
// it in the applicability map below. Ontario-appropriate anchors; generous lead
// windows so a fortnightly glance catches them.
export const LANDLORD_CALENDAR_ITEMS: readonly ComplianceCalendarItem[] = [
  // Ahead of heating season — book a licensed heating-system service.
  { eventKey: "leasing.landlord_furnace_service", anchorMonth: 9, anchorDay: 15, leadDays: 21, graceDays: 21 },
  // Heating season begins (clocks change) — verify smoke + CO alarm compliance.
  { eventKey: "leasing.landlord_fire_safety", anchorMonth: 10, anchorDay: 1, leadDays: 21, graceDays: 21 },
  // Vacant Home Tax declaration — two timed nudges before the Apr 30 deadline
  // (Toronto). Anchored on the deadline so the 60-day nudge fires ~Mar 1 and the
  // 30-day nudge ~Apr 1; each is its own event so it logs + fires independently.
  { eventKey: "leasing.landlord_vacant_home_tax_60d", anchorMonth: 4, anchorDay: 30, leadDays: 60, graceDays: 0 },
  { eventKey: "leasing.landlord_vacant_home_tax_30d", anchorMonth: 4, anchorDay: 30, leadDays: 30, graceDays: 0 },
  // S856b: the City opens the portal in early November (2026: Nov 2) for the
  // year then ending. One email when it opens, within 30 days.
  { eventKey: "leasing.landlord_vacant_home_tax_open", anchorMonth: 11, anchorDay: 2, leadDays: 0, graceDays: 30 },
  // Freehold winterization (landlord-side) — shut off + drain exterior water
  // before first frost. Anchor Oct 15, opens ~Sep 24, a touch ahead of the
  // tenant outdoor-water note (Oct 20) so the landlord can plan the work.
  { eventKey: "leasing.landlord_winter_water_shutoff", anchorMonth: 10, anchorDay: 15, leadDays: 21, graceDays: 21 },
] as const;

export type ComplianceApplicability =
  | "all_properties"
  | "freehold_only"
  | "toronto_residential";

export type ComplianceCalendarProperty = {
  id?: string | null;
  address?: string | null;
  city?: string | null;
  structure_type?: string | null;
  /** S856b: last Vacant Home Tax year declared (0344). */
  vht_declared_year?: number | null;
  /** S881i: the assessment roll number (0344), when entered. */
  vht_roll_number?: string | null;
  /** S856c: the owner files the VHT declaration (0345). */
  vht_owner_declares?: boolean | null;
  /** S856c: archived rentals stay out of the VHT reminders. */
  archived?: boolean | null;
};

export const FREEHOLD_ONLY_COMPLIANCE_EVENT_KEYS = [
  "leasing.landlord_furnace_service",
  "leasing.landlord_winter_water_shutoff",
  "leasing.seasonal_furnace_filter",
  "leasing.seasonal_water_shutoff",
  "leasing.seasonal_water_turnon",
  "leasing.seasonal_eavestrough",
  "leasing.seasonal_winter_walkways",
  "leasing.seasonal_ac_startup",
  "leasing.seasonal_heat_on",
] as const;

export const ALL_PROPERTIES_COMPLIANCE_EVENT_KEYS = [
  "leasing.landlord_fire_safety",
  "leasing.seasonal_smoke_co_test",
  "leasing.seasonal_dryer_vent",
] as const;

export const TORONTO_RESIDENTIAL_COMPLIANCE_EVENT_KEYS = [
  "leasing.landlord_vacant_home_tax_60d",
  "leasing.landlord_vacant_home_tax_30d",
  "leasing.landlord_vacant_home_tax_open",
] as const;

/** S856b: the Vacant Home Tax reminders, which skip rentals already declared. */
export function isVacantHomeTaxEventKey(eventKey: string): boolean {
  return eventKey.startsWith("leasing.landlord_vacant_home_tax_");
}

const FREEHOLD_ONLY_COMPLIANCE_EVENT_KEY_SET = new Set<string>(
  FREEHOLD_ONLY_COMPLIANCE_EVENT_KEYS,
);
const ALL_PROPERTIES_COMPLIANCE_EVENT_KEY_SET = new Set<string>(
  ALL_PROPERTIES_COMPLIANCE_EVENT_KEYS,
);
const TORONTO_RESIDENTIAL_COMPLIANCE_EVENT_KEY_SET = new Set<string>(
  TORONTO_RESIDENTIAL_COMPLIANCE_EVENT_KEYS,
);

function eventKeyOf(itemOrKey: ComplianceCalendarItem | string): string {
  return typeof itemOrKey === "string" ? itemOrKey : itemOrKey.eventKey;
}

export function complianceApplicabilityForEventKey(
  eventKey: string,
): ComplianceApplicability | null {
  if (FREEHOLD_ONLY_COMPLIANCE_EVENT_KEY_SET.has(eventKey)) {
    return "freehold_only";
  }
  if (ALL_PROPERTIES_COMPLIANCE_EVENT_KEY_SET.has(eventKey)) {
    return "all_properties";
  }
  if (TORONTO_RESIDENTIAL_COMPLIANCE_EVENT_KEY_SET.has(eventKey)) {
    return "toronto_residential";
  }
  return null;
}

export function isComplianceCalendarEventKey(eventKey: string): boolean {
  return complianceApplicabilityForEventKey(eventKey) != null;
}

function normalizedLocationPart(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function propertyIsToronto(property: ComplianceCalendarProperty): boolean {
  const city = normalizedLocationPart(property.city);
  if (city) return city === "toronto";

  // The current properties table has no reliable city column. Fall back to the
  // address tail so existing rows like "12 Main St, Toronto, ON" still qualify
  // for VHT; once a city column exists, the city branch above wins.
  const address = property.address ?? "";
  const parts = address.split(",").slice(1).map(normalizedLocationPart);
  if (parts.some((part) => part === "toronto" || part.startsWith("toronto "))) {
    return true;
  }
  return /\btoronto\b/.test(normalizedLocationPart(address));
}

export function propertyMatchesComplianceApplicability(
  property: ComplianceCalendarProperty,
  applicability: ComplianceApplicability,
): boolean {
  switch (applicability) {
    case "all_properties":
      return true;
    case "freehold_only":
      return property.structure_type === "freehold";
    case "toronto_residential":
      return propertyIsToronto(property);
  }
}

export function complianceItemEligibleForProperties(
  itemOrKey: ComplianceCalendarItem | string,
  properties: readonly ComplianceCalendarProperty[],
): boolean {
  const applicability = complianceApplicabilityForEventKey(eventKeyOf(itemOrKey));
  if (!applicability) return false;
  return (properties ?? []).some((property) =>
    propertyMatchesComplianceApplicability(property, applicability),
  );
}

export function eligibleComplianceItemsForProperties(
  items: readonly ComplianceCalendarItem[],
  properties: readonly ComplianceCalendarProperty[],
): ComplianceCalendarItem[] {
  return items.filter((item) => complianceItemEligibleForProperties(item, properties));
}

// --- Date helpers (UTC-anchored on YYYY-MM-DD strings; no TZ drift) -----------

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a YYYY-MM-DD into a UTC-midnight epoch-ms, or null if malformed. */
export function parseYmdUTC(ymd: string): number | null {
  const m = YMD_RE.exec((ymd ?? "").trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, mo - 1, d);
  // Reject impossible dates (e.g. 2025-02-30 rolls over) by round-tripping.
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

const DAY_MS = 86_400_000;

/** Build the YYYY-MM-DD anchor date for an item in a given calendar year. */
export function anchorDateFor(item: ComplianceCalendarItem, year: number): string {
  const mo = String(item.anchorMonth).padStart(2, "0");
  const d = String(item.anchorDay).padStart(2, "0");
  return `${year}-${mo}-${d}`;
}

// A seasonal item that is due on `today`, with the resolved cycle anchor + year.
export type DueComplianceItem = {
  item: ComplianceCalendarItem;
  /** The calendar year of the matched anchor — the per-season dedupe scope. */
  seasonYear: number;
  /** The matched anchor date (YYYY-MM-DD), for tokens / reporting. */
  anchorDate: string;
};

/**
 * Which calendar items are inside their window on `today` (a local YYYY-MM-DD).
 * Pure. For each item we test the anchor in the previous, current, and next
 * calendar year so a window that straddles Jan 1 still resolves; since every
 * window is far shorter than a year, at most one year matches per item.
 *
 * `items` defaults to the SOFT tenant set (COMPLIANCE_CALENDAR_ITEMS) for
 * backward compatibility; pass LANDLORD_CALENDAR_ITEMS to resolve the landlord-
 * notify tier with the identical window math.
 *
 * Window is inclusive: [anchor - leadDays, anchor + graceDays].
 */
export function dueComplianceItems(
  today: string,
  items: readonly ComplianceCalendarItem[] = COMPLIANCE_CALENDAR_ITEMS,
): DueComplianceItem[] {
  const todayMs = parseYmdUTC(today);
  if (todayMs == null) return [];
  const todayYear = new Date(todayMs).getUTCFullYear();
  const out: DueComplianceItem[] = [];
  for (const item of items) {
    for (const year of [todayYear - 1, todayYear, todayYear + 1]) {
      const anchorMs = parseYmdUTC(anchorDateFor(item, year));
      if (anchorMs == null) continue;
      const opensMs = anchorMs - item.leadDays * DAY_MS;
      const closesMs = anchorMs + (item.graceDays ?? 0) * DAY_MS;
      if (todayMs >= opensMs && todayMs <= closesMs) {
        out.push({ item, seasonYear: year, anchorDate: anchorDateFor(item, year) });
        break; // a single item can match at most one year's window
      }
    }
  }
  return out;
}

/**
 * The idempotency key for a seasonal draft so the 15-min cron drafts AT MOST ONE
 * row per (tenancy, event, season). Scoped by the anchor YEAR (the season), so a
 * given seasonal note is drafted once per year per tenancy even though the window
 * is open for weeks. Mirrors the rent-increase tenantNoticeDedupeKey shape.
 */
export function seasonalDedupeKey(
  eventKey: string,
  tenancyId: string,
  seasonYear: number,
): string {
  return `${eventKey}:${tenancyId}:${seasonYear}`;
}

/**
 * The idempotency dedupe_key for a LANDLORD-NOTIFY reminder. Unlike the tenant
 * drafts there is no tenancy in the key: the landlord items are ORG-WIDE (one
 * email per org per season), so the compliance_reminder_log (0079) unique index
 * (organization_id, event_key, dedupe_key) already carries the org + event — this
 * only has to scope to the season. Stable per year so the 15-min cron sends at
 * most once per season even though the window stays open for weeks.
 */
export function complianceReminderDedupeKey(seasonYear: number): string {
  return `season:${seasonYear}`;
}

// --- "Last reminded" read model (S358) ---------------------------------------
// A small pure reducer over compliance_reminder_log (0079) rows so the
// notifications-settings surface can show, per landlord-notify event, when it
// last fired. The cron writes ONE row per (org, event, season) for the
// LANDLORD_CALENDAR_ITEMS tier only (the soft tenant tier dedupes on
// pending_tenant_messages instead), so this view is scoped to those events but
// stays forward-compatible: any extra event_key that shows up in the log is
// surfaced too. No DB/I/O here — the page passes in the org's rows.

/** A row of the compliance_reminder_log table (only the columns this view needs). */
export type ComplianceReminderLogRow = {
  event_key: string;
  /** ISO timestamp string (sent_at). */
  sent_at: string;
};

/** Per-event summary: when it last fired and how many seasons are logged. */
export type ReminderLogSummary = {
  eventKey: string;
  /** Newest sent_at ISO string, or null if this event has never fired. */
  lastSentAt: string | null;
  /** How many distinct log rows (seasons) exist for this event. */
  count: number;
};

/** The event keys that fire into compliance_reminder_log (the landlord-notify tier). */
export function landlordReminderEventKeys(): string[] {
  return LANDLORD_CALENDAR_ITEMS.map((i) => i.eventKey);
}

/**
 * Reduce raw compliance_reminder_log rows to a per-event "last reminded" view.
 *
 * Always includes every key in `eventKeys` (defaults to the landlord-notify
 * tier) so an event that has never fired still appears with lastSentAt=null —
 * the operator can see the tracking exists. Any event_key present in the rows
 * but NOT in `eventKeys` is appended after, alphabetically, so a future
 * landlord-reminder kind surfaces without a code change here. Within a key the
 * newest sent_at wins; malformed/blank sent_at values are ignored for the
 * "last" pick but still counted.
 *
 * Order: `eventKeys` order first (matches LANDLORD_CALENDAR_ITEMS), then extras
 * alphabetically. Pure and total.
 */
export function summarizeReminderLog(
  rows: readonly ComplianceReminderLogRow[],
  eventKeys: readonly string[] = landlordReminderEventKeys(),
): ReminderLogSummary[] {
  const acc = new Map<string, { lastMs: number; lastSentAt: string | null; count: number }>();
  // Seed the requested keys so never-fired events still render.
  for (const key of eventKeys) {
    if (!acc.has(key)) acc.set(key, { lastMs: -Infinity, lastSentAt: null, count: 0 });
  }
  for (const r of rows ?? []) {
    const key = (r?.event_key ?? "").trim();
    if (!key) continue;
    const cur = acc.get(key) ?? { lastMs: -Infinity, lastSentAt: null, count: 0 };
    cur.count += 1;
    const ms = Date.parse(r?.sent_at ?? "");
    if (!Number.isNaN(ms) && ms > cur.lastMs) {
      cur.lastMs = ms;
      cur.lastSentAt = r.sent_at;
    }
    acc.set(key, cur);
  }
  const requested = new Set(eventKeys);
  const extras = [...acc.keys()].filter((k) => !requested.has(k)).sort();
  const ordered = [...eventKeys, ...extras];
  return ordered.map((key) => {
    const v = acc.get(key)!;
    return { eventKey: key, lastSentAt: v.lastSentAt, count: v.count };
  });
}
