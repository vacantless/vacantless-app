// S878d: "Email me the dates" on the free form pages, its emails and its rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  captureProblems,
  datesEmail,
  emailHash,
  inSendingHours,
  nextTipsStep,
  reminderEmail,
  reminderFor,
  tipsEmail,
  toolEmailHtml,
  TIPS_CONSENT_WORDING,
  MAILING_ADDRESS,
} from "../lib/tool-capture";
import { signRenterUnsubscribeToken, verifyRenterUnsubscribeToken } from "../lib/renter-unsubscribe";

const today = "2026-12-19";

// Reminder days.
assert.equal(reminderFor("n4", { a: "2027-01-10" }, today), "2027-01-11");
assert.equal(reminderFor("n8", { a: "2027-02-28" }, today), "2027-03-01");
assert.equal(reminderFor("n12", { a: "2027-03-31" }, today), "2027-03-24");
assert.equal(reminderFor("n1", { a: "2027-01-01", b: "2027-04-01" }, today), "2027-12-23"); // Apr 1 2028 minus 100 days
assert.equal(reminderFor("lease", { a: "2027-01-01" }, today), "2027-01-02");
assert.equal(reminderFor("n4", { a: "2026-12-01" }, today), null, "a past reminder day sends nothing");
assert.equal(reminderFor("n12", { a: "2026-12-24" }, today), null, "N12 within a week: no reminder");

// Input checks.
assert.deepEqual(captureProblems({ tool: "n4", email: "a@b.ca", dates: { a: "2027-01-10" } }, today), []);
assert.ok(captureProblems({ tool: "x", email: "a@b.ca", dates: { a: "2027-01-10" } }, today).includes("tool"));
assert.ok(captureProblems({ tool: "n4", email: "nope", dates: { a: "2027-01-10" } }, today).includes("email"));
assert.ok(captureProblems({ tool: "n4", email: "a@b.ca", dates: { a: "2027-02-30" } }, today).includes("date"));
assert.ok(captureProblems({ tool: "n4", email: "a@b.ca", dates: { a: "2035-01-01" } }, today).includes("date"));
assert.ok(captureProblems({ tool: "n1", email: "a@b.ca", dates: { a: "2027-01-01" } }, today).includes("date_b"));

assert.equal(emailHash(" A@B.ca "), emailHash("a@b.ca"));
assert.match(emailHash("a@b.ca"), /^[0-9a-f]{64}$/);

// Tips only with consent, on days 2, 6 and 13, at most to step 4.
const base = { email: "a@b.ca", tips_consent_at: "2026-12-10T15:00:00Z", unsubscribed_at: null, created_at: "2026-12-10T15:00:00Z" };
const at = (d: number) => new Date(Date.parse(base.created_at) + d * 86_400_000);
assert.equal(nextTipsStep({ ...base, seq_step: 1 }, at(1)), null);
assert.equal(nextTipsStep({ ...base, seq_step: 1 }, at(2)), 2);
assert.equal(nextTipsStep({ ...base, seq_step: 2 }, at(5)), null);
assert.equal(nextTipsStep({ ...base, seq_step: 2 }, at(6)), 3);
assert.equal(nextTipsStep({ ...base, seq_step: 3 }, at(13)), 4);
assert.equal(nextTipsStep({ ...base, seq_step: 4 }, at(30)), null);
assert.equal(nextTipsStep({ ...base, seq_step: 0 }, at(30)), null, "no tips before the dates email went");
assert.equal(nextTipsStep({ ...base, seq_step: 1, tips_consent_at: null }, at(30)), null, "no consent, no tips");
assert.equal(nextTipsStep({ ...base, seq_step: 1, unsubscribed_at: "2026-12-11T00:00:00Z" }, at(30)), null);

// Sending hours, Toronto.
assert.equal(inSendingHours(new Date("2026-12-19T14:00:00Z")), true); // 9 am EST
assert.equal(inSendingHours(new Date("2026-12-19T13:59:00Z")), false);
assert.equal(inSendingHours(new Date("2026-12-19T22:00:00Z")), false); // 5 pm EST

// Copy rules: no em dashes, the address and an unsubscribe link in every email.
const all = [
  datesEmail("n4", { a: "2027-01-10" }, "2027-01-11"),
  datesEmail("n1", { a: "2027-01-01", b: "2027-04-01" }, "2027-12-23"),
  reminderEmail("n4", { a: "2027-01-10" }),
  reminderEmail("n8", { a: "2027-01-10" }),
  reminderEmail("n12", { a: "2027-01-10", flag: true }),
  reminderEmail("n1", { a: "2027-01-01", b: "2027-04-01" }),
  reminderEmail("lease", { a: "2027-01-01" }),
  tipsEmail(2),
  tipsEmail(3),
  tipsEmail(4),
];
for (const e of all) {
  const html = toolEmailHtml(e, { askedOn: "Saturday, December 19, 2026", unsubscribeUrl: "https://app.vacantless.com/unsubscribe/t-x.y" });
  assert.equal(/\u2014/.test(html), false, e.subject);
  assert.ok(html.includes(MAILING_ADDRESS), e.subject);
  assert.ok(html.includes("Unsubscribe"), e.subject);
}
assert.match(reminderEmail("n1", { a: "2027-01-01", b: "2027-04-01" }).paragraphs.join(" "), /April 1, 2028/);
assert.ok(!/30 days/.test(all.map((e) => e.paragraphs.join(" ")).join(" ")), "no unchecked filing-deadline claims");
assert.equal(/\$29/.test(tipsEmail(4).paragraphs.join(" ")), false, "email 4 stays at free (Noam, 2026-12-15)");
assert.match(TIPS_CONSENT_WORDING, /unsubscribe/i);

// The unsubscribe token for a contact.
const id = "0b6e2a59-6f0a-4c1a-9f1e-2b9a0c1d2e3f";
const tok = signRenterUnsubscribeToken(id, "s", "tool");
assert.match(tok, /^t-/);
assert.deepEqual(verifyRenterUnsubscribeToken(tok, "s"), { subject: "tool", id });
assert.equal(verifyRenterUnsubscribeToken(tok, "other"), null);

// Wiring.
const done = readFileSync("components/tool-done.tsx", "utf8");
assert.match(done, /<ToolCapture tool=\{tool\} dates=\{capture\} \/>/);
const box = readFileSync("components/tool-capture.tsx", "utf8");
assert.match(box, /useState\(false\)/, "tips box starts unticked");
assert.equal(/from "@\/lib\/tool-capture"/.test(box), false, "the browser box never imports the server module");
assert.match(readFileSync("app/tools/standard-lease/page.tsx", "utf8"), /<ToolCapture tool="lease" readStartFrom="start_date" \/>/);
for (const f of ["components/n4-tool.tsx", "components/n8-tool.tsx", "components/n12-tool.tsx", "components/rent-increase-tool.tsx"]) {
  assert.match(readFileSync(f, "utf8"), /capture=\{result \?/, f);
}
const route = readFileSync("app/api/tools/capture/route.ts", "utf8");
assert.match(route, /if \(existing\?\.unsubscribed_at\) return ok;/);
const cron = readFileSync("app/api/cron/tool-followups/route.ts", "utf8");
assert.match(cron, /inSendingHours\(now\)/);
assert.match(cron, /claimNull\(/);
assert.match(cron, /claimStep\(/);
const mig = readFileSync("supabase/migrations/0370_tool_contacts.sql", "utf8");
assert.match(mig, /revoke all on public\.tool_contacts from anon, authenticated/);

console.log("PASS test-s878d-tool-capture");
