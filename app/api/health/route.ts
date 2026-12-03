import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { healthDecision } from "./logic";

// S857b: uptime check for an outside monitor. Public on purpose, so it returns
// only yes/no, the sweep age in minutes and the time. No ids, counts or errors.
export const dynamic = "force-dynamic";
export const revalidate = 0;

const DB_TIMEOUT_MS = 4000;

async function readNewestSweep(): Promise<{ dbOk: boolean; lastSweepAt: string | null }> {
  const admin = createAdminClient();
  if (!admin) return { dbOk: false, lastSweepAt: null };
  const query = Promise.resolve(
    admin.from("sweep_runs").select("ran_at").order("ran_at", { ascending: false }).limit(1),
  ).then((r) => (r.error ? null : { lastSweepAt: (r.data?.[0]?.ran_at as string | undefined) ?? null }));
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), DB_TIMEOUT_MS));
  try {
    const r = await Promise.race([query, timeout]);
    return r ? { dbOk: true, lastSweepAt: r.lastSweepAt } : { dbOk: false, lastSweepAt: null };
  } catch {
    return { dbOk: false, lastSweepAt: null };
  }
}

export async function GET() {
  const { dbOk, lastSweepAt } = await readNewestSweep();
  const { status, body } = healthDecision({ dbOk, lastSweepAt, now: new Date() });
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
