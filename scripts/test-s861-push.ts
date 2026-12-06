// S861e: phone and computer alerts (web push).
// Run: npx tsx scripts/test-s861-push.ts
import { readFileSync } from "node:fs";
import {
  PUSH_KINDS,
  cleanOffKinds,
  deviceWants,
  iosNeedsHomeScreen,
  pushKindForEvent,
  pushPayload,
  pushPayloadFromEmail,
  safePushUrl,
} from "../lib/push";
import { NOTIFICATION_EVENTS } from "../lib/notifications";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}${extra !== undefined ? ` ${JSON.stringify(extra)}` : ""}`);
  }
}

// 1. The four kinds and their events.
ok("five kinds", PUSH_KINDS.map((k) => k.kind).join(",") === "renter,viewing,emergency,rent_failed,pay_approval");
const keys = new Set(NOTIFICATION_EVENTS.map((e) => e.key));
const allEvents = PUSH_KINDS.flatMap((k) => k.events);
ok("every alert event exists", allEvents.every((e) => keys.has(e)), allEvents.filter((e) => !keys.has(e)));
ok("every alert event is for the landlord", allEvents.every((e) => NOTIFICATION_EVENTS.find((x) => x.key === e)?.audience === "operator"));
ok("new inquiry is a renter alert", pushKindForEvent("leasing.new_lead") === "renter");
ok("renter text reply is a renter alert", pushKindForEvent("leasing.renter_text_reply") === "renter");
ok("booked viewing is a viewing alert", pushKindForEvent("leasing.viewing_booked") === "viewing");
ok("cancelled viewing is a viewing alert", pushKindForEvent("leasing.showing_cancelled") === "viewing");
ok("daily snapshot is email only", pushKindForEvent("leasing.daily_snapshot") === null);
ok("seasonal steps are email only", pushKindForEvent("leasing.seasonal_furnace_filter") === null);

// 2. The kind switches.
ok("off kinds cleaned", JSON.stringify(cleanOffKinds(["viewing", "nope", "renter", "viewing", 3])) === '["renter","viewing"]');
ok("no row means every kind", deviceWants(null, "emergency") && deviceWants([], "renter"));
ok("a kind turned off", !deviceWants(["viewing"], "viewing") && deviceWants(["viewing"], "renter"));

// 3. The text a phone shows.
const p = pushPayloadFromEmail({
  kind: "renter",
  subject: "New inquiry: 833 Pillette Rd, Unit 33",
  body: "\n\nJane Renter asked about 833 Pillette Rd, Unit 33.\nShe wants to see it Saturday.\nhttps://app.vacantless.com/dashboard/leads/abc",
  url: "https://app.vacantless.com/dashboard/leads/abc?x=1#top",
});
ok("title is the subject", p.title === "New inquiry: 833 Pillette Rd, Unit 33");
ok("body is the first line", p.body === "Jane Renter asked about 833 Pillette Rd, Unit 33.");
ok("app link made relative", p.url === "/dashboard/leads/abc?x=1#top");
ok("tag is the kind", p.tag === "renter");
const long = pushPayload({ kind: "viewing", title: "x".repeat(200), body: "y ".repeat(200) });
ok("title clipped", long.title.length <= 80 && long.title.endsWith("..."));
ok("body clipped", long.body.length <= 160);
ok("a link line is not the body", pushPayloadFromEmail({ kind: "renter", subject: "S", body: "https://x.com/a\nReal text" }).body === "Real text");

// 4. Only our own pages open from an alert.
ok("path kept", safePushUrl("/dashboard/maintenance#reports") === "/dashboard/maintenance#reports");
ok("other site refused", safePushUrl("https://evil.example.com/x") === "/dashboard");
ok("protocol-relative refused", safePushUrl("//evil.example.com/x") === "/dashboard");
ok("empty goes home", safePushUrl(null) === "/dashboard");
ok("www host made relative", safePushUrl("https://www.vacantless.com/ask/x") === "/ask/x");

// 5. iPhone needs the home-screen app.
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
ok("iPhone in Safari needs the home screen", iosNeedsHomeScreen(iphone, false));
ok("iPhone home-screen app is fine", !iosNeedsHomeScreen(iphone, true));
ok("Android is fine", !iosNeedsHomeScreen("Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile", false));
ok("Mac desktop is fine", !iosNeedsHomeScreen("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605", false));

// 6. Wiring.
const ns = readFileSync("lib/notifications-server.ts", "utf8");
ok("events push after their own switch", ns.indexOf("isEventEnabled(setting)") < ns.indexOf("pushKindForEvent(event.key)"));
ok("events push only for the landlord", ns.includes('event.audience === "operator" ? pushKindForEvent(event.key) : null'));
ok("push does not wait on email recipients", ns.indexOf("pushKindForEvent(event.key)") < ns.indexOf('skipped: "no_recipients"'));
const inc = readFileSync("lib/incident-notify-server.ts", "utf8");
ok("emergency pushes", inc.includes('"emergency",') && inc.includes("pushToOrg("));
const rent = readFileSync("lib/rent-failed-notify.ts", "utf8");
ok("rent failed pushes to owners", rent.includes('roles: ["owner_admin"]') && rent.includes('"rent_failed"'));
const server = readFileSync("lib/push-server.ts", "utf8");
ok("quiet orgs stay quiet", server.includes("isQuietNotificationOrg(organizationId)"));
ok("gone devices are removed", server.includes("status === 404 || status === 410"));
ok("keys made on first use", server.includes("generateVAPIDKeys()") && server.includes("ignoreDuplicates: true"));
const sw = readFileSync("public/share-sw.js", "utf8");
ok("worker shows alerts", sw.includes('addEventListener("push"') && sw.includes("showNotification("));
ok("worker opens our own page", sw.includes('addEventListener("notificationclick"') && sw.includes('data.url.startsWith("/")'));
ok("share still handled", sw.includes("const SHARE_PATH"));
const card = readFileSync("app/dashboard/me/push-alerts-card.tsx", "utf8");
ok("card uses the one worker", card.includes('register("/share-sw.js")') && !card.includes("push-sw"));
const page = readFileSync("app/dashboard/me/page.tsx", "utf8");
ok("card on My settings", page.includes("<PushAlertsCard />"));
const actions = readFileSync("app/dashboard/me/push-actions.ts", "utf8");
ok("every action checks the user", (actions.match(/await getRequestUser\(\)/g) ?? []).length >= 5);
const mig = readFileSync("supabase/migrations/0352_push_alerts.sql", "utf8");
ok("subscriptions have RLS", mig.includes("alter table public.push_subscriptions enable row level security"));
ok("keys are service role only", mig.includes("revoke all on public.app_push_keys from anon, authenticated"));
ok("own rows only", mig.includes("using (user_id = auth.uid())"));

console.log(`\ns861-push: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
