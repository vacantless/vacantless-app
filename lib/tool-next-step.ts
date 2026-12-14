// S858b (Google growth note, item 1): what a landlord sees right after they
// download a filled Board form from a free tool, and the counts behind it.
//
// Until now the free form pages ended at the download: the only sign-up ask
// was a general box. Now the moment the form opens, a "Done" box says what to
// do next (the same rule lines the page already states in its FAQ, nothing
// new) and offers a free account with the tool's own sign-up link.
//
// The page visit and the download are counted per browser per day in
// funnel_visits (pages tool_<key> and dl_<key>), shown on the admin console
// under the stranger path, so we can see whether these pages bring anyone.

export const TOOL_KEYS = ["n4", "n8", "n12", "n1", "lease"] as const;
export type ToolKey = (typeof TOOL_KEYS)[number];

export const TOOL_LABEL: Record<ToolKey, string> = {
  n4: "Form N4",
  n8: "Form N8",
  n12: "Form N12",
  n1: "Form N1",
  lease: "Standard Lease",
};

/** The next step after the download, in the page's own words. */
export const TOOL_NEXT_LINE: Record<ToolKey, string> = {
  n4: "Still not paid after the termination date? You can then file an L1 with the Landlord and Tenant Board.",
  n8: "The tenant can't cancel an N8 by paying. Still there after the termination date? You can file an L2. The Board decides.",
  n12: "Pay any compensation owed by the termination date. Tenant still there after that? File an L2. Include a declaration from the person moving in.",
  n1: "The tenant must get it at least 90 days before the new rent begins. Served late, the new rent begins later.",
  lease: "Give the tenant a copy of the signed lease within 21 days. Keep one for yourself.",
};

export const toolVisitPage = (k: ToolKey) => `tool_${k}` as const;
export const toolDownloadPage = (k: ToolKey) => `dl_${k}` as const;

export type ToolFunnelPage = ReturnType<typeof toolVisitPage> | ReturnType<typeof toolDownloadPage>;

export const TOOL_FUNNEL_PAGES: readonly string[] = TOOL_KEYS.flatMap((k) => [toolVisitPage(k), toolDownloadPage(k)]);

export type ToolReach = { key: ToolKey; label: string; visitors: number; downloads: number };

/** Distinct browsers per tool page and per download over the rows given. */
export function toolReach(rows: readonly { visitor: string; page: string }[]): ToolReach[] {
  return TOOL_KEYS.map((key) => {
    const v = new Set<string>();
    const d = new Set<string>();
    for (const r of rows) {
      if (r.page === toolVisitPage(key)) v.add(r.visitor);
      else if (r.page === toolDownloadPage(key)) d.add(r.visitor);
    }
    return { key, label: TOOL_LABEL[key], visitors: v.size, downloads: d.size };
  });
}

/** S878b: tell the server the visitor pressed Create login. Never throws, never waits. */
export function countSignupSubmit(): void {
  try {
    void fetch("/api/funnel/visit?page=signup_submit", { method: "POST", keepalive: true }).catch(() => {});
  } catch {
    /* counting never gets in the way */
  }
}

/** Tell the server a download happened. Never throws, never waits. */
export function countToolDownload(k: ToolKey): void {
  try {
    void fetch(`/api/funnel/visit?page=${toolDownloadPage(k)}`, { method: "POST", keepalive: true }).catch(() => {});
  } catch {
    /* counting never gets in the way */
  }
}
