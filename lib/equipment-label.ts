// ============================================================================
// Equipment label (S864, ownership item 5). PURE: no DB, no I/O.
//
// A landlord (or the trade on a visit) photographs the label on a furnace or
// water heater; lib/asset-capture-vision reads make, model, serial and year (the
// same reader the appliance "Scan a plate" uses, S364). Nothing is saved from the
// photo: the values ride back on the URL and prefill the equipment form, and the
// owner checks them and presses Save. The photo itself is not kept.
// ============================================================================

import type { AssetDraft } from "./asset-capture";

/** Stored length limit for make / model / serial (matches the 0355 checks). */
export const EQUIPMENT_LABEL_MAX = 80;

/** Clean one typed or read value: collapse spaces, trim, cap at 80. Empty = null. */
export function labelText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\s+/g, " ").trim().slice(0, EQUIPMENT_LABEL_MAX).trim();
  return t || null;
}

/** make/model/serial from a form, ready to save. */
export function labelFieldsFromForm(formData: FormData): { make: string | null; model: string | null; serial: string | null } {
  return {
    make: labelText(formData.get("make")),
    model: labelText(formData.get("model")),
    serial: labelText(formData.get("serial")),
  };
}

export type EquipmentLabelPrefill = {
  /** "new" for the Add form, else the unit_equipment row id being edited. */
  target: string;
  make: string | null;
  model: string | null;
  serial: string | null;
  install_year: number | null;
};

const MIN_YEAR = 1950;
const MAX_YEAR = 2100;

/** The URL params a successful read sends back to the rental page. */
export function equipmentLabelToQuery(draft: AssetDraft, target: string): Record<string, string> {
  const out: Record<string, string> = { eqscan: "ok", eq_target: target };
  const make = labelText(draft.make);
  const model = labelText(draft.model);
  const serial = labelText(draft.serial);
  if (make) out.eq_make = make;
  if (model) out.eq_model = model;
  if (serial) out.eq_serial = serial;
  if (draft.kind === "plate" && draft.install_year != null) out.eq_year = String(draft.install_year);
  return out;
}

/** Read the prefill back on the rental page. Null unless a read succeeded and at
 * least one field came back. */
export function equipmentLabelFromQuery(sp: Record<string, string | undefined>): EquipmentLabelPrefill | null {
  if (sp.eqscan !== "ok") return null;
  const target = (sp.eq_target ?? "").trim();
  if (!target || !/^(new|[0-9a-f-]{36})$/i.test(target)) return null;
  const y = sp.eq_year ? parseInt(sp.eq_year, 10) : NaN;
  const p: EquipmentLabelPrefill = {
    target,
    make: labelText(sp.eq_make),
    model: labelText(sp.eq_model),
    serial: labelText(sp.eq_serial),
    install_year: Number.isFinite(y) && y >= MIN_YEAR && y <= MAX_YEAR ? y : null,
  };
  if (!p.make && !p.model && !p.serial && p.install_year == null) return null;
  return p;
}

/** The note shown after a read that did not prefill (keyed by ?eqscan=). */
export const EQUIPMENT_SCAN_NOTE: Record<string, string> = {
  unconfigured: "Reading labels isn't switched on yet. Type the details instead.",
  empty: "Couldn't read that photo. Try a sharper, straight-on shot of the label, or type the details.",
  failed: "Something went wrong reading that photo. Try again, or type the details.",
  badtype: "Please choose a photo (JPEG, PNG or WebP) of the label.",
  none: "No photo was chosen. Pick a photo of the label.",
};

/** "GSW · 6G40 · serial 1234" style summary for the equipment row. */
export function labelSummary(e: { make: string | null; model: string | null; serial: string | null }): string {
  const parts = [e.make, e.model].filter(Boolean) as string[];
  if (e.serial) parts.push(`serial ${e.serial}`);
  return parts.join(" · ");
}
