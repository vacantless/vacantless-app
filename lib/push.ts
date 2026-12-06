// S861e: phone and computer alerts (web push). Pure rules: which alert kinds
// exist, which notification events send which kind, and the short text a
// phone shows. No I/O here; lib/push-server.ts sends, scripts/test-s861-push.ts
// tests this file.

export type PushKind = "renter" | "viewing" | "emergency" | "rent_failed" | "pay_approval";

export type PushKindInfo = {
  kind: PushKind;
  /** The switch label on My settings. */
  label: string;
  /** One line under the switch. */
  hint: string;
  /** Notification events (lib/notifications.ts) that also send this alert. */
  events: readonly string[];
};

export const PUSH_KINDS: readonly PushKindInfo[] = [
  {
    kind: "renter",
    label: "A renter writes",
    hint: "A new inquiry, or a renter answers your text.",
    events: ["leasing.new_lead", "leasing.renter_text_reply"],
  },
  {
    kind: "viewing",
    label: "Viewings",
    hint: "A viewing is booked or cancelled, or the showing agent cannot make it.",
    events: [
      "leasing.viewing_booked",
      "leasing.showing_cancelled",
      "leasing.showing_cancelled_by_team",
      "leasing.agent_cant_make_it",
    ],
  },
  {
    kind: "emergency",
    label: "Emergency repairs",
    hint: "A tenant reports an emergency, or an urgent repair needs a stand-in trade.",
    events: [],
  },
  {
    kind: "rent_failed",
    label: "A rent payment fails",
    hint: "A tenant's rent debit is refused by their bank. Account owners only.",
    events: [],
  },
  {
    // S869g: the helper is at a site's Pay step and asks before paying.
    kind: "pay_approval",
    label: "A site fee needs approval",
    hint: "The helper is at a site's Pay step and asks before paying. Approvers only.",
    events: [],
  },
];

export const PUSH_KIND_SET: ReadonlySet<string> = new Set(PUSH_KINDS.map((k) => k.kind));

const EVENT_TO_KIND = new Map<string, PushKind>();
for (const k of PUSH_KINDS) for (const e of k.events) EVENT_TO_KIND.set(e, k.kind);

/** The alert kind a notification event also sends, or null for email only. */
export function pushKindForEvent(eventKey: string): PushKind | null {
  return EVENT_TO_KIND.get(eventKey) ?? null;
}

/** Keep only real kinds, once each, in the list order. */
export function cleanOffKinds(input: readonly unknown[] | null | undefined): PushKind[] {
  const want = new Set((input ?? []).filter((x): x is string => typeof x === "string"));
  return PUSH_KINDS.map((k) => k.kind).filter((k) => want.has(k));
}

/** Does this device take this kind? */
export function deviceWants(offKinds: readonly string[] | null | undefined, kind: PushKind): boolean {
  return !(offKinds ?? []).includes(kind);
}

export type PushPayload = { title: string; body: string; url: string; tag: string };

const TITLE_MAX = 80;
const BODY_MAX = 160;

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function clip(s: string, max: number): string {
  const t = oneLine(s);
  return t.length <= max ? t : `${t.slice(0, max - 3).trimEnd()}...`;
}

/** Only our own pages: a path, or a full URL on the app host made relative. */
export function safePushUrl(url: string | null | undefined): string {
  const raw = (url ?? "").trim();
  if (!raw) return "/dashboard";
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  try {
    const u = new URL(raw);
    if (/(^|\.)vacantless\.com$/i.test(u.hostname) || /\.vercel\.app$/i.test(u.hostname)) {
      return `${u.pathname}${u.search}${u.hash}` || "/dashboard";
    }
  } catch {
    // fall through
  }
  return "/dashboard";
}

/**
 * The phone's alert from an email's subject and body: the subject is the
 * title, the first non-empty body line is the text.
 */
export function pushPayloadFromEmail(args: {
  kind: PushKind;
  subject: string;
  body: string;
  url?: string | null;
}): PushPayload {
  const first = args.body
    .split("\n")
    .map((l) => oneLine(l))
    .find((l) => l.length > 0 && !/^https?:\/\//i.test(l));
  return {
    title: clip(args.subject || "Vacantless", TITLE_MAX),
    body: clip(first ?? "", BODY_MAX),
    url: safePushUrl(args.url),
    tag: args.kind,
  };
}

export function pushPayload(args: { kind: PushKind; title: string; body: string; url?: string | null }): PushPayload {
  return {
    title: clip(args.title || "Vacantless", TITLE_MAX),
    body: clip(args.body, BODY_MAX),
    url: safePushUrl(args.url),
    tag: args.kind,
  };
}

/** iPhone and iPad allow web push only from the home-screen app (iOS 16.4+). */
export function iosNeedsHomeScreen(ua: string, standalone: boolean): boolean {
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua));
  return ios && !standalone;
}
