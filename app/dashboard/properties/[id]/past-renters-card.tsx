// S868c: "Past renters who may fit" on the rental page. Shown only while the
// rental is available and its booking page is live. Rules: lib/past-renters-fit.ts.
import Link from "next/link";
import { sendPastRenterInvites } from "./past-renters-actions";
import { SubmitButton } from "@/components/submit-button";
import { leftOutLine, type LeftOutCounts, type PastRenterCandidate } from "@/lib/past-renters-fit";

/** Where the account's mailing address is set (Settings, Public page and brand). */
export const MAILING_ADDRESS_SETTING = "/dashboard/settings?tab=brand#mailing-address";

function flashText(flash: string | undefined): { text: string; ok: boolean } | null {
  if (!flash) return null;
  const m = /^sent-(\d+)(?:-fail-(\d+))?(?:-skip-(\d+))?$/.exec(flash);
  if (m) {
    const n = Number(m[1]);
    const f = Number(m[2] ?? 0);
    const k = Number(m[3] ?? 0);
    const base = n > 0 ? `Sent to ${n} ${n === 1 ? "renter" : "renters"}.` : "";
    const fail = f > 0 ? ` ${f} could not be sent. They may have unsubscribed, or the address may not work.` : "";
    const skip = k > 0 ? ` ${k} skipped. They got an email from you in the last 14 days.` : "";
    const text = (base + fail + skip).trim();
    return text ? { text, ok: f === 0 } : null;
  }
  switch (flash) {
    case "night":
      return { text: "Renter emails only go out in the daytime. Try again in the morning.", ok: false };
    case "none":
    case "gone":
      return { text: "Nobody left to send to for this rental.", ok: true };
    case "notavailable":
      return { text: "Mark this rental Available first.", ok: false };
    case "update":
      return { text: "Sending turns on after an update.", ok: false };
    case "forbidden":
      return { text: "You do not have permission to email renters.", ok: false };
    default:
      return null;
  }
}

function dayLabel(iso: string, timeZone: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone });
  } catch {
    return new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Toronto" });
  }
}

export function PastRentersCard({
  propertyId,
  toSend,
  sent,
  capped = [],
  leftOut,
  guardReady = true,
  hasMailingAddress = true,
  timeZone,
  flash,
}: {
  propertyId: string;
  toSend: PastRenterCandidate[];
  sent: PastRenterCandidate[];
  /** Sent another rental in the last 14 days. Shown greyed. */
  capped?: PastRenterCandidate[];
  leftOut?: LeftOutCounts;
  /** False until the invites table exists: read-only, nothing sends. */
  guardReady?: boolean;
  /** False: no mailing address on the account, so nothing sends (CASL). */
  hasMailingAddress?: boolean;
  timeZone: string;
  flash?: string;
}) {
  const msg = flashText(flash);
  const leftLine = leftOut ? leftOutLine(leftOut) : null;
  const canSend = guardReady && hasMailingAddress;
  const needAddress = guardReady && (!hasMailingAddress || flash === "noaddress");
  if (toSend.length === 0 && sent.length === 0 && capped.length === 0 && !msg && !needAddress) return null;
  return (
    <div id="past-renters" className="mb-4 scroll-mt-6 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900">Past renters who may fit</p>
        {canSend && toSend.length > 1 ? (
          <form action={sendPastRenterInvites}>
            <input type="hidden" name="property_id" value={propertyId} />
            <SubmitButton
              pendingLabel="Sending..."
              className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
            >
              Send to all {toSend.length}
            </SubmitButton>
          </form>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-gray-600">
        Renters who asked about another of your rentals in the last 6 months. Each gets one short email with this rental
        and its booking link.
      </p>
      {leftLine ? <p className="mt-1 text-xs text-gray-500">{leftLine}</p> : null}
      {!guardReady ? <p className="mt-2 text-xs text-amber-800">Sending turns on after an update.</p> : null}
      {needAddress ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Add your mailing address before you send. The law asks for it in every email like this.{" "}
          <Link href={MAILING_ADDRESS_SETTING} className="font-semibold underline">
            Add it in Settings
          </Link>
        </p>
      ) : null}

      {msg ? (
        <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>
          {msg.text}
        </p>
      ) : null}

      {toSend.length > 0 || sent.length > 0 || capped.length > 0 ? (
        <ul className="mt-3 divide-y divide-gray-100">
          {toSend.map((c) => (
            <li key={c.leadId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900">{c.name?.trim() || c.email}</p>
                <p className="text-xs text-gray-500">
                  Asked {dayLabel(c.askedAt, timeZone)}
                  {c.askedAddress ? ` about ${c.askedAddress}` : ""}
                </p>
                <p className="text-xs text-gray-700">{c.reason}</p>
              </div>
              {canSend ? (
                <form action={sendPastRenterInvites}>
                  <input type="hidden" name="property_id" value={propertyId} />
                  <input type="hidden" name="lead_id" value={c.leadId} />
                  <SubmitButton
                    pendingLabel="Sending..."
                    className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
                  >
                    Send this rental
                  </SubmitButton>
                </form>
              ) : null}
            </li>
          ))}
          {capped.map((c) => (
            <li key={c.leadId} className="flex flex-wrap items-center justify-between gap-2 py-2 opacity-60">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-700">{c.name?.trim() || c.email}</p>
                <p className="text-xs text-gray-500">{c.cappedNote}</p>
              </div>
            </li>
          ))}
          {sent.map((c) => (
            <li key={c.leadId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900">{c.name?.trim() || c.email}</p>
                <p className="text-xs text-gray-500">
                  Asked {dayLabel(c.askedAt, timeZone)}
                  {c.askedAddress ? ` about ${c.askedAddress}` : ""}
                </p>
              </div>
              <span className="text-xs font-medium text-green-700">Sent {dayLabel(c.sentAt as string, timeZone)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
