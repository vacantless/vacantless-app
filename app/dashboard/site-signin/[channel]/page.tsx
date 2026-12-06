import { loadDueSoonSites } from "@/lib/site-work-waiting-server";
import Link from "next/link";
import type { ReactNode } from "react";
import { ensureIngestAddress } from "@/lib/ingest-address-server";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentOrg } from "@/lib/org";
import { adminEmails } from "@/lib/provisioning-server";
import { isAdminEmail } from "@/lib/provisioning";
import { isHiddenForOrg } from "@/lib/posting-lanes";
import {
  isSiteSigninChannel,
  cleanPropertyId,
  siteSigninEnabled,
  siteSigninIsOpen,
  siteSigninView,
  buildSigninChain,
  nextSigninChannel,
  SITE_SIGNIN_ACCOUNT_FIRST,
  SITE_SIGNIN_LABEL,
  SITE_SIGNUP_NOTE,
  SIGNIN_WINDOW_MINUTES,
  shouldAutoOpenSignin,
} from "@/lib/site-signin";
import { listChannelTileStatuses } from "@/app/dashboard/properties/actions";
import { startSiteSignin } from "./actions";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { POSTING_ADDON_HREF, POSTING_ADDON_NOTE, POSTING_ADDON_ON_SALE } from "@/lib/billing";
import { WindowPanel } from "./window-panel";
import { AutoSubmit } from "./auto-submit";
import { requestNow } from "@/lib/request-time";

export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  config: "This is not set up yet. Please contact us.",
  save: "Something went wrong. Please try again.",
};

/** "today", "yesterday" or "3 days ago". */
function checkedAgo(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (!Number.isFinite(days) || days <= 0) return "today";
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export default async function SiteSigninPage(
  props: {
    params: Promise<{ channel: string }>;
    searchParams: Promise<{ err?: string; property?: string; chain?: string; open?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const channel = params.channel;
  if (!isSiteSigninChannel(channel)) notFound();
  const org = await getCurrentOrg();
  if (!org) redirect("/onboarding");
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isPlatformAdmin = isAdminEmail(user?.email ?? null, adminEmails());
  if (!siteSigninEnabled({ isPlatformAdmin }) || isHiddenForOrg(channel, org.id)) notFound();

  const { data: latest } = await supabase
    .from("site_signin_windows")
    .select("id, status, view_url, detail, created_at, expires_at")
    .eq("organization_id", org.id)
    .eq("channel", channel)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // A window from earlier today that ended stays on screen as its result;
  // anything older starts fresh.
  const recent =
    latest && requestNow() - Date.parse(latest.created_at as string) < 60 * 60 * 1000 ? latest : null;
  const name = SITE_SIGNIN_LABEL[channel];
  // S724 (V251-18): keep the rental the landlord came from (checked as theirs).
  let propertyId: string | null = null;
  let propertyAddress: string | null = null;
  const wanted = cleanPropertyId(searchParams.property);
  if (wanted) {
    const { data: owned } = await supabase
      .from("properties")
      .select("id, address")
      .eq("id", wanted)
      .eq("organization_id", org.id)
      .maybeSingle();
    if (owned?.id) {
      propertyId = owned.id as string;
      propertyAddress = (owned.address as string | null) ?? null;
    }
  }
  const backHref = propertyId ? `/dashboard/sites?property=${propertyId}` : "/dashboard/sites";
  // S735 (item 7): one sitting. When this window finishes, the panel opens the
  // next site still to sign in to. Read the tile states now so "next" is true
  // at render time; the panel re-checks nothing, it just moves on.
  const chainOn = searchParams.chain === "1";
  let nextChannel: ReturnType<typeof nextSigninChannel> = null;
  let chainSteps: ReturnType<typeof buildSigninChain> = [];
  if (chainOn) {
    const tiles = await listChannelTileStatuses(org.id);
    const stateByChannel: Record<string, string> = {};
    for (const t of tiles) stateByChannel[t.channel] = t.state;
    // S841d: a site late in a sign-in that usually ends soon joins the sitting.
    const dueSoon = await loadDueSoonSites(supabase, org.id);
    chainSteps = buildSigninChain(stateByChannel, (c) => isHiddenForOrg(c, org.id), dueSoon.map((d) => d.channel));
    nextChannel = nextSigninChannel(chainSteps, channel);
  }
  const intro = siteSigninView(channel, null);
  // S705: a finished window can always be redone (sign in again, or a
  // different account). Only an open window blocks a new one.
  // S713: no Posting add-on = no sign-in form, just the add-on note.
  const access = await readRobotPostingAccess(supabase, org.id);
  const canStart =
    access.setup && (!recent || !siteSigninIsOpen(recent.status as string));
  const autoOpen = shouldAutoOpenSignin({
    openParam: searchParams.open,
    canStart,
    recentStatus: (recent?.status as string | undefined) ?? null,
  });
  // S806: a new site account uses the Vacantless address, so renters come in
  // with no mail rule; the site's other emails are passed on to the owner.
  const vacantlessAddress = canStart ? await ensureIngestAddress(supabase, org.id) : null;
  // S806 (REVIEW-S805 finding 9): a connected site led with "You need a Kijiji
  // account" and the sign-up form. Signed in, the page says so first and
  // folds the rest.
  const tileRows = chainOn ? null : await listChannelTileStatuses(org.id);
  const tile = (tileRows ?? []).find((t) => t.channel === channel) ?? null;
  const signedIn = !chainOn && tile?.state === "linked" && !autoOpen && !(recent && siteSigninIsOpen(recent.status as string));
  const signedInLine = signedIn
    ? `You are signed in to ${name}${tile?.accountLabel ? ` as ${tile.accountLabel}` : ""}.${
        tile?.lastCheckedAt ? ` Checked ${checkedAgo(tile.lastCheckedAt)}.` : ""
      }`
    : null;


  return (
    <div className="mx-auto max-w-2xl space-y-5 py-6">
      <div>
        <Link href={backHref} className="text-sm text-brand">
          &larr; Your rental sites
        </Link>
        {propertyId && (
          <p className="mt-1 text-sm text-gray-500">
            For this listing:{" "}
            <Link href={`/dashboard/properties/${propertyId}?tab=market`} className="font-semibold text-gray-800 hover:underline">
              {propertyAddress ?? "your rental"}
            </Link>
          </p>
        )}
        <h1 className="mt-2 text-2xl font-bold text-gray-900">{intro.title}</h1>
        <p className="mt-2 text-sm text-gray-600">{intro.body}</p>
        {chainOn && chainSteps.length > 0 && (
          <ol className="mt-3 flex flex-wrap gap-2 text-xs">
            {chainSteps
              .filter((s) => s.state !== "off")
              .map((s) => (
                <li
                  key={s.channel}
                  className={`rounded-full border px-2.5 py-1 ${
                    s.channel === channel
                      ? "border-brand bg-brand/10 font-semibold text-gray-900"
                      : s.state === "done"
                        ? "border-green-200 bg-green-50 text-green-800"
                        : "border-gray-200 bg-white text-gray-600"
                  }`}
                >
                  {s.state === "done" && s.channel !== channel ? "✓ " : ""}
                  {s.label}
                </li>
              ))}
          </ol>
        )}
      </div>

      {searchParams.err && ERR[searchParams.err] && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {ERR[searchParams.err]}
        </p>
      )}

      {!access.setup && (
        <div className="rounded-2xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
          <p className="font-semibold text-gray-900">{POSTING_ADDON_NOTE}</p>
          {POSTING_ADDON_ON_SALE ? (
            <>
              <p className="mt-1">We sign in and post to {name} for you with it.</p>
              <Link href={POSTING_ADDON_HREF} className="mt-3 inline-block font-semibold text-brand">
                See Billing &rarr;
              </Link>
            </>
          ) : null}
        </div>
      )}

      {/* S842b: every account may sign in (setup), so every account sees its window. */}
      {access.setup && recent && (
        <WindowPanel
          channel={channel}
          nextChannel={nextChannel}
          propertyId={propertyId}
          initial={{
            id: recent.id as string,
            status: recent.status as string,
            viewUrl: (recent.view_url as string | null) ?? null,
            detail: (recent.detail as string | null) ?? null,
            expiresAt: (recent.expires_at as string | null) ?? null,
          }}
        />
      )}

      {signedInLine && (
        <p className="rounded-2xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
          ✓ {signedInLine} We post, renew and take down your ads here.
        </p>
      )}

      <Fold signedIn={signedIn}>
      {canStart && (
        <form id="site-signin-start" action={startSiteSignin} className="rounded-2xl border border-gray-200 bg-white p-5">
          <input type="hidden" name="channel" value={channel} />
          {propertyId && <input type="hidden" name="property" value={propertyId} />}
          {chainOn && <input type="hidden" name="chain" value="1" />}
          {recent?.status !== "done" && (
            <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {SITE_SIGNIN_ACCOUNT_FIRST[channel].text}{" "}
              <a
                href={SITE_SIGNIN_ACCOUNT_FIRST[channel].href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline"
              >
                {SITE_SIGNIN_ACCOUNT_FIRST[channel].linkLabel}
              </a>
            </p>
          )}
          <ul className="space-y-1.5 text-sm text-gray-700">
            <li>1. We open {name} in a secure window. It stays open for {SIGNIN_WINDOW_MINUTES} minutes.</li>
            <li>2. You sign in yourself. If {name} asks you to prove you are a person, you do that too.</li>
            <li>3. We keep you signed in, kept private, and close the window.</li>
          </ul>
          <p className="mt-3 text-xs text-gray-500">
            By signing in, you let us post the ads you approve on this {name} account. Your password stays with you. You can stop any time.
          </p>
          <button
            type="submit"
            className="mt-4 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm"
          >
            {recent?.status === "done" ? "Sign in again" : recent ? "Try again" : `Sign in to ${name}`}
          </button>
          {/* S762: from the Today card, the email or the text, the window opens by itself. */}
          {autoOpen && <AutoSubmit formId="site-signin-start" />}
        </form>
      )}

      {/* S736 (item 7 second half): no account yet. We open the sign-up page
          and fill in these details; the landlord chooses the password. */}
      {/* S828f (KI1748): Kijiji never finishes a sign-up in the secure window
          (Register spins and no account is made). Send a new Kijiji account to
          kijiji.ca in the landlord's own browser; sign in here afterwards. */}
      {canStart && recent?.status !== "done" && channel === "kijiji" && (
        <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
          <p className="text-sm font-semibold text-gray-900">No Kijiji account yet?</p>
          <ol className="mt-2 space-y-1.5 text-sm text-gray-700">
            <li>
              1.{" "}
              <a
                href="https://www.kijiji.ca/register/personal"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-brand underline"
              >
                Open Kijiji&apos;s sign-up page
              </a>{" "}
              in your own browser. Kijiji does not finish a sign-up in our secure window.
            </li>
            {vacantlessAddress ? (
              <li>
                2. Use this email:{" "}
                <span className="select-all rounded bg-white px-1.5 py-0.5 font-mono text-xs text-gray-900">
                  {vacantlessAddress}
                </span>
                . Renters who write on Kijiji come straight in, and Kijiji&apos;s confirm email is passed on to {user?.email ?? "you"}.
              </li>
            ) : (
              <li>2. Use the email you want renters&apos; Kijiji messages to reach.</li>
            )}
            <li>3. Open Kijiji&apos;s confirm email, then come back here and press Sign in to Kijiji.</li>
          </ol>
        </div>
      )}
      {canStart && recent?.status !== "done" && channel !== "kijiji" && (
        <form action={startSiteSignin} className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
          <input type="hidden" name="channel" value={channel} />
          <input type="hidden" name="mode" value="signup" />
          {propertyId && <input type="hidden" name="property" value={propertyId} />}
          {chainOn && <input type="hidden" name="chain" value="1" />}
          <p className="text-sm font-semibold text-gray-900">No {name} account yet?</p>
          <p className="mt-1 text-sm text-gray-700">
            We open the {name} sign-up page and fill in these details. You choose a password and finish there.
          </p>
          <p className="mt-1 text-xs text-gray-500">{SITE_SIGNUP_NOTE[channel]}</p>
          {vacantlessAddress ? (
            <p className="mt-1 text-xs text-gray-500">
              The email is your Vacantless address, so renters who write on {name} come straight in. Anything else {name} sends there, like a code or a link, we pass on to {user?.email ?? "you"}.
            </p>
          ) : null}
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-gray-600">
              First name
              <input name="first_name" autoComplete="given-name" className="mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm" />
            </label>
            <label className="text-xs text-gray-600">
              Last name
              <input name="last_name" autoComplete="family-name" className="mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm" />
            </label>
            <label className="text-xs text-gray-600">
              Email
              <input
                name="email"
                type="email"
                defaultValue={vacantlessAddress ?? user?.email ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs text-gray-600">
              Phone
              <input
                name="phone"
                type="tel"
                defaultValue={org.public_contact_phone ?? ""}
                className="mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm"
              />
            </label>
          </div>
          <button
            type="submit"
            className="mt-4 rounded-lg border border-brand bg-white px-4 py-2 text-sm font-medium text-brand shadow-sm"
          >
            Make my {name} account
          </button>
        </form>
      )}
      </Fold>
    </div>
  );
}

/** S863: folds the sign-in steps away once signed in (a module-level component, not one made during render). */
function Fold({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return signedIn ? (
    <details className="rounded-2xl border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-medium text-gray-700">Sign in again or use a different account</summary>
      <div className="mt-4 space-y-5">{children}</div>
    </details>
  ) : (
    <>{children}</>
  );
}
