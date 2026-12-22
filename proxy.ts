import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

import { canonicalRedirect } from "@/lib/canonical-host";
import {
  SOURCE_COOKIE,
  SOURCE_COOKIE_DAYS,
  captureSource,
  cookieDomainFor,
  encodeSourceCookie,
} from "@/lib/signup-source";

// S700 (dress rehearsal F1): the app answered on two hosts with two separate
// logins, so one browser could be signed in to two different orgs at once.
// Page visits to the old Vercel host move to the real address.
// S714: account pages on www.vacantless.com / vacantless.com move too, so a
// landlord who signs up from the homepage is still signed in when Stripe,
// Facebook or an email link brings them back to app.vacantless.com.
// Only GET/HEAD, never /api (lib/canonical-host.ts).
const CANONICAL_APP_HOST =
  process.env.CANONICAL_APP_HOST?.trim() || "app.vacantless.com";

export async function proxy(request: NextRequest) {
  const target = canonicalRedirect({
    host: request.headers.get("host") ?? "",
    method: request.method,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    canonicalHost: CANONICAL_APP_HOST,
  });
  if (target) return NextResponse.redirect(target, 308);
  const response = await updateSession(request);
  rememberFirstTouch(request, response);
  return response;
}

// S723: first-touch ad source for page visits (lib/signup-source.ts). Kept only
// when the visit has ad tags or an outside referrer, and never overwritten.
// S731: except by a founding invite link (utm_source=founding): an invite is
// a deliberate offer, so it replaces an earlier ad click and the Founding 20
// card shows on Billing after sign-up (lib/founding-offer).
function rememberFirstTouch(request: NextRequest, response: NextResponse) {
  try {
    if (request.method !== "GET") return;
    const path = request.nextUrl.pathname;
    if (path.startsWith("/api")) return;
    const foundingInvite =
      (request.nextUrl.searchParams.get("utm_source") ?? "").trim().toLowerCase() === "founding";
    if (request.cookies.get(SOURCE_COOKIE) && !foundingInvite) return;
    const src = captureSource({
      searchParams: request.nextUrl.searchParams,
      referer: request.headers.get("referer"),
      path,
      now: new Date(),
    });
    if (!src) return;
    response.cookies.set(SOURCE_COOKIE, encodeSourceCookie(src), {
      maxAge: SOURCE_COOKIE_DAYS * 86_400,
      path: "/",
      sameSite: "lax",
      secure: true,
      httpOnly: true,
      domain: cookieDomainFor(request.headers.get("host")),
    });
  } catch {
    // Never let attribution break a page.
  }
}

export const config = {
  matcher: [
    // Run on everything except static assets and images.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4)$).*)",
    // S883c: the rule above skips any path that ends like an image. An account
    // path such as /dashboard/leads/x.png still reaches an [id] page, so the
    // sign-in and demo rules must run there too. These are never static files.
    "/dashboard/:path*",
    "/api/:path*",
    "/admin/:path*",
    "/agent/:path*",
    "/onboarding/:path*",
  ],
};
