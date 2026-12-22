// ============================================================================
// S882e: property memory, what has been spent. Read by rule from job costs and
// from expenses, per rental or building and kind of cost:
//   "Plumbing: 3 jobs since Mar 2026, $1,240 in total. Last Nov 12, 2026 by Keystone Heating."
// and, where one payee was paid more than once, what they charged each time.
// One invoice is counted once, but only when the records tie the two together:
// the expense is the job's amount (or the amount plus HST), it is not filed on
// a different rental, it is dated near the job, AND it was paid to the trade
// that did the job. With no such tie the two are kept apart and the line says
// one bill may be a job already counted. Guessing either way would be wrong.
// An expense with no rental and no building is left out and counted, because
// saying which building it belongs to would be a guess.
// Bodies never carry a tenant's name: a payee that matches one is not named.
// Pure. The writer is lib/property-facts-server. Tested in
// scripts/test-s882e-spend-facts.ts.
// ============================================================================
import { deriveFacts, factText, md5, type FactDraft, type FactProperty, type FactSnapshot, type FactTrade, type FactWorkOrder } from "./property-facts";
import { carriesPersonDetail } from "./fact-extract";

const { words, cap, dollars, monthYear, day, slug, scopeKey, draft } = factText;

type Str = string | null | undefined;
type Num = number | null | undefined;

export type FactExpense = { id: string; property_id: Str; building_key: Str; category: Str; amount_cents: Num; incurred_on: Str; merchant: Str };
export type SpendWorkOrder = FactWorkOrder;
export type SpendInput = {
  properties: FactProperty[];
  workOrders: SpendWorkOrder[];
  expenses: FactExpense[];
  trades: FactTrade[];
  /** Tenant name parts for this account. A payee matching one is never named. */
  blockedTokens?: readonly string[];
};
export type SpendStats = {
  /** Expenses left out because they name no rental and no building. */
  skippedUnscoped: number;
  skippedUnscopedCents: number;
  /** Expenses folded into a job cost because they are the same bill. */
  mergedInvoices: number;
  /** Expenses that look like a job's bill but nothing ties them to it. Counted on their own, and said so. */
  possibleDuplicates: number;
};

/** Expense kinds that can be the bill for a repair job. */
const JOB_BILL_CATEGORIES = new Set(["maintenance", "supplies", "professional", "other"]);
const JOB_LABEL: Record<string, string> = { hvac: "heating and cooling", doors_locks: "doors and locks" };
const BILL_LABEL: Record<string, string> = { property_tax: "property tax", condo_fees: "condo fees", professional: "professional fees", other: "other costs" };
const HST = 1.13;
const BILL_WINDOW_BEFORE_DAYS = 7;
const BILL_WINDOW_AFTER_DAYS = 60;

/** A payee name that is safe to show, or null. Never a tenant's name, a phone or an email. Pure. */
export function safePayee(name: Str, blockedTokens: readonly string[] = []): string | null {
  const n = words(name).slice(0, 80);
  // Bank lines are all capitals, so a two-letter name part is matched in any letter case.
  if (n.length < 2 || carriesPersonDetail(n, blockedTokens, { anyCase: true })) return null;
  return n;
}

const PAYEE_FILLER = new Set(["the", "and", "inc", "ltd", "llc", "co", "corp", "company", "limited", "services", "service", "plumbing", "heating", "cooling", "electric", "electrical", "repair", "repairs", "contracting", "construction", "maintenance", "home", "group", "canada", "toronto", "ontario", "payment", "purchase", "pos", "etransfer", "transfer"]);
function payeeTokens(name: Str): Set<string> {
  return new Set((name ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((t) => t.length >= 3 && !PAYEE_FILLER.has(t)));
}
/** "same" when the two names share a distinctive word, "differ" when both are known and share none, "unknown" otherwise. Pure. */
export function comparePayees(a: Str, b: Str): "same" | "differ" | "unknown" {
  const ta = payeeTokens(a);
  const tb = payeeTokens(b);
  if (ta.size === 0 || tb.size === 0) return "unknown";
  for (const t of ta) if (tb.has(t)) return "same";
  return "differ";
}

function dayNumber(iso: Str): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000) : null;
}

type Entry = { propertyId: string | null; buildingKey: string | null; category: string; kind: "job" | "bill"; cents: number; date: string; payee: string | null; maybeJob?: boolean };

/**
 * Every paid item for one account, each bill once where the records allow it.
 *
 * An expense is a candidate for a job's bill when it is of a kind that can be
 * a repair bill, its amount is the job cost (or the cost plus 13% HST), it is
 * dated from a week before the job was reported to 60 days after it finished,
 * and it is not filed somewhere else: an expense on another rental is never
 * the bill for this one, and neither is one paid to a different payee.
 *
 * A candidate is folded into the job only when the payee ties them (the
 * expense was paid to the trade on the job). Otherwise it stays its own bill,
 * marked "may be a job already counted": two visits at the same price a week
 * apart look exactly like one visit and its bill, and the data cannot tell.
 * One bill that is the sum of every costed job in a rental in its window (one
 * $200 invoice for two $100 jobs) is folded into them, unless a payee differs.
 * An expense that names no place is folded only on a payee tie, and is
 * otherwise left out as before. Pure.
 */
export function spendEntries(input: SpendInput): { entries: Entry[]; stats: SpendStats } {
  const live = new Map(input.properties.filter((p) => !p.archived_at).map((p) => [p.id, p]));
  const liveBuildings = new Set([...live.values()].map((p) => p.building_key ?? "").filter(Boolean));
  const allBuilding = new Map(input.properties.map((p) => [p.id, p.building_key ?? null]));
  const tradeName = new Map(input.trades.map((t) => [t.id, t.name]));
  const blocked = input.blockedTokens ?? [];
  const stats: SpendStats = { skippedUnscoped: 0, skippedUnscopedCents: 0, mergedInvoices: 0, possibleDuplicates: 0 };
  const entries: Entry[] = [];
  const used = new Set<string>();
  const maybe = new Set<string>();
  const expenses = input.expenses.filter((e) => (e.amount_cents ?? 0) > 0);

  type Job = { w: SpendWorkOrder; pid: string | null; bkey: string | null; cost: number; from: number | null; to: number | null; trade: Str; paid: number | null; merchant: Str };
  const jobs: Job[] = input.workOrders
    .filter((w) => (w.status ?? "") !== "cancelled" && (w.cost_cents ?? 0) > 0)
    .sort((a, b) => (a.completed_on ?? a.reported_on ?? "").localeCompare(b.completed_on ?? b.reported_on ?? "") || a.id.localeCompare(b.id))
    .map((w) => {
      const pid = w.property_id && live.has(w.property_id) ? w.property_id : null;
      return { w, pid, bkey: pid ? live.get(pid)?.building_key ?? null : w.building_key ?? (w.property_id ? allBuilding.get(w.property_id) ?? null : null), cost: w.cost_cents as number, from: dayNumber(w.reported_on ?? w.completed_on), to: dayNumber(w.completed_on ?? w.reported_on), trade: w.trade_contact_id ? tradeName.get(w.trade_contact_id) : null, paid: null, merchant: null };
    });
  const amountFits = (amount: number, cost: number): "exact" | "tax" | null => (amount === cost ? "exact" : Math.abs(amount - Math.round(cost * HST)) <= 1 ? "tax" : null);
  const inWindow = (e: FactExpense, j: Job) => {
    const d = dayNumber(e.incurred_on);
    return d != null && j.from != null && j.to != null && d >= j.from - BILL_WINDOW_BEFORE_DAYS && d <= j.to + BILL_WINDOW_AFTER_DAYS;
  };
  /** 0 same rental, 1 same building, 2 names no place, null filed somewhere else. */
  const place = (e: FactExpense, j: Job): 0 | 1 | 2 | null => {
    if (e.property_id) {
      // Both name a rental: they must be the same one. A building-wide job may be billed on one of its rentals.
      if (j.w.property_id) return e.property_id === j.w.property_id ? 0 : null;
      return !!j.bkey && allBuilding.get(e.property_id) === j.bkey ? 1 : null;
    }
    if (e.building_key) return !!j.bkey && e.building_key === j.bkey ? 1 : null;
    return 2;
  };

  // 1. One expense, one job.
  for (const j of jobs) {
    let best: { e: FactExpense; rank: number; tied: boolean } | null = null;
    for (const e of expenses) {
      if (used.has(e.id) || !JOB_BILL_CATEGORIES.has((e.category ?? "").trim())) continue;
      const fit = amountFits(e.amount_cents as number, j.cost);
      const where = place(e, j);
      if (!fit || where == null || !inWindow(e, j)) continue;
      const payee = comparePayees(j.trade, e.merchant);
      if (payee === "differ") continue;
      // An expense that names no place is the same bill only at the exact amount and on a payee tie.
      if (where === 2 && (fit !== "exact" || payee !== "same")) continue;
      const tied = payee === "same";
      const rank = (tied ? 0 : 10_000) + where * 1000 + Math.abs((dayNumber(e.incurred_on) as number) - (j.to as number));
      if (!best || rank < best.rank) best = { e, rank, tied };
    }
    if (!best) continue;
    if (best.tied) {
      used.add(best.e.id);
      stats.mergedInvoices++;
      j.paid = Math.max(j.cost, best.e.amount_cents as number); // what left the bank, tax in
      j.merchant = best.e.merchant;
    } else {
      maybe.add(best.e.id);
    }
  }
  // 2. One bill for several jobs: it equals every costed job of that rental (or building) in its window, added up.
  for (const e of expenses) {
    if (used.has(e.id) || !JOB_BILL_CATEGORIES.has((e.category ?? "").trim()) || (!e.property_id && !e.building_key)) continue;
    const group = jobs.filter((j) => j.paid == null && place(e, j) != null && inWindow(e, j) && comparePayees(j.trade, e.merchant) !== "differ");
    if (group.length < 2) continue;
    if (!amountFits(e.amount_cents as number, group.reduce((sum, j) => sum + j.cost, 0))) continue;
    used.add(e.id);
    maybe.delete(e.id);
    stats.mergedInvoices++;
    const scale = (e.amount_cents as number) / group.reduce((sum, j) => sum + j.cost, 0);
    for (const j of group) {
      j.paid = Math.round(j.cost * scale);
      j.merchant = e.merchant;
    }
  }
  for (const j of jobs) {
    if (!j.pid && !(j.bkey && liveBuildings.has(j.bkey))) continue;
    const payee = safePayee(j.trade, blocked) ?? (j.trade ? null : safePayee(j.merchant, blocked));
    entries.push({ propertyId: j.pid, buildingKey: j.bkey, category: (j.w.category ?? "").trim() || "general", kind: "job", cents: j.paid ?? j.cost, date: (j.w.completed_on ?? j.w.reported_on ?? "").slice(0, 10), payee });
  }
  for (const e of expenses) {
    if (used.has(e.id)) continue;
    const pid = e.property_id && live.has(e.property_id) ? e.property_id : null;
    const bkey = pid ? live.get(pid)?.building_key ?? null : e.building_key && liveBuildings.has(e.building_key) ? e.building_key : null;
    if (!pid && !bkey) {
      // On an archived rental: left out without comment. Naming no place at all: counted.
      if (!e.property_id && !e.building_key) {
        stats.skippedUnscoped++;
        stats.skippedUnscopedCents += e.amount_cents as number;
      }
      continue;
    }
    const maybeJob = maybe.has(e.id);
    if (maybeJob) stats.possibleDuplicates++;
    entries.push({ propertyId: pid, buildingKey: bkey, category: (e.category ?? "").trim() || "other", kind: "bill", cents: e.amount_cents as number, date: (e.incurred_on ?? "").slice(0, 10), payee: safePayee(e.merchant, blocked), maybeJob });
  }
  return { entries, stats };
}

function labelFor(category: string, kind: "job" | "bill"): string {
  return kind === "job" ? JOB_LABEL[category] ?? words(category) : BILL_LABEL[category] ?? words(category);
}

/** The spend facts for one account. Same input, same keys. Pure. */
export function spendFacts(input: SpendInput): { facts: FactDraft[]; stats: SpendStats } {
  const { entries, stats } = spendEntries(input);
  type Agg = { propertyId: string | null; buildingKey: string | null; category: string; kind: "job" | "bill"; list: Entry[] };
  const aggs = new Map<string, Agg>();
  for (const en of entries) {
    const k = `${scopeKey(en.propertyId, en.buildingKey)}:${en.kind}:${en.category}`;
    const a = aggs.get(k) ?? { propertyId: en.propertyId, buildingKey: en.buildingKey, category: en.category, kind: en.kind, list: [] };
    a.list.push(en);
    aggs.set(k, a);
  }
  const facts: FactDraft[] = [];
  for (const a of aggs.values()) {
    const list = [...a.list].sort((x, y) => x.date.localeCompare(y.date));
    const n = list.length;
    const total = list.reduce((s, e) => s + e.cents, 0);
    const last = list[n - 1];
    const first = list.find((e) => e.date) ?? list[0];
    const label = labelFor(a.category, a.kind);
    // Only jobs with a cost on them are counted here, and the line says so.
    const noun = a.kind === "job" ? (n === 1 ? "job with a cost" : "jobs with a cost") : n === 1 ? "bill" : "bills";
    const doubt = list.filter((e) => e.maybeJob).length;
    const caution = doubt === 0 ? "" : doubt === 1 ? " 1 bill may be a job already counted." : ` ${doubt} bills may be jobs already counted.`;
    const who = last.payee ? (a.kind === "job" ? ` by ${last.payee}` : `, paid to ${last.payee}`) : "";
    const body =
      (n === 1
        ? `${cap(label)}: 1 ${noun}${last.date ? ` on ${day(last.date)}` : ""}, ${dollars(total)}${who}.`
        : `${cap(label)}: ${n} ${noun}${monthYear(first.date) ? ` since ${monthYear(first.date)}` : ""}, ${dollars(total)} in total.${last.date ? ` Last ${day(last.date)}${who}.` : ""}`) + caution;
    const scope = scopeKey(a.propertyId, a.buildingKey);
    const base = { propertyId: a.propertyId, buildingKey: a.buildingKey, subject: `money:${slug(a.category)}`, sourceKind: a.kind === "job" ? ("work_order" as const) : ("system" as const), sourceTable: a.kind === "job" ? "work_orders" : "expenses", observedOn: last.date || null, audience: "landlord" as const };
    facts.push(draft({ ...base, body, factKey: `r:spend:${scope}:${slug(a.category)}` }));
    // What one payee charged each time, when they were paid here more than once.
    const byPayee = new Map<string, Entry[]>();
    for (const e of list) if (e.payee) byPayee.set(e.payee.toLowerCase(), [...(byPayee.get(e.payee.toLowerCase()) ?? []), e]);
    for (const [key, mine] of byPayee) {
      if (mine.length < 2) continue;
      const low = Math.min(...mine.map((e) => e.cents));
      const high = Math.max(...mine.map((e) => e.cents));
      const sum = mine.reduce((s, e) => s + e.cents, 0);
      const range = low === high ? `${dollars(low)} each time` : `${dollars(low)} to ${dollars(high)} each`;
      const since = monthYear(mine.find((e) => e.date)?.date);
      facts.push(draft({ ...base, body: `${mine[0].payee}: ${mine.length} ${a.kind === "job" ? `paid ${label} jobs` : `${label} bills`} here${since ? ` since ${since}` : ""}. ${cap(range)}, ${dollars(sum)} in total.`, factKey: `r:spend:${scope}:${slug(a.category)}:${md5(key)}`, observedOn: mine[mine.length - 1].date || null }));
    }
  }
  return { facts, stats };
}

/**
 * Every rule-read fact for one account: the facts of lib/property-facts plus
 * the spend facts. Where a spend line exists for a rental and kind of repair,
 * the repairs line stops saying what was spent, so each dollar figure is
 * stated in one place only. Pure.
 */
export function deriveAllFacts(s: FactSnapshot & { expenses?: FactExpense[]; blockedTokens?: readonly string[] }): { facts: FactDraft[]; stats: SpendStats } {
  const spend = spendFacts({ properties: s.properties, workOrders: s.workOrders, expenses: s.expenses ?? [], trades: s.trades, blockedTokens: s.blockedTokens });
  const spendKeys = new Set(spend.facts.map((f) => f.factKey));
  const base = deriveFacts(s).map((f) => {
    if (!f.factKey.startsWith("r:repairs:")) return f;
    return spendKeys.has(f.factKey.replace(/^r:repairs:/, "r:spend:")) ? { ...f, body: f.body.replace(/ \$[\d,.]+ spent\.$/, "") } : f;
  });
  const byKey = new Map<string, FactDraft>();
  for (const f of [...base, ...spend.facts]) byKey.set(f.factKey, f);
  return { facts: [...byKey.values()], stats: spend.stats };
}
