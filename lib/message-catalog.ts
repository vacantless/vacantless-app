// S824e: every email, text and call message Vacantless sends, in one list.
// The "Every message we send" page (app/dashboard/automations/every-message)
// reads this file, and scripts/test-s824e-message-catalog.ts fails when a send
// in the code is missing here. Add a new message here when you add its send.
//
// The 58 notification events (lib/notifications.ts) are listed by the page
// straight from their registry, with their own on/off switch and wording, so
// they are not repeated here. Everything else is below.

import { LATE_RENT_EVENT_KEY, LATE_RENT_SWEEP_REGISTERED } from "./late-rent";

export type MessageGroup =
  | "renters"
  | "tenants"
  | "agents"
  | "trades"
  | "you"
  | "account"
  | "vacantless"
  | "others";

export type MessageChannel = "email" | "text" | "call" | "alert";

/** Org switches this page may turn on or off by itself (plain booleans, no side effects). */
export const MESSAGE_ORG_SWITCHES = [
  "nurture_enabled",
  "feedback_enabled",
  "reschedule_nudge_enabled",
  "availability_tripwire_enabled",
  "viewing_reminder_enabled",
  "compliance_calendar_enabled",
  "viewing_times_opened_enabled",
  "rental_report_enabled",
  "rental_report_per_rental_enabled",
  "visit_followup_enabled",
  "outcome_text_enabled",
] as const;
export type MessageOrgSwitch = (typeof MESSAGE_ORG_SWITCHES)[number];

export type MessageControl =
  /** A plain account switch, turned on or off on this page. */
  | { type: "switch"; column: MessageOrgSwitch }
  /** Set on another page; the row links there and shows the current state. */
  | { type: "elsewhere"; href: string; label: string; column?: "sms_enabled" | "auto_release_unconfirmed_enabled" }
  /** Goes out only when someone presses a button. */
  | { type: "button"; where: string }
  /** Always sent; part of how the product works. */
  | { type: "always" };

export type CatalogMessage = {
  id: string;
  group: MessageGroup;
  title: string;
  when: string;
  channels: MessageChannel[];
  /** S824f: who receives it. */
  goesTo: string;
  /** S824f: what it carries that a landlord would want to know. */
  includes?: string;
  control: MessageControl;
  /** Texts go only when the account has texting on. */
  textNeedsTexting?: boolean;
  /** Where the code sends it, for the completeness test. */
  code: { send?: string[]; sms?: string[]; notify?: string[]; voice?: string[]; push?: string[] };
};

export const MESSAGE_GROUPS: { group: MessageGroup; label: string; hint: string }[] = [
  { group: "renters", label: "Renters", hint: "People asking about a rental, before they sign a lease." },
  { group: "tenants", label: "Tenants", hint: "People living in your rentals." },
  { group: "agents", label: "Showing agents, crew and teammates", hint: "People who run viewings or work on your units." },
  { group: "trades", label: "Trades", hint: "Contractors you send repair jobs to." },
  { group: "you", label: "You and your team", hint: "Alerts and reminders about your rentals." },
  { group: "account", label: "Your Vacantless account", hint: "Sign-in, setup and billing emails." },
  { group: "vacantless", label: "Sent to Vacantless staff", hint: "So a person can act on your request. You do not get these." },
  { group: "others", label: "Sent by other services", hint: "Not sent by Vacantless. Change these in that service." },
];

export const CATALOG_MESSAGES: CatalogMessage[] = [
  // ---- Renters -------------------------------------------------------------
  {
    id: "renter-auto-reply",
    group: "renters",
    goesTo: "The renter who wrote in.",
    includes: "Your rental page link, and an answer to their question.",
    title: "Thanks for your interest",
    when: "Right after a renter writes in without booking. It carries your rental page and answers their question when it can.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendAutoReply"] },
  },
  {
    id: "renter-booking-confirmation",
    group: "renters",
    goesTo: "The renter who booked.",
    includes: "Your arrival note, who to call, a map and a photo ID line.",
    title: "Viewing booked",
    when: "Right after a viewing is booked. The renter, you or offered times can book it.",
    channels: ["email", "text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: {
      send: ["sendBookingConfirmation"],
      sms: ["app/r/[propertyId]/actions.ts", "app/dashboard/leads/[id]/book-actions.ts"],
    },
  },
  {
    id: "renter-viewing-reminders",
    group: "renters",
    goesTo: "The renter who booked.",
    includes: "Your arrival note, who to call on arrival, and a confirm link.",
    title: "Viewing reminders",
    when: "The day before, by email. A text too if they have not confirmed. About 4 hours before, a text. With texting off, an email.",
    channels: ["email", "text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { send: ["sendShowingReminder"], sms: ["app/api/cron/reminders/route.ts"] },
  },
  {
    id: "renter-auto-released",
    group: "renters",
    goesTo: "The renter who booked.",
    title: "Viewing released",
    when: "When an unconfirmed viewing is released, ahead of its time.",
    channels: ["email"],
    control: {
      type: "elsewhere",
      href: "/dashboard/settings",
      label: "Settings, release unconfirmed viewings",
      column: "auto_release_unconfirmed_enabled",
    },
    code: { send: ["sendShowingAutoReleased"] },
  },
  {
    id: "renter-cancelled-by-team",
    group: "renters",
    goesTo: "The renter who booked.",
    includes: "The address and time. If the unit rented, it says so. It can list up to 3 open units.",
    title: "Your viewing is cancelled",
    when: "When your team cancels a booked viewing, or ticks it in Mark as rented.",
    channels: ["email"],
    control: { type: "button", where: "Viewings, Cancel viewing; the rental page, Mark as rented" },
    code: { send: ["sendShowingCancelledByTeam"] },
  },
  {
    id: "renter-rescheduled",
    group: "renters",
    goesTo: "The renter who booked.",
    includes: "The new time, your arrival note, who to call, a map.",
    title: "Your viewing moved",
    when: "When you move a booked viewing to a new time.",
    channels: ["email"],
    control: { type: "button", where: "Viewings, move a viewing" },
    code: { send: ["sendShowingRescheduled"] },
  },
  {
    id: "renter-reschedule-proposal",
    group: "renters",
    goesTo: "The renter who booked.",
    title: "New times to pick from",
    when: "When you suggest new viewing times.",
    channels: ["email"],
    control: { type: "button", where: "Viewings, suggest new times" },
    code: { send: ["sendRescheduleProposal"] },
  },
  {
    id: "renter-reschedule-nudge",
    group: "renters",
    goesTo: "The renter who booked.",
    title: "Reminder to pick a new time",
    when: "24 hours after you suggested new times. Only if none was picked.",
    channels: ["email"],
    control: { type: "switch", column: "reschedule_nudge_enabled" },
    code: {},
  },
  {
    id: "renter-reschedule-accepted",
    group: "renters",
    goesTo: "The renter who booked.",
    includes: "The new time, your arrival note, who to call, a map.",
    title: "New time confirmed",
    when: "When the renter picks one of your suggested times.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendRescheduleAcceptedConfirmation"] },
  },
  {
    id: "renter-offer-times",
    group: "renters",
    goesTo: "The renter you offered times to.",
    includes: "Up to three times. The one they tap is booked.",
    title: "Times offered to you",
    when: "When you offer a renter up to three times on their page.",
    channels: ["email"],
    control: { type: "button", where: "The renter's page, Offer times to this renter" },
    code: { send: ["sendViewingOffer"] },
  },
  {
    id: "renter-feedback",
    group: "renters",
    goesTo: "The renter who came to the viewing.",
    title: "How was your viewing?",
    when: "A few hours after a viewing, 2 hours unless you change it.",
    channels: ["email"],
    control: { type: "switch", column: "feedback_enabled" },
    code: { send: ["sendFeedbackRequest"] },
  },
  {
    id: "renter-follow-ups",
    group: "renters",
    goesTo: "The renter who wrote in.",
    title: "Follow-ups to quiet renters",
    when: "Day 2 and day 5 after they wrote in. Only if not booked.",
    channels: ["email"],
    control: { type: "switch", column: "nurture_enabled" },
    code: { send: ["sendNurtureEmail"] },
  },
  {
    id: "renter-times-opened",
    group: "renters",
    goesTo: "Renters who found no time that worked.",
    title: "New viewing times are open",
    when: "When you open times for a renter who found none that worked. Never at night.",
    channels: ["email", "text"],
    textNeedsTexting: true,
    control: { type: "switch", column: "viewing_times_opened_enabled" },
    code: { send: ["sendViewingTimesOpenedEmail"], sms: ["lib/availability-reopen-sms.ts"] },
  },
  {
    id: "renter-rented",
    group: "renters",
    goesTo: "Renters still waiting on that rental.",
    title: "This one rented, here are the others",
    when: "When you mark a rental rented, to renters still waiting on it.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendRentedNoticeEmail"] },
  },
  {
    id: "renter-price-drop",
    group: "renters",
    goesTo: "Renters who asked about that rental.",
    title: "Price drop",
    when: "When you lower the rent and choose to tell renters who asked.",
    channels: ["email"],
    control: { type: "button", where: "Rental page, lower the rent" },
    code: { send: ["sendPriceDropAlert"] },
  },
  {
    id: "renter-past-fit",
    group: "renters",
    goesTo: "Renters who asked about another of your rentals in the last 6 months.",
    title: "A rental that may fit you",
    when: "When you tap Send under Past renters who may fit. Never at night. Never twice for the same rental. At most one every 14 days per renter.",
    channels: ["email"],
    control: { type: "button", where: "Rental page, past renters who may fit" },
    code: { send: ["sendPastRenterInvite"] },
  },
  {
    id: "renter-waitlist",
    group: "renters",
    goesTo: "Renters on that waitlist.",
    title: "A unit opened up",
    when: "When you tell your waitlist about a vacancy.",
    channels: ["email", "text"],
    textNeedsTexting: true,
    control: { type: "button", where: "Rental page, waitlist" },
    code: { send: ["sendWaitlistVacancyAlert"], sms: ["app/dashboard/properties/[id]/waitlist-actions.ts"] },
  },
  {
    id: "renter-application",
    group: "renters",
    goesTo: "The renter you picked.",
    title: "Rental application link",
    when: "When you send a renter your application form.",
    channels: ["email"],
    control: { type: "button", where: "The renter's page, Application and offer" },
    code: { send: ["sendRentalApplicationInvite"] },
  },
  {
    id: "renter-credit-check",
    group: "renters",
    goesTo: "The renter you picked.",
    title: "Credit check link",
    when: "When you ask a renter for a credit check.",
    channels: ["email"],
    control: { type: "button", where: "The renter's page, Application and offer" },
    code: { send: ["sendCreditCheckInvite"] },
  },
  {
    id: "renter-offer",
    group: "renters",
    goesTo: "The renter you picked.",
    title: "Your offer",
    when: "When you send a renter an offer to rent.",
    channels: ["email"],
    control: { type: "button", where: "The renter's page, Application and offer" },
    code: { send: ["sendApplicationOfferInvite"] },
  },
  {
    id: "renter-text",
    group: "renters",
    goesTo: "The renter you picked.",
    title: "Your text to a renter",
    when: "When you type and send a text on a renter's page.",
    channels: ["text"],
    textNeedsTexting: true,
    control: { type: "button", where: "The renter's page, Text this renter" },
    code: { sms: ["app/dashboard/leads/actions.ts"] },
  },
  {
    id: "renter-missed-call-text",
    group: "renters",
    goesTo: "Whoever left a voicemail on your texting number.",
    title: "Text back after a voicemail",
    when: "After a caller leaves a voicemail. It carries your booking link. Never at night.",
    channels: ["text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { sms: ["lib/ai-enquiry-ingest.ts"] },
  },
  {
    id: "caller-voice",
    group: "renters",
    goesTo: "Whoever calls your texting number.",
    title: "Answer to a phone call",
    when: "When anyone calls your texting number. A short message says to text instead. With Ring my emergency phone on, the call rings that phone.",
    channels: ["call"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { voice: ["app/api/sms/voice/route.ts", "app/api/sms/voice/after-dial/route.ts", "app/api/sms/voice/screen/route.ts", "app/api/sms/voice/screen/accept/route.ts", "lib/emergency-calls.ts"] },
  },

  // ---- Tenants -------------------------------------------------------------
  {
    id: "tenant-messages",
    group: "tenants",
    goesTo: "The tenants you pick.",
    title: "Your notes to tenants",
    when: "When you send one, or on the date you scheduled it.",
    channels: ["email", "text"],
    textNeedsTexting: true,
    control: { type: "button", where: "Tenants, messages" },
    code: {
      send: ["sendTenantMessageEmail"],
      sms: ["lib/tenant-comms-dispatch.ts"],
      notify: ["app/dashboard/messages/actions.ts"],
    },
  },
  {
    id: "tenant-lease-signature",
    group: "tenants",
    goesTo: "The tenants on that lease.",
    title: "Sign your lease",
    when: "When you send a lease for signing.",
    channels: ["email"],
    control: { type: "button", where: "The rented unit's page, lease" },
    code: { send: ["sendLeaseSignatureRequest"] },
  },
  {
    id: "tenant-repair-reminder-text",
    group: "tenants",
    goesTo: "The tenant who asked for the repair.",
    title: "Repair visit reminder by text",
    when: "The day before and the same day as a confirmed repair visit. The email part is the repair visit reminder below.",
    channels: ["text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { sms: ["app/api/cron/appointment-reminder/route.ts"] },
  },
  {
    id: "tenant-building-visit-notice",
    group: "tenants",
    goesTo: "Every rented unit in the building. Email only where the tenant agreed in writing. You print the rest.",
    includes: "The date and entry window. The unit's expected time. Who lets the technician in.",
    title: "Notice of entry for a building visit",
    when: "When you book, move or cancel a building visit. Also when you add a job 24 hours or more ahead.",
    channels: ["email"],
    control: { type: "button", where: "Repairs, the building-wide job, Schedule the visit" },
    code: { send: ["sendTenantMessageEmail"] },
  },
  {
    id: "tenant-building-visit-heads-up",
    group: "tenants",
    goesTo: "Only the units that asked for a heads-up on their visit link.",
    includes: "How many minutes away the technician is. The unit's place in the order. It is not a notice of entry.",
    title: "Technician on the way",
    when: "On the visit day, when you or the trade press On the way. A unit with no phone to text gets an email.",
    channels: ["text", "email"],
    textNeedsTexting: true,
    control: { type: "button", where: "Repairs, the building-wide job, On the way" },
    code: { sms: ["lib/building-visit-server.ts"], send: ["sendTenantMessageEmail"] },
  },
  {
    id: "tenant-building-visit-followup",
    group: "tenants",
    goesTo: "Units that have not picked their times, or that block the best time.",
    includes: "A link to update their times. Asking is never a yes to entry.",
    title: "Building visit follow-ups",
    when: "Two days after a unit's link goes out with no answer. Once more two days later. Once per offered time a unit blocks.",
    channels: ["email"],
    control: { type: "switch", column: "visit_followup_enabled" },
    code: { send: ["sendTenantMessageEmail"] },
  },
  {
    id: "tenant-building-visit-extra-job",
    group: "tenants",
    goesTo: "Only the units the added job touches. Any email on file.",
    includes: "The extra job and the visit window. It says it is not a notice of entry.",
    title: "Extra job during the visit",
    when: "When you add a job to a booked visit less than 24 hours ahead. They reply yes or no.",
    channels: ["email"],
    control: { type: "button", where: "Repairs, the building-wide job, Add to this visit" },
    code: { send: ["sendTenantMessageEmail"] },
  },
  {
    id: "tenant-repair-text-reply",
    group: "tenants",
    goesTo: "The tenant who texted.",
    includes: "A link to add photos and details.",
    title: "We got your repair request",
    when: "Right after a tenant texts in a repair.",
    channels: ["text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { sms: ["lib/text-in-repairs-server.ts"] },
  },

  // ---- Showing agents, crew and teammates ----------------------------------
  {
    id: "team-invite",
    group: "agents",
    goesTo: "The person you invite.",
    title: "Join the team",
    when: "When you invite someone to your account. A setup invite also lists the two tools to set up.",
    channels: ["email"],
    control: { type: "button", where: "Settings, team" },
    code: { send: ["sendTeamInvite"] },
  },
  {
    id: "viewing-outcome-text",
    group: "agents",
    goesTo: "Whoever showed the unit. That is the showing agent, or else the rental's arrival phone.",
    includes: "The renter's first name, the time and the address. Two links: Came and Didn't come. One tap records it.",
    title: "Did they come?",
    when: "About an hour after a viewing with nothing recorded. Only 9 am to 9 pm, once per viewing.",
    channels: ["text"],
    control: { type: "switch", column: "outcome_text_enabled" },
    textNeedsTexting: true,
    code: { sms: ["app/api/cron/showing-outcome-text/route.ts"] },
  },

  // ---- Trades ---------------------------------------------------------------
  {
    id: "trade-dispatch",
    group: "trades",
    goesTo: "The trade you pick.",
    title: "New job for you",
    when: "When you send a repair job to a trade.",
    channels: ["email"],
    control: { type: "button", where: "Repairs, send to a trade" },
    code: { send: ["sendTradeDispatchInvite"] },
  },
  {
    id: "trade-building-visit",
    group: "trades",
    goesTo: "The trade on the building-wide job.",
    includes: "The window, units in order and who lets them in. Added jobs, building notes and the job link. Never door codes.",
    title: "Visit details to the trade",
    when: "When you book or move a building visit. Again, marked Updated, when you add or remove a job.",
    channels: ["email"],
    control: { type: "button", where: "Repairs, the building-wide job, Schedule the visit" },
    code: { send: ["sendTenantMessageEmail"] },
  },

  // ---- You and your team ----------------------------------------------------
  {
    id: "you-emergency-text",
    group: "you",
    goesTo: "The rental's emergency phone, else your account's.",
    title: "Emergency repair text",
    when: "Right after a tenant reports an emergency, to your emergency phone.",
    channels: ["text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { sms: ["lib/incident-notify-server.ts"] },
  },
  // S861e: phone and computer alerts (web push), turned on per device on My settings.
  {
    id: "you-alert-renter",
    group: "you",
    goesTo: "Each teammate who turned alerts on, on each device they chose.",
    title: "Alert: a renter writes",
    when: "With the new-inquiry and renter-reply emails. Off when that email is off.",
    channels: ["alert"],
    control: { type: "elsewhere", href: "/dashboard/me#alerts", label: "My settings, Phone and computer alerts" },
    code: { push: ["lib/notifications-server.ts"] },
  },
  {
    id: "you-alert-viewing",
    group: "you",
    goesTo: "Each teammate who turned alerts on, on each device they chose.",
    title: "Alert: a viewing is booked or cancelled",
    when: "With the viewing booked, cancelled and agent-cannot-make-it emails. Off when that email is off.",
    channels: ["alert"],
    control: { type: "elsewhere", href: "/dashboard/me#alerts", label: "My settings, Phone and computer alerts" },
    code: { push: ["lib/notifications-server.ts"] },
  },
  {
    id: "you-alert-emergency",
    group: "you",
    goesTo: "Each teammate who turned alerts on, on each device they chose.",
    title: "Alert: emergency repair",
    when: "Right after a tenant reports an emergency, beside the emergency text and email.",
    channels: ["alert"],
    control: { type: "elsewhere", href: "/dashboard/me#alerts", label: "My settings, Phone and computer alerts" },
    code: { push: ["lib/incident-notify-server.ts"] },
  },
  {
    id: "you-alert-standin",
    group: "you",
    goesTo: "Each teammate who turned emergency alerts on, on each device they chose.",
    includes: "What went wrong and your stand-in's name. The job goes only when you press Send.",
    title: "Alert: an urgent repair needs a stand-in",
    when: "Once per offer, 8 am to 9 pm. The trade declined, waited an hour, or offered a later date.",
    channels: ["alert"],
    control: { type: "elsewhere", href: "/dashboard/me#alerts", label: "My settings, Phone and computer alerts" },
    code: { push: ["lib/standin-server.ts"] },
  },
  {
    id: "you-alert-rent-failed",
    group: "you",
    goesTo: "Account owners who turned alerts on, on each device they chose.",
    title: "Alert: a rent payment failed",
    when: "Right after a tenant's rent debit is refused, beside the email.",
    channels: ["alert"],
    control: { type: "elsewhere", href: "/dashboard/me#alerts", label: "My settings, Phone and computer alerts" },
    code: { push: ["lib/rent-failed-notify.ts"] },
  },
  {
    id: "you-incident-report",
    group: "you",
    goesTo: "Your team members who handle repairs.",
    title: "A tenant filed a report",
    when: "Right after a tenant sends a report.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendIncidentReportNotification"] },
  },
  {
    id: "you-site-mail",
    group: "you",
    goesTo: "Account owners and admins.",
    title: "Emails from your rental site accounts",
    when: "When Kijiji, Rentals.ca or Zumper emails your account. Codes and sign-up links go to owners and admins.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendSiteMailCopy"] },
  },
  {
    id: "you-posted-results",
    group: "you",
    goesTo: "Account owners and admins.",
    title: "Where your ads are live",
    when: "Two hours after a rental's first ad goes live, once per vacancy.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["app/api/cron/posted-results-email/route.ts"] },
  },
  {
    id: "you-rental-report",
    group: "you",
    goesTo: "Account owners and admins, plus anyone under Also send to.",
    title: "Monthly report",
    when: "The 1st of each month. One summary for the whole account.",
    includes: "The vacancy rate, units rented, each unit's inquiries and showings. Also income and expenses, and where to spend.",
    channels: ["email"],
    control: { type: "switch", column: "rental_report_enabled" },
    code: { send: ["sendRentalReportEmail"] },
  },
  {
    id: "you-rental-report-each",
    group: "you",
    goesTo: "Account owners and admins, plus anyone under Also send to on the Monthly report.",
    title: "Monthly report for each rental",
    when: "The 1st of each month, one email for each rental that is advertised. Off unless you turn it on: useful when each rental has its own owner. Send now on a rental sends it to you only.",
    includes: "Latest work, next steps, renters by site and cost, for that one rental.",
    channels: ["email"],
    control: { type: "switch", column: "rental_report_per_rental_enabled" },
    code: { send: ["sendRentalReportEmail"] },
  },
  {
    id: "you-checkout-ready",
    group: "you",
    goesTo: "Account owners and admins.",
    title: "A paid ad is ready to pay",
    when: "The moment a paid ad waits at a site's checkout. Once more after 4 hours if unpaid.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["app/api/cron/checkout-ready/route.ts"] },
  },
  {
    id: "you-helper-pay-approval",
    group: "you",
    goesTo: "Account owners, plus teammates the owner chose as approvers.",
    title: "Approve a site fee",
    when: "The moment the helper reaches a site's Pay step. Once per payment. Only when Helper may pay approved site fees is on.",
    includes: "The amount, the site, the rental and each line on the site's page. A button to approve or decline.",
    channels: ["email"],
    control: { type: "elsewhere", href: "/dashboard/settings?tab=distribution#helper-pay", label: "Settings, Helper may pay approved site fees" },
    code: { notify: ["lib/helper-pay-server.ts"] },
  },
  {
    id: "you-alert-helper-pay",
    group: "you",
    goesTo: "Approvers who turned alerts on, on each device they chose.",
    title: "Alert: approve a site fee",
    when: "With the approval email, at any hour.",
    channels: ["alert"],
    control: { type: "elsewhere", href: "/dashboard/settings?tab=distribution#helper-pay", label: "Settings, Helper may pay approved site fees" },
    code: { push: ["lib/helper-pay-server.ts"] },
  },
  {
    id: "you-helper-pay-text",
    group: "you",
    goesTo: "Your alert mobile.",
    title: "Text: approve a site fee",
    when: "With the approval email, at any hour. Tick Don't text me between 9 pm and 8 am to hold it overnight. \"Vacantless: approve $33.84 for the Kijiji ad on Unit 3?\" and a link. You approve on that page after sign-in, never by replying.",
    channels: ["text"],
    textNeedsTexting: true,
    control: { type: "elsewhere", href: "/dashboard/settings?tab=distribution#helper-pay", label: "Settings, Helper may pay approved site fees" },
    code: { sms: ["lib/helper-pay-server.ts"] },
  },
  {
    id: "you-rent-failed",
    group: "you",
    goesTo: "Account owners and admins.",
    title: "A rent payment did not go through",
    when: "When a tenant's monthly bank debit fails. Stripe tells us right away. Rotessa is checked three times a day.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["lib/rent-failed-notify.ts"] },
  },
  {
    id: "you-signin-lost",
    group: "you",
    goesTo: "Account owners and admins.",
    title: "A rental site signed you out",
    when: "When a rental site signs out the robot and an ad is waiting there. One email names every site that needs you. A text too on Growth with your mobile saved.",
    channels: ["email", "text"],
    textNeedsTexting: true,
    control: { type: "always" },
    code: { notify: ["app/api/cron/signin-lost/route.ts"], sms: ["app/api/cron/signin-lost/route.ts"] },
  },
  {
    id: "you-marketplace-phone",
    group: "you",
    goesTo: "You, the person who pressed it.",
    title: "Your Marketplace ad, for your phone",
    when: "When you press Email it to me on a rental's Marketplace kit.",
    channels: ["email"],
    control: { type: "button", where: "Rental page, Marketplace kit" },
    code: { notify: ["app/dashboard/properties/[id]/marketplace-actions.ts"] },
  },
  {
    id: "you-sites-computer",
    group: "you",
    goesTo: "You, the person who pressed it.",
    title: "Finish this on your computer",
    when: "When you send a site step to your computer.",
    channels: ["email"],
    control: { type: "button", where: "Rental sites" },
    code: { notify: ["app/dashboard/sites/actions.ts"] },
  },
  {
    id: "you-sender-confirm",
    group: "you",
    goesTo: "The address you added.",
    title: "Confirm a forwarding address",
    when: "When you add an address that forwards renter emails to Vacantless.",
    channels: ["email"],
    control: { type: "button", where: "Renter emails" },
    code: { send: ["sendSenderConfirmation"] },
  },
  {
    id: "you-test-email",
    group: "you",
    goesTo: "You, the person who pressed it.",
    title: "Test email",
    when: "When you press Send a test email.",
    channels: ["email"],
    control: { type: "button", where: "Settings, emails" },
    code: { send: ["sendTestEmail"] },
  },

  // ---- Your Vacantless account ----------------------------------------------
  {
    id: "account-welcome",
    group: "account",
    goesTo: "The person who signed up.",
    title: "Welcome, and one step to your first booking or to collecting rent",
    when: "At sign-up. Then once the next day, if setup is not done. Signed up to collect rent: the rent version.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["lib/onboarding-email-send.ts"] },
  },
  {
    // S878d: people who asked for their dates on a free form page, before any account.
    id: "tool-followups",
    group: "account",
    goesTo: "People who asked for their dates on a free form page.",
    title: "Dates and reminders from the free form pages",
    when: "Right away, then once on the reminder day. Tips only if they ticked the box: three, over two weeks.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendToolFollowupEmail"] },
  },
  {
    id: "you-missed-emergency-call",
    group: "you",
    goesTo: "Each phone that rang, and the account's owners and admins by email.",
    title: "Missed call on your texting number",
    when: "When nobody takes a call that rang your emergency phones.",
    includes: "Who called, with the tenant's name and rental when we know them.",
    channels: ["text", "email"],
    textNeedsTexting: true,
    control: { type: "elsewhere", href: "/dashboard/maintenance#reports", label: "Repairs, Emergency alerts" },
    code: { sms: ["lib/emergency-calls-server.ts"], notify: ["lib/emergency-calls-server.ts"] },
  },
  {
    id: "account-partner-on",
    group: "account",
    goesTo: "The sales partner, and Noam at noam@vacantless.com.",
    title: "You are a Vacantless sales partner",
    when: "Once, when a sales partner passes the partner course and signs the partner agreement.",
    includes: "The partner's copy of the signed agreement.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["lib/partner-course-server.ts"] },
  },
  {
    id: "account-texting-on",
    group: "account",
    goesTo: "Account owners and admins.",
    title: "Your texting number is on",
    when: "Once, when your texting number is ready.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["lib/texting-numbers-server.ts"] },
  },
  {
    id: "account-founding",
    group: "account",
    goesTo: "The billing email on your account.",
    title: "Your founding free time ends soon",
    when: "A few days before a founding free period ends.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["app/api/cron/founding-trial/route.ts"] },
  },
  {
    id: "account-tips",
    group: "account",
    goesTo: "Account owners.",
    title: "Tips for landlords with tenants",
    when: "Off for every account today. When on, one tip at a time for Free accounts with tenants.",
    channels: ["email"],
    control: { type: "always" },
    code: { send: ["sendLandlordRentConfirmEmail"], notify: ["app/api/cron/landlord-campaign/route.ts"] },
  },
  {
    id: "account-signin",
    group: "account",
    goesTo: "The person signing in.",
    title: "Sign-in emails",
    when: "When you sign up, reset a password or ask for a sign-in link.",
    channels: ["email"],
    control: { type: "always" },
    code: {},
  },

  // ---- Sent to Vacantless staff ---------------------------------------------
  {
    id: "staff-requests",
    group: "vacantless",
    goesTo: "Vacantless staff.",
    title: "Your requests to us",
    when: "When you ask us for an alias or brokerage help. Also when you close your account.",
    channels: ["email"],
    control: { type: "always" },
    code: { notify: ["app/dashboard/settings/actions.ts", "app/dashboard/properties/[id]/brokerage-actions.ts"] },
  },
  {
    id: "staff-checks",
    group: "vacantless",
    goesTo: "Vacantless staff.",
    title: "Our daily checks",
    when: "Each morning. Also when a background job or texting fails, or the home computer goes quiet.",
    channels: ["email"],
    control: { type: "always" },
    code: {
      notify: [
        "app/api/cron/health-digest/route.ts",
        "app/api/cron/new-account-watch/route.ts",
        "app/api/cron/sweep-all/route.ts",
        "lib/runner-quiet-server.ts",
      ],
    },
  },

  // ---- Sent by other services ------------------------------------------------
  {
    id: "others-payments",
    group: "others",
    goesTo: "Your tenants and you.",
    title: "Rent and billing receipts",
    when: "Stripe and Rotessa email your tenants and you about payments.",
    channels: ["email"],
    control: { type: "always" },
    code: {},
  },
  {
    id: "others-sites",
    group: "others",
    goesTo: "You.",
    title: "Rental sites and Buildium",
    when: "Kijiji, Rentals.ca, Zumper, Facebook and Buildium send their own emails.",
    channels: ["email"],
    control: { type: "always" },
    code: {},
  },
];

/** Notification events sent to agents or crew, shown in that group, not "You". */
export const AGENT_EVENT_KEYS = new Set<string>([
  "leasing.showing_assigned",
  "leasing.marketplace_kit",
  "leasing.showing_rescheduled",
  "leasing.showing_unconfirmed_nudge",
  "leasing.crew_progress_reminder",
]);

/** Notification events drafted for you to review; they never send by themselves. */
export function isDraftOnlyEvent(key: string): boolean {
  return key.startsWith("leasing.seasonal_") || key === "leasing.rent_increase_tenant_notice";
}

export function eventGroup(e: { key: string; audience: "operator" | "tenant" | "trade" }): MessageGroup {
  if (AGENT_EVENT_KEYS.has(e.key)) return "agents";
  if (e.audience === "tenant") return "tenants";
  if (e.audience === "trade") return "trades";
  return "you";
}

export function channelLabel(channels: MessageChannel[]): string {
  const words = channels.map((c) =>
    c === "email" ? "Email" : c === "text" ? "Text" : c === "call" ? "Call" : "Phone or computer alert",
  );
  return words.join(" and ");
}

/** The ids are unique and every message names its group. Pure; used by the test. */
export function catalogProblems(list: CatalogMessage[] = CATALOG_MESSAGES): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const groups = new Set(MESSAGE_GROUPS.map((g) => g.group));
  for (const m of list) {
    if (seen.has(m.id)) out.push(`duplicate id ${m.id}`);
    seen.add(m.id);
    if (!groups.has(m.group)) out.push(`${m.id}: unknown group`);
    if (!m.when.trim() || !m.title.trim()) out.push(`${m.id}: empty title or when`);
    if (m.channels.length === 0) out.push(`${m.id}: no way to send`);
    if (!m.goesTo.trim()) out.push(`${m.id}: no recipient`);
  }
  return out;
}

/** Events that stay off until the account turns them on (no row means off). */
/**
 * S882c round 4: this list was traced against every event's send path, not
 * assumed. Each key below is sent only when its settings row says enabled
 * true (the sender asks isDripEnqueueEnabled, or fixCheckEmailOn). With no row
 * NOTHING is sent, so the pages must show it off. Every other event is sent
 * with no row (sendOrgNotification, isEventEnabled), except drafts
 * (approve_to_send), which eventIsOn handles by their send mode.
 * This changes what is SHOWN only. No sender reads this list.
 * scripts/test-s882c-event-defaults.ts pins every event to its kind and its
 * send path, so a new event cannot be added without saying which it is.
 */
export const OPT_IN_EVENT_KEYS = new Set<string>([
  "leasing.listing_health", // cron/leasing-snapshot
  // S882c: the tenant's "Is it fixed?" email. Off until the owner turns it on.
  "dispatch.fix_check.tenant", // maintenance/actions completeDispatch
  "leasing.showing_unconfirmed_nudge", // cron/showing-confirmation-nudge
  // The landlord tier of the compliance calendar (cron/compliance-calendar).
  "leasing.landlord_furnace_service",
  "leasing.landlord_fire_safety",
  "leasing.landlord_vacant_home_tax_60d",
  "leasing.landlord_vacant_home_tax_30d",
  "leasing.landlord_vacant_home_tax_open",
  "leasing.landlord_winter_water_shutoff",
  // Asset and tenancy reminders, each "ship dark" in its own sweep.
  "leasing.landlord_detector_eol", // cron/detector-eol
  "leasing.landlord_equipment_eol", // cron/equipment-eol
  "leasing.landlord_smart_lock_battery", // lib/smart-lock-battery-sweep
  "leasing.landlord_appliance_warranty", // cron/appliance-care
  "leasing.landlord_appliance_consumable", // cron/appliance-care
  "leasing.landlord_insurance_lapse", // cron/tenancy-insurance
  "leasing.landlord_violation_followup", // cron/violation-followup
  "leasing.landlord_inspection_due", // cron/inspection-reminder
  // S882d: late rent. Off until the account turns it on (lib/late-rent-server lateRentMessageOn).
  "leasing.landlord_rent_late",
]);

/** What happens to an event with no settings row: it is sent, or nothing goes. */
export function eventNoRowBehaviour(e: { key: string; sendMode?: string }): "sends" | "off" {
  return eventIsOn(e, null) ? "sends" : "off";
}

/**
 * Is this notification event on for the account? Same rules as the senders:
 * most events are on with no row; drafts (approve_to_send) and listing health
 * are on only with an explicit row (lib/notifications isDripEnqueueEnabled).
 */
export function eventIsOn(
  e: { key: string; sendMode?: string },
  row: { enabled: boolean } | null | undefined,
): boolean {
  if (OPT_IN_EVENT_KEYS.has(e.key) || e.sendMode === "approve_to_send") return row?.enabled === true;
  return row ? row.enabled : true;
}

/**
 * S882c: an event whose sender is not running yet. Its row must not read "On"
 * while nothing can send it. Returns the plain line to show, or null. Late
 * rent: its sweep is registered only after the owner's go
 * (LATE_RENT_SWEEP_REGISTERED in lib/late-rent.ts, a pure file).
 */
export function eventNotStartedNote(key: string, lateRentRegistered: boolean = LATE_RENT_SWEEP_REGISTERED): string | null {
  if (key === LATE_RENT_EVENT_KEY && !lateRentRegistered) return "Begins once late-rent checks are switched on.";
  return null;
}

/** S824f: who gets a notification event, by its audience. */
export function eventGoesTo(e: { key: string; audience: "operator" | "tenant" | "trade" }): string {
  if (AGENT_EVENT_KEYS.has(e.key)) {
    return e.key === "leasing.crew_progress_reminder" ? "The crew member asked about the unit." : "The assigned showing agent.";
  }
  if (e.audience === "tenant") return "The tenant, plus anyone you add on its card.";
  if (e.audience === "trade") return "The trade on the job, plus anyone you add.";
  return "Your team, or the addresses on its card.";
}

/** S824f: what an event carries, where it matters. */
export const EVENT_INCLUDES: Record<string, string> = {
  "leasing.showing_assigned": "A link to their viewings page with your access instructions.",
  "leasing.showing_rescheduled": "The new time and a link to their viewings page.",
};

/** S824j: alerts that take extra addresses on Every message we send (migration 0317). */
export const EXTRA_RECIPIENT_MESSAGE_IDS = [
  "you-posted-results",
  "you-signin-lost",
  "you-site-mail",
  "you-incident-report",
  "you-rental-report",
] as const;
export type ExtraRecipientMessageId = (typeof EXTRA_RECIPIENT_MESSAGE_IDS)[number];

/** S824j: rows whose phone number is set on another page. */
export const PHONE_LINKS: Record<string, { href: string; label: string }> = {
  "renter-booking-confirmation": { href: "/dashboard/settings?tab=comms", label: "Change the arrival phone" },
  "renter-viewing-reminders": { href: "/dashboard/settings?tab=comms", label: "Change the arrival phone" },
  "you-emergency-text": { href: "/dashboard/maintenance", label: "Change the emergency phone" },
};
