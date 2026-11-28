// S723: ads that still show a rental that has left the market (lib/ads-still-up.ts).
import { handReason, signInFixes, signInHref, signInLine, siteName, type StillUpPost } from "@/lib/ads-still-up";
import { markAdTakenDown } from "./ads-still-up-actions";

export function AdsStillUpCard({
  propertyId,
  statusPhrase,
  posts,
  justMarked,
  facebookTakenDown,
  robotPending,
  robotStuck,
  robotAllowed,
  robotNeedsSignin,
  robotTries,
  recentlyDown,
  timeZone,
}: {
  propertyId: string;
  statusPhrase: string;
  posts: StillUpPost[];
  justMarked: boolean;
  /** S734: we just deleted the Facebook Page post ourselves. */
  facebookTakenDown?: boolean;
  /** S754: sites where the robot is taking the ad down (a queued takedown item). */
  robotPending?: string[];
  /** S845: sites where the robot tried and could not remove the ad (needs_operator). */
  robotStuck?: string[];
  /** S846c: the account's robot may act on this rental (signing in fixes a signed-out site). */
  robotAllowed?: boolean;
  /** S846e: sites where the robot found the site signed out (takedown_needs_signin). */
  robotNeedsSignin?: string[];
  /** S846e: sites where a takedown is waiting for its next try: tries made so far. */
  robotTries?: Record<string, number>;
  /** S846e: ads that came down in the last 7 days, shown as done. */
  recentlyDown?: { id: string; portal: string; downAt: string }[];
  timeZone?: string;
}) {
  const pending = new Set(robotPending ?? []);
  const robotPosts = posts.filter((p) => pending.has(p.portal));
  const handPosts = posts.filter((p) => !pending.has(p.portal));
  const stuck = new Set(robotStuck ?? []);
  const needsSignin = new Set(robotNeedsSignin ?? []);
  // S846c: signed out, not stuck: sign in and the robot takes it down.
  // S846e: also when the robot itself found the site signed out.
  const signInPosts = handPosts.filter(
    (p) => (needsSignin.has(p.portal) || !stuck.has(p.portal)) && signInFixes(p.portal, robotAllowed === true),
  );
  const signInIds = new Set(signInPosts.map((p) => p.id));
  const tz = timeZone || "America/Toronto";
  const when = (iso: string) =>
    new Date(iso).toLocaleString("en-CA", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const downList = (recentlyDown ?? []).length > 0 && (
    <ul className="mt-2 space-y-1 text-green-800">
      {(recentlyDown ?? []).map((d) => (
        <li key={d.id}>
          <span className="font-medium">{siteName(d.portal)}:</span> down since {when(d.downAt)}.
        </li>
      ))}
    </ul>
  );
  if (posts.length === 0) {
    return justMarked || facebookTakenDown || downList ? (
      <div
        id="ads-still-up"
        className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700"
      >
        <p>
          {facebookTakenDown
            ? "We took your Facebook Page post down. No ads are left showing this rental."
            : "Done. No ads are left showing this rental."}
        </p>
        {downList}
      </div>
    ) : null;
  }
  return (
    <div
      id="ads-still-up"
      className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <p className="font-semibold">
        This rental {statusPhrase}, but {posts.length === 1 ? "1 ad still shows it" : `${posts.length} ads still show it`}.
      </p>
      {facebookTakenDown && (
        <p className="mt-1 text-green-800">We took your Facebook Page post down.</p>
      )}
      {robotPosts.map((p) => {
        const tries = robotTries?.[p.portal] ?? 0;
        const timing = p.portal === "rentals_ca" ? "This can take until tomorrow morning." : "This usually takes minutes.";
        return (
          <p key={p.id} className="mt-1 text-green-800">
            <span className="font-medium">{siteName(p.portal)}:</span>{" "}
            {tries > 0
              ? `the robot is trying again, try ${tries + 1} of 3.`
              : `we are taking it down. ${timing}`}{" "}
            It shows as down once we check the ad is gone.
          </p>
        );
      })}
      {handPosts.length > signInPosts.length && (
        <p className="mt-1 text-amber-800">
          {robotPosts.length > 0 || signInPosts.length > 0 ? "For the rest, open" : "Open"} each ad below, delete it on that site, then press &quot;I took it down&quot;.
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {handPosts.map((post) => (
          <li key={post.id} className="flex flex-wrap items-center gap-3">
            <span className="font-medium">{siteName(post.portal)}</span>
            <span className="text-xs text-amber-800">
              {signInIds.has(post.id)
                ? signInLine(post.portal)
                : stuck.has(post.portal)
                  ? "Our robot tried 3 times and could not remove it."
                  : handReason(post.portal, false)}
            </span>
            {signInIds.has(post.id) && (
              <a
                href={signInHref(post.portal)}
                className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Sign in to {siteName(post.portal)}
              </a>
            )}
            <a
              href={post.url ?? "#"}
              target="_blank"
              rel="noreferrer"
              className="font-semibold underline"
            >
              Open the ad
            </a>
            <form action={markAdTakenDown}>
              <input type="hidden" name="property_id" value={propertyId} />
              <input type="hidden" name="post_id" value={post.id} />
              <button
                type="submit"
                className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:opacity-90"
              >
                I took it down
              </button>
            </form>
          </li>
        ))}
      </ul>
      {downList}
      {posts.some((p) => p.portal === "kijiji") && (
        <p className="mt-3 text-xs text-amber-800">
          Paid for the Kijiji ad? You can leave it up until it ends. Renters who reply can see your other
          rentals.
        </p>
      )}
    </div>
  );
}

