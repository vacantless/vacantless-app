// S868c: the database read for "Past renters who may fit" (rules: lib/past-renters-fit.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBlockedRenterEmails } from "./renter-email-block";
import {
  emptyLeftOut,
  pastRentersWhoFit,
  type AskedRental,
  type FitResult,
  type PastLead,
  type PastRenterInviteRow,
  type RentalFacts,
} from "./past-renters-fit";

type Client = Pick<SupabaseClient, "from">;

export const RENTAL_FIT_COLUMNS =
  "id, organization_id, address, status, beds, rent_cents, pet_friendly, pets_cats, pets_dogs, max_occupants, available_since";

/**
 * S868g: the account's sender mailing address (CASL footer). `ready` is false
 * when the column cannot be read (migration 0364 not applied yet). Never throws.
 */
export async function loadOrgMailingAddress(
  client: Client,
  orgId: string,
): Promise<{ ready: boolean; address: string | null }> {
  try {
    const { data, error } = await client.from("organizations").select("mailing_address").eq("id", orgId).maybeSingle();
    if (error) return { ready: false, address: null };
    const a = String((data as { mailing_address?: string | null } | null)?.mailing_address ?? "").trim();
    return { ready: true, address: a || null };
  } catch {
    return { ready: false, address: null };
  }
}

/** S868g: the account's invite rows (one renter's when emailLower is given), or null when the table cannot be read (fail closed). */
export async function loadPastRenterInvites(
  client: Client,
  orgId: string,
  emailLower?: string,
): Promise<PastRenterInviteRow[] | null> {
  try {
    let q = client
      .from("past_renter_invites")
      .select("email_lower, property_id, sent_at")
      .eq("organization_id", orgId);
    if (emailLower) q = q.eq("email_lower", emailLower);
    const { data, error } = await q.order("sent_at", { ascending: false }).limit(5000);
    if (error) return null;
    return (data ?? []) as PastRenterInviteRow[];
  } catch {
    return null;
  }
}

/**
 * The short list for one rental. `client` reads the account's own rows (RLS);
 * `admin` reads delivery blocks (bounces, spam, unsubscribes). Never throws:
 * on any error the list is empty. guardReady is false when past_renter_invites
 * cannot be read; the card is then read-only and nothing is sent.
 */
export async function loadPastRentersWhoFit(args: {
  client: Client;
  admin: Client | null;
  orgId: string;
  rental: RentalFacts;
  now?: Date;
  timeZone?: string;
}): Promise<FitResult> {
  const empty: FitResult = { toSend: [], sent: [], capped: [], leftOut: emptyLeftOut(), guardReady: false };
  try {
    const { client, orgId, rental } = args;
    const [{ data: leadRows, error: leadErr }, { data: rentalRows }, invites, { data: noShowRows }] = await Promise.all([
      client
        .from("leads")
        .select(
          "id, name, email, status, property_id, created_at, leased_date, move_in, email_opt_out_at, screen_has_pets, screen_pets_detail, screen_occupants, screen_custom_answers, qualify_out_reasons",
        )
        .eq("organization_id", orgId)
        .not("email", "is", null)
        .order("created_at", { ascending: false })
        .limit(5000),
      client.from("properties").select("id, address, rent_cents, beds").eq("organization_id", orgId),
      loadPastRenterInvites(client, orgId),
      client.from("showings").select("lead_id").eq("organization_id", orgId).eq("outcome", "no_show").limit(5000),
    ]);
    if (leadErr) return empty;
    const leads = (leadRows ?? []) as PastLead[];
    const rentals = new Map<string, AskedRental>(
      ((rentalRows ?? []) as AskedRental[]).map((r) => [r.id, r]),
    );
    const blocked = args.admin
      ? await loadBlockedRenterEmails(args.admin, leads.map((l) => l.email))
      : new Set<string>();
    const noShowLeadIds = new Set(
      ((noShowRows ?? []) as { lead_id: string | null }[]).map((r) => r.lead_id).filter((x): x is string => !!x),
    );
    const result = pastRentersWhoFit({
      rental,
      leads,
      rentals,
      blockedEmails: blocked,
      invites: invites ?? [],
      noShowLeadIds,
      nowMs: (args.now ?? new Date()).getTime(),
      timeZone: args.timeZone,
    });
    return { ...result, guardReady: invites !== null };
  } catch {
    return empty;
  }
}
