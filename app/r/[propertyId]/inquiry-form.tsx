"use client";

import { AVAILABILITY_NOTE_MAX, AVAILABILITY_PILLS } from "@/lib/viewing-request";
import { timezoneLabel } from "@/lib/timezone-label";
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { HONEYPOT_FIELD } from "@/lib/public-submit-fields";
import { suggestEmailFix } from "@/lib/email-typo";
import {
  type DaySlots,
  selectedSlotIsRendered,
  visibleBookingDays,
} from "@/lib/booking";

type ScreeningQuestion = {
  id: string;
  prompt: string;
  qtype: "text" | "yesno" | "choice" | "units";
  required: boolean;
  choices: string[];
};

type MoveInPill = { label: string; value: string };

function InquirySubmitButton({
  children,
  pendingLabel,
  className,
  style,
  submitting,
}: {
  children: ReactNode;
  pendingLabel: string;
  className: string;
  style: CSSProperties;
  submitting: boolean;
}) {
  const { pending } = useFormStatus();
  const busy = pending || submitting;
  return (
    <button
      type="submit"
      disabled={busy}
      aria-busy={busy}
      className={className}
      style={style}
    >
      {busy ? pendingLabel : children}
    </button>
  );
}

export type InquiryFormProps = {
  // The submitLead server action, passed down so this client component can post
  // to it directly (progressive enhancement: the <form action> still submits).
  action: (formData: FormData) => void | Promise<void>;
  propertyId: string;
  trackedPostId: string | null;
  sourceHint?: string | null;
  utmSource?: string | null;
  leadAttributionReferrerEnabled?: boolean;
  orgName: string;
  brandBg: string;
  brandColor: string;
  timezone: string | undefined;
  days: DaySlots[];
  hasClustered: boolean;
  showError: boolean;
  /** S742b: a specific message for the error box (the limit notice). */
  errorText?: string;
  screeningEnabled: boolean;
  // Per-built-in ask toggles (S438 Slice 2). Each gates whether its fieldset
  // renders on the form; all default true so an org that never touched them
  // (every existing org) asks every built-in exactly as before.
  askIncome: boolean;
  askMovein: boolean;
  askPets: boolean;
  askOccupants: boolean;
  screeningQuestions: ScreeningQuestion[];
  incomeHintCents: number | null;
  rentMonthly: number | null;
  moveInPills: MoveInPill[];
  petFriendly: boolean;
  // S702: false when the landlord never set a pet policy. The "isn't
  // pet-friendly" note only shows for a policy that was actually set.
  petPolicySet?: boolean;
  // S629: when true, this org requires a phone number before a renter can submit
  // an inquiry/booking. Default false (surfaced from get_public_listing) so every
  // org that never flips it behaves exactly as before.
  requirePhone: boolean;
  /** S728: true only when this account's renters really get texts. */
  textsRenters?: boolean;
  /** S775: "These are group viewings..." when this rental takes several renters per time. */
  groupLine?: string | null;
};

// Tap-first renter booking form (S409 BUILD 2). Core principle: tap choices
// first, type only when necessary. Order: choose a time -> contact -> optional
// "help us prepare" pills -> confirm. It stays a real <form action={submitLead}>
// with native radio inputs for the time slots, so the server action still runs
// and a no-JS renter can still pick a time + submit; the pills/reveals/label-swap
// are the JS enhancement. Field NAMES are unchanged from the old server-rendered
// form (name/email/phone/move_in/screen_occupants/screen_pets_detail/
// screen_has_pets/screen_income/cq_<id>/notes/slot), so the submit action and the
// qualify-out RPC read exactly what they did before — this is a presentation
// reshape, not a data-model change.
export function InquiryForm({
  action,
  propertyId,
  trackedPostId,
  sourceHint,
  utmSource,
  leadAttributionReferrerEnabled = false,
  orgName,
  brandBg,
  brandColor,
  timezone,
  days,
  hasClustered,
  showError,
  errorText,
  screeningEnabled,
  askIncome,
  askMovein,
  askPets,
  askOccupants,
  screeningQuestions,
  incomeHintCents,
  rentMonthly,
  moveInPills,
  petFriendly,
  petPolicySet = true,
  requirePhone,
  textsRenters = false,
  groupLine = null,
}: InquiryFormProps) {
  const hasSlots = days.length > 0;

  // Which optional groups render in "Help us prepare" (S438 Slice 2). The
  // built-in move-in / occupants / pets pills are gated on their ask toggle;
  // income needs screening on AND its ask toggle; custom questions need screening
  // on. The "add a note" affordance always stays, so the fieldset is never empty.
  const showIncome = screeningEnabled && askIncome;
  const showCustomQuestions = screeningEnabled && screeningQuestions.length > 0;

  const [selectedSlot, setSelectedSlot] = useState("");
  const [showAllDays, setShowAllDays] = useState(false);

  // moveInChoice tracks WHICH pill is selected (by label, or "custom"); moveIn is
  // the value actually submitted (an ISO date, or "" for Flexible/none). Tracking
  // the choice separately lets "Flexible" (empty value) be visibly selected
  // without colliding with the unselected state.
  const [moveInChoice, setMoveInChoice] = useState<string | null>(null);
  const [moveIn, setMoveIn] = useState("");

  const [occupants, setOccupants] = useState("");
  const [petsChoice, setPetsChoice] = useState<string | null>(null);
  const [showNote, setShowNote] = useState(false);
  const [unitAnswers, setUnitAnswers] = useState<Record<string, string[]>>({});

  // Progressive sectional reveal (S438). Name + email are tracked so the optional
  // "Help us prepare" group and the Confirm button only drop in once the required
  // contact fields are filled; skipTime lets a renter who can't make the offered
  // times reveal the details section without picking a slot.
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [emailChecked, setEmailChecked] = useState(false);
  const emailFix = useMemo(() => suggestEmailFix(email), [email]);
  const [skipTime, setSkipTime] = useState(false);
  // S828c: when the renter can come, on a rental with no open times.
  const [avail, setAvail] = useState<string[]>([]);
  const [submitStarted, setSubmitStarted] = useState(false);
  const [refHost, setRefHost] = useState("");

  useEffect(() => {
    if (!leadAttributionReferrerEnabled || !document.referrer) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the referrer after mount so server and browser HTML match
      setRefHost("");
      return;
    }
    try {
      setRefHost(new URL(document.referrer).hostname.toLowerCase().replace(/^www\./, ""));
    } catch {
      setRefHost("");
    }
  }, [leadAttributionReferrerEnabled]);

  // Pets pill -> the two fields the action already reads. "No pets" must submit
  // an EMPTY pets_detail (a non-empty detail is what the action treats as
  // "has a pet"), and only an actual pet sets screen_has_pets.
  const petsDetail = petsChoice && petsChoice !== "No pets" ? petsChoice : "";
  const hasPet = petsChoice != null && petsChoice !== "No pets";

  const petPills = useMemo(
    () => ["No pets", "Cat", "Small dog", "Dog", "Other"],
    [],
  );
  // Labels are display-only; values must parse to an integer (parseCount rejects
  // "5+"), so the 5+ pill submits "5" into the display-only screen_occupants field.
  const occupantPills = useMemo(
    () => [
      { label: "1", value: "1" },
      { label: "2", value: "2" },
      { label: "3", value: "3" },
      { label: "4", value: "4" },
      { label: "5+", value: "5" },
    ],
    [],
  );

  const selectedSlotLabel = useMemo(() => {
    if (!selectedSlot) return null;
    for (const d of days) {
      const s = d.slots.find((x) => x.iso === selectedSlot);
      if (s) return `${d.dayLabel} · ${s.label}`;
    }
    return null;
  }, [selectedSlot, days]);

  const visibleDays = visibleBookingDays(days, showAllDays);

  // A slot selected from a day that is currently collapsed (day 4+ while
  // "More times" is closed) has its radio UNMOUNTED, so it would drop out of the
  // submitted FormData and silently downgrade a "Confirm viewing" to an inquiry.
  // Track whether the selected slot's radio is actually rendered; if not, a
  // hidden fallback below keeps it in the submission (single "slot" value: the
  // unmounted radio submits nothing, so there is no collision).
  const selectedSlotVisible = useMemo(
    () => selectedSlotIsRendered(days, showAllDays, selectedSlot),
    [days, showAllDays, selectedSlot],
  );

  const confirmLabel = !hasSlots
    ? "Request a viewing"
    : selectedSlot
      ? "Confirm viewing"
      : "Send my details";

  // Which sections are revealed (S438 progressive reveal). "Your details" appears
  // once a time is chosen, the renter opts to skip picking one, or there are no
  // times to pick. The optional "Help us prepare" group + Confirm appear once the
  // required name + email are entered. Sections stay in the DOM and toggle via a
  // collapse CLASS so the <noscript> override keeps the whole form usable with JS
  // off (a no-JS renter can still book).
  const detailsRevealed = !hasSlots || selectedSlot !== "" || skipTime;
  const prepareRevealed =
    detailsRevealed && name.trim() !== "" && email.trim() !== "";
  const stepClass = (revealed: boolean) => (revealed ? "" : "vl-step-collapsed");
  const hasRequiredQuestion =
    showCustomQuestions &&
    screeningQuestions.some(
      (q) => q.required && !(q.qtype === "units" && (q.choices?.length ?? 0) === 0),
    );

  const chipStyle = (active: boolean) =>
    active
      ? {
          borderColor: brandColor,
          background: brandColor,
          color: "#fff",
        }
      : undefined;

  const chipClass = (active: boolean) =>
    `cursor-pointer select-none rounded-full border px-3.5 py-2 text-sm transition ${
      active
        ? "font-medium shadow-sm"
        : "border-gray-300 text-gray-700 hover:border-gray-400"
    }`;

  const toggleUnitAnswer = (
    questionId: string,
    value: string,
    checked: boolean,
  ) => {
    setUnitAnswers((current) => {
      const existing = current[questionId] ?? [];
      const next = checked
        ? existing.includes(value)
          ? existing
          : [...existing, value]
        : existing.filter((item) => item !== value);
      return { ...current, [questionId]: next };
    });
  };

  return (
    <>
      {/* Progressive-reveal collapse (S438). A collapsed step is hidden for JS
          users; the <noscript> override re-shows every step so a no-JS renter
          sees and can submit the full form. */}
      <style>{`.vl-step-collapsed{display:none}`}</style>
      <noscript>
        <style>{`.vl-step-collapsed{display:revert !important}`}</style>
      </noscript>

      <h2 className="text-lg font-bold text-gray-900">
        {hasSlots ? "Book a viewing" : "Request a viewing"}
      </h2>
      <p className="mb-1 mt-1 text-sm text-gray-500">
        {hasSlots
          ? "Pick a time that works for you, or just send your details and we'll reach out."
          : "Tell us a bit about you and we'll reach out to book a time."}
      </p>
      <p className="mb-4 text-sm text-gray-500">
        This is an in-person viewing (not a phone call). You will visit the home
        at the location shown above.
      </p>
      {showError && (
        <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {errorText ?? "Sorry, something went wrong. Please try again."}
        </p>
      )}

      <form
        action={action}
        className="space-y-5"
        onSubmit={() => setSubmitStarted(true)}
      >
        <input type="hidden" name="property_id" value={propertyId} />
        {/* S742b: a field no person sees or fills. Scripts that fill every box
            trip it and get a quiet non-answer. Not a hidden input on purpose:
            bots skip type=hidden. */}
        <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
          <label htmlFor="vl-company-website">Company website</label>
          <input id="vl-company-website" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>
        {trackedPostId && (
          <input type="hidden" name="listing_post_id" value={trackedPostId} />
        )}
        {sourceHint && <input type="hidden" name="src" value={sourceHint} />}
        {leadAttributionReferrerEnabled && (
          <input type="hidden" name="ref_host" value={refHost} />
        )}
        {leadAttributionReferrerEnabled && utmSource && (
          <input type="hidden" name="utm_source" value={utmSource} />
        )}
        {/* Client-state values ride hidden inputs so the field NAMES the submit
            action reads are unchanged. */}
        <input type="hidden" name="move_in" value={moveIn} />
        <input type="hidden" name="screen_occupants" value={occupants} />
        <input type="hidden" name="screen_pets_detail" value={petsDetail} />
        {hasPet && <input type="hidden" name="screen_has_pets" value="1" />}
        {/* "Pets question was asked" sentinel (S438 Slice 2 P2 folds). Present
            exactly when the pets pills render (screening on AND ask_pets on). The
            submit action keys the pets answer off this, so: (a) a SUPPRESSED pets
            question (ask_pets=false) arrives null/unknown instead of a misleading
            "No" (screen_pets_detail is always in the DOM, so absence alone can't
            tell suppressed from answered); and (b) pets still flags when income is
            suppressed but pets is asked. Replaces the earlier screening_on
            sentinel, which couldn't distinguish suppressed-pets from no-pets. */}
        {screeningEnabled && askPets && (
          <input type="hidden" name="screen_pets_asked" value="1" />
        )}
        {/* Fallback so a slot chosen from a now-collapsed day still submits. */}
        {hasSlots && selectedSlot && !selectedSlotVisible && (
          <input type="hidden" name="slot" value={selectedSlot} />
        )}
        {(!hasSlots || skipTime) && (
          <input type="hidden" name="no_suitable_time" value="1" />
        )}
        {/* S799c: tells the landlord's email which it was: no times open at
            all, or times open and none suited. */}
        {!hasSlots && <input type="hidden" name="no_times_open" value="1" />}

        {/* STEP 1 — Choose a viewing time (primary action, first) ------------ */}
        {hasSlots && (
          <fieldset>
            <legend className="text-sm font-semibold text-gray-800">
              Choose a viewing time
            </legend>
            {timezone && (
              <p className="mb-1 mt-0.5 text-xs text-gray-400">
                All times are {timezoneLabel(timezone)}.
              </p>
            )}
            {groupLine && (
              <p className="mb-2 text-xs text-gray-500">{groupLine}</p>
            )}
            {hasClustered && (
              <p className="mb-2 text-xs text-gray-500">
                These times group your visit with other viewings at this
                building.
              </p>
            )}
            <div className="space-y-3">
              {visibleDays.map((day) => (
                <div key={day.dayKey}>
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    {day.dayLabel}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {day.slots.map((s) => {
                      const active = selectedSlot === s.iso;
                      return (
                        <label key={s.iso} className={chipClass(active)} style={chipStyle(active)}>
                          <input
                            type="radio"
                            name="slot"
                            value={s.iso}
                            checked={active}
                            onChange={() => setSelectedSlot(s.iso)}
                            className="sr-only"
                          />
                          {s.label}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {days.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllDays((v) => !v)}
                className="mt-3 text-sm font-medium underline"
                style={{ color: brandColor }}
              >
                {showAllDays ? "Show fewer times" : "More times"}
              </button>
            )}
            {!selectedSlot && !skipTime && (
              <button
                type="button"
                onClick={() => setSkipTime(true)}
                className="mt-3 block text-sm font-medium underline"
                style={{ color: brandColor }}
              >
                Can&apos;t make these times? Send your details instead →
              </button>
            )}
          </fieldset>
        )}

        {/* S828c: no open times, so the renter says when they can come in a
            few taps. Whoever books the viewing calls with the times in hand. */}
        {!hasSlots && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-gray-800">When can you come?</legend>
            <div className="flex flex-wrap gap-2">
              {AVAILABILITY_PILLS.map((label) => {
                const active = avail.includes(label);
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setAvail((cur) => (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]))
                    }
                    className={chipClass(active)}
                    style={chipStyle(active)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {avail.map((label) => (
              <input key={label} type="hidden" name="avail" value={label} />
            ))}
            <input
              name="avail_note"
              type="text"
              maxLength={AVAILABILITY_NOTE_MAX}
              placeholder="Anything else? For example: after 6 on Tuesday"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </fieldset>
        )}

        {/* STEP 2 — Your details (revealed once a time is chosen / skipped) -- */}
        <fieldset className={`space-y-3 ${stepClass(detailsRevealed)}`}>
          <legend className="text-sm font-semibold text-gray-800">
            Your details
          </legend>
          <div>
            <label htmlFor="r_name" className="mb-1 block text-sm font-medium text-gray-700">
              Full name
            </label>
            <input
              id="r_name"
              name="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="r_email" className="mb-1 block text-sm font-medium text-gray-700">
                Email
              </label>
              <input
                id="r_email"
                name="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setEmailChecked(true)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              {/* S820a: catch "gmail.comc" before the reply bounces. */}
              {emailChecked && emailFix ? (
                <p className="mt-1 text-sm text-amber-800" aria-live="polite">
                  Did you mean <span className="font-medium">{emailFix}</span>?{" "}
                  <button
                    type="button"
                    onClick={() => setEmail(emailFix)}
                    className="font-medium underline"
                  >
                    Yes, fix it
                  </button>
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="r_phone" className="mb-1 block text-sm font-medium text-gray-700">
                Phone{" "}
                {requirePhone ? (
                  <span className="font-normal text-gray-400">(required)</span>
                ) : (
                  <span className="font-normal text-gray-400">(optional)</span>
                )}
              </label>
              <input
                id="r_phone"
                name="phone"
                type="tel"
                required={requirePhone}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <span className="mt-1 block text-xs text-gray-400">
                {textsRenters
                  ? requirePhone
                    ? "We'll text you about this viewing (such as a confirmation and reminders). Reply STOP anytime to opt out."
                    : "If you share your number we may text you about this viewing (such as a confirmation and reminders). Reply STOP anytime to opt out."
                  : requirePhone
                    ? "So we can reach you about this viewing."
                    : "Optional. So we can reach you about this viewing."}
              </span>
            </div>
          </div>
        </fieldset>

        {/* STEP 3 — Help us prepare (revealed once name + email are filled) - */}
        <fieldset
          className={`space-y-4 rounded-lg border border-gray-200 bg-gray-50/60 p-4 ${stepClass(prepareRevealed)}`}
        >
          <legend className="px-1 text-sm font-medium text-gray-700">
            Help us prepare for your showing{" "}
            {/* S740: Employment (required) sat under an "(optional)" title. */}
            {!hasRequiredQuestion && (
              <span className="font-normal text-gray-400">(optional)</span>
            )}
          </legend>

          {askMovein && (
          <div>
            <p className="mb-1.5 text-sm text-gray-600">Ideal move-in</p>
            <div className="flex flex-wrap gap-2">
              {moveInPills.map((p) => {
                const active = moveInChoice === p.label;
                return (
                  <button
                    key={p.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (active) {
                        setMoveInChoice(null);
                        setMoveIn("");
                      } else {
                        setMoveInChoice(p.label);
                        setMoveIn(p.value);
                      }
                    }}
                    className={chipClass(active)}
                    style={chipStyle(active)}
                  >
                    {p.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={moveInChoice === "custom"}
                onClick={() => {
                  setMoveInChoice("custom");
                  setMoveIn("");
                }}
                className={chipClass(moveInChoice === "custom")}
                style={chipStyle(moveInChoice === "custom")}
              >
                Pick a date
              </button>
            </div>
            {moveInChoice === "custom" && (
              <input
                type="date"
                aria-label="Desired move-in date"
                value={moveIn}
                onChange={(e) => setMoveIn(e.target.value)}
                className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm sm:w-56"
              />
            )}
          </div>
          )}

          {askOccupants && (
          <div>
            <p className="mb-1.5 text-sm text-gray-600">How many people?</p>
            <div className="flex flex-wrap gap-2">
              {occupantPills.map((o) => {
                const active = occupants === o.value;
                return (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setOccupants(active ? "" : o.value)}
                    className={chipClass(active)}
                    style={chipStyle(active)}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {askPets && (
          <div>
            <p className="mb-1.5 text-sm text-gray-600">
              Pets?{" "}
              {petPolicySet && !petFriendly && (
                <span className="text-xs font-normal text-gray-400">
                  This home isn&apos;t pet-friendly, but let us know.
                </span>
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              {petPills.map((p) => {
                const active = petsChoice === p;
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPetsChoice(active ? null : p)}
                    className={chipClass(active)}
                    style={chipStyle(active)}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {/* Affordability + operator custom questions live here as a light,
              clearly-optional group (kept, not dropped, so the qualify-out RPC
              still gets income + custom answers). Income needs screening on AND
              its ask toggle (S438 Slice 2); custom questions need screening on. */}
          {(showIncome || showCustomQuestions) && (
            <div className="space-y-3 border-t border-gray-200 pt-4">
              {showIncome && (
              <div>
                <label htmlFor="r_income" className="mb-1 block text-sm text-gray-600">
                  Approximate monthly household income{" "}
                  <span className="text-gray-400">(optional)</span>
                </label>
                <div className="relative sm:w-56">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">
                    $
                  </span>
                  <input
                    id="r_income"
                    name="screen_income"
                    type="text"
                    inputMode="numeric"
                    placeholder="4,500"
                    className="w-full rounded-lg border border-gray-300 py-2 pl-7 pr-3 text-sm"
                  />
                </div>
                {incomeHintCents != null && rentMonthly != null && (
                  <span className="mt-1 block text-xs text-gray-500">
                    Tip: for a ${rentMonthly.toLocaleString()}/mo home, renters
                    often have a household income around $
                    {(incomeHintCents / 100).toLocaleString()}/mo. This is a
                    general guideline, not a strict requirement.
                  </span>
                )}
              </div>
              )}

              {showCustomQuestions && screeningQuestions.map((q) => {
                if (q.qtype === "units" && (q.choices?.length ?? 0) === 0) {
                  return null;
                }
                const selectedUnits = unitAnswers[q.id] ?? [];
                return (
                  <div key={q.id}>
                    <label htmlFor={`cq_${q.id}`} className="mb-1 block text-sm text-gray-600">
                      {q.prompt}{" "}
                      {q.required ? (
                        <span className="text-xs text-gray-500">(required)</span>
                      ) : (
                        <span className="text-gray-400">(optional)</span>
                      )}
                    </label>
                    {q.qtype === "yesno" ? (
                      <select
                        id={`cq_${q.id}`}
                        name={`cq_${q.id}`}
                        required={q.required}
                        defaultValue=""
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm sm:w-40"
                      >
                        <option value="">Select…</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    ) : q.qtype === "units" ? (
                      <div className="space-y-2">
                        <input
                          id={`cq_${q.id}`}
                          name={`cq_${q.id}`}
                          value={selectedUnits.join(", ")}
                          readOnly
                          required={q.required}
                          tabIndex={-1}
                          className="sr-only"
                        />
                        <div className="grid gap-2 sm:grid-cols-2">
                          {(q.choices ?? []).map((opt) => {
                            const checked = selectedUnits.includes(opt);
                            return (
                              <label
                                key={opt}
                                className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
                                  checked
                                    ? "border-brand bg-brand/5 text-gray-900"
                                    : "border-gray-200 text-gray-700"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    toggleUnitAnswer(q.id, opt, e.target.checked)
                                  }
                                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                                />
                                <span>{opt}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : q.qtype === "choice" ? (
                      <select
                        id={`cq_${q.id}`}
                        name={`cq_${q.id}`}
                        required={q.required}
                        defaultValue=""
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      >
                        <option value="">Select…</option>
                        {(q.choices ?? []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`cq_${q.id}`}
                        name={`cq_${q.id}`}
                        type="text"
                        required={q.required}
                        maxLength={500}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* "Anything else?" collapsed behind a link (S409 BUILD 2 spec §4). */}
          {showNote ? (
            <div>
              <label htmlFor="r_notes" className="mb-1 block text-sm text-gray-600">
                Anything you&apos;d like us to know?
              </label>
              <textarea
                id="r_notes"
                name="notes"
                rows={3}
                autoFocus
                placeholder="Questions, or anything you'd like us to know…"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowNote(true)}
              className="text-sm font-medium underline"
              style={{ color: brandColor }}
            >
              + Add a note or question
            </button>
          )}
        </fieldset>

        {/* STEP 4 — Confirm (revealed with the optional group, once contact is
            filled) ------------------------------------------------------- */}
        {/* S740 (review item 3): the button shows as soon as the details step
            does. It was hidden until name and email were typed, so a renter on
            a phone saw three boxes and no button. The browser's own required
            checks still stop an empty submit. */}
        <div className={`space-y-5 ${stepClass(detailsRevealed)}`}>
          {selectedSlotLabel && (
            <p className="text-sm text-gray-600">
              Selected viewing:{" "}
              <span className="font-semibold text-gray-900">
                {selectedSlotLabel}
              </span>
            </p>
          )}
          <InquirySubmitButton
            className="w-full rounded-lg px-4 py-2.5 font-semibold text-white shadow-sm transition hover:opacity-90"
            style={{ background: brandBg }}
            pendingLabel={selectedSlot ? "Confirming..." : "Sending..."}
            submitting={submitStarted}
          >
            {confirmLabel}
          </InquirySubmitButton>
          {!prepareRevealed && (
            <p className="-mt-2 text-center text-xs text-gray-400">
              Add your name and email to continue.
            </p>
          )}
          {prepareRevealed && hasSlots && !selectedSlot && (
            <p className="-mt-2 text-center text-xs text-gray-400">
              No time selected. We&apos;ll reach out to arrange one.
            </p>
          )}
        </div>
      </form>
    </>
  );
}
