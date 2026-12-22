// ============================================================================
// S882e: property memory, when two things we know disagree. Finds facts about
// the same rental and the same thing that cannot both be true (two furnace
// install years; boiler heat in the ad and a furnace in a typed note; heat
// included against tenant pays heat), and facts that are stale by rule.
// Nothing here changes a row. The screen shows both sides with their source
// and date and the landlord keeps one; the other is marked superseded and
// stays readable as history. Which side is offered first:
//   1. confirmed by a person beats a rule-read row, which beats an unconfirmed AI read
//   2. inside the same level, the newer observed date
//   3. two person-confirmed facts are never ranked: the landlord chooses
// Also the one gate for text that leaves the building: outboundFacts() drops
// anything unconfirmed, superseded, set aside, in an open disagreement, or not
// meant for that reader. Pure. Tested in scripts/test-s882e-fact-conflicts.ts.
// ============================================================================
import type { FactAudience } from "./property-facts";

export type KnownFact = {
  id: string;
  propertyId: string | null;
  buildingKey: string | null;
  subject: string;
  body: string;
  sourceKind: string;
  readBy: string;
  observedOn: string | null;
  confirmedAt: string | null;
  audience: FactAudience;
  sourceTable?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  supersededBy?: string | null;
  dismissedAt?: string | null;
};

export type FactConflict<T extends KnownFact = KnownFact> = {
  a: T;
  b: T;
  /** What they are both about, in plain words: "furnace", "heating". */
  topic: string;
  kind: "year" | "type" | "who_pays";
  /** The side offered first, or null when the landlord must choose unaided. */
  suggestedId: string | null;
  why: string | null;
};

/** Is this fact current: not set aside and not replaced? Pure. */
export function isLiveFact(f: Pick<KnownFact, "supersededBy" | "dismissedAt">): boolean {
  return !f.supersededBy && !f.dismissedAt;
}

/** 3 a person confirmed it; 2 read by rule from the account's own records; 1 an AI read nobody confirmed. Pure. */
export function factTier(f: Pick<KnownFact, "readBy" | "confirmedAt">): 1 | 2 | 3 {
  if (f.readBy === "person") return 3;
  if (f.readBy === "ai") return f.confirmedAt ? 3 : 1;
  return 2;
}

// Counts, histories and free notes are not single-valued, so they cannot disagree.
const NO_CONFLICT_HEADS = new Set(["repairs", "trade", "money", "other", "service", "seasonal", "document", "coverage", "tenancy", "leasing", "amenities", "rules", "access", "safety"]);

/** What a fact is about, for pairing: the item when there is one, else the subject. Null when it cannot disagree. Pure. */
export function topicOf(subject: string): string | null {
  const [head, tail] = subject.split(":");
  if (NO_CONFLICT_HEADS.has(head)) return null;
  return tail || head;
}

const TYPE_WORDS: Record<string, [string, RegExp][]> = {
  heating: [
    ["boiler", /\bboiler|radiators?\b/i],
    ["forced_air", /\bforced[\s-]air|furnace\b/i],
    ["baseboard", /\bbaseboards?\b/i],
    ["heat_pump", /\bheat[\s-]pump\b/i],
    ["radiant", /\bradiant\b/i],
  ],
  cooling: [
    ["none", /\bno (?:air conditioning|air conditioner|a\/?c)\b/i],
    ["central", /\bcentral\b/i],
    ["window", /\bwindow\b/i],
    ["ductless", /\bductless|mini[\s-]?split\b/i],
    ["sleeve", /\bsleeve\b/i],
  ],
  laundry: [
    ["none", /\bno laundry\b/i],
    ["in_unit", /\bin the unit|in[\s-]suite|ensuite|in[\s-]unit\b/i],
    ["shared", /\bshared|in the building|coin\b/i],
  ],
};
const YEAR_RE = /\b(?:install(?:ed)?|replaced|new|put in|built|bought|purchased|from)(?:\s+(?:in|around|about))?\s+((?:19|20)\d{2})\b/gi;
const UTILITIES: [string, RegExp][] = [["heat", /\bheat(?:ing)?\b/i], ["hydro", /\bhydro|electricity|electric\b/i], ["water", /\bwater\b/i]];

type Claims = { years: Set<number>; types: Set<string>; pays: Map<string, "landlord" | "tenant"> };

/** The checkable things one fact says. Pure. */
export function claimsOf(topic: string, body: string): Claims {
  const out: Claims = { years: new Set(), types: new Set(), pays: new Map() };
  for (const m of body.matchAll(YEAR_RE)) out.years.add(Number(m[1]));
  for (const [name, re] of TYPE_WORDS[topic] ?? []) if (re.test(body)) out.types.add(name);
  // "No air conditioning" also contains no other cooling word by design; "none" wins alone.
  if (out.types.has("none")) out.types = new Set(["none"]);
  if (topic === "utilities") {
    for (const sentence of body.split(/(?<=\.)\s+/)) {
      const side = /\btenants? pays?|not included|extra\b/i.test(sentence) ? "tenant" : /\bincluded|landlord pays\b/i.test(sentence) ? "landlord" : null;
      if (!side) continue;
      for (const [u, re] of UTILITIES) if (re.test(sentence)) out.pays.set(u, side);
    }
  }
  return out;
}

function disjoint<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  for (const v of a) if (b.has(v)) return false;
  return true;
}

// One typed row per real thing: two furnaces, two fridges, two detectors are two rows, not a disagreement.
const ITEM_TABLES = new Set(["unit_equipment", "unit_appliances", "unit_detectors"]);
function isItemRow(f: KnownFact): boolean {
  return f.readBy === "rule" && ITEM_TABLES.has(f.sourceTable ?? "");
}

function scopeOf(f: KnownFact): string {
  return f.propertyId ? `p:${f.propertyId}` : `b:${f.buildingKey ?? ""}`;
}

/** Which side to offer first, and why, or null when the landlord must choose unaided. Pure. */
export function suggestKeep(a: KnownFact, b: KnownFact): { id: string; why: string } | null {
  const ta = factTier(a);
  const tb = factTier(b);
  if (ta !== tb) {
    const win = ta > tb ? a : b;
    const lose = ta > tb ? b : a;
    if (factTier(win) === 3) return { id: win.id, why: "You confirmed this one." };
    return { id: win.id, why: lose.readBy === "ai" ? "The other one was read by AI." : "This one is from your records." };
  }
  // Two facts a person stands behind: never ranked for them.
  if (ta === 3) return null;
  const da = a.observedOn ?? "";
  const db = b.observedOn ?? "";
  if (da && db && da !== db) return { id: da > db ? a.id : b.id, why: "This one is newer." };
  return null;
}

/**
 * Pairs of current facts on the same rental (or the same building) and the
 * same thing that cannot both be true. A unit fact is never set against a
 * building fact. Two rows from the equipment, appliance or detector lists are
 * two real things and never disagree. Where a rental has two of something (two
 * furnaces), a year said about "the furnace" cannot be pinned on either, so no
 * year disagreement is raised for it at all. Same input, same order. Pure.
 */
export function findConflicts<T extends KnownFact>(facts: readonly T[]): FactConflict<T>[] {
  const groups = new Map<string, T[]>();
  for (const f of facts) {
    if (!isLiveFact(f) || (!f.propertyId && !f.buildingKey)) continue;
    const topic = topicOf(f.subject);
    if (!topic) continue;
    const k = `${scopeOf(f)}|${topic}`;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const out: FactConflict<T>[] = [];
  for (const [k, list] of [...groups.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
    if (list.length < 2) continue;
    const topic = k.slice(k.indexOf("|") + 1);
    const sorted = [...list].sort((x, y) => x.id.localeCompare(y.id));
    const severalItems = sorted.filter(isItemRow).length >= 2;
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (isItemRow(a) && isItemRow(b)) continue;
        const ca = claimsOf(topic, a.body);
        const cb = claimsOf(topic, b.body);
        let kind: FactConflict["kind"] | null = null;
        if (!severalItems && disjoint(ca.years, cb.years)) kind = "year";
        else if (disjoint(ca.types, cb.types)) kind = "type";
        else if ([...ca.pays].some(([u, side]) => cb.pays.has(u) && cb.pays.get(u) !== side)) kind = "who_pays";
        if (!kind) continue;
        const s = suggestKeep(a, b);
        out.push({ a, b, topic: topic.replace(/_/g, " "), kind, suggestedId: s?.id ?? null, why: s?.why ?? null });
      }
    }
  }
  return out;
}

function daysBetween(fromIso: string | null | undefined, today: string): number | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(fromIso ?? "");
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(today);
  if (!a || !b) return null;
  return Math.floor((Date.UTC(+b[1], +b[2] - 1, +b[3]) - Date.UTC(+a[1], +a[2] - 1, +a[3])) / 86_400_000);
}

export const STALE_UNCONFIRMED_DAYS = 60;
export const STALE_HEARSAY_DAYS = 730;
const HEARSAY = new Set(["email", "tenant_text", "trade_message"]);

/**
 * Facts that are stale by rule: an AI read nobody confirmed in 60 days, and
 * something a tenant, a trade or an email said more than two years ago.
 * Rule-read rows are rewritten every day, so they are never stale. Pure.
 */
export function staleFacts<T extends KnownFact>(facts: readonly T[], today: string): { fact: T; why: string }[] {
  const out: { fact: T; why: string }[] = [];
  for (const f of facts) {
    if (!isLiveFact(f) || f.readBy === "rule") continue;
    if (f.readBy === "ai" && !f.confirmedAt) {
      const age = daysBetween(f.createdAt, today);
      if (age != null && age > STALE_UNCONFIRMED_DAYS) out.push({ fact: f, why: "Nobody has confirmed this in two months." });
      continue;
    }
    if (HEARSAY.has(f.sourceKind)) {
      const age = daysBetween(f.observedOn ?? f.createdAt, today);
      if (age != null && age > STALE_HEARSAY_DAYS) out.push({ fact: f, why: "This is more than two years old. Check it still holds." });
    }
  }
  return out;
}

const AUDIENCE_SEES: Record<FactAudience, FactAudience[]> = { landlord: ["landlord", "trade", "tenant"], trade: ["trade", "tenant"], tenant: ["tenant"] };

/**
 * The only facts that may feed text sent to someone. Left out: anything not
 * confirmed, replaced, set aside, not meant for this reader, or on either
 * side of an open disagreement between two CONFIRMED facts. An unconfirmed
 * AI read is never sent, and it never silences a confirmed fact either. Pure.
 */
export function outboundFacts<T extends KnownFact>(facts: readonly T[], audience: FactAudience): T[] {
  const open = new Set<string>();
  for (const c of findConflicts(facts.filter((f) => !!f.confirmedAt))) {
    open.add(c.a.id);
    open.add(c.b.id);
  }
  return facts.filter((f) => isLiveFact(f) && !!f.confirmedAt && AUDIENCE_SEES[audience].includes(f.audience) && !open.has(f.id));
}

/** The facts as lines for a draft or a prompt, through the outbound gate. Pure. */
export function factsPromptText(facts: readonly KnownFact[], audience: FactAudience, limit = 12): string {
  return outboundFacts(facts, audience)
    .slice(0, limit)
    .map((f) => `- ${f.body}`)
    .join("\n");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "You corrected this on Dec 3, 2026." for a replaced fact, from the day it was replaced (Toronto). Pure. */
export function correctedLine(f: Pick<KnownFact, "supersededBy" | "updatedAt">): string | null {
  if (!f.supersededBy || !f.updatedAt) return null;
  const t = new Date(f.updatedAt);
  if (Number.isNaN(t.getTime())) return null;
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(t).split("-");
  return `You corrected this on ${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}.`;
}

/** "Dec 3, 2026" for the date beside each side of a disagreement, or null. Pure. */
export function factDate(f: Pick<KnownFact, "observedOn" | "createdAt">): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f.observedOn ?? f.createdAt ?? "");
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
}
