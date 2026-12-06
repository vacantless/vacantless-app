// ============================================================================
// signup-copy (S714d). Pure wording and checks for the sign-up page.
//
// Found on S714's new-landlord run:
// - The header said "Start free" to someone who came from "Choose Growth".
// - An email that already had an account ended up signed in to that account
//   with no message. Supabase answers a sign-up for an existing email either
//   with "User already registered" or (with email confirmation on) a user that
//   has no identities. Either way, say so and point to Log in.
// - A visitor who is already signed in saw an empty sign-up form (and Chrome
//   autofilled the other login into it). Say who is signed in instead.
// ============================================================================

import { POSTING_ADDON_ON_SALE } from "@/lib/billing";

export function signupEyebrow(plan: string | null | undefined): string {
  if (plan === "starter") return "Starter plan";
  if (plan === "growth") return "Growth plan";
  if (plan === "portfolio") return "Portfolio plan";
  if (plan === "premium") return "Premium plan";
  // S868f: plan=posting is a plain free sign-up while Posting is not sold.
  if (plan === "posting" && POSTING_ADDON_ON_SALE) return "Start free, add Posting";
  if (plan === "rent") return "Start free, collect rent";
  return "Start free";
}

export function signupSubtitle(plan: string | null | undefined): string {
  if (plan === "starter" || plan === "growth" || plan === "portfolio" || plan === "premium") {
    return "First, set up your sign-in details. Next you'll name your business, then pick how to pay.";
  }
  if (plan === "posting" && POSTING_ADDON_ON_SALE) {
    return "First, set up your sign-in details. Next you'll name your business, then add Posting on your Billing page. No credit card to start.";
  }
  if (plan === "rent") {
    return "First, set up your sign-in details. Next you'll name your business, then add your first tenant. No credit card to start.";
  }
  return "First, set up your sign-in details. Next you'll name your business. No credit card to start.";
}

export const EXISTING_ACCOUNT_MESSAGE =
  "That email already has a Vacantless login. Log in instead, or use a different email.";

/** True when Supabase's sign-up answer means the email is already registered. */
export function signupHitExistingAccount(input: {
  errorMessage?: string | null;
  identitiesCount?: number | null;
  hasUser: boolean;
}): boolean {
  const msg = (input.errorMessage ?? "").toLowerCase();
  if (msg.includes("already registered") || msg.includes("already been registered") || msg.includes("already exists")) {
    return true;
  }
  // Email confirmation on: an existing email comes back as a user with no identities.
  return input.hasUser && input.identitiesCount === 0;
}

/** S714d: the business-setup page names the real next step for a paid pick. */
export function onboardingNextStep(plan: string | null | undefined): string {
  if (plan === "starter" || plan === "growth" || plan === "portfolio" || plan === "premium") return "Next: choose how to pay, then add your first rental.";
  if (plan === "rent") return "Next: add your first tenant and connect Stripe or Rotessa.";
  return "Next: add your first rental.";
}
