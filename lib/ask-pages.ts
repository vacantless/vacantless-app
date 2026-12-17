// S783: landlord questions, one page each, in the words landlords search with.
// Questions come from what landlords ask in Ontario landlord groups and forums
// (claude/GROWTH-POST-TRACKER.md, claude/RESEARCH-S775-LANDLORD-FRICTION.md);
// the wording is the question only, never anyone's post. Each answer is plain,
// Ontario-only and checked against an official or legal source on the date in
// CHECKED. Recheck every page when the law or a yearly number changes (the rent
// guideline each summer; Bill 60 changed N4 and N12 on 2026-09-21). The answer
// comes first; Vacantless is a related link, never the answer.

export type AskSource = { label: string; url: string };

export type AskPage = {
  slug: string;
  /** The question as a landlord types it. */
  question: string;
  /** The answer in two or three short sentences. Shown first and in search. */
  answer: string;
  /** What else to know, one short point each. */
  details: string[];
  /** Where it was checked. */
  sources: AskSource[];
  /** A free tool or fix page that does the work, if any. */
  related?: { href: string; label: string };
};

export const ASK_PATH = "/ask";
export const ASK_CHECKED = "2026-12-15";

const LTB_SERVE: AskSource = {
  label: "Landlord and Tenant Board: How to serve documents",
  url: "https://tribunalsontario.ca/documents/ltb/Brochures/How%20to%20Serve%20a%20Landlord%20or%20Tenant%20with%20Documents%20(EN).html",
};
const LTB_GUIDE: AskSource = {
  label: "Landlord and Tenant Board: A Guide to the Residential Tenancies Act",
  url: "https://tribunalsontario.ca/documents/ltb/Brochures/Guide%20to%20RTA%20(English).html",
};
const BILL_60: AskSource = {
  label: "Gowling WLG: Ontario's new Landlord and Tenant Board rules (2026)",
  url: "https://gowlingwlg.com/en/insights-resources/articles/2026/ontario-new-ltb-rules",
};
const RENT_INCREASES: AskSource = {
  label: "Ontario.ca: Residential rent increases",
  url: "https://www.ontario.ca/page/residential-rent-increases",
};

export const ASK_PAGES: AskPage[] = [
  {
    slug: "do-i-have-to-pay-n12-compensation",
    question: "Do I have to pay one month's rent when I give an N12?",
    answer:
      "Not always. Since September 21, 2026, own-use notices with at least 120 days' notice owe nothing. Otherwise, or for a buyer, you pay one month's rent by the end date.",
    details: [
      "The 120 days count from the day the notice counts as given.",
      "Mail adds 5 days. Courier adds one business day.",
      "The end date must be the last day of a rental period or term.",
      "Instead of the money, you can offer another unit the tenant accepts.",
      "Pay it as its own e-transfer or cheque, marked as N12 compensation.",
      "A company cannot give an N12 for its own use. The landlord must be a person.",
      "Whoever moves in must plan to live there for at least a year.",
    ],
    sources: [BILL_60, { label: "Landlord and Tenant Board: forms and instructions", url: "https://tribunalsontario.ca/ltb/forms/" }],
    related: { href: "/tools/n12", label: "Fill in an N12 for free, dates checked" },
  },
  {
    slug: "tenant-refuses-to-accept-notice",
    question: "My tenant won't accept a notice. How do I serve it?",
    answer:
      "You don't need their cooperation. Leave it in their mailbox, slide it under the door, or mail it. Each of these is a proper way to serve.",
    details: [
      "Handing it over or leaving it in the mailbox counts the same day.",
      "Regular mail counts on the fifth day after you mail it.",
      "Courier counts the next day.",
      "You can also give it to an adult in the unit.",
      "Email only works if the tenant agreed to it in writing.",
      "Taping it to the door is not on the Board's list. Use the mailbox or door slot.",
      "Take a photo, note the time, and fill in a Certificate of Service.",
    ],
    sources: [LTB_SERVE],
    related: { href: "/tools", label: "Free Ontario notice tools" },
  },
  {
    slug: "when-can-i-give-an-n4",
    question: "When can I give an N4 for unpaid rent?",
    answer:
      "The day after the rent was due and not paid. Since September 21, 2026, the end date can be 7 days after service.",
    details: [
      "The 7 days now apply to monthly tenancies too. It used to be 14.",
      "Mail adds 5 days. Courier adds one business day.",
      "If the tenant pays everything owed before the end date, the notice is void.",
      "If they don't pay, you can apply to the Board with an L1.",
      "A quick call before the notice often gets the rent paid faster.",
    ],
    sources: [BILL_60, LTB_SERVE],
    related: { href: "/tools/n4", label: "Fill in an N4 for free, dates worked out" },
  },
  {
    slug: "can-i-show-the-unit-to-new-renters",
    question: "Can I enter my rental to show it to new renters?",
    answer:
      "Yes, once either side gives notice, or you both agree the tenancy ends. Show it between 8 a.m. and 8 p.m. Make a real effort to tell the tenant first.",
    details: [
      "You don't need 24 hours' written notice for these showings.",
      "Before anyone gives notice, you can't show it to new renters.",
      "Showing a buyer or an insurer needs 24 hours' written notice.",
      "That notice states the reason, the day, and a time between 8 a.m. and 8 p.m.",
      "A short window, like two hours, is fairer than all day.",
      "Book several renters into one time, so the tenant is bothered once.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: Interpretation Guideline 19, right of entry",
        url: "https://tribunalsontario.ca/documents/ltb/Interpretation%20Guidelines/19%20-%20The%20Landlords%20Right%20of%20Entry%20into%20a%20Rental%20Unit.html",
      },
    ],
    related: { href: "/fix/no-shows", label: "Group viewings and fewer no-shows" },
  },
  {
    slug: "interest-on-last-months-rent",
    question: "Do I have to pay interest on last month's rent deposit?",
    answer:
      "Yes, every year, at the rent increase guideline. That is 2.1% for interest due in 2026 and 1.9% for 2027.",
    details: [
      "On a $2,000 deposit, 1.9% is $38 for the year.",
      "When you raise the rent, the interest can top up the deposit.",
      "If the interest is more than the top-up, pay the tenant the difference.",
      "The deposit can't be more than one month's rent.",
      "It can only pay the last month. It can never cover damage.",
    ],
    sources: [LTB_GUIDE, RENT_INCREASES],
    related: { href: "/tools/rent-increase", label: "Free rent increase calculator" },
  },
  {
    slug: "what-deposits-can-a-landlord-charge",
    question: "What deposits can a landlord charge in Ontario?",
    answer:
      "Only two. A last month's rent deposit, up to one month's rent. And a refundable key deposit. Damage, pet and cleaning deposits are not allowed.",
    details: [
      "The key deposit can't be more than the cost of replacing the key.",
      "Return the key deposit when the keys come back.",
      "Ask for the rent deposit on or before the day you sign the lease.",
      "If a tenant damages the unit, you apply to the Board to recover it.",
      "Photos at move-in and move-out make that much easier.",
    ],
    sources: [
      LTB_GUIDE,
      {
        label: "City of Toronto: renter rights and landlord information",
        url: "https://www.toronto.ca/community-people/housing-shelter/rental-housing-tenant-information/renter-rights-landlord-information/",
      },
    ],
    related: { href: "/tools/standard-lease", label: "Fill in the Ontario Standard Lease for free" },
  },
  {
    slug: "can-i-require-post-dated-cheques",
    question: "Can I require post-dated cheques or automatic rent payments?",
    answer:
      "No. You can suggest them, and many tenants agree. You can't require them or turn down a renter who says no.",
    details: [
      "Rent is due in full on the day it's due.",
      "Give a receipt for rent when the tenant asks.",
      "Offer an easy way to pay, like e-transfer.",
      "A friendly reminder a few days early prevents most late payments.",
    ],
    sources: [
      LTB_GUIDE,
      {
        label: "Landlord and Tenant Board: Information for New Tenants",
        url: "https://tribunalsontario.ca/documents/ltb/Brochures/Information%20for%20New%20Tenants.pdf",
      },
    ],
    related: { href: "/fix/late-rent", label: "Late rent, fixed" },
  },
  {
    slug: "ontario-rent-increase-2027",
    question: "How much can I raise the rent in Ontario in 2027?",
    answer:
      "1.9% for most units, for increases that start in 2027. It was 2.1% in 2026.",
    details: [
      "On $2,000 a month, 1.9% is $38, so the new rent is $2,038.",
      "Give 90 days' written notice on the Board's form, usually an N1.",
      "At least 12 months must pass since the last increase or move-in.",
      "Units first lived in after November 15, 2018 are not capped by the guideline.",
      "Those units still need 90 days' notice and 12 months between increases.",
    ],
    sources: [RENT_INCREASES],
    related: { href: "/tools/rent-increase", label: "Free rent increase calculator" },
  },
  {
    slug: "what-temperature-must-a-rental-be",
    question: "What temperature do I have to keep my rental at?",
    answer:
      "If you supply the heat, at least 20°C from September 1 to June 15. Many cities ask for more, so check your local bylaw.",
    details: [
      "Toronto asks for 21°C from September 15 to June 1.",
      "Windsor asks for 21°C from September 1 to June 15.",
      "Where the city number is higher, the city number applies.",
      "The provincial rule differs when the tenant controls the heat and it reaches 20°C.",
      "Tenant says it's too hot? Have the system checked once.",
      "Then talk it through. A thermostat the tenant can set solves most of these.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: Maintenance and Repairs",
        url: "https://tribunalsontario.ca/documents/ltb/Brochures/Maintenance%20and%20Repairs.html",
      },
      { label: "Ontario Regulation 517/06, Maintenance Standards, section 15", url: "https://www.ontario.ca/laws/regulation/060517" },
    ],
    related: { href: "/fix/repairs-and-emergencies", label: "Repairs without phone tag" },
  },
  {
    slug: "what-rental-expenses-can-i-deduct",
    question: "What rental property expenses can I deduct on my taxes?",
    answer:
      "Reasonable costs you pay to earn the rent. You list them on Form T776 with your tax return.",
    details: [
      "Common ones: advertising, insurance, property tax and mortgage interest.",
      "Also repairs, utilities you pay, management fees, and legal and accounting fees.",
      "Mortgage interest counts. The principal does not.",
      "A repair that restores something is deducted this year.",
      "An improvement that lasts is claimed over several years instead.",
      "Keep receipts in one place, sorted by the T776 lines.",
      "Accountants charge less when the year is already sorted.",
    ],
    sources: [
      { label: "Canada Revenue Agency: Guide T4036, Rental Income", url: "https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4036/rental-income.html" },
    ],
    related: { href: "/fix/tax-time", label: "Tax time, fixed" },
  },
  {
    slug: "l10-former-tenant-address-unknown",
    question: "I don't know my former tenant's new address. Can I still file an L10?",
    answer:
      "Yes. You can leave the address blank on the L10 if you don't know it. You still have to serve the application and Notice of Hearing yourself. If no method works, ask the Board to approve another way.",
    details: [
      "File within one year of the day the tenant moved out.",
      "Serve each former tenant at least 30 days before the hearing.",
      "Don't give the rental unit's address as their current address.",
      "At the hearing, you may be asked how you found their address.",
      "Can't reach them? File a Request to Use Alternative Service, like email.",
      "File that request at least 40 days before the hearing.",
      "Then file a Certificate of Service at least 20 days before the hearing.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: L10 instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Landlord%20Applications%20&%20Instructions/L10_Instructions.html",
      },
      {
        label: "Landlord and Tenant Board: Rules of Procedure, rules 3.4 and 5.8",
        url: "https://tribunalsontario.ca/documents/ltb/Rules/LTB%20Rules%20of%20Procedure.html",
      },
    ],
    related: { href: "/fix/ltb-forms", label: "Board forms without the mistakes" },
  },
  {
    slug: "n12-declaration-when-my-child-moves-in",
    question: "What declaration do I file with an L2 when my child is moving in?",
    answer:
      "Your child signs it, not you. They declare they need it for their own use, for at least one year. The Board won't accept the L2 without it.",
    details: [
      "The person named on the N12 as moving in must sign it.",
      "Use the Board's words: in good faith, for their own personal use.",
      "Add that they will live there for at least one year.",
      "The Board has a blank Declaration form you can use.",
      "A sworn affidavit works instead of a declaration.",
      "File the L2 within 30 days after the N12 end date.",
      "A false declaration is an offence under the Act.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: L2 instructions, Schedule B",
        url: "https://tribunalsontario.ca/documents/ltb/Landlord%20Applications%20&%20Instructions/L2_Instructions.html",
      },
      { label: "Landlord and Tenant Board: Declaration form", url: "https://tribunalsontario.ca/documents/ltb/Other%20Forms/Declaration.pdf" },
      {
        label: "Landlord and Tenant Board: N12 instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Notices%20of%20Termination%20&%20Instructions/N12_Instructions.html",
      },
    ],
    related: { href: "/tools/n12", label: "Fill in an N12 for free, dates checked" },
  },
  {
    slug: "do-i-have-to-make-upgrades-my-tenant-asks-for",
    question: "Do I have to make every repair or upgrade my tenant asks for?",
    answer:
      "Repairs, yes: keep the unit in good repair and what you supply working. Upgrades, no, since a replacement doesn't have to be newer or better.",
    details: [
      "This applies even if the tenant knew about a problem when they rented.",
      "A broken stove can be replaced with a used one that works properly.",
      "Tenants should ask for repairs in writing and keep a copy.",
      "Not fixed in a reasonable time? The tenant can call the city or file a T6.",
      "Damage the tenant caused, beyond normal wear and tear, is theirs to pay for.",
      "A tenant can agree in writing to pay more for new equipment.",
      "Answer each request in writing: a repair with a date, or a polite no.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: Maintenance and Repairs",
        url: "https://tribunalsontario.ca/documents/ltb/Brochures/Maintenance%20and%20Repairs.html",
      },
      LTB_GUIDE,
    ],
    related: { href: "/fix/repairs-and-emergencies", label: "Repairs without phone tag" },
  },
  {
    slug: "tenant-leaving-with-less-than-60-days-notice",
    question: "My tenant wants to leave with less than 60 days' notice. Should we sign an N11?",
    answer:
      "Yes, if the date works for you. A tenant's own notice needs at least 60 days. The N11 is the Board's form for agreeing in writing to end it sooner.",
    details: [
      "A monthly tenant's notice must end on the last day of a rental month.",
      "On a fixed-term lease, their notice can't end before the lease does.",
      "With an agreement, neither side has to give notice.",
      "A spoken agreement counts, but a signed one is much safer.",
      "If the tenant doesn't leave, file an L3 with the signed agreement.",
      "You can file before the date, but no later than 30 days after it.",
      "When you sign, book a walkthrough and a key handover time.",
    ],
    sources: [
      LTB_GUIDE,
      {
        label: "Landlord and Tenant Board: L3 instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Landlord%20Applications%20&%20Instructions/L3_Instructions.html",
      },
      { label: "Landlord and Tenant Board: forms, filing and fees", url: "https://tribunalsontario.ca/ltb/forms-filing-and-fees/" },
    ],
    related: { href: "/fix/ltb-forms", label: "Board forms without the mistakes" },
  },
  {
    slug: "can-i-give-an-n5-to-a-roommate-who-disturbs-others",
    question: "One roommate keeps disturbing the others. Can I give them an N5?",
    answer:
      "Yes, if they substantially interfere with the other tenants' reasonable enjoyment. On a first N5, they get 7 days to stop. If they stop, the notice is void.",
    details: [
      "Describe what happened: dates, times, and who was affected.",
      "Say clearly what they must do to void the notice.",
      "The end date must be at least 20 days after you give it.",
      "Still going after 7 days? From the 8th day, you can file an L2.",
      "A second N5 within 6 months can't be voided and needs 14 days.",
      "Use the September 2026 N5. Older versions are refused after November 30, 2026.",
      "If the tenant shares a kitchen or bathroom with you, the Act doesn't apply.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: N5 instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Notices%20of%20Termination%20&%20Instructions/N5_Instructions.html",
      },
      {
        label: "Tribunals Ontario: LTB operational update, September 21, 2026",
        url: "https://tribunalsontario.ca/2026/09/21/ltb-operational-update-legislative-changes-at-the-landlord-and-tenant-board-effective-september-21-2026/",
      },
      LTB_GUIDE,
    ],
    related: { href: "/fix/ltb-forms", label: "Board forms without the mistakes" },
  },
  {
    slug: "tenant-water-bill-added-to-my-property-taxes",
    question: "My tenant didn't pay the water bill. Why is it on my property taxes?",
    answer:
      "Ontario towns can add unpaid water charges to the taxes of the property served. That's true even when the account is in the tenant's name. So the owner ends up owing it.",
    details: [
      "Some towns, like Niagara Falls, now bill water to owners only.",
      "Arrears often move to the tax roll at 60 days, plus a fee.",
      "Ask your town how to get overdue notices on a tenant's account.",
      "Some towns need the tenant's signed consent before they share anything.",
      "Even then, you may only see the amount overdue, not the full account.",
      "At move-out, make sure the town takes a final reading that day.",
      "Ask to see a paid water bill every few months.",
    ],
    sources: [
      {
        label: "Norfolk County: Water and wastewater billing for owners and tenants",
        url: "https://norfolkcounty.ca/living/water-wastewater/water-and-wastewater-collection-and-billing/owners-and-tenants",
      },
      { label: "City of Niagara Falls: Water billing FAQ for tenants", url: "https://niagarafalls.ca/pdf/water/tenant-faq.pdf" },
    ],
    related: { href: "/fix/late-rent", label: "Late rent, fixed" },
  },
  {
    slug: "can-i-file-an-l4-after-a-missed-payment-plan",
    question: "My tenant missed a payment on our plan. Can I file an L4?",
    answer:
      "Only if the plan is in an LTB order or an LTB-mediated settlement. It also needs a term letting you apply if a condition is missed. A plan you made on your own, outside the Board, doesn't qualify.",
    details: [
      "You must file no later than 30 days after the missed condition.",
      "Attach a copy of the order or settlement, and the declaration.",
      "The Board can decide an L4 without a hearing or telling the tenant.",
      "The tenant then has 10 days to ask the Board to set it aside.",
      "Filing that motion puts the eviction on hold until a hearing.",
      "Go to that hearing with your payment records and a ledger.",
      "If the Board doesn't set it aside, file the order with the Sheriff.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: L4 instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Landlord%20Applications%20&%20Instructions/L4_Instructions.html",
      },
      {
        label: "Landlord and Tenant Board: Motion to Set Aside an Ex Parte Order",
        url: "https://tribunalsontario.ca/documents/ltb/Brochures/Motion%20to%20Set%20Aside%20an%20Ex%20Parte%20Order.html",
      },
    ],
    related: { href: "/fix/ltb-forms", label: "Board forms without the mistakes" },
  },
  {
    slug: "how-do-i-collect-money-the-ltb-ordered",
    question: "The LTB ordered my tenant to pay. How do I actually collect?",
    answer:
      "File the LTB order with the Small Claims Court. It's then treated as a court order. From there, you can garnish wages or bank accounts, or seize property.",
    details: [
      "Ask in writing for payment first. Acting fast usually gets better results.",
      "An examination hearing makes the debtor explain their finances under oath.",
      "A judge can then order a payment schedule.",
      "Pension, employment insurance and social assistance can't be garnished, even in a bank account.",
      "The Wages Act limits how much of a paycheque can be taken.",
      "A notice of garnishment lasts 6 years and can be renewed.",
      "Each step has a court fee. Some can be filed online.",
    ],
    sources: [
      {
        label: "Ontario.ca: Guide to Small Claims Court, after judgment",
        url: "https://ontario.ca/document/guide-procedures-small-claims-court/after-judgment",
      },
      { label: "Ontario.ca: File enforcement documents online", url: "https://www.ontario.ca/page/file-enforcement-documents-online" },
    ],
    related: { href: "/fix/late-rent", label: "Late rent, fixed" },
  },
  {
    slug: "tenant-wont-pay-their-share-of-utilities",
    question: "My tenant won't pay their share of the utilities. Can I use an N4?",
    answer:
      "No. A share of a utility bill is not rent. Instead, file an L2 to claim the unpaid heat, electricity or water.",
    details: [
      "A flat monthly utility amount paid to you counts as rent.",
      "That flat amount can go on an N4.",
      "The L2 claim is only for heat, electricity and water the lease made theirs.",
      "You can claim the money without asking to end the tenancy.",
      "The tenant must still live there when you file the L2.",
      "List each bill: provider, date, period, total, and what they paid.",
      "Before the hearing, give the tenant and the Board the bills and the lease.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: L2 instructions, utilities",
        url: "https://tribunalsontario.ca/documents/ltb/Landlord%20Applications%20&%20Instructions/L2_Instructions.html",
      },
      {
        label: "Landlord and Tenant Board: N4 instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Notices%20of%20Termination%20&%20Instructions/N4_Instructions.html",
      },
    ],
    related: { href: "/fix/late-rent", label: "Late rent, fixed" },
  },
  {
    slug: "can-i-enter-for-a-routine-inspection",
    question: "Can I enter for a routine inspection, and can my tenant refuse?",
    answer:
      "Yes, with 24 hours' written notice, if the inspection is reasonable. You can enter even if the tenant isn't home. They can refuse only if the notice was wrong.",
    details: [
      "The inspection must check that the unit is in good repair.",
      "The notice gives the reason, the date, and a time between 8 a.m. and 8 p.m.",
      "Keep the time window short. A court found nine hours too long.",
      "An inconvenient time is not a reason to refuse entry.",
      "The tenant may stay in the unit while you're there.",
      "Inspecting more often than needed can count as harassment.",
      "Keep the dated notice with your inspection photos.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: Interpretation Guideline 19, right of entry",
        url: "https://tribunalsontario.ca/documents/ltb/Interpretation%20Guidelines/19%20-%20The%20Landlords%20Right%20of%20Entry%20into%20a%20Rental%20Unit.html",
      },
      LTB_GUIDE,
    ],
    related: { href: "/fix/repairs-and-emergencies", label: "Repairs without phone tag" },
  },
  {
    slug: "who-clears-snow-and-cuts-grass-at-a-rental",
    question: "Who has to clear the snow and cut the grass at my rental?",
    answer:
      "You do, unless your tenant clearly agrees to take it on. Keeping walkways and outdoor areas safe is the landlord's job. A tenant can do it if you agree the tasks and their pay.",
    details: [
      "A lease term can't take away a duty the Act gives the landlord.",
      "Pay the tenant, or give something of value, like lower rent.",
      "Write down the tasks: driveway, walks, steps, and how soon after snow.",
      "City bylaws can set deadlines. Waterloo wants snow cleared within 24 hours.",
      "Some cities clear an unshovelled sidewalk and bill the owner.",
      "If no deal is in writing, plan on a contractor or doing it yourself.",
    ],
    sources: [
      { label: "Ontario.ca: Guide to Ontario's standard lease", url: "https://www.ontario.ca/page/guide-ontarios-standard-lease" },
      { label: "CLEO (Community Legal Education Ontario): Maintenance and repairs", url: "https://www.cleo.on.ca/en/publications/mainreps/all" },
      { label: "City of Waterloo: Being a good landlord", url: "https://www.waterloo.ca/media/irhju4un/being-a-good-landlord-guide.pdf" },
      {
        label: "Landlord and Tenant Board: Maintenance and Repairs",
        url: "https://tribunalsontario.ca/documents/ltb/Brochures/Maintenance%20and%20Repairs%20%28EN%29.pdf",
      },
    ],
    related: { href: "/fix/repairs-and-emergencies", label: "Repairs without phone tag" },
  },
  {
    slug: "how-long-is-the-wait-for-an-ltb-hearing",
    question: "How long is the wait for an LTB hearing?",
    answer:
      "For unpaid rent, about 2.8 months on average from filing to the first hearing. Other landlord cases took about 5.6 months. Those are the Auditor General's 2025/26 averages.",
    details: [
      "They're averages from before the September 2026 rule changes. Yours may differ.",
      "From filing to a final decision: 3.6 months for unpaid rent, 7.9 for others.",
      "After an adjournment, the next hearing took about 4 months for unpaid rent.",
      "For other landlord cases, that was about 5 months.",
      "The Board's target for the order is 20 days after the last hearing.",
      "That's for unpaid rent evictions. For other cases, it's 35 days.",
      "Urgent? File a Request to Shorten Time, with your reasons and proof.",
    ],
    sources: [
      {
        label: "Auditor General of Ontario: Landlord and Tenant Board, Caseload Management (2026)",
        url: "https://www.auditor.on.ca/en/content/annualreports/arreports/en26/pa_LTB_en26.pdf",
      },
      {
        label: "Landlord and Tenant Board: Request to Shorten Time instructions",
        url: "https://tribunalsontario.ca/documents/ltb/Other%20Forms/Request_to_Shorten_Time_Instructions.pdf",
      },
    ],
    related: { href: "/fix/ltb-forms", label: "Board forms without the mistakes" },
  },
  {
    slug: "one-joint-tenant-is-moving-out-who-owes-the-rent",
    question: "One joint tenant is moving out and the other is staying. Who owes the rent?",
    answer:
      "Both do, while the tenancy runs. Each joint tenant can be held to the whole rent, not just half. One person leaving usually doesn't end the tenancy for the other.",
    details: [
      "If each has a separate agreement with you, each owes only their share.",
      "One tenant's N9 generally doesn't end the rights of the one who stays.",
      "For monthly tenancies, that point isn't settled. Get legal advice first.",
      "To end it for everyone, have all the tenants sign an N11.",
      "You can agree to take one name off. Put it in writing.",
      "You can't force a new lease just because one person left.",
    ],
    sources: [
      {
        label: "Landlord and Tenant Board: Interpretation Guideline 21, landlords, tenants and occupants",
        url: "https://tribunalsontario.ca/documents/ltb/Interpretation%20Guidelines/21%20-%20Landlords%20Tenants%20Occupants%20and%20Residential%20Tenancies.html",
      },
      { label: "Ontario.ca: Guide to Ontario's standard lease", url: "https://www.ontario.ca/page/guide-ontarios-standard-lease" },
      {
        label: "Treadstone Law: Both names on a rental lease after separation (2026)",
        url: "https://treadstonelaw.ca/articles/both-names-on-rental-lease-after-separation-ontario",
      },
      { label: "Nihang Law: Co-tenant leaves the lease in Ontario (2026)", url: "https://www.nihanglaw.ca/blog-co-tenant-leaves-lease-ontario/" },
    ],
    related: { href: "/fix/late-rent", label: "Late rent, fixed" },
  },
  {
    slug: "does-the-rta-apply-if-i-share-my-kitchen-with-a-renter",
    question: "Does the Residential Tenancies Act apply if I share my kitchen with a renter?",
    answer:
      "Usually not. The Act doesn't cover renters who must share the owner's kitchen or bathroom. Sharing with the owner's close family counts too.",
    details: [
      "Either room is enough: the kitchen or the bathroom.",
      "Renters who share only with each other are usually still covered.",
      "Outside the Act, an owner can usually end the stay without notice.",
      "But break your own agreement, and they may sue in Small Claims Court.",
      "So write down the rent, the notice each side gives, and house rules.",
      "Not sure? You or the renter can file an A1 with the Board.",
      "The Board then decides if the Act applies. Get legal advice first.",
    ],
    sources: [
      LTB_GUIDE,
      {
        label: "Landlord and Tenant Board: A1 instructions, whether the Act applies",
        url: "https://tribunalsontario.ca/documents/ltb/Landlord%20Applications%20&%20Instructions/A1_Instructions.html",
      },
      {
        label: "Landlord and Tenant Board: Interpretation Guideline 21, landlords, tenants and occupants",
        url: "https://tribunalsontario.ca/documents/ltb/Interpretation%20Guidelines/21%20-%20Landlords%20Tenants%20Occupants%20and%20Residential%20Tenancies.html",
      },
      {
        label: "Legal Line: Do tenants have rights if they only rent a room?",
        url: "https://www.legalline.ca/legal-answers/do-tenants-have-rights-if-they-only-rent-a-room/",
      },
    ],
    related: { href: "/fix/unqualified-renters", label: "Show only to renters who fit" },
  },
];

export function askPage(slug: string | null | undefined): AskPage | null {
  return ASK_PAGES.find((p) => p.slug === slug) ?? null;
}

export function askPath(slug: string): string {
  return `${ASK_PATH}/${slug}`;
}

/** schema.org FAQPage for one page, so search can show the answer. */
export function askJsonLd(p: AskPage): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: p.question,
        acceptedAnswer: { "@type": "Answer", text: [p.answer, ...p.details].join(" ") },
      },
    ],
  };
}
