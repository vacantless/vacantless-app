"use server";

import { availabilityLine, notesWithAvailability, requestNoteLine } from "@/lib/viewing-request";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  sendAutoReply,
  sendBookingConfirmation,
  type AutoReplyPayload,
} from "@/lib/email";
import { sendSms, bookingConfirmationSms, smsLive } from "@/lib/sms";
import { canUseRenterSms } from "@/lib/billing";
import { parseBeds, parseRentToCents, parseDateOrNull } from "@/lib/waitlist";
import {
  isValidSlot,
  formatSlotLong,
  generateSlots,
  type Availability,
} from "@/lib/booking";
import { parseIncomeToCents, parseCount } from "@/lib/screening";
import { sendOrgNotification } from "@/lib/notifications-server";
import { viewingCalendarUrl } from "@/lib/viewing-calendar-server";
import {
  formatLeadScreeningBlock,
  resolveLeadNotifyEmailsPreferMemberFallback,
} from "@/lib/leads-notify";
import { buildTrackedLink } from "@/lib/listing-distribution";
import { leadSourceHintFromParam } from "@/lib/listing-seo";
import {
  leadAttributionReferrerEnabled,
  normalizeLeadAttributionReferrerHost,
  normalizeLeadUtmSource,
} from "@/lib/lead-attribution";
import type { NotifyMember } from "@/lib/incident-reports";
import { publicLeadSubmitEffects } from "@/lib/public-lead-dedup";
import { mergeChatPlaceholderInto } from "@/lib/chat-leads-server";
import { autoAssignBookedShowing, notifyOperatorsOfViewingBooked } from "@/lib/showing-booked-server";
import { answerRenterQuestion } from "@/lib/ai-enquiry-server";
import {
  LIMITS,
  allowHit,
  allowPublicSubmit,
  clientIpFrom,
  honeypotTripped,
} from "@/lib/public-submit-limit";

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://vacantless-app.vercel.app";
const MAX_LEAD_NOTIFY_RECIPIENTS = 10;

// A slot-taken retry (P2c, Best-In-Class QA 2026-07-01) must let the renter pick
// another time WITHOUT re-submitting personal details (which would create a
// duplicate lead). We remember the just-saved lead id server-side in a
// short-lived, httpOnly, per-property cookie — never in the URL — so the retry
// books against the SAME lead with no IDOR surface (the renter can only rebook
// the lead we saved for their own session). Cleared once a viewing is booked.
const SAVED_LEAD_COOKIE_TTL_S = 30 * 60; // 30 minutes
function savedLeadCookieName(propertyId: string): string {
  return `vl_lead_${propertyId}`;
}

// Preserve tracked-post attribution (?p=) and the browse-surface source hint
// across every redirect so a slot-taken retry never loses the source.
function withTracking(
  path: string,
  listingPostId: string,
  sourceHint: string | null = null,
  utmSource: string | null = null,
): string {
  let tracked = buildTrackedLink(path, listingPostId);
  if (sourceHint) {
    tracked = `${tracked}${tracked.includes("?") ? "&" : "?"}src=${encodeURIComponent(sourceHint)}`;
  }
  if (utmSource) {
    tracked = `${tracked}${tracked.includes("?") ? "&" : "?"}utm_source=${encodeURIComponent(utmSource)}`;
  }
  return tracked;
}

// The booking side effect shared by the first submit and the slot-taken retry:
// re-validate the chosen slot against LIVE availability, book it, and fire the
// confirmation email (+ SMS when enabled). Pure of the lead-capture concern, so
// the retry path can reuse it without re-inserting a lead. Returns which of the
// two terminal states happened; a non-slot booking error surfaces as slotTaken
// ("pick another time"), matching the original inline behaviour.
async function attemptBooking(
  supabase: ReturnType<typeof createClient>,
  leadId: string,
  propertyId: string,
  slot: string,
): Promise<{ booked: boolean; slotTaken: boolean; texted: boolean }> {
  let booked = false;
  let slotTaken = false;
  // S714d: the renter's booked screen says "emailed and texted" when a text went.
  let texted = false;
  try {
    const { data: avData } = await supabase.rpc("get_public_availability", {
      p_property_id: propertyId,
    });
    const av = avData as Availability | null;

    if (av && !isValidSlot(av, slot)) {
      slotTaken = true;
    } else if (av && isValidSlot(av, slot)) {
      const { data: bookData, error: bookErr } = await supabase.rpc(
        "book_public_showing",
        { p_lead_id: leadId, p_property_id: propertyId, p_slot: slot },
      );
      if (bookErr) {
        slotTaken = true;
        // S841h: say why in the logs. For three weeks every returning renter
        // was refused ("Booking not allowed") and the page only said the time
        // was taken, so nobody saw it. No renter details in the line.
        if (!/just taken/i.test(bookErr.message ?? "")) {
          console.error("[public-booking] refused", { property: propertyId, reason: (bookErr.message ?? "").slice(0, 120) });
        }
      }
      if (!bookErr && bookData) {
        booked = true;
        const b = bookData as {
          showing_id?: string | null;
          scheduled_at: string;
          timezone: string | null;
          org_name: string | null;
          brand_color: string | null;
          logo_url: string | null;
          mail_alias?: string | null;
          reply_to_email: string | null;
          property_address: string | null;
          renter_name: string | null;
          renter_email: string | null;
          cancel_token?: string | null;
          sms_enabled?: boolean | null;
          renter_phone?: string | null;
          sms_opt_out?: boolean | null;
        };
        const whenLabel = formatSlotLong(
          b.scheduled_at,
          b.timezone || "America/Toronto",
        );
        // Call/text-on-arrival number for the confirmation (S448). Best-effort:
        // anon can't read the org directly, so a small SECURITY DEFINER RPC
        // returns it (null -> the line is skipped). NOTE: showing_instructions
        // (agent-only lockbox notes) is deliberately NOT fetched here (S473/S474).
        let leasingPhone: string | null = null;
        // Org plan gates renter SMS below (Codex P2: "Free = no texting" must be
        // enforced at the send site, not just via the sms_enabled toggle). The
        // extras RPC (migration 0126) surfaces it alongside the access notes.
        let orgPlan: string | null = null;
        let bookingRequiresConfirmation = false;
        let mailAlias: string | null = b.mail_alias ?? null;
        // S824f: the rental's renter arrival note.
        let arrivalNote: string | null = null;
        {
          const { data: extras } = await supabase.rpc(
            "get_booking_confirmation_extras",
            { p_property_id: propertyId },
          );
          const e = extras as
            | {
                leasing_phone?: string | null;
                arrival_note?: string | null;
                plan?: string | null;
                mail_alias?: string | null;
                booking_requires_confirmation?: boolean | null;
              }
            | null;
          if (e) {
            leasingPhone = e.leasing_phone ?? null;
            arrivalNote = e.arrival_note ?? null;
            orgPlan = e.plan ?? null;
            mailAlias = e.mail_alias ?? mailAlias;
            bookingRequiresConfirmation = e.booking_requires_confirmation === true;
          }
        }
        const result = await sendBookingConfirmation({
          lead_id: leadId,
          showing_id: b.showing_id ?? null,
          renter_name: b.renter_name,
          renter_email: b.renter_email,
          org_name: b.org_name,
          brand_color: b.brand_color,
          logo_url: b.logo_url,
          mail_alias: mailAlias,
          reply_to_email: b.reply_to_email,
          property_address: b.property_address,
          when_label: whenLabel,
          cancel_url: b.cancel_token
            ? `${APP_URL}/showing/cancel/${b.cancel_token}`
            : null,
          leasing_phone: leasingPhone,
          arrival_note: arrivalNote,
          booking_requires_confirmation: bookingRequiresConfirmation,
          calendar_url: viewingCalendarUrl(b.showing_id ?? null),
        });
        if (result.sent) {
          await supabase.rpc("record_booking_email", {
            p_lead_id: leadId,
            p_to: b.renter_email,
            p_subject: result.subject ?? null,
          });
        }
        const smsAllowed = b.sms_enabled === true && canUseRenterSms(orgPlan) && smsLive();
        if (smsAllowed && b.renter_phone && !b.sms_opt_out) {
          // S717: the shared-number gate needs the org; the booking RPC does
          // not return it, so read it off the property.
          const smsAdmin = createAdminClient();
          const { data: propOrg } = smsAdmin
            ? await smsAdmin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle()
            : { data: null };
          const sms = await sendSms({
            organizationId: (propOrg?.organization_id as string | null | undefined) ?? null,
            to: b.renter_phone,
            body: bookingConfirmationSms({
              org_name: b.org_name,
              property_address: b.property_address,
              when_label: whenLabel,
              booking_requires_confirmation: bookingRequiresConfirmation,
              arrival_phone: leasingPhone,
              arrival_note: arrivalNote,
            }),
          });
          if (sms.sent) {
            texted = true;
            await supabase.rpc("record_booking_sms", {
              p_lead_id: leadId,
              p_to: b.renter_phone,
            });
          }
        }

        // Auto-route the new viewing to a showing agent when the org opted in
        // (S443). Best-effort + dark by default, so this is a no-op for every org
        // that hasn't turned it on. Runs after the renter's confirmation is sent.
        if (b.showing_id) {
          await autoAssignBookedShowing(b.showing_id);
          await notifyOperatorsOfViewingBooked(b.showing_id);
        }
      }
    }
  } catch {
    // swallow — the lead is saved; the caller falls back appropriately.
  }
  return { booked, slotTaken, texted };
}

// Notify the org's leasing team that a new lead came in — the first
// Agile→Vacantless teardown event (replaces Zap 362007976). Runs on the anon
// submit-lead path, so it reads the org + member emails (RLS-hidden from anon)
// via the service-role admin client, exactly like notifyOperatorsOfNewReport
// (Slice 4). Best-effort: it NEVER throws, so a mail failure can't turn a
// captured lead into an error for the renter. The customizable substrate
// (Automations & Templates) overrides copy/recipients/on-off per org; this only
// supplies the default audience + the {{token}} values.
async function notifyOperatorsOfNewLead(
  payload: AutoReplyPayload,
  extra: { phone: string; moveIn: string; noSuitableTime: boolean; noTimesOpen?: boolean; availability?: string | null },
): Promise<void> {
  try {
    const admin = createAdminClient();
    if (!admin) return; // no service key -> can't read members; skip quietly

    const { data: org } = await admin
      .from("organizations")
      .select("id, name, brand_color, logo_url, mail_alias, reply_to_email, public_contact_email")
      .eq("id", payload.org_id)
      .maybeSingle();
    if (!org) return;
    // S828c: a landlord who books each viewing themselves is not told to open times.
    const { data: byRequestRow } = await admin
      .from("organizations")
      .select("viewings_by_request")
      .eq("id", payload.org_id)
      .maybeSingle();
    const byRequest = (byRequestRow as { viewings_by_request?: boolean } | null)?.viewings_by_request === true;

    // Org members -> resolve each one's auth email, then keep the leasing roles.
    const { data: memberRows } = await admin
      .from("memberships")
      .select("user_id, role")
      .eq("organization_id", payload.org_id);
    const members: NotifyMember[] = [];
    for (const m of (memberRows ?? []) as { user_id: string; role: string }[]) {
      const { data: u } = await admin.auth.admin.getUserById(m.user_id);
      members.push({ role: m.role, email: u?.user?.email ?? null });
    }
    // B4 (first-pilot friction pass): a captured lead must never notify nobody.
    // The resolver routes to leasing-role members first (every org's creator is
    // owner_admin, so the happy path reaches the operator's own login email).
    // When no leasing-role member email resolves, fall back to a real member/
    // login BEFORE the org's PUBLIC renter-facing reply-to / contact address:
    // during concierge/proxy onboarding that public address is often the real
    // landlord being set up on their behalf (e.g. Paul Schwartz), who must NOT
    // receive operator lead alerts driven by a proxy login (S450, Codex dogfood
    // #1). The public contact stays an absolute last resort so a lead is never
    // silently dropped.
    const operatorFallback = resolveLeadNotifyEmailsPreferMemberFallback(members, [
      org.reply_to_email,
      org.public_contact_email,
    ]).slice(0, MAX_LEAD_NOTIFY_RECIPIENTS);

    // Pull the lead's screening snapshot (the RPC already wrote the authoritative
    // values + custom-answer prompts) so the email can inline it — notification
    // parity (S332). Best-effort: a read miss just yields an empty block.
    const { data: lead } = await admin
      .from("leads")
      .select(
        "screen_income_cents, screen_occupants, screen_has_pets, screen_pets_detail, screen_custom_answers",
      )
      .eq("id", payload.lead_id)
      .maybeSingle();
    const screening = formatLeadScreeningBlock(lead);

    await sendOrgNotification({
      client: admin,
      org: {
        id: org.id,
        name: org.name,
        brand_color: org.brand_color,
        logo_url: org.logo_url,
        reply_to_email: org.reply_to_email,
      },
      eventKey: "leasing.new_lead",
      vars: {
        org_name: org.name ?? "",
        property_address: payload.property_address ?? "(unspecified property)",
        lead_name: payload.renter_name?.trim() || "(no name given)",
        lead_email: payload.renter_email?.trim() || "(no email)",
        lead_phone: extra.phone.trim() || "(no phone)",
        move_in: extra.moveIn.trim() || "(not specified)",
        // S799c: a landlord with no hours set was told the renter "could not
        // find a workable time", which hid the real cause.
        // S828c: plus when the renter said they can come.
        no_suitable_time_note: requestNoteLine({
          noTimesOpen: extra.noTimesOpen === true,
          noSuitableTime: extra.noSuitableTime,
          byRequest,
          availability: extra.availability ?? null,
        }),
        screening,
        renter_message: "",
        dashboard_url: `${APP_URL}/dashboard/leads/${payload.lead_id}`,
      },
      operatorFallback,
      action: {
        label: "Open the inquiry",
        url: `${APP_URL}/dashboard/leads/${payload.lead_id}`,
      },
    });
  } catch {
    // Swallow — the lead is saved; the operator alert is best-effort.
  }
}

// Public, unauthenticated lead submission. Calls a SECURITY DEFINER RPC that
// resolves the org from the property and inserts the lead — the renter can
// create a lead but can never read or target another tenant's data. If the
// renter also picked a showing slot, we book it (M3) and send a booking
// confirmation; otherwise we fall back to the M2 instant auto-reply. Every
// email path is best-effort: nothing here can turn a captured lead into an
// error for the renter.
export async function submitLead(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;

  // S742b: a hidden field people never see. Text in it means a script, not a
  // renter; answer as if it worked and do nothing.
  if (honeypotTripped((k) => formData.get(k))) {
    redirect(`/r/${propertyId}?submitted=1`);
  }
  // S742b: one connection or one rental past its limit is turned away with a
  // plain message. Counter errors never block anyone (fails open).
  {
    const hdrs = await headers();
    const gate = await allowPublicSubmit(createAdminClient(), {
      ip: clientIpFrom((n) => hdrs.get(n)),
      propertyId,
    });
    if (!gate.allowed) redirect(`/r/${propertyId}?error=limit`);
  }

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const moveInRaw = String(formData.get("move_in") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const slot = String(formData.get("slot") ?? "").trim();
  const noSuitableTime = formData.get("no_suitable_time") === "1";
  const noTimesOpen = formData.get("no_times_open") === "1";
  // S828c: when the renter can come (pills plus a short line), on request-only rentals.
  const availability = availabilityLine(formData.getAll("avail"), formData.get("avail_note"));
  // Source-tracking: a per-post tracked link carries ?p=<listing_post_id>. The
  // RPC validates it belongs to this property before stamping the lead's
  // source; an absent/foreign value safely falls back to 'website'.
  const listingPostId = String(formData.get("listing_post_id") ?? "").trim();
  const sourceHint = leadSourceHintFromParam(formData.get("src"));
  const attributionEnabled = leadAttributionReferrerEnabled();
  const referrerHost = attributionEnabled
    ? normalizeLeadAttributionReferrerHost(formData.get("ref_host"))
    : null;
  const utmSource = attributionEnabled
    ? normalizeLeadUtmSource(formData.get("utm_source"))
    : null;

  // Candidate pre-screening answers (only present when the org enabled it).
  // Parsed defensively; the RPC computes the authoritative qualify-out snapshot.
  const incomeCents = parseIncomeToCents(
    String(formData.get("screen_income") ?? ""),
  );
  const occupants = parseCount(String(formData.get("screen_occupants") ?? ""));
  const petsDetail = String(formData.get("screen_pets_detail") ?? "").trim();
  // Whether the renter was actually asked about pets. Keyed off an explicit
  // sentinel (screen_pets_asked) rendered only when the pets pills show (screening
  // on AND ask_pets on) — NOT the income field or a generic screening flag. The
  // pets hidden fields (screen_pets_detail/screen_has_pets) are always in the DOM,
  // so absence alone can't tell a SUPPRESSED pets question from an answered "no".
  // Without the sentinel the answer is null (unknown), so a suppressed question is
  // never stored/shown as a misleading "No" (Codex P2), and it still flags when
  // income is suppressed but pets is asked.
  const petsAsked = formData.has("screen_pets_asked");
  // A pet is indicated by the checkbox OR by typing pet details.
  const hasPets = petsAsked
    ? formData.get("screen_has_pets") != null || petsDetail.length > 0
    : null;

  // Custom pre-screening answers (S291). The form names each field cq_<questionId>.
  // We pass the raw {question_id, answer} pairs; the RPC re-fetches the org's
  // active questions and authoritatively normalizes + snapshots them (it ignores
  // any id that is not a real active question for this org).
  const customAnswers: { question_id: string; answer: string }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("cq_")) continue;
    const answer = String(value ?? "").trim();
    if (answer.length === 0) continue;
    customAnswers.push({ question_id: key.slice(3), answer });
  }

  const leadParams: Record<string, unknown> = {
    p_property_id: propertyId,
    p_name: name || null,
    p_email: email || null,
    p_phone: phone || null,
    p_move_in: moveInRaw || null,
    p_notes: notesWithAvailability(notes, availability),
    p_listing_post_id: listingPostId || null,
    p_income_cents: incomeCents,
    p_occupants: occupants,
    p_has_pets: hasPets,
    p_pets_detail: petsDetail || null,
    p_custom_answers: customAnswers,
    p_no_suitable_time: noSuitableTime,
  };
  if (sourceHint) leadParams.p_source_hint = sourceHint;
  if (attributionEnabled) {
    if (referrerHost) leadParams.p_referrer_host = referrerHost;
    if (utmSource) leadParams.p_utm_source = utmSource;
  }

  const supabase = createClient();

  // S629: authoritative server-side phone gate. When this org requires a phone
  // number on inquiries and none was submitted, block the insert (mirrors the
  // client-side `required`, and covers no-JS / programmatic submits + tampering).
  // Only pay for the lookup when phone is actually missing; read the flag through
  // the same SECURITY DEFINER RPC the public page uses (anon can't read
  // organizations directly). Absent/false flag => behaves exactly as before.
  if (!phone) {
    const { data: gate } = await supabase.rpc("get_public_listing", {
      p_property_id: propertyId,
    });
    const requirePhone =
      (gate as { inquiry_require_phone?: boolean } | null)
        ?.inquiry_require_phone === true;
    if (requirePhone) {
      redirect(
        withTracking(
          `/r/${propertyId}?error=1`,
          listingPostId,
          sourceHint,
          utmSource,
        ),
      );
    }
  }

  // S857a: submit_public_lead runs through the server's service-role client.
  // Execute is revoked from anon and authenticated (0346), so the only way in
  // is this action, after the S742b limits above. No key means no save.
  const leadAdmin = createAdminClient();
  if (!leadAdmin) {
    redirect(
      withTracking(
        `/r/${propertyId}?error=1`,
        listingPostId,
        sourceHint,
        utmSource,
      ),
    );
  }
  const { data, error } = await leadAdmin.rpc("submit_public_lead", leadParams);

  if (error) {
    redirect(
      withTracking(
        `/r/${propertyId}?error=1`,
        listingPostId,
        sourceHint,
        utmSource,
      ),
    );
  }

  const payload = data as AutoReplyPayload | null;
  if (!payload?.lead_id) {
    redirect(
      withTracking(
        `/r/${propertyId}?submitted=1`,
        listingPostId,
        sourceHint,
        utmSource,
      ),
    );
  }

  // Remember this lead server-side (httpOnly, per-property, short-lived) so a
  // slot-taken retry can rebook WITHOUT re-collecting details or duplicating the
  // lead (P2c). Set before any redirect (redirect() throws).
  (await cookies()).set(savedLeadCookieName(propertyId), payload.lead_id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: `/r/${propertyId}`,
    maxAge: SAVED_LEAD_COOKIE_TTL_S,
  });

  const leadReused = payload.lead_reused === true;
  const leadHasShowing = payload.lead_has_showing === true;

  // S842a: a returning renter (attached by S710 within 60 days) who already
  // holds a future viewing on this rental must not book a second one by
  // sending the form again (0334 opened booking to returning renters).
  let heldShowingAt: string | null = null;
  if (
    !leadReused &&
    slot.length > 0 &&
    (payload as { lead_returning?: boolean }).lead_returning === true
  ) {
    try {
      const heldAdmin = createAdminClient();
      if (heldAdmin) {
        const { data: held } = await heldAdmin
          .from("showings")
          .select("scheduled_at")
          .eq("lead_id", payload.lead_id)
          .eq("property_id", propertyId)
          .eq("outcome", "scheduled")
          .gt("scheduled_at", new Date().toISOString())
          .order("scheduled_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        heldShowingAt = (held as { scheduled_at?: string } | null)?.scheduled_at ?? null;
      }
    } catch {
      heldShowingAt = null;
    }
  }

  // S767: a renter who first wrote in the Marketplace chat (saved by the
  // helper or Quick replies, name only) and now books with the link: this new
  // lead takes that place, so there is one renter, not two. Best effort.
  if (!leadReused) {
    const mergeAdmin = createAdminClient();
    if (mergeAdmin) await mergeChatPlaceholderInto(mergeAdmin, { newLeadId: payload.lead_id, propertyId, name });
  }
  let outcome: "submitted" | "booked" | "booking_failed" =
    leadReused && leadHasShowing ? "booked" : "submitted";
  const initialEffects = publicLeadSubmitEffects({
    leadReused,
    leadHasShowing,
    hasSlot: slot.length > 0,
    outcome,
    heldShowingAt,
  });

  // Tell the leasing team a new lead landed (best-effort; never blocks the
  // renter). Suppress this on RPC-reused leads so server-side dedup also dedups
  // the "new inquiry" operator email, not only the row insert.
  if (initialEffects.notifyNewLead) {
    await notifyOperatorsOfNewLead(payload, {
      phone,
      moveIn: moveInRaw,
      noSuitableTime,
      noTimesOpen,
      availability,
    });
  }

  // The renter picked a time but it was no longer bookable (already taken
  // between page load and submit, or won a same-instant race). Drives a distinct
  // "that time was just taken" state on the page instead of the generic
  // inquiry-received message (audit B1). The lead is still saved either way.
  let slotTaken = false;
  let texted = false;

  // S728: pre-screening gate. When the account gates self-booking and this
  // renter's answers qualified out, the lead is filed and the renter hears
  // the team will be in touch; no slot is booked and no booking link is sent.
  const gated = payload.gate_booking === true && payload.qualified_out === true;

  // --- Booking path -------------------------------------------------------
  if (initialEffects.attemptBooking && !gated) {
    const r = await attemptBooking(supabase, payload.lead_id, propertyId, slot);
    slotTaken = r.slotTaken;
    texted = r.texted;
    outcome = r.booked ? "booked" : "booking_failed";
  }

  const effects = publicLeadSubmitEffects({
    leadReused,
    leadHasShowing,
    hasSlot: slot.length > 0,
    outcome,
    heldShowingAt,
  });

  // --- Auto-reply path (no slot, or booking failed) -----------------------
  if (effects.sendAutoReply) {
    try {
      // S702: when the listing has open viewing times, the auto-reply carries
      // the booking page (with this lead's tracking) so the renter can book
      // without waiting for a callback. No open times -> the old wording.
      let bookingUrl: string | null = null;
      try {
        const { data: avData } = await supabase.rpc("get_public_availability", {
          p_property_id: propertyId,
        });
        const av = avData as Availability | null;
        if (!gated && av && generateSlots(av).some((d) => d.slots.length > 0)) {
          bookingUrl = `${APP_URL}${withTracking(
            `/r/${propertyId}`,
            listingPostId,
            sourceHint,
            utmSource,
          )}`;
        }
      } catch {
        bookingUrl = null;
      }
      // S702: answer the renter's own question from the rental's facts.
      let answerText: string | null = null;
      try {
        const admin = createAdminClient();
        // S742b: at most LIMITS.aiPerProperty answers an hour per rental.
        const aiOk = notes
          ? await allowHit(admin, `ai:${propertyId}`, LIMITS.aiPerProperty)
          : false;
        if (admin && notes && aiOk) answerText = await answerRenterQuestion(admin, propertyId, notes);
      } catch {
        answerText = null;
      }
      const result = await sendAutoReply({
        ...payload,
        booking_url: bookingUrl,
        answer_text: answerText,
      });
      if (result.sent) {
        await supabase.rpc("record_auto_reply", {
          p_lead_id: payload.lead_id,
          p_subject: result.subject ?? null,
          p_to: payload.renter_email,
        });
      }
    } catch {
      // swallow — the lead is already saved; auto-reply is non-critical.
    }
  }

  // A booked viewing closes the retry loop — drop the saved-lead cookie.
  if (outcome === "booked" || heldShowingAt) {
    (await cookies()).delete(savedLeadCookieName(propertyId));
  }

  if (heldShowingAt) {
    redirect(
      withTracking(
        `/r/${propertyId}?submitted=already&at=${encodeURIComponent(heldShowingAt)}`,
        listingPostId,
        sourceHint,
        utmSource,
      ),
    );
  }

  const submittedState =
    outcome === "booked" ? "booked" : slotTaken ? "slottaken" : gated ? "review" : "1";
  redirect(
    withTracking(
      `/r/${propertyId}?submitted=${submittedState}${outcome === "booked" && texted ? "&texted=1" : ""}`,
      listingPostId,
      sourceHint,
      utmSource,
    ),
  );
}

// Slot-taken retry (P2c): book another time against the lead we already saved,
// WITHOUT re-collecting personal details or creating a duplicate lead. The lead
// id comes from the httpOnly per-property cookie set on the first submit — never
// from the client — so a renter can only rebook their own saved inquiry. Falls
// back to the full inquiry form if the cookie is gone (expired / cleared).
export async function rebookSavedLead(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;
  const slot = String(formData.get("slot") ?? "").trim();
  const listingPostId = String(formData.get("listing_post_id") ?? "").trim();
  const sourceHint = leadSourceHintFromParam(formData.get("src"));
  const utmSource = leadAttributionReferrerEnabled()
    ? normalizeLeadUtmSource(formData.get("utm_source"))
    : null;

  const cookieName = savedLeadCookieName(propertyId);
  const leadId = (await cookies()).get(cookieName)?.value ?? "";
  if (!leadId) {
    // No saved lead (cookie expired/cleared) — send them to the full form.
    redirect(withTracking(`/r/${propertyId}`, listingPostId, sourceHint, utmSource));
  }
  if (!slot) {
    redirect(
      withTracking(
        `/r/${propertyId}?submitted=slottaken`,
        listingPostId,
        sourceHint,
        utmSource,
      ),
    );
  }

  const supabase = createClient();
  const { booked, texted } = await attemptBooking(supabase, leadId, propertyId, slot);

  if (booked) {
    (await cookies()).delete(cookieName);
    redirect(
      withTracking(
        `/r/${propertyId}?submitted=booked${texted ? "&texted=1" : ""}`,
        listingPostId,
        sourceHint,
        utmSource,
      ),
    );
  }
  // Still taken (or a race) — keep the cookie so they can try yet another time.
  redirect(
    withTracking(
      `/r/${propertyId}?submitted=slottaken`,
      listingPostId,
      sourceHint,
      utmSource,
    ),
  );
}

// ---------------------------------------------------------------------------
// Public "Join the waiting list" (S457). Shown on a listing that is no longer
// available: the renter leaves their contact + optional preferences and we add
// them via the SECURITY DEFINER join_waitlist RPC (the org is resolved from the
// property server-side; anon has no direct table grant). Best-effort +
// redirect-based; a soft failure still returns the renter to the page.
// ---------------------------------------------------------------------------
export async function joinWaitlist(formData: FormData) {
  const propertyId = String(formData.get("property_id") ?? "");
  if (!propertyId) return;

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim();
  const bedsMin = parseBeds(String(formData.get("beds_min") ?? ""));
  const maxRentCents = parseRentToCents(String(formData.get("max_rent") ?? ""));
  const moveInBy = parseDateOrNull(String(formData.get("move_in_by") ?? ""));

  // A reachable channel is required; bounce back with a hint flag otherwise.
  if (!email && !phone) {
    redirect(`/r/${propertyId}?waitlist=needcontact`);
  }

  // S857a: the same S742b limits as the inquiry form, then join_waitlist runs
  // through the server's service-role client (execute revoked from anon and
  // authenticated in 0346). Past the limit, answer as if it worked and save
  // nothing: the waitlist panel has no error line, and the limits are far
  // above any real renter's use.
  {
    const hdrs = await headers();
    const gate = await allowPublicSubmit(createAdminClient(), {
      ip: clientIpFrom((n) => hdrs.get(n)),
      propertyId,
    });
    if (!gate.allowed) redirect(`/r/${propertyId}?waitlist=joined`);
  }

  const waitlistAdmin = createAdminClient();
  // Soft no-op on any RPC error or a missing key: never turn a renter's join
  // into an error page.
  await waitlistAdmin?.rpc("join_waitlist", {
    p_property_id: propertyId,
    p_name: name || null,
    p_email: email || null,
    p_phone: phone || null,
    p_beds_min: bedsMin,
    p_max_rent_cents: maxRentCents,
    p_move_in_by: moveInBy,
    p_message: message || null,
  });

  redirect(`/r/${propertyId}?waitlist=joined`);
}
