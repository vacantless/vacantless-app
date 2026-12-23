// S884b: decisions made in place on the briefing. Run: npx tsx scripts/test-s884b-briefing-actions.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { briefingBack, briefingUrl } from "../lib/briefing-return";
import { clockMatters, jobMatter, quickEntrySafe, type MatterJob } from "../lib/matters";
import type { WhoPaid } from "../lib/who-paid";
import type { ClockDate } from "../lib/ontario-clock";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// Only two fixed pages are ever a way back. Anything else is ignored.
assert.equal(briefingBack("home"), "home");
assert.equal(briefingBack("record"), "record");
for (const bad of ["", null, undefined, "https://evil.example", "/dashboard/money", "HOME", 1]) assert.equal(briefingBack(bad), null);
assert.equal(briefingUrl("home", "quote"), "/dashboard?done=quote");
assert.equal(briefingUrl("record", "rent_amount"), "/dashboard/activity?done=rent_amount");
// A code that is not plain lower-case words never reaches the address.
assert.equal(briefingUrl("home", "x&y=1"), "/dashboard?done=failed");
assert.equal(briefingUrl("home", "//evil"), "/dashboard?done=failed");

// A quoted job carries what the briefing needs to approve it in place.
{
  const today = "2026-12-22";
  const now = Date.parse("2026-12-22T15:00:00Z");
  const job: MatterJob = {
    id: "j1", propertyId: "p1", tenancyId: "t1", where: "88 Lakeview Ave Unit 1", title: "Dishwasher not draining", priority: "normal", status: "assigned",
    startedOn: "2026-12-18", assignedTradeName: null, scheduledFor: null, visit: null,
    latest: { id: "d1", status: "quoted", tradeName: "Riverside Appliance", offeredAt: "2026-12-19T15:00:00Z", acceptedOn: "2026-12-20", quoteCents: 16500, proposedDate: "2026-12-29", scheduledFor: null },
  };
  const m = jobMatter(job, today, now);
  assert.equal(m.needsYes, true);
  assert.deepEqual(m.act, { kind: "approve_quote", dispatchId: "d1", jobTitle: "Dishwasher not draining", trade: "Riverside Appliance", quoteCents: 16500, quoteNote: null, proposedDate: "2026-12-29" });
  // The trade's own words ride along.
  const noted = jobMatter({ ...job, latest: { ...job.latest!, quoteNote: " Part is extra " } }, today, now);
  assert.equal(noted.act?.kind === "approve_quote" ? noted.act.quoteNote : "x", "Part is extra");
  // A proposed day already past is not offered as the default.
  const past = jobMatter({ ...job, latest: { ...job.latest!, proposedDate: "2026-12-01" } }, today, now);
  assert.equal(past.act?.kind === "approve_quote" ? past.act.proposedDate : "x", null);
  // No offer id, no in-place action.
  assert.equal(jobMatter({ ...job, latest: { ...job.latest!, id: null } }, today, now).act, undefined);
  // A job that is only offered has nothing to approve.
  assert.equal(jobMatter({ ...job, latest: { ...job.latest!, status: "offered" } }, today, now).act, undefined);
}

// The N1 date offers "prepare", and nothing else on the clock does.
{
  const d = (over: Partial<ClockDate>): ClockDate => ({ tenancyId: "t1", kind: "n1_serve", date: "2027-01-31", days: 40, late: false, title: "Serve the N1", detail: "Up to $1,426.60 from May 1.", ...over });
  const [n1] = clockMatters({ dates: [d({})], gaps: [] }, () => "88 Lakeview Ave Unit 1");
  assert.deepEqual(n1.act, { kind: "rent_increase", tenancyId: "t1", serveBy: "2027-01-31" });
  const others = clockMatters({ dates: [d({ kind: "insurance_expires" as ClockDate["kind"], days: 10, date: "2027-01-01" })], gaps: [] }, () => "x");
  assert.ok(others.every((m) => m.act === undefined));
}

// A quick rent entry is offered only when it cannot count the same money twice.
{
  const pic = (over: Record<string, unknown>) => ({ unassigned: [], unknownReturns: [], waiting: [], ...over }) as unknown as WhoPaid;
  assert.equal(quickEntrySafe(pic({}), "t1"), true);
  assert.equal(quickEntrySafe(pic({ unassigned: [{ tenancyId: "t1", label: "x", amountCents: 100 }] }), "t1"), false);
  assert.equal(quickEntrySafe(pic({ unassigned: [{ tenancyId: "t2", label: "x", amountCents: 100 }] }), "t1"), true);
  assert.equal(quickEntrySafe(pic({ unknownReturns: [{}] }), "t1"), false);
  assert.equal(quickEntrySafe(pic({ waiting: [{ suggestedTenancyId: "t1" }] }), "t1"), false);
  // A bank notice nobody could match might be this lease's money.
  assert.equal(quickEntrySafe(pic({ waiting: [{ suggestedTenancyId: null }] }), "t1"), false);
  assert.equal(quickEntrySafe(pic({ waiting: [{ suggestedTenancyId: "t2" }] }), "t1"), true);
}

// The pages and the actions.
{
  const card = read("components/briefing/decision-card.tsx");
  // Every in-place form says what happens before the button, and carries the way back.
  assert.equal((card.match(/<WhatHappens/g) ?? []).length, 3);
  assert.equal((card.match(/name="back"/g) ?? []).length, 2);
  // The N1 is opened and served by the landlord: no form posts it anywhere.
  const n1 = card.slice(card.indexOf('act.kind === "rent_increase"'));
  assert.ok(!n1.includes("<form"));
  assert.ok(card.includes("disabled={readOnly}"));
  // Both forms use the button that locks while the form is sending: one press, one save.
  assert.equal((card.match(/<SubmitButton /g) ?? []).length, 2);
  assert.ok(!/<button type="submit"/.test(card));
  // The price the landlord saw goes with the approval, and the action checks it.
  assert.ok(card.includes('name="quote_cents"'));

  const repairs = read("app/dashboard/maintenance/actions.ts");
  const fn = repairs.slice(repairs.indexOf("export async function approveDispatchSchedule"), repairs.indexOf("// Operator marks a scheduled dispatch complete."));
  assert.ok(fn.includes("briefingBack(formData.get(\"back\"))"));
  // The approval names the account, and only a quoted offer can be approved.
  assert.ok(fn.includes('.eq("organization_id", org.id)'));
  assert.ok(fn.includes('.eq("dispatch_status", "quoted")'));
  assert.ok(fn.includes('approve.eq("quote_cents", shownCents)') && fn.includes('approve.is("quote_cents", null)'));
  assert.ok(fn.includes('"quote_changed"'));
  // The old way back is untouched when the briefing did not ask.
  assert.ok(fn.includes('redirect(`${BASE}?disp=${d ? "approved" : "wrong_state"}`)'));

  const rent = read("app/dashboard/rent/who-paid/actions.ts");
  assert.ok(rent.includes("briefingBack(formData.get(\"back\"))"));

  // The home page shows the briefing, once, and no longer links to it as a separate place.
  const home = read("app/dashboard/page.tsx");
  assert.equal((home.match(/<Briefing /g) ?? []).length, 1);
  assert.ok(!home.includes('href="/dashboard/activity"'));
  const briefing = read("components/briefing/briefing.tsx");
  assert.ok(!/createAdminClient|\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/.test(briefing));
  for (const f of [card, briefing]) assert.ok(!f.includes("\u2014"));
  // Every code the two actions can send back has words, and none of the failures reads as a success.
  for (const code of ["quote", "rent", "quote_changed", "quote_locked", "quote_date", "quote_forbidden", "rent_forbidden"]) assert.ok(briefing.includes(`${code}:`), code);
  assert.ok(briefing.includes("Object.hasOwn(DONE_WORDS, done)"));
  // A thrown error shows a short card, not the app's error page.
  assert.ok(briefing.includes("Your briefing did not load."));
  // The sample never counts a reply, which the real tally does not count.
  assert.ok(!/SAMPLE_DONE = \[[^\]]*Replied/.test(briefing));
  // An approval is never shown as a finished repair.
  assert.ok(briefing.includes("The repair stays open until it is finished."));
}

console.log("test-s884b-briefing-actions: ok");
