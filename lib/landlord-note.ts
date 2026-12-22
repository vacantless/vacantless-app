// ============================================================================
// S882e: property memory from a forwarded email. A landlord forwards (or
// auto-forwards) a trade's or a tenant's email to their capture address, and
// Vacantless keeps the durable facts in it: "the shut-off is behind the
// furnace", "the boiler was replaced in 2019".
//
// OFF unless PROPERTY_MEMORY_EMAIL=on.
//
// What is kept: the fact in the model's own words, a short supporting quote
// that is found in the text, which rental or building it is about, and a date.
// What is NEVER kept: the body, the subject, the headers, any address. A fact
// carrying a phone, an email or a tenant's name is dropped.
//
// Who may be read: a sender the landlord confirmed, or an auto-forward from a
// confirmed mailbox whose original sender is a trade or tenant email of this
// account and whose mail proves its own From domain. Nobody else.
//
// Which rental: by rule first (street number and name against the account's
// rentals, one building only; unit words; the sender's own unit), then one
// model call with the id lists. An id not on the lists is dropped; a rule
// match wins over the model. A fact that names no rental is not kept. When
// the text names two buildings nothing is kept and the model is not asked.
// A word like "main" or "back" picks a rental only where it is plainly about
// a unit ("main floor", "the lower tenant", "12 Elm St, basement"), never in
// "main water shut-off" or "call me back".
//
// The same email forwarded twice is read once (the text is recognized by a
// one-way hash), and a fact already kept or set aside never comes back: its
// key is made from the rental, the subject and the quote, not the message.
//
// Rows land unconfirmed (read by AI): grey on the rental's page with Keep,
// Fix and Not useful, and never part of a message until a person keeps them.
// A message read once is never read again.
// Tested in scripts/test-s882e-landlord-note.ts.
// ============================================================================
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aiConfigured, callClaudeText } from "./ai-call";
import { autoForwardSender, isAllowedSenderEmail, isTrustedAutoForward, normalizeSenderEmail, senderAuthPasses } from "./email-ingest";
import { blockedTokensFrom, buildFactPrompt, normalizeFactRead, type FactReadContext } from "./fact-extract";
import type { FactDraft, FactSourceKind } from "./property-facts";

export function emailMemoryOn(): boolean {
  return process.env.PROPERTY_MEMORY_EMAIL === "on";
}

export type NoteUnit = { id: string; address: string | null; building_key: string | null };
export type NoteScope = { propertyId: string | null; buildingKey: string | null; by: "address" | "sender" | null; /** Two buildings matched: nothing may be kept. */ ambiguous?: boolean };

const STREET_SUFFIX = new Set(["st", "street", "ave", "avenue", "av", "rd", "road", "dr", "drive", "blvd", "boulevard", "ct", "crt", "court", "cres", "crescent", "cr", "ln", "lane", "pl", "place", "ter", "terrace", "pkwy", "parkway", "hwy", "highway", "cir", "circle", "sq", "square", "trl", "trail", "way", "e", "w", "n", "s", "east", "west", "north", "south"]);
const UNIT_WORD = "(?:unit|apt|apartment|suite|ste|#)";
// A place word is about a unit only beside one of these, or right after the street address.
const BESIDE = "(?:unit|units|apartment|apt|suite|floor|level|tenant|tenants)";
const PLACE_WORDS = ["basement", "lower", "upper", "main", "ground", "second", "third", "front", "rear", "back"];

function fold(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}
function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "506 Manning Avenue, Unit 2 (Lower), Toronto" gives number "506", street "manning". Null when there is no street number. Pure. */
export function streetOf(address: string | null | undefined): { number: string; street: string } | null {
  const first = fold((address ?? "").split(",")[0]).replace(new RegExp(`\\b${UNIT_WORD}\\s*#?\\s*[a-z0-9-]+`, "g"), " ").replace(/[^a-z0-9\s]/g, " ");
  const m = /^\s*(\d+[a-z]?)\s+(.+)$/.exec(first.replace(/\s+/g, " "));
  if (!m) return null;
  const parts = m[2].trim().split(" ").filter(Boolean);
  while (parts.length > 1 && STREET_SUFFIX.has(parts[parts.length - 1])) parts.pop();
  const street = parts.join(" ");
  return street.length >= 2 ? { number: m[1], street } : null;
}

/** The unit's own label and place words from its address: "Unit 2 (Lower)" gives label "2" and place "lower". Pure. */
export function unitWordsOf(address: string | null | undefined): { label: string | null; places: string[] } {
  const a = fold(address ?? "");
  const m = new RegExp(`(?:\\b(?:unit|apt|apartment|suite|ste)|#)\\s*#?\\s*([a-z0-9-]+)`).exec(a);
  return { label: m ? m[1] : null, places: PLACE_WORDS.filter((w) => new RegExp(`\\b${w}\\b`).test(a)) };
}

/**
 * Which rental or building a text is about, by rule alone. The street number
 * and name must match exactly one building of the account; two buildings
 * matching gives no answer. Inside that building a unit word ("unit 2",
 * "basement") picks the rental when it picks exactly one. With no address in
 * the text, a tenant sender points at their own rental. Pure.
 */
export function resolveScopeFromText(text: string, units: readonly NoteUnit[], senderPropertyIds: readonly string[] = []): NoteScope {
  const t = fold(text).replace(/[^a-z0-9#\s-]/g, " ").replace(/\s+/g, " ");
  // The same text with its punctuation and line ends, for "12 Elm St, basement." against "12 Elm main water".
  const punct = text.toLowerCase().replace(/[ \t]+/g, " ");
  const buildings = new Map<string, NoteUnit[]>();
  for (const u of units) {
    const st = streetOf(u.address);
    if (!st) continue;
    if (!new RegExp(`(?:^|[^a-z0-9])${esc(st.number)}\\s+${esc(st.street).replace(/ /g, "\\s+")}(?:[^a-z0-9]|$)`).test(t)) continue;
    const key = u.building_key || `${st.number} ${st.street}`;
    buildings.set(key, [...(buildings.get(key) ?? []), u]);
  }
  const senderUnit = senderPropertyIds.length === 1 ? senderPropertyIds[0] : null;
  if (buildings.size > 1) return { propertyId: null, buildingKey: null, by: null, ambiguous: true };
  if (buildings.size === 0) {
    const u = senderUnit ? units.find((x) => x.id === senderUnit) : null;
    return u ? { propertyId: u.id, buildingKey: u.building_key ?? null, by: "sender" } : { propertyId: null, buildingKey: null, by: null };
  }
  const [buildingKey, matched] = [...buildings.entries()][0];
  // Every rental of that building, not only the ones whose address line matched.
  const inBuilding = units.filter((u) => (u.building_key || "") === buildingKey || matched.some((m) => m.id === u.id));
  const realKey = inBuilding.find((u) => u.building_key)?.building_key ?? null;
  if (inBuilding.length === 1) return { propertyId: inBuilding[0].id, buildingKey: realKey, by: "address" };
  const named = inBuilding.filter((u) => {
    const w = unitWordsOf(u.address);
    if (w.label && new RegExp(`(?:\\b(?:unit|apt|apartment|suite|ste)|#)\\s*#?\\s*${esc(w.label)}(?:[^a-z0-9]|$)`).test(t)) return true;
    const st = streetOf(u.address);
    return w.places.some((p) => {
      if (new RegExp(`\\b${p}\\s+${BESIDE}\\b|\\b(?:unit|apartment|apt|suite)\\s+${p}\\b`).test(t)) return true;
      if (!st) return false;
      const after = `${esc(st.number)}\\s+${esc(st.street).replace(/ /g, "\\s+")}(?:\\s+[a-z]+\\.?)?\\s*[,(-]?\\s*(?:the\\s+)?${p}`;
      return new RegExp(`(?:^|[^a-z0-9])${after}(?=\\s*(?:[,.;:)\\n]|$)|\\s+${BESIDE}\\b)`).test(punct);
    });
  });
  if (named.length === 1) return { propertyId: named[0].id, buildingKey: realKey, by: "address" };
  if (senderUnit && inBuilding.some((u) => u.id === senderUnit)) return { propertyId: senderUnit, buildingKey: realKey, by: "sender" };
  return { propertyId: null, buildingKey: realKey, by: realKey ? "address" : null };
}

/** The original sender of a message forwarded by hand, from the forwarded block's own From line. Never stored. Pure. */
export function forwardedFrom(text: string): string | null {
  const m = /^[>\s*]*From:\s*[^\n]*?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/im.exec(text);
  return m ? normalizeSenderEmail(m[1]) : null;
}

/** Plain text from an HTML-only message. Pure. */
export function textFromHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;|&rsquo;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .trim();
}

/**
 * Apply the scope rules to what the model proposed. A rule match on a rental
 * wins over the model. With only a building known, the model may pick a
 * rental inside it (the id list sent held only that building). A fact with
 * neither a rental nor a building is not kept. Every fact gets a date. Pure.
 */
export function scopeNoteFacts(facts: readonly FactDraft[], scope: NoteScope, today: string): FactDraft[] {
  const out: FactDraft[] = [];
  const seen = new Set<string>();
  if (scope.ambiguous) return out;
  for (const f of facts) {
    const propertyId = scope.propertyId ?? f.propertyId ?? null;
    const buildingKey = propertyId ? null : scope.buildingKey ?? null;
    if (!propertyId && !buildingKey) continue;
    // The key is the rental, the subject and the quote, not the message: the same email
    // forwarded again lands on the same key, so a fact kept or set aside never comes back.
    const factKey = `a:note:${createHash("sha256").update(`${propertyId ?? `b:${buildingKey}`}|${f.subject}|${fold(f.sourceQuote ?? f.body)}`).digest("hex").slice(0, 40)}`;
    if (seen.has(factKey)) continue;
    seen.add(factKey);
    out.push({ ...f, propertyId, buildingKey, factKey, observedOn: f.observedOn ?? today, audience: "landlord", readBy: "ai" });
  }
  return out;
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(text.slice(a, b + 1));
  } catch {
    return null;
  }
}

export type NoteInput = {
  from: string;
  xForwardedFor: string;
  /** The account's confirmed sender emails. */
  allowlist: string[];
  /** True when the loop or auto-reply check fired. */
  loop: boolean;
  auth: { dkim: string; dkimDomain: string | null; dmarc: string; dmarcFrom: string | null };
  subject: string;
  text: string;
  html: string;
};
export type NoteModel = (args: { system: string; content: string; maxTokens: number }) => Promise<string | null>;
export type NoteHandled = "note_read" | "note_nothing" | "note_duplicate" | "note_unread";
export type NoteResult = { handled: NoteHandled | null; stored: number; calls: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read one forwarded message into property memory. Returns handled null when
 * the message is not ours to read (switch off, sender not trusted, too short),
 * so the caller carries on exactly as before. Makes at most one model call,
 * and none for a message already read. Never throws.
 */
export async function readForwardedNote(admin: SupabaseClient, orgId: string, input: NoteInput, deps: { callModel?: NoteModel; today?: string } = {}): Promise<NoteResult> {
  const none: NoteResult = { handled: null, stored: 0, calls: 0 };
  try {
    if (!emailMemoryOn() || input.loop) return none;
    if (!deps.callModel && !aiConfigured()) return none;
    const handForward = isAllowedSenderEmail(input.from, input.allowlist);
    const mailbox = autoForwardSender(input.xForwardedFor);
    if (!handForward && !(mailbox && isAllowedSenderEmail(mailbox, input.allowlist))) return none;

    const [unitsQ, tradesQ, tenantsQ, tenanciesQ] = await Promise.all([
      admin.from("properties").select("id,address,building_key").eq("organization_id", orgId).is("archived_at", null).limit(500),
      admin.from("trade_contacts").select("id,name,trade_type,email").eq("organization_id", orgId).limit(500),
      admin.from("tenants").select("name,email,tenancy_id").eq("organization_id", orgId).limit(2000),
      admin.from("tenancies").select("id,property_id,status").eq("organization_id", orgId).limit(2000),
    ]);
    if (unitsQ.error || tradesQ.error || tenantsQ.error || tenanciesQ.error) return none;
    const units = (unitsQ.data ?? []) as NoteUnit[];
    const trades = (tradesQ.data ?? []) as { id: string; name: string | null; trade_type: string | null; email: string | null }[];
    const tenants = (tenantsQ.data ?? []) as { name: string | null; email: string | null; tenancy_id: string | null }[];
    const tenancies = (tenanciesQ.data ?? []) as { id: string; property_id: string | null; status: string | null }[];
    const tradeEmails = trades.map((t) => normalizeSenderEmail(t.email)).filter((e): e is string => !!e);
    const tenantEmails = tenants.map((t) => normalizeSenderEmail(t.email)).filter((e): e is string => !!e);

    // An auto-forward is read only from a trade or tenant this account knows, and only with proof of its From.
    if (!handForward && !(isTrustedAutoForward(input.from, input.xForwardedFor, input.allowlist, [...tradeEmails, ...tenantEmails]) && senderAuthPasses(input.from, input.auth))) return none;

    const text = (input.text.trim() || textFromHtml(input.html)).trim();
    if (text.length < 40) return none;

    const original = handForward ? forwardedFrom(text) : normalizeSenderEmail(input.from);
    const isTrade = !!original && tradeEmails.includes(original);
    const isTenant = !!original && tenantEmails.includes(original);
    const sourceKind: FactSourceKind = isTrade ? "trade_message" : isTenant ? "tenant_text" : "email";
    const liveTenancy = new Map(tenancies.filter((t) => t.status === "active" && t.property_id).map((t) => [t.id, t.property_id as string]));
    const senderPropertyIds = isTenant ? [...new Set(tenants.filter((t) => normalizeSenderEmail(t.email) === original && t.tenancy_id && liveTenancy.has(t.tenancy_id)).map((t) => liveTenancy.get(t.tenancy_id as string) as string))] : [];
    // The subject helps find the rental and is read with the text. It is not stored.
    const reading = `${input.subject.trim()}\n${text}`.trim();
    const scope = resolveScopeFromText(reading, units, senderPropertyIds);

    // Claim the text before the model is called, so a replay, a second delivery or the same email
    // forwarded again never pays twice. The claim is a one-way hash of the text; the text is not kept.
    const sourceRef = `note:${createHash("sha256").update(fold(text)).digest("hex")}`;
    const nowIso = new Date().toISOString();
    const { error: claimErr } = await admin
      .from("property_fact_reads")
      .insert({ organization_id: orgId, source_ref: sourceRef, source_hash: createHash("md5").update(sourceRef).digest("hex"), facts_found: 0, read_at: nowIso });
    if (claimErr) return { handled: (claimErr as { code?: string }).code === "23505" ? "note_duplicate" : "note_unread", stored: 0, calls: 0 };
    const release = async () => {
      const { error } = await admin.from("property_fact_reads").delete().eq("organization_id", orgId).eq("source_ref", sourceRef);
      if (error) console.error("[landlord-note] could not release a read:", error.message);
    };

    // Two buildings named: which one a fact belongs to would be a guess. Nothing is kept, the model is not asked.
    if (scope.ambiguous) return { handled: "note_nothing", stored: 0, calls: 0 };

    const listUnits = scope.propertyId ? units.filter((u) => u.id === scope.propertyId) : scope.buildingKey ? units.filter((u) => u.building_key === scope.buildingKey) : units.slice(0, 200);
    const ctx: FactReadContext = {
      text: reading,
      sourceKind,
      sourceRef,
      units: listUnits.map((u) => ({ id: u.id, label: u.address ?? "" })),
      trades: trades.map((t) => ({ id: t.id, name: t.name ?? "", type: t.trade_type })),
      blockedTokens: blockedTokensFrom(tenants.map((t) => t.name)),
      defaultPropertyId: scope.propertyId,
      defaultBuildingKey: scope.buildingKey,
      // A quote must come from the body. The subject helps find the rental and is never quoted or stored.
      quoteText: text,
      neverWholeText: true,
    };
    const prompt = buildFactPrompt(ctx);
    const call: NoteModel = deps.callModel ?? ((a) => callClaudeText(a));
    const reply = await call({ system: prompt.system, content: prompt.content, maxTokens: 900 });
    if (reply == null) {
      // The model did not answer. Let go of the claim so forwarding it again works.
      await release();
      return { handled: "note_unread", stored: 0, calls: 1 };
    }
    const today = deps.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const facts = scopeNoteFacts(normalizeFactRead(parseJson(reply), ctx), scope, today);
    if (facts.length > 0) {
      const { error } = await admin.from("property_facts").upsert(
        facts.map((f) => ({
          organization_id: orgId,
          property_id: f.propertyId,
          building_key: f.buildingKey,
          subject: f.subject,
          body: f.body,
          source_kind: f.sourceKind,
          read_by: "ai",
          source_table: "email",
          source_id: UUID_RE.test(f.sourceId ?? "") ? f.sourceId : null,
          source_quote: f.sourceQuote,
          fact_key: f.factKey,
          observed_on: f.observedOn,
          confidence: f.confidence,
          audience: "landlord",
          updated_at: nowIso,
        })),
        // A proposal a person already kept or set aside is left exactly as it is.
        { onConflict: "organization_id,fact_key", ignoreDuplicates: true },
      );
      if (error) {
        console.error("[landlord-note] facts not saved:", error.message);
        await release();
        return { handled: "note_unread", stored: 0, calls: 1 };
      }
      const { error: countErr } = await admin.from("property_fact_reads").update({ facts_found: facts.length }).eq("organization_id", orgId).eq("source_ref", sourceRef);
      if (countErr) console.error("[landlord-note] read count not saved:", countErr.message);
    }
    return { handled: facts.length > 0 ? "note_read" : "note_nothing", stored: facts.length, calls: 1 };
  } catch (e) {
    console.error("[landlord-note]", e instanceof Error ? e.message : e);
    return none;
  }
}
