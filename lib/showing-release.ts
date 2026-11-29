import type { SupabaseClient } from "@supabase/supabase-js";
import { formatSlotLong } from "@/lib/booking";
import { sendShowingAutoReleased, sendShowingCancelledByTeam } from "@/lib/email";
import {
  canTeamCancel,
  openUnitOffers,
  releaseSaysRented,
  teamCancelNote,
  teamCancelReasonLabel,
  type OpenUnitOffer,
  type TeamCancelReason,
} from "@/lib/showing-cancel";
import { sendOrgNotification } from "@/lib/notifications-server";

export type ReleaseShowingOrg = {
  id: string;
  name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  mail_alias?: string | null;
  reply_to_email: string | null;
  public_contact_email?: string | null;
  booking_timezone?: string | null;
};

export type ReleaseUnconfirmedShowingResult = {
  released: boolean;
  /** S847e: the rental was rented, so the renter got the rented email instead. */
  rentedInstead?: boolean;
  reason?:
    | "empty_id"
    | "not_found"
    | "not_open"
    | "confirmed"
    | "past"
    | "update_missed"
    | "update_error";
};

function one<T>(rel: T | T[] | null | undefined): T | null {
  if (Array.isArray(rel)) return rel[0] ?? null;
  return (rel as T) ?? null;
}

export async function releaseUnconfirmedShowing(
  client: SupabaseClient,
  args: {
    org: ReleaseShowingOrg;
    showingId: string;
    appUrl: string;
    nowIso?: string;
    noteBody?: string;
    /** S847e: who released it, for the note when the unit turned out rented. */
    actor?: string;
  },
): Promise<ReleaseUnconfirmedShowingResult> {
  const showingId = args.showingId.trim();
  if (!showingId) return { released: false, reason: "empty_id" };

  const nowIso = args.nowIso ?? new Date().toISOString();
  const { data: row } = await client
    .from("showings")
    .select(
      "id, outcome, confirmed_at, scheduled_at, lead_id, " +
        "lead:leads(id, name, email), property:properties(id, address, status), " +
        "assigned_agent:showing_agents(id, name, email)",
    )
    .eq("id", showingId)
    .eq("organization_id", args.org.id)
    .maybeSingle();
  if (!row) return { released: false, reason: "not_found" };

  const showing = row as unknown as {
    id: string;
    outcome: string | null;
    confirmed_at: string | null;
    scheduled_at: string | null;
    lead_id: string | null;
    lead: { id: string; name: string | null; email: string | null } | null;
    property: { id: string; address: string | null; status?: string | null } | null;
    assigned_agent: { id: string; name: string | null; email: string | null } | null;
  };
  if (showing.outcome !== "scheduled") return { released: false, reason: "not_open" };
  if (showing.confirmed_at != null) return { released: false, reason: "confirmed" };
  if (!showing.scheduled_at || new Date(showing.scheduled_at).getTime() <= new Date(nowIso).getTime()) {
    return { released: false, reason: "past" };
  }

  // S847e: the unit is already rented: cancel as "unit is rented" (the renter
  // gets that email with our open units), never "your viewing was not confirmed".
  if (releaseSaysRented(one(showing.property)?.status)) {
    const r = await cancelShowingByTeam(client, {
      org: args.org,
      showingId: showing.id,
      appUrl: args.appUrl,
      reason: "unit_rented",
      actor: args.actor?.trim() || "Vacantless",
      nowIso,
      suggestOthers: true,
    });
    return r.cancelled
      ? { released: true, rentedInstead: true }
      : { released: false, reason: r.reason === "update_error" ? "update_error" : "update_missed" };
  }

  const { data: updated, error: updateErr } = await client
    .from("showings")
    .update({ outcome: "cancelled" })
    .eq("id", showing.id)
    .eq("organization_id", args.org.id)
    .eq("outcome", "scheduled")
    .is("confirmed_at", null)
    .gt("scheduled_at", nowIso)
    .select("id, lead_id")
    .maybeSingle();
  if (updateErr) return { released: false, reason: "update_error" };
  if (!updated) return { released: false, reason: "update_missed" };

  const lead = one(showing.lead);
  const property = one(showing.property);
  const agent = one(showing.assigned_agent);
  const tz = args.org.booking_timezone || "America/Toronto";
  const whenLabel = formatSlotLong(showing.scheduled_at, tz);
  const address = property?.address?.trim() || "the property";
  const noteBody =
    args.noteBody ??
    `Viewing released because it was still unconfirmed ${whenLabel}.`;

  if (showing.lead_id) {
    await client.from("messages").insert({
      organization_id: args.org.id,
      lead_id: showing.lead_id,
      channel: "note",
      direction: "outbound",
      body: noteBody,
    });
  }

  await sendShowingAutoReleased({
    renter_name: lead?.name ?? null,
    renter_email: lead?.email ?? null,
    org_name: args.org.name,
    brand_color: args.org.brand_color,
    logo_url: args.org.logo_url,
    mail_alias: args.org.mail_alias ?? null,
    reply_to_email: args.org.reply_to_email,
    property_address: property?.address ?? null,
    when_label: whenLabel,
    renter_url: property?.id ? `${args.appUrl}/r/${property.id}` : null,
  });

  await sendOrgNotification({
    client,
    org: {
      id: args.org.id,
      name: args.org.name,
      brand_color: args.org.brand_color,
      logo_url: args.org.logo_url,
      reply_to_email: args.org.reply_to_email,
    },
    eventKey: "leasing.showing_auto_released",
    audienceEmail: agent?.email ?? null,
    operatorFallback: [args.org.reply_to_email, args.org.public_contact_email]
      .filter((email): email is string => typeof email === "string" && email.includes("@"))
      .slice(0, 2),
    vars: {
      org_name: args.org.name ?? "",
      property_address: address,
      lead_name: lead?.name?.trim() || lead?.email?.trim() || "A renter",
      agent_name: agent?.name?.trim() || "there",
      showing_time: whenLabel,
      dashboard_url: showing.lead_id
        ? `${args.appUrl}/dashboard/leads/${showing.lead_id}`
        : `${args.appUrl}/dashboard/showings`,
    },
    action: {
      label: showing.lead_id ? "Open the inquiry" : "Open viewings",
      url: showing.lead_id
        ? `${args.appUrl}/dashboard/leads/${showing.lead_id}`
        : `${args.appUrl}/dashboard/showings`,
    },
  });

  return { released: true };
}

export type CancelShowingByTeamResult = {
  cancelled: boolean;
  leadId?: string | null;
  reason?: "empty_id" | "not_found" | "not_open" | "update_missed" | "update_error";
};

/** S846b: the account's open units to offer in place of a rented one. */
export async function loadOpenUnitOffers(
  client: SupabaseClient,
  orgId: string,
  rentedPropertyId: string,
  appUrl: string,
): Promise<OpenUnitOffer[]> {
  const [{ data: rented }, { data: open }] = await Promise.all([
    client.from("properties").select("beds").eq("id", rentedPropertyId).eq("organization_id", orgId).maybeSingle(),
    client
      .from("properties")
      .select("id, address, rent_cents, beds")
      .eq("organization_id", orgId)
      .eq("status", "available")
      .is("archived_at", null)
      .neq("id", rentedPropertyId)
      .limit(100),
  ]);
  const beds = (rented as { beds: number | null } | null)?.beds ?? null;
  return openUnitOffers(
    beds,
    (open ?? []) as { id: string; address: string | null; rent_cents: number | null; beds: number | null }[],
    appUrl,
  );
}

/**
 * S846 (KI1823): the team cancels a booked viewing, confirmed or not, with a
 * reason. The renter gets their own wording (never "unconfirmed"), the note
 * names who did it, and the assigned agent (else the leasing team) is told.
 */
export async function cancelShowingByTeam(
  client: SupabaseClient,
  args: {
    org: ReleaseShowingOrg;
    showingId: string;
    appUrl: string;
    reason: TeamCancelReason;
    actor: string;
    nowIso?: string;
    /** S846b: list the account's open units in a "unit is rented" email. */
    suggestOthers?: boolean;
    /** S846b: already loaded (Mark as rented cancels several at once). */
    others?: OpenUnitOffer[];
  },
): Promise<CancelShowingByTeamResult> {
  const showingId = args.showingId.trim();
  if (!showingId) return { cancelled: false, reason: "empty_id" };
  const nowIso = args.nowIso ?? new Date().toISOString();
  const { data: row } = await client
    .from("showings")
    .select(
      "id, outcome, scheduled_at, lead_id, " +
        "lead:leads(id, name, email), property:properties(id, address), " +
        "assigned_agent:showing_agents(id, name, email)",
    )
    .eq("id", showingId)
    .eq("organization_id", args.org.id)
    .maybeSingle();
  if (!row) return { cancelled: false, reason: "not_found" };
  const showing = row as unknown as {
    id: string;
    outcome: string | null;
    scheduled_at: string | null;
    lead_id: string | null;
    lead: { id: string; name: string | null; email: string | null } | null;
    property: { id: string; address: string | null } | null;
    assigned_agent: { id: string; name: string | null; email: string | null } | null;
  };
  if (!canTeamCancel(showing, new Date(nowIso).getTime())) return { cancelled: false, reason: "not_open" };

  const { data: updated, error: updateErr } = await client
    .from("showings")
    .update({ outcome: "cancelled" })
    .eq("id", showing.id)
    .eq("organization_id", args.org.id)
    .or("outcome.is.null,outcome.eq.scheduled")
    .gt("scheduled_at", nowIso)
    .select("id")
    .maybeSingle();
  if (updateErr) return { cancelled: false, reason: "update_error" };
  if (!updated) return { cancelled: false, reason: "update_missed" };

  const lead = one(showing.lead);
  const property = one(showing.property);
  const agent = one(showing.assigned_agent);
  const tz = args.org.booking_timezone || "America/Toronto";
  const whenLabel = formatSlotLong(showing.scheduled_at!, tz);
  const address = property?.address?.trim() || "the property";

  if (showing.lead_id) {
    await client.from("messages").insert({
      organization_id: args.org.id,
      lead_id: showing.lead_id,
      channel: "note",
      direction: "outbound",
      body: teamCancelNote({ reason: args.reason, actor: args.actor, whenLabel }),
    });
  }

  const others =
    args.reason === "unit_rented" && args.suggestOthers && property?.id
      ? args.others ?? (await loadOpenUnitOffers(client, args.org.id, property.id, args.appUrl).catch(() => []))
      : [];
  await sendShowingCancelledByTeam({
    reason: args.reason,
    others,
    renter_name: lead?.name ?? null,
    renter_email: lead?.email ?? null,
    org_name: args.org.name,
    brand_color: args.org.brand_color,
    logo_url: args.org.logo_url,
    mail_alias: args.org.mail_alias ?? null,
    reply_to_email: args.org.reply_to_email,
    property_address: property?.address ?? null,
    when_label: whenLabel,
    renter_url: property?.id ? `${args.appUrl}/r/${property.id}` : null,
  });

  const leadUrl = showing.lead_id ? `${args.appUrl}/dashboard/leads/${showing.lead_id}` : `${args.appUrl}/dashboard/showings`;
  await sendOrgNotification({
    client,
    org: {
      id: args.org.id,
      name: args.org.name,
      brand_color: args.org.brand_color,
      logo_url: args.org.logo_url,
      reply_to_email: args.org.reply_to_email,
    },
    eventKey: "leasing.showing_cancelled_by_team",
    audienceEmail: agent?.email ?? null,
    operatorFallback: [args.org.reply_to_email, args.org.public_contact_email]
      .filter((email): email is string => typeof email === "string" && email.includes("@"))
      .slice(0, 2),
    vars: {
      org_name: args.org.name ?? "",
      property_address: address,
      lead_name: lead?.name?.trim() || lead?.email?.trim() || "A renter",
      agent_name: agent?.name?.trim() || "there",
      showing_time: whenLabel,
      cancelled_by: args.actor,
      reason_label: teamCancelReasonLabel(args.reason),
      dashboard_url: leadUrl,
    },
    action: { label: showing.lead_id ? "Open the inquiry" : "Open viewings", url: leadUrl },
  });

  return { cancelled: true, leadId: showing.lead_id };
}

/**
 * S846b: Mark as rented cancels the rental's booked viewings the landlord left
 * ticked, as "unit is rented". Returns the renters it emailed, so the rented
 * notice does not write to them a second time.
 */
export async function cancelRentedUnitViewings(
  client: SupabaseClient,
  args: {
    org: ReleaseShowingOrg;
    propertyId: string;
    showingIds: string[];
    appUrl: string;
    actor: string;
    suggestOthers: boolean;
  },
): Promise<{ cancelled: number; leadIds: string[] }> {
  const ids = [...new Set(args.showingIds.map((x) => x.trim()).filter(Boolean))].slice(0, 50);
  if (ids.length === 0) return { cancelled: 0, leadIds: [] };
  // Only this rental's viewings, whatever the form sent.
  const { data: rows } = await client
    .from("showings")
    .select("id")
    .eq("organization_id", args.org.id)
    .eq("property_id", args.propertyId)
    .in("id", ids);
  const mine = ((rows ?? []) as { id: string }[]).map((r) => r.id);
  const others = args.suggestOthers
    ? await loadOpenUnitOffers(client, args.org.id, args.propertyId, args.appUrl).catch(() => [])
    : [];
  const leadIds: string[] = [];
  let cancelled = 0;
  for (const showingId of mine) {
    const r = await cancelShowingByTeam(client, {
      org: args.org,
      showingId,
      appUrl: args.appUrl,
      reason: "unit_rented",
      actor: args.actor,
      suggestOthers: args.suggestOthers,
      others,
    });
    if (r.cancelled) {
      cancelled++;
      if (r.leadId) leadIds.push(r.leadId);
    }
  }
  return { cancelled, leadIds };
}
