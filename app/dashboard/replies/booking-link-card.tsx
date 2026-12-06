import Link from "next/link";
import { CopyTextButton } from "@/components/copy-text-button";
import {
  BOOKING_LINK_ANDROID_STEPS,
  BOOKING_LINK_IPHONE_STEPS,
  BOOKING_LINK_MESSENGER_STEPS,
  BOOKING_LINK_NONE_OPEN_TEXT,
  BOOKING_LINK_SHORTCUT,
} from "@/lib/booking-link";

// S869c: "Your booking link". One link per account that never changes
// (lib/booking-link, app/v/[slug]). The full card sits on Quick replies; the
// short one on Today points to it.
//
// The ready reply (the "vv" shortcut, the Messenger saved reply and both Today
// buttons) carries the Marketplace link, since Marketplace chats are where it
// is used; those bookings are then told apart. Quick replies keeps a Copy for
// the plain link, for anywhere else.
export function BookingLinkCard({
  url,
  marketplaceUrl,
  marketplaceReply,
  hasOpenRentals = true,
  qr,
  variant = "full",
}: {
  /** The plain link. */
  url: string;
  /** The same link with ?from=marketplace. */
  marketplaceUrl: string;
  /** The ready reply, carrying the Marketplace link. */
  marketplaceReply: string;
  /** False when the account has no open rentals: the reply would not be true. */
  hasOpenRentals?: boolean;
  qr?: string | null;
  variant?: "full" | "short";
}) {
  const shown = url.replace(/^https?:\/\//, "");
  if (variant === "short") {
    return (
      <section className="mb-8 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-sm">
        <h2 className="font-semibold text-gray-900">Your booking link</h2>
        <p className="mt-1">One link for all your open rentals. It never changes. Paste it in your Marketplace chats.</p>
        <p className="mt-2 break-all font-mono text-xs text-gray-900">{shown}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <CopyTextButton value={marketplaceUrl} label="Copy link" />
          <CopyTextButton value={marketplaceReply} label="Copy reply with link" />
          <Link href="/dashboard/replies#booking-link" className="text-xs font-medium text-brand underline">
            Put it on your phone
          </Link>
        </div>
      </section>
    );
  }
  // The code is a picture; name it for a screen reader.
  const qrLabelled = qr ? qr.replace(/<svg\b/, '<svg role="img" aria-label="Code for your booking link"') : null;
  return (
    <section id="booking-link" className="mb-6 scroll-mt-4 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-sm">
      <h2 className="font-semibold text-gray-900">Your booking link</h2>
      <p className="mt-1">
        One link for all your open rentals. It never changes. Renters pick a rental, then book or ask for a viewing.
      </p>
      <p className="mt-2 break-all font-mono text-xs text-gray-900">{shown}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <CopyTextButton value={url} label="Copy link" />
        <a href={url} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
          Open it
        </a>
      </div>

      {hasOpenRentals ? (
        <>
          <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="font-medium text-gray-900">Your ready reply</p>
            <p className="mt-1 break-words text-gray-900">{marketplaceReply}</p>
            <div className="mt-2">
              <CopyTextButton value={marketplaceReply} label="Copy reply" />
            </div>
            <p className="mt-2 text-xs text-gray-600">
              The link in this reply tells you the booking came from Marketplace. For anywhere else, use Copy link above.
            </p>
          </div>

          <details className="mt-4">
            <summary className="cursor-pointer font-medium text-gray-900">Put it on your phone</summary>
            <p className="mt-2">
              Set it up once. Then type {BOOKING_LINK_SHORTCUT} in any chat and your reply appears.
            </p>

            <p className="mt-3 font-medium text-gray-900">On iPhone</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {BOOKING_LINK_IPHONE_STEPS.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>

            <p className="mt-3 font-medium text-gray-900">On Android, with Gboard</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {BOOKING_LINK_ANDROID_STEPS.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>

            <p className="mt-3 font-medium text-gray-900">In Messenger and Marketplace</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {BOOKING_LINK_MESSENGER_STEPS.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </details>
        </>
      ) : (
        <p className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3 text-gray-900">{BOOKING_LINK_NONE_OPEN_TEXT}</p>
      )}

      {qrLabelled ? (
        <details className="mt-4">
          <summary className="cursor-pointer font-medium text-gray-900">Show it as a code</summary>
          <div className="mt-2 h-[180px] w-[180px]" dangerouslySetInnerHTML={{ __html: qrLabelled }} />
          <p className="mt-2 text-xs text-gray-600">A renter can scan it with their phone camera.</p>
        </details>
      ) : null}
    </section>
  );
}
