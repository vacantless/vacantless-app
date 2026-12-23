// ============================================================================
// S882a: open matters. One list of everything still open on an account, read
// from records the app already keeps (repair requests, jobs, trade offers,
// booked visits, the rent ledger, the Ontario clock, tenant messages waiting
// for a yes). Each matter says where it is, what started it, who it is waiting
// on, the next step, the deadline, whether it needs the landlord's yes, what
// Vacantless does next by itself, and how it closes.
//
// This is a read model, not a new store: nothing is saved, so it cannot
// disagree with the pages it reads from and it survives restarts by design.
// Pure; the loader is lib/matters-server.ts and the page is app/dashboard/open.
// Tested in scripts/test-s882a-matters.ts.
// ============================================================================
import type { WhoPaid } from "./who-paid";
import { fixCheckState, latestOutcome, needsReturnVisit, pendingPart, tradeSaysDone, type VisitOutcome } from "./visit-outcome";
import type { ClockDate, ClockGap } from "./ontario-clock";

export type MatterOwner = "you" | "tenant" | "trade" | "vacantless";
export type MatterLane = "needs_you" | "waiting" | "coming_up";
export type MatterKind = "repair_request" | "repair_job" | "rent" | "etransfer" | "legal_date" | "record_gap" | "tenant_message";

/**
 * S884b: what the landlord can do about a matter without leaving the briefing.
 * Data only: the page shows exactly what will happen before anything is saved.
 */
export type MatterAct =
  | { kind: "approve_quote"; dispatchId: string; jobTitle: string; trade: string; quoteCents: number | null; quoteNote: string | null; proposedDate: string | null }
  | { kind: "record_rent"; tenancyId: string; month: string; monthName: string; owingCents: number; paidCents: number }
  | { kind: "rent_increase"; tenancyId: string; serveBy: string };

export type Matter = {
  /** Stable across loads: the source row decides it. */
  key: string;
  kind: MatterKind;
  lane: MatterLane;
  owner: MatterOwner;
  propertyId: string | null;
  tenancyId: string | null;
  /** Address, unit or lease label. */
  where: string;
  /** What started it. */
  what: string;
  /** Where it stands now. */
  status: string;
  next: { label: string; href: string };
  /** YYYY-MM-DD, when one applies. */
  due: string | null;
  /** Nothing moves until the landlord says yes. */
  needsYes: boolean;
  /** What Vacantless does next without being asked, when that is true. */
  followUp: string | null;
  doneWhen: string;
  urgent: boolean;
  /** Days since it started (0 when unknown). */
  ageDays: number;
  /** S884b: an action the briefing can offer in place. Absent on most matters. */
  act?: MatterAct;
};

/** A trade offer with no answer is flagged after this long. */
export const TRADE_QUIET_HOURS = 24;
/** An urgent one after this long. */
export const TRADE_QUIET_HOURS_URGENT = 1;
/** A trade that said yes but gave no date or quote is flagged after this many days. */
export const TRADE_NO_DATE_DAYS = 3;
/** Legal dates this close are in "Coming up". */
export const COMING_UP_DAYS = 45;
/** An N1 serve-by date this close needs the landlord now. */
export const SERVE_SOON_DAYS = 14;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map((n) => parseInt(n, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole days from `from` to `to` (YYYY-MM-DD or ISO time). Negative when `to` is earlier. */
export function daysFrom(from: string | null | undefined, to: string): number {
  if (!from) return 0;
  const a = dayNumber(from);
  const b = dayNumber(to);
  return Number.isFinite(a) && Number.isFinite(b) ? b - a : 0;
}

export function addDays(iso: string, days: number): string {
  return new Date((dayNumber(iso) + days) * 86_400_000).toISOString().slice(0, 10);
}

export function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}

function dollars(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function ago(days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

// ---------------------------------------------------------------------------
// Repair requests waiting for a decision
// ---------------------------------------------------------------------------

export type MatterReport = {
  id: string;
  propertyId: string | null;
  tenancyId: string | null;
  where: string;
  categoryLabel: string;
  description: string | null;
  submittedAt: string | null;
  emergency: boolean;
};

export function reportMatter(r: MatterReport, today: string): Matter {
  const age = daysFrom(r.submittedAt, today);
  const said = (r.description ?? "").replace(/\s+/g, " ").trim();
  return {
    key: `report:${r.id}`,
    kind: "repair_request",
    lane: "needs_you",
    owner: "you",
    propertyId: r.propertyId,
    tenancyId: r.tenancyId,
    where: r.where,
    what: `Tenant asked for a ${r.categoryLabel.toLowerCase()} repair, ${ago(age)}${said ? `: "${said.length > 90 ? `${said.slice(0, 87)}...` : said}"` : ""}`,
    status: "Waiting for you to accept it as a job or decline it.",
    next: { label: "Open the request", href: "/dashboard/maintenance" },
    due: null,
    needsYes: true,
    followUp: null,
    doneWhen: "You accept it as a job, or decline it with a reason.",
    urgent: r.emergency,
    ageDays: age,
  };
}

// ---------------------------------------------------------------------------
// Repair jobs
// ---------------------------------------------------------------------------

export type MatterJob = {
  id: string;
  propertyId: string | null;
  tenancyId: string | null;
  where: string;
  title: string;
  priority: string | null;
  /** open | assigned | in_progress (closed jobs are not passed in). */
  status: string;
  startedOn: string | null;
  /** The trade picked on the job itself, when one is. */
  assignedTradeName: string | null;
  /** The job's own booked date, when one is set. */
  scheduledFor: string | null;
  /** The most recent offer to a trade, any status. */
  latest: {
    /** The offer's own row id (S884b: lets the briefing approve a quote in place). */
    id?: string | null;
    status: string; // offered | accepted | quoted | scheduled | completed | declined | cancelled
    tradeName: string | null;
    offeredAt: string | null;
    /** Local day the trade said yes. */
    acceptedOn: string | null;
    quoteCents: number | null;
    /** The trade's own words with the quote (S884b). */
    quoteNote?: string | null;
    proposedDate: string | null;
    scheduledFor: string | null;
  } | null;
  /** The visit this job rides on (its own, or the building visit it was folded into). */
  visit: {
    status: string; // collecting | proposed | confirmed | cancelled
    date: string | null;
    unitsAsked: number;
    unitsAnswered: number;
    /** Local day the first unit was asked. */
    askedOn: string | null;
    /** Fewest reminders any unanswered unit has had. */
    remindersSent: number;
    /** Local day of the latest reminder to an unanswered unit. */
    lastReminderOn: string | null;
  } | null;
  /** S882c: the visit's record (outcomes and the tenant's "Is it fixed?"). */
  record?: MatterJobRecord | null;
};

/**
 * S882c: what the visit's own record says, read from its history with the
 * pure rules in lib/visit-outcome.ts. Without it the list would call a trade's
 * "done" report "nobody has said how it went", and a tenant's "not fixed"
 * "the trade marked the work done".
 */
export type MatterJobRecord = {
  lastOutcome: {
    kind: VisitOutcome;
    on: string;
    by: "landlord" | "trade";
    /** The trade that visit was booked with. */
    tradeName?: string | null;
    /** That trade's offer is still the one open on the job (or the job has no offers at all, then and now). */
    sameOffer?: boolean;
  } | null;
  /** The trade on the job now says the work is done and nobody has confirmed. */
  tradeSaysDone: boolean;
  tenantSaysNotFixed: { on: string; words: string | null } | null;
  /** Day a part is expected, while the job waits on it. */
  partDue: string | null;
  /** The last visit did not finish the job (or nobody came). */
  needsReturn: boolean;
};

/**
 * Build the record from a visit's history. `dispatchId` is the open offer and
 * `bookedDay` the day booked now, so one trade's report is not read as the
 * next trade's. Pure.
 */
export function jobRecord(history: unknown, jobStatus: string, now: { dispatchId: string | null; bookedDay: string | null }): MatterJobRecord | null {
  const last = latestOutcome(history);
  const fix = fixCheckState({ jobStatus, completedOn: null, history, today: "" });
  if (!last && fix.state !== "not_fixed") return null;
  return {
    lastOutcome: last
      ? { kind: last.outcome, on: last.visit_date, by: last.by, tradeName: last.trade_name, sameOffer: (last.dispatch_id ?? null) === (now.dispatchId ?? null) }
      : null,
    tradeSaysDone: !!tradeSaysDone(history, jobStatus, now),
    tenantSaysNotFixed: fix.state === "not_fixed" ? { on: fix.at.slice(0, 10), words: fix.words } : null,
    partDue: pendingPart(history)?.dueOn ?? null,
    needsReturn: !!needsReturnVisit(history, jobStatus),
  };
}

/** Tenants who have not answered go to the landlord this long after the second reminder. */
export const TENANT_QUIET_AFTER_REMINDER_DAYS = 2;
/** Or this long after being asked, when no reminders went. */
export const TENANT_QUIET_DAYS = 6;

export function jobMatter(j: MatterJob, today: string, nowMs: number): Matter {
  const urgent = j.priority === "urgent";
  const age = daysFrom(j.startedOn, today);
  const d = j.latest;
  // An offer that was declined or cancelled is history: it books nothing and names nobody.
  const live = d && d.status !== "declined" && d.status !== "cancelled" ? d : null;
  const assigned = j.assignedTradeName?.trim() || null;
  const trade = live?.tradeName?.trim() || assigned || "the trade";
  const hasTrade = !!live || !!assigned;
  const base = {
    key: `job:${j.id}`,
    kind: "repair_job" as const,
    propertyId: j.propertyId,
    tenancyId: j.tenancyId,
    where: j.where,
    what: `Repair: ${j.title}${age > 0 ? `, opened ${ago(age)}` : ""}`,
    next: { label: "Open the job", href: "/dashboard/maintenance" },
    urgent,
    ageDays: age,
    needsYes: false,
    followUp: null as string | null,
    due: null as string | null,
  };
  const closeWords = "You mark the job done.";
  const yours = { ...base, lane: "needs_you" as const, owner: "you" as const, doneWhen: closeWords };

  const returnNext = { label: "Mark it done, or book a return visit", href: "/dashboard/maintenance" };
  const returnDone = "You mark the job done, or book the next visit.";
  const rec = j.record ?? null;

  // A booked date. Booking a visit does not change the offer's own status, so
  // the date is read first. It only counts when a trade is actually on the
  // job: that goes for a confirmed visit time as much as for the job's date.
  const visitDate = j.visit?.status === "confirmed" && j.visit.date ? j.visit.date : null;
  const anyDate = visitDate ?? j.scheduledFor ?? (live?.status === "scheduled" ? live.scheduledFor : null);
  const booked = hasTrade ? anyDate : null;

  // S882c: the tenant answered "Is it fixed?" with no. The job is open again
  // and nobody else has been told, so it is the landlord's, before anything
  // an older offer or date might say. Once the landlord has booked a new
  // visit for a day still ahead, it is with the trade, and the line says why.
  if (rec?.tenantSaysNotFixed) {
    if (booked && booked >= today && booked > rec.tenantSaysNotFixed.on) {
      return {
        ...base,
        lane: "waiting",
        owner: "trade",
        due: booked,
        status: `${trade} is booked for ${shortDay(booked)}. The tenant said it was not fixed.`,
        followUp: "It returns to your list the next day if the job is still open.",
        doneWhen: closeWords,
      };
    }
    const said = (rec.tenantSaysNotFixed.words ?? "").replace(/\s+/g, " ").trim();
    return {
      ...yours,
      status: `The tenant says it is not fixed.${said ? ` They wrote: "${said.length > 90 ? `${said.slice(0, 87)}...` : said}"` : ""}`,
      next: { label: "Open the job", href: "/dashboard/maintenance" },
      doneWhen: returnDone,
    };
  }
  // S882c: the trade reported the work done from its link. A report, not a close.
  if (rec?.tradeSaysDone) {
    return { ...yours, due: rec.lastOutcome?.on ?? null, status: `${trade} says the work is done. Confirm it.`, next: { label: "Confirm it is done", href: "/dashboard/maintenance" }, doneWhen: "You confirm it and the job closes." };
  }

  // The trade said the work is done and the job is still open.
  if (live?.status === "completed") {
    return { ...yours, status: `${trade} marked the work done. The job is still open.`, next: returnNext, doneWhen: returnDone };
  }

  if (booked) {
    if (booked < today) {
      return {
        ...yours,
        due: booked,
        status: j.status === "in_progress" ? `In progress. The visit was set for ${shortDay(booked)}. Nobody has marked it done.` : `${trade} was booked for ${shortDay(booked)}. Nobody has said how it went.`,
        next: returnNext,
        doneWhen: returnDone,
      };
    }
    return {
      ...base,
      lane: "waiting",
      owner: "trade",
      due: booked,
      status: `${trade} is booked for ${shortDay(booked)}.`,
      followUp: "It returns to your list the next day if the job is still open.",
      doneWhen: closeWords,
    };
  }
  if (!hasTrade && anyDate) {
    return {
      ...yours,
      due: anyDate,
      status: `A visit ${anyDate < today ? "was" : "is"} set for ${shortDay(anyDate)}, but no trade is on the job.`,
      next: { label: "Pick a trade", href: "/dashboard/maintenance" },
    };
  }

  // S882c: the last visit did not finish the job and no visit is booked. Only
  // while the same trade still has the job (or nobody does): a new offer to
  // another trade is read by its own state below.
  const sameTrade = !live || live.status === "scheduled";
  if (rec?.needsReturn && sameTrade) {
    const bookNext = { label: "Book the return visit", href: "/dashboard/maintenance" };
    // The trade that made that visit, and whether it still has the job. An
    // older record has no flag: then the job's trade is taken as that trade.
    const stillOn = hasTrade && rec.lastOutcome?.sameOffer !== false;
    const visitTrade = rec.lastOutcome?.tradeName?.trim() || trade;
    if (rec.lastOutcome?.kind === "no_show") {
      return { ...yours, due: rec.lastOutcome.on, status: `Nobody came on ${shortDay(rec.lastOutcome.on)}. No new visit is booked.`, next: bookNext, doneWhen: returnDone };
    }
    if (!hasTrade) {
      // The offer was cancelled or declined: nobody is bringing the part or coming back.
      const status = rec.partDue ? "A part was on order. No trade is on the job." : "The last visit did not finish the job. No trade is on the job.";
      return { ...yours, due: rec.lastOutcome?.on ?? null, status, next: { label: "Pick a trade", href: "/dashboard/maintenance" }, doneWhen: returnDone };
    }
    if (!stillOn) {
      // Another trade has the job now. It is not "coming back": it has not been yet.
      return { ...yours, due: rec.lastOutcome?.on ?? null, status: `A return visit is needed. ${trade} is assigned, with no date booked.`, next: bookNext, doneWhen: returnDone };
    }
    if (rec.partDue) {
      if (rec.partDue >= today) {
        return {
          ...base,
          lane: "waiting",
          owner: "trade",
          due: rec.partDue,
          status: `Waiting on a part, expected ${shortDay(rec.partDue)}. No return date is booked.`,
          followUp: "It moves to your list the day after the part is expected.",
          doneWhen: returnDone,
        };
      }
      return { ...yours, due: rec.partDue, status: `The part was expected ${shortDay(rec.partDue)}. No return date is booked.`, next: bookNext, doneWhen: returnDone };
    }
    return { ...yours, due: rec.lastOutcome?.on ?? null, status: `${visitTrade} needs to come back. No return date is booked.`, next: bookNext, doneWhen: returnDone };
  }

  // What needs the landlord comes before anything that is only waiting.
  if (live?.status === "quoted") {
    return {
      ...yours,
      needsYes: true,
      due: live.proposedDate && live.proposedDate >= today ? live.proposedDate : null,
      status: live.quoteCents != null ? `${trade} quoted ${dollars(live.quoteCents)}. No visit is booked until you say yes.` : `${trade} sent a quote or a date. No visit is booked until you say yes.`,
      next: { label: "See the quote", href: "/dashboard/maintenance" },
      ...(live.id ? { act: { kind: "approve_quote" as const, dispatchId: live.id, jobTitle: j.title, trade, quoteCents: live.quoteCents, quoteNote: live.quoteNote?.trim() || null, proposedDate: live.proposedDate && live.proposedDate >= today ? live.proposedDate : null } } : {}),
    };
  }
  const offerLimit = urgent ? TRADE_QUIET_HOURS_URGENT : TRADE_QUIET_HOURS;
  if (live?.status === "offered") {
    const at = live.offeredAt ? Date.parse(live.offeredAt) : NaN;
    const hours = Number.isFinite(at) ? (nowMs - at) / 3_600_000 : 0;
    if (hours >= offerLimit) {
      const days = Math.floor(hours / 24);
      return {
        ...yours,
        status: `No answer from ${trade} ${days >= 1 ? `in ${days} ${days === 1 ? "day" : "days"}` : `in ${Math.floor(hours)} ${Math.floor(hours) === 1 ? "hour" : "hours"}`}.`,
        next: { label: "Call them or pick another trade", href: "/dashboard/maintenance" },
      };
    }
  }

  // Tenants are being asked when they are home.
  if (j.visit && (j.visit.status === "collecting" || j.visit.status === "proposed") && j.visit.unitsAsked > 0) {
    if (j.visit.unitsAsked > j.visit.unitsAnswered) {
      const left = j.visit.unitsAsked - j.visit.unitsAnswered;
      const line = j.visit.unitsAsked === 1 ? "The tenant has not said when they are home." : `${left} of ${j.visit.unitsAsked} units have not said when they are home.`;
      const quiet =
        (j.visit.remindersSent >= 2 && daysFrom(j.visit.lastReminderOn, today) >= TENANT_QUIET_AFTER_REMINDER_DAYS) ||
        (j.visit.askedOn != null && daysFrom(j.visit.askedOn, today) >= TENANT_QUIET_DAYS);
      if (quiet) return { ...yours, status: `${line} They have gone quiet.`, next: { label: "Arrange entry yourself", href: "/dashboard/maintenance" } };
      return { ...base, lane: "waiting", owner: "tenant", status: line, followUp: "It moves to your list if they stay quiet.", doneWhen: closeWords };
    }
    return { ...yours, status: j.visit.unitsAsked === 1 ? "The tenant has answered. No time is picked yet." : "Everyone has answered. No time is picked yet.", next: { label: "Pick a time", href: "/dashboard/maintenance" } };
  }

  if (!live) {
    const saidNo = d?.status === "declined" ? d.tradeName?.trim() || null : null;
    if (assigned && (!saidNo || saidNo.toLowerCase() !== assigned.toLowerCase())) {
      return { ...yours, status: `Assigned to ${assigned}. No date is booked.`, next: { label: "Book the visit", href: "/dashboard/maintenance" } };
    }
    if (saidNo) return { ...yours, status: `${saidNo} said no.`, next: { label: "Pick another trade", href: "/dashboard/maintenance" } };
    if (j.status === "in_progress") return { ...yours, status: "In progress. No visit date is on file." };
    return { ...yours, status: "No trade has been asked yet.", next: { label: "Pick a trade", href: "/dashboard/maintenance" } };
  }
  // S882c: a booked offer with no date means the last visit did not finish the job.
  if (live.status === "scheduled") {
    return { ...yours, status: `${trade} needs to come back. No return date is booked.`, next: { label: "Book the return visit", href: "/dashboard/maintenance" }, doneWhen: "You mark the job done, or book the next visit." };
  }
  if (live.status === "offered") {
    return {
      ...base,
      lane: "waiting",
      owner: "trade",
      status: `Waiting on ${trade} to say yes or no.`,
      followUp: `It moves to your list if there is no answer after ${offerLimit === 1 ? "an hour" : `${offerLimit} hours`}.`,
      doneWhen: closeWords,
    };
  }
  if (live.status === "accepted") {
    const sinceYes = daysFrom(live.acceptedOn, today);
    if (sinceYes >= TRADE_NO_DATE_DAYS) {
      return { ...yours, status: `${trade} said yes ${ago(sinceYes)} and there is still no date.`, next: { label: "Book the visit", href: "/dashboard/maintenance" } };
    }
    return { ...base, lane: "waiting", owner: "trade", status: `${trade} said yes. Waiting on a date or a quote.`, followUp: `It moves to your list after ${TRADE_NO_DATE_DAYS} days with no date.`, doneWhen: closeWords };
  }
  return { ...yours, status: "Open, with no date booked.", next: { label: "Book the visit", href: "/dashboard/maintenance" } };
}

// ---------------------------------------------------------------------------
// Rent, from the Who paid picture
// ---------------------------------------------------------------------------

/** A lease Vacantless is told not to judge (rent collected elsewhere). The Who paid line carries the flag when that setting exists. */
function collectedElsewhere(l: unknown): boolean {
  const x = l as { outside?: boolean; collectedOutside?: boolean; status?: string };
  return x.outside === true || x.collectedOutside === true || x.status === "outside";
}

/** A line that is never listed as unpaid: collected elsewhere, a deposit month, or a lease past its move-out date. */
function neverUnpaid(l: unknown): boolean {
  const x = l as { status?: string; moveOutPassed?: boolean };
  return collectedElsewhere(l) || x.status === "deposit" || x.status === "move_out_passed" || x.moveOutPassed === true;
}

/** "12 Elm St, 4 Oak Ave, 9 Pine Rd and 2 more". */
export function nameUpToThree(labels: readonly string[]): string {
  const shown = labels.slice(0, 3).join(", ");
  const more = labels.length - 3;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

/** Leases with no payment at all in a month, judged late. Lines never listed as unpaid are left out. */
function zeroLate(p: WhoPaid): Set<string> {
  return new Set(p.lines.filter((l) => !neverUnpaid(l) && l.status === "late" && l.paidCents === 0).map((l) => l.tenancyId));
}

function foldMatter(key: string, labels: string[], olderName: string, newerName: string, newer: WhoPaid): Matter {
  return {
    key,
    kind: "rent",
    // The landlord must say which it is, so it sits with what needs them (and in the away view). Not urgent.
    lane: "needs_you",
    owner: "you",
    propertyId: null,
    tenancyId: null,
    where: nameUpToThree(labels),
    what: "Rent is not being recorded here",
    status: `No payment is on file for ${olderName} or ${newerName}. If it was paid elsewhere, record it. If not, two months are unpaid.`,
    next: { label: "Open Who paid", href: `/dashboard/rent/who-paid?month=${newer.month.slice(0, 7)}` },
    due: null,
    needsYes: false,
    followUp: null,
    doneWhen: "Payments are recorded here, or the lease is marked as collected elsewhere.",
    urgent: false,
    ageDays: 0,
  };
}

/**
 * This month and last month together.
 *
 * A lease with no payment at all in two months running is most likely not
 * being recorded here, so those are ONE line that names the addresses, not a
 * debt claim per lease per month. Which two months: this month and last month
 * once this month is judged; while this month is not due yet (the 1st, or a
 * lease whose line is still "due"), last month and the month before, so a
 * lease does not list by itself on the 1st and fold on the 2nd. `prior` is
 * the month before last; without it the 1st cannot fold.
 *
 * Money that came in with no month set is in WhoPaid.unassigned, not on any
 * month's line. A lease with such money is never folded: "no payment is on
 * file" would be false. It gets a line asking which month the money is for,
 * AND its months still not marked paid stay listed beside it, so a small
 * amount with no month cannot hide two unpaid months.
 */
export function rentMattersBoth(
  current: WhoPaid,
  last: WhoPaid,
  today: string,
  currentName: string,
  lastName: string,
  prior?: { picture: WhoPaid; name: string } | null,
): Matter[] {
  // Money with no month, by lease, across the months in view.
  const loose = new Map<string, { label: string; cents: number }>();
  for (const p of [current, last, ...(prior ? [prior.picture] : [])]) {
    for (const u of p.unassigned ?? []) {
      const have = loose.get(u.tenancyId);
      // The same ledger rows can show in more than one month's picture: keep the largest, do not add them up.
      if (!have || u.amountCents > have.cents) loose.set(u.tenancyId, { label: u.label, cents: u.amountCents });
    }
  }

  const curZero = zeroLate(current);
  const lastZero = zeroLate(last);
  const priorZero = prior ? zeroLate(prior.picture) : new Set<string>();
  const notDueYet = new Set(current.lines.filter((l) => l.status === "due").map((l) => l.tenancyId));
  const foldNow = [...curZero].filter((id) => lastZero.has(id) && !loose.has(id));
  const foldEarlier = [...lastZero].filter((id) => notDueYet.has(id) && priorZero.has(id) && !loose.has(id));
  const folded = new Set([...foldNow, ...foldEarlier]);

  const hide = (m: Matter) => m.kind === "rent" && m.tenancyId != null && !m.key.startsWith("moveout:") && folded.has(m.tenancyId);
  const nowList = rentMatters(current, today, currentName);
  // One returned payment is one question, even when both months' pictures carry it.
  const askedNow = new Set(nowList.filter((m) => m.key.startsWith("rent:return:")).map((m) => m.tenancyId));
  const out = [...rentMatters(last, today, lastName, true).filter((m) => !(m.key.startsWith("rent:return:") && askedNow.has(m.tenancyId))), ...nowList].filter((m) => !hide(m));

  // The Who paid label is "address · tenant names"; the folded line names the addresses.
  const labelOf = (id: string) => (current.lines.find((l) => l.tenancyId === id)?.label ?? last.lines.find((l) => l.tenancyId === id)?.label ?? "A lease").split(" · ")[0].trim() || "A lease";
  if (foldNow.length > 0) out.push(foldMatter("rent:unrecorded", foldNow.map(labelOf), lastName, currentName, current));
  // S882j: a lease with no payment ever recorded is not judged at all. One calm line says so.
  const never = current.lines.filter((l) => (l.status as string) === "not_recorded" && !collectedElsewhere(l) && !loose.has(l.tenancyId));
  if (never.length > 0) {
    const places = never.map((l) => l.label.split(" · ")[0].trim() || "A lease");
    const shown = places.slice(0, 3).join(", ") + (places.length > 3 ? ` and ${places.length - 3} more` : "");
    out.push({
      key: "rent:not_recorded",
      kind: "rent",
      lane: "coming_up",
      owner: "you",
      propertyId: null,
      tenancyId: null,
      where: shown,
      what: "Rent is not being recorded here",
      status: never.length === 1 ? "No payment is recorded for this month or earlier on this lease." : "No payment is recorded for this month or earlier on these leases.",
      next: { label: "Open Who paid", href: `/dashboard/rent/who-paid?month=${current.month.slice(0, 7)}` },
      due: null,
      needsYes: false,
      followUp: null,
      doneWhen: "A payment is recorded, or the lease is marked as collected elsewhere.",
      urgent: false,
      ageDays: 0,
    });
  }

  if (foldEarlier.length > 0 && prior) out.push(foldMatter("rent:unrecorded:earlier", foldEarlier.map(labelOf), prior.name, lastName, last));

  for (const [tenancyId, u] of loose) {
    out.push({
      key: `rent:nomonth:${tenancyId}`,
      kind: "rent",
      lane: "needs_you",
      owner: "you",
      propertyId: null,
      tenancyId,
      where: u.label,
      what: "Rent with no month set",
      status: `${dollars(u.cents)} came in with no month set. Say which month it is for.`,
      next: { label: "Open Who paid", href: `/dashboard/rent/who-paid?month=${current.month.slice(0, 7)}` },
      due: null,
      needsYes: false,
      followUp: null,
      doneWhen: "The payment has its month.",
      urgent: false,
      ageDays: 0,
    });
  }
  return out;
}

/** `earlier` is a month before the current one: only what is still unpaid counts, and held e-Transfers are left to the current month. */
/** S884b: nothing on this month's picture says recording by hand could count the same money twice. */
export function quickEntrySafe(p: WhoPaid, tenancyId: string): boolean {
  const pic = p as { unassigned?: { tenancyId: string }[]; unknownReturns?: unknown[]; waiting?: { suggestedTenancyId: string | null }[] };
  if ((pic.unassigned ?? []).some((u) => u.tenancyId === tenancyId)) return false;
  if ((pic.unknownReturns ?? []).length > 0) return false;
  if ((pic.waiting ?? []).some((w) => w.suggestedTenancyId === tenancyId || w.suggestedTenancyId == null)) return false;
  return true;
}

export function rentMatters(p: WhoPaid, today: string, monthName: string, earlier = false): Matter[] {
  const out: Matter[] = [];
  const href = `/dashboard/rent/who-paid?month=${p.month.slice(0, 7)}`;
  for (const l of p.lines) {
    // A lease past its recorded move-out date is not called unpaid. It is asked about, once.
    if (!earlier && !collectedElsewhere(l) && (l.status === "move_out_passed" || (l as { moveOutPassed?: boolean }).moveOutPassed === true)) {
      out.push({
        key: `moveout:${l.tenancyId}`,
        kind: "rent",
        lane: "needs_you",
        owner: "you",
        propertyId: null,
        tenancyId: l.tenancyId,
        where: l.label,
        what: "Move-out date passed",
        status: "Move-out date passed. Is the tenant still there?",
        next: { label: "Open the lease", href: `/dashboard/tenancies/${l.tenancyId}` },
        due: null,
        needsYes: false,
        followUp: null,
        doneWhen: "You end the lease, or change the move-out date.",
        urgent: false,
        ageDays: 0,
      });
    }
    if (neverUnpaid(l)) continue;
    // S882d: a returned payment the rent lane cannot tie to a month. Read as a
    // string, so this compiles whether or not the status type has it yet.
    if ((l.status as string) === "return_unclear") {
      out.push({
        key: `rent:return:${l.tenancyId}:${p.month}`,
        kind: "rent",
        lane: "needs_you",
        owner: "you",
        propertyId: null,
        tenancyId: l.tenancyId,
        where: l.label,
        what: "A payment came back",
        status: "Was it this month's or last month's?",
        next: { label: "Open Who paid", href },
        due: null,
        needsYes: false,
        followUp: null,
        doneWhen: "You say which month the returned payment was for.",
        urgent: false,
        ageDays: Math.max(0, daysFrom(p.month, today)),
      });
      continue;
    }
    const common = { kind: "rent" as const, propertyId: null, tenancyId: l.tenancyId, where: l.label, due: p.month, ageDays: Math.max(0, daysFrom(p.month, today)), needsYes: false };
    if (l.status === "late" || l.status === "part" || l.status === "returned") {
      const status =
        l.status === "returned"
          ? // S882k: "owing" is said only when the bank itself reported the return.
            l.returns.length > 0 && l.returns.every((r) => r.byHand)
            ? `A payment came back. ${dollars(l.owingCents)} is not recorded yet.`
            : `The bank sent the payment back. ${dollars(l.owingCents)} is owing.`
          : l.status === "part"
            ? `${dollars(l.paidCents)} came in. ${dollars(l.owingCents)} is not recorded yet.`
            : `No payment is recorded. ${dollars(l.owingCents)} is not marked paid.`;
      out.push({
        ...common,
        key: `rent:${l.tenancyId}:${p.month}`,
        lane: "needs_you",
        owner: "you",
        what: `${monthName} rent`,
        status,
        next: { label: "Open Who paid", href },
        followUp: null,
        doneWhen: "The month shows paid in full.",
        urgent: l.status === "returned",
        // S884b: a quick entry is offered only when it cannot double count. Not for a
        // returned payment, money with no month set, a return the page cannot place,
        // or a bank notice already waiting for this lease: those are sorted on Who paid.
        ...(l.status !== "returned" && l.owingCents > 0 && quickEntrySafe(p, l.tenancyId) ? { act: { kind: "record_rent" as const, tenancyId: l.tenancyId, month: p.month, monthName, owingCents: l.owingCents, paidCents: l.paidCents } } : {}),
      });
    } else if (l.status === "settling" && !earlier) {
      out.push({
        ...common,
        key: `rent:${l.tenancyId}:${p.month}`,
        lane: "waiting",
        owner: "vacantless",
        what: `${monthName} rent`,
        status: "A bank debit for this month has not settled yet.",
        next: { label: "Open Who paid", href },
        followUp: "Vacantless records the debit when the bank confirms it. A returned debit moves to your list.",
        doneWhen: "The debit settles and the month shows paid.",
        urgent: false,
      });
    }
  }
  for (const w of earlier ? [] : p.waiting) {
    out.push({
      key: `etransfer:${w.id}`,
      kind: "etransfer",
      lane: "needs_you",
      owner: "you",
      propertyId: null,
      tenancyId: w.suggestedTenancyId,
      where: w.counterpartyName,
      what: `An e-Transfer of ${dollars(w.amountCents)} arrived${w.txnDate ? ` on ${shortDay(w.txnDate)}` : ""}`,
      status: "Vacantless was not sure whose rent it is, so it recorded nothing.",
      next: { label: "Say whose rent it is", href },
      due: null,
      needsYes: true,
      followUp: null,
      doneWhen: "You record it against a lease or set it aside.",
      urgent: false,
      ageDays: Math.max(0, daysFrom(w.txnDate, today)),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Legal dates and missing record details, from the Ontario clock
// ---------------------------------------------------------------------------

export function clockMatters(clock: { dates: readonly ClockDate[]; gaps: readonly ClockGap[] }, label: (tenancyId: string) => string): Matter[] {
  const out: Matter[] = [];
  for (const d of clock.dates) {
    if (d.kind === "increase_needs_date") continue; // counted with the gaps below
    const now = d.late || (d.kind === "n1_serve" && d.days <= SERVE_SOON_DAYS);
    if (!now && d.days > COMING_UP_DAYS) continue;
    out.push({
      // A late date moves with today, so its key leaves the date out.
      key: `date:${d.tenancyId}:${d.kind}:${d.late ? "late" : d.date}`,
      kind: "legal_date",
      lane: now ? "needs_you" : "coming_up",
      owner: "you",
      propertyId: null,
      tenancyId: d.tenancyId,
      where: label(d.tenancyId),
      what: d.title,
      status: d.detail,
      next: { label: "Open the lease", href: `/dashboard/tenancies/${d.tenancyId}` },
      due: d.date,
      // A legal notice is always the landlord's own act.
      needsYes: d.kind === "n1_serve",
      followUp: null,
      doneWhen:
        d.kind === "n1_serve"
          ? "You serve the N1 and record the date it was served."
          : d.kind === "insurance_expires"
            ? "You record the renewed policy."
            : d.kind === "deposit_interest"
              ? "You pay or credit the interest and record it."
            : "The date passes, or you record what was done.",
      urgent: d.late,
      ...(d.kind === "n1_serve" ? { act: { kind: "rent_increase" as const, tenancyId: d.tenancyId, serveBy: d.date } } : {}),
      ageDays: Math.max(0, -d.days),
    });
  }
  const leases = new Set(clock.gaps.filter((g) => g.gap !== "insurance").map((g) => g.tenancyId));
  if (leases.size > 0) {
    out.push({
      key: "gaps:dates",
      kind: "record_gap",
      lane: "coming_up",
      owner: "you",
      propertyId: null,
      tenancyId: null,
      where: `${leases.size} ${leases.size === 1 ? "lease" : "leases"}`,
      what: "A last increase date or a deposit is missing",
      status: "Without them the rent increase and deposit interest dates cannot be worked out.",
      next: { label: "Fill them in on Dates", href: "/dashboard/dates" },
      due: null,
      needsYes: false,
      followUp: null,
      doneWhen: "Each lease has its last increase date and its deposit.",
      urgent: false,
      ageDays: 0,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tenant messages drafted and waiting for a yes
// ---------------------------------------------------------------------------

export type MatterDraft = { id: string; tenancyId: string | null; propertyId: string | null; tenantName: string | null; subject: string | null; createdAt: string | null };

export function draftMatter(m: MatterDraft, today: string): Matter {
  return {
    key: `msg:${m.id}`,
    kind: "tenant_message",
    lane: "needs_you",
    owner: "you",
    propertyId: m.propertyId,
    tenancyId: m.tenancyId,
    where: m.tenantName?.trim() || "A tenant",
    what: `A message is drafted${m.subject ? `: "${m.subject}"` : ""}`,
    status: "It does not send until you approve it.",
    next: { label: "Read and approve", href: "/dashboard/messages" },
    due: null,
    needsYes: true,
    followUp: null,
    doneWhen: "You approve it and it sends, or you dismiss it.",
    urgent: false,
    ageDays: daysFrom(m.createdAt, today),
  };
}

// ---------------------------------------------------------------------------
// The whole picture
// ---------------------------------------------------------------------------

const LANE_ORDER: Record<MatterLane, number> = { needs_you: 0, waiting: 1, coming_up: 2 };

/** Needs you first; inside a lane: urgent, then the earliest deadline, then the oldest. */
export function sortMatters(list: readonly Matter[]): Matter[] {
  return list.slice().sort(
    (a, b) =>
      LANE_ORDER[a.lane] - LANE_ORDER[b.lane] ||
      Number(b.urgent) - Number(a.urgent) ||
      (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
      b.ageDays - a.ageDays ||
      a.key.localeCompare(b.key),
  );
}

export type MattersPicture = {
  needsYou: Matter[];
  waiting: Matter[];
  comingUp: Matter[];
  yesCount: number;
  /** A read failed, so the list may be missing things. Never say "all clear" on it. */
  incomplete: boolean;
};

export function buildMatters(list: readonly Matter[], incomplete = false): MattersPicture {
  const seen = new Set<string>();
  const sorted = sortMatters(list).filter((m) => (seen.has(m.key) ? false : (seen.add(m.key), true)));
  return {
    needsYou: sorted.filter((m) => m.lane === "needs_you"),
    waiting: sorted.filter((m) => m.lane === "waiting"),
    comingUp: sorted.filter((m) => m.lane === "coming_up"),
    yesCount: sorted.filter((m) => m.lane === "needs_you" && m.needsYes).length,
    incomplete,
  };
}

/** One sentence for the top of the page and for Today. */
export function mattersHeadline(p: MattersPicture): string {
  const n = p.needsYou.length;
  const w = p.waiting.length;
  const c = p.comingUp.length;
  if (p.incomplete) return "Some records did not load. Reload before relying on this list.";
  if (n + w + c === 0) return "All clear.";
  const parts: string[] = [];
  parts.push(n === 0 ? "No step is waiting on you." : `${n} ${n === 1 ? "thing needs" : "things need"} you.`);
  if (p.yesCount > 0) parts.push(`${p.yesCount} of them ${p.yesCount === 1 ? "needs" : "need"} your yes.`);
  if (w > 0) parts.push(`${w} ${w === 1 ? "is" : "are"} waiting on someone else.`);
  if (c > 0) parts.push(`${c} coming up.`);
  return parts.join(" ");
}

export type AwayCheck = {
  /** Decide these before leaving: they are already waiting on the landlord. */
  beforeYouGo: Matter[];
  /** These come due while away. */
  dueWhileAway: Matter[];
  /** Waiting on someone else, with what happens if they stay quiet. */
  mayComeBack: Matter[];
};

/** "Find everything still outstanding before I leave": away from today for `days` days. */
export function awayCheck(p: MattersPicture, today: string, days: number): AwayCheck {
  const back = addDays(today, Math.max(1, Math.min(60, Math.floor(days))));
  return {
    beforeYouGo: p.needsYou,
    dueWhileAway: p.comingUp.filter((m) => m.due != null && m.due <= back),
    mayComeBack: p.waiting,
  };
}

export function awayDays(param: string | null | undefined): number | null {
  const n = parseInt(param ?? "", 10);
  // Dates are only loaded COMING_UP_DAYS ahead, so a longer trip cannot be answered honestly.
  return Number.isFinite(n) && n >= 1 && n <= COMING_UP_DAYS ? n : null;
}
