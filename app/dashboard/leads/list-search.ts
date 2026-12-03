// S857c (REVIEW-S857-UI-DESIGN quick win 1): the ?q= search on Renters and
// Rentals. Pure helpers, so the test can check the filter text the database
// gets. The pages still scope every query to the selected org first; these
// only add an OR of ilike matches on top.

/** Longest search we send to the database. */
export const SEARCH_MAX = 80;

/** The ?q= value, trimmed and short. Empty string when there is none. */
export function cleanSearch(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX);
}

/** "%term%" with LIKE's own characters (\ % _) taken literally. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * One value inside a PostgREST or=(...) list, in double quotes so a comma,
 * a bracket or a dot in the search cannot end the value early.
 */
export function orValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/**
 * Phone numbers are saved in many shapes ("+14165551234", "(416) 555-1234").
 * When the search looks like a number, match its digits in order with
 * anything between them, so the digits alone find the renter. Null when the
 * search is not a number or has fewer than 3 digits.
 */
export function digitsPattern(term: string): string | null {
  if (!/^[\d\s()+.\-]+$/.test(term)) return null;
  const digits = term.replace(/\D/g, "");
  if (digits.length < 3) return null;
  return `%${digits.split("").join("%")}%`;
}

/** Renters: name, email or phone. */
export function renterSearchOr(term: string): string {
  const like = orValue(likePattern(term));
  const parts = [`name.ilike.${like}`, `email.ilike.${like}`, `phone.ilike.${like}`];
  const digits = digitsPattern(term);
  if (digits) parts.push(`phone.ilike.${orValue(digits)}`);
  return parts.join(",");
}

/**
 * Rentals: the address (which carries the unit, e.g. "12 Elm St, Unit 3") and
 * the building (properties.building_key, the street part of the address).
 */
export function rentalSearchOr(term: string): string {
  const like = orValue(likePattern(term));
  return [`address.ilike.${like}`, `building_key.ilike.${like}`].join(",");
}

/** Add ?q= to a list link (or leave it off when there is no search). */
export function withSearch(href: string, q: string): string {
  if (!q) return href;
  const sep = href.includes("?") ? "&" : "?";
  return `${href}${sep}q=${encodeURIComponent(q)}`;
}
