"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { SubmitButton } from "@/components/submit-button";
import {
  PRIMARY_ACTION_CLASS,
  SECONDARY_ACTION_CLASS,
} from "@/components/ui";
import {
  buildChannelReadiness,
  type ChannelReadiness,
} from "@/lib/channel-readiness";
import {
  AC_TYPE_OPTIONS,
  AMENITY_KEYS,
  AMENITY_LABELS,
  DOG_SIZE_OPTIONS,
  HEATING_TYPE_LABELS,
  HEATING_TYPE_OPTIONS,
  LAUNDRY_OPTIONS,
  LEASE_TERM_OPTIONS,
  PARKING_TYPE_LABELS,
  PARKING_TYPE_OPTIONS,
  SMOKING_OPTIONS,
  STRUCTURE_TYPE_OPTIONS,
  UNIT_TYPE_OPTIONS,
  acTypeLabel,
  dogSizeLabel,
  laundryLabel,
  leaseTermLabel,
  smokingLabel,
  structureTypeLabel,
  unitTypeLabel,
} from "@/lib/property-features";
import { assembleDocumentText, type PdfTextItemLike } from "@/lib/pdf-text";
import {
  EMPTY_ADD_PROPERTY_V2_DRAFT,
  buildAddPropertyV2ReadinessInput,
  listingLooksAgentListed,
  type AddPropertyV2Draft,
} from "@/lib/add-property-v2";
import {
  createPropertyV2,
  draftAddPropertyV2Description,
  geocodeSuggest,
  prefillAddPropertyV2,
} from "../actions";
import type { GeocodeSuggestion } from "@/lib/geocode";
import { mergeAddressSuggestion } from "@/lib/address-merge";
import { POSTING_ADDON_HREF, POSTING_ADDON_NOTE, POSTING_ADDON_ON_SALE } from "@/lib/billing";
import { PHOTO_SAVE_BUDGET_BYTES, saveFailedMessage, shrinkPhotos, tooBigToSaveMessage } from "@/lib/photo-shrink";

// S827b: the save always leaves this page when it works. If it stops pending
// and we are still here, it did not go through (a 413 showed nothing at all).
function SaveWatcher({ onFail }: { onFail: () => void }) {
  const { pending } = useFormStatus();
  const wasPending = useRef(false);
  useEffect(() => {
    if (pending) {
      wasPending.current = true;
      return;
    }
    if (!wasPending.current) return;
    wasPending.current = false;
    const t = setTimeout(onFail, 2500);
    return () => clearTimeout(t);
  }, [pending, onFail]);
  return null;
}

const PDF_WORKER_SRC = "/pdf.worker.min.mjs";
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 30;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_FILES = 4;
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";

let workerConfigured = false;

async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  if (!workerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;
    workerConfigured = true;
  }
  return pdfjs;
}

function inputClass(extra = "") {
  return `w-full rounded-lg border border-gray-300 px-3 py-2 text-sm ${extra}`;
}

function selectClass(extra = "") {
  return `w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm ${extra}`;
}

function setValue<K extends keyof AddPropertyV2Draft>(
  current: AddPropertyV2Draft,
  key: K,
  value: AddPropertyV2Draft[K],
): AddPropertyV2Draft {
  return { ...current, [key]: value };
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <label className="block" htmlFor={htmlFor}>
      <span className="mb-1 block text-xs font-medium text-gray-600">
        {label}
      </span>
      {children}
    </label>
  );
}

// S700 (dress rehearsal F4): this panel listed WhatsApp, LinkedIn and Snapchat
// as green "Ready" while the Get online tab calls them Coming soon. Show only
// the sites a new customer can actually use today.
const READINESS_SHOWN = new Set<ChannelReadiness["channel"]>([
  "vacantless_page",
  "kijiji",
  "facebook_marketplace",
  "rentals_ca",
  "zumper",
  "facebook_page",
  "instagram",
]);

// S733: the missing item that lives in Settings, not in this form. It opens in a
// new tab so the unsaved rental is not lost.
const CONTACT_PHONE_HREF = "/dashboard/settings?tab=brand#public-contact-phone";
const isContactPhoneItem = (item: string) => /contact phone/i.test(item);

function MissingList({ items }: { items: string[] }) {
  return (
    <>
      {items.map((item, i) => (
        <span key={item}>
          {i > 0 ? ", " : ""}
          {isContactPhoneItem(item) ? (
            <a
              href={CONTACT_PHONE_HREF}
              target="_blank"
              rel="noopener"
              className="font-semibold underline"
            >
              Contact phone, add it in Settings
            </a>
          ) : (
            item
          )}
        </span>
      ))}
    </>
  );
}

function ReadinessMeter({
  entries: allEntries,
  postingAddonChannels = [],
}: {
  entries: ChannelReadiness[];
  /** S733: sites only the Posting add-on posts, for an org without it. */
  postingAddonChannels?: readonly string[];
}) {
  const entries = allEntries.filter((entry) => READINESS_SHOWN.has(entry.channel));
  return (
    <aside className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm lg:sticky lg:top-20">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">
            Where it can be posted
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-gray-500">
            You can save now. Add the missing items later.
          </p>
        </div>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
          Live preview
        </span>
      </div>
      <div className="space-y-3">
        {entries.map((entry) => (
          <div
            key={entry.channel}
            className="rounded-lg border border-gray-100 bg-gray-50/70 p-3"
          >
            {postingAddonChannels.includes(entry.channel) ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-gray-900">{entry.label}</p>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                    {POSTING_ADDON_ON_SALE ? "Posting add-on" : "Your own ad"}
                  </span>
                </div>
                {/* S868f: Posting is offered only while it is on sale. */}
                {POSTING_ADDON_ON_SALE ? (
                  <p className="mt-2 text-xs leading-relaxed text-gray-500">
                    We post it for you with the{" "}
                    <a
                      href={POSTING_ADDON_HREF}
                      target="_blank"
                      rel="noopener"
                      className="font-semibold underline"
                    >
                      Posting add-on
                    </a>
                    .
                  </p>
                ) : (
                  <p className="mt-2 text-xs leading-relaxed text-gray-500">{POSTING_ADDON_NOTE}</p>
                )}
              </>
            ) : (
            <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-gray-900">{entry.label}</p>
              <span
                className={
                  entry.status === "ready"
                    ? "rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700"
                    : entry.status === "missing_recommended"
                      ? "rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700"
                      : "rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700"
                }
              >
                {entry.status === "ready"
                  ? "Ready"
                  : entry.status === "missing_recommended"
                    ? "Improve"
                    : "Needs"}
              </span>
            </div>
            {entry.advisoryOnly && (
              <p className="mt-1 text-xs text-gray-500">
                Advisory only; MLS decisions stay outside this checklist.
              </p>
            )}
            {entry.missingRequired.length > 0 && (
              <p className="mt-2 text-xs leading-relaxed text-red-700">
                Needs: <MissingList items={entry.missingRequired} />
              </p>
            )}
            {entry.missingRequired.length === 0 &&
              entry.missingRecommended.length > 0 && (
                <p className="mt-2 text-xs leading-relaxed text-amber-700">
                  Improves reach: <MissingList items={entry.missingRecommended} />
                </p>
              )}
            </>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}

function ToggleChip({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={
        active
          ? "inline-flex items-center rounded-full border border-brand bg-brand/10 px-3 py-1.5 text-sm font-medium text-brand"
          : "inline-flex items-center rounded-full border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
      }
    >
      {children}
    </span>
  );
}

// S724 (V251-08): a blank field takes the standard policy, so say what it will be.
function inheritOptionLabel(policyValue: string | null | undefined): string {
  return policyValue ? `Standard policy: ${policyValue}` : "Not specified";
}

export function AddPropertyV2Form({
  availabilityWindowCount,
  replyToEmail,
  contactPhone,
  aiImageImportEnabled,
  defaultForRentBy = "owner",
  policyDefaults = {},
  hiddenReadinessChannels = [],
  postingAddonChannels = [],
}: {
  availabilityWindowCount: number;
  replyToEmail: string | null;
  contactPhone: string | null;
  aiImageImportEnabled: boolean;
  /** S724 (V251-02): the org's "Listed by" setting; agents list as a professional. */
  defaultForRentBy?: "owner" | "professional";
  /** S724 (V251-08): the standard policy a blank field inherits, shown before saving. */
  policyDefaults?: { lease_term?: string | null; smoking?: string | null; ac_type?: string | null };
  /** S705: readiness rows for sites this org cannot use (Marketplace and
   *  Rentals.ca outside Agile), dropped from the panel. */
  hiddenReadinessChannels?: readonly string[];
  /** S733: Kijiji, Rentals.ca and Zumper when the org has no Posting add-on. */
  postingAddonChannels?: readonly string[];
}) {
  const [mode, setMode] = useState<"import" | "fresh">("fresh");
  const [draft, setDraft] = useState<AddPropertyV2Draft>(
    EMPTY_ADD_PROPERTY_V2_DRAFT,
  );
  const [listingText, setListingText] = useState("");
  const [photoCount, setPhotoCount] = useState(0);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [imageCount, setImageCount] = useState(0);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);
  const [descriptionMessage, setDescriptionMessage] = useState<string | null>(
    null,
  );
  const [addressCoords, setAddressCoords] = useState({
    latitude: "",
    longitude: "",
  });
  // S724 (V251-03): what picking a suggestion kept from the typed address.
  const [addressNote, setAddressNote] = useState<string | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<
    GeocodeSuggestion[]
  >([]);
  const [geocodeActive, setGeocodeActive] = useState(false);
  const [activeAddressIndex, setActiveAddressIndex] = useState(-1);
  const [isImportPending, startImportTransition] = useTransition();
  const [isDescriptionPending, startDescriptionTransition] = useTransition();
  const [isAddressPending, startAddressTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const addressDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const addressQueryRef = useRef("");

  const readiness = useMemo(
    () =>
      buildChannelReadiness(
        buildAddPropertyV2ReadinessInput(draft, {
          photoCount,
          availabilityWindowCount,
          replyToEmail,
          contactPhone,
        }),
      ),
    [availabilityWindowCount, contactPhone, draft, photoCount, replyToEmail],
  );

  function update<K extends keyof AddPropertyV2Draft>(
    key: K,
    value: AddPropertyV2Draft[K],
  ) {
    setDraft((current) => setValue(current, key, value));
  }

  useEffect(() => {
    return () => {
      if (addressDebounceRef.current) clearTimeout(addressDebounceRef.current);
    };
  }, []);

  function clearAddressSuggestions() {
    setAddressSuggestions([]);
    setActiveAddressIndex(-1);
  }

  function queueAddressSuggestions(value: string) {
    if (addressDebounceRef.current) clearTimeout(addressDebounceRef.current);
    const query = value.trim();
    addressQueryRef.current = query;
    if (query.length < 3) {
      clearAddressSuggestions();
      return;
    }
    addressDebounceRef.current = setTimeout(() => {
      const requested = query;
      startAddressTransition(async () => {
        const result = await geocodeSuggest(requested);
        if (addressQueryRef.current !== requested) return;
        if (!result.ok || result.suggestions.length === 0) {
          clearAddressSuggestions();
          return;
        }
        setAddressSuggestions(result.suggestions.slice(0, 6));
        setGeocodeActive(true);
        setActiveAddressIndex(-1);
      });
    }, 250);
  }

  function updateAddress(value: string) {
    setAddressNote(null);
    setAddressCoords({ latitude: "", longitude: "" });
    update("address", value);
    queueAddressSuggestions(value);
  }

  function selectAddressSuggestion(suggestion: GeocodeSuggestion) {
    if (addressDebounceRef.current) clearTimeout(addressDebounceRef.current);
    const merged = mergeAddressSuggestion(draft.address, suggestion.label);
    update("address", merged.address);
    setAddressNote(
      merged.postalConflict
        ? `Kept your postal code ${merged.postalConflict.typed}. The suggestion had ${merged.postalConflict.suggested}. Check which is right.`
        : merged.keptUnit
          ? `Kept ${merged.keptUnit.word} ${merged.keptUnit.value} from what you typed.`
          : null,
    );
    setAddressCoords({
      latitude: suggestion.latitude == null ? "" : String(suggestion.latitude),
      longitude: suggestion.longitude == null ? "" : String(suggestion.longitude),
    });
    addressQueryRef.current = merged.address;
    clearAddressSuggestions();
  }

  function handleAddressKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (addressSuggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveAddressIndex((current) =>
        current + 1 >= addressSuggestions.length ? 0 : current + 1,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveAddressIndex((current) =>
        current <= 0 ? addressSuggestions.length - 1 : current - 1,
      );
    } else if (e.key === "Enter" && activeAddressIndex >= 0) {
      e.preventDefault();
      selectAddressSuggestion(addressSuggestions[activeAddressIndex]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      clearAddressSuggestions();
    }
  }

  // S827b: photographer files are 2 to 3 MB each and the save refuses more than
  // about 4.5 MB in total. Make them smaller here, before the save, and say so.
  async function photosPicked(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    setPhotoMessage(null);
    if (picked.length === 0) {
      setPhotoCount(0);
      return;
    }
    setPhotoBusy(true);
    try {
      const result = await shrinkPhotos(picked);
      if (result.message) {
        const dt = new DataTransfer();
        for (const f of result.files) dt.items.add(f);
        input.files = dt.files;
        setPhotoMessage(result.message);
      }
      setPhotoCount(input.files?.length ?? 0);
    } catch {
      setPhotoCount(picked.length);
      setPhotoMessage("These photos are large. If the save fails, save without photos and add them on the rental's page.");
    } finally {
      setPhotoBusy(false);
    }
  }

  function applyPrefill(formData: FormData, sourceText?: string) {
    setImportMessage(null);
    startImportTransition(async () => {
      const result = await prefillAddPropertyV2(formData);
      if (!result.ok) {
        setImportMessage(result.message);
        return;
      }
      setDraft((current) => ({
        ...current,
        ...result.draft,
        amenities: result.draft.amenities,
      }));
      setAddressCoords({ latitude: "", longitude: "" });
      clearAddressSuggestions();
      // S827b: an MLS sheet or realtor.ca page means an agent listed it.
      if (listingLooksAgentListed(sourceText)) {
        const listedBy = formRef.current?.querySelector<HTMLSelectElement>('select[name="for_rent_by"]');
        if (listedBy) listedBy.value = "professional";
      }
      setMode("fresh");
      setImportMessage(
        `Prefilled ${result.filledFields.length} fields from ${
          result.source === "images" ? "images" : "the listing"
        }.`,
      );
    });
  }

  async function readPdf(file: File) {
    const looksPdf =
      file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!looksPdf) {
      setPdfMessage("Choose a PDF data sheet, or paste the listing text.");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setPdfMessage("That PDF is too large. Paste the listing text instead.");
      return;
    }

    setPdfMessage(`Reading ${file.name}...`);
    try {
      const pdfjs = await loadPdfJs();
      const data = new Uint8Array(await file.arrayBuffer());
      const doc = await pdfjs.getDocument({ data }).promise;
      const pageCount = Math.min(doc.numPages, MAX_PAGES);
      const pages: PdfTextItemLike[][] = [];
      const linkUrls: string[] = [];
      for (let p = 1; p <= pageCount; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        pages.push(
          (content.items as Array<Partial<PdfTextItemLike>>).filter(
            (it): it is PdfTextItemLike => typeof it.str === "string",
          ),
        );
        try {
          const annots = (await page.getAnnotations()) as Array<{
            subtype?: string;
            url?: string;
          }>;
          for (const a of annots) {
            if (a.subtype === "Link" && typeof a.url === "string" && a.url) {
              linkUrls.push(a.url);
            }
          }
        } catch {
          /* no annotations */
        }
      }
      const assembled = [
        assembleDocumentText(pages),
        ...Array.from(new Set(linkUrls)),
      ]
        .filter((s) => s.trim().length > 0)
        .join("\n");
      if (!assembled.trim()) {
        setPdfMessage("Couldn't read text from that PDF.");
        return;
      }
      setListingText(assembled);
      setPdfMessage(`Read ${file.name}. Filling in the form.`);
      // S827b: dropping the sheet fills the form; no second button to find.
      const fd = new FormData();
      fd.set("listing_text", assembled);
      applyPrefill(fd, assembled);
    } catch {
      setPdfMessage("Couldn't read that PDF. Paste the listing text instead.");
    }
  }

  function prefillFromText() {
    const fd = new FormData();
    fd.set("listing_text", listingText);
    applyPrefill(fd, listingText);
  }

  function prefillFromImages() {
    const fd = new FormData();
    for (const file of Array.from(imageInputRef.current?.files ?? [])) {
      fd.append("listing_images", file);
    }
    applyPrefill(fd);
  }

  // S732 walk-through: AI draft replaced a pasted two-paragraph description
  // with a thinner one and nothing said so. Keep the landlord's text in hand
  // so one click brings it back.
  const [replacedDescription, setReplacedDescription] = useState<string | null>(null);

  function restoreDescription() {
    if (replacedDescription == null) return;
    update("description", replacedDescription);
    setReplacedDescription(null);
    setDescriptionMessage("Your text is back.");
  }

  function draftDescription() {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    setDescriptionMessage(null);
    const before = draft.description.trim();
    startDescriptionTransition(async () => {
      const result = await draftAddPropertyV2Description(fd);
      if (!result.ok) {
        setDescriptionMessage(result.message);
        return;
      }
      setReplacedDescription(before.length > 0 && before !== result.description.trim() ? before : null);
      update("description", result.description);
      const base =
        result.source === "ai"
          ? "AI draft added. Review before saving."
          : "Draft added from the structured fields.";
      setDescriptionMessage(
        result.missing.length > 0
          ? `${base} For a fuller description, add ${joinPlain(result.missing)}, then draft again.`
          : base,
      );
    });
  }

  function imageInputChanged(files: FileList | null) {
    if (!files || files.length === 0) {
      setImageCount(0);
      return;
    }
    const good = Array.from(files).filter(
      (f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type) && f.size <= MAX_IMAGE_BYTES,
    );
    setImageCount(Math.min(good.length, MAX_IMAGE_FILES));
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <form
        ref={formRef}
        action={createPropertyV2}
        encType="multipart/form-data"
        onSubmit={(e) => {
          setSaveMessage(null);
          if (photoBusy) {
            e.preventDefault();
            setSaveMessage("Still getting your photos ready. Press Save draft again in a moment.");
            return;
          }
          const photosInput = e.currentTarget.querySelector<HTMLInputElement>('input[name="photos"]');
          const bytes = Array.from(photosInput?.files ?? []).reduce((sum, f) => sum + f.size, 0);
          if (bytes > PHOTO_SAVE_BUDGET_BYTES * 1.2) {
            e.preventDefault();
            setSaveMessage(tooBigToSaveMessage(bytes));
          }
        }}
        className="space-y-5"
      >
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setMode("fresh")}
              className={
                mode === "fresh"
                  ? "rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white"
                  : SECONDARY_ACTION_CLASS
              }
            >
              Start fresh
            </button>
            <button
              type="button"
              onClick={() => setMode("import")}
              className={
                mode === "import"
                  ? "rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white"
                  : SECONDARY_ACTION_CLASS
              }
            >
              Import from MLS or an existing ad
            </button>
          </div>

          {mode === "import" && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) void readPdf(file);
                }}
                onClick={() => pdfInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    pdfInputRef.current?.click();
                  }
                }}
                role="button"
                tabIndex={0}
                className="cursor-pointer rounded-lg border-2 border-dashed border-gray-300 px-4 py-5 text-center hover:bg-gray-50"
              >
                <p className="text-sm font-medium text-gray-700">
                  Drop your MLS or Realm data sheet here, or click to choose
                </p>
                <p className="mt-1 text-xs text-gray-500">
                  A PDF of your own listing. We fill in the form for you, then you check it.
                </p>
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void readPdf(file);
                    e.target.value = "";
                  }}
                />
              </div>
              {pdfMessage && (
                <p className="text-xs font-medium text-gray-600">{pdfMessage}</p>
              )}
              <Field label="Paste listing text" htmlFor="listing_text_v2">
                <textarea
                  id="listing_text_v2"
                  rows={7}
                  value={listingText}
                  onChange={(e) => setListingText(e.target.value)}
                  placeholder="Paste a realtor.ca, MLS, Kijiji, Facebook Marketplace, or property-manager listing..."
                  className={inputClass()}
                />
              </Field>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={prefillFromText}
                  disabled={isImportPending || listingText.trim().length === 0}
                  className={`${SECONDARY_ACTION_CLASS} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {isImportPending ? "Filling in the form..." : "Fill in the form from this text"}
                </button>
                {aiImageImportEnabled && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept={IMAGE_ACCEPT}
                      multiple
                      onChange={(e) => imageInputChanged(e.target.files)}
                      className="block max-w-56 text-xs text-gray-600 file:mr-2 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-2 file:text-xs file:font-medium file:text-gray-700 hover:file:bg-gray-200"
                    />
                    <button
                      type="button"
                      onClick={prefillFromImages}
                      disabled={isImportPending || imageCount === 0}
                      className={`${SECONDARY_ACTION_CLASS} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {isImportPending ? "Reading..." : "Prefill from images"}
                    </button>
                  </div>
                )}
              </div>
              {importMessage && (
                <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-700">
                  {importMessage}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-sm font-semibold text-gray-900">Core</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
            <div className="sm:col-span-6">
              <Field label="Address" htmlFor="address">
                <div className="relative">
                  <input
                    id="address"
                    name="address"
                    required
                    value={draft.address}
                    onChange={(e) => updateAddress(e.target.value)}
                    onKeyDown={handleAddressKeyDown}
                    onBlur={() => {
                      setTimeout(clearAddressSuggestions, 120);
                    }}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={addressSuggestions.length > 0}
                    aria-controls="address-suggestions"
                    aria-activedescendant={
                      activeAddressIndex >= 0
                        ? `address-suggestion-${activeAddressIndex}`
                        : undefined
                    }
                    aria-busy={isAddressPending}
                    className={inputClass()}
                  />
                  <input
                    type="hidden"
                    name="latitude"
                    value={addressCoords.latitude}
                    readOnly
                  />
                  <input
                    type="hidden"
                    name="longitude"
                    value={addressCoords.longitude}
                    readOnly
                  />
                  {addressSuggestions.length > 0 && (
                    <ul
                      id="address-suggestions"
                      role="listbox"
                      className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg"
                    >
                      {addressSuggestions.map((suggestion, index) => (
                        <li
                          key={`${suggestion.label}-${index}`}
                          id={`address-suggestion-${index}`}
                          role="option"
                          aria-selected={activeAddressIndex === index}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectAddressSuggestion(suggestion);
                          }}
                          className={
                            activeAddressIndex === index
                              ? "cursor-pointer bg-gray-100 px-3 py-2 text-gray-900"
                              : "cursor-pointer px-3 py-2 text-gray-700 hover:bg-gray-50"
                          }
                        >
                          {suggestion.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Field>
              {addressNote && (
                <p className="mt-1 text-xs text-amber-700" role="status">
                  {addressNote}
                </p>
              )}
              {geocodeActive && (
                <p className="mt-1 text-xs text-gray-500">
                  Address search powered by{" "}
                  <a
                    href="https://www.geoapify.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-gray-600 underline decoration-gray-300 underline-offset-2 hover:text-gray-900"
                  >
                    Geoapify
                  </a>{" "}
                  &middot; &copy;{" "}
                  <a
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-gray-600 underline decoration-gray-300 underline-offset-2 hover:text-gray-900"
                  >
                    OpenStreetMap contributors
                  </a>
                </p>
              )}
            </div>
            <Field label="Rent ($/mo)" htmlFor="rent">
              <input
                id="rent"
                name="rent"
                type="number"
                step="0.01"
                value={draft.rent}
                onChange={(e) => update("rent", e.target.value)}
                className={inputClass()}
              />
            </Field>
            <Field label="Beds" htmlFor="beds">
              <input
                id="beds"
                name="beds"
                type="number"
                step="1"
                value={draft.beds}
                onChange={(e) => update("beds", e.target.value)}
                className={inputClass()}
              />
            </Field>
            <Field label="Baths" htmlFor="baths">
              <input
                id="baths"
                name="baths"
                type="number"
                step="0.5"
                value={draft.baths}
                onChange={(e) => update("baths", e.target.value)}
                className={inputClass()}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Available date" htmlFor="available_date">
                <input
                  id="available_date"
                  name="available_date"
                  type="date"
                  value={draft.available_date}
                  onChange={(e) => update("available_date", e.target.value)}
                  className={inputClass()}
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Unit type" htmlFor="unit_type">
                <select
                  id="unit_type"
                  name="unit_type"
                  value={draft.unit_type}
                  onChange={(e) => update("unit_type", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">Not specified</option>
                  {UNIT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {unitTypeLabel(opt)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Listed by" htmlFor="for_rent_by">
                <select
                  id="for_rent_by"
                  name="for_rent_by"
                  defaultValue={defaultForRentBy}
                  className={selectClass()}
                >
                  <option value="owner">Owner</option>
                  <option value="professional">Real estate professional</option>
                </select>
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Structure" htmlFor="structure_type">
                <select
                  id="structure_type"
                  name="structure_type"
                  value={draft.structure_type}
                  onChange={(e) => update("structure_type", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">Unknown</option>
                  {STRUCTURE_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {structureTypeLabel(opt)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Public address display" htmlFor="address_display_mode">
                <select
                  id="address_display_mode"
                  name="address_display_mode"
                  value={draft.address_display_mode}
                  onChange={(e) => update("address_display_mode", e.target.value)}
                  className={selectClass()}
                >
                  <option value="full">Full address</option>
                  <option value="hide_unit">Hide unit number</option>
                  <option value="approximate">Approximate</option>
                </select>
              </Field>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="mb-1 text-sm font-semibold text-gray-900">
            Photos <span className="font-normal text-gray-400">(needed for rental sites)</span>
          </h2>
          {/* S700g (stranger test 2): every rental site blocks on a photo, so
              "optional" sent the customer back here after Save. */}
          <p className="mb-4 text-xs text-gray-500">
            Every rental site needs at least one photo. You can save the draft
            without one and add photos later.
          </p>
          <Field label="Photos" htmlFor="photos">
            <input
              id="photos"
              name="photos"
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => void photosPicked(e.currentTarget)}
              className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-gray-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-gray-700 hover:file:bg-gray-200"
            />
          </Field>
          <Field label="Or the photographer’s links" htmlFor="photo_folder_url">
            <input
              id="photo_folder_url"
              name="photo_folder_url"
              type="text"
              inputMode="url"
              placeholder="Dropbox or Google Drive folder, and an iGUIDE tour link"
              className={inputClass()}
            />
          </Field>
          <p className="mt-1 text-xs text-gray-500">
            Paste one or both. Photos come in from the folder when you save. A master folder works too. We find this address. A tour link goes on the listing.
          </p>
          {photoBusy && (
            <p className="mt-2 text-xs font-medium text-gray-600">Getting your photos ready...</p>
          )}
          {photoMessage && !photoBusy && (
            <p className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-700">
              {photoMessage}
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="mb-1 text-sm font-semibold text-gray-900">
            Pets <span className="font-normal text-gray-400">· needed for rental sites</span>
          </h2>
          <p className="mb-4 text-xs text-gray-500">
            Rentals.ca will not post without it. Other sites post No pets if it
            is empty. Dog size and pet notes are under Pets, smoking, money, and
            media.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
            {(
              [
                ["pets_cats", "Cats"],
                ["pets_dogs", "Dogs"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="sm:col-span-2">
                <Field label={label} htmlFor={key}>
                  <select
                    id={key}
                    name={key}
                    value={draft[key]}
                    onChange={(e) => update(key, e.target.value)}
                    className={selectClass()}
                  >
                    <option value="">Unknown</option>
                    <option value="true">Welcome</option>
                    <option value="false">Not welcome</option>
                  </select>
                </Field>
              </div>
            ))}
          </div>
        </section>

        <p className="text-xs text-gray-500">
          These make your ads stronger. Kijiji and Zumper also need square
          footage. It is under Size, layout, and amenities.
        </p>

        <details className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">
            Size, layout, and amenities
          </summary>
          <div className="mt-4 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <Field label="Size (sq ft)" htmlFor="sqft">
                <input
                  id="sqft"
                  name="sqft"
                  type="number"
                  step="1"
                  value={draft.sqft}
                  onChange={(e) => update("sqft", e.target.value)}
                  className={inputClass()}
                  placeholder="We estimate it if blank"
                />
              </Field>
              <Field label="Floor" htmlFor="floor">
                <input
                  id="floor"
                  name="floor"
                  value={draft.floor}
                  onChange={(e) => update("floor", e.target.value)}
                  className={inputClass()}
                />
              </Field>
              <Field label="Lease term" htmlFor="lease_term">
                <select
                  id="lease_term"
                  name="lease_term"
                  value={draft.lease_term}
                  onChange={(e) => update("lease_term", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">
                    {inheritOptionLabel(leaseTermLabel(policyDefaults.lease_term))}
                  </option>
                  {LEASE_TERM_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {leaseTermLabel(opt)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Heating" htmlFor="heating_type">
                <select
                  id="heating_type"
                  name="heating_type"
                  value={draft.heating_type}
                  onChange={(e) => update("heating_type", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">Not specified</option>
                  {HEATING_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {HEATING_TYPE_LABELS[opt]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="flex flex-wrap gap-2">
              {AMENITY_KEYS.map((key) => {
                const active = draft.amenities.includes(key);
                return (
                  <label key={key} className="cursor-pointer">
                    <input
                      type="checkbox"
                      name="amenities"
                      value={key}
                      checked={active}
                      onChange={(e) => {
                        update(
                          "amenities",
                          e.target.checked
                            ? [...draft.amenities, key]
                            : draft.amenities.filter((value) => value !== key),
                        );
                      }}
                      className="sr-only"
                    />
                    <ToggleChip active={active}>{AMENITY_LABELS[key]}</ToggleChip>
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Laundry" htmlFor="laundry">
                <select
                  id="laundry"
                  name="laundry"
                  value={draft.laundry}
                  onChange={(e) => update("laundry", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">Not specified</option>
                  {LAUNDRY_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {laundryLabel(opt)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="A/C type" htmlFor="ac_type">
                <select
                  id="ac_type"
                  name="ac_type"
                  value={draft.ac_type}
                  onChange={(e) => update("ac_type", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">
                    {inheritOptionLabel(
                      policyDefaults.ac_type === "none"
                        ? "No air conditioning"
                        : acTypeLabel(policyDefaults.ac_type)
                          ? `Air conditioning, ${acTypeLabel(policyDefaults.ac_type)}`
                          : null,
                    )}
                  </option>
                  {AC_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt === "none" ? "No A/C" : `A/C: ${acTypeLabel(opt)}`}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="flex flex-wrap items-end gap-x-4 gap-y-2 sm:col-span-3">
                {(
                  [
                    ["furnished", "Furnished"],
                    ["air_conditioning", "A/C"],
                    ["balcony", "Balcony"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      name={key}
                      checked={Boolean(draft[key])}
                      onChange={(e) => update(key, e.target.checked)}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          </div>
        </details>

        <details className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">
            Parking and utilities
          </summary>
          <div className="mt-4 space-y-5">
            <div className="flex flex-wrap gap-2">
              {PARKING_TYPE_OPTIONS.map((opt) => {
                const active = draft.parking_type === opt;
                return (
                  <label key={opt} className="cursor-pointer">
                    <input
                      type="radio"
                      name="parking_type"
                      value={opt}
                      checked={active}
                      onChange={() => update("parking_type", opt)}
                      className="sr-only"
                    />
                    <ToggleChip active={active}>{PARKING_TYPE_LABELS[opt]}</ToggleChip>
                  </label>
                );
              })}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Parking count" htmlFor="parking_count">
                <input
                  id="parking_count"
                  name="parking_count"
                  type="number"
                  step="1"
                  value={draft.parking_count}
                  onChange={(e) => update("parking_count", e.target.value)}
                  className={inputClass()}
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Parking notes" htmlFor="parking">
                  <input
                    id="parking"
                    name="parking"
                    value={draft.parking}
                    onChange={(e) => update("parking", e.target.value)}
                    className={inputClass()}
                  />
                </Field>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
              {(
                [
                  ["heat_included", "Heat"],
                  ["hydro_included", "Hydro"],
                  ["water_included", "Water"],
                  ["internet_included", "Internet"],
                  ["cable_included", "Cable"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={label} htmlFor={key}>
                  <select
                    id={key}
                    name={key}
                    value={draft[key]}
                    onChange={(e) => update(key, e.target.value)}
                    className={selectClass()}
                  >
                    <option value="">Unknown</option>
                    <option value="true">Included</option>
                    <option value="false">Tenant pays</option>
                  </select>
                </Field>
              ))}
            </div>
          </div>
        </details>

        <details className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">
            Pets, smoking, money, and media
          </summary>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <Field label="Dog size" htmlFor="pets_dog_size">
                <select
                  id="pets_dog_size"
                  name="pets_dog_size"
                  value={draft.pets_dog_size}
                  onChange={(e) => update("pets_dog_size", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">No limit set</option>
                  {DOG_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {dogSizeLabel(opt)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Pet notes" htmlFor="pets_notes">
                <input
                  id="pets_notes"
                  name="pets_notes"
                  value={draft.pets_notes}
                  onChange={(e) => update("pets_notes", e.target.value)}
                  className={inputClass()}
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Smoking" htmlFor="smoking">
                <select
                  id="smoking"
                  name="smoking"
                  value={draft.smoking}
                  onChange={(e) => update("smoking", e.target.value)}
                  className={selectClass()}
                >
                  <option value="">
                    {inheritOptionLabel(smokingLabel(policyDefaults.smoking))}
                  </option>
                  {SMOKING_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {smokingLabel(opt)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Security deposit ($)" htmlFor="security_deposit">
                <input
                  id="security_deposit"
                  name="security_deposit"
                  type="number"
                  step="0.01"
                  value={draft.security_deposit}
                  onChange={(e) => update("security_deposit", e.target.value)}
                  className={inputClass()}
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Income requirement" htmlFor="income_requirement">
                <input
                  id="income_requirement"
                  name="income_requirement"
                  value={draft.income_requirement}
                  onChange={(e) => update("income_requirement", e.target.value)}
                  className={inputClass()}
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Virtual tour URL" htmlFor="virtual_tour_url">
                <input
                  id="virtual_tour_url"
                  name="virtual_tour_url"
                  type="url"
                  value={draft.virtual_tour_url}
                  onChange={(e) => update("virtual_tour_url", e.target.value)}
                  className={inputClass()}
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Video URL" htmlFor="video_url">
                <input
                  id="video_url"
                  name="video_url"
                  type="url"
                  value={draft.video_url}
                  onChange={(e) => update("video_url", e.target.value)}
                  className={inputClass()}
                />
              </Field>
            </div>
          </div>
        </details>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="description-label" className="text-sm font-semibold text-gray-900">Description</h2>
            <button
              type="button"
              onClick={draftDescription}
              disabled={isDescriptionPending}
              className={`${SECONDARY_ACTION_CLASS} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {isDescriptionPending ? "Drafting..." : "AI draft"}
            </button>
          </div>
          <textarea
            name="description"
            aria-labelledby="description-label"
            rows={8}
            value={draft.description}
            onChange={(e) => update("description", e.target.value)}
            className={inputClass()}
          />
          {descriptionMessage && (
            <p className="mt-2 text-xs font-medium text-gray-600">
              {descriptionMessage}
              {replacedDescription != null && (
                <>
                  {" "}
                  It replaced the text you had.{" "}
                  <button
                    type="button"
                    onClick={restoreDescription}
                    className="font-semibold text-brand underline"
                  >
                    Put my text back
                  </button>
                </>
              )}
            </p>
          )}
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton
            pendingLabel="Saving..."
            className={PRIMARY_ACTION_CLASS}
            style={{ background: "var(--brand-gradient, var(--brand-color))" }}
          >
            Save draft
          </SubmitButton>
          <span className="text-xs text-gray-500">
            Saves as a private draft. Renters can&apos;t see it yet.
          </span>
        </div>
        <SaveWatcher onFail={() => setSaveMessage(saveFailedMessage())} />
        {saveMessage && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            {saveMessage}
          </p>
        )}
      </form>

      <ReadinessMeter
        entries={readiness.filter(
          (entry) => !hiddenReadinessChannels.includes(entry.channel),
        )}
        postingAddonChannels={postingAddonChannels}
      />
    </div>
  );
}

// S701: "a", "a and b", "a, b and c". Plain words for the draft nudge.
function joinPlain(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
