import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { claimNull, claimStep, releaseClaim } from "@/lib/claim-stamp";
import {
  inSendingHours,
  longDate,
  nextTipsStep,
  reminderEmail,
  tipsEmail,
  toolEmailHtml,
  torontoToday,
} from "@/lib/tool-capture";
import { renterUnsubscribeUrl } from "@/lib/renter-unsubscribe-server";
import { sendToolFollowupEmail } from "@/lib/email";
import type { ToolKey } from "@/lib/tool-next-step";

// S878d (SPEC-S878-FORMS-CAPTURE item 4): the one reminder on its day, and
// the three tips emails to people who ticked the box. Hourly sweep; sends
// only 9 am to 5 pm Toronto. Each send is claimed first (lib/claim-stamp) and
// released if Brevo refuses it. Also clears old rows: sent reminders after
// 30 days, and contacts with no sign of interest after 24 months.
// ?dry=1 lists what would be sent without sending.

export const maxDuration = 60;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

type Contact = {
  id: string;
  email: string | null;
  tips_consent_at: string | null;
  unsubscribed_at: string | null;
  seq_step: number;
  created_at: string;
};

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: "service_role_not_configured" });
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const now = new Date();
  const today = torontoToday(now);

  // Housekeeping first; it does not depend on the hour.
  if (!dry) {
    await admin.from("tool_reminders").delete().lt("sent_at", new Date(now.getTime() - 30 * 86_400_000).toISOString());
    await admin
      .from("tool_contacts")
      .delete()
      .lt("created_at", new Date(now.getTime() - 730 * 86_400_000).toISOString());
  }
  if (!inSendingHours(now)) return NextResponse.json({ ok: true, dry, sent: 0, reason: "outside_hours" });

  const details: Record<string, unknown>[] = [];
  let sent = 0;

  // 1. Reminders due today or earlier.
  const { data: due, error: dueError } = await admin
    .from("tool_reminders")
    .select("id, tool, date_a, date_b, flag, remind_on, contact:tool_contacts(id, email, unsubscribed_at, created_at)")
    .is("sent_at", null)
    .lte("remind_on", today)
    .limit(100);
  if (dueError) return NextResponse.json({ ok: false, reason: `reminders:${dueError.message}` });
  for (const r of (due ?? []) as unknown as {
    id: string;
    tool: ToolKey;
    date_a: string;
    date_b: string | null;
    flag: boolean | null;
    contact: { id: string; email: string | null; unsubscribed_at: string | null; created_at: string } | null;
  }[]) {
    const c = r.contact;
    if (!c?.email || c.unsubscribed_at) {
      if (!dry) await admin.from("tool_reminders").update({ sent_at: now.toISOString() }).eq("id", r.id).is("sent_at", null);
      details.push({ reminder: r.id, skipped: "unsubscribed" });
      continue;
    }
    if (dry) {
      details.push({ reminder: r.id, tool: r.tool, would_send: true });
      continue;
    }
    const claim = await claimNull(admin as never, "tool_reminders", { id: r.id }, "sent_at");
    if (claim.outcome !== "claimed") continue;
    const unsubscribeUrl = renterUnsubscribeUrl(c.id, "tool");
    const mail = reminderEmail(r.tool, { a: r.date_a, b: r.date_b, flag: r.flag });
    const res = await sendToolFollowupEmail({
      to_email: c.email,
      subject: mail.subject,
      html: toolEmailHtml(mail, { askedOn: longDate(c.created_at.slice(0, 10)), unsubscribeUrl }),
      unsubscribe_url: unsubscribeUrl,
      step: `reminder_${r.tool}`,
    });
    if (res.sent) sent++;
    else await releaseClaim(admin as never, "tool_reminders", { id: r.id }, { sent_at: null });
    details.push({ reminder: r.id, sent: res.sent, reason: res.reason });
  }

  // 2. Tips emails, only with consent.
  const { data: contacts, error: cError } = await admin
    .from("tool_contacts")
    .select("id, email, tips_consent_at, unsubscribed_at, seq_step, created_at")
    .not("tips_consent_at", "is", null)
    .is("unsubscribed_at", null)
    .gte("seq_step", 1)
    .lt("seq_step", 4)
    .limit(200);
  if (cError) return NextResponse.json({ ok: false, reason: `contacts:${cError.message}` });
  for (const c of (contacts ?? []) as Contact[]) {
    const step = nextTipsStep(c, now);
    if (!step || !c.email) continue;
    if (dry) {
      details.push({ contact: c.id, would_send_step: step });
      continue;
    }
    const claim = await claimStep(admin as never, "tool_contacts", { id: c.id }, "seq_step", step, {
      seq_last_at: now.toISOString(),
    });
    if (claim.outcome !== "claimed") continue;
    const unsubscribeUrl = renterUnsubscribeUrl(c.id, "tool");
    const mail = tipsEmail(step);
    const res = await sendToolFollowupEmail({
      to_email: c.email,
      subject: mail.subject,
      html: toolEmailHtml(mail, { askedOn: longDate(c.created_at.slice(0, 10)), unsubscribeUrl }),
      unsubscribe_url: unsubscribeUrl,
      step: `tips_${step}`,
    });
    if (res.sent) sent++;
    else await releaseClaim(admin as never, "tool_contacts", { id: c.id }, { seq_step: step - 1 });
    details.push({ contact: c.id, step, sent: res.sent, reason: res.reason });
  }

  return NextResponse.json({ ok: true, dry, sent, details });
}
