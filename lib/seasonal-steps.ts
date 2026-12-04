// S859c: a rental's own steps and photos for a seasonal tenant note.
//
// Vacantless already drafts seasonal tenant notes (lib/compliance-calendar.ts,
// e.g. outdoor water off in the fall). Those are generic. A landlord saves, once
// per rental, how it is done in THAT unit ("close the red handle on the copper
// pipe, not both") with photos from the rental's Documents. Every season the
// draft for whoever lives there carries those steps and photo links, so a new
// tenant gets the same help the last one did. Pure: no DB, no env.

export type SeasonalStepItem = { eventKey: string; label: string; hint: string };

/** The seasonal notes a rental can carry its own steps for, in calendar order. */
export const SEASONAL_STEP_ITEMS: readonly SeasonalStepItem[] = [
  {
    eventKey: "leasing.seasonal_heat_on",
    label: "Switch to heat (fall)",
    hint: "How to set this unit's thermostat to heat, and any furnace switch.",
  },
  {
    eventKey: "leasing.seasonal_water_shutoff",
    label: "Outdoor water off (fall)",
    hint: "Where the valve for the outside tap is and which one to close.",
  },
  {
    eventKey: "leasing.seasonal_water_turnon",
    label: "Outdoor water on (spring)",
    hint: "The same valve, and how to open it again.",
  },
  {
    eventKey: "leasing.seasonal_ac_startup",
    label: "Switch to A/C (spring)",
    hint: "How to set this unit's thermostat to cool, and any A/C switch.",
  },
] as const;

const STEP_KEYS = new Set(SEASONAL_STEP_ITEMS.map((i) => i.eventKey));

export function isSeasonalStepEventKey(key: unknown): key is string {
  return typeof key === "string" && STEP_KEYS.has(key);
}

export const MAX_STEPS_CHARS = 2000;
export const MAX_STEP_PHOTOS = 4;
/** Photo links in a drafted note stay good this long (the draft can wait for approval). */
export const STEP_PHOTO_LINK_SECONDS = 180 * 24 * 3600;

export function cleanSteps(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (!t) return null;
  return t.slice(0, MAX_STEPS_CHARS);
}

/** Keep only photo ids that belong to this rental's image documents, no repeats, capped. */
export function cleanPhotoIds(raw: unknown[], allowedImageIds: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const v of raw) {
    const id = typeof v === "string" ? v.trim() : "";
    if (id && allowedImageIds.has(id) && !out.includes(id)) out.push(id);
    if (out.length >= MAX_STEP_PHOTOS) break;
  }
  return out;
}

export function isImageMime(mime: string | null | undefined): boolean {
  return typeof mime === "string" && mime.startsWith("image/");
}

/**
 * The seasonal note body with this rental's steps and photo links added after
 * the greeting text and before the sign-off. With no steps and no photos the
 * body comes back unchanged.
 */
export function appendRentalSteps(
  body: string,
  steps: string | null | undefined,
  photoUrls: readonly string[],
): string {
  const s = (steps ?? "").trim();
  const urls = photoUrls.filter((u) => typeof u === "string" && u.length > 0);
  if (!s && urls.length === 0) return body;
  const parts: string[] = [];
  if (s) parts.push(`How to do it in your unit:\n${s}`);
  if (urls.length === 1) parts.push(`Photo: ${urls[0]}`);
  else if (urls.length > 1) parts.push(`Photos:\n${urls.map((u, i) => `${i + 1}. ${u}`).join("\n")}`);
  const block = parts.join("\n\n");
  // Put it before the sign-off ("Thanks," or "Thank you,") when the body has one.
  const m = /\n\n(Thanks|Thank you)[,!]?\n/.exec(body);
  if (m) return `${body.slice(0, m.index)}\n\n${block}${body.slice(m.index)}`;
  return `${body}\n\n${block}`;
}
