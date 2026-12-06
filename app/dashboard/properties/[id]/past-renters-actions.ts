"use server";

// S868c: "Past renters who may fit". Send this rental to one past renter, or to
// everyone the card shows. Only on the landlord's tap; never automatic. The
// list is worked out again here (never trusted from the form), the send waits
// for daytime where the account is, and each send is noted on the renter's
// timeline so this rental is never offered to them twice.
//
// S868g: a past_renter_invites row is inserted BEFORE each email (unique per
// renter per rental), so a double tap cannot send twice; the row is deleted if
// the send fails. At most one invite per renter per 14 days across rentals.
// No mailing address on the account (CASL), or no invites table yet: no send.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentOrg } from "@/lib/org";
import { requireCapability } from "@/lib/membership";
import { isDaytime } from "@/lib/send-hours";
import { sendPastRenterInvite, listingUrl } from "@/lib/email";
import {
  loadOrgMailingAddress,
  loadPastRentersWhoFit,
  loadPastRenterInvites,
  RENTAL_FIT_COLUMNS,
} from "@/lib/past-renters-fit-server";
import { pastRenterInviteNote, underCap, type RentalFacts } from "@/lib/past-renters-fit";
import { isPublicBookable, normalizePropertyStatus } from "@/lib/listing-state";

const back = (id: string, q: string) => `/dashboard/properties/${id}?pastrenters=${q}#past-renters`;

export async function sendPastRenterInvites(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "").trim();
  const leadId = String(formData.get("lead_id") ?? "").trim(); // empty = all shown
  if (!propertyId) redirect("/dashboard/properties");
  await requireCapability("manage_leads", back(propertyId, "forbidden"));
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();

  const { data: prop } = await supabase
    .from("properties")
    .select(RENTAL_FIT_COLUMNS)
    .eq("id", propertyId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!prop) redirect("/dashboard/properties");
  const rental = prop as unknown as RentalFacts;
  if (!isPublicBookable(normalizePropertyStatus(rental.status))) redirect(back(propertyId, "notavailable"));

  // Renter emails wait for daytime (8 AM to 9 PM) where the account is.
  if (!isDaytime(new Date(), org.booking_timezone)) redirect(back(propertyId, "night"));

  // CASL: every email names the sender with a mailing address. Fail closed.
  const sender = await loadOrgMailingAddress(supabase, org.id);
  if (!sender.ready) redirect(back(propertyId, "update"));
  if (!sender.address) redirect(back(propertyId, "noaddress"));

  const fit = await loadPastRentersWhoFit({
    client: supabase,
    admin: createAdminClient(),
    orgId: org.id,
    rental,
    timeZone: org.booking_timezone,
  });
  // Without the invites table there is no double-send guard: never send.
  if (!fit.guardReady) redirect(back(propertyId, "update"));
  const targets = leadId ? fit.toSend.filter((c) => c.leadId === leadId) : fit.toSend;
  if (targets.length === 0) redirect(back(propertyId, leadId ? "gone" : "none"));

  const url = listingUrl(propertyId);
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const c of targets) {
    // 14-day cap across all rentals, read fresh from the invites table.
    const recent = await loadPastRenterInvites(supabase, org.id, c.email.toLowerCase());
    if (recent === null) {
      failed++;
      continue;
    }
    if (!underCap(c.email, recent, Date.now())) {
      skipped++;
      continue;
    }
    // Insert first: the unique key (account, email, rental) lets one tap win.
    const { data: claim, error: claimErr } = await supabase
      .from("past_renter_invites")
      .insert({ organization_id: org.id, property_id: propertyId, lead_id: c.leadId, email_lower: c.email.toLowerCase() })
      .select("id")
      .maybeSingle();
    if (claimErr || !claim) {
      if ((claimErr as { code?: string } | null)?.code === "23505") skipped++;
      else failed++;
      continue;
    }
    const claimId = (claim as { id: string }).id;
    const res = await sendPastRenterInvite({
      lead_id: c.leadId,
      property_id: propertyId,
      renter_name: c.name,
      renter_email: c.email,
      org_name: org.name,
      brand_color: org.brand_color,
      logo_url: org.logo_url,
      mail_alias: org.mail_alias,
      reply_to_email: org.reply_to_email,
      asked_address: c.askedAddress,
      asked_at: c.askedAt,
      property_address: rental.address,
      beds: rental.beds,
      rent_cents: rental.rent_cents,
      time_zone: org.booking_timezone,
      mailing_address: sender.address,
      contact_phone: org.public_contact_phone,
      contact_email: org.public_contact_email,
    });
    if (!res.sent) {
      // Not sent: free the slot so a later tap can try again.
      await supabase.from("past_renter_invites").delete().eq("id", claimId).eq("organization_id", org.id);
      failed++;
      continue;
    }
    sent++;
    await supabase.from("messages").insert({
      organization_id: org.id,
      lead_id: c.leadId,
      channel: "email",
      direction: "outbound",
      body: pastRenterInviteNote(c.email, rental.address, url),
    });
  }

  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(
    back(propertyId, `sent-${sent}${failed > 0 ? `-fail-${failed}` : ""}${skipped > 0 ? `-skip-${skipped}` : ""}`),
  );
}
