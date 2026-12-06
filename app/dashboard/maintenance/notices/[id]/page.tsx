import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCapability } from "@/lib/membership";
import { getCurrentOrg } from "@/lib/org";

export const dynamic = "force-dynamic";

// S864: print the latest notice for each unit of a building visit that could
// not be emailed (no written email consent), to post on the door or hand over.
// RLS scopes the read to the caller's account.
export default async function PrintNoticesPage(props: { params: Promise<{ id: string }> }) {
  await requireCapability("manage_work_orders", "/dashboard/maintenance?sched=forbidden");
  const org = await getCurrentOrg();
  if (!org) notFound();
  const { id } = await props.params;
  const supabase = createClient();
  const { data } = await supabase
    .from("entry_notices")
    .select("unit_id, kind, method, subject, body, created_at")
    .eq("appointment_id", id)
    .order("created_at", { ascending: true });
  const latest = new Map<string, { kind: string; method: string; subject: string; body: string; created_at: string }>();
  for (const n of (data ?? []) as { unit_id: string | null; kind: string; method: string; subject: string; body: string; created_at: string }[]) {
    if (n.unit_id && n.kind !== "move_ask" && n.kind !== "heads_up" && n.kind !== "added_ask") latest.set(n.unit_id, n);
  }
  // S866: the under-24-hour message about an added job prints on its own page,
  // after the unit's notice; it never replaces the notice.
  const addedAsks = ((data ?? []) as { unit_id: string | null; kind: string; method: string; subject: string; body: string; created_at: string }[])
    .filter((n) => n.kind === "added_ask" && n.method === "print");
  const toPrint = [...[...latest.values()].filter((n) => n.method === "print"), ...addedAsks];
  if (toPrint.length === 0) {
    return <main className="mx-auto max-w-2xl p-8 text-sm text-gray-600">Nothing to print: every unit was emailed.</main>;
  }
  return (
    <main className="mx-auto max-w-2xl p-8">
      <p className="mb-6 text-xs text-gray-500 print:hidden">Print this page. Each notice is on its own page. Post it on the unit door or hand it over, and note the date and time you did.</p>
      {toPrint.map((n, i) => (
        <section key={i} className="mb-10 break-after-page whitespace-pre-wrap text-sm leading-6 text-gray-900">
          <h1 className="mb-4 text-lg font-semibold">{n.subject}</h1>
          {n.body}
        </section>
      ))}
    </main>
  );
}
