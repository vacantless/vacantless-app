"use server";

import { envFlagEnabled } from "@/lib/auto-listing-copy";
import { sendWelcomeNow } from "@/lib/onboarding-email-send";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import {
  normalizeHexColor,
  DEFAULT_BRAND_COLOR,
  DEFAULT_BRAND_SECONDARY,
} from "@/lib/branding";
import {
  seedClauseLibrary,
  seedTenantMessageTemplates,
} from "@/lib/org-seeds-server";
import { acceptReferral } from "@/lib/referrals-server";
import { isPaidPlan, POSTING_ADDON_ON_SALE } from "@/lib/billing";
import { validatePublicContactPhone } from "@/lib/public-contact";
import { SOURCE_COOKIE, parseSourceCookie } from "@/lib/signup-source";

// Org-seeding helpers (clause library + tenant-message templates) now live in
// lib/org-seeds-server.ts so the provisioning primitive can reuse them with the
// service-role client. Imported above.

function slugify(name: string) {
  return (name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "org");
}

export async function createOrganization(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const brandColor =
    normalizeHexColor(String(formData.get("brand_color") ?? "")) ?? DEFAULT_BRAND_COLOR;
  // Ombre second stop. A brand-new org defaults to the homepage ombre teal, so a
  // valid distinct second stop wins; an entirely ABSENT field (e.g. a no-JS
  // direct post) falls back to the teal default; a present-but-blank field means
  // the tenant deliberately chose a Solid brand (no second stop).
  const secondaryField = formData.get("brand_color_secondary");
  const rawSecondary = normalizeHexColor(String(secondaryField ?? ""));
  const fallbackSecondary =
    secondaryField === null && DEFAULT_BRAND_SECONDARY !== brandColor
      ? DEFAULT_BRAND_SECONDARY
      : null;
  const brandColorSecondary =
    rawSecondary && rawSecondary !== brandColor ? rawSecondary : fallbackSecondary;

  // S834a: an error keeps the plan the landlord came in on (the rent path
  // otherwise fell back to the leasing copy and the leasing next step).
  const keepPlan = /^[a-z]{2,20}$/.test(String(formData.get("plan") ?? ""))
    ? `plan=${String(formData.get("plan"))}&`
    : "";
  if (!name) {
    redirect(`/onboarding?${keepPlan}error=Name+is+required`);
  }
  // S700g (stranger test 2): a business name that is an email address shows up
  // as the header, the email sender name and the renter page title. Ask again.
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name)) {
    redirect(
      `/onboarding?${keepPlan}error=` +
        encodeURIComponent("Enter your business name, not an email address. Your own name works too."),
    );
  }

  // S710 audit: every rental site needs a phone number, and a new landlord
  // only found that out when posting was blocked. Ask for it here (optional).
  const phone = validatePublicContactPhone(String(formData.get("public_contact_phone") ?? ""));
  if (!phone.ok) {
    redirect(
      `/onboarding?${keepPlan}error=` +
        encodeURIComponent("That phone number does not look right. Check it, or leave it blank for now."),
    );
  }

  const supabase = createClient();
  const slug = `${slugify(name)}-${Math.random().toString(36).slice(2, 6)}`;

  const { data: org, error } = await supabase
    .rpc("create_organization", { p_name: name, p_slug: slug })
    .single();

  if (error || !org) {
    redirect(`/onboarding?error=${encodeURIComponent(error?.message ?? "Failed")}`);
  }

  const orgId = (org as { id: string }).id;

  // Set the brand colour + default the new org to the free funnel tier (S299:
  // the create_organization RPC inserts with the DB default 'trial'; Package B
  // makes 'free' the permanent no-card starting tier — 1 listing + the
  // standalone tools — so a fresh org lands on 'free', not the legacy 'trial').
  // RLS allows the owner to update their own org; best-effort like the brand set.
  await supabase
    .from("organizations")
    .update({
      brand_color: brandColor,
      brand_color_secondary: brandColorSecondary,
      plan: "free",
      ...(phone.ok && phone.value ? { public_contact_phone: phone.value } : {}),
    })
    .eq("id", orgId);

  // S723: where this account came from (first-touch cookie set by middleware,
  // lib/signup-source.ts). Best-effort; a missing column or cookie never blocks.
  // S834a: the rent path is kept beside it ({ intent: "rent" }), so the welcome
  // and next-day emails talk about tenants and rent, not renters and ads
  // (lib/onboarding-emails). Readers of the source ignore the extra key.
  try {
    const src = parseSourceCookie((await cookies()).get(SOURCE_COOKIE)?.value);
    const rentIntent = String(formData.get("plan") ?? "").trim() === "rent";
    if (src || rentIntent) {
      await supabase
        .from("organizations")
        .update({ signup_source: { ...(src ?? {}), ...(rentIntent ? { intent: "rent" } : {}) } })
        .eq("id", orgId);
    }
  } catch {
    // attribution is optional
  }

  // Seed the starter clause library (best-effort; never blocks onboarding).
  await seedClauseLibrary(supabase, orgId);

  // Seed the starter tenant-message templates (best-effort; never blocks).
  await seedTenantMessageTemplates(supabase, orgId);

  // Referral attribution (best-effort; never blocks onboarding). If this signup
  // arrived via a referral link (/signup?ref=... -> hidden field), flip the
  // referrer's pending invite to accepted with this new org. The flip needs the
  // service-role client (the friend can't update the referrer's row under RLS),
  // which acceptReferral handles; a missing/invalid/used token is a silent skip.
  const ref = String(formData.get("ref") ?? "").trim();
  if (ref) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await acceptReferral(ref, orgId, user.id).catch(() => {});
    }
  }

  // S801: the welcome email goes out now, not when the next 30-minute sweep runs.
  // Best-effort: sendWelcomeNow never throws, and the sweep still covers a failure.
  await sendWelcomeNow(orgId);

  // Paid-plan intent from the pricing CTA (/signup?plan=growth|premium): the new
  // org is created on 'free'; route the operator to billing to subscribe to the
  // plan they chose, instead of dead-ending on free (Codex P2). Any other value
  // (or none) lands on the dashboard as before.
  const planIntent = String(formData.get("plan") ?? "").trim();
  // S742g: "Start free, add Posting" from the pricing page lands on Billing,
  // where the Posting card is, instead of losing the intent.
  // S868f: while Posting is not sold, plan=posting is a plain free sign-up.
  if (planIntent === "posting" && POSTING_ADDON_ON_SALE) redirect("/dashboard/billing#posting-addon");
  // S807: "Just collecting rent?" on the pricing page landed on Money.
  // S868e: PAD rent is on Landlord and up, so an old /signup?plan=rent link
  // lands on Billing with Landlord picked. The rent intent is still saved
  // above, so the welcome emails talk about tenants and rent.
  // S881q (Noam, 2026-12-21): Free now records e-Transfer rent for one lease,
  // so a rent sign-up starts on the tenant-first checklist and sees it work
  // before being asked to pay. Bank debit is still on Landlord and up.
  // Gate J: the wizard page is not found when its switch is off, so go there only when it is on.
  if (planIntent === "rent") redirect(envFlagEnabled(process.env.ONBOARDING_WIZARD_ENABLED) ? "/dashboard/getting-started" : "/dashboard");
  // S879a (Fable item 6): came from a free form -> open on that tenancy, filled in.
  if (String(formData.get("carry") ?? "") === "1" && !isPaidPlan(planIntent)) {
    redirect("/dashboard/tenancies/new?carry=1");
  }
  redirect(isPaidPlan(planIntent) ? `/dashboard/billing?plan=${planIntent}` : "/dashboard/getting-started");
}
