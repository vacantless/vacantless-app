// S853: the Sales Partner Agreement a partner signs as the last step of the
// partner course (lib/partner-course.ts). Source of truth for the words: the
// Claude Doc "Vacantless Sales Partner Agreement" (artifact 62G1R9kg2Y4ahuK37wbnpr).
// Change the words there first, then here, and bump PARTNER_AGREEMENT_VERSION.
// The signed record keeps the version and a sha256 of agreementText(), so what
// was shown is what was signed (Electronic Commerce Act, 2000, the lease
// signing pattern in lib/lease-signing.ts).
//
// Signing stays closed until a lawyer has read the agreement: set
// PARTNER_AGREEMENT_SIGNING=1 in Vercel to open it (Noam's go).

import { LEGAL_ENTITY, MAILING_ADDRESS } from "@/lib/operator-line";

export const PARTNER_AGREEMENT_VERSION = "2026-12-01";

export type AgreementSection = { heading: string; paragraphs: string[] };

export const AGREEMENT_SECTIONS: AgreementSection[] = [
  {
    heading: "1. Parties and relationship",
    paragraphs: [
      `This agreement is between ${LEGAL_ENTITY}, ${MAILING_ADDRESS} ("Vacantless") and the person signing below (the "Partner").`,
      "The Partner is an independent contractor, not an employee, agent or partner in law. The Partner sets their own hours and methods, uses their own phone, computer and transport, and pays their own costs. The Partner may sell other products that do not compete with Vacantless, and may not sign anything or make any commitment for Vacantless.",
    ],
  },
  {
    heading: "2. What the Partner does",
    paragraphs: [
      "The Partner introduces landlords and property managers to Vacantless, using the personal sign-up links made on the Referrals page and the materials Vacantless provides.",
      "- Training first. The Partner earns nothing until they pass the Vacantless partner course: the lessons in order, the hands-on tasks in their training account, and the final test at 80% or more. Vacantless turns on the Partner's links and code once they pass.",
      "- Credit. A landlord is the Partner's when they first create their Vacantless account through one of the Partner's links. A landlord who already had an account, or who signed up through someone else's link first, is not.",
      "- No promises. The Partner may not promise features, prices, discounts or results that Vacantless has not published.",
      "- Disclosure. The Partner always says they are an independent partner who earns a commission.",
    ],
  },
  {
    heading: "3. Commission",
    paragraphs: [
      "For each landlord credited to the Partner, Vacantless pays a signing bonus equal to the landlord's first 2 monthly payments, once both have cleared, then 20% of each later payment that clears for the next 12 months.",
      "- Portfolio, CA$149 a month: bonus CA$298, then CA$29.80 for 12 months, at most CA$655.60.",
      "- Growth, CA$79 a month: bonus CA$158, then CA$15.80 for 12 months, at most CA$347.60.",
      "- Starter, CA$29 a month: bonus CA$58, then CA$5.80 for 12 months, at most CA$127.60.",
      "- Yearly plans. A landlord who pays yearly earns the Partner 2 months' worth as the bonus, plus 20% of the rest of that first payment.",
      "- First-landlord bonus. CA$50 once, when the Partner's first credited landlord's signing bonus is paid. Passing the course alone earns nothing.",
      "- Volume kicker. CA$100 extra in any month the Partner brings in 10 or more new paying landlords.",
      "- Bug bonus. CA$25 for each bug the Partner reports first to partners@vacantless.com, with the steps to repeat it, once Vacantless confirms it breaks something: a step fails, wrong information shows, or a message is not sent. Typos, layout and wording ideas earn nothing, and several reports of one cause pay once. Each month these bonuses are at most CA$50, or the Partner's commission earned that month if that is more. A bug that could let someone see or change another account's information or move money wrongly pays CA$100 instead, outside that limit; the Partner reports it privately and never tests it on someone else's account. Vacantless decides what counts. Paid with the monthly payout.",
      "- Free Growth. While this agreement is in force, the Partner's own Vacantless account is on the Growth plan free, with no card. It returns to the free plan when the agreement ends.",
      "- No commission on: landlords on the free plan (until they pay), the CA$49 a month ad posting add-on, taxes, or any amount refunded or charged back.",
      "- Prices change. Commission follows what the landlord actually pays, not the prices in this list.",
    ],
  },
  {
    heading: "4. Payment",
    paragraphs: [
      "- When. Monthly by Interac e-transfer, by the 15th, for payments cleared in the month before, once CA$50 or more is owed. Smaller amounts carry over.",
      "- Clawback. If a landlord cancels or is refunded within 60 days of their first payment, no signing bonus is owed for them, and any bonus already paid is taken off the next payout.",
      "- Records. Vacantless's records of sign-ups and payments decide what is owed. Vacantless sends a statement with each payout, and the Partner may question it within 30 days.",
      "- Taxes. Every amount in this agreement includes any GST/HST the Partner must charge: a registered Partner remits it out of what Vacantless pays, and nothing is added on top. The Partner is responsible for their own income tax and, if registered, HST, and invoices Vacantless for each payout showing their GST/HST number. Vacantless is not registered for HST.",
    ],
  },
  {
    heading: "5. How the Partner may reach landlords",
    paragraphs: [
      "- People the Partner already knows, and introductions: yes.",
      "- Calls to a landlord's published business number: yes, respecting a no and the National Do Not Call List.",
      "- In person (meetups, open houses, trade shows): yes; ask first at private events.",
      "- Landlord Facebook groups and forums: only where the group's rules allow it.",
      "- Replies to rental ads on Kijiji, Marketplace, Rentals.ca or Zumper: no; those sites ban it.",
      "- Cold emails or texts to strangers: no, unless Canada's anti-spam law (CASL) allows it.",
      "The Partner never contacts a landlord again after a no, and never poses as Vacantless staff or as Noam Muscovitch. A breach of this section may end the agreement at once under section 7.",
    ],
  },
  {
    heading: "6. Brand, privacy and confidentiality",
    paragraphs: [
      "- Brand. The Partner may use the Vacantless name, logo, videos and materials only to introduce Vacantless, and stops when this agreement ends. No paid ads that bid on the Vacantless name.",
      "- Privacy. The Partner keeps landlord and renter information private, uses it only to introduce Vacantless, and deletes it when asked or when this agreement ends.",
      "- Confidential. Anything Vacantless shares that is not public (call lists, plans, prices not yet published) stays confidential, during and after this agreement.",
    ],
  },
  {
    heading: "7. Term, ending and changes",
    paragraphs: [
      "- Ending. Either side may end this agreement with 14 days' written notice; email is fine. Vacantless may end it at once for a breach of section 5 or 6.",
      "- After the end. Commission already earned under section 3 is still paid on its schedule, unless the agreement ended for a breach. Nothing new is earned after the end date.",
      "- Changes. Vacantless may change commission terms for new sign-ups with 30 days' notice. Landlords already credited keep the terms in force when they signed up.",
      "- Liability. Neither side is liable for the other's lost profits. The Partner is responsible for what they say and do.",
      "- Law. The laws of Ontario apply. This is the whole agreement between the parties.",
    ],
  },
];

export const AGREEMENT_TITLE = "Vacantless Sales Partner Agreement";

/** The exact text the signer sees, used for the signed record's hash. */
export function agreementText(): string {
  return [
    AGREEMENT_TITLE,
    `Version ${PARTNER_AGREEMENT_VERSION}`,
    ...AGREEMENT_SECTIONS.flatMap((s) => [s.heading, ...s.paragraphs]),
  ].join("\n");
}

export function agreementSigningOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.PARTNER_AGREEMENT_SIGNING === "1";
}

export type SignInput = { signedName: string; consent: boolean; accountName: string | null };

export function validatePartnerSignature(s: SignInput): { ok: true } | { ok: false; reason: "consent_required" | "name_required" } {
  if (!s.consent) return { ok: false, reason: "consent_required" };
  if (!s.signedName || s.signedName.trim().length < 3) return { ok: false, reason: "name_required" };
  return { ok: true };
}
