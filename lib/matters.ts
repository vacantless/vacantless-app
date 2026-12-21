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
import type { ClockDate, ClockGap } from "./ontario-clock";

export type MatterOwner = "you" | "tenant" | "trade" | "vacantless";
export type MatterLane = "needs_you" | "waiting" | "coming_up";
export type MatterKind = "repair_request" | "repair_job" | "rent" | "etransfer" | "legal_date" | "record_gap" | "tenant_message";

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
    status: string; // offered | accepted | quoted | scheduled | completed | declined | cancelled
    tradeName: string | null;
    offeredAt: string | null;
    /** Local day the trade said yes. */
    acceptedOn: string | null;
    quoteCents: number | null;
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
};

/** Tenants who have not answered go to the landlord this long after the second reminder. */
export const TENANT_QUIET_AFTER_REMINDER_DAYS = 2;
/** Or this long after being asked, when no reminders went. */
export const TENANT_QUIET_DAYS = 6;

export function jobMatter(j: MatterJob, today: string, nowMs: number): Matter {
  const urgent = j.priority === "urgent";
  const age = daysFrom(j.startedOn, today);
  const d = j.latest;
  const trade = d?.tradeName?.trim() || j.assignedTradeName?.trim() || "the trade";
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

  // A booked date wins over everything else: booking a visit does not change
  // the offer's own status, so the offer alone can still read "offered".
  const booked =
    j.visit?.status === "confirmed" && j.visit.date
      ? j.visit.date
      : j.scheduledFor ?? (d && (d.status === "scheduled" || d.status === "completed") ? d.scheduledFor : null);
  if (booked) {
    if (booked < today) {
      return {
        ...base,
        lane: "needs_you",
        owner: "you",
        due: booked,
        status: j.status === "in_progress" ? `In progress since ${shortDay(booked)}. Nobody has marked it done.` : `${trade} was booked for ${shortDay(booked)}. Nobody has said how it went.`,
        next: { label: "Mark it done, or book a return visit", href: "/dashboard/maintenance" },
        doneWhen: "You mark the job done, or book the next visit.",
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

  // Tenants are being asked when they are home.
  if (j.visit && (j.visit.status === "collecting" || j.visit.status === "proposed") && j.visit.unitsAsked > j.visit.unitsAnswered) {
    const left = j.visit.unitsAsked - j.visit.unitsAnswered;
    const line = `${left} of ${j.visit.unitsAsked} ${j.visit.unitsAsked === 1 ? "unit has" : "units have"} not said when they are home.`;
    const quiet =
      (j.visit.remindersSent >= 2 && daysFrom(j.visit.lastReminderOn, today) >= TENANT_QUIET_AFTER_REMINDER_DAYS) ||
      (j.visit.askedOn != null && daysFrom(j.visit.askedOn, today) >= TENANT_QUIET_DAYS);
    if (quiet) {
      return { ...base, lane: "needs_you", owner: "you", status: `${line} They have gone quiet.`, next: { label: "Arrange entry yourself", href: "/dashboard/maintenance" }, doneWhen: closeWords };
    }
    return { ...base, lane: "waiting", owner: "tenant", status: line, followUp: "It moves to your list if they stay quiet.", doneWhen: closeWords };
  }

  if (!d || d.status === "cancelled") {
    if (j.assignedTradeName?.trim()) {
      return { ...base, lane: "needs_you", owner: "you", status: `Assigned to ${j.assignedTradeName.trim()}. No date is booked.`, next: { label: "Book the visit", href: "/dashboard/maintenance" }, doneWhen: closeWords };
    }
    return { ...base, lane: "needs_you", owner: "you", status: "No trade has been asked yet.", next: { label: "Pick a trade", href: "/dashboard/maintenance" }, doneWhen: closeWords };
  }
  if (d.status === "declined") {
    return { ...base, lane: "needs_you", owner: "you", status: `${trade} said no.`, next: { label: "Pick another trade", href: "/dashboard/maintenance" }, doneWhen: closeWords };
  }
  if (d.status === "offered") {
    const at = d.offeredAt ? Date.parse(d.offeredAt) : NaN;
    const hours = Number.isFinite(at) ? (nowMs - at) / 3_600_000 : 0;
    const limit = urgent ? TRADE_QUIET_HOURS_URGENT : TRADE_QUIET_HOURS;
    if (hours >= limit) {
      const days = Math.floor(hours / 24);
      return {
        ...base,
        lane: "needs_you",
        owner: "you",
        status: `No answer from ${trade} ${days >= 1 ? `in ${days} ${days === 1 ? "day" : "days"}` : `in ${Math.floor(hours)} ${Math.floor(hours) === 1 ? "hour" : "hours"}`}.`,
        next: { label: "Call them or pick another trade", href: "/dashboard/maintenance" },
        doneWhen: closeWords,
      };
    }
    return {
      ...base,
      lane: "waiting",
      owner: "trade",
      status: `Waiting on ${trade} to say yes or no.`,
      followUp: `It moves to your list if there is no answer after ${limit === 1 ? "an hour" : `${limit} hours`}.`,
      doneWhen: closeWords,
    };
  }
  if (d.status === "quoted") {
    return {
      ...base,
      lane: "needs_you",
      owner: "you",
      needsYes: true,
      due: d.proposedDate && d.proposedDate >= today ? d.proposedDate : null,
      status: d.quoteCents != null ? `${trade} quoted ${dollars(d.quoteCents)}. No visit is booked until you say yes.` : `${trade} sent a quote or a date. No visit is booked until you say yes.`,
      next: { label: "See the quote", href: "/dashboard/maintenance" },
      doneWhen: closeWords,
    };
  }
  if (d.status === "accepted") {
    const sinceYes = daysFrom(d.acceptedOn, today);
    if (sinceYes >= TRADE_NO_DATE_DAYS) {
      return { ...base, lane: "needs_you", owner: "you", status: `${trade} said yes ${ago(sinceYes)} and there is still no date.`, next: { label: "Book the visit", href: "/dashboard/maintenance" }, doneWhen: closeWords };
    }
    return { ...base, lane: "waiting", owner: "trade", status: `${trade} said yes. Waiting on a date or a quote.`, followUp: `It moves to your list after ${TRADE_NO_DATE_DAYS} days with no date.`, doneWhen: closeWords };
  }
  return { ...base, lane: "needs_you", owner: "you", status: "Open, with no date booked.", next: { label: "Book the visit", href: "/dashboard/maintenance" }, doneWhen: closeWords };
}

// ---------------------------------------------------------------------------
// Rent, from the Who paid picture
// ---------------------------------------------------------------------------

/** `earlier` is a month before the current one: only what is still owing counts, and held e-Transfers are left to the current month. */
export function rentMatters(p: WhoPaid, today: string, monthName: string, earlier = false): Matter[] {
  const out: Matter[] = [];
  const href = `/dashboard/rent/who-paid?month=${p.month.slice(0, 7)}`;
  for (const l of p.lines) {
    const common = { kind: "rent" as const, propertyId: null, tenancyId: l.tenancyId, where: l.label, due: p.month, ageDays: Math.max(0, daysFrom(p.month, today)), needsYes: false };
    if (l.status === "late" || l.status === "part" || l.status === "returned") {
      const status =
        l.status === "returned"
          ? `The bank sent the payment back. ${dollars(l.owingCents)} is owing.`
          : l.status === "part"
            ? `${dollars(l.paidCents)} came in. ${dollars(l.owingCents)} is still owing.`
            : `No payment recorded yet. ${dollars(l.owingCents)} is owing.`;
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
            : "The date passes, or you record what was done.",
      urgent: d.late,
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
  return Number.isFinite(n) && n >= 1 && n <= 60 ? n : null;
}
