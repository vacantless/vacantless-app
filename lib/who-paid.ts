// ============================================================================
// S881k: "Who paid this month". One screen, every lease: paid, part paid,
// late, sent back by the bank, bank debit not settled yet, and what Vacantless
// recorded by itself. Read from the rent ledger (rent_payments), failed debits
// (tenancy_nsf_charges) and e-transfers waiting for a person
// (etransfer_captures). Rent is due on the 1st: Vacantless stores no other due
// day. Pure; the page is app/dashboard/rent/who-paid.
// Tested in scripts/test-s881k-who-paid.ts.
// ============================================================================

export type WhoPaidRail = "rotessa" | "stripe" | "none";

export type WhoPaidTenancy = {
  id: string;
  address: string | null;
  tenantNames: string[];
  status: string; // active | upcoming | ended
  startDate: string | null;
  endDate: string | null; // move-out or lease end when the tenancy has ended
  rentCents: number | null;
  /** A bank debit is set up and running for this lease. */
  rail: WhoPaidRail;
};

export type WhoPaidPayment = {
  id: string;
  tenancyId: string;
  amountCents: number;
  periodMonth: string | null;
  paidOn: string | null;
  source: string | null;
  method: string | null;
};

export type WhoPaidReturn = {
  tenancyId: string;
  incurredOn: string | null;
  note: string | null;
  /** Added by a person (a bounced cheque or e-Transfer). The payment it sent back is still in the ledger. */
  byHand?: boolean;
};

export type WhoPaidWaiting = {
  id: string;
  counterpartyName: string;
  amountCents: number;
  txnDate: string | null;
  suggestedTenancyId: string | null;
};

export type WhoPaidStatus = "paid" | "part" | "late" | "returned" | "settling" | "due" | "no_rent";

export type WhoPaidLine = {
  tenancyId: string;
  label: string;
  status: WhoPaidStatus;
  rentCents: number | null;
  paidCents: number;
  owingCents: number;
  /** Paid more than the rent for this month. */
  overCents: number;
  payments: { id: string; amountCents: number; paidOn: string | null; how: string; byItself: boolean }[];
  returns: WhoPaidReturn[];
  note: string | null;
};

export type WhoPaid = {
  month: string; // YYYY-MM-01
  lines: WhoPaidLine[];
  expectedCents: number;
  receivedCents: number;
  owingCents: number;
  counts: Record<WhoPaidStatus, number>;
  /** Payments this month that nobody typed. */
  recordedByItself: number;
  waiting: WhoPaidWaiting[];
  /** Money on the ledger this month with no month set, by lease. */
  unassigned: { tenancyId: string; label: string; amountCents: number }[];
};

/** How long after the 1st a bank debit may still be settling. */
export const SETTLING_DAYS = 6;

const BY_ITSELF = new Set(["rotessa", "stripe", "etransfer", "bank"]);

/** Where a payment came from, in the landlord's words. Pure. */
export function paymentHow(p: Pick<WhoPaidPayment, "source" | "method">): string {
  switch (p.source) {
    case "rotessa":
      return "Bank debit through Rotessa";
    case "stripe":
      return "Bank debit through Stripe";
    case "etransfer":
      return "e-Transfer, read from your bank's email";
    case "bank":
      return "Matched from your bank feed";
    default:
      switch (p.method) {
        case "e_transfer":
          return "e-Transfer, entered by hand";
        case "cheque":
          return "Cheque, entered by hand";
        case "cash":
          return "Cash, entered by hand";
        default:
          return "Entered by hand";
      }
  }
}

function monthKey(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})/.exec((iso ?? "").trim());
  return m ? `${m[1]}-${m[2]}` : null;
}

function lastDay(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month.slice(0, 8)}${String(d).padStart(2, "0")}`;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Is rent owed for `month` on this lease at all? Pure. */
export function owesFor(t: Pick<WhoPaidTenancy, "status" | "startDate" | "endDate">, month: string): boolean {
  if (!["active", "upcoming", "ended"].includes(t.status)) return false;
  if (!t.startDate || t.startDate > lastDay(month)) return false;
  if (t.status === "ended" && t.endDate && t.endDate < month) return false;
  if (t.status === "ended" && !t.endDate) return false;
  return true;
}

export function whoPaidLabel(t: Pick<WhoPaidTenancy, "address" | "tenantNames">): string {
  return [t.address, t.tenantNames.join(" & ")].filter(Boolean).join(" · ") || "Lease";
}

/** The picture for one month. `month` is YYYY-MM-01, `today` is YYYY-MM-DD (Toronto). Pure. */
export function buildWhoPaid(input: {
  month: string;
  today: string;
  tenancies: readonly WhoPaidTenancy[];
  payments: readonly WhoPaidPayment[];
  returns: readonly WhoPaidReturn[];
  waiting: readonly WhoPaidWaiting[];
}): WhoPaid {
  const { month, today } = input;
  const mk = month.slice(0, 7);
  const counts: Record<WhoPaidStatus, number> = { paid: 0, part: 0, late: 0, returned: 0, settling: 0, due: 0, no_rent: 0 };
  const lines: WhoPaidLine[] = [];
  const unassigned: WhoPaid["unassigned"] = [];
  let expectedCents = 0;
  let receivedCents = 0;
  let owingCents = 0;
  let recordedByItself = 0;

  for (const t of input.tenancies) {
    if (!owesFor(t, month)) continue;
    const label = whoPaidLabel(t);
    const mine = input.payments.filter((p) => p.tenancyId === t.id);
    const forMonth = mine
      .filter((p) => monthKey(p.periodMonth) === mk)
      .sort((a, b) => (a.paidOn ?? "").localeCompare(b.paidOn ?? ""));
    // Money received in this calendar month with no month set: shown, never guessed into a month.
    const loose = mine.filter((p) => !monthKey(p.periodMonth) && monthKey(p.paidOn) === mk).reduce((s, p) => s + p.amountCents, 0);
    if (loose > 0) unassigned.push({ tenancyId: t.id, label, amountCents: loose });
    const returns = input.returns.filter((r) => r.tenancyId === t.id && monthKey(r.incurredOn) === mk);
    // S881 gate J4: a returned payment a person added by hand leaves the
    // payment row in place. The latest payment on or before each such return
    // is the one that came back, so it is not counted as received. (A Rotessa
    // return already took its own row out.)
    const cameBack = new Set<string>();
    for (const r of returns) {
      if (!r.byHand || !r.incurredOn) continue;
      const hit = [...forMonth].reverse().find((p) => !cameBack.has(p.id) && (p.paidOn ?? "") !== "" && (p.paidOn as string) <= (r.incurredOn as string));
      if (hit) cameBack.add(hit.id);
    }
    const paidCents = forMonth.reduce((s, p) => s + (cameBack.has(p.id) ? 0 : Math.max(0, p.amountCents)), 0);
    recordedByItself += forMonth.filter((p) => BY_ITSELF.has(p.source ?? "")).length;

    let status: WhoPaidStatus;
    let note: string | null = null;
    const rent = t.rentCents;
    if (rent == null || !(rent > 0)) {
      status = "no_rent";
      note = "No rent amount on this lease, so it cannot be checked. Add it on the lease.";
    } else if (paidCents >= rent) {
      status = "paid";
    } else if (returns.length > 0) {
      status = "returned";
      note = cameBack.size > 0 ? "A recorded payment came back. It is not counted here." : "The bank sent a payment back. This month is not paid.";
    } else if (paidCents > 0) {
      status = "part";
    } else if (today < month) {
      status = "due";
      note = "Not due yet.";
    } else if (today <= month) {
      status = "due";
      note = "Due today.";
    } else if (t.rail !== "none" && today <= addDays(month, SETTLING_DAYS)) {
      status = "settling";
      note = `Bank debit through ${t.rail === "rotessa" ? "Rotessa" : "Stripe"}. It shows here when the bank settles it, most often within a few business days.`;
    } else {
      status = "late";
    }
    const owing = rent != null && rent > 0 && today >= month ? Math.max(0, rent - paidCents) : 0;
    counts[status]++;
    if (rent != null && rent > 0) expectedCents += rent;
    receivedCents += paidCents;
    owingCents += owing;
    lines.push({
      tenancyId: t.id,
      label,
      status,
      rentCents: rent,
      paidCents,
      owingCents: owing,
      overCents: rent != null && rent > 0 ? Math.max(0, paidCents - rent) : 0,
      payments: forMonth.map((p) => ({
        id: p.id,
        amountCents: p.amountCents,
        paidOn: p.paidOn,
        how: cameBack.has(p.id) ? `${paymentHow(p)}, came back` : paymentHow(p),
        byItself: BY_ITSELF.has(p.source ?? ""),
      })),
      returns,
      note,
    });
  }

  const order: Record<WhoPaidStatus, number> = { returned: 0, late: 1, part: 2, no_rent: 3, settling: 4, due: 5, paid: 6 };
  lines.sort((a, b) => order[a.status] - order[b.status] || a.label.localeCompare(b.label));
  return { month, lines, expectedCents, receivedCents, owingCents, counts, recordedByItself, waiting: [...input.waiting], unassigned };
}

export const WHO_PAID_STATUS_WORDS: Record<WhoPaidStatus, string> = {
  paid: "Paid",
  part: "Part paid",
  late: "Not paid",
  returned: "Sent back by the bank",
  settling: "Bank debit not settled yet",
  due: "Not due yet",
  no_rent: "Needs a rent amount",
};

/** "2027-01-01" for a ?month=2027-01 value, else the month of `today`. Never more than a year ahead. Pure. */
export function whoPaidMonth(param: string | null | undefined, today: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((param ?? "").trim());
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 2000) {
    const asked = `${m[1]}-${m[2]}-01`;
    if (asked <= shiftMonth(`${today.slice(0, 7)}-01`, 12)) return asked;
  }
  return `${today.slice(0, 7)}-01`;
}

export function shiftMonth(month: string, by: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + by;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function monthWords(month: string): string {
  return new Date(`${month}T12:00:00Z`).toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * S881u: the held bank notice a hand-recorded e-Transfer is about, if there is
 * exactly one. Same amount, dated within 3 days of the payment, and either
 * suggested for this lease or for none. Two candidates is not sure enough, so
 * neither is closed and both stay for a person in Expenses. Pure.
 */
export function heldNoticeFor(
  payment: { tenancyId: string; amountCents: number; paidOn: string | null },
  held: readonly { id: string; amountCents: number; txnDate: string | null; suggestedTenancyId: string | null }[],
): string | null {
  if (!payment.paidOn) return null;
  const day = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86400000;
  const hits = held.filter(
    (h) =>
      h.amountCents === payment.amountCents &&
      !!h.txnDate &&
      Math.abs(day(h.txnDate) - day(payment.paidOn as string)) <= 3 &&
      (h.suggestedTenancyId == null || h.suggestedTenancyId === payment.tenancyId),
  );
  return hits.length === 1 ? hits[0].id : null;
}
