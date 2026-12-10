// brevo-health.ts (S875). The 8 AM health email's check of Brevo delivery
// problems (bounces, blocks, spam reports, errors in the last 24 hours).
//
// History: S816f filter to 24 hours; S874b asked the six event lists one at a
// time with one retry 2 s after a 429, but the Dec 10 email still said
// "brevo spam 429": Brevo's statistics limit outlasts a 2 s wait. Now:
//   1. ONE call to the daily totals (aggregatedReport). On a normal day every
//      problem count is 0 and that is the whole check.
//   2. Only an event type with a count above 0 (plus "error", which has no
//      total) gets its list fetched, one at a time, 1 s apart.
//   3. A 429 waits what Brevo's x-sib-ratelimit-reset header says (1 to 15 s,
//      5 s if missing) and tries up to twice more.
// Injectable fetch and sleep so the test runs without the network.

import type { EmailProblem } from "@/lib/health-digest";

export const BREVO_EVENTS = ["hardBounces", "softBounces", "blocked", "invalid", "error", "spam"] as const;
export type BrevoEvent = (typeof BREVO_EVENTS)[number];

/** The aggregatedReport field for each event; null = no total, always fetched. */
export const BREVO_TOTAL_FIELD: Record<BrevoEvent, string | null> = {
  hardBounces: "hardBounces",
  softBounces: "softBounces",
  blocked: "blocked",
  invalid: "invalid",
  error: null,
  spam: "spamReports",
};

export const BREVO_GAP_MS = 1_000;
export const BREVO_RETRIES = 2;
/** Stop waiting on 429s after this much time: the route has 60 s in all. */
export const BREVO_BUDGET_MS = 35_000;

/** How long to wait after a 429, from Brevo's reset header (seconds). */
export function brevoWaitMs(resetHeader: string | null | undefined): number {
  const s = Number(resetHeader);
  if (!resetHeader || !Number.isFinite(s) || s < 0) return 5_000;
  return Math.min(15_000, Math.max(1_000, Math.ceil(s * 1000)));
}

/** Event types worth listing, given the daily totals (null totals = list them all). */
export function brevoEventsToList(totals: Record<string, unknown> | null): BrevoEvent[] {
  if (!totals) return [...BREVO_EVENTS];
  return BREVO_EVENTS.filter((e) => {
    const f = BREVO_TOTAL_FIELD[e];
    if (f === null) return true;
    const n = Number(totals[f]);
    return !Number.isFinite(n) || n > 0;
  });
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function brevoProblems(
  key: string | undefined,
  fetchImpl: FetchLike = fetch,
  sleep: Sleep = realSleep,
  nowMs: number = Date.now(),
): Promise<{ checked: boolean; note?: string; problems: EmailProblem[] }> {
  if (!key) return { checked: false, note: "no Brevo key", problems: [] };
  const problems: EmailProblem[] = [];
  let calls = 0;
  let waited = 0;
  const get = async (url: string, label: string): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      if (calls++ > 0) await sleep(BREVO_GAP_MS);
      const res = await fetchImpl(url, {
        headers: { "api-key": key, accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429 && attempt < BREVO_RETRIES) {
        const wait = brevoWaitMs(res.headers.get("x-sib-ratelimit-reset"));
        if (waited + wait <= BREVO_BUDGET_MS) {
          waited += wait;
          await sleep(wait);
          continue;
        }
      }
      if (!res.ok) throw new Error(`brevo ${label} ${res.status}`);
      return res;
    }
  };
  try {
    let totals: Record<string, unknown> | null = null;
    try {
      const res = await get("https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1", "totals");
      totals = (await res.json()) as Record<string, unknown>;
    } catch {
      totals = null; // fall back to listing every event type
    }
    // S816f: Brevo's days=1 spans about two calendar days, so one bounce
    // showed in two mornings' emails (demo@ on Nov 17 and 18). Keep only
    // events from the last 24 hours; an event with no date is kept.
    const cutoff = nowMs - 24 * 60 * 60 * 1000;
    for (const event of brevoEventsToList(totals)) {
      const res = await get(
        `https://api.brevo.com/v3/smtp/statistics/events?limit=100&days=1&event=${event}`,
        event,
      );
      const json = (await res.json()) as {
        events?: { email?: string; subject?: string; reason?: string; date?: string }[];
      };
      for (const e of json.events ?? []) {
        if (e.date && Date.parse(e.date) < cutoff) continue;
        problems.push({
          event,
          email: e.email ?? "(unknown)",
          subject: e.subject ?? null,
          reason: e.reason ?? null,
        });
      }
    }
    return { checked: true, problems };
  } catch (err) {
    return {
      checked: false,
      note: err instanceof Error ? err.message : "Brevo did not answer",
      problems,
    };
  }
}
