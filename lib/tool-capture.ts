// ============================================================================
// S878d (PLAN-S878-FABLE-STRANGER-SYSTEM items 3 and 4; SPEC-S878-FORMS-CAPTURE).
// A visitor who finishes a free form can ask for its key dates by email. Pure:
// the reminder day per form, input checks, the consent wording, the emails
// and when each sequence email is due. The write path is
// app/api/tools/capture/route.ts; the sends are app/api/cron/tool-followups.
// Tested in scripts/test-s878d-tool-capture.ts.
//
// Two kinds of email (CASL):
// - requested: the dates now and one reminder on the day that matters. Sent
//   to everyone who pressed the button.
// - tips: three more emails over two weeks, only to people who ticked the
//   (unticked) box. Both kinds carry the sender, the mailing address and an
//   unsubscribe link; one unsubscribe stops everything.
// ============================================================================

import { createHash } from "crypto";
import { TOOL_KEYS, TOOL_LABEL, TOOL_NEXT_LINE, type ToolKey } from "@/lib/tool-next-step";

export {
  TOOL_SENDER,
  MAILING_ADDRESS,
  SITE,
  CAPTURE_HEADING,
  CAPTURE_LINE,
  TIPS_CONSENT_WORDING,
  CAPTURE_BUTTON,
  CAPTURE_FOOTNOTE,
  type CaptureDates,
} from "@/lib/tool-capture-copy";
import { MAILING_ADDRESS, SITE, type CaptureDates } from "@/lib/tool-capture-copy";

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = 86_400_000;

export function isToolKey(v: unknown): v is ToolKey {
  return typeof v === "string" && (TOOL_KEYS as readonly string[]).includes(v);
}

export function normEmail(e: string): string {
  return e.trim().toLowerCase();
}

export function emailHash(e: string): string {
  return createHash("sha256").update(normEmail(e)).digest("hex");
}

function isIso(d: unknown): d is string {
  if (typeof d !== "string" || !ISO_RE.test(d)) return false;
  const t = Date.parse(`${d}T12:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

/** Problems with a capture request; empty when it can be saved. */
export function captureProblems(input: { tool: unknown; email: unknown; dates: unknown }, today: string): string[] {
  const out: string[] = [];
  if (!isToolKey(input.tool)) out.push("tool");
  if (typeof input.email !== "string" || input.email.length > 254 || !EMAIL_RE.test(input.email.trim())) out.push("email");
  const d = (input.dates ?? {}) as Partial<CaptureDates>;
  const within = (x: string) => Math.abs(Date.parse(`${x}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) <= 3 * 366 * DAY;
  if (!isIso(d.a) || !within(d.a)) out.push("date");
  if (d.b != null && (!isIso(d.b) || !within(d.b))) out.push("date_b");
  if (input.tool === "n1" && !isIso(d.b)) out.push("date_b");
  return out;
}

/** The same calendar day a year later (Feb 29 rolls to Mar 1). */
export function addOneYear(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The reminder day for a form, or null when there is nothing to remind
 * (the day is already past). N4 and N8: the day after the termination date.
 * N12: 7 days before it (pay any compensation by then). N1: 100 days before
 * the next increase could start, a year after this one (the N1 needs 90). Lease:
 * 14 days after today (a signed copy is due within 21 days).
 */
export function reminderFor(tool: ToolKey, dates: CaptureDates, today: string): string | null {
  let day: string;
  if (tool === "n4" || tool === "n8") day = addDays(dates.a, 1);
  else if (tool === "n12") day = addDays(dates.a, -7);
  else if (tool === "n1") {
    if (!dates.b) return null;
    day = addDays(addOneYear(dates.b), -100);
  } else day = addDays(today, 14);
  return day > today ? day : null;
}

export function longDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

const DATE_A_LABEL: Record<ToolKey, string> = {
  n4: "Termination date",
  n8: "Termination date",
  n12: "Termination date",
  n1: "Give the N1 by",
  lease: "Lease start date",
};

export type ToolEmail = { subject: string; paragraphs: string[]; link?: { label: string; url: string } };

const SIGNUP_URL = (campaign: string) => `${SITE}/signup?utm_source=tool_email&utm_campaign=${campaign}`;
const TOOLS_URL = `${SITE}/tools?utm_source=tool_email&utm_campaign=tips`;
const NOT_ADVICE = "General information, not legal advice. Check your dates against the Landlord and Tenant Board's own instructions.";

/** Email 1: the dates the visitor asked for. */
export function datesEmail(tool: ToolKey, dates: CaptureDates, remindOn: string | null): ToolEmail {
  const lines = [`${DATE_A_LABEL[tool]}: ${longDate(dates.a)}`];
  if (tool === "n1" && dates.b) lines.push(`New rent starts: ${longDate(dates.b)}`);
  return {
    subject: `Your ${TOOL_LABEL[tool]} dates`,
    paragraphs: [
      `Here are the dates from the ${TOOL_LABEL[tool]} you filled in on vacantless.com.`,
      lines.join("\n"),
      TOOL_NEXT_LINE[tool],
      remindOn
        ? `We will remind you on ${longDate(remindOn)}. We did not keep anything else from your form.`
        : "We did not keep anything else from your form.",
      NOT_ADVICE,
      "If you want the rental, the tenant and these dates kept in one place, a Vacantless account is free for one rental.",
    ],
    link: { label: "Start free", url: SIGNUP_URL(`dates-${tool}`) },
  };
}

/** The one reminder, on its day. */
export function reminderEmail(tool: ToolKey, dates: CaptureDates): ToolEmail {
  const body: Record<ToolKey, string[]> = {
    n4: [
      `The termination date on your N4 was ${longDate(dates.a)}.`,
      "If the rent is still unpaid, you can now apply to the Landlord and Tenant Board with Form L1. If the tenant paid everything owed before the termination date, the notice is void and there is nothing to file.",
    ],
    n8: [
      `The termination date on your N8 was ${longDate(dates.a)}.`,
      "If the tenant is still there, you can apply to the Landlord and Tenant Board with Form L2. Paying late rent now does not cancel an N8. Check the Board's L2 instructions for the filing deadline.",
    ],
    n12: [
      `The termination date on your N12 is ${longDate(dates.a)}, one week from now.`,
      dates.flag
        ? "Compensation is owed on this notice: pay it to the tenant by the termination date."
        : "If compensation is owed on this notice, pay it to the tenant by the termination date.",
      "If the tenant has not moved out by then, you can apply with Form L2 and the declaration from the person moving in. Check the Board's L2 instructions for the filing deadline.",
    ],
    n1: [
      dates.b ? `The last rent increase started on ${longDate(dates.b)}.` : "Your last rent increase is coming up on a year.",
      dates.b
        ? `The next one can start on ${longDate(addOneYear(dates.b))} at the earliest, and the tenant must get the N1 at least 90 days before that.`
        : "The tenant must get the N1 at least 90 days before the next increase starts.",
    ],
    lease: [
      `Your lease starts on ${longDate(dates.a)}.`,
      "Give the tenant a copy of the signed lease within 21 days of signing, and keep one for yourself. The rent can first go up 12 months after the tenancy starts, with 90 days' notice on Form N1.",
    ],
  };
  return {
    subject: tool === "n1" ? "Time to plan the next rent increase" : `Reminder: your ${TOOL_LABEL[tool]}`,
    paragraphs: [...body[tool], NOT_ADVICE],
    link: tool === "n1" ? { label: "Fill the N1 free", url: `${SITE}/tools/rent-increase?utm_source=tool_email&utm_campaign=reminder` } : undefined,
  };
}

/** Tips emails 2 to 4 (only with consent). Step = the email number. */
export function tipsEmail(step: 2 | 3 | 4): ToolEmail {
  if (step === 2) {
    return {
      subject: "Three things that get a notice thrown out",
      paragraphs: [
        "Most notices that fail at the Board fail on small things.",
        "1. The wrong date. A notice sent by mail counts as given 5 days after you mail it, so count from that day.\n2. The wrong names or address. Use every tenant on the lease and the full unit address.\n3. No proof of how it was given. Write down the day and the method, and keep a copy.",
        "Our free forms work out the dates for you.",
        "General information, not legal advice.",
      ],
      link: { label: "Free Ontario forms", url: TOOLS_URL },
    };
  }
  if (step === 3) {
    return {
      subject: "When can you raise the rent next?",
      paragraphs: [
        "In Ontario, rent can go up once every 12 months, with 90 days' written notice on Form N1. The guideline is 2.1% for 2026 and 1.9% for 2027. Units first occupied after November 15, 2018 are not capped, but the 12 months and the 90 days still apply.",
        "Miss the 90 days by one day and the new rent starts later.",
        "A free Vacantless account watches the date for each tenancy and tells you when to give the notice.",
      ],
      link: { label: "Start free", url: SIGNUP_URL("tips-rent") },
    };
  }
  return {
    subject: "The next time a unit is empty",
    paragraphs: [
      "One last note from us.",
      "When a unit comes empty, the slow part is answering every renter and booking viewings. Vacantless answers each one in seconds and lets them pick a viewing time. You only show up.",
      "It is free for one rental. No card.",
      "We will not email you again, apart from the reminder you asked for.",
    ],
    link: { label: "Start free", url: SIGNUP_URL("tips-vacancy") },
  };
}

/** Days after capture each tips email is due. */
export const TIPS_DUE_DAY: Record<2 | 3 | 4, number> = { 2: 2, 3: 6, 4: 13 };

/** The tips email due now for a contact, or null. Pure. */
export function nextTipsStep(
  c: { seq_step: number; tips_consent_at: string | null; unsubscribed_at: string | null; email: string | null; created_at: string },
  now: Date,
): 2 | 3 | 4 | null {
  if (!c.tips_consent_at || c.unsubscribed_at || !c.email) return null;
  if (c.seq_step < 1 || c.seq_step >= 4) return null;
  const next = (c.seq_step + 1) as 2 | 3 | 4;
  const age = (now.getTime() - Date.parse(c.created_at)) / DAY;
  return age >= TIPS_DUE_DAY[next] ? next : null;
}

/** 9 am to 5 pm Toronto: when the follow-up emails may go out. Pure. */
export function inSendingHours(now: Date): boolean {
  const h = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(now),
  );
  return h >= 9 && h < 17;
}

export function torontoToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The HTML for a tool email, with the footer every one carries. Pure. */
export function toolEmailHtml(e: ToolEmail, footer: { askedOn: string; unsubscribeUrl: string }): string {
  const paras = e.paragraphs
    .map((p) => `<p style="margin:0 0 16px;">${esc(p).replace(/\n/g, "<br/>")}</p>`)
    .join("");
  const button = e.link
    ? `<p style="margin:8px 0 16px;"><a href="${esc(e.link.url)}" style="display:inline-block;background:#16756a;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;">${esc(e.link.label)}</a></p>`
    : "";
  const unsub = footer.unsubscribeUrl
    ? ` <a href="${esc(footer.unsubscribeUrl)}" style="color:#71717a;">Unsubscribe</a>.`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
    <div style="height:6px;background:#16756a;"></div>
    <div style="padding:28px 28px 20px;font-size:15px;line-height:1.5;">${paras}${button}</div>
    <div style="padding:14px 28px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;color:#71717a;">
      Vacantless, ${esc(MAILING_ADDRESS)}. You asked for this on vacantless.com on ${esc(footer.askedOn)}.${unsub}
    </div>
  </div>
</body></html>`;
}
