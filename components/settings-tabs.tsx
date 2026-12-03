import Link from "next/link";
import { Icons } from "@/components/icons";

// Settings information architecture (S227, locked in
// VACANTLESS-SETTINGS-USABILITY-AUDIT-2026-06-17.md Section 8). Top tabs, sticky
// just under the Settings title. On narrow screens the strip scrolls
// horizontally (a segmented row that still reads as tabs) rather than nesting
// a second nav. The active tab is server-driven via the ?tab= param so it
// survives the redirect-based saves each section uses.
// S275 IA Step 3: "Lease Clauses" moved out to Tenants → Lease clauses (its
// point-of-use); screening + building policy moved off the brand tab too.
export type SettingsTab =
  | "brand"
  | "distribution"
  | "comms"
  | "banking"
  | "account"
  | "team";

// Settings sections are driven by ?tab= so redirect-based saves keep operators
// on the same setup surface.
const TABS: {
  key: SettingsTab;
  label: string;
  icon: keyof typeof Icons;
  href?: string;
}[] = [
  { key: "brand", label: "Public page", icon: "page" },
  { key: "distribution", label: "Rental site accounts", icon: "link" },
  { key: "comms", label: "Message setup", icon: "mail" },
  { key: "banking", label: "Banking & rent", icon: "card" },
  { key: "team", label: "Team", icon: "users" },
  { key: "account", label: "Plan & admin", icon: "key" },
];

// S700i: leasing-only orgs (no post-lease data) do not see "Banking & rent".
// A hidden tab still shows while it is the active one, so a direct link or a
// banking redirect never lands on a page with no matching tab.
export function SettingsTabs({
  active,
  hidden = [],
}: {
  active: SettingsTab;
  hidden?: SettingsTab[];
}) {
  const shown = TABS.filter((t) => t.key === active || !hidden.includes(t.key));
  return (
    // S857c: top-14 / lg:top-16 is the dashboard menu's height, so the tabs
    // stop right under the sticky menu instead of sliding beneath it.
    <div className="sticky top-14 z-20 -mx-1 mt-4 bg-white/95 px-1 pt-1 backdrop-blur lg:top-16">
      <nav
        aria-label="Settings sections"
        className="flex gap-1 overflow-x-auto border-b border-gray-200 pb-px"
      >
        {shown.map((t) => {
          const Icon = Icons[t.icon];
          const isActive = t.key === active;
          return (
            <Link
              key={t.key}
              href={t.href ?? `/dashboard/settings?tab=${t.key}`}
              aria-current={isActive ? "page" : undefined}
              className={[
                "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-lg px-3.5 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "border-b-2 border-brand text-brand"
                  : "border-b-2 border-transparent text-gray-500 hover:text-gray-800",
              ].join(" ")}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
