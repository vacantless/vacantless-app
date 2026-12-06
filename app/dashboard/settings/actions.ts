"use server";

import { normalizeScreeningLink } from "@/lib/rental-application";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { getRoleForOrg, requireCapability } from "@/lib/membership";
import {
  validateBrandIdentity,
  validateReplyToEmail,
  validateFeedbackDelayHours,
} from "@/lib/branding";
import { validateTestRecipient } from "@/lib/test-email";
import { validateScreeningSettings } from "@/lib/screening";
import {
  validateNewQuestion,
  normalizePreferredAnswer,
} from "@/lib/screening-questions";
import {
  validateLandlordContactEmail,
  validatePublicContact,
} from "@/lib/public-contact";
import {
  validatePolicyProfileSettings,
  validateBuildingPolicySettings,
  readListingDefaultsForm,
} from "@/lib/policy-profile";
import { sendTestEmail, sendNotificationEmail } from "@/lib/email";
import {
  expectedMailAliasIngestEmail,
  mailAliasProvisionForwardingReset,
  OPEN_MAIL_ALIAS_PROVISION_STATUSES,
  validateMailAliasProvisionRequest,
} from "@/lib/mail-alias-provisioning";
import { createAdminClient } from "@/lib/supabase/admin";
import { decideAccountClosure, OPEN_RENTAL_STATUSES } from "@/lib/account-closure";
import { describeWipe, wipeOrgSecrets } from "@/lib/account-closure-server";
import { adminEmails } from "@/lib/provisioning-server";
import { textingRequestEmail } from "@/lib/texting-setup-emails";
import { isAdminEmail } from "@/lib/provisioning";
import { canUseRenterSms } from "@/lib/billing";
import { parseMessageSetup } from "@/lib/message-setup-save";
import { isOrgFeatureKey } from "@/lib/feature-entitlements";
import {
  validateLogoUpload,
  extForLogoType,
  logoStoragePath,
} from "@/lib/logo";
import {
  normalizePublishChannel,
} from "@/lib/distribution-publish";
import {
  channelCapability,
  isChannelAccountStatus,
} from "@/lib/distribution-capabilities";
import { autoNumbersOn, provisionTextingNumber } from "@/lib/texting-numbers-server";

const LOGO_BUCKET = "org-logos";

function optionalText(formData: FormData, key: string, max = 500): string | null {
  const value = String(formData.get(key) ?? "").trim();
  if (!value) return null;
  return value.length > max ? value.slice(0, max) : value;
}

function optionalHttpUrl(
  formData: FormData,
  key: string,
): { ok: true; value: string | null } | { ok: false } {
  const value = optionalText(formData, key, 2048);
  if (!value) return { ok: true, value: null };
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false };
    }
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

function optionalCadCents(
  formData: FormData,
  key: string,
): { ok: true; value: number | null } | { ok: false } {
  const raw = String(formData.get(key) ?? "").trim();
  if (!raw) return { ok: true, value: null };
  const normalized = raw.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return { ok: false };
  const [dollarsPart, centsPart = ""] = normalized.split(".");
  const dollars = Number(dollarsPart);
  const cents = Number((centsPart + "00").slice(0, 2));
  if (!Number.isSafeInteger(dollars) || !Number.isInteger(cents)) return { ok: false };
  return { ok: true, value: dollars * 100 + cents };
}

// ===========================================================================
// Per-tab settings saves (S227 Settings restructure). The old single
// `updateBranding` form was split into four focused actions, each owning one
// tab/section's fields and redirecting back to the tab it lives on. All four
// require manage_settings and are redirect-based for the same reason the old
// action was: revalidate-only server actions intermittently 503 at the Vercel
// edge and the page does not refresh even though the write commits (S170 WATCH);
// a redirect-based action follows the redirect and is unaffected.
// ===========================================================================

// Shared guard: settings are admin/operator only (locked seat model) — a
// showing helper can't touch account settings.
async function requireSettingsOrg() {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  await requireCapability("manage_settings", "/dashboard/settings?forbidden=1");
  return org;
}

async function requireOwnerAdminSettingsOrg(
  forbiddenRedirect = "/dashboard/settings?tab=comms&compliance=forbidden",
) {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  const role = await getRoleForOrg(org.id);
  if (role !== "owner_admin") {
    redirect(forbiddenRedirect);
  }
  return org;
}

// Tab 1 — Public Page & Brand: business name + brand color(s).
export async function updateBrandIdentity(formData: FormData) {
  const org = await requireSettingsOrg();

  const result = validateBrandIdentity({
    name: String(formData.get("name") ?? ""),
    brand_color: String(formData.get("brand_color") ?? ""),
    brand_color_secondary: String(formData.get("brand_color_secondary") ?? ""),
  });
  if (!result.ok) {
    redirect("/dashboard/settings?tab=brand&error=1");
  }

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update(result.values)
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=brand&error=save");
  }

  redirect("/dashboard/settings?tab=brand&saved=1");
}

// Renter pre-screening. Governs the qualifying questions on the public inquiry
// form + the auto qualify-out flag. Default off. IA Step 3 (S275): the editor
// lives at its point-of-use — /dashboard/leasing/screening. S438 page-hierarchy
// split the old single save into two independent saves so the page can put WHICH
// questions are asked near the top and the auto-flag RULES in their own card
// lower down: updateScreeningQuestions owns the master switch + per-built-in ask
// toggles; updateScreeningFlags owns the flag thresholds + reason copy. Each does
// a PARTIAL update of only its own columns, so saving one never disturbs the other.

// Card 1 (top): the master switch + which built-in questions the renter form asks.
export async function updateScreeningQuestions(formData: FormData) {
  const org = await requireSettingsOrg();

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      screening_enabled: formData.get("screening_enabled") != null,
      // An unchecked box submits nothing, so absence = false ("don't ask it").
      screening_ask_income: formData.get("screening_ask_income") != null,
      screening_ask_movein: formData.get("screening_ask_movein") != null,
      screening_ask_pets: formData.get("screening_ask_pets") != null,
      screening_ask_occupants: formData.get("screening_ask_occupants") != null,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect("/dashboard/leasing/screening?screening=questions_saved");
}

// S629: independent partial update of the "require a phone on inquiries" flag. It
// governs the SAME public inquiry form as the screening card but is INDEPENDENT of
// the screening master switch (an org can require a phone without turning screening
// on), so it is its own setter writing only its own column - the established
// partial-update pattern in this file (updateScreeningQuestions vs Flags).
export async function updateInquiryRequirePhone(formData: FormData) {
  const org = await requireSettingsOrg();

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      inquiry_require_phone: formData.get("inquiry_require_phone") != null,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect("/dashboard/leasing/screening?screening=phone_saved");
}

// Card 2 (lower): the auto-flag thresholds + operator-custom reason copy. Reuses
// validateScreeningSettings for the numeric validation; enabled/ask are not this
// action's concern (dummy true), and only the flag + reason columns are written.
export async function updateScreeningFlags(formData: FormData) {
  const org = await requireSettingsOrg();

  const result = validateScreeningSettings({
    enabled: true,
    income_multiple: String(formData.get("screening_income_multiple") ?? ""),
    max_movein_days: String(formData.get("screening_max_movein_days") ?? ""),
    flag_pets: formData.get("screening_flag_pets") != null,
    reason_income: String(formData.get("screening_reason_income") ?? ""),
    reason_movein: String(formData.get("screening_reason_movein") ?? ""),
    reason_pets: String(formData.get("screening_reason_pets") ?? ""),
  });
  if (!result.ok) {
    redirect(`/dashboard/leasing/screening?screening=${result.reason}`);
  }

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      screening_income_multiple: result.values.screening_income_multiple,
      screening_max_movein_days: result.values.screening_max_movein_days,
      screening_flag_pets: result.values.screening_flag_pets,
      // S728: gate self-booking on the answers (off by default).
      screening_gate_booking: formData.get("screening_gate_booking") != null,
      screening_reason_income: result.values.screening_reason_income,
      screening_reason_movein: result.values.screening_reason_movein,
      screening_reason_pets: result.values.screening_reason_pets,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect("/dashboard/leasing/screening?screening=flags_saved");
}

// Custom pre-screening questions (S291). Operator authors arbitrary questions
// that render on the public inquiry form alongside the three built-ins. v1 is
// informational only — answers are captured + shown, never drive qualify-out.
// Both actions redirect back to the screening page (same 503-avoidance reason as
// the rest of the settings saves).
export async function addScreeningQuestion(formData: FormData) {
  const org = await requireSettingsOrg();

  const result = validateNewQuestion({
    prompt: String(formData.get("prompt") ?? ""),
    qtype: String(formData.get("qtype") ?? ""),
    preferredAnswer: String(formData.get("preferred_answer") ?? ""),
    // S294: choice options (one per line). Ignored for text/yesno.
    choices: String(formData.get("choices") ?? ""),
  });
  if (!result.ok) {
    redirect(`/dashboard/leasing/screening?screening=question_${result.reason}`);
  }

  const supabase = createClient();
  // Append after the existing questions. RLS scopes the read to this org.
  const { data: last } = await supabase
    .from("org_screening_questions")
    .select("position")
    .eq("organization_id", org.id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextPosition = (last?.position ?? 0) + 1;

  const { error } = await supabase.from("org_screening_questions").insert({
    organization_id: org.id,
    prompt: result.values.prompt,
    qtype: result.values.qtype,
    // S293: only a yes/no question can carry a preference; validateNewQuestion
    // already normalized it to null for text questions / unrecognized values.
    preferred_answer: result.values.preferredAnswer,
    // S294: choice options; validateNewQuestion already normalized this to [] for
    // text/yesno and to a deduped/trimmed list (>=2) for a choice question.
    choices: result.values.choices,
    position: nextPosition,
  });
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect("/dashboard/leasing/screening?screening=question_added");
}

// Pause / resume a custom question (S438). Turning it OFF (active=false) stops it
// rendering on the public inquiry form but keeps the definition so the operator
// can turn it back ON later without re-authoring it — the "pause without delete"
// the operator UX asked for. This replaces the old single "Remove" (which was a
// soft delete = active=false); a true delete is deleteScreeningQuestion below.
// The desired state rides in a hidden `active` field ("1"/"0"). Existing lead
// snapshots are self-contained (screen_custom_answers carries its own prompt), so
// pausing/resuming never rewrites answers already filed.
export async function setScreeningQuestionActive(formData: FormData) {
  const org = await requireSettingsOrg();
  const id = String(formData.get("question_id") ?? "").trim();
  const active = String(formData.get("active") ?? "") === "1";
  if (!id) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  const supabase = createClient();
  // RLS plus the explicit org filter prevent touching another org's question.
  const { error } = await supabase
    .from("org_screening_questions")
    .update({ active })
    .eq("id", id)
    .eq("organization_id", org.id);
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect(
    `/dashboard/leasing/screening?screening=${active ? "question_resumed" : "question_paused"}`,
  );
}

// Permanently delete a custom question (S438). Offered only on an already-off
// (paused) question in the UI, so it is a deliberate two-step action, not a
// one-click loss. A hard delete is safe: leads.screen_custom_answers is a
// self-contained snapshot (no FK to this row), so past inquiries keep their
// answers even after the question row is gone.
export async function deleteScreeningQuestion(formData: FormData) {
  const org = await requireSettingsOrg();
  const id = String(formData.get("question_id") ?? "").trim();
  if (!id) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  const supabase = createClient();
  // RLS plus the explicit org filter prevent touching another org's question.
  const { error } = await supabase
    .from("org_screening_questions")
    .delete()
    .eq("id", id)
    .eq("organization_id", org.id);
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect("/dashboard/leasing/screening?screening=question_deleted");
}

// Set / clear the operator's preferred answer on an EXISTING yes/no question
// (S293, the v2 soft flag). The preference is informational only — a mismatch
// shows a soft heads-up on the lead, it never drives qualified_out. We re-read
// the question's qtype server-side and run it through normalizePreferredAnswer,
// so a preference can never be attached to a text question even if the form is
// tampered with. An empty / "none" value clears the preference.
export async function updateScreeningPreferredAnswer(formData: FormData) {
  const org = await requireSettingsOrg();
  const id = String(formData.get("question_id") ?? "").trim();
  if (!id) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  const supabase = createClient();
  // Read the question's type (scoped to this org by RLS + the explicit filter)
  // so the preference can only ever apply to a yes/no question.
  const { data: q } = await supabase
    .from("org_screening_questions")
    .select("qtype")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!q) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  const preferred = normalizePreferredAnswer(
    q.qtype === "yesno" ? "yesno" : "text",
    String(formData.get("preferred_answer") ?? ""),
  );

  const { error } = await supabase
    .from("org_screening_questions")
    .update({ preferred_answer: preferred })
    .eq("id", id)
    .eq("organization_id", org.id);
  if (error) {
    redirect("/dashboard/leasing/screening?screening=error");
  }

  redirect("/dashboard/leasing/screening?screening=preference_saved");
}

// Tab 1 — Public Page & Brand: public contact details for the syndication feed.
// The phone is the aggregator-required account contact (Rentsync/Zumper); the
// email is optional (feed falls back to reply-to). Both blank is valid = unset.
export async function updatePublicContact(formData: FormData) {
  const org = await requireSettingsOrg();

  const result = validatePublicContact({
    phone: String(formData.get("public_contact_phone") ?? ""),
    email: String(formData.get("public_contact_email") ?? ""),
  });
  if (!result.ok) {
    redirect(`/dashboard/settings?tab=brand&feed=${result.field}`);
  }
  const landlordEmail = validateLandlordContactEmail(
    String(formData.get("landlord_campaign_email") ?? ""),
  );
  if (!landlordEmail.ok) {
    redirect("/dashboard/settings?tab=brand&feed=landlord_email");
  }

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      ...result.values,
      landlord_campaign_email: landlordEmail.value,
      // S735: the public browse pages list this organization's rentals.
      browse_listed: formData.get("browse_listed") != null,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=brand&feed=error");
  }

  // S868g: the CASL mailing address, saved on its own so a missing column
  // (migration 0364 not applied yet) never blocks the contact details.
  if (formData.has("mailing_address")) {
    const mailing = String(formData.get("mailing_address") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const { error: addrErr } = await supabase
      .from("organizations")
      .update({ mailing_address: mailing || null })
      .eq("id", org.id);
    if (addrErr) redirect("/dashboard/settings?tab=brand&feed=address_later");
  }

  redirect("/dashboard/settings?tab=brand&feed=saved");
}

// Tab — Distribution: org-level channel setup/account state. Transport,
// capability flags, and posting policy are derived from the static S480 matrix
// on the server; the form only supplies the channel key and operational fields.
export async function updateDistributionChannelAccount(formData: FormData) {
  const org = await requireSettingsOrg();

  const channel = normalizePublishChannel(formData.get("channel"));
  if (!channel) {
    redirect("/dashboard/settings?tab=distribution&distribution=badchannel");
  }
  const cap = channelCapability(channel);
  const rawStatus = String(formData.get("account_status") ?? "").trim();
  const accountStatus = isChannelAccountStatus(rawStatus)
    ? rawStatus
    : "not_started";

  const feedUrl = optionalHttpUrl(formData, "feed_url");
  const managerUrl = optionalHttpUrl(formData, "manager_url");
  if (!feedUrl.ok || !managerUrl.ok) {
    redirect(`/dashboard/settings?tab=distribution&distribution=url#channel-${channel}`);
  }

  const contactEmail = validateReplyToEmail(
    String(formData.get("contact_email") ?? ""),
  );
  if (!contactEmail.ok) {
    redirect(`/dashboard/settings?tab=distribution&distribution=contact#channel-${channel}`);
  }

  const spendAuthorized = String(formData.get("spend_authorized") ?? "") === "1";
  const spendMaxCents = optionalCadCents(formData, "spend_max_cad");
  const spendPeriodMaxCents = optionalCadCents(formData, "spend_period_max_cad");
  if (!spendMaxCents.ok || !spendPeriodMaxCents.ok) {
    redirect(`/dashboard/settings?tab=distribution&distribution=spend#channel-${channel}`);
  }
  if (spendAuthorized && (!cap.requiresPayment || !spendMaxCents.value || spendMaxCents.value <= 0)) {
    redirect(`/dashboard/settings?tab=distribution&distribution=spend#channel-${channel}`);
  }

  const nowISO = new Date().toISOString();
  const supabase = createClient();
  const userResult = await supabase.auth.getUser();
  const uid = userResult.data.user?.id ?? null;
  const payload: Record<string, unknown> = {
    organization_id: org.id,
    channel,
    transport: cap.transport,
    account_status: accountStatus,
    feed_url: feedUrl.value,
    manager_url: managerUrl.value,
    external_account_label: optionalText(formData, "external_account_label", 160),
    contact_name: optionalText(formData, "contact_name", 160),
    contact_email: contactEmail.value,
    requires_login: cap.requiresLogin,
    requires_payment: cap.requiresPayment,
    supports_feed: cap.supportsFeed,
    supports_copilot: cap.supportsCopilot,
    supports_concierge: cap.supportsConcierge,
    supports_live_verification: cap.supportsLiveVerification,
    posting_policy: cap.postingPolicy,
    notes: optionalText(formData, "notes", 2000),
    last_setup_checked_at: nowISO,
    updated_at: nowISO,
  };
  if (cap.requiresPayment && spendAuthorized) {
    payload.spend_authorized = true;
    payload.spend_max_cents = spendMaxCents.value;
    payload.spend_period_max_cents = spendPeriodMaxCents.value;
    payload.spend_authorized_at = nowISO;
    payload.spend_authorized_by = uid;
    payload.spend_revoked_at = null;
  } else {
    payload.spend_authorized = false;
    payload.spend_revoked_at = cap.requiresPayment ? nowISO : null;
  }
  const { error } = await supabase
    .from("distribution_channel_accounts")
    .upsert(payload, { onConflict: "organization_id,channel" });
  if (error) {
    redirect(`/dashboard/settings?tab=distribution&distribution=error#channel-${channel}`);
  }

  redirect(`/dashboard/settings?tab=distribution&distribution=saved#channel-${channel}`);
}

// Building STANDARD POLICY profile (0048). The org-level defaults (lease term /
// smoking / A/C type / on-site management) every unit inherits unless it
// overrides them. IA Step 3 (S275): the editor moved to its point-of-use —
// /dashboard/properties/standard-policy (the Rentals/building context) — so the
// redirects land there. The per-unit property form still shows the inherited
// value with an "override for this unit" affordance.
export async function updatePolicyProfile(formData: FormData) {
  const org = await requireSettingsOrg();

  const result = validatePolicyProfileSettings({
    lease_term: String(formData.get("policy_lease_term") ?? ""),
    smoking: String(formData.get("policy_smoking") ?? ""),
    ac_type: String(formData.get("policy_ac_type") ?? ""),
    on_site_management: String(formData.get("policy_on_site_management") ?? ""),
    // Utilities + pets defaults (0050).
    heat_included: String(formData.get("policy_heat_included") ?? ""),
    hydro_included: String(formData.get("policy_hydro_included") ?? ""),
    water_included: String(formData.get("policy_water_included") ?? ""),
    pets_cats: String(formData.get("policy_pets_cats") ?? ""),
    pets_dogs: String(formData.get("policy_pets_dogs") ?? ""),
    pets_dog_size: String(formData.get("policy_pets_dog_size") ?? ""),
    // Listing defaults (0303, S808).
    ...readListingDefaultsForm(formData),
  });

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update(result.values)
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/properties/standard-policy?policy=error");
  }

  redirect("/dashboard/properties/standard-policy?policy=saved");
}

// Per-BUILDING standard-policy override (0049, slice 2 — the hybrid layer). Each
// building (units sharing a normalized address = properties.building_key) can
// override the org defaults; every unit in that building inherits the building
// value unless the unit itself overrides it (resolution: unit > building > org).
// All four fields are tri-state ("" = inherit). When the operator sets every
// field back to "inherit" we DELETE the row rather than store an all-null no-op,
// so org_building_policies only holds genuine overrides.
export async function updateBuildingPolicy(formData: FormData) {
  const org = await requireSettingsOrg();

  const buildingKey = String(formData.get("building_key") ?? "").trim();
  if (!buildingKey) {
    redirect("/dashboard/properties/standard-policy?policy=error");
  }

  const { values, allInherit } = validateBuildingPolicySettings({
    lease_term: String(formData.get("policy_lease_term") ?? ""),
    smoking: String(formData.get("policy_smoking") ?? ""),
    ac_type: String(formData.get("policy_ac_type") ?? ""),
    on_site_management: String(formData.get("policy_on_site_management") ?? ""),
    // Utilities + pets overrides (0050).
    heat_included: String(formData.get("policy_heat_included") ?? ""),
    hydro_included: String(formData.get("policy_hydro_included") ?? ""),
    water_included: String(formData.get("policy_water_included") ?? ""),
    pets_cats: String(formData.get("policy_pets_cats") ?? ""),
    pets_dogs: String(formData.get("policy_pets_dogs") ?? ""),
    pets_dog_size: String(formData.get("policy_pets_dog_size") ?? ""),
    // Listing defaults (0303, S808).
    ...readListingDefaultsForm(formData),
  });

  const supabase = createClient();

  if (allInherit) {
    // Nothing overridden — drop any existing override row for this building so
    // it cleanly falls back to the org default.
    const { error } = await supabase
      .from("org_building_policies")
      .delete()
      .eq("organization_id", org.id)
      .eq("building_key", buildingKey);
    if (error) {
      redirect("/dashboard/properties/standard-policy?policy=error");
    }
    redirect("/dashboard/properties/standard-policy?policy=saved");
  }

  const { error } = await supabase.from("org_building_policies").upsert(
    {
      organization_id: org.id,
      building_key: buildingKey,
      ...values,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,building_key" },
  );
  if (error) {
    redirect("/dashboard/properties/standard-policy?policy=error");
  }

  redirect("/dashboard/properties/standard-policy?policy=saved");
}

// Tab 2 / Email sender — reply-to address renter emails are delivered to.
export async function updateEmailSender(formData: FormData) {
  const org = await requireSettingsOrg();

  const replyTo = validateReplyToEmail(String(formData.get("reply_to_email") ?? ""));
  if (!replyTo.ok) {
    redirect("/dashboard/settings?tab=comms&sender=invalid");
  }

  const nextReplyTo = replyTo.value;
  const replyToChanged = (org.reply_to_email ?? null) !== nextReplyTo;
  const activeAlias = org.mail_alias ?? null;
  const shouldPauseAlias = replyToChanged && !!activeAlias;

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      reply_to_email: nextReplyTo,
      ...(shouldPauseAlias ? { mail_alias: null } : {}),
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=comms&sender=error");
  }

  if (shouldPauseAlias && activeAlias) {
    const admin = createAdminClient();
    if (admin) {
      await admin
        .from("org_mail_alias_provisions")
        .update(
          mailAliasProvisionForwardingReset({
            requestedAlias: activeAlias,
            nextReplyToEmail: nextReplyTo,
          }),
        )
        .eq("organization_id", org.id)
        .eq("requested_alias", activeAlias)
        .in("status", ["active", "provider_verified", "needs_forward_update"]);
    }

    redirect("/dashboard/settings?tab=comms&sender=alias_paused");
  }

  redirect("/dashboard/settings?tab=comms&sender=saved");
}

// S717: Settings > Message setup has ONE Save. Every card posts here; nothing
// is written unless every card validates (lib/message-setup-save.ts).
export async function saveMessageSetup(formData: FormData) {
  const org = await requireSettingsOrg();
  const base = "/dashboard/settings?tab=comms&setup=";

  const parsed = parseMessageSetup(formData, { canRenterSms: canUseRenterSms(org.plan) });
  if (!parsed.ok) redirect(base + parsed.code);

  if (parsed.compliance.present) {
    const role = await getRoleForOrg(org.id);
    if (role !== "owner_admin") redirect(base + "compliance_forbidden");
    parsed.patch.compliance_calendar_enabled = parsed.compliance.enabled;
  }

  let pauseAlias: string | null = null;
  if (parsed.replyTo.present) {
    const nextReplyTo = parsed.replyTo.value;
    parsed.patch.reply_to_email = nextReplyTo;
    const replyToChanged = (org.reply_to_email ?? null) !== nextReplyTo;
    if (replyToChanged && org.mail_alias) {
      pauseAlias = org.mail_alias;
      parsed.patch.mail_alias = null;
    }
  }

  if (Object.keys(parsed.patch).length > 0) {
    const supabase = createClient();
    const { error } = await supabase
      .from("organizations")
      .update(parsed.patch)
      .eq("id", org.id);
    if (error) redirect(base + "error");
  }

  if (pauseAlias && parsed.replyTo.present) {
    const admin = createAdminClient();
    if (admin) {
      await admin
        .from("org_mail_alias_provisions")
        .update(
          mailAliasProvisionForwardingReset({
            requestedAlias: pauseAlias,
            nextReplyToEmail: parsed.replyTo.value,
          }),
        )
        .eq("organization_id", org.id)
        .eq("requested_alias", pauseAlias)
        .in("status", ["active", "provider_verified", "needs_forward_update"]);
    }
    redirect(base + "alias_paused");
  }

  redirect(base + "saved");
}

export async function requestMailAlias(formData: FormData) {
  const org = await requireSettingsOrg();
  if (!org.reply_to_email) {
    redirect("/dashboard/settings?tab=comms&sender=alias_reply_to_required");
  }

  const requested = validateMailAliasProvisionRequest(formData.get("requested_alias"));
  if (!requested.ok) {
    redirect("/dashboard/settings?tab=comms&sender=alias_invalid");
  }

  const alias = requested.value;
  if (org.mail_alias?.toLowerCase() === alias) {
    redirect("/dashboard/settings?tab=comms&sender=alias_already_active");
  }

  const admin = createAdminClient();
  if (!admin) {
    redirect("/dashboard/settings?tab=comms&sender=error");
  }

  const { data: activeAliasRows, error: activeAliasError } = await admin
    .from("organizations")
    .select("id")
    .ilike("mail_alias", alias)
    .limit(1);
  if (activeAliasError) {
    redirect("/dashboard/settings?tab=comms&sender=error");
  }
  const activeAliasOrg = activeAliasRows?.[0] as { id: string } | undefined;
  if (activeAliasOrg) {
    redirect(
      activeAliasOrg.id === org.id
        ? "/dashboard/settings?tab=comms&sender=alias_already_active"
        : "/dashboard/settings?tab=comms&sender=alias_taken",
    );
  }

  const { data: provisionRows, error: provisionError } = await admin
    .from("org_mail_alias_provisions")
    .select("id, organization_id, status")
    .ilike("requested_alias", alias)
    .in("status", [...OPEN_MAIL_ALIAS_PROVISION_STATUSES])
    .limit(1);
  if (provisionError) {
    redirect("/dashboard/settings?tab=comms&sender=error");
  }
  const openProvision = provisionRows?.[0] as
    | { id: string; organization_id: string; status: string }
    | undefined;
  if (openProvision) {
    redirect(
      openProvision.organization_id === org.id
        ? "/dashboard/settings?tab=comms&sender=alias_pending"
        : "/dashboard/settings?tab=comms&sender=alias_taken",
    );
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const now = new Date().toISOString();
  const { error } = await admin.from("org_mail_alias_provisions").insert({
    organization_id: org.id,
    requested_alias: alias,
    status: "reserved",
    provider: "improvmx",
    expected_forward_to_email: org.reply_to_email,
    expected_ingest_email: expectedMailAliasIngestEmail(alias),
    requested_by: user?.id ?? null,
    requested_at: now,
    updated_at: now,
  });
  if (error) {
    const message = error.message.toLowerCase();
    if (
      error.code === "23505" ||
      message.includes("duplicate key") ||
      message.includes("org_mail_alias_provisions_requested_alias_open_unique")
    ) {
      redirect("/dashboard/settings?tab=comms&sender=alias_taken");
    }
    redirect("/dashboard/settings?tab=comms&sender=error");
  }

  // S717: the alias is set up by hand in ImprovMX, and nobody was told a
  // request had come in. Email the Vacantless admins.
  for (const to of adminEmails()) {
    await sendNotificationEmail({
      to_email: to,
      subject: `Alias request: ${alias}@vacantless.com for ${org.name ?? org.id}`,
      body:
        `${org.name ?? "An organization"} asked for ${alias}@vacantless.com.\n` +
        `Forward it to: ${org.reply_to_email}\nOrg id: ${org.id}\n\n` +
        "Add the alias in ImprovMX, then mark the request verified.",
      org_name: "Vacantless",
      brand_color: null,
      logo_url: null,
      reply_to_email: null,
    }).catch(() => null);
  }

  redirect("/dashboard/settings?tab=comms&sender=alias_requested");
}

// Tab 2 / Renter messages — post-viewing feedback + automatic follow-up.
export async function updateRenterMessages(formData: FormData) {
  const org = await requireSettingsOrg();

  const delay = validateFeedbackDelayHours(
    String(formData.get("feedback_delay_hours") ?? ""),
  );
  if (!delay.ok) {
    redirect("/dashboard/settings?tab=comms&renter=invalid");
  }

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      // Both are checkboxes that always submit with this form, so absence means
      // unchecked = off (no opt-in/opt-out ambiguity once the field is in-form).
      feedback_enabled: formData.get("feedback_enabled") != null,
      feedback_delay_hours: delay.value,
      nurture_enabled: formData.get("nurture_enabled") != null,
      // S471b: arrival phone lives with the renter emails it appears in.
      // Lenient free text (the email tel: link extracts digits + pause-dials
      // any extension); blank -> null -> falls back to the contact phone.
      showing_arrival_phone:
        String(formData.get("showing_arrival_phone") ?? "").trim() || null,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=comms&renter=error");
  }

  redirect("/dashboard/settings?tab=comms&renter=saved");
}

// Tab 2 / Text messages — SMS reminders (OPT-IN: off unless explicitly turned on).
export async function updateTextMessages(formData: FormData) {
  const org = await requireSettingsOrg();

  // Renter SMS is a Growth+ capability. Block turning it ON on a plan that can't
  // send renter texts (Codex P2 "Free = no texting"); turning it OFF is always
  // allowed. This is the primary gate — the booking + reminder send sites also
  // re-check the plan defensively.
  const wantsOn = formData.get("sms_enabled") != null;
  if (wantsOn && !canUseRenterSms(org.plan)) {
    redirect("/dashboard/settings?tab=comms&sms=upgrade");
  }

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ sms_enabled: wantsOn })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=comms&sms=error");
  }

  redirect("/dashboard/settings?tab=comms&sms=saved");
}

export async function updateShowingConfirmationSettings(formData: FormData) {
  const org = await requireSettingsOrg();

  const modeRaw = String(formData.get("showing_confirm_mode") ?? "").trim();
  const mode = modeRaw === "agent" ? "agent" : modeRaw === "auto" ? "auto" : null;
  if (!mode) {
    redirect("/dashboard/settings?tab=comms&confirm=invalid");
  }

  const hoursRaw = String(formData.get("auto_release_unconfirmed_hours") ?? "").trim();
  const hours = Number(hoursRaw);
  if (!Number.isInteger(hours) || hours < 1 || hours > 24) {
    redirect("/dashboard/settings?tab=comms&confirm=invalid");
  }

  const autoReleaseEnabled =
    mode === "agent" && formData.get("auto_release_unconfirmed_enabled") != null;

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      showing_confirm_mode: mode,
      auto_release_unconfirmed_enabled: autoReleaseEnabled,
      auto_release_unconfirmed_hours: hours,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=comms&confirm=error");
  }

  redirect("/dashboard/settings?tab=comms&confirm=saved");
}

// S546: the showing-outcome auto-close default. When a passed viewing sits with
// no recorded outcome after the nudge series is spent, the cron closes it to the
// honest `auto_closed` state (never attended/no_show). Off by default; the hours
// bound (24..336) mirrors the DB check + the pure core's backlog bound.
export async function updateShowingAutocloseSettings(formData: FormData) {
  const org = await requireSettingsOrg();

  const hoursRaw = String(formData.get("showing_autoclose_after_hours") ?? "").trim();
  const hours = Number(hoursRaw);
  if (!Number.isInteger(hours) || hours < 24 || hours > 336) {
    redirect("/dashboard/settings?tab=comms&autoclose=invalid");
  }

  const enabled = formData.get("showing_autoclose_enabled") != null;

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      showing_autoclose_enabled: enabled,
      showing_autoclose_after_hours: hours,
    })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=comms&autoclose=error");
  }

  redirect("/dashboard/settings?tab=comms&autoclose=saved");
}

// Owner/admin-only coarse opt-in for the compliance-calendar sweep. The cron
// still requires COMPLIANCE_CALENDAR_ENABLED, then this org flag, then each
// existing event-level setting before it drafts/sends anything.
export async function updateComplianceCalendarSettings(formData: FormData) {
  const org = await requireOwnerAdminSettingsOrg();
  const enabled = formData.get("compliance_calendar_enabled") != null;

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ compliance_calendar_enabled: enabled })
    .eq("id", org.id);
  if (error) {
    redirect("/dashboard/settings?tab=comms&compliance=error");
  }

  redirect("/dashboard/settings?tab=comms&compliance=saved");
}

export async function updateOrganizationFeatureFlag(formData: FormData) {
  const org = await requireOwnerAdminSettingsOrg(
    "/dashboard/settings?tab=account&features=forbidden",
  );
  // S702: per-account feature switches are a Vacantless staff tool, not a
  // landlord setting. Only the platform admins (PROVISIONING_ADMIN_EMAILS) may
  // change them.
  {
    const {
      data: { user: who },
    } = await createClient().auth.getUser();
    if (!isAdminEmail(who?.email, adminEmails())) {
      redirect("/dashboard/settings?tab=account&features=forbidden");
    }
  }
  const featureKey = String(formData.get("feature_key") ?? "").trim();
  const mode = String(formData.get("mode") ?? "").trim();
  if (!isOrgFeatureKey(featureKey) || !["default", "on", "off"].includes(mode)) {
    redirect("/dashboard/settings?tab=account&features=invalid");
  }

  // S745a: landlords can no longer write organization_feature_flags (migration
  // 0266 revokes it; a plan feature switched on there skipped the plan). Staff
  // write through the service role.
  const supabase = createAdminClient();
  if (!supabase) redirect("/dashboard/settings?tab=account&features=error");
  const query = supabase
    .from("organization_feature_flags")
    .delete()
    .eq("organization_id", org.id)
    .eq("feature_key", featureKey);

  const { error } =
    mode === "default"
      ? await query
      : await supabase.from("organization_feature_flags").upsert(
          {
            organization_id: org.id,
            feature_key: featureKey,
            enabled: mode === "on",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "organization_id,feature_key" },
        );

  if (error) {
    redirect("/dashboard/settings?tab=account&features=error");
  }

  redirect("/dashboard/settings?tab=account&features=saved");
}

// Send the operator a copy of their branded renter auto-reply so they can
// confirm deliverability + branding before going live. Redirect-based (same
// reasoning as updateBranding re: the S170 edge-503 WATCH). The result reason
// drives a precise on-page banner.
export async function sendTestEmailAction(formData: FormData) {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  // Org settings + branding are admin/operator only (locked seat model): a
  // showing helper can't touch account settings.
  await requireCapability("manage_settings", "/dashboard/settings?forbidden=1");

  const recipient = validateTestRecipient(String(formData.get("test_email") ?? ""));
  if (!recipient.ok) {
    redirect("/dashboard/settings?tab=comms&test=invalid");
  }

  const result = await sendTestEmail({
    to_email: recipient.value,
    org_name: org.name,
    brand_color: org.brand_color,
    logo_url: org.logo_url,
    mail_alias: org.mail_alias,
    reply_to_email: org.reply_to_email,
  });

  if (!result.sent) {
    // Distinguish "email isn't wired up yet" from a genuine send failure so the
    // operator knows whether it's a config gap or something to retry.
    redirect(
      result.reason === "no_api_key"
        ? "/dashboard/settings?tab=comms&test=nokey"
        : "/dashboard/settings?tab=comms&test=failed",
    );
  }

  redirect(
    `/dashboard/settings?tab=comms&test=sent&to=${encodeURIComponent(recipient.value)}`,
  );
}

// ===========================================================================
// Org logo — upload + remove (Supabase Storage, bucket org-logos, migration
// 0020). The file rides this server action as multipart FormData (the 30mb
// body cap in next.config covers it; a logo is validated at 2 MB). Validation
// is in lib/logo; the storage RLS is the backstop. Redirect-based for the same
// S170 edge-503 reasoning as updateBranding.
// ===========================================================================

// One logo per org: clear the org's folder before writing a fresh file so we
// never leave orphaned objects, and a new filename each time so the public CDN
// URL changes (no stale-cache on replace).
async function clearOrgLogoFolder(
  supabase: ReturnType<typeof createClient>,
  orgId: string,
) {
  // The authenticated SELECT policy (migration 0025) is what lets .list() see
  // the org's objects and remove() delete them; before it, both silently
  // no-op'd and orphaned the old logo on every replace/remove. Log failures
  // instead of swallowing them.
  const { data: existing, error: listErr } = await supabase.storage
    .from(LOGO_BUCKET)
    .list(orgId);
  if (listErr) {
    console.error("clearOrgLogoFolder: list failed", {
      orgId,
      error: listErr.message,
    });
    return;
  }
  if (existing && existing.length > 0) {
    const { error: rmErr } = await supabase.storage
      .from(LOGO_BUCKET)
      .remove(existing.map((f) => `${orgId}/${f.name}`));
    if (rmErr) {
      console.error("clearOrgLogoFolder: remove failed", {
        orgId,
        error: rmErr.message,
      });
    }
  }
}

export async function uploadOrgLogo(formData: FormData) {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  // Org settings + branding are admin/operator only (locked seat model): a
  // showing helper can't touch account settings.
  await requireCapability("manage_settings", "/dashboard/settings?forbidden=1");

  const entry = formData.get("logo");
  const file =
    typeof entry === "object" &&
    entry !== null &&
    "size" in entry &&
    "type" in entry
      ? (entry as File)
      : null;

  if (!file || file.size === 0) {
    redirect("/dashboard/settings?tab=brand&logoerr=empty");
  }

  const v = validateLogoUpload({ type: file.type, size: file.size });
  if (!v.ok) {
    redirect(`/dashboard/settings?tab=brand&logoerr=${v.reason}`);
  }

  const supabase = createClient();
  await clearOrgLogoFolder(supabase, org.id);

  const path = logoStoragePath(
    org.id,
    crypto.randomUUID(),
    extForLogoType(file.type),
  );
  const { error: upErr } = await supabase.storage
    .from(LOGO_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (upErr) {
    redirect("/dashboard/settings?tab=brand&logoerr=failed");
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(LOGO_BUCKET).getPublicUrl(path);

  const { error: dbErr } = await supabase
    .from("organizations")
    .update({ logo_url: publicUrl })
    .eq("id", org.id);
  if (dbErr) {
    // Roll back the orphaned object so Storage + the row stay in sync.
    const { error: rbErr } = await supabase.storage
      .from(LOGO_BUCKET)
      .remove([path]);
    if (rbErr) {
      console.error("uploadOrgLogo: rollback remove failed", {
        path,
        error: rbErr.message,
      });
    }
    redirect("/dashboard/settings?tab=brand&logoerr=failed");
  }

  redirect("/dashboard/settings?tab=brand&logo=saved");
}

export async function removeOrgLogo() {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  // Org settings + branding are admin/operator only (locked seat model): a
  // showing helper can't touch account settings.
  await requireCapability("manage_settings", "/dashboard/settings?forbidden=1");

  const supabase = createClient();
  // Best-effort object cleanup, then null the column (the column is the source
  // of truth for what the public page + emails render).
  await clearOrgLogoFolder(supabase, org.id);
  await supabase
    .from("organizations")
    .update({ logo_url: null })
    .eq("id", org.id);

  redirect("/dashboard/settings?tab=brand&logo=removed");
}


// S702: self-serve account closure (the stranger walk found no way to leave;
// Noam approved this soft-close design 2026-10-08). Rentals come off the
// market, logins are removed, and Vacantless is told so the data is deleted
// within 30 days (the /data-deletion promise). Blocked while a paid plan is
// live or viewings are still booked. Writes use the admin client AFTER the
// owner check, because removing the caller's own membership part-way would
// strip their RLS access to the remaining steps.
export async function closeAccount(formData: FormData) {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");
  const role = await getRoleForOrg(org.id);
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { count: upcoming } = await supabase
    .from("showings")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .eq("outcome", "scheduled")
    .gte("scheduled_at", new Date().toISOString());

  const decision = decideAccountClosure({
    role,
    orgName: org.name,
    confirmText: String(formData.get("confirm_name") ?? ""),
    subscriptionStatus: org.subscription_status ?? null,
    upcomingViewings: upcoming ?? 0,
  });
  if (!decision.ok) {
    redirect(`/dashboard/settings?tab=account&close=${decision.reason}#close-account`);
  }

  const admin = createAdminClient();
  if (!admin) redirect("/dashboard/settings?tab=account&close=error#close-account");
  const closedAt = new Date().toISOString();

  const { error: propErr } = await admin
    .from("properties")
    .update({ status: "off_market" })
    .eq("organization_id", org.id)
    .in("status", [...OPEN_RENTAL_STATUSES]);
  if (propErr) redirect("/dashboard/settings?tab=account&close=error#close-account");

  const { error: orgErr } = await admin
    .from("organizations")
    .update({ closed_at: closedAt, closed_by: user.id })
    .eq("id", org.id);
  if (orgErr) redirect("/dashboard/settings?tab=account&close=error#close-account");

  // S742d: the secrets go now (site logins, Facebook Page token, bank tokens,
  // open sign-in windows, the texting number); posting accounts pause. The
  // landlord's records stay for the 30-day deletion.
  const wipe = await wipeOrgSecrets(admin, org.id);

  // Tell us, so the 30-day deletion happens. Best-effort: a failed email must
  // not leave the landlord half-closed.
  const closureRecipients = adminEmails();
  if (closureRecipients.length === 0) closureRecipients.push("hello@vacantless.com");
  for (const to of closureRecipients) {
    try {
      await sendNotificationEmail({
        to_email: to,
        subject: `Account closed: ${org.name ?? org.id}`,
        body:
          `${org.name ?? "An organization"} was closed by ${user.email ?? user.id}.\nOrg id: ${org.id}\nClosed at: ${closedAt}\n\n` +
          `Rentals are off the market. Nobody can sign in. ${describeWipe(wipe)}. Delete the stored data within 30 days.`,
        org_name: "Vacantless",
        brand_color: null,
        logo_url: null,
        reply_to_email: null,
      });
    } catch {
      // swallow
    }
  }

  const { error: memErr } = await admin
    .from("memberships")
    .delete()
    .eq("organization_id", org.id);
  if (memErr) redirect("/dashboard/settings?tab=account&close=error#close-account");

  await supabase.auth.signOut();
  redirect("/account-closed");
}

// S726f: a Growth landlord asks for texting. The request turns their texting
// setting on so texts start the moment the number exists.
// S736: the app now buys, sets up and switches on a local number itself
// (lib/texting-numbers-server). If that try fails, the 15-minute sweep
// retries; staff are emailed only after 5 failed tries. TEXTING_AUTO_NUMBERS=off
// sends requests back to staff by email, as before.
export async function requestTexting() {
  const org = await requireSettingsOrg();
  if (!canUseRenterSms(org.plan)) redirect("/dashboard/settings?tab=comms&sms=upgrade");

  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ sms_requested_at: new Date().toISOString(), sms_enabled: true })
    .eq("id", org.id);
  if (error) redirect("/dashboard/settings?tab=comms&sms=error");

  const admin = createAdminClient();
  if (admin && autoNumbersOn()) {
    // A fresh press starts the retry count again.
    await admin.from("organizations").update({ sms_provision_attempts: 0, sms_provision_error: null }).eq("id", org.id);
    const result = await provisionTextingNumber(admin, org.id, { fromPress: true });
    redirect(`/dashboard/settings?tab=comms&sms=${result.ok ? "on" : "requested"}`);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: props } = await supabase
    .from("properties")
    .select("address")
    .eq("organization_id", org.id)
    .is("archived_at", null)
    .order("created_at", { ascending: true })
    .limit(3);
  const mail = textingRequestEmail({
    orgName: org.name ?? null,
    orgId: org.id,
    requesterEmail: user?.email ?? null,
    addresses: ((props ?? []) as { address: string | null }[]).map((p) => p.address ?? "").filter(Boolean),
  });
  for (const to of adminEmails()) {
    await sendNotificationEmail({
      to_email: to,
      subject: mail.subject,
      body: mail.body,
      org_name: "Vacantless",
      brand_color: null,
      logo_url: null,
      reply_to_email: null,
    }).catch(() => null);
  }

  redirect("/dashboard/settings?tab=comms&sms=requested");
}


// S816: the account's own credit check company link. Applicants go straight to
// it after they sign their application. Any provider works; Vacantless never
// holds the report.
// S818b: the account's own rental application form (Buildium, Rentec, Yardi).
// When set, "Send application" emails this link instead of the Vacantless form.
export async function updateApplicationLink(formData: FormData) {
  const org = await requireSettingsOrg();
  const rawUrl = String(formData.get("application_link_url") ?? "");
  const url = normalizeScreeningLink(rawUrl);
  if (rawUrl.trim() && !url) redirect("/dashboard/settings?tab=brand&appform=bad#application-form");
  const name = String(formData.get("application_link_name") ?? "").trim().slice(0, 60) || null;
  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ application_link_url: url, application_link_name: url ? name : null })
    .eq("id", org.id);
  if (error) redirect("/dashboard/settings?tab=brand&appform=error#application-form");
  redirect("/dashboard/settings?tab=brand&appform=saved#application-form");
}

export async function updateScreeningLink(formData: FormData) {
  const org = await requireSettingsOrg();
  const rawUrl = String(formData.get("screening_link_url") ?? "");
  const url = normalizeScreeningLink(rawUrl);
  if (rawUrl.trim() && !url) redirect("/dashboard/settings?tab=brand&credit=bad#credit-check");
  const name = String(formData.get("screening_link_name") ?? "").trim().slice(0, 60) || null;
  const supabase = createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ screening_link_url: url, screening_link_name: url ? name : null })
    .eq("id", org.id);
  if (error) redirect("/dashboard/settings?tab=brand&credit=error#credit-check");
  redirect("/dashboard/settings?tab=brand&credit=saved#credit-check");
}
