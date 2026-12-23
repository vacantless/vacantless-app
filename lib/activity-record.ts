// ============================================================================
// S884a: the activity record. What got done on an account, and by whom, read
// from rows the app already keeps. Six states:
//   done_vacantless   finished by Vacantless without the landlord
//   done_you          finished by the landlord (or their team)
//   waiting_other     waiting on a tenant, renter or trade
//   waiting_approval  waiting for the landlord's yes
//   scheduled         set for a later day
//   needs_you         failed, late, urgent or stuck: the landlord has to step in
//
// Rules (Noam, 2026-12-22): count outcomes only. No retries, no duplicate
// events, no internal steps. Every counted item names the one row it came
// from and links to the page that shows it, so anyone can check it.
//
// A thing is "done by Vacantless" only when the row itself proves it:
//   - rent with source rotessa or stripe, or an e-Transfer row carrying the
//     note the automatic recorder writes (lib/etransfer-autopost.ts). A bank
//     row or a held e-Transfer the landlord confirmed is the landlord's;
//   - an inquiry whose row carries the rental site's message key;
//   - a viewing time the renter picked from an offer (viewing_offers row
//     accepted, pointing at the viewing).
// What cannot be proven from a row is left out, not guessed. Not counted yet:
// replies to renters (the messages table does not say who wrote a reply),
// viewings booked on the booking page (the row does not say who booked), and
// reminders (a reminder is a step, not an outcome).
//
// A read model, like lib/matters.ts: nothing is saved. Pure; the loader is
// lib/activity-record-server.ts. Tested in scripts/test-s884a-activity-record.ts.
// ============================================================================
import type { Matter, MatterAct } from "./matters";

export type ActivityState = "done_vacantless" | "done_you" | "waiting_other" | "waiting_approval" | "scheduled" | "needs_you";

export type ActivityKind = "rent" | "inquiry" | "viewing" | "repair" | "legal" | "open";

export type ActivityItem = {
  /** Stable: the source table and row decide it. Two items never share a key. */
  key: string;
  state: ActivityState;
  kind: ActivityKind;
  /** One plain sentence. */
  what: string;
  /** Where an open item stands now ("Riverside quoted $165"). */
  detail: string | null;
  /** YYYY-MM-DD in the account's day, when one applies. */
  day: string | null;
  urgent: boolean;
  /** The one row this item was read from. */
  source: { table: string; id: string };
  /** The page that shows that row. */
  href: string;
  /** The button's words for an open item. */
  nextLabel: string | null;
  /** S884b: what the landlord can do about it in place. Null for most items. */
  act: MatterAct | null;
};

export const ACTIVITY_STATE_LABEL: Record<ActivityState, string> = {
  done_vacantless: "Done for you",
  done_you: "Done by you",
  waiting_other: "Waiting on someone else",
  waiting_approval: "Waiting for your yes",
  scheduled: "Coming up",
  needs_you: "Needs you",
};

/** The start of the note the automatic e-Transfer recorder writes (lib/etransfer-autopost.ts autopostNote). */
export const AUTOPOST_NOTE_START = "Recorded automatically from a forwarded e-Transfer";

/** True only when the rent row itself proves nobody recorded it by hand. */
export function rentRecordedByItself(p: { source: string | null; note: string | null }): boolean {
  if (p.source === "rotessa" || p.source === "stripe") return true;
  return p.source === "etransfer" && (p.note ?? "").startsWith(AUTOPOST_NOTE_START);
}

export function dollars(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function inWindow(day: string | null | undefined, since: string, today: string): day is string {
  return !!day && day >= since && day <= today;
}

// ---------------------------------------------------------------------------
// Inputs: plain rows, already narrowed to one account by the loader. Every
// day is a YYYY-MM-DD in the account's time zone.
// ---------------------------------------------------------------------------
/** `who` is the lease's address label. `day` is the day the row was recorded. */
export type ActivityPayment = { id: string; tenancyId: string | null; who: string; amountCents: number; source: string | null; note: string | null; day: string | null; periodMonth: string | null };
export type ActivityLead = { id: string; name: string | null; site: string | null; hasSiteMessageKey: boolean; day: string | null };
/** A viewing time a renter picked from an offer. */
export type ActivityOfferBooking = { offerId: string; leadId: string | null; renter: string | null; whenLabel: string; day: string | null; cancelled: boolean };
/** `jobFinished`: the job itself still reads completed (a tenant saying "not fixed" reopens it). */
export type ActivityDispatch = { id: string; jobTitle: string; trade: string | null; bookedDay: string | null; bookedForLabel: string | null; completedDay: string | null; jobFinished: boolean };
export type ActivityJobDone = { id: string; title: string; completedDay: string | null; hasDispatch: boolean };
export type ActivityN1 = { tenancyId: string; where: string; servedDay: string | null };

export type ActivityInput = {
  /** First day counted, inclusive. */
  since: string;
  today: string;
  payments: readonly ActivityPayment[];
  leads: readonly ActivityLead[];
  offerBookings: readonly ActivityOfferBooking[];
  dispatches: readonly ActivityDispatch[];
  jobsDone: readonly ActivityJobDone[];
  n1Served: readonly ActivityN1[];
  /** What's open (lib/matters.ts), for the four states that are not done. */
  matters: readonly Matter[];
};

function stateOfMatter(m: Matter): ActivityState {
  // The lane decides the state. Urgent is carried on the item, so the page can
  // put it on top without calling a step that is someone else's a "decision".
  if (m.lane === "coming_up") return "scheduled";
  if (m.lane === "waiting") return "waiting_other";
  return m.needsYes ? "waiting_approval" : "needs_you";
}

const done = (i: Omit<ActivityItem, "detail" | "urgent" | "nextLabel" | "act">): ActivityItem => ({ ...i, detail: null, urgent: false, nextLabel: null, act: null });

export function buildActivityItems(input: ActivityInput): ActivityItem[] {
  const { since, today } = input;
  const out: ActivityItem[] = [];

  for (const p of input.payments) {
    if (!inWindow(p.day, since, today) || p.amountCents <= 0) continue;
    const auto = rentRecordedByItself(p);
    out.push(
      done({
        key: `rent_payments:${p.id}`,
        state: auto ? "done_vacantless" : "done_you",
        kind: "rent",
        what: auto ? `Recorded ${dollars(p.amountCents)} of rent for ${p.who}` : `You recorded ${dollars(p.amountCents)} of rent for ${p.who}`,
        day: p.day,
        source: { table: "rent_payments", id: p.id },
        href: p.periodMonth && /^\d{4}-\d{2}/.test(p.periodMonth) ? `/dashboard/rent/who-paid?month=${p.periodMonth.slice(0, 7)}` : "/dashboard/rent/who-paid",
      }),
    );
  }

  for (const l of input.leads) {
    if (!l.hasSiteMessageKey || !inWindow(l.day, since, today)) continue;
    // "website" is the intake's fallback when no ad is known: it is not a site name.
    const raw = l.site?.trim();
    const site = raw && raw.toLowerCase() !== "website" ? raw : null;
    out.push(
      done({
        key: `leads:${l.id}`,
        state: "done_vacantless",
        kind: "inquiry",
        what: `Picked up ${l.name?.trim() || "a renter"}'s inquiry${site ? ` from ${site}` : ""}`,
        day: l.day,
        source: { table: "leads", id: l.id },
        href: `/dashboard/leads/${l.id}`,
      }),
    );
  }

  for (const b of input.offerBookings) {
    if (b.cancelled || !inWindow(b.day, since, today)) continue;
    out.push(
      done({
        key: `viewing_offers:${b.offerId}`,
        state: "done_vacantless",
        kind: "viewing",
        what: `${b.renter?.trim() || "A renter"} picked a viewing time: ${b.whenLabel}`,
        day: b.day,
        source: { table: "viewing_offers", id: b.offerId },
        href: b.leadId ? `/dashboard/leads/${b.leadId}` : "/dashboard/showings",
      }),
    );
  }

  for (const d of input.dispatches) {
    const trade = d.trade?.trim() || "a trade";
    if (inWindow(d.bookedDay, since, today)) {
      out.push(
        done({
          key: `work_order_dispatches:${d.id}:booked`,
          state: "done_you",
          kind: "repair",
          what: `You booked ${trade} for ${d.jobTitle}.${d.bookedForLabel ? ` Set for ${d.bookedForLabel}.` : ""}`,
          day: d.bookedDay,
          source: { table: "work_order_dispatches", id: d.id },
          href: "/dashboard/maintenance",
        }),
      );
    }
    if (d.jobFinished && inWindow(d.completedDay, since, today)) {
      out.push(
        done({
          key: `work_order_dispatches:${d.id}:completed`,
          state: "done_you",
          kind: "repair",
          what: `You marked ${d.jobTitle} finished`,
          day: d.completedDay,
          source: { table: "work_order_dispatches", id: d.id },
          href: "/dashboard/maintenance",
        }),
      );
    }
  }

  for (const j of input.jobsDone) {
    // A job finished through a trade offer is already counted above.
    if (j.hasDispatch || !inWindow(j.completedDay, since, today)) continue;
    out.push(
      done({
        key: `work_orders:${j.id}:completed`,
        state: "done_you",
        kind: "repair",
        what: `You marked ${j.title} finished`,
        day: j.completedDay,
        source: { table: "work_orders", id: j.id },
        href: "/dashboard/maintenance",
      }),
    );
  }

  for (const n of input.n1Served) {
    if (!inWindow(n.servedDay, since, today)) continue;
    out.push(
      done({
        key: `tenancies:${n.tenancyId}:n1_served`,
        state: "done_you",
        kind: "legal",
        what: `You served the N1 rent increase notice for ${n.where}`,
        day: n.servedDay,
        source: { table: "tenancies", id: n.tenancyId },
        href: `/dashboard/tenancies/${n.tenancyId}`,
      }),
    );
  }

  for (const m of input.matters) {
    out.push({
      key: `open:${m.key}`,
      state: stateOfMatter(m),
      kind: "open",
      what: `${m.where}: ${m.what}`,
      detail: m.status?.trim() || null,
      day: m.due,
      urgent: m.urgent,
      source: { table: "open", id: m.key },
      href: m.next.href,
      nextLabel: m.next.label?.trim() || null,
      act: m.act ?? null,
    });
  }

  // A key is counted once, whatever the loader hands in.
  const seen = new Set<string>();
  return out.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)));
}

export type ActivityRecord = {
  since: string;
  today: string;
  items: ActivityItem[];
  counts: Record<ActivityState, number>;
  /** The tally: outcomes finished by Vacantless in the window. */
  handled: number;
  /** Waiting for a yes plus needs you. */
  decisions: number;
  /** Urgent items whose next step is someone else's. Shown on top, not counted as decisions. */
  urgentOpen: number;
  /** True when a source could not be read: say so, never show a short tally as whole. */
  incomplete: boolean;
};

const STATE_ORDER: ActivityState[] = ["needs_you", "waiting_approval", "done_vacantless", "done_you", "waiting_other", "scheduled"];

export function buildActivityRecord(input: ActivityInput, incomplete = false): ActivityRecord {
  const items = buildActivityItems(input).sort((a, b) => {
    const s = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
    if (s !== 0) return s;
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    const finished = a.state === "done_vacantless" || a.state === "done_you";
    // Done: newest first. Open: soonest first, undated last.
    if (finished) return (b.day ?? "").localeCompare(a.day ?? "") || a.key.localeCompare(b.key);
    return (a.day ?? "9999").localeCompare(b.day ?? "9999") || a.key.localeCompare(b.key);
  });
  const counts: Record<ActivityState, number> = { done_vacantless: 0, done_you: 0, waiting_other: 0, waiting_approval: 0, scheduled: 0, needs_you: 0 };
  for (const i of items) counts[i.state]++;
  const urgentOpen = items.filter((i) => i.urgent && (i.state === "waiting_other" || i.state === "scheduled")).length;
  return { since: input.since, today: input.today, items, counts, handled: counts.done_vacantless, decisions: counts.waiting_approval + counts.needs_you, urgentOpen, incomplete };
}

/** The day of the briefing, by what it has to say. */
export type BriefingDay = "needs_you" | "incomplete" | "new_account" | "all_clear" | "quiet";

/**
 * Which briefing to show. Anything that needs the landlord always wins, even on
 * a day with a long list of finished work. A record that did not load in full
 * never says "all clear", "quiet" or "new": it says it did not load. A new
 * account (nothing on record at all) gets its own screen. "All clear" means
 * work was done and nothing is open for the landlord. "Quiet" means nothing
 * happened and nothing is needed.
 */
export function briefingDay(r: ActivityRecord, hasAnyRecord: boolean): BriefingDay {
  if (r.decisions > 0 || r.urgentOpen > 0) return "needs_you";
  if (r.incomplete) return "incomplete";
  if (!hasAnyRecord && r.items.length === 0) return "new_account";
  if (r.counts.done_vacantless + r.counts.done_you > 0) return "all_clear";
  return "quiet";
}

/** The two lines under the greeting. Never claims a count it cannot show. */
export function briefingHeadline(r: ActivityRecord, day: BriefingDay): { handled: string | null; decisions: string } {
  const n = r.handled;
  const handled = n > 0 ? (r.incomplete ? `At least ${n} completed for you.` : n === 1 ? "1 task completed for you." : `${n} tasks completed for you.`) : null;
  if (day === "needs_you") {
    const d = r.decisions;
    if (d === 0) return { handled, decisions: r.urgentOpen === 1 ? "1 urgent thing open." : `${r.urgentOpen} urgent things open.` };
    return { handled, decisions: r.incomplete ? `At least ${d} for you to decide.` : d === 1 ? "1 decision for you." : `${d} decisions for you.` };
  }
  if (day === "incomplete") return { handled, decisions: "Some records did not load." };
  if (day === "new_account") return { handled: null, decisions: "Let's put Vacantless to work." };
  // All clear and quiet read the same up top. The page says which it is underneath.
  return { handled, decisions: "You're all caught up." };
}

/** The words on a decision's button, by what it lets the landlord do in place. */
export function actLabel(act: MatterAct | null, fallback: string | null): string {
  if (!act) return fallback ?? "Open it";
  if (act.kind === "approve_quote") return act.quoteCents != null ? `Review ${dollars(act.quoteCents)} quote` : "Review the quote";
  if (act.kind === "record_rent") return "Review payment";
  return "Prepare rent increase";
}

export function greeting(hour: number, firstName: string | null | undefined): string {
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const name = firstName?.trim();
  return name ? `${part}, ${name}.` : `${part}.`;
}

/** "Dec 22" from a YYYY-MM-DD day. */
export function shortActivityDay(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}
