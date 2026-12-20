"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setSelectedOrg } from "@/app/dashboard/org-actions";

// S879c: shown instead of a record page that belongs to another account of
// this login. Switches once, by itself, then reloads the page in that account.
// The button is there if the switch does not happen (no script, slow phone).
export function OpenInOwnAccount({ orgId, orgName, fromName }: { orgId: string; orgName: string; fromName: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const tried = useRef(false);

  function open() {
    start(async () => {
      try {
        await setSelectedOrg(orgId);
        router.refresh();
      } catch {
        setFailed(true);
      }
    });
  }

  useEffect(() => {
    if (tried.current) return;
    tried.current = true;
    open();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- switch once on arrival
  }, []);

  return (
    <div role="status" className="mx-auto max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-6">
      <h1 className="text-base font-semibold text-gray-900">Opening this in {orgName}</h1>
      <p className="mt-2 text-sm leading-relaxed text-gray-700">
        This belongs to {orgName}, and you were in {fromName}. Switching now, so everything you press here
        is saved to {orgName}.
      </p>
      <button
        type="button"
        onClick={open}
        disabled={pending}
        className="mt-4 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm disabled:opacity-60"
      >
        {pending ? "Switching…" : `Open in ${orgName}`}
      </button>
      {failed && <p className="mt-2 text-sm text-red-700">That did not switch. Use Switch client in the menu.</p>}
    </div>
  );
}
