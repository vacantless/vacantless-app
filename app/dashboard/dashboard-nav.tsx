"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { setSelectedOrg } from "./org-actions";
import { pathAfterSwitch } from "@/lib/own-account";
import { Icons } from "@/components/icons";
import { badgeText, countSpoken, NO_COUNTS, titleWithCount, tabTotal, type NavCounts } from "@/lib/nav-counts";
import { ALL_NAV_AREAS, navHrefHidden, type NavAreas } from "@/lib/nav-areas";

// S858a (REVIEW-S857 quick win 2): numbers on the menu. Asked after the page
// shows, again on each page change at most every 20 seconds, and when the tab
// comes back into view. No page waits on them (lib/nav-counts.ts).
const COUNTS_MIN_GAP_MS = 20_000;

function useNavCounts(pathname: string): NavCounts {
  const [counts, setCounts] = useState<NavCounts>(NO_COUNTS);
  const lastAt = useRef(0);
  const load = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastAt.current < COUNTS_MIN_GAP_MS) return;
    lastAt.current = now;
    try {
      const res = await fetch("/api/nav-counts", { cache: "no-store" });
      if (!res.ok) return;
      const j = (await res.json()) as Partial<NavCounts>;
      setCounts({
        renters: Number(j.renters) || 0,
        viewings: Number(j.viewings) || 0,
        repairs: Number(j.repairs) || 0,
        urgentRepairs: Number(j.urgentRepairs) || 0,
      });
    } catch {
      /* no numbers this time; the menu works the same */
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the menu counts after each page change
    void load();
  }, [pathname, load]);
  useEffect(() => {
    function onShow() {
      if (document.visibilityState === "visible") void load();
    }
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [load]);
  return counts;
}

/** Keeps "(3) " at the front of the tab title, even after a page sets its own. */
function useTitleCount(total: number) {
  useEffect(() => {
    const apply = () => {
      const next = titleWithCount(document.title, total);
      if (next !== document.title) document.title = next;
    };
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      obs.disconnect();
      const clean = titleWithCount(document.title, 0);
      if (clean !== document.title) document.title = clean;
    };
  }, [total]);
}

type CountKind = "renters" | "viewings" | "repairs";
const COUNT_KIND: Record<string, CountKind> = {
  "/dashboard/leads": "renters",
  "/dashboard/showings": "viewings",
  "/dashboard/maintenance": "repairs",
};

function countFor(href: string, c: NavCounts): { n: number; urgent: boolean; spoken: string } {
  const kind = COUNT_KIND[href];
  if (!kind) return { n: 0, urgent: false, spoken: "" };
  return {
    n: c[kind],
    urgent: kind === "repairs" && c.urgentRepairs > 0,
    spoken: countSpoken(kind, c[kind], c.urgentRepairs),
  };
}

/** The small number beside a menu word. Red only for an urgent repair. */
function CountBadge({ n, urgent, spoken, variant }: { n: number; urgent: boolean; spoken: string; variant: "bar" | "phone" | "sheet" }) {
  const text = badgeText(n);
  if (!text) return null;
  const tone = urgent
    ? "bg-red-600 text-white"
    : variant === "bar"
      ? "bg-white text-gray-900"
      : "bg-brand text-white";
  const place =
    variant === "phone"
      ? "absolute -right-2.5 -top-1.5 min-w-[1.125rem] px-1 text-[10px] leading-[1.125rem] ring-2 ring-white"
      : "ml-1.5 min-w-[1.25rem] px-1.5 text-[11px] leading-5";
  return (
    <>
      <span aria-hidden className={`inline-block rounded-full text-center font-bold tabular-nums ${tone} ${place}`}>
        {text}
      </span>
      <span className="sr-only">, {spoken}</span>
    </>
  );
}

// ============================================================================
// Dashboard navigation - IA v2 (S427).
//
// The primary bar is now SACRED: daily landlord work only. Account/utility
// items moved out of the old "More ▾" dropdown (which mixed core work beside
// account settings) into a right-side ORG MENU keyed to the org name.
//
//   PRIMARY:  Today · Rentals · Renters · Viewings · Rental sites · then
//             Tenants · Repairs · Money for an account that uses them (S868b)
//   MORE ▾ :  Quick replies · Messages & reminders · Phone book · Unit progress
//             · Company settings · Your plan · My settings
//
// "Rental sites" is the guided distribution/site-coverage front door, visible
// behind More when DISTRIBUTION_WIZARD_ENABLED is set. Per S606, daily posting
// still starts contextually from a rental row/detail, while site/account setup
// stays out of the daily nav peer set.
//
// Renters, Viewings and Money are hub landings that tab across routes
// (via `match` prefixes, so a hub item stays lit while you're on a child route).
//   • Renters  → Inquiries / Pre-screening / Reports
//   • Viewings → Showings / Set viewing times (availability) / Showing agents
//   • Money    → Rent (+ statement / rent-roll) / Expenses
//
// Money is ALWAYS visible now (S427): Expenses and Reports are useful without
// active rent collection, so the money surface never disappears - the Money hub
// itself shows a locked/empty Rent card when no rail is connected. Maintenance
// is a recurring landlord job, so it is a first-class primary tab, not a utility.
// ============================================================================

type NavItem = {
  href: string;
  label: string;
  /** Extra path prefixes that should also light up this item (hub children). */
  match?: string[];
};

const PRIMARY: NavItem[] = [
  { href: "/dashboard", label: "Today" },
  { href: "/dashboard/properties", label: "Rentals" },
  {
    // S710 audit: "Renters" opens the renter list itself, not a hub of tiles.
    href: "/dashboard/leads",
    label: "Renters",
    // Renter inquiries + the leasing FUNNEL report (inquiries/viewings/
    // channels/lease-timing). Showings/viewing-times light Viewings, not this.
    match: ["/dashboard/leasing", "/dashboard/reports"],
  },
  {
    href: "/dashboard/showings",
    label: "Viewings",
    // One "who is coming" home: the showings list plus set-viewing-times
    // (availability) and showing agents.
    match: ["/dashboard/availability", "/dashboard/showing-agents"],
  },
  // S759: once the account has a tenancy, Tenants is daily work, so it sits in
  // the bar (and leaves the More menu). Before that it stays under More.
  {
    href: "/dashboard/tenants",
    label: "Tenants",
    match: ["/dashboard/tenancies", "/dashboard/people", "/dashboard/messages"],
  },
  { href: "/dashboard/maintenance", label: "Repairs" },
  {
    href: "/dashboard/money",
    label: "Money",
    // /dashboard/rent covers its children (statement, rent-roll) via startsWith.
    match: ["/dashboard/rent", "/dashboard/expenses"],
  },
];

// Org / account menu (behind the org pill on desktop; inline on mobile). These
// are NOT daily work - they configure or step outside the operating surface.
// S868b: renter tools first (the menu has no submenus, so they sit together
// right under the daily work), then Unit progress, then settings. The old
// "Tenants & leases" entry was a second link to Tenants and is gone; Tenants
// is in the bar for an account that uses it (lib/nav-areas.ts).
const RENTER_TOOLS: NavItem[] = [
  // S750: the phone reply kit, first so it is one tap from the menu on a phone.
  { href: "/dashboard/replies", label: "Quick replies" },
  { href: "/dashboard/automations", label: "Messages & reminders" },
  // S816b: every number in the account, one tap to call, text or copy.
  { href: "/dashboard/numbers", label: "Phone book" },
];
const ACCOUNT: NavItem[] = [
  ...RENTER_TOOLS,
  // S788b: crew links and where each unit is at.
  { href: "/dashboard/crew", label: "Unit progress" },
  { href: "/dashboard/settings", label: "Company settings" },
  { href: "/dashboard/billing", label: "Your plan" },
  { href: "/dashboard/me", label: "My settings" },
];

// S700: the post-lease surfaces a leasing-only customer does not see.
// S868b: each one shows only for an account that uses it (lib/nav-areas.ts:
// a tenancy, data in the area, or a feature flag). The pages stay open by URL.
const POST_LEASE_HREFS = new Set([
  "/dashboard/tenants",
  "/dashboard/maintenance",
  "/dashboard/money",
]);

// Referral surface (Slice 2). Ships dark: the /dashboard/referrals page is
// always reachable by URL, but this link only appears when REFERRALS_ENABLED is
// set (read in the layout, passed as the referralsEnabled prop).
// S881k: the two places a landlord with a tenant looks most. In the menu once
// the account has a tenancy (lib/nav-areas.ts), first so they are one tap away.
const WHO_PAID: NavItem = { href: "/dashboard/rent/who-paid", label: "Who paid" };
const DATES: NavItem = { href: "/dashboard/dates", label: "Dates" };
const REFERRALS: NavItem = { href: "/dashboard/referrals", label: "Refer a landlord" };

// Email/text-in capture review queue (Phase 3 ingress). Ships dark like
// REFERRALS: the /dashboard/captures page is always reachable by URL (and
// server-gated on manage_settings), but this link only appears once ingress is
// live - the layout passes capturesEnabled = INBOUND_WEBHOOK_SECRET is set.
const CAPTURES: NavItem = { href: "/dashboard/captures", label: "Captures" };

// Guided distribution command center (S583-S587). The four wizard pages
// (/dashboard/link-portals -> add-details -> send-live -> after-live) are always
// reachable by URL, but this More-menu entry only appears when
// DISTRIBUTION_WIZARD_ENABLED is set (read in the layout, passed as
// distributionWizardEnabled). Opens at Stage 1 "Link your portals".
// S760: the entry opens the one-time "Connect your rental sites" page; the
// detailed per-site page (/dashboard/link-portals) is linked from it.
const DISTRIBUTION_WIZARD: NavItem = {
  href: "/dashboard/sites",
  label: "Rental sites",
  match: [
    "/dashboard/link-portals",
    "/dashboard/add-details",
    "/dashboard/send-live",
    "/dashboard/after-live",
  ],
};

// Cross-org "agent book" overview (Tier 1 A/B). The /agent page is dark behind
// AGENT_BOOK_ENABLED; this primary-bar link only appears when the flag is on AND
// the caller actually belongs to more than one org (a real agent), so a
// single-org landlord never sees it even after the flag flips.
const AGENT_BOOK: NavItem = { href: "/agent", label: "All clients" };

// S840 (REVIEW-S839 step G): on a phone the daily places sit in a bar at the
// bottom, one tap each, the same bar the app will have. More opens the full
// menu. Hidden on lg+ (the top bar has them) and on the step pages that put
// their own Back / Next bar at the bottom.
export const PHONE_BAR: (NavItem & { icon: "home" | "chat" | "calendar" | "building" })[] = [
  { href: "/dashboard", label: "Today", icon: "home" },
  { href: "/dashboard/leads", label: "Renters", icon: "chat", match: ["/dashboard/leasing", "/dashboard/reports"] },
  { href: "/dashboard/showings", label: "Viewings", icon: "calendar", match: ["/dashboard/availability", "/dashboard/showing-agents"] },
  { href: "/dashboard/properties", label: "Rentals", icon: "building" },
];
export const PHONE_BAR_HIDDEN_ON = ["/dashboard/add-details", "/dashboard/send-live", "/dashboard/after-live"];

function isActive(pathname: string, item: NavItem) {
  if (item.href === "/dashboard") return pathname === "/dashboard";
  if (pathname.startsWith(item.href)) return true;
  return (item.match ?? []).some((p) => pathname.startsWith(p));
}

/**
 * Responsive dashboard nav. On lg+ (S759f: md+ squeezed seven links and a long org name) the primary links sit inline with an ORG
 * pill ("{orgName} ▾") that opens the account menu; on small screens everything
 * collapses behind a Menu toggle listing primary + account together.
 */
export function DashboardNav({
  orgName,
  orgs = [],
  currentOrgId,
  agentBookEnabled = false,
  referralsEnabled = false,
  capturesEnabled = false,
  distributionWizardEnabled = false,
  postLeaseEnabled = true,
  areas = ALL_NAV_AREAS,
  userEmail = null,
}: {
  orgName: string;
  /** S724 (V251-01): which login is signed in, shown at the top of the menu. */
  userEmail?: string | null;
  orgs?: { id: string; name: string }[];
  currentOrgId?: string;
  agentBookEnabled?: boolean;
  referralsEnabled?: boolean;
  capturesEnabled?: boolean;
  distributionWizardEnabled?: boolean;
  /** S700: false hides Repairs, Money and Tenants & leases (lib/post-lease-surface.ts). */
  postLeaseEnabled?: boolean;
  /** S868b: which of Tenants, Repairs and Money this account uses (lib/nav-areas.ts). */
  areas?: NavAreas;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false); // phone and tablet menu (S857c: a bottom sheet)
  const closeMenu = useCallback(() => setOpen(false), []);
  const [accountOpen, setAccountOpen] = useState(false); // desktop org menu
  const accountRef = useRef<HTMLDivElement>(null);
  const [switching, startSwitch] = useTransition();
  const counts = useNavCounts(pathname);
  const showRepairs = postLeaseEnabled && areas.repairs;
  useTitleCount(tabTotal(counts, showRepairs));

  // A real agent belongs to more than one org — only then does any switcher /
  // agent-book surface appear. Single-org users see the nav exactly as before.
  const isMultiOrg = orgs.length > 1;
  const showAgentBook = agentBookEnabled && isMultiOrg;

  function switchOrg(orgId: string) {
    if (orgId === currentOrgId) return;
    startSwitch(async () => {
      await setSelectedOrg(orgId);
      // S879d: off a record page, so its own-account gate does not switch back.
      const listPath = pathAfterSwitch(pathname);
      if (listPath) router.push(listPath);
      else router.refresh();
    });
  }

  // S868b order: Today, Rentals, Renters, Viewings, Rental sites, then the
  // areas this account uses (Tenants, Repairs, Money).
  const leasing = PRIMARY.filter((item) => !POST_LEASE_HREFS.has(item.href));
  const postLease = PRIMARY.filter(
    (item) => POST_LEASE_HREFS.has(item.href) && postLeaseEnabled && !navHrefHidden(item.href, areas),
  );
  const primary = [...leasing, ...(distributionWizardEnabled ? [DISTRIBUTION_WIZARD] : []), ...postLease];
  const account = [
    ...(postLeaseEnabled && areas.tenants ? [WHO_PAID, DATES] : []),
    ...ACCOUNT,
    ...(showAgentBook ? [AGENT_BOOK] : []),
    ...(referralsEnabled ? [REFERRALS] : []),
    // S710 audit: Captures files appliance plates and receipts, a post-lease job.
    ...(capturesEnabled && postLeaseEnabled && (areas.repairs || areas.money) ? [CAPTURES] : []),
  ];
  const accountActive = account.some((u) => isActive(pathname, u));
  const initial = (orgName.trim()[0] ?? "V").toUpperCase();

  // Close menus whenever the route changes (S863: adjusted during render, not in an effect).
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setOpen(false);
    setAccountOpen(false);
  }

  // Close the desktop org menu on outside click / Escape.
  useEffect(() => {
    if (!accountOpen) return;
    function onDown(e: MouseEvent) {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setAccountOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

  const linkCls = (active: boolean) =>
    `rounded-lg px-3 py-1.5 font-medium transition ${
      active ? "bg-white/25" : "hover:bg-white/15"
    }`;

  return (
    <>
      {/* Desktop: inline primary links + org account pill */}
      <div className="hidden items-center gap-1 text-sm lg:flex">
        {primary.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={linkCls(isActive(pathname, item))}
          >
            {item.label}
            <CountBadge {...countFor(item.href, counts)} variant="bar" />
          </Link>
        ))}

        {/* Org pill → account menu */}
        <div className="relative ml-2" ref={accountRef}>
          <button
            type="button"
            onClick={() => setAccountOpen((v) => !v)}
            aria-expanded={accountOpen}
            aria-haspopup="menu"
            className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-2.5 transition ${
              accountActive || accountOpen ? "bg-white/25" : "bg-white/10 hover:bg-white/20"
            }`}
          >
            <span
              aria-hidden
              className="flex h-6 w-6 items-center justify-center rounded-full bg-white/30 text-xs font-bold"
            >
              {initial}
            </span>
            <span className="max-w-[9rem] truncate font-medium">More</span>
            <span
              aria-hidden
              className={`transition ${accountOpen ? "rotate-180" : ""}`}
            >
              ▾
            </span>
          </button>
          {accountOpen && (
            <div
              role="menu"
              className="absolute right-0 top-full z-30 mt-1 min-w-48 overflow-hidden rounded-lg border border-black/5 bg-white py-1 text-gray-700 shadow-lg"
            >
              {userEmail && (
                <div className="border-b border-gray-100 px-4 pb-2 pt-2">
                  <p className="text-xs text-gray-400">Signed in as</p>
                  <p className="max-w-[16rem] truncate text-sm font-medium text-gray-800">{userEmail}</p>
                  <p className="max-w-[16rem] truncate text-xs text-gray-500">{orgName}</p>
                </div>
              )}
              {isMultiOrg && (
                <>
                  <p className="px-4 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-gray-400">
                    Switch client
                  </p>
                  {orgs.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="menuitem"
                      disabled={switching}
                      onClick={() => switchOrg(o.id)}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-left font-medium transition hover:bg-gray-100 disabled:opacity-50 ${
                        o.id === currentOrgId ? "text-brand" : ""
                      }`}
                    >
                      <span className="truncate">{o.name}</span>
                      {o.id === currentOrgId && <span aria-hidden>✓</span>}
                    </button>
                  ))}
                  <div className="my-1 border-t border-gray-100" />
                </>
              )}
              {account.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  role="menuitem"
                  className={`block px-4 py-2 font-medium transition hover:bg-gray-100 ${
                    isActive(pathname, item) ? "text-brand" : ""
                  }`}
                >
                  {item.label}
                </Link>
              ))}
              <div className="my-1 border-t border-gray-100" />
              <form action="/auth/signout" method="post">
                <button
                  role="menuitem"
                  className="block w-full px-4 py-2 text-left font-medium text-gray-700 transition hover:bg-gray-100"
                >
                  Sign out
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Mobile: toggle button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Toggle navigation menu"
        className="rounded-lg bg-white/20 px-3 py-1.5 text-sm font-medium hover:bg-white/30 lg:hidden"
      >
        {open ? "Close" : "Menu"}
      </button>

      {/* S857c (REVIEW-S857 quick win 7): below lg, Menu and the phone bar's
          More open one sheet from the bottom, over the page. */}
      {open && (
        <PhoneMoreSheet
          onClose={closeMenu}
          primary={primary}
          account={account}
          pathname={pathname}
          userEmail={userEmail}
          orgs={isMultiOrg ? orgs : []}
          currentOrgId={currentOrgId}
          switching={switching}
          onSwitch={switchOrg}
          counts={counts}
        />
      )}

      {/* S840: phone bottom bar (PHONE_BAR). */}
      {!PHONE_BAR_HIDDEN_ON.some((p) => pathname.startsWith(p)) && (
        <nav
          aria-label="Daily work"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 pb-[env(safe-area-inset-bottom)] text-gray-600 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] backdrop-blur print:hidden lg:hidden"
        >
          <ul className="mx-auto grid max-w-lg grid-cols-5">
            {PHONE_BAR.map((item) => {
              const Icon = Icons[item.icon];
              const active = !open && isActive(pathname, item);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                      active ? "text-brand" : "hover:text-gray-900"
                    }`}
                  >
                    <span className="relative">
                      <Icon className="h-5 w-5" />
                      <CountBadge {...countFor(item.href, counts)} variant="phone" />
                    </span>
                    {item.label}
                  </Link>
                </li>
              );
            })}
            <li>
              <button
                type="button"
                aria-expanded={open}
                aria-haspopup="dialog"
                onClick={() => {
                  // S857c: More opens the sheet over the page; the page stays where it was.
                  setOpen((v) => !v);
                }}
                className={`flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                  open ? "text-brand" : "hover:text-gray-900"
                }`}
              >
                <span className="relative">
                  <span aria-hidden className="text-lg leading-5">{open ? "×" : "⋯"}</span>
                  {!open && showRepairs && (
                    <CountBadge {...countFor("/dashboard/maintenance", counts)} variant="phone" />
                  )}
                </span>
                {open ? "Close" : "More"}
              </button>
            </li>
          </ul>
        </nav>
      )}
    </>
  );
}

const SHEET_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * S857c: the phone "More" sheet. It slides up from the bottom over a dimmed
 * page; tapping the dim, pressing Escape or tapping a link closes it. Focus
 * stays inside while it is open and goes back to the button that opened it.
 * The page behind is held still (the page scrolls on <html>, so locking
 * <html> keeps the scroll spot; no jump to the top). Quick replies comes first.
 */
function PhoneMoreSheet({
  onClose,
  primary,
  account,
  pathname,
  userEmail,
  orgs,
  currentOrgId,
  switching,
  onSwitch,
  counts,
}: {
  onClose: () => void;
  /** S858a: the menu numbers; Repairs shows its count here on a phone. */
  counts: NavCounts;
  primary: NavItem[];
  account: NavItem[];
  pathname: string;
  userEmail: string | null;
  /** Empty unless the person belongs to more than one account. */
  orgs: { id: string; name: string }[];
  currentOrgId?: string;
  switching: boolean;
  onSwitch: (orgId: string) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.documentElement;
    const overflowBefore = root.style.overflow;
    root.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => setShown(true));
    panelRef.current?.querySelector<HTMLElement>("[data-sheet-close]")?.focus({ preventScroll: true });

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (!panel.contains(current)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    }
    // A phone turned sideways into a computer-wide screen gets the top bar back.
    const wide = window.matchMedia("(min-width: 1024px)");
    function onWide() {
      if (wide.matches) onClose();
    }
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      root.style.overflow = overflowBefore;
      opener?.focus({ preventScroll: true });
    };
  }, [onClose]);

  const quick = account.find((item) => item.href === "/dashboard/replies");
  const rest = account.filter((item) => item !== quick);
  const rowCls = (active: boolean) =>
    `rounded-lg px-3 py-2.5 font-medium transition ${active ? "bg-brand/10 text-brand" : "hover:bg-gray-100"}`;

  return createPortal(
    <div className="fixed inset-0 z-50 print:hidden lg:hidden">
      <div
        aria-hidden
        onClick={onClose}
        className={`absolute inset-0 bg-black/40 transition-opacity duration-200 motion-reduce:transition-none ${
          shown ? "opacity-100" : "opacity-0"
        }`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="phone-more-title"
        className={`absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-2xl bg-white pb-[calc(1rem+env(safe-area-inset-bottom))] text-gray-800 shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none ${
          shown ? "translate-y-0" : "translate-y-full"
        }`}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-white px-5 py-3">
          <h2 id="phone-more-title" className="text-base font-semibold text-gray-900">
            More
          </h2>
          <button
            type="button"
            data-sheet-close
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
          >
            Close
          </button>
        </div>
        <nav aria-label="More" className="flex flex-col gap-1 px-3 py-3 text-sm">
          {quick && (
            <Link
              href={quick.href}
              onClick={onClose}
              className={`mb-1 rounded-xl border px-4 py-3 text-base font-semibold transition ${
                isActive(pathname, quick)
                  ? "border-brand bg-brand/10 text-brand"
                  : "border-gray-200 bg-gray-50 text-gray-900 hover:bg-gray-100"
              }`}
            >
              {quick.label}
            </Link>
          )}
          <p className="px-3 pb-0.5 pt-2 text-xs uppercase tracking-wider text-gray-400">Daily work</p>
          <div className="grid grid-cols-2 gap-1">
            {primary.map((item) => (
              <Link key={item.href} href={item.href} onClick={onClose} className={rowCls(isActive(pathname, item))}>
                {item.label}
                <CountBadge {...countFor(item.href, counts)} variant="sheet" />
              </Link>
            ))}
          </div>
          <div className="my-1 border-t border-gray-100" />
          <p className="px-3 pb-0.5 pt-1 text-xs uppercase tracking-wider text-gray-400">More</p>
          {userEmail && <p className="truncate px-3 pb-1 text-xs text-gray-500">Signed in as {userEmail}</p>}
          {orgs.length > 1 && (
            <>
              <p className="px-3 pt-1 text-xs text-gray-400">Switch client</p>
              {orgs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  disabled={switching}
                  onClick={() => onSwitch(o.id)}
                  className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left font-medium transition hover:bg-gray-100 disabled:opacity-50 ${
                    o.id === currentOrgId ? "bg-brand/10 text-brand" : ""
                  }`}
                >
                  <span className="truncate">{o.name}</span>
                  {o.id === currentOrgId && <span aria-hidden>✓</span>}
                </button>
              ))}
              <div className="my-1 border-t border-gray-100" />
            </>
          )}
          {rest.map((item) => (
            <Link key={item.href} href={item.href} onClick={onClose} className={rowCls(isActive(pathname, item))}>
              {item.label}
            </Link>
          ))}
          <form action="/auth/signout" method="post" className="mt-1">
            <button className="w-full rounded-lg bg-gray-100 px-3 py-2.5 text-left font-medium text-gray-700 hover:bg-gray-200">
              Sign out
            </button>
          </form>
        </nav>
      </div>
    </div>,
    document.body,
  );
}
