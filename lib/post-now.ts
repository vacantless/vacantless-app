// post-now.ts (S702s). When a post is approved, ask GitHub to run the posting
// worker right away instead of waiting for its hourly check.
//
// Dark until POST_NOW_GITHUB_TOKEN is set in Vercel (a fine-grained token with
// Actions: write on vacantless/vacantless-worker only). Never throws and never
// blocks the approval: the hourly check is the fallback either way.
export const POST_NOW_REPO = process.env.POST_NOW_REPO || "vacantless/vacantless-worker";
export const POST_NOW_EVENT = "post-now";

export function postNowRequest(token: string, repo: string = POST_NOW_REPO): {
  url: string;
  init: RequestInit;
} {
  return {
    url: `https://api.github.com/repos/${repo}/dispatches`,
    init: {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ event_type: POST_NOW_EVENT }),
      cache: "no-store",
    },
  };
}

export async function triggerPostNow(
  fetchImpl: typeof fetch = fetch,
  token: string | undefined = process.env.POST_NOW_GITHUB_TOKEN,
): Promise<boolean> {
  if (!token) return false;
  try {
    const { url, init } = postNowRequest(token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    clearTimeout(timer);
    return res.status === 204;
  } catch {
    return false;
  }
}

// S830i: Kijiji edits and Kijiji/Zumper takedowns run in takedown-sites.yml,
// scheduled every 3 hours, but GitHub ran it only about 3 times a day (2026-11-22:
// 6:56 am, 2:58 pm, then nothing until a hand start at 7:57 pm), so the
// Manitoba text edit waited over an hour. Queuing one now asks it to run at once.
export const TAKEDOWN_NOW_EVENT = "takedown-now";

export async function triggerTakedownNow(
  fetchImpl: typeof fetch = fetch,
  token: string | undefined = process.env.POST_NOW_GITHUB_TOKEN,
): Promise<boolean> {
  if (!token) return false;
  try {
    const { url, init } = postNowRequest(token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(url, {
      ...init,
      body: JSON.stringify({ event_type: TAKEDOWN_NOW_EVENT }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.status === 204;
  } catch {
    return false;
  }
}

// S785: Rentals.ca takedowns run on the home runner (rentals-live-check-home.yml).
// A slot switch asks it to run now instead of at its daily 14:17 UTC run.
export const RENTALS_TAKEDOWN_EVENT = "rentals-takedown";
export const RENTALS_HOME_RETIRED = true;

export async function triggerRentalsTakedown(
  fetchImpl: typeof fetch = fetch,
  token: string | undefined = process.env.POST_NOW_GITHUB_TOKEN,
): Promise<boolean> {
  // S875: the home runner is retired; Rentals.ca ads come down by hand with the helper.
  if (RENTALS_HOME_RETIRED) return false;
  if (!token) return false;
  try {
    const { url, init } = postNowRequest(token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(url, {
      ...init,
      body: JSON.stringify({ event_type: RENTALS_TAKEDOWN_EVENT }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.status === 204;
  } catch {
    return false;
  }
}

// S786: "I paid" on a Kijiji checkout wakes the paid-capture job
// (vacantless-worker .github/workflows/paid-capture.yml) instead of waiting
// for its 2-hourly run.
export const PAID_CAPTURE_EVENT = "paid-capture";

export async function triggerPaidCapture(
  fetchImpl: typeof fetch = fetch,
  token: string | undefined = process.env.POST_NOW_GITHUB_TOKEN,
): Promise<boolean> {
  if (!token) return false;
  try {
    const { url, init } = postNowRequest(token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(url, {
      ...init,
      body: JSON.stringify({ event_type: PAID_CAPTURE_EVENT }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.status === 204;
  } catch {
    return false;
  }
}
