import { NextResponse } from "next/server";
import { createClient, getRequestUser } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { orgShowsPostLease } from "@/lib/post-lease-surface";
import { isDemoEmail } from "@/lib/demo-account";
import { loadNavCounts, NO_COUNTS } from "@/lib/nav-counts";

// S858a: the numbers on the menu (lib/nav-counts.ts). Asked by the menu after
// the page shows, so no page waits on it. Signed-in only; reads go through the
// user's own client, so row security keeps them to the user's account.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const user = await getRequestUser();
  if (!user) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const org = await getCurrentOrg();
  if (!org) return NextResponse.json(NO_COUNTS);
  const headers = { "Cache-Control": "private, no-store" };
  // The demo account shows no badges: it is read only and made up.
  if (isDemoEmail(user.email, process.env.DEMO_ACCOUNT_EMAIL)) return NextResponse.json(NO_COUNTS, { headers });
  const supabase = createClient();
  try {
    const postLease = await orgShowsPostLease(supabase, org.id);
    const counts = await loadNavCounts(supabase, org.id, org.showing_confirm_mode, postLease);
    return NextResponse.json({ ...counts, postLease }, { headers });
  } catch {
    return NextResponse.json(NO_COUNTS, { headers });
  }
}
