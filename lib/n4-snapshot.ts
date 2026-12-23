// Immutable N4 snapshot builder — the frozen inputs for a prepared Notice to End
// a Tenancy Early for Non-payment of Rent (Form N4), stored in notices.snapshot
// (migration 0140). Mirrors the N1 snapshot spine (lib/n1-render.ts N1Snapshot):
// the operator reviews the derived figures, we FREEZE them here, and every later
// render/fill reads the snapshot so the served notice can never drift.
//
// PURE: no I/O, no pdf-lib, no DB. Composes the Slice-A logic (lib/n4.ts) into one
// snapshot + a mapper to the fill model (N4FillSnapshot is a type-only import, so
// this module never drags in pdf-lib). Unit-tested in scripts/test-n4-snapshot.ts.
//
// LEGAL POSTURE (design section 4/6): prepare-first. The snapshot is the operator's
// reviewed figures for a notice THEY serve; serve-on-behalf stays gated behind the
// per-form legal-verify pass. The arrears table is derived from the rent + the
// rent_payments ledger and must RECONCILE (no unresolved credits) before it can
// fill the official form — see n4SnapshotBlocker / the fill-time guards.

import {
  N4_SEVEN_DAY_RULE_FROM,
  addDaysISO,
  deriveN4Arrears,
  deriveN4NoticeArrears,
  minN4NoticeDays,
  n4LastDayToGive,
  rentDueDateBetween,
  resolveN4TerminationDate,
  packN4ArrearsRows,
  resolveN4OwingCents,
  creditN4RowsToTotal,
  type N4FormRow,
  type RentPeriodUnit,
} from "./n4";
import type { PaymentRow } from "./payments";
import type { N4FillSnapshot } from "./n4-official-pdf";

export type N4Snapshot = {
  // Parties + unit (the landlord serves themselves in v1 -> landlord signer).
  landlordName: string;
  landlordPhone: string | null;
  rentalUnitAddress: string | null;
  tenantNames: string[];
  signer: {
    type: "landlord";
    firstName?: string | null;
    lastName?: string | null;
    dayPhone?: string | null;
  };

  // Rent basis for the arrears derive.
  rentCents: number;
  rentPeriodUnit: RentPeriodUnit;

  // Arrears — packed to the official 3-row table, reconciling to totalOwingCents.
  arrearsRows: N4FormRow[];
  computedOwingCents: number; // itemized (upper bound)
  conservativeOwingCents: number; // credits every unattributed payment (lower bound)
  overrideOwingCents: number | null;
  totalOwingCents: number; // the figure ON the form
  hadUnresolvedCredits: boolean;
  unassignedPaidCents: number;
  outOfWindowPaidCents: number;

  // Dates.
  noticeDateISO: string; // arrears "as of" + the service/notice date
  terminationDateISO: string; // pay-by-to-void date = service + min notice

  // S884k round 3 (optional: absent on notices prepared before it).
  /** Periods in the count whose rent the records could not tell. Non-empty blocks the notice. */
  unknownRentPeriods?: string[];
  /** True when the rent on file did not match the rent history. Blocks the notice. */
  rentHistoryMismatch?: boolean;
  /** Rent charged for every period that fell due before the notice date. */
  chargedAllCents?: number;
  /** All money received on the tenancy dated on or before the notice date. */
  receivedCents?: number;
  /** The rent the landlord stated for the days before the first known rent, if any. */
  earlierRentCents?: number | null;
  /** The termination date the landlord chose, if later than the minimum. */
  chosenTerminationISO?: string | null;
  /** True when the landlord confirmed rent is due on the 1st of each month. */
  rentDueOnFirstConfirmed?: boolean;

  // Provenance.
  formVersion: string; // N4_TEMPLATE_VERSION at prepare time
  capturedAtIso: string;
};

export type BuildN4Input = {
  landlordName: string;
  landlordPhone?: string | null;
  rentalUnitAddress?: string | null;
  tenantNames: string[];
  signer?: {
    firstName?: string | null;
    lastName?: string | null;
    dayPhone?: string | null;
  };
  rentCents: number;
  startDateISO: string;
  noticeDateISO: string; // the planned service date (arrears as-of + notice date)
  payments: PaymentRow[];
  firstPeriodISO?: string | null;
  rentPeriodUnit?: RentPeriodUnit;
  overrideOwingCents?: number | null;
  /**
   * S884k: true for an N4. Only rent whose due day is before the notice date is
   * counted (rent due on the notice day is not late yet). The L1, L9 and L10
   * reuse this builder for their own table and leave it off.
   */
  onlyRentPastDue?: boolean;
  /** S884k: a termination date the landlord chose. Used only when it is not before the minimum. */
  chosenTerminationISO?: string | null;
  /** S884k: the rent in force on a day, or null when unknown (lib/n4.ts n4RentOn). N4 only. */
  rentOn?: ((dayISO: string) => number | null) | null;
  /** S884k: the rent on file does not match the rent history (lib/n4.ts n4RentHistory). N4 only. */
  rentHistoryMismatch?: boolean;
  /** S884k: the earlier rent the landlord stated, kept on the notice for the recount. N4 only. */
  earlierRentCents?: number | null;
  /** S884k: count money dated on or before this day. Defaults to the notice date. N4 only. */
  moneyThroughISO?: string | null;
  /** S884k: the landlord ticked "Rent is due on the 1st of each month". N4 only. */
  rentDueOnFirstConfirmed?: boolean;
  formVersion: string;
  capturedAtIso: string;
};

/**
 * Freeze a reviewed N4 into an immutable snapshot. Derives the arrears ledger from
 * the rent + payment records as of the notice date, packs it to the official <=3
 * rows, resolves the total owing (operator override, else the tenant-protective
 * conservative floor), and computes the minimum-notice termination date. Pure.
 */
export function buildN4Snapshot(input: BuildN4Input): N4Snapshot {
  const unit: RentPeriodUnit = input.rentPeriodUnit ?? "monthly";
  // An N4 has its own count (only rent already late, each month at its own
  // rent). The L1, L9 and L10 tables keep the older count to their filing day.
  const noticeArrears = input.onlyRentPastDue
    ? deriveN4NoticeArrears({
        rentCents: input.rentCents,
        startDateISO: input.startDateISO,
        givenISO: input.noticeDateISO,
        payments: input.payments,
        rentOn: input.rentOn ?? null,
        moneyThroughISO: input.moneyThroughISO ?? null,
      })
    : null;
  const arrears =
    noticeArrears ??
    deriveN4Arrears({
      rentCents: input.rentCents,
      startDateISO: input.startDateISO,
      asOfISO: input.noticeDateISO,
      payments: input.payments,
      firstPeriodISO: input.firstPeriodISO ?? null,
    });
  const packed = packN4ArrearsRows(arrears.rows);
  // Default to the tenant-protective conservative floor (never overstates); an
  // explicit operator override still wins (resolveN4OwingCents).
  const totalOwingCents = resolveN4OwingCents(
    arrears.conservativeOwingCents,
    input.overrideOwingCents,
  );
  // Reconcile the itemized rows to the operator total. A down-override credits
  // the reduction against the oldest rows (S750; charged-paid=owing preserved,
  // rows sum EXACTLY to the total). An override ABOVE the ledger leaves the rows
  // unchanged so n4SnapshotBlocker can reject it as overstated (a void N4).
  const credited = creditN4RowsToTotal(packed.formRows, totalOwingCents);
  // On an N4 the table lists only periods with something still owing. A row
  // the landlord's lower total has fully covered is left off.
  const reconciledRows = noticeArrears ? credited.filter((r) => Math.round(r.owingCents || 0) > 0) : credited;
  // The minimum date, or a later one the landlord chose. A chosen date before
  // the minimum is never used here; the action refuses it first.
  const terminationDateISO = resolveN4TerminationDate(input.noticeDateISO, unit, input.chosenTerminationISO).terminationDateISO;

  return {
    landlordName: input.landlordName,
    landlordPhone: input.landlordPhone ?? null,
    rentalUnitAddress: input.rentalUnitAddress ?? null,
    tenantNames: input.tenantNames,
    signer: {
      type: "landlord",
      firstName: input.signer?.firstName ?? null,
      lastName: input.signer?.lastName ?? null,
      dayPhone: input.signer?.dayPhone ?? null,
    },
    rentCents: input.rentCents,
    rentPeriodUnit: unit,
    arrearsRows: reconciledRows,
    computedOwingCents: arrears.computedOwingCents,
    conservativeOwingCents: arrears.conservativeOwingCents,
    overrideOwingCents: input.overrideOwingCents ?? null,
    totalOwingCents,
    hadUnresolvedCredits: arrears.hasUnresolvedCredits,
    unassignedPaidCents: arrears.unassignedPaidCents,
    outOfWindowPaidCents: arrears.outOfWindowPaidCents,
    noticeDateISO: input.noticeDateISO,
    terminationDateISO,
    ...(noticeArrears
      ? {
          unknownRentPeriods: noticeArrears.unknownRentPeriods,
          rentHistoryMismatch: input.rentHistoryMismatch === true,
          chargedAllCents: noticeArrears.chargedAllCents,
          receivedCents: noticeArrears.receivedCents,
          earlierRentCents: input.earlierRentCents ?? null,
          chosenTerminationISO: input.chosenTerminationISO ?? null,
          rentDueOnFirstConfirmed: input.rentDueOnFirstConfirmed === true,
        }
      : {}),
    formVersion: input.formVersion,
    capturedAtIso: input.capturedAtIso,
  };
}

/**
 * S884k: the builder for a Form N4 itself. The amount follows THE RULE in
 * lib/n4.ts deriveN4NoticeArrears: rent that fell due before the notice date,
 * minus all money received by then, oldest period first. Use this for every
 * N4; buildN4Snapshot stays for the L1, L9 and L10 tables, which count to
 * their filing day. `firstPeriodISO` is not used for an N4.
 */
export function buildN4NoticeSnapshot(input: Omit<BuildN4Input, "onlyRentPastDue">): N4Snapshot {
  return buildN4Snapshot({ ...input, onlyRentPastDue: true });
}

/**
 * Why (if anything) a snapshot cannot yet produce a valid official N4 — the same
 * fail-closed contract fillOfficialN4 enforces, surfaced BEFORE we persist/serve
 * so the operator gets a clear reason instead of a 500. Null = ready to fill.
 */
export function n4SnapshotBlocker(
  snap: N4Snapshot,
): "no_arrears" | "unresolved_credits" | "not_reconciling" | "overstated" | "rent_unknown" | "rent_mismatch" | null {
  // S884k: rent the records cannot tell. Never guess. Name the real cause.
  if (snap.rentHistoryMismatch) return "rent_mismatch";
  if ((snap.unknownRentPeriods ?? []).length > 0) return "rent_unknown";
  if (snap.totalOwingCents <= 0) return "no_arrears";
  // Unassigned / out-of-window payments mean the ledger isn't reconciled: the
  // itemized rows (computed) and the conservative total disagree, so the table
  // can't be trusted. Operator assigns the payments to periods first.
  if (snap.hadUnresolvedCredits) return "unresolved_credits";
  if (snap.arrearsRows.length > 3) return "not_reconciling";
  let rowsOwe = 0;
  for (const r of snap.arrearsRows) {
    if (Math.round(r.owingCents || 0) < 0) return "not_reconciling";
    rowsOwe += Math.round(r.owingCents || 0);
  }
  if (rowsOwe > Math.round(snap.totalOwingCents)) return "not_reconciling";
  // The total must never EXCEED what the itemized rows support (an override
  // above the ledger, or any total > summed rows) - that overstates and voids.
  if (Math.round(snap.totalOwingCents) > rowsOwe) return "overstated";
  return null;
}

/** A prepared snapshot is fillable iff there is no blocker. */
export function n4SnapshotReady(snap: N4Snapshot): boolean {
  return n4SnapshotBlocker(snap) === null;
}

/** Map the stored snapshot to the official-form fill model (lib/n4-official-pdf). */
export function snapshotToN4Fill(snap: N4Snapshot): N4FillSnapshot {
  return {
    tenantNames: snap.tenantNames,
    landlordName: snap.landlordName,
    rentalUnitAddress: snap.rentalUnitAddress ?? "",
    totalOwingCents: snap.totalOwingCents,
    terminationDateISO: snap.terminationDateISO,
    arrearsRows: snap.arrearsRows,
    signer: {
      type: "landlord",
      firstName: snap.signer.firstName ?? undefined,
      lastName: snap.signer.lastName ?? undefined,
      dayPhone: snap.signer.dayPhone ?? undefined,
    },
  };
}

// --- S884k: a notice keeps the rule and the form of its own day ---------------

/**
 * True when the snapshot was prepared on the form version the app fills today.
 * A notice prepared on an earlier Board form (for example v.01/04/2022, used
 * before the 2026/09 N4) must never be filled again onto a form that did not
 * exist on its day: the copy that was served is the record. Callers refuse the
 * re-fill and still show the snapshot's own dates and amounts.
 */
export function n4SnapshotOnCurrentForm(
  snap: Pick<N4Snapshot, "formVersion">,
  currentFormVersion: string,
): boolean {
  return !!snap.formVersion && snap.formVersion === currentFormVersion;
}

/** The notice period the snapshot itself carries: its own dates, never today's rule. */
export function n4SnapshotNoticeDays(
  snap: Pick<N4Snapshot, "noticeDateISO" | "terminationDateISO">,
): number {
  const a = Date.parse(`${snap.noticeDateISO.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${snap.terminationDateISO.slice(0, 10)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export type N4HandServiceProblem = "bad_day" | "future_day" | "before_prepared" | "too_early" | "rent_not_due" | "old_form";

type HandCheckSnap = Pick<N4Snapshot, "terminationDateISO" | "rentPeriodUnit"> &
  Partial<Pick<N4Snapshot, "noticeDateISO" | "formVersion" | "arrearsRows">>;

/** The first day of the latest rent period a table row covers (a combined row ends in its last month). */
function lastPeriodStart(row: Pick<N4FormRow, "fromISO" | "toISO">): string {
  const monthStart = `${row.toISO.slice(0, 7)}-01`;
  return row.fromISO > monthStart ? row.fromISO : monthStart;
}

/**
 * S884k: true when the notice claims rent for a period that starts on or after
 * `handedISO`: rent that was not late yet on the day the tenant got it. Read
 * from the frozen table, so it also catches notices prepared under older rules.
 */
export function n4ClaimsRentNotLateOn(snap: Pick<N4Snapshot, "arrearsRows">, handedISO: string): boolean {
  return (snap.arrearsRows ?? []).some((r) => Math.round(r.owingCents || 0) > 0 && lastPeriodStart(r) >= handedISO);
}

/**
 * Why a prepared N4 cannot be recorded as handed over on `handedISO`. Null
 * means the notice stands. Pure. In order:
 *   - the day must be a real day, not after today;
 *   - no rent period on the notice may start on or after the day the tenant
 *     got it: that rent was not late yet ("rent_not_due");
 *   - the termination date printed on it is frozen, so it must still be at
 *     least the minimum days after the day the tenant really got it (RTA
 *     s. 59 (1); the rule in force on THAT day applies);
 *   - a notice given on or after September 21, 2026 must be on the Board's
 *     current N4 (O. Reg. 308/26, s. 1). A notice on the earlier form that was
 *     handed over before that day was on the right form for its day and can
 *     be recorded. Pass `currentFormVersion` to turn this check on.
 */
export function n4HandServiceProblem(
  snap: HandCheckSnap,
  handedISO: string,
  todayISO: string,
  currentFormVersion?: string,
  /** The Toronto day the draft was made. A notice cannot be handed over before it existed. */
  preparedOnISO?: string | null,
): N4HandServiceProblem | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(handedISO ?? "")) return "bad_day";
  if (handedISO > todayISO) return "future_day";
  if (preparedOnISO && handedISO < preparedOnISO.slice(0, 10)) return "before_prepared";
  // With the frozen table in hand, check the rent it really claims. Without it
  // (a bare date check), fall back to any rent due date before the notice date.
  if (snap.arrearsRows) {
    if (n4ClaimsRentNotLateOn({ arrearsRows: snap.arrearsRows }, handedISO)) return "rent_not_due";
  } else if (snap.noticeDateISO && rentDueDateBetween(handedISO, snap.noticeDateISO.slice(0, 10))) {
    return "rent_not_due";
  }
  const unit: RentPeriodUnit = snap.rentPeriodUnit ?? "monthly";
  if (snap.terminationDateISO < addDaysISO(handedISO, minN4NoticeDays(unit, handedISO))) return "too_early";
  if (
    currentFormVersion !== undefined &&
    handedISO >= N4_SEVEN_DAY_RULE_FROM &&
    !n4SnapshotOnCurrentForm({ formVersion: snap.formVersion ?? "" }, currentFormVersion)
  ) {
    return "old_form";
  }
  return null;
}

/** The minimum days that applied on the day a notice was handed over: 7 or 14. Pure. */
export function n4MinimumDaysOn(snap: Pick<N4Snapshot, "rentPeriodUnit">, handedISO: string): 7 | 14 {
  return minN4NoticeDays(snap.rentPeriodUnit ?? "monthly", handedISO);
}

/**
 * What a draft should say about handing it over: the last day the notice can
 * be given for its termination date to stand, from the same count
 * n4HandServiceProblem uses. Pure.
 */
export function n4HandOverWindow(
  snap: Pick<N4Snapshot, "terminationDateISO" | "rentPeriodUnit">,
): { lastDayISO: string } {
  return { lastDayISO: n4LastDayToGive(snap.terminationDateISO, snap.rentPeriodUnit ?? "monthly") };
}

export type N4DraftChange = "paid" | "changed";

/**
 * S884k: is less owing than this draft says? `fresh` is the same notice
 * counted again (rebuildN4Draft) with the money received by the day in
 * question. Pure.
 *   - "paid": more money has been received than when the draft was frozen,
 *     and the draft now claims more than is owing. With an override the
 *     landlord set the figure by hand, so ANY money received since refuses.
 *   - "changed": less is owing for another reason (the rent history changed),
 *     or the rent can no longer be read.
 *   - null: the draft claims no more than is owing.
 * `receivedAtFreezeCents` is for drafts frozen before the notice stored its
 * own figure: the money on record dated up to the day the draft was made.
 */
export function n4DraftChange(frozen: N4Snapshot, fresh: N4Snapshot, receivedAtFreezeCents?: number): N4DraftChange | null {
  if (fresh.rentHistoryMismatch || (fresh.unknownRentPeriods ?? []).length > 0) return "changed";
  const claimed = Math.round(frozen.totalOwingCents || 0);
  const owingNow = Math.round(fresh.computedOwingCents || 0);
  const before = frozen.receivedCents ?? receivedAtFreezeCents ?? null;
  const moreMoney = before != null && Math.round(fresh.receivedCents ?? 0) > Math.round(before);
  if (frozen.overrideOwingCents != null && moreMoney) return "paid";
  // "paid" only when more money is known to have come in. Otherwise the
  // neutral reason: it must not say the tenant paid when that is not known.
  if (owingNow < claimed) return moreMoney ? "paid" : "changed";
  return null;
}

/**
 * Count a frozen draft again for the same notice date, with the rent record
 * as given and the money in `ledger.payments` (already cut to the day in
 * question by the caller; payments dated later than that day are left out
 * there). No override: the figure is what is owing. Pure.
 */
export function rebuildN4Draft(
  frozen: N4Snapshot,
  ledger: { rentCents: number; startDateISO: string; payments: PaymentRow[]; rentOn?: ((dayISO: string) => number | null) | null; rentHistoryMismatch?: boolean },
): N4Snapshot {
  return buildN4NoticeSnapshot({
    landlordName: frozen.landlordName,
    landlordPhone: frozen.landlordPhone,
    rentalUnitAddress: frozen.rentalUnitAddress,
    tenantNames: frozen.tenantNames,
    rentCents: ledger.rentCents,
    startDateISO: ledger.startDateISO,
    noticeDateISO: frozen.noticeDateISO,
    payments: ledger.payments,
    rentPeriodUnit: frozen.rentPeriodUnit,
    chosenTerminationISO: frozen.chosenTerminationISO ?? frozen.terminationDateISO,
    rentOn: ledger.rentOn ?? null,
    rentHistoryMismatch: ledger.rentHistoryMismatch === true,
    earlierRentCents: frozen.earlierRentCents ?? null,
    // The caller has already cut the payments to the day in question.
    moneyThroughISO: "9999-12-31",
    rentDueOnFirstConfirmed: frozen.rentDueOnFirstConfirmed === true,
    formVersion: frozen.formVersion,
    capturedAtIso: frozen.capturedAtIso,
  });
}
