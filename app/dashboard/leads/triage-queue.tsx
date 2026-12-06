import { CHAT_LEAD_LIST_LINE } from "@/lib/chat-leads";
import Link from "next/link";
import {
  followUpStatus,
  followUpLabel,
  rentalClosesFollowUps,
} from "@/lib/lead-detail";
import type { LeadStatus } from "@/lib/pipeline";
import {
  triageLead,
  TRIAGE_BUCKET_ORDER,
  TRIAGE_BUCKET_LABEL,
  type TriageBucket,
} from "@/lib/lead-triage";
import { StatusSelect } from "./status-select";
import { mismatchChip } from "@/lib/screening";
import { requestNow } from "@/lib/request-time";
import { bookingLinkDisplaySource } from "@/lib/booking-link";

// S869c: "Booking link" or "Booking link, Marketplace" when the renter came
// through the account's booking link; else the saved source as before.
function queueSourceLabel(source: string, sourceDetail: string | null | undefined): string {
  const shown = bookingLinkDisplaySource(source, sourceDetail) ?? source;
  return shown === "website" ? "your Vacantless page" : shown;
}

// TriageQueue — the Inquiries triage queue (Codex design audit #4, S377).
// Replaces the flat chronological table (+ separate mobile cards) with a single
// responsive queue grouped into "Needs you now / Working / Closed" and ordered
// most-actionable first. Ordering + bucketing come from the pure triageLead();
// this file is presentation only. Works at every width (no <table>), so it
// reads as a queue on phone and desktop alike.

export type QueueLead = {
  id: string;
  name: string | null;
  email: string | null;
  source: string | null;
  /** S869c: tells the booking link apart (lib/booking-link). */
  source_detail?: string | null;
  status: LeadStatus;
  created_at: string;
  next_action_at: string | null;
  qualified_out: boolean;
  qualify_out_reasons?: string[] | null;
  property: { address: string; status?: string | null } | null;
  /** S740: an auto-reply or any outbound email or text already went out. */
  answered?: boolean;
  /** S767: saved from a chat, name only (lib/chat-leads). */
  chatOnly?: boolean;
};

// Reason-chip colour by urgency (needs-you rows only).
const REASON_CHIP: Record<string, string> = {
  "Needs a reply": "bg-brand/10 text-brand",
  "Follow-up overdue": "bg-red-100 text-red-700",
  "Follow-up due today": "bg-amber-100 text-amber-700",
};

// S840 (REVIEW-S839 step H): Agile's 331 renters made this page 1.09 MB. A
// bucket other than "Needs you now" shows its first BUCKET_PREVIEW rows, most
// actionable first, with a link to see the rest. Counts stay whole.
export const BUCKET_PREVIEW = 20;

export function TriageQueue({
  rows,
  today,
  timeZone,
  showAll = false,
  allHref = "/dashboard/leads?all=1",
}: {
  rows: QueueLead[];
  today: string;
  timeZone: string;
  /** S840: true shows every row in every bucket (?all=1). */
  showAll?: boolean;
  /** S840: the same filters with all=1 set. */
  allHref?: string;
}) {
  const nowMs = requestNow();
  const triaged = rows.map((l) => ({
    l,
    t: triageLead({
      status: l.status,
      followUp: followUpStatus(l.next_action_at, today),
      qualifiedOut: l.qualified_out,
      createdAt: l.created_at,
      nowMs,
      answered: l.answered,
      rentalClosed: rentalClosesFollowUps(l.property?.status),
    }),
  }));

  const byBucket = new Map<TriageBucket, typeof triaged>();
  for (const item of triaged) {
    const list = byBucket.get(item.t.bucket) ?? [];
    list.push(item);
    byBucket.set(item.t.bucket, list);
  }

  return (
    <div className="space-y-6">
      {TRIAGE_BUCKET_ORDER.map((bucket) => {
        const items = (byBucket.get(bucket) ?? []).sort(
          (a, b) =>
            a.t.rank - b.t.rank || b.l.created_at.localeCompare(a.l.created_at),
        );
        if (items.length === 0) return null;
        const capped = !showAll && bucket !== "needs_you" && items.length > BUCKET_PREVIEW;
        const shown = capped ? items.slice(0, BUCKET_PREVIEW) : items;
        return (
          <section key={bucket} id={bucket}>
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
              {TRIAGE_BUCKET_LABEL[bucket]}
              <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                {items.length}
              </span>
            </h3>
            <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
              {shown.map(({ l, t }) => (
                <QueueRow
                  key={l.id}
                  lead={l}
                  reason={t.reason}
                  today={today}
                  timeZone={timeZone}
                />
              ))}
            </ul>
            {capped && (
              <Link
                href={`${allHref}#${bucket}`}
                className="mt-2 inline-block text-sm font-medium text-brand hover:underline"
              >
                Show all {items.length}
              </Link>
            )}
          </section>
        );
      })}
    </div>
  );
}

function QueueRow({
  lead: l,
  reason,
  today,
  timeZone,
}: {
  lead: QueueLead;
  reason: string | null;
  today: string;
  timeZone: string;
}) {
  const fStatus = followUpStatus(l.next_action_at, today);

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/dashboard/leads/${l.id}`}
            className={`font-semibold text-gray-900 hover:text-brand ${l.name || l.email ? "notranslate" : ""}`}
            translate={l.name || l.email ? "no" : undefined}
          >
            {l.name || l.email || "Unnamed renter"}
          </Link>
          {reason && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                REASON_CHIP[reason] ?? "bg-gray-100 text-gray-600"
              }`}
            >
              {reason}
            </span>
          )}
          {/* An upcoming follow-up isn't "needs you now" but is worth a cue. */}
          {!reason && fStatus === "upcoming" && (
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">
              {followUpLabel(l.next_action_at, today)}
            </span>
          )}
          {l.qualified_out && (
            <span title={mismatchChip(l.qualify_out_reasons).title} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
              {mismatchChip(l.qualify_out_reasons).label}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-gray-500 sm:truncate">
          {l.property?.address ?? "No rental linked"}
          {l.source && (
            <span className="text-gray-400"> · via {queueSourceLabel(l.source, l.source_detail)}</span>
          )}
          <span className="text-gray-400">
            {" · "}
            {new Date(l.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })}
          </span>
        </p>
        {l.chatOnly && <p className="mt-0.5 text-xs text-blue-700">{CHAT_LEAD_LIST_LINE}</p>}
      </div>
      <div className="flex items-center gap-2 sm:shrink-0">
        <Link
          href={`/dashboard/leads/${l.id}#reply`}
          className="rounded-lg border border-brand/40 bg-brand/5 px-2.5 py-1.5 text-xs font-semibold text-brand hover:bg-brand/10"
        >
          Reply
        </Link>
        <StatusSelect
          leadId={l.id}
          status={l.status}
          label={`Stage for ${l.name || l.email || "unnamed renter"}`}
        />
      </div>
    </li>
  );
}
