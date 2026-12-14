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
  // S868e: Starter is sold as Landlord; growth and portfolio as Operator.
  if (plan === "starter") return "Landlord plan";
  if (plan === "growth") return "Operator 25 plan";
  if (plan === "portfolio") return "Operator 75 plan";
  if (plan === "premium") return "Premium plan";
  // S868f: plan=posting is a plain free sign-up while Posting is not sold.
  if (plan === "posting" && POSTING_ADDON_ON_SALE) return "Start free, add Posting";
  // S868e: rent by pre-authorized debit is on Landlord and up, not Free.
  if (plan === "rent") return "Landlord plan, collect rent";
  return "Start free";
}

export function signupSubtitle(plan: string | null | undefined): string {
  if (plan === "starter" || plan === "growth" || plan === "portfolio" || plan === "premium") {
    return "First, set up your sign-in details. Next you'll name your account (your own name is fine), then pick how to pay.";
  }
  if (plan === "posting" && POSTING_ADDON_ON_SALE) {
    return "First, set up your sign-in details. Next you'll name your account (your own name is fine), then add Posting on your Billing page. No credit card to start.";
  }
  if (plan === "rent") {
    return "First, set up your sign-in details. Next you'll name your account (your own name is fine), then pick how to pay for Landlord, $290 a year.";
  }
  return "Free for one rental. First, set up your sign-in details. Next you'll name your account (your own name is fine). No credit card to start.";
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
  if (plan === "rent") return "Next: choose how to pay for Landlord, then add your first tenant.";
  return "Next: add your first rental.";
}
