import { NextResponse, type NextRequest } from "next/server";
import { getRequestUser } from "@/lib/supabase/server";
import { helperPayRedeem, helperPayReport, helperPayRequest } from "@/lib/helper-pay-server";
import { HELPER_PAY_NOT_CONFIGURED_LINE, helperExtensionIds, helperOriginAllowed } from "@/lib/helper-pay";

// S869g: the helper's Pay step talks to Vacantless here, through its
// background worker (pay-background.js). Three actions in one POST:
//   request: "I reached Pay for this rental, this site, this total". Opens the
//            approval request (or finds the open one) and says how it stands.
//            Once approved, the answer carries a one-time pass.
//   redeem:  "I am about to press Pay". The pass is marked used, once.
//   report:  what the page showed after Pay.
// The person is whoever is signed in to Vacantless in that browser. The helper
// has no key of its own. Nothing here is reachable without a sign-in, and the
// header and Origin checks keep a web page from calling it for them.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Only the helper's worker: its own header, and an extension Origin on the list (a page cannot fake either). */
function fromHelper(req: NextRequest, ids: readonly string[]): boolean {
  if (!req.headers.get("x-vacantless-helper")) return false;
  return helperOriginAllowed(req.headers.get("origin"), ids);
}

export async function POST(req: NextRequest) {
  // Never open: with no list of helper ids set, this refuses every call and says why.
  const ids = helperExtensionIds(process.env.HELPER_EXTENSION_IDS);
  if (ids.length === 0) {
    return json({ ok: false, error: "not_configured", line: HELPER_PAY_NOT_CONFIGURED_LINE }, 503);
  }
  if (!fromHelper(req, ids)) return json({ ok: false, error: "forbidden" }, 403);
  const user = await getRequestUser();
  if (!user) return json({ ok: false, error: "signed_out" }, 401);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  const action = body?.action;
  if (action === "request") {
    return json(await helperPayRequest({ userId: user.id, report: body.report }));
  }
  const requestId = typeof body.requestId === "string" && UUID_RE.test(body.requestId) ? body.requestId : null;
  if (!requestId) return json({ ok: false, error: "bad_request" }, 400);
  if (action === "redeem") {
    return json(
      await helperPayRedeem({
        userId: user.id,
        requestId,
        token: typeof body.token === "string" ? body.token : "",
        site: typeof body.site === "string" ? body.site : "",
        rentalId: typeof body.rentalId === "string" ? body.rentalId : "",
        amountCents: typeof body.amountCents === "number" ? body.amountCents : NaN,
      }),
    );
  }
  if (action === "report") {
    return json(await helperPayReport({ userId: user.id, requestId, outcome: body.outcome }));
  }
  return json({ ok: false, error: "bad_request" }, 400);
}
