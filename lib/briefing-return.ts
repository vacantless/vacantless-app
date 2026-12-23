// S884b: where an in-place action from the briefing goes back to. Only two
// fixed pages are ever accepted, so a form field can never send anyone elsewhere.
export type BriefingBack = "home" | "record";

export function briefingBack(value: unknown): BriefingBack | null {
  return value === "home" || value === "record" ? value : null;
}

export function briefingUrl(back: BriefingBack, done: string): string {
  const code = /^[a-z_]{1,24}$/.test(done) ? done : "failed";
  return `${back === "home" ? "/dashboard" : "/dashboard/activity"}?done=${code}`;
}
