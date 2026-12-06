// S868e: the Fill pack on the rental page. Buy (at the Free cap, at Set Live),
// and the pack's state with its one free extension. Server component: the
// forms post to server actions that re-check everything.
import { startFillPackCheckout, extendFillPack } from "@/app/dashboard/billing/actions";
import {
  FILL_PACK_COPY,
  canExtendFillPackFree,
  isFillPackActive,
  type FillPackRow,
} from "@/lib/fill-pack";

const FLASH: Record<string, { tone: "ok" | "warn"; text: string }> = {
  paid: { tone: "ok", text: "Thanks. Your Fill pack starts as soon as Stripe confirms the payment, usually within a minute. Then use Set Live." },
  cancel: { tone: "warn", text: "No payment was taken. The rental is as it was." },
  extended: { tone: "ok", text: "Done. Your Fill pack runs 30 more days, free." },
  active: { tone: "warn", text: "This rental already has a Fill pack running." },
  noextend: { tone: "warn", text: "This Fill pack can't be extended. The free extension is used once per pack." },
  unavailable: { tone: "warn", text: "The Fill pack isn't on sale yet. Nothing was charged." },
  forbidden: { tone: "warn", text: "Only the account owner can buy or change a Fill pack." },
  error: { tone: "warn", text: "Something went wrong. Nothing was charged. Try again." },
};

function day(v: string | Date): string {
  const d = v instanceof Date ? v : new Date(v);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", month: "long", day: "numeric" }).format(d);
}

export function FillPackBuy({ propertyId }: { propertyId: string }) {
  return (
    <form action={startFillPackCheckout} className="mt-2 border-t border-amber-200 pt-2">
      <input type="hidden" name="property_id" value={propertyId} />
      <p>
        Or put just this rental live with a <strong>Fill pack</strong>: {FILL_PACK_COPY.short}. {FILL_PACK_COPY.kijiji}{" "}
        {FILL_PACK_COPY.refund}
      </p>
      <button
        type="submit"
        className="mt-2 rounded-md bg-[var(--color-primary)] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)]"
      >
        {FILL_PACK_COPY.buy}
      </button>
    </form>
  );
}

export function FillPackStatus({
  propertyId,
  pack,
  flash,
  canExtend,
}: {
  propertyId: string;
  pack: FillPackRow | null;
  flash: string | null;
  canExtend: boolean;
}) {
  const f = flash ? FLASH[flash] : undefined;
  const now = new Date();
  const active = isFillPackActive(pack, now);
  const extendable = canExtend && canExtendFillPackFree(pack, now);
  if (!f && !pack) return null;
  if (!f && pack && !active && !extendable) return null;
  return (
    <div className="mb-4 space-y-2">
      {f && (
        <p
          className={`rounded-lg border px-4 py-2 text-sm ${
            f.tone === "ok" ? "border-green-200 bg-green-50 text-green-800" : "border-amber-200 bg-amber-50 text-amber-800"
          }`}
        >
          {f.text}
        </p>
      )}
      {pack && (active || extendable) && (
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-800">
          <p>
            <strong>Fill pack</strong>{" "}
            {active ? `runs until ${day(pack.ends_at)}.` : `ended ${day(pack.ends_at)}.`}{" "}
            {pack.extended ? "The free extension is used." : "Not rented by then? Take 30 more days, free, once."}
          </p>
          {extendable && (
            <form action={extendFillPack} className="mt-2">
              <input type="hidden" name="property_id" value={propertyId} />
              <button
                type="submit"
                className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold hover:bg-gray-50"
              >
                Add 30 days, free
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
