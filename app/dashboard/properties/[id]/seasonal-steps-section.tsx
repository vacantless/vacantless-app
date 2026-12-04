import Link from "next/link";
import { saveSeasonalSteps } from "./seasonal-steps-actions";
import { MAX_STEP_PHOTOS, MAX_STEPS_CHARS, SEASONAL_STEP_ITEMS } from "@/lib/seasonal-steps";

// S859c: per-rental steps and photos for the seasonal tenant notes. Server
// component: one plain form per note, photos chosen from this rental's
// Documents (images only). Saved steps ride on the note drafted each season.

export type SeasonalStepsView = {
  eventKey: string;
  steps: string | null;
  photoDocumentIds: string[];
};

export type StepPhotoOption = { id: string; title: string };

const INPUT_CLS =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";

const FLASH: Record<string, string> = {
  saved: "Saved.",
  failed: "That did not save. Try again.",
  bad: "That note is not one we know.",
  forbidden: "Your role cannot change this rental.",
};

export function SeasonalStepsSection({
  propertyId,
  saved,
  photos,
  flash,
}: {
  propertyId: string;
  saved: SeasonalStepsView[];
  photos: StepPhotoOption[];
  flash?: string | null;
}) {
  const byKey = new Map(saved.map((s) => [s.eventKey, s]));
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Write how each job is done in this unit, once. Each season, the note to the tenant
        carries your steps and photos. A new tenant gets the same help. You check every note
        before it goes, on the Messages page. Turn each note on in{" "}
        <Link href="/dashboard/automations/every-message" className="font-medium underline">
          Every message we send
        </Link>
        .
      </p>
      {flash && FLASH[flash] ? (
        <p className="text-sm font-medium text-gray-800">{FLASH[flash]}</p>
      ) : null}
      {photos.length === 0 ? (
        <p className="text-sm text-gray-600">
          To add photos, upload them under Documents on this page first.
        </p>
      ) : null}
      {SEASONAL_STEP_ITEMS.map((item) => {
        const row = byKey.get(item.eventKey);
        const chosen = new Set(row?.photoDocumentIds ?? []);
        return (
          <details key={item.eventKey} className="rounded-lg border border-gray-200 p-3" open={!!row}>
            <summary className="cursor-pointer text-sm font-semibold text-gray-900">
              {item.label}
              {row ? (
                <span className="ml-2 text-xs font-medium text-green-700">
                  Saved{row.photoDocumentIds.length > 0 ? `, ${row.photoDocumentIds.length} photo${row.photoDocumentIds.length === 1 ? "" : "s"}` : ""}
                </span>
              ) : null}
            </summary>
            <form action={saveSeasonalSteps} className="mt-3 space-y-3">
              <input type="hidden" name="property_id" value={propertyId} />
              <input type="hidden" name="event_key" value={item.eventKey} />
              <label className="block text-xs font-medium text-gray-600">
                Steps
                <textarea
                  name="steps"
                  rows={4}
                  maxLength={MAX_STEPS_CHARS}
                  defaultValue={row?.steps ?? ""}
                  placeholder={item.hint}
                  className={`${INPUT_CLS} mt-1`}
                />
              </label>
              {photos.length > 0 ? (
                <fieldset>
                  <legend className="text-xs font-medium text-gray-600">
                    Photos, up to {MAX_STEP_PHOTOS}
                  </legend>
                  <div className="mt-1 space-y-1">
                    {photos.map((ph) => (
                      <label key={ph.id} className="flex items-center gap-2 text-sm text-gray-800">
                        <input type="checkbox" name="photo_ids" value={ph.id} defaultChecked={chosen.has(ph.id)} />
                        {ph.title}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
              >
                Save
              </button>
            </form>
          </details>
        );
      })}
    </div>
  );
}
