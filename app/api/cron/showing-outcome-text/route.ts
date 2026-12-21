import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePhoneE164, sendSms } from "@/lib/sms";
import { claimNull } from "@/lib/claim-stamp";
import {
  OUTCOME_TEXT_AFTER_MS,
  OUTCOME_TEXT_MAX_AGE_MS,
  inTextHours,
  outcomeTextBody,
  outcomeTextDue,
  outcomeTextLinks,
  outcomeTextTarget,
  whenLabel,
} from "@/lib/outcome-text";

// S879e (Fable plan item 7): "did they come?" by text, one tap to answer, about
// an hour after a viewing with nothing recorded (lib/outcome-text.ts). Only for
// accounts with organizations.outcome_text_enabled (off by default, switched on
// "Every message we send"). Once per viewing: showings.outcome_text_sent_at is
// claimed before the send, so two sweeps never text twice. ?dry=1 lists what
// would go, sending and stamping nothing.

export const maxDuration = 60;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com";

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

type Row = {
  id: string;
  scheduled_at: string | null;
  outcome: string | null;
  outcome_token: string;
  outcome_text_sent_at: string | null;
  assigned_agent_id: string | null;
  lead: { name: string | null } | { name: string | null }[] | null;
  property: { address: string | null; showing_arrival_phone: string | null } | { address: string | null; showing_arrival_phone: string | null }[] | null;
};
type Agent = { id: string; phone: string | null; agent_token: string | null; archived: boolean | null };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const onlyOrg = req.nextUrl.searchParams.get("org");
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: "service_role_not_configured" });
  const now = new Date();
  const nowMs = now.getTime();
  const summary = { ok: true, dry, orgs: 0, sent: 0, skipped: 0, failed: 0, details: [] as Record<string, unknown>[] };

  let q = admin.from("organizations").select("id, booking_timezone, showing_arrival_phone").eq("outcome_text_enabled", true);
  if (onlyOrg) q = q.eq("id", onlyOrg);
  const { data: orgs, error } = await q;
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 500 });

  for (const org of (orgs ?? []) as { id: string; booking_timezone: string | null; showing_arrival_phone: string | null }[]) {
    summary.orgs++;
    try {
      const tz = org.booking_timezone || "America/Toronto";
      if (!inTextHours(now, tz)) {
        summary.details.push({ org: org.id, skipped: "outside_hours" });
        continue;
      }
      const { data: rows } = await admin
        .from("showings")
        .select("id, scheduled_at, outcome, outcome_token, outcome_text_sent_at, assigned_agent_id, lead:leads(name), property:properties(address, showing_arrival_phone)")
        .eq("organization_id", org.id)
        .is("outcome_text_sent_at", null)
        .gte("scheduled_at", new Date(nowMs - OUTCOME_TEXT_MAX_AGE_MS).toISOString())
        .lte("scheduled_at", new Date(nowMs - OUTCOME_TEXT_AFTER_MS).toISOString())
        .or("outcome.is.null,outcome.eq.scheduled");
      const due = ((rows ?? []) as unknown as Row[]).filter(
        (r) => r.scheduled_at && outcomeTextDue({ scheduledAtMs: Date.parse(r.scheduled_at), nowMs, outcome: r.outcome, sentAt: r.outcome_text_sent_at }),
      );
      if (due.length === 0) continue;

      const agentIds = [...new Set(due.map((r) => r.assigned_agent_id).filter((x): x is string => !!x))];
      const agents = new Map<string, Agent>();
      if (agentIds.length) {
        const { data: a } = await admin.from("showing_agents").select("id, phone, agent_token, archived").in("id", agentIds);
        for (const x of (a ?? []) as Agent[]) agents.set(x.id, x);
      }

      for (const r of due) {
        const prop = one(r.property);
        const agent = r.assigned_agent_id ? agents.get(r.assigned_agent_id) ?? null : null;
        const target = outcomeTextTarget({
          agentPhone: normalizePhoneE164(agent?.phone ?? null),
          agentArchived: !!agent?.archived,
          propertyArrivalPhone: normalizePhoneE164(prop?.showing_arrival_phone ?? null),
          orgArrivalPhone: normalizePhoneE164(org.showing_arrival_phone),
        });
        if (!target) {
          summary.skipped++;
          summary.details.push({ org: org.id, showing: r.id, skipped: "no_phone" });
          continue;
        }
        const links = outcomeTextLinks({
          appUrl: APP_URL,
          showingId: r.id,
          outcomeToken: r.outcome_token,
          agentToken: target.who === "agent" ? agent?.agent_token ?? null : null,
        });
        const body = outcomeTextBody({
          renterName: one(r.lead)?.name ?? null,
          whenLabel: whenLabel(r.scheduled_at!, tz),
          address: prop?.address ?? null,
          ...links,
        });
        if (dry) {
          summary.sent++;
          summary.details.push({ org: org.id, showing: r.id, to: target.who, body });
          continue;
        }
        const claim = await claimNull(admin, "showings", { id: r.id }, "outcome_text_sent_at");
        if (claim.outcome !== "claimed") {
          summary.skipped++;
          continue;
        }
        const res = await sendSms({ to: target.phone, body, organizationId: org.id });
        if (res.sent) summary.sent++;
        else {
          // Stamped anyway: one try per viewing, never a text every 15 minutes.
          summary.failed++;
          summary.details.push({ org: org.id, showing: r.id, to: target.who, failed: res.reason ?? "send_failed" });
        }
      }
    } catch (e) {
      summary.failed++;
      summary.details.push({ org: org.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return NextResponse.json(summary);
}
