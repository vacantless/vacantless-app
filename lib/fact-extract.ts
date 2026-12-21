// ============================================================================
// S881s: property memory, the AI half (pure part). Reads text the account
// already holds (an ad description, a note on a job, a tenant's repair text)
// and proposes durable facts about the building or unit. Every proposal must
// carry a quote found in the text, may use only ids it was given, and is
// dropped if it names a person or carries a phone or email. Proposals are
// stored UNCONFIRMED and never feed a message that goes out until a person
// keeps them. Spec: S881 report I, slice 2. The model call is in
// lib/fact-extract-server.ts. Tested in scripts/test-s881s-fact-extract.ts.
// ============================================================================
import { createHash } from "node:crypto";
import { FACT_SUBJECTS, type FactDraft, type FactSourceKind } from "./property-facts";

export type FactReadContext = {
  text: string;
  sourceKind: FactSourceKind;
  /** "table:id:column", the text's own address; part of each proposal's key. */
  sourceRef: string;
  units: { id: string; label: string }[];
  trades: { id: string; name: string; type: string | null }[];
  /** Words that must never appear in a fact: the account's tenant name parts. */
  blockedTokens: string[];
  defaultPropertyId: string | null;
  defaultBuildingKey: string | null;
};

export const FACT_READ_MAX_CHARS = 6000;
export const FACT_READ_MAX_FACTS = 8;

export const FACT_READ_SYSTEM =
  "You read text about a rental property for the landlord's own records. Reply with JSON only. " +
  "Extract durable facts about the building, the unit, its equipment, access, utilities, parking, rules, recurring problems, and which trade did what. " +
  "A durable fact will still be true next month. Skip greetings, scheduling, rent amounts, opinions, and anything about a person: " +
  "no names, phone numbers, email addresses, health, family, income or behaviour. " +
  "Every fact needs a quote copied exactly from the text, 160 characters or fewer, that supports it. " +
  "Use only ids from the lists provided. If the text does not say which unit, use null. " +
  'If nothing is durable, return {"facts":[]}. Return at most 8 facts. ' +
  'Shape: {"facts":[{"subject":"one of the subjects given","item":"short noun or null","body":"one plain sentence, 200 characters or fewer","quote":"exact text","property_id":"id or null","trade_contact_id":"id or null","observed_on":"YYYY-MM-DD or null","confidence":0}]}';

/** What is sent to the model. The text is cut to a fixed length. Pure. */
export function buildFactPrompt(ctx: FactReadContext): { system: string; content: string } {
  return {
    system: FACT_READ_SYSTEM,
    content: JSON.stringify({
      source_kind: ctx.sourceKind,
      subjects: FACT_SUBJECTS.filter((s) => !["money", "tenancy", "leasing", "document"].includes(s)),
      units: ctx.units,
      trades: ctx.trades,
      text: ctx.text.slice(0, FACT_READ_MAX_CHARS),
    }),
  };
}

export function textHash(text: string): string {
  return createHash("md5").update(text).digest("hex");
}

function fold(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;

/** Does this text name a person's contact, or one of the blocked names? Pure. */
export function carriesPersonDetail(text: string, blockedTokens: readonly string[]): boolean {
  if (EMAIL_RE.test(text) || PHONE_RE.test(text)) return true;
  const words = new Set(fold(text).replace(/[^a-z0-9\s'-]/g, " ").split(/[\s'-]+/).filter(Boolean));
  return blockedTokens.some((t) => {
    const k = fold(t);
    return k.length >= 3 && words.has(k);
  });
}

/** Name parts to block, from the account's tenant names. Short words and common unit words are left out. Pure. */
export function blockedTokensFrom(names: readonly (string | null | undefined)[]): string[] {
  const skip = new Set(["the", "and", "unit", "main", "upper", "lower", "tenant", "test"]);
  const out = new Set<string>();
  for (const n of names) for (const w of fold(n ?? "").replace(/[^a-z\s'-]/g, " ").split(/[\s'-]+/)) if (w.length >= 3 && !skip.has(w)) out.add(w);
  return [...out];
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/**
 * Turn the model's reply into proposals, keeping only what can be checked.
 * Dropped: a subject not on the list; a quote not found in the text; anything
 * that names a person or carries a phone or email. An id not on the lists sent
 * becomes null. The model never sets who may see a fact. Pure.
 */
export function normalizeFactRead(raw: unknown, ctx: FactReadContext): FactDraft[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { facts?: unknown }).facts) ? ((raw as { facts: unknown[] }).facts) : [];
  const haystack = fold(ctx.text.slice(0, FACT_READ_MAX_CHARS));
  const unitIds = new Set(ctx.units.map((u) => u.id));
  const out: FactDraft[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= FACT_READ_MAX_FACTS) break;
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const head = str(o.subject, 24).toLowerCase();
    if (!(FACT_SUBJECTS as readonly string[]).includes(head) || ["money", "tenancy", "leasing", "document"].includes(head)) continue;
    const body = str(o.body, 200);
    const quote = str(o.quote, 160);
    if (body.length < 3 || quote.length < 3) continue;
    if (!haystack.includes(fold(quote))) continue;
    if (carriesPersonDetail(body, ctx.blockedTokens) || carriesPersonDetail(quote, ctx.blockedTokens)) continue;
    const itemSlug = str(o.item, 40).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const subject = itemSlug ? `${head}:${itemSlug}` : head;
    const pid = typeof o.property_id === "string" && unitIds.has(o.property_id) ? o.property_id : ctx.defaultPropertyId;
    const factKey = `a:${ctx.sourceRef}:${createHash("sha256").update(`${subject}|${fold(quote)}`).digest("hex").slice(0, 16)}`.slice(0, 240);
    if (seen.has(factKey)) continue;
    seen.add(factKey);
    const conf = typeof o.confidence === "number" && Number.isFinite(o.confidence) ? Math.max(0, Math.min(100, Math.round(o.confidence))) : 50;
    const observed = /^\d{4}-\d{2}-\d{2}$/.test(str(o.observed_on, 10)) ? str(o.observed_on, 10) : null;
    out.push({
      propertyId: pid,
      buildingKey: pid ? null : ctx.defaultBuildingKey,
      subject,
      body,
      sourceKind: ctx.sourceKind,
      readBy: "ai",
      sourceTable: ctx.sourceRef.split(":")[0] || null,
      sourceId: ctx.sourceRef.split(":")[1] || null,
      sourceQuote: quote,
      factKey,
      observedOn: observed,
      confidence: conf,
      // What a tenant or a trade wrote is for the landlord until a person says otherwise.
      audience: "landlord",
    });
  }
  return out;
}
