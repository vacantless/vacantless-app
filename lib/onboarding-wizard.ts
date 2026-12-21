import { HELPER_FILL_SITES, KIJIJI_FILL_ON_STORE } from "./posting-copy";
export type OnboardingWizardStepKey =
  | "property"
  | "viewing_times"
  | "connect_sites"
  | "renter_emails"
  | "get_online"
  | "see_it_work"
  | "phone_replies"
  | "tenancy"
  | "rent_rail"
  // S881q: the path for a landlord who already has a tenant.
  | "tf_tenancy"
  | "tf_dates"
  | "tf_rent"
  | "tf_tenant_page"
  | "tf_vacancy";

export type OnboardingWizardStepStatus = "complete" | "current" | "todo";

export type OnboardingWizardStep = {
  key: OnboardingWizardStepKey;
  label: string;
  description: string;
  href: string;
  cta: string;
  status: OnboardingWizardStepStatus;
  optional?: boolean;
  canMarkHandled?: boolean;
  /** S830d: a second, plain button (e.g. "Have someone set it up for me"). */
  helpHref?: string;
  helpCta?: string;
  /**
   * S821b: "start" is the short path to a first ad (rental, viewing times,
   * one site, Set Live). "later" is everything a new landlord can leave until
   * a renter has written. Nine steps at once read as too much.
   */
  group: OnboardingWizardStepGroup;
};

export type OnboardingWizardStepGroup = "start" | "later";

export type OnboardingWizardState = {
  steps: OnboardingWizardStep[];
  /** S821b: the "Start here" steps only. */
  startDoneCount: number;
  startTotalCount: number;
  startComplete: boolean;
  completedCount: number;
  totalCount: number;
  nextIncompleteStep: OnboardingWizardStep | null;
  isComplete: boolean;
  isDismissed: boolean;
  shouldShowCard: boolean;
  /** S881q: what the short path gets you, for "2 of 3 ..." under the bar. */
  startGoal: string;
};

export type OnboardingWizardInput = {
  hasProperty: boolean;
  /**
   * At least one listing_posts row is `live` for this org: an ad exists on a
   * rental site. Object status, never a self-report (S691, the first-time
   * walk: the checklist had no "advertise it" step at all).
   */
  hasLiveListing: boolean;
  hasTenancy: boolean;
  /** DISTRIBUTION_WIZARD_ENABLED: the step links to the wizard when on, the Rentals list when dark (never a broken link). */
  wizardEnabled: boolean;
  /**
   * S734 (review item 1): the rental to post, when the org has one. The
   * "Post my rental" step then opens that rental's sites view, where the
   * free sites and the one-click Facebook Page post are, instead of the
   * "Sign in to your rental sites" page that led with three locked tiles.
   */
  postRentalPropertyId?: string | null;
  railStepDoneAt: string | null;
  dismissedAt: string | null;
  /** S700: false drops the post-lease steps (tenancy, rent collection). Default true. */
  postLeaseEnabled?: boolean;
  /**
   * S702: the org has at least one weekly viewing window or custom date. When
   * the caller passes it, a "Set your viewing times" step sits between adding
   * the rental and posting it (a stranger could go live with nothing bookable).
   * Omitted = the step is not shown (back-compat for callers that do not query it).
   */
  hasViewingTimes?: boolean;
  /**
   * S881q: pass this for an account that starts from a tenant
   * (startsFromTenant). The checklist is then tenant, dates, rent, with the
   * leasing steps folded into one "when a unit comes vacant" line.
   */
  tenantFirst?: TenantFirstFacts | null;
  /** ADD_PROPERTY_V2_ENABLED: "Add rental" opens the add page; the old #add-rental anchor is not rendered then (dress rehearsal F14). */
  addPropertyV2Enabled?: boolean;
  /**
   * S760: the org has connected at least one rental site (Facebook Page
   * linked, or a robot site signed in; lib/sites-setup orgHasConnectedSite).
   * When the caller passes it, a "Connect your rental sites" step sits before
   * "Set it live", so a stranger connects once and every later rental posts on
   * Set Live. Omitted = the step is not shown (back-compat).
   */
  hasConnectedSite?: boolean;
  /**
   * S806 (REVIEW-S805 finding 7): a renter email from Kijiji, Rentals.ca or
   * Zumper has reached Vacantless at least once (lib/renter-emails). When the
   * caller passes it (accounts that post to those sites), a "Get renter emails
   * here" step follows "Connect your rental sites". Omitted = not shown.
   */
  hasRenterEmails?: boolean;
  /**
   * S770 (REVIEW-S770 section 3 item 4): the org has at least one renter.
   * When the caller passes it, a "See it work" step follows Set Live: open the
   * rental page, send yourself an inquiry, watch the reply and the viewing
   * land on Today. Omitted = the step is not shown (back-compat).
   */
  hasLead?: boolean;
  /** The live rental's public page for that step (/r/<id>); null before Set Live. */
  liveRentalId?: string | null;
  /**
   * S817d: a renter was saved from the phone, by the Send to Vacantless
   * Shortcut or by Quick replies' Copy (lib/reply-kit-server
   * hasPhoneReplyRenter). When the caller passes it, an "Answer renters from
   * your phone" step follows "See it work". Omitted = not shown.
   */
  hasPhoneReplies?: boolean;
};

type StepDef = Omit<OnboardingWizardStep, "status">;

/**
 * S881q: is this an account that starts from a tenant, not from an empty unit?
 * Either it signed up to track rent, or it has a lease and has never
 * advertised or heard from a renter. Pure.
 */
export function startsFromTenant(p: { rentIntent: boolean; hasTenancy: boolean; hasLiveListing: boolean; hasLead: boolean }): boolean {
  return p.rentIntent || (p.hasTenancy && !p.hasLiveListing && !p.hasLead);
}

export type TenantFirstFacts = {
  /** Every active lease has a rent, a start date and, if over a year old, a last increase date. */
  datesComplete: boolean;
  /** Rent can record itself: a confirmed e-Transfer mailbox, or a lease on bank debit. */
  rentAuto: boolean;
  /** A tenant page exists for at least one lease. */
  tenantPage: boolean;
  firstTenancyId: string | null;
};

function tenantFirstDefs(f: TenantFirstFacts): StepDef[] {
  return [
    {
      key: "tf_tenancy",
      group: "start",
      label: "Add your tenant and the rent",
      description:
        "Paste your rent roll, or add one lease by hand: the unit, the tenant, the rent and the move-in date. That is enough for everything below.",
      href: "/dashboard/properties/import",
      cta: "Paste my rent roll",
      helpHref: "/dashboard/tenancies/new",
      helpCta: "Add one lease by hand",
    },
    {
      key: "tf_dates",
      group: "start",
      label: "Check your dates",
      description:
        "See when rent can next go up, when to serve the N1, and when deposit interest is due. Fill in anything the page asks for, like the last increase date.",
      href: "/dashboard/dates",
      cta: "Open Dates",
    },
    {
      key: "tf_rent",
      group: "start",
      label: "Have rent mark itself paid",
      description:
        "Get your private address and forward your bank's e-Transfer deposit emails to it. When the sender is your tenant, the month shows as paid on Who paid.",
      href: "/dashboard/captures",
      cta: "Set it up",
      helpHref: "/dashboard/rent/who-paid",
      helpCta: "See Who paid",
    },
    {
      key: "tf_tenant_page",
      group: "later",
      label: "Give your tenant their page",
      description:
        "One link for your tenant: who to call in an emergency, how to ask for a repair, their rent and their receipts. Make it on the lease and send it.",
      href: f.firstTenancyId ? `/dashboard/tenancies/${encodeURIComponent(f.firstTenancyId)}#tenant-page` : "/dashboard/tenancies",
      cta: "Open the lease",
      optional: true,
    },
    {
      key: "tf_vacancy",
      group: "later",
      label: "When a unit comes vacant",
      description:
        "Add it as a rental and Vacantless answers renters, books viewings and helps you post the ad. Nothing to do until then.",
      href: "/dashboard/properties",
      cta: "Open Rentals",
      optional: true,
    },
  ];
}

const STEP_DEFS: StepDef[] = [
  {
    key: "property",
    group: "start",
    label: "Add your first rental",
    description:
      "Start with the address, rent, beds and baths. You can add photos and the rest later.",
    href: "/dashboard/properties#add-rental",
    cta: "Add rental",
    // S881q: a landlord who already has a tenant starts there instead.
    helpHref: "/dashboard/properties/import",
    helpCta: "I already have a tenant",
  },
  {
    key: "viewing_times",
    group: "start",
    label: "Set your viewing times",
    description:
      "Pick the hours renters can book a viewing. Without them, renters can only send their details and wait for you to reach out.",
    href: "/dashboard/availability",
    cta: "Set viewing times",
  },
  {
    key: "connect_sites",
    group: "start",
    label: "Connect your rental sites",
    description:
      // S872: the old line promised Set Live would post to every connected site,
      // robot-era copy; accounts made from Dec 7 2026 post their own ads (S868j). The
      // helper's sites come from lib/posting-copy so this never runs ahead of
      // the Web Store.
      `One site is enough to start. You can add the others later. Connect your Facebook Page and we post each rental there for you. Add the free helper to Chrome and it fills the ${HELPER_FILL_SITES} ${KIJIJI_FILL_ON_STORE ? "forms" : "form"} for you. For the other sites you get a ready ad to copy. You press Post. If a site signs you out, we tell you.`,
    href: "/dashboard/sites?from=getting-started",
    cta: "Connect sites",
  },
  {
    key: "renter_emails",
    group: "start",
    label: "Get renter emails here",
    description:
      "Kijiji and Zumper email you when a renter writes. Send those emails to your Vacantless address once. Each renter then lands on Today and gets your booking link. Done when the first one comes in.",
    href: "/dashboard/sites?from=getting-started#renter-emails",
    cta: "Set it up",
  },
  {
    key: "get_online",
    group: "start",
    label: "Set your rental live",
    description:
      "Press Set Live on your rental. Then post it: the helper fills the form or you copy the ready kit, and you press Post. Done when one ad is live.",
    href: "/dashboard/properties",
    cta: "Post my rental",
  },
  {
    key: "see_it_work",
    group: "later",
    label: "See it work",
    description:
      "Open your rental page and send yourself an inquiry. The reply with your booking link arrives in seconds. The renter lands on Today. Done when your first renter is in the list.",
    href: "/dashboard/properties",
    cta: "Open my rental page",
  },
  {
    key: "phone_replies",
    group: "later",
    // S830d (PLAN-S829 item 2b): one step for both tools, and a way to have a
    // family member or friend do it. Noam found the phone setup hard himself.
    label: "Set up your phone and computer",
    description:
      "On your phone: open Quick replies, tap Show a code for my phone and scan it. It works on iPhone or Android. Then share a chat screenshot to save the renter and copy your reply. On your computer: add the Vacantless helper to Chrome. It fills your Facebook ads for you. It works in Chrome on a computer, not on a phone. Done when your first renter is saved from your phone.",
    href: "/dashboard/replies?from=getting-started#send-shortcut",
    cta: "Set up my phone",
    helpHref: "/dashboard/settings?tab=team&helpsetup=1#add-teammate",
    helpCta: "Have someone set it up for me",
  },
  {
    key: "tenancy",
    group: "later",
    label: "Add a tenancy and tenant",
    description:
      "After you find a tenant: record the lease and the primary tenant when you are ready to collect rent or track tenant messages.",
    href: "/dashboard/tenancies/new",
    cta: "Add tenancy",
    optional: true,
  },
  {
    key: "rent_rail",
    group: "later",
    label: "Set up rent collection",
    description:
      "After you find a tenant: connect Stripe or Rotessa in Banking, or mark this handled if you will collect rent another way for now.",
    href: "/dashboard/settings?tab=banking#stripe-rent",
    cta: "Open banking setup",
    optional: true,
    canMarkHandled: true,
  },
];

export function computeOnboardingState(
  input: OnboardingWizardInput,
): OnboardingWizardState {
  const tf = input.tenantFirst ?? null;
  const done: Record<OnboardingWizardStepKey, boolean> = {
    tf_tenancy: input.hasTenancy,
    tf_dates: input.hasTenancy && tf?.datesComplete === true,
    tf_rent: tf?.rentAuto === true,
    tf_tenant_page: tf?.tenantPage === true,
    tf_vacancy: input.hasLiveListing || input.hasLead === true,
    property: input.hasProperty,
    viewing_times: input.hasViewingTimes === true,
    connect_sites: input.hasConnectedSite === true || input.hasLiveListing || input.hasTenancy,
    renter_emails: input.hasRenterEmails === true || input.hasTenancy,
    // A tenanted unit has nothing to advertise; do not resurrect the checklist
    // for every org that finished the old three steps (reviewer S691 #3).
    get_online: input.hasLiveListing || input.hasTenancy,
    see_it_work: input.hasLead === true || input.hasTenancy,
    phone_replies: input.hasPhoneReplies === true || input.hasTenancy,
    tenancy: input.hasTenancy,
    rent_rail: Boolean(input.railStepDoneAt),
  };

  let currentAssigned = false;
  const defs = (tf ? tenantFirstDefs(tf) : STEP_DEFS).filter((def) => {
    if (def.key === "viewing_times" && input.hasViewingTimes === undefined) return false;
    if (def.key === "connect_sites" && input.hasConnectedSite === undefined) return false;
    if (def.key === "renter_emails" && input.hasRenterEmails === undefined) return false;
    if (def.key === "see_it_work" && input.hasLead === undefined) return false;
    if (def.key === "phone_replies" && input.hasPhoneReplies === undefined) return false;
    if (input.postLeaseEnabled === false && (def.key === "tenancy" || def.key === "rent_rail")) {
      return false;
    }
    return true;
  });
  const steps = defs.map((def) => {
    let status: OnboardingWizardStepStatus;
    if (done[def.key]) {
      status = "complete";
    } else if (!currentAssigned) {
      status = "current";
      currentAssigned = true;
    } else {
      status = "todo";
    }
    if (def.key === "property" && input.addPropertyV2Enabled) {
      return { ...def, href: "/dashboard/properties/new", status };
    }
    if (def.key === "get_online" && input.postRentalPropertyId) {
      return {
        ...def,
        href: `/dashboard/properties/${encodeURIComponent(input.postRentalPropertyId)}?tab=distribute#distribute-header`,
        status,
      };
    }
    if (def.key === "see_it_work" && input.liveRentalId) {
      return { ...def, href: `/r/${encodeURIComponent(input.liveRentalId)}`, status };
    }
    if (def.key === "get_online" && input.wizardEnabled) {
      return { ...def, href: "/dashboard/sites", status };
    }
    return { ...def, status };
  });

  const completedCount = steps.filter((step) => step.status === "complete").length;
  const isComplete = completedCount === steps.length;
  const isDismissed = Boolean(input.dismissedAt);

  const startSteps = steps.filter((step) => step.group === "start");
  const startDoneCount = startSteps.filter((step) => step.status === "complete").length;

  return {
    steps,
    startDoneCount,
    startTotalCount: startSteps.length,
    startComplete: startDoneCount === startSteps.length,
    completedCount,
    totalCount: steps.length,
    nextIncompleteStep: steps.find((step) => step.status === "current") ?? null,
    isComplete,
    isDismissed,
    // The "vacant unit" line is a pointer, not a job: it never keeps the card up.
    shouldShowCard: !isDismissed && !isComplete && !(tf != null && steps.every((s) => s.status === "complete" || s.key === "tf_vacancy")),
    startGoal: tf ? "to have rent and dates look after themselves" : "to get your first ad up",
  };
}
