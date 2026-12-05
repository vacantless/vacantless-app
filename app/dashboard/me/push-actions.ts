"use server";

// S861e: the "Phone and computer alerts" card on My settings. Every action
// checks who is signed in, then writes with the service role (0352 lets a
// user only read and delete their own devices directly).

import { getRequestUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanOffKinds, pushPayload, type PushKind } from "@/lib/push";
import { getPushPublicKey, pushToUser } from "@/lib/push-server";

export type PushState = { publicKey: string | null; devices: number; offKinds: PushKind[]; thisDevice: boolean };

type SubscriptionJson = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };

function validSubscription(sub: SubscriptionJson | null | undefined): { endpoint: string; p256dh: string; auth: string } | null {
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return null;
  if (p256dh.length < 10 || p256dh.length > 200 || auth.length < 8 || auth.length > 100) return null;
  return { endpoint, p256dh, auth };
}

export async function loadPushState(endpoint: string | null): Promise<PushState> {
  const user = await getRequestUser();
  const publicKey = await getPushPublicKey();
  const admin = createAdminClient();
  if (!user || !admin) return { publicKey, devices: 0, offKinds: [], thisDevice: false };
  const { data } = await admin.from("push_subscriptions").select("endpoint, off_kinds").eq("user_id", user.id);
  const rows = (data ?? []) as { endpoint: string; off_kinds: string[] | null }[];
  return {
    publicKey,
    devices: rows.length,
    offKinds: cleanOffKinds(rows[0]?.off_kinds ?? []),
    thisDevice: !!endpoint && rows.some((r) => r.endpoint === endpoint),
  };
}

export async function savePushSubscription(sub: SubscriptionJson, userAgent: string): Promise<{ ok: boolean }> {
  const user = await getRequestUser();
  const admin = createAdminClient();
  const clean = validSubscription(sub);
  if (!user || !admin || !clean) return { ok: false };
  // A new device takes the user's current kind choices.
  const { data: existing } = await admin.from("push_subscriptions").select("off_kinds").eq("user_id", user.id).limit(1);
  const offKinds = cleanOffKinds((existing?.[0] as { off_kinds?: string[] } | undefined)?.off_kinds ?? []);
  // A browser that was signed in as someone else hands over its endpoint.
  await admin.from("push_subscriptions").delete().eq("endpoint", clean.endpoint).neq("user_id", user.id);
  const { error } = await admin.from("push_subscriptions").upsert(
    {
      user_id: user.id,
      endpoint: clean.endpoint,
      p256dh: clean.p256dh,
      auth: clean.auth,
      user_agent: userAgent.slice(0, 400) || null,
      off_kinds: offKinds,
      failed_count: 0,
      last_error: null,
    },
    { onConflict: "endpoint" },
  );
  return { ok: !error };
}

export async function removePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  const user = await getRequestUser();
  const admin = createAdminClient();
  if (!user || !admin || typeof endpoint !== "string") return { ok: false };
  const { error } = await admin.from("push_subscriptions").delete().eq("user_id", user.id).eq("endpoint", endpoint);
  return { ok: !error };
}

export async function setPushKindOff(kind: PushKind, off: boolean): Promise<{ ok: boolean; offKinds: PushKind[] }> {
  const user = await getRequestUser();
  const admin = createAdminClient();
  if (!user || !admin) return { ok: false, offKinds: [] };
  const { data } = await admin.from("push_subscriptions").select("off_kinds").eq("user_id", user.id).limit(1);
  const current = cleanOffKinds((data?.[0] as { off_kinds?: string[] } | undefined)?.off_kinds ?? []);
  const next = cleanOffKinds(off ? [...current, kind] : current.filter((k) => k !== kind));
  if (!cleanOffKinds([kind]).length) return { ok: false, offKinds: current };
  const { error } = await admin.from("push_subscriptions").update({ off_kinds: next }).eq("user_id", user.id);
  return { ok: !error, offKinds: next };
}

export async function sendTestPush(): Promise<{ ok: boolean; sent: number }> {
  const user = await getRequestUser();
  if (!user) return { ok: false, sent: 0 };
  const r = await pushToUser(
    user.id,
    pushPayload({ kind: "renter", title: "Vacantless alerts are on", body: "This is a test. Real alerts look like this.", url: "/dashboard/me#alerts" }),
  );
  return { ok: r.sent > 0, sent: r.sent };
}
