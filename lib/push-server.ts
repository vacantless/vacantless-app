// S861e: send phone and computer alerts (web push). Server only.
//
// Never throws: an alert is a side effect of something that already happened
// (a renter wrote, a viewing was booked), exactly like the emails beside it.
// A device the push service says is gone (404 or 410) is removed; any other
// failure is counted on the row and the next alert tries again.
//
// The one VAPID key pair lives in app_push_keys (0352, service role only). It
// is made here the first time it is needed, so nothing is set up by hand.
//
// NEVER import this into a client component.

import type { SupabaseClient } from "@supabase/supabase-js";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { createAdminClient } from "@/lib/supabase/admin";
import { isQuietNotificationOrg } from "@/lib/quiet-orgs";
import { deviceWants, type PushKind, type PushPayload } from "@/lib/push";

const VAPID_SUBJECT = "mailto:hello@vacantless.com";
const SEND_TIMEOUT_MS = 8000;
const MAX_DEVICES_PER_SEND = 40;

type Keys = { publicKey: string; privateKey: string };
let cachedKeys: Keys | null = null;

/** The VAPID key pair, made once and stored. Null when the database is out of reach. */
export async function getPushKeys(admin?: SupabaseClient | null): Promise<Keys | null> {
  if (cachedKeys) return cachedKeys;
  const db = admin ?? createAdminClient();
  if (!db) return null;
  try {
    const read = async () => {
      const { data } = await db.from("app_push_keys").select("public_key, private_key").eq("id", 1).maybeSingle();
      const row = data as { public_key: string; private_key: string } | null;
      return row ? { publicKey: row.public_key, privateKey: row.private_key } : null;
    };
    let keys = await read();
    if (!keys) {
      const made = generateVAPIDKeys();
      // Two servers can race here; the primary key lets one win and both read it back.
      await db
        .from("app_push_keys")
        .upsert({ id: 1, public_key: made.publicKey, private_key: made.privateKey }, { onConflict: "id", ignoreDuplicates: true });
      keys = await read();
    }
    if (keys) cachedKeys = keys;
    return keys;
  } catch {
    return null;
  }
}

/** The public half, for the browser's subscribe call. */
export async function getPushPublicKey(): Promise<string | null> {
  return (await getPushKeys())?.publicKey ?? null;
}

type DeviceRow = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; off_kinds: string[] | null; failed_count: number | null };

export type PushSendResult = { attempted: number; sent: number; removed: number };

async function sendToDevices(db: SupabaseClient, devices: DeviceRow[], payload: PushPayload): Promise<PushSendResult> {
  const keys = await getPushKeys(db);
  if (!keys || devices.length === 0) return { attempted: 0, sent: 0, removed: 0 };
  const body = JSON.stringify(payload);
  let sent = 0;
  let removed = 0;
  await Promise.allSettled(
    devices.slice(0, MAX_DEVICES_PER_SEND).map(async (d) => {
      try {
        await sendNotification(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          body,
          {
            vapidDetails: { subject: VAPID_SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
            TTL: 60 * 60 * 12,
            urgency: payload.tag === "emergency" ? "high" : "normal",
            timeout: SEND_TIMEOUT_MS,
          },
        );
        sent++;
        await db.from("push_subscriptions").update({ last_sent_at: new Date().toISOString(), last_error: null, failed_count: 0 }).eq("id", d.id);
      } catch (e) {
        const status = (e as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          removed++;
          await db.from("push_subscriptions").delete().eq("id", d.id);
        } else {
          const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
          await db
            .from("push_subscriptions")
            .update({ last_error: `${status ?? "error"}: ${msg}`, failed_count: (d.failed_count ?? 0) + 1 })
            .eq("id", d.id);
        }
      }
    }),
  );
  return { attempted: Math.min(devices.length, MAX_DEVICES_PER_SEND), sent, removed };
}

const DEVICE_COLUMNS = "id, user_id, endpoint, p256dh, auth, off_kinds, failed_count";

/**
 * Alert every subscribed member of an account who has this kind on.
 * roles narrows it (rent_failed goes to owner_admin only, like its email).
 */
export async function pushToOrg(
  organizationId: string,
  kind: PushKind,
  payload: PushPayload,
  opts: { roles?: readonly string[]; admin?: SupabaseClient | null } = {},
): Promise<PushSendResult> {
  const none = { attempted: 0, sent: 0, removed: 0 };
  try {
    // Noam's test and demo accounts stay quiet, as their emails do (lib/quiet-orgs.ts).
    if (isQuietNotificationOrg(organizationId)) return none;
    const db = opts.admin ?? createAdminClient();
    if (!db) return none;
    let q = db.from("memberships").select("user_id, role").eq("organization_id", organizationId);
    if (opts.roles && opts.roles.length > 0) q = q.in("role", [...opts.roles]);
    const { data: members } = await q;
    const userIds = [...new Set(((members ?? []) as { user_id: string }[]).map((m) => m.user_id))];
    if (userIds.length === 0) return none;
    const { data: rows } = await db.from("push_subscriptions").select(DEVICE_COLUMNS).in("user_id", userIds);
    const devices = ((rows ?? []) as DeviceRow[]).filter((d) => deviceWants(d.off_kinds, kind));
    return await sendToDevices(db, devices, payload);
  } catch {
    return none;
  }
}

/** The "Send a test alert" button: this user's devices only, every kind. */
export async function pushToUser(userId: string, payload: PushPayload): Promise<PushSendResult> {
  try {
    const db = createAdminClient();
    if (!db) return { attempted: 0, sent: 0, removed: 0 };
    const { data: rows } = await db.from("push_subscriptions").select(DEVICE_COLUMNS).eq("user_id", userId);
    return await sendToDevices(db, (rows ?? []) as DeviceRow[], payload);
  } catch {
    return { attempted: 0, sent: 0, removed: 0 };
  }
}
