// S879e (Fable plan item 7): the vacancy result line and the "did they come?" text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  OUTCOME_TEXT_AFTER_MS,
  OUTCOME_TEXT_MAX_AGE_MS,
  firstName,
  inTextHours,
  outcomeTextBody,
  outcomeTextDue,
  outcomeTextLinks,
  outcomeTextTarget,
  shortStreet,
  whenLabel,
} from "../lib/outcome-text";
import { dollarsShort, siteName as realSiteName, vacancyResult } from "../lib/vacancy-result";

// ---- vacancy result -----------------------------------------------------------
const siteName = (k: string | null) => (k === "kijiji" ? "Kijiji" : k === "facebook" ? "Facebook Marketplace" : k === "vacantless" ? "Your Vacantless page" : "Not known");
const NOW = "2026-12-21T15:00:00.000Z";
const base = {
  since: "2026-12-01",
  leasedAt: null,
  today: "2026-12-21",
  nowIso: NOW,
  siteName,
  leads: [
    { createdAt: "2026-11-20T10:00:00Z", site: "kijiji" }, // before this vacancy: out
    { createdAt: "2026-12-02T10:00:00Z", site: "kijiji" },
    { createdAt: "2026-12-03T10:00:00Z", site: "kijiji" },
    { createdAt: "2026-12-05T10:00:00Z", site: "facebook" },
    { createdAt: "2026-12-06T10:00:00Z", site: null },
  ],
  showings: [
    { scheduledAt: "2026-12-04T18:00:00Z", outcome: "attended" },
    { scheduledAt: "2026-12-05T18:00:00Z", outcome: "no_show" },
    { scheduledAt: "2026-12-06T18:00:00Z", outcome: "auto_closed" },
    { scheduledAt: "2026-12-07T18:00:00Z", outcome: "cancelled" }, // not a viewing that happened
    { scheduledAt: "2026-12-22T18:00:00Z", outcome: "scheduled" }, // still to come
  ],
  costs: [
    { site: "kijiji", amountCents: 3384, spentOn: "2026-12-02" },
    { site: "kijiji", amountCents: 1000, spentOn: "2026-11-01" }, // earlier vacancy: out
  ],
};
const r = vacancyResult(base);
assert.equal(r.renters, 4);
assert.equal(r.viewings, 4);
assert.equal(r.came, 1);
assert.equal(r.noShow, 1);
assert.equal(r.notRecorded, 1, "auto-closed counts as not recorded");
assert.equal(r.upcoming, 1);
assert.equal(r.days, 20);
assert.equal(r.spentCents, 3384);
assert.equal(r.line, "Since Dec 1: 4 renters, 4 viewings, 1 came, 1 no-show, 1 still to come. 20 days on the market. $33.84 spent on ads.");
assert.deepEqual(r.bySite[0], { site: "Kijiji", renters: 2, spentCents: 3384 });
assert.equal(r.bySite.length, 3);
assert.match(r.gap ?? "", /^1 past viewing has no answer/);

// Leased: the window closes at the lease date.
const leased = vacancyResult({ ...base, leasedAt: "2026-12-06T20:00:00Z" });
assert.equal(leased.leased, true);
assert.equal(leased.days, 5);
assert.equal(leased.renters, 4, "renters up to the lease day");
assert.match(leased.line, /Leased Dec 6, after 5 days\./);
// Nothing at all.
const empty = vacancyResult({ ...base, leads: [], showings: [], costs: [] });
assert.equal(empty.line, "Since Dec 1: 0 renters, 0 viewings. 20 days on the market. Nothing spent on ads.");
assert.equal(empty.gap, null);
assert.equal(vacancyResult({ ...base, since: null }).days, null);
assert.equal(dollarsShort(5800), "$58");

// ---- the text ------------------------------------------------------------------
const at = Date.parse("2026-12-21T19:00:00Z");
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_AFTER_MS - 1, outcome: null, sentAt: null }), false, "too soon");
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_AFTER_MS, outcome: null, sentAt: null }), true);
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_AFTER_MS, outcome: "scheduled", sentAt: null }), true);
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_AFTER_MS, outcome: "attended", sentAt: null }), false, "already answered");
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_AFTER_MS, outcome: "auto_closed", sentAt: null }), false);
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_AFTER_MS, outcome: null, sentAt: "2026-12-21T20:00:00Z" }), false, "once");
assert.equal(outcomeTextDue({ scheduledAtMs: at, nowMs: at + OUTCOME_TEXT_MAX_AGE_MS + 1, outcome: null, sentAt: null }), false, "no backlog");

// 9 am to 9 pm, account time.
assert.equal(inTextHours(new Date("2026-12-21T13:59:00Z"), "America/Toronto"), false); // 8:59 am
assert.equal(inTextHours(new Date("2026-12-21T14:00:00Z"), "America/Toronto"), true); // 9 am
assert.equal(inTextHours(new Date("2026-12-22T01:59:00Z"), "America/Toronto"), true); // 8:59 pm
assert.equal(inTextHours(new Date("2026-12-22T02:00:00Z"), "America/Toronto"), false); // 9 pm
assert.equal(inTextHours(new Date("2026-12-21T14:00:00Z"), "Not/AZone"), true, "bad zone falls back to Toronto");

// Who gets it.
assert.deepEqual(outcomeTextTarget({ agentPhone: "+15195550100", propertyArrivalPhone: "+14165550101", orgArrivalPhone: null }), { phone: "+15195550100", who: "agent" });
assert.deepEqual(outcomeTextTarget({ agentPhone: "+15195550100", agentArchived: true, propertyArrivalPhone: "+14165550101", orgArrivalPhone: null }), { phone: "+14165550101", who: "arrival" });
assert.deepEqual(outcomeTextTarget({ agentPhone: null, propertyArrivalPhone: null, orgArrivalPhone: "+14165550102" }), { phone: "+14165550102", who: "arrival" });
assert.equal(outcomeTextTarget({ agentPhone: null, propertyArrivalPhone: null, orgArrivalPhone: null }), null);

// Links: an agent answers on their own page; otherwise the viewing's outcome page.
const agentLinks = outcomeTextLinks({ appUrl: "https://app.vacantless.com", showingId: "s1", outcomeToken: "t1", agentToken: "a1" });
assert.equal(agentLinks.cameUrl, "https://app.vacantless.com/agent/a1/record?showing=s1&o=attended");
assert.equal(agentLinks.missedUrl, "https://app.vacantless.com/agent/a1/record?showing=s1&o=no_show");
const ownLinks = outcomeTextLinks({ appUrl: "https://app.vacantless.com", showingId: "s1", outcomeToken: "t1", agentToken: null });
assert.equal(ownLinks.cameUrl, "https://app.vacantless.com/showing/t1/record?o=attended");

// The words: first name only, short street, no em dashes.
assert.equal(firstName("Jordan Lee"), "Jordan");
assert.equal(firstName("<script>"), "the renter");
assert.equal(firstName(null), "the renter");
assert.equal(shortStreet("833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4"), "833 Pillette Rd, Unit 3");
assert.equal(shortStreet("50 Glenrose Ave, Toronto, ON"), "50 Glenrose Ave");
assert.equal(whenLabel("2026-12-21T19:00:00Z", "America/Toronto"), "2 pm");
assert.equal(whenLabel("2026-12-21T19:30:00Z", "America/Toronto"), "2:30 pm");
const body = outcomeTextBody({ renterName: "Jordan Lee", whenLabel: "2 pm", address: "833 Pillette Rd, Unit 3, Windsor, ON", ...ownLinks });
assert.ok(body.startsWith("Did Jordan come to the 2 pm viewing at 833 Pillette Rd, Unit 3? Came: https://"));
assert.ok(!body.includes("\u2014"));
assert.ok(!body.includes("Lee"), "no surname in a text");

// ---- wiring --------------------------------------------------------------------
const mig = readFileSync("supabase/migrations/0373_outcome_text.sql", "utf8");
assert.match(mig, /outcome_text_enabled boolean not null default false/, "off for every account");
assert.match(mig, /outcome_text_sent_at timestamptz/);
const route = readFileSync("app/api/cron/showing-outcome-text/route.ts", "utf8");
assert.match(route, /\.eq\("outcome_text_enabled", true\)/);
assert.ok(route.indexOf('claimNull(admin, "showings"') < route.indexOf("await sendSms("), "claimed before the send");
assert.match(route, /if \(dry\)/);
assert.match(route, /authorization/);
assert.match(readFileSync("lib/cron-sweeps.ts", "utf8"), /"\/api\/cron\/showing-outcome-text",\n\] as const;/);
const cat = readFileSync("lib/message-catalog.ts", "utf8");
assert.match(cat, /"outcome_text_enabled",\n\] as const;/);
assert.match(cat, /id: "viewing-outcome-text",[\s\S]{0,700}control: \{ type: "switch", column: "outcome_text_enabled" \}/);
assert.match(readFileSync("app/dashboard/automations/every-message/page.tsx", "utf8"), /outcome_text_enabled, sms_enabled/);
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
assert.match(page, /<VacancyResultCard/);
assert.ok(page.indexOf("<DemandCheckPanel") < page.indexOf("<VacancyResultCard"), "under How this rental is doing");
const loader = readFileSync("lib/vacancy-result-server.ts", "utf8");
assert.match(loader, /createClient\(\)/, "read with the person's own sign-in");
assert.doesNotMatch(loader, /createAdminClient/);
assert.match(readFileSync("app/dashboard/properties/[id]/vacancy-result-card.tsx", "utf8"), /loadVacancyResult\(/);
assert.equal(dollarsShort(123456789), "$1,234,567.89");
assert.equal(dollarsShort(100000), "$1,000");
// S879f: renters' site names and ad-cost keys land on one name (seen live: 22 renters under "Other").
{
  const real = realSiteName;
  assert.equal(real("Kijiji"), "Kijiji");
  assert.equal(real("kijiji"), "Kijiji");
  assert.equal(real("Facebook Marketplace"), "Facebook Marketplace");
  assert.equal(real("facebook"), "Facebook Marketplace");
  assert.equal(real("Zumper + PadMapper"), "Zumper + PadMapper");
  assert.equal(real("zumper"), "Zumper + PadMapper");
  assert.equal(real("Rentals.ca"), "Rentals.ca");
  assert.equal(real("website"), "Your Vacantless page");
  assert.equal(real("Walk-in"), "Walk-in");
  assert.equal(real(null), "Not known");
}
console.log("PASS test-s879e-vacancy-result");
