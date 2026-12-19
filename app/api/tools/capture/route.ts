import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allowPublicSubmit, clientIpFrom } from "@/lib/public-submit-limit";
import { isBot } from "@/lib/stranger-funnel";
import {
  TIPS_CONSENT_WORDING,
  captureProblems,
  datesEmail,
  emailHash,
  longDate,
  normEmail,
  reminderFor,
  toolEmailHtml,
  torontoToday,
  type CaptureDates,
} from "@/lib/tool-capture";
import { renterUnsubscribeUrl } from "@/lib/renter-unsubscribe-server";
import { sendToolFollowupEmail } from "@/lib/email";
import type { ToolKey } from "@/lib/tool-next-step";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// S878d (SPEC-S878-FORMS-CAPTURE item 3): "Email me the dates" on a free form
// page. Saves the email, the consent proof and the dates only, sends the
// dates now, and leaves the reminder to /api/cron/tool-followups. An address
// that unsubscribed before gets nothing and the visitor sees the same answer.
export async function POST(req: NextRequest) {
  const ok = NextResponse.json({ ok: true });
  let raw: Record<string, unknown>;
  try {
    raw = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
  }
  if (isBot(req.headers.get("user-agent"))) return ok;
  if (typeof raw.website === "string" && raw.website.trim()) return ok; // honeypot

  const now = new Date();
  const today = torontoToday(now);
  const dates: CaptureDates = {
    a: String(raw.a ?? ""),
    b: raw.b == null || raw.b === "" ? null : String(raw.b),
    flag: typeof raw.flag === "boolean" ? raw.flag : null,
  };
  const problems = captureProblems({ tool: raw.tool, email: raw.email, dates }, today);
  if (problems.length) return NextResponse.json({ ok: false, reason: problems[0] }, { status: 400 });
  const tool = raw.tool as ToolKey;
  const email = normEmail(String(raw.email));
  const tips = raw.tips === true;

  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: "unavailable" }, { status: 503 });
  const gate = await allowPublicSubmit(admin, {
    ip: clientIpFrom((n) => req.headers.get(n)),
    propertyId: `tool-capture-${tool}`,
  });
  if (!gate.allowed) return NextResponse.json({ ok: false, reason: "busy" }, { status: 429 });

  const hash = emailHash(email);
  const { data: existing, error: readError } = await admin
    .from("tool_contacts")
    .select("id, unsubscribed_at, tips_consent_at, seq_step, created_at")
    .eq("email_hash", hash)
    .maybeSingle();
  if (readError) return NextResponse.json({ ok: false, reason: "unavailable" }, { status: 503 });
  if (existing?.unsubscribed_at) return ok;

  let contactId: string;
  let createdAt: string;
  if (existing) {
    contactId = existing.id as string;
    createdAt = existing.created_at as string;
    const patch: Record<string, unknown> = { email };
    if (tips && !existing.tips_consent_at) {
      patch.tips_consent_at = now.toISOString();
      patch.consent_wording = TIPS_CONSENT_WORDING;
      patch.consent_page = `/tools/${tool}`;
    }
    await admin.from("tool_contacts").update(patch).eq("id", contactId);
  } else {
    const { data: made, error } = await admin
      .from("tool_contacts")
      .insert({
        email,
        email_hash: hash,
        first_tool: tool,
        ...(tips
          ? { tips_consent_at: now.toISOString(), consent_wording: TIPS_CONSENT_WORDING, consent_page: `/tools/${tool}` }
          : {}),
      })
      .select("id, created_at")
      .single();
    if (error || !made) return NextResponse.json({ ok: false, reason: "unavailable" }, { status: 503 });
    contactId = made.id as string;
    createdAt = made.created_at as string;
  }

  const remindOn = reminderFor(tool, dates, today);
  if (remindOn) {
    await admin.from("tool_reminders").insert({
      contact_id: contactId,
      tool,
      date_a: dates.a,
      date_b: dates.b,
      flag: dates.flag,
      remind_on: remindOn,
    });
  }

  const unsubscribeUrl = renterUnsubscribeUrl(contactId, "tool");
  const mail = datesEmail(tool, dates, remindOn);
  const sent = await sendToolFollowupEmail({
    to_email: email,
    subject: mail.subject,
    html: toolEmailHtml(mail, { askedOn: longDate(createdAt.slice(0, 10)), unsubscribeUrl }),
    unsubscribe_url: unsubscribeUrl,
    step: "dates",
  });
  if (!sent.sent) return NextResponse.json({ ok: false, reason: "send_failed" }, { status: 502 });
  // The tips emails count from here (step 1 = the dates email went out).
  await admin.from("tool_contacts").update({ seq_step: 1, seq_last_at: now.toISOString() }).eq("id", contactId).lt("seq_step", 1);
  return ok;
}
