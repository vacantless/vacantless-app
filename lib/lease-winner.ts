// S820e: when a unit is marked Rented (a crew tap on the unit progress link,
// or the landlord's Leased save), the renter who signed the accepted offer in
// Vacantless moves to Leased too, so Renters matches the unit. Only that case:
// a signed offer is proof. Being sent an application (ours or the account's
// Buildium link) is not: on an own-form account the real tenant may have
// applied in that system without ever being a renter here (Noam, 2026-11-19).
// Two accepted offers, or none: nobody changes. Pure.

export type LeaseCandidate = {
  id: string;
  status: string | null;
  acceptedOffer: boolean;
};

const CLOSED = new Set(["leased", "lost"]);

export function pickLeaseWinner(candidates: LeaseCandidate[]): string | null {
  const offered = candidates.filter((c) => !CLOSED.has(c.status ?? "") && c.acceptedOffer);
  return offered.length === 1 ? offered[0].id : null;
}

export const LEASE_WINNER_NOTE = "Marked Leased when the unit was marked Rented: they signed the accepted offer.";

// S873 (REVIEW-S870): the landlord picks who rented it, on Mark as rented or
// afterwards on a rented unit. Without this the tenant is unknown on every
// rented unit (Dec 8 2026: 0 of 22), so reports cannot say which site found
// the tenant, and the real tenant got the "it's rented" email with the rest.

export const LEASE_PICK_OUTSIDE = "outside";
export const LEASE_WINNER_PICKED_NOTE = "Marked Leased: picked as the renter who rented the unit.";

export type RentedPickLead = {
  id: string;
  name: string | null;
  email: string | null;
  source: string | null;
  status: string | null;
  createdAt: string;
  acceptedOffer: boolean;
  /** Latest viewing that was not cancelled, ISO, or null. */
  lastViewingAt: string | null;
};

export type RentedPickOption = { id: string; label: string; hint: string };

// leads.source holds a display name ("Facebook Marketplace", "Kijiji",
// "Zumper + PadMapper"); "website" is the account's own page.
function sourceName(s: string | null): string | null {
  const v = (s ?? "").trim();
  if (!v) return null;
  if (v === "website" || v === "Vacantless page") return "your page";
  if (v === "Facebook Marketplace") return "Marketplace";
  return v;
}

/**
 * The renters to offer in "Who rented it?", most likely first: a signed offer,
 * then a viewing (latest first), then the newest asks. Leased renters are
 * left out; Lost ones stay, because marking a unit rented closes every open
 * renter as Lost, the real tenant included. Pure.
 */
export function rentedPickOptions(
  leads: RentedPickLead[],
  opts: { timeZone?: string; max?: number } = {},
): RentedPickOption[] {
  const tz = opts.timeZone || "America/Toronto";
  const day = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: tz });
  const t = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
  return leads
    .filter((l) => l.status !== "leased")
    .sort(
      (a, b) =>
        Number(b.acceptedOffer) - Number(a.acceptedOffer) ||
        Number(!!b.lastViewingAt) - Number(!!a.lastViewingAt) ||
        t(b.lastViewingAt) - t(a.lastViewingAt) ||
        t(b.createdAt) - t(a.createdAt),
    )
    .slice(0, opts.max ?? 40)
    .map((l) => {
      const parts: string[] = [];
      if (l.acceptedOffer) parts.push("signed the offer");
      if (l.lastViewingAt) parts.push(`viewing ${day.format(new Date(l.lastViewingAt))}`);
      else parts.push(`asked ${day.format(new Date(l.createdAt))}`);
      const from = sourceName(l.source);
      if (from) parts.push(`from ${from}`);
      return {
        id: l.id,
        label: l.name?.trim() || l.email?.trim() || "A renter",
        hint: parts.join(", "),
      };
    });
}

/**
 * What the landlord's choice means. Empty: the old rule (one accepted offer).
 * "outside": nobody here rented it. A renter id: that renter, if they are one
 * of this rental's renters. Pure.
 */
export function resolveLeaseChoice(
  choice: string | null | undefined,
  candidates: LeaseCandidate[],
): { winner: string | null; picked: boolean } {
  const c = (choice ?? "").trim();
  if (!c) return { winner: pickLeaseWinner(candidates), picked: false };
  if (c === LEASE_PICK_OUTSIDE) return { winner: null, picked: false };
  const hit = candidates.find((x) => x.id === c && x.status !== "leased");
  return hit ? { winner: hit.id, picked: true } : { winner: pickLeaseWinner(candidates), picked: false };
}
