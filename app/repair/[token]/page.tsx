import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { accessibleBrand, brandGradientCss, DEFAULT_BRAND_COLOR } from "@/lib/brand-theme";
import {
  normalizeWindows,
  sortWindows,
  windowKey,
  formatIsoDateShort,
  formatWindowClock,
  isTenantScheduleLinkExpired,
  type DayWindow,
} from "@/lib/repair-scheduling";
import { submitTenantAvailability, answerVisitMove, answerFixCheck } from "./actions";
import { loadFixCheck, torontoToday } from "@/lib/visit-outcome-server";
import { MAX_FIX_WORDS_LEN } from "@/lib/visit-outcome";
import { resolveScheduleToken } from "@/lib/visit-units-server";
import { estimateLabel } from "@/lib/entry-notice";

export const dynamic = "force-dynamic";

// Public tenant pick-your-times page (repair-scheduling Slice 3). No account —
// the token in the URL is the tenant's only handle, the same magic-link pattern
// as the trade /job/[token] and tenant /report/[token] surfaces. The tenant
// ticks the arrival windows their property manager's supplier offered (and/or
// adds a free time), and that becomes the availability the operator reconciles.
// Read by the service-role admin client, scoped strictly to the row whose token
// matches; a wrong/expired token reveals nothing.

function fmtFullDate(date: string): string {
  const [y, m, d] = date.split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return date;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default async function TenantSchedulePage(
  props: {
    params: Promise<{ token: string }>;
    searchParams: Promise<{ status?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const admin = createAdminClient();
  if (!admin) notFound();

  // S864: a single-unit job's link, or one unit's link on a building-wide visit.
  const row = await resolveScheduleToken(admin, params.token);
  if (!row) notFound();

  const orgName = row.organization?.name || "Your property manager";
  const brand = accessibleBrand(row.organization?.brand_color || DEFAULT_BRAND_COLOR);
  const brandBg = brandGradientCss(row.organization?.brand_color, row.organization?.brand_color_secondary);
  const address = row.address;
  const jobTitle = row.jobTitle ?? "a repair visit";

  const supplier = sortWindows(
    normalizeWindows(Array.isArray(row.supplier_windows) ? (row.supplier_windows as DayWindow[]) : []),
  );
  const tenant = normalizeWindows(
    Array.isArray(row.own_availability) ? (row.own_availability as DayWindow[]) : [],
  );
  const tenantKeys = new Set(tenant.map(windowKey));

  const confirmed =
    row.status === "confirmed" &&
    !!row.chosen_date &&
    row.chosen_start_minute != null &&
    row.chosen_end_minute != null;
  const expired = isTenantScheduleLinkExpired(row.token_expires_at);
  const status = searchParams.status;

  // S882c: once the job is closed, this link asks "Is it fixed?". Best-effort:
  // if the read fails the page shows what it showed before.
  let fixState: "ask" | "verified" | "none" = "none";
  try {
    const fix = await loadFixCheck(admin, params.token, torontoToday());
    if (fix && (fix.check.state === "ask" || fix.check.state === "verified")) fixState = fix.check.state;
  } catch {
    fixState = "none";
  }
  const fixMode = fixState !== "none" || status === "fix_yes" || status === "fix_no" || status === "fix_closed";

  return (
    <div
      className="min-h-screen bg-gray-50"
      style={{ ["--brand-color" as string]: brand, ["--brand-gradient" as string]: brandBg }}
    >
      <header className="relative text-white shadow-md" style={{ background: brandBg }}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/25" />
        <div className="mx-auto max-w-2xl px-6 py-5">
          {row.organization?.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={row.organization.logo_url} alt={orgName} className="h-8" />
          ) : (
            <p className="text-lg font-semibold">{orgName}</p>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-8">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
          {row.unit?.move_asked_at && confirmed && !row.unit.move_answer ? (
            <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-gray-900">The technician asked to move the visit</p>
              <p className="mt-1 text-sm text-gray-700">
                New time: <span className="font-medium">{fmtFullDate(row.chosen_date as string)}</span>,{" "}
                {formatWindowClock(row.chosen_start_minute as number, row.chosen_end_minute as number)}. Is that OK?
              </p>
              <div className="mt-3 flex gap-3">
                <form action={answerVisitMove}>
                  <input type="hidden" name="token" value={params.token} />
                  <input type="hidden" name="answer" value="yes" />
                  <button type="submit" className="rounded-md px-4 py-2 text-sm font-medium text-white" style={{ background: brandBg }}>Yes, that&rsquo;s OK</button>
                </form>
                <form action={answerVisitMove}>
                  <input type="hidden" name="token" value={params.token} />
                  <input type="hidden" name="answer" value="no" />
                  <button type="submit" className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800">No</button>
                </form>
              </div>
              <p className="mt-2 text-xs text-gray-600">If you say no, the technician will only come in if you are home.</p>
            </div>
          ) : null}
          {status === "move_yes" || status === "move_no" ? (
            <p className="mb-6 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
              {status === "move_yes" ? "Thanks, we've noted that the new time is OK." : "Thanks, we've noted that. The technician will only come in if you are home."}
            </p>
          ) : null}
          {fixMode ? (
            status === "fix_no" ? (
              <>
                <h1 className="text-xl font-semibold text-gray-900">Thanks for telling us</h1>
                <p className="mt-3 text-sm text-gray-600">
                  Your note is saved and the repair is open again. Your landlord can see this.
                </p>
              </>
            ) : status === "fix_yes" || fixState === "verified" ? (
              <>
                <h1 className="text-xl font-semibold text-gray-900">Thanks, glad it is fixed</h1>
                <p className="mt-3 text-sm text-gray-600">
                  We have noted that {jobTitle}
                  {address ? ` at ${address}` : ""} is fixed. You can close this page.
                </p>
              </>
            ) : fixState === "ask" ? (
              <>
                <h1 className="text-xl font-semibold text-gray-900">Is it fixed?</h1>
                <p className="mt-2 text-sm text-gray-600">
                  {orgName} marked {jobTitle}
                  {address ? ` at ${address}` : ""} as done. Please tell us if the problem is gone.
                </p>
                {status === "fix_words" && (
                  <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                    Please tell us in a few words what is still wrong.
                  </p>
                )}
                {status === "error" && (
                  <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                    Something went wrong saving your answer. Please try again.
                  </p>
                )}
                <form action={answerFixCheck} className="mt-5">
                  <input type="hidden" name="token" value={params.token} />
                  <input type="hidden" name="answer" value="yes" />
                  <button type="submit" className="w-full rounded-md px-4 py-2.5 text-sm font-medium text-white sm:w-auto" style={{ background: brandBg }}>
                    Yes, it is fixed
                  </button>
                </form>
                <form action={answerFixCheck} className="mt-6 space-y-2 border-t border-gray-100 pt-5">
                  <input type="hidden" name="token" value={params.token} />
                  <input type="hidden" name="answer" value="no" />
                  <label className="block text-sm font-medium text-gray-800" htmlFor="fix-words">
                    Not fixed? Tell us what is still wrong
                  </label>
                  <textarea
                    id="fix-words"
                    name="words"
                    rows={3}
                    required
                    maxLength={MAX_FIX_WORDS_LEN}
                    className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <button type="submit" className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800">
                    No, it is not fixed
                  </button>
                  <p className="text-xs text-gray-500">Your note is saved for {orgName}. Your landlord can see this.</p>
                </form>
              </>
            ) : (
              <>
                <h1 className="text-xl font-semibold text-gray-900">This question is closed</h1>
                <p className="mt-3 text-sm text-gray-600">
                  Your answer was not saved from this page. If something is still wrong, please contact {orgName}.
                </p>
              </>
            )
          ) : confirmed ? (
            <>
              <h1 className="text-xl font-semibold text-gray-900">Your visit is booked</h1>
              <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
                <span className="font-medium">{fmtFullDate(row.chosen_date as string)}</span>
                <br />
                {formatWindowClock(row.chosen_start_minute as number, row.chosen_end_minute as number)}
              </p>
              {row.unit?.expected_minute != null ? (
                <p className="mt-2 text-sm text-gray-600">
                  The technician expects to reach your unit {estimateLabel(row.unit.expected_minute)}. That is an estimate, not a set time.
                </p>
              ) : null}
              <p className="mt-4 text-sm text-gray-600">
                {orgName} has scheduled {jobTitle}
                {address ? ` at ${address}` : ""}. You can close this page.
              </p>
            </>
          ) : expired ? (
            <>
              <h1 className="text-xl font-semibold text-gray-900">This link has expired</h1>
              <p className="mt-3 text-sm text-gray-600">
                Please ask {orgName} to send you a fresh scheduling link.
              </p>
            </>
          ) : status === "submitted" ? (
            <>
              <h1 className="text-xl font-semibold text-gray-900">Thanks — we&rsquo;ve got your times</h1>
              <p className="mt-3 text-sm text-gray-600">
                {orgName} will confirm a visit time that fits both you and the technician, and you&rsquo;ll
                hear back with the booked slot. You can update your availability any time from this page.
              </p>
              <a href={`/repair/${encodeURIComponent(params.token)}`} className="mt-4 inline-block text-sm font-medium" style={{ color: brand }}>
                Update my availability
              </a>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-gray-900">When can you be home?</h1>
              <p className="mt-2 text-sm text-gray-600">
                {orgName} is arranging {jobTitle}
                {address ? ` at ${address}` : ""}. Let us know when you can be home so we can match it with
                the technician&rsquo;s available windows.
              </p>

              {status === "empty" && (
                <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  Please tick at least one window or add a time you&rsquo;re free.
                </p>
              )}
              {status === "badtime" && (
                <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  Please enter a valid date with a start time before the end time.
                </p>
              )}
              {status === "error" && (
                <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                  Something went wrong saving your times. Please try again.
                </p>
              )}

              <form action={submitTenantAvailability} className="mt-6 space-y-6">
                <input type="hidden" name="token" value={params.token} />

                {supplier.length > 0 ? (
                  <fieldset>
                    <legend className="text-sm font-medium text-gray-800">
                      Which of these arrival windows can you be home for?
                    </legend>
                    <p className="mt-1 text-xs text-gray-500">
                      The technician arrives sometime within the window, so please pick ones you can be home for the whole time.
                    </p>
                    <ul className="mt-3 space-y-2">
                      {supplier.map((w) => {
                        const key = windowKey(w);
                        return (
                          <li key={key}>
                            <label className="flex items-center gap-3 rounded-lg border border-gray-200 p-3 text-sm hover:bg-gray-50">
                              <input
                                type="checkbox"
                                name="win"
                                value={key}
                                defaultChecked={tenantKeys.has(key)}
                                className="h-4 w-4"
                              />
                              <span>
                                <span className="font-medium">{formatIsoDateShort(w.date)}</span>{" "}
                                {formatWindowClock(w.start_minute, w.end_minute)}
                                {w.label ? <span className="text-gray-500"> · {w.label}</span> : null}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ) : (
                  <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
                    {orgName} hasn&rsquo;t added time options yet — tell us when you&rsquo;re generally free below
                    and they&rsquo;ll line it up with the technician.
                  </p>
                )}

                <fieldset>
                  <legend className="text-sm font-medium text-gray-800">
                    {supplier.length > 0 ? "Or add times you’re free (optional)" : "Times you’re free"}
                  </legend>
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="mt-3 flex flex-wrap items-end gap-3">
                      <div>
                        <label className="block text-xs font-medium text-gray-600">Date</label>
                        <input type="date" name={`custom_date_${i}`} className="mt-1 rounded-md border border-gray-300 px-3 py-2 text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-600">From</label>
                        <input type="time" name={`custom_start_${i}`} className="mt-1 rounded-md border border-gray-300 px-3 py-2 text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-600">To</label>
                        <input type="time" name={`custom_end_${i}`} className="mt-1 rounded-md border border-gray-300 px-3 py-2 text-sm" />
                      </div>
                    </div>
                  ))}
                  <p className="mt-2 text-xs text-gray-500">If you can only be home part of a day above, add those hours here (up to three).</p>
                </fieldset>

                {row.kind === "unit" ? (
                  <fieldset className="space-y-3">
                    <legend className="text-sm font-medium text-gray-800">A few more things (optional)</legend>
                    <div className="text-sm text-gray-700">
                      <p>If you are out when the technician comes, is it OK for them to go in?</p>
                      <div className="mt-1 flex flex-wrap gap-4">
                        <label className="flex items-center gap-2"><input type="radio" name="entry_ok" value="yes" defaultChecked={row.unit?.entry_ok === true} /> Yes</label>
                        <label className="flex items-center gap-2"><input type="radio" name="entry_ok" value="no" defaultChecked={row.unit?.entry_ok === false} /> No, I want to be home</label>
                      </div>
                      <p className="mt-1 text-xs text-gray-500">You will still get a written notice before anyone comes in.</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" name="heads_up" value="1" defaultChecked={!!row.unit?.heads_up} className="h-4 w-4" />
                      I would like a heads-up before the technician comes
                    </label>
                    <div>
                      <label className="block text-xs font-medium text-gray-600">Anything the technician should know (a pet, an alarm, where something is)</label>
                      <input name="access_note" maxLength={300} defaultValue={row.unit?.access_note ?? ""} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
                    </div>
                  </fieldset>
                ) : null}

                <button
                  type="submit"
                  className="w-full rounded-md px-4 py-2.5 text-sm font-medium text-white sm:w-auto"
                  style={{ background: brandBg }}
                >
                  Send my availability
                </button>
              </form>
            </>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-gray-400"><a href="https://www.vacantless.com/?ref=powered-by" target="_blank" rel="noopener" className="hover:underline">Powered by Vacantless</a></p>
      </main>
    </div>
  );
}
