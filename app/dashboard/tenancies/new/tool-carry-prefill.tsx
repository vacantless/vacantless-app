"use client";

import { useEffect, useState } from "react";
import { CARRY_KEY, CARRY_TOOL_LABEL, carryNotes, type ToolCarry } from "@/lib/tool-carry";
import { readCarry } from "@/components/tool-carry-store";

// S879a (Fable item 6): fills the new-tenancy form from the free form the
// landlord used before signing up. Every field stays editable; nothing is saved
// until they press the form's own save. The browser copy is removed when the
// form is sent, so it is used once.
function setField(form: HTMLFormElement, name: string, value: string, index = 0) {
  const el = form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)[index];
  if (!el || !value || el.value) return;
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2) : "");

export function ToolCarryPrefill({ formId }: { formId: string }) {
  const [carry, setCarry] = useState<ToolCarry | null>(null);

  useEffect(() => {
    const c = readCarry();
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!c || !form) return;
    setField(form, "new_property_address", c.address);
    setField(form, "start_date", c.startDate ?? "");
    setField(form, "end_date", c.endDate ?? "");
    setField(form, "rent", dollars(c.rentCents));
    setField(form, "deposit", dollars(c.depositCents));
    c.tenantNames.forEach((n, i) => setField(form, "tenant_name", n, i));
    setField(form, "notes", carryNotes(c));
    const hidden = form.querySelector<HTMLInputElement>('input[name="last_rent_increase_date"]');
    if (hidden && c.lastIncreaseDate) hidden.value = c.lastIncreaseDate;
    const clear = () => {
      try {
        window.localStorage.removeItem(CARRY_KEY);
      } catch {
        /* nothing to clear */
      }
    };
    form.addEventListener("submit", clear);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser storage after mount so server and browser HTML match
    setCarry(c);
    return () => form.removeEventListener("submit", clear);
  }, [formId]);

  if (!carry) return null;
  return (
    <p className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
      Filled in from your {CARRY_TOOL_LABEL[carry.tool]} form. Check it, add the lease start date if it is blank, and save.
      {carry.lastIncreaseDate ? ` The rent clock will count from ${carry.lastIncreaseDate}.` : ""}
    </p>
  );
}
