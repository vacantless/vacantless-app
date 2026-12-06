// S869c: the account rental feed (/api/feed/<slug>) carries full addresses and
// the account's contact phone and email. Renters now see the account slug in
// the booking link (/v/<slug>), so the slug alone no longer opens the feed.
// The feed URL carries a key made from the slug and the server's link signing
// secret (lib/link-signing, the same one the calendar feed and the unsubscribe
// links use). No key or a wrong key reads as "not found".
//
// Pure: env passed in for tests. Server only (node crypto, server secret).

import { createHmac, timingSafeEqual } from "crypto";
import { linkSigningSecret, linkVerifySecrets } from "./link-signing";

export const FEED_KEY_LENGTH = 24;

function cleanSlug(slug: unknown): string {
  return typeof slug === "string" ? slug.trim().toLowerCase() : "";
}

/** The first 24 hex characters of HMAC-SHA256(slug, secret). "" when either is missing. */
export function feedKeyFor(slug: unknown, secret: string): string {
  const s = cleanSlug(slug);
  if (!s || !secret) return "";
  return createHmac("sha256", secret).update(s).digest("hex").slice(0, FEED_KEY_LENGTH);
}

/** The key for new feed URLs. "" when the server has no secret. */
export function feedKey(slug: unknown, env: Record<string, string | undefined> = process.env): string {
  return feedKeyFor(slug, linkSigningSecret(env));
}

/** True only for the right key. Older signing secrets still pass, like the other signed links. */
export function feedKeyMatches(
  slug: unknown,
  key: unknown,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const got = typeof key === "string" ? key.trim().toLowerCase() : "";
  if (got.length !== FEED_KEY_LENGTH || !/^[0-9a-f]+$/.test(got)) return false;
  for (const secret of linkVerifySecrets(env)) {
    const want = feedKeyFor(slug, secret);
    if (want && timingSafeEqual(Buffer.from(want), Buffer.from(got))) return true;
  }
  return false;
}

/** "/api/feed/agile?key=<key>". Null without a slug or a server secret, so no dead link is shown. */
export function feedPath(slug: unknown, env: Record<string, string | undefined> = process.env): string | null {
  const s = cleanSlug(slug);
  const key = feedKey(s, env);
  if (!s || !key) return null;
  return `/api/feed/${encodeURIComponent(s)}?key=${key}`;
}
