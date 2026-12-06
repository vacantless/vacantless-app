// S869g: approval-gated Pay for the helper (lib/helper-pay.ts).
// Run from the app folder: npx tsx scripts/test-s869g-helper-pay.ts
// (before the merge: cd /home/claude/app && npx tsx ../pay-new/scripts/test-s869g-helper-pay.ts)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HELPER_PAY_APPROVAL_TTL_MS,
  HELPER_PAY_NOT_CONFIGURED_LINE,
  PAY_SMS_QUIET_LABEL,
  helperExtensionIds,
  helperOriginAllowed,
  PAY_SETTINGS_OFF,
  canApprovePay,
  canChangePaySettings,
  cleanPayOutcome,
  cleanPayReport,
  committedPayCents,
  eligibleApprovers,
  helperPayState,
  itemsAreBaseFeeOnly,
  mayIssuePayToken,
  payApprovalEmail,
  payApprovalPush,
  payApprovalSms,
  payAuditLines,
  payCapCheck,
  payDecideCheck,
  payDollars,
  payLiveState,
  payNotifyPlan,
  payOutcomeLanding,
  payRedeemCheck,
  payRefusalLine,
  payRequestDecision,
  paySettingsFromRow,
  payWhere,
  type PayRequestRow,
  type PaySettings,
} from "../lib/helper-pay";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.error(`FAIL: ${name}${extra !== undefined ? ` ${JSON.stringify(extra)}` : ""}`);
  }
}

const ORG = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const PROP = "11111111-2222-4333-8444-555555555555";
const OWNER = "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb";
const OPERATOR = "cccccccc-1111-4111-8111-cccccccccccc";
const NOW = Date.parse("2026-12-06T15:00:00Z");
const ON: PaySettings = { ...PAY_SETTINGS_OFF, enabled: true };
const ITEMS = [
  { label: "Listing Fee", cents: 2995 },
  { label: "HST", cents: 389 },
  { label: "Total", cents: 3384 },
];
const REPORT = { site: "kijiji", rentalId: PROP, amountCents: 3384, currency: "CAD", itemsOnPage: ITEMS, pageUrl: "https://www.kijiji.ca/p-post-ad.html?addToCart=true" };
const CAP_OK = { ok: true } as const;

function row(over: Partial<PayRequestRow> = {}): PayRequestRow {
  return {
    id: "r1",
    organizationId: ORG,
    propertyId: PROP,
    channel: "kijiji",
    amountCents: 3384,
    currency: "CAD",
    status: "pending",
    requestedBy: OPERATOR,
    requestedAt: new Date(NOW - 60_000).toISOString(),
    decidedBy: null,
    decidedAt: null,
    expiresAt: null,
    tokenHash: null,
    redeemedAt: null,
    ...over,
  };
}
const approved = (over: Partial<PayRequestRow> = {}) =>
  row({ status: "approved", decidedBy: OWNER, decidedAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + HELPER_PAY_APPROVAL_TTL_MS).toISOString(), tokenHash: "h".repeat(64), ...over });

// ---- 1. Money and words -----------------------------------------------------
ok("money is dollars", payDollars(3384) === "$33.84" && payDollars(2995) === "$29.95" && payDollars(125000) === "$1,250.00" && payDollars(5) === "$0.05");
ok("where: unit from the address", payWhere("833 Pillette Rd, Unit 3, Windsor, ON N8Y 3B4") === "Unit 3");
ok("where: dash unit", payWhere("3-833 Pillette Rd, Windsor") === "Unit 3");
ok("where: no unit is the street", payWhere("506 Manning Ave, Toronto, ON") === "506 Manning Ave");
ok("where: nothing", payWhere(null) === "your rental");
const sms = payApprovalSms({ amountCents: 3384, site: "kijiji", where: "Unit 3", url: "https://app.vacantless.com/dashboard/pay-approvals/r1" });
ok("text is the owner's wording", sms === "Vacantless: approve $33.84 for the Kijiji ad on Unit 3? https://app.vacantless.com/dashboard/pay-approvals/r1", sms);
ok("text fits one message", sms.length <= 160);
ok("text never asks for a reply", !/reply/i.test(sms));
const mail = payApprovalEmail({ amountCents: 3384, site: "kijiji", where: "Unit 3", askedBy: "Odette", items: ITEMS });
ok("email subject names the amount", mail.subject === "Approve $33.84 for the Kijiji ad on Unit 3?");
ok("email lists the lines", mail.body.includes("Listing Fee: $29.95") && mail.body.includes("HST: $3.89"));
ok("email says once, 24 hours", /24 hours and works once/.test(mail.body));
ok("email names who asked", mail.body.includes("Asked by Odette."));
const push = payApprovalPush({ amountCents: 3384, site: "kijiji", where: "Unit 3" });
ok("alert title", push.title === "Approve $33.84?" && push.body.includes("Kijiji"));
const allCopy = [sms, mail.subject, mail.body, mail.actionLabel, push.title, push.body, ...(["setting_off", "extra_selected", "amount_changed", "used", "expired", "spend_limit_missing", "spend_per_ad_cap", "spend_period_cap"] as const).map(payRefusalLine)].join("\n");
ok("no em dashes in any words", !/[\u2013\u2014]/.test(allCopy));

// ---- 2. What the helper sent ---------------------------------------------------
ok("a good report passes", cleanPayReport(REPORT)?.amountCents === 3384);
ok("the page link drops its query", cleanPayReport(REPORT)?.pageUrl === "https://www.kijiji.ca/p-post-ad.html");
ok("unknown site refused", cleanPayReport({ ...REPORT, site: "craigslist" }) === null);
ok("bad rental id refused", cleanPayReport({ ...REPORT, rentalId: "3" }) === null);
ok("zero amount refused", cleanPayReport({ ...REPORT, amountCents: 0 }) === null);
ok("fraction of a cent refused", cleanPayReport({ ...REPORT, amountCents: 33.84 }) === null);
ok("amount as text refused", cleanPayReport({ ...REPORT, amountCents: "3384" }) === null);
ok("other currency refused", cleanPayReport({ ...REPORT, currency: "USD" }) === null);
ok("no lines refused", cleanPayReport({ ...REPORT, itemsOnPage: [] }) === null);
ok("a page on another host refused", cleanPayReport({ ...REPORT, pageUrl: "https://kijiji.ca.evil.example/pay" }) === null);
ok("http page refused", cleanPayReport({ ...REPORT, pageUrl: "http://www.kijiji.ca/p-post-ad.html" }) === null);

// ---- 3. Base fee only ---------------------------------------------------------
ok("fee + tax = total passes", itemsAreBaseFeeOnly("kijiji", ITEMS, 3384).ok);
const top = itemsAreBaseFeeOnly("kijiji", [...ITEMS.slice(0, 2), { label: "Top Ad (7 days)", cents: 1499 }], 4883);
ok("Top Ad is an extra", !top.ok && top.reason === "extra_selected" && top.extras[0] === "Top Ad (7 days)");
const odd = itemsAreBaseFeeOnly("kijiji", [...ITEMS.slice(0, 2), { label: "Mystery line", cents: 100 }], 3484);
ok("an unknown paid line is an extra", !odd.ok && odd.reason === "extra_selected");
ok("an extra shown at $0.00 was not chosen", itemsAreBaseFeeOnly("kijiji", [...ITEMS, { label: "Highlight", cents: 0 }], 3384).ok);
const short = itemsAreBaseFeeOnly("kijiji", ITEMS, 3400);
ok("lines that do not add up refuse", !short.ok && short.reason === "items_do_not_add_up");
const none = itemsAreBaseFeeOnly("kijiji", [{ label: "HST", cents: 389 }], 389);
ok("no fee line refuses", !none.ok && none.reason === "no_base_fee");
ok("a $0 Lite package plus the fee passes", itemsAreBaseFeeOnly("kijiji", [{ label: "Lite package", cents: 0 }, ...ITEMS], 3384).ok);

// ---- 4. Who may do what -------------------------------------------------------
ok("no row means off", paySettingsFromRow(null).enabled === false);
ok("all three alerts on by default", (() => { const s = paySettingsFromRow({ enabled: true }); return s.notifyEmail && s.notifyPush && s.notifySms; })());
ok("bad approver ids dropped", paySettingsFromRow({ enabled: true, approver_user_ids: [OPERATOR, "x", 4, OPERATOR] }).approverUserIds.length === 1);
ok("only the owner changes the setting", canChangePaySettings({ manageBilling: true }) && !canChangePaySettings({ manageBilling: false }));
ok("owner may approve", canApprovePay({ userId: OWNER, caps: { manageBilling: true, manageSettings: true }, settings: ON }));
ok("operator not picked may not approve", !canApprovePay({ userId: OPERATOR, caps: { manageBilling: false, manageSettings: true }, settings: ON }));
ok("operator picked may approve", canApprovePay({ userId: OPERATOR, caps: { manageBilling: false, manageSettings: true }, settings: { ...ON, approverUserIds: [OPERATOR] } }));
ok("viewing helper picked still may not", !canApprovePay({ userId: OPERATOR, caps: { manageBilling: false, manageSettings: false }, settings: { ...ON, approverUserIds: [OPERATOR] } }));
ok("eligible approvers are operators only", eligibleApprovers([{ userId: OWNER, manageBilling: true, manageSettings: true }, { userId: OPERATOR, manageBilling: false, manageSettings: true }, { userId: "h", manageBilling: false, manageSettings: false }]).map((m) => m.userId).join() === OPERATOR);

// ---- 5. Spend limits ----------------------------------------------------------
ok("no per-ad limit refuses", (() => { const c = payCapCheck({ perAdMaxCents: null, revoked: false, cap: CAP_OK }); return !c.ok && c.reason === "spend_limit_missing"; })());
ok("a revoked limit refuses", !payCapCheck({ perAdMaxCents: 4000, revoked: true, cap: CAP_OK }).ok);
ok("over the per-ad limit refuses", (() => { const c = payCapCheck({ perAdMaxCents: 3000, revoked: false, cap: { ok: false, reason: "spend_per_ad_cap" } }); return !c.ok && c.reason === "spend_per_ad_cap"; })());
ok("over the month refuses", (() => { const c = payCapCheck({ perAdMaxCents: 4000, revoked: false, cap: { ok: false, reason: "spend_period_cap" } }); return !c.ok && c.reason === "spend_period_cap"; })());
ok("within limits passes", payCapCheck({ perAdMaxCents: 4000, revoked: false, cap: CAP_OK }).ok);
ok(
  "promised money counts: approved and used, not pending, declined or ran out",
  committedPayCents(
    [approved({ id: "a" }), row({ id: "b", status: "redeemed", redeemedAt: new Date(NOW).toISOString() }), row({ id: "c" }), row({ id: "d", status: "declined" }), approved({ id: "e", expiresAt: new Date(NOW - 1).toISOString() }), row({ id: "f", status: "paid" })],
    NOW,
  ) === 6768,
);
ok("promised money leaves out the request being checked", committedPayCents([approved({ id: "a" })], NOW, "a") === 0);

// ---- 6. Asking ----------------------------------------------------------------
const clean = cleanPayReport(REPORT);
ok("setting off refuses", (() => { const d = payRequestDecision({ settings: PAY_SETTINGS_OFF, report: clean, cap: CAP_OK, open: null, now: NOW }); return d.action === "refuse" && d.reason === "setting_off"; })());
ok("a bad report refuses", (() => { const d = payRequestDecision({ settings: ON, report: null, cap: CAP_OK, open: null, now: NOW }); return d.action === "refuse" && d.reason === "bad_report"; })());
ok("an extra refuses before anyone is asked", (() => { const d = payRequestDecision({ settings: ON, report: cleanPayReport({ ...REPORT, amountCents: 4883, itemsOnPage: [...ITEMS.slice(0, 2), { label: "Top Ad", cents: 1499 }] }), cap: CAP_OK, open: null, now: NOW }); return d.action === "refuse" && d.reason === "extra_selected"; })());
ok("over the limit refuses before anyone is asked", (() => { const d = payRequestDecision({ settings: ON, report: clean, cap: { ok: false, reason: "spend_period_cap" }, open: null, now: NOW }); return d.action === "refuse" && d.reason === "spend_period_cap"; })());
ok("first ask creates", payRequestDecision({ settings: ON, report: clean, cap: CAP_OK, open: null, now: NOW }).action === "create");
ok("asking again reuses the open one", (() => { const d = payRequestDecision({ settings: ON, report: clean, cap: CAP_OK, open: row(), now: NOW }); return d.action === "reuse" && d.id === "r1"; })());
ok("a changed amount voids the old one", (() => { const d = payRequestDecision({ settings: ON, report: clean, cap: CAP_OK, open: approved({ amountCents: 2995 }), now: NOW }); return d.action === "replace" && d.cancelId === "r1"; })());
ok("an open one that ran out is replaced", payRequestDecision({ settings: ON, report: clean, cap: CAP_OK, open: approved({ expiresAt: new Date(NOW - 1).toISOString() }), now: NOW }).action === "replace");

// ---- 7. Approving ---------------------------------------------------------------
const yes = payDecideCheck({ row: row(), mayApprove: true, approve: true, settings: ON, cap: CAP_OK, now: NOW });
ok("approval lasts 24 hours", yes.ok && yes.expiresAt === new Date(NOW + 24 * 3600 * 1000).toISOString());
ok("not an approver", (() => { const d = payDecideCheck({ row: row(), mayApprove: false, approve: true, settings: ON, cap: CAP_OK, now: NOW }); return !d.ok && d.reason === "not_allowed"; })());
ok("already answered", (() => { const d = payDecideCheck({ row: approved(), mayApprove: true, approve: true, settings: ON, cap: CAP_OK, now: NOW }); return !d.ok && d.reason === "not_pending"; })());
ok("a day-old request ran out", (() => { const d = payDecideCheck({ row: row({ requestedAt: new Date(NOW - 25 * 3600 * 1000).toISOString() }), mayApprove: true, approve: true, settings: ON, cap: CAP_OK, now: NOW }); return !d.ok && d.reason === "expired"; })());
ok("approve with the setting off refuses", (() => { const d = payDecideCheck({ row: row(), mayApprove: true, approve: true, settings: PAY_SETTINGS_OFF, cap: CAP_OK, now: NOW }); return !d.ok && d.reason === "setting_off"; })());
ok("approve over the limit refuses", (() => { const d = payDecideCheck({ row: row(), mayApprove: true, approve: true, settings: ON, cap: { ok: false, reason: "spend_per_ad_cap" }, now: NOW }); return !d.ok && d.reason === "spend_per_ad_cap"; })());
ok("decline always works for an approver, limit or not", payDecideCheck({ row: row(), mayApprove: true, approve: false, settings: PAY_SETTINGS_OFF, cap: { ok: false, reason: "spend_per_ad_cap" }, now: NOW }).ok);

// ---- 8. What the helper hears, and the token ------------------------------------
ok("state: off", helperPayState(PAY_SETTINGS_OFF, approved(), NOW) === "off");
ok("state: waiting", helperPayState(ON, row(), NOW) === "waiting");
ok("state: approved", helperPayState(ON, approved(), NOW) === "approved");
ok("state: declined", helperPayState(ON, row({ status: "declined" }), NOW) === "declined");
ok("state: used", helperPayState(ON, row({ status: "redeemed" }), NOW) === "used" && helperPayState(ON, row({ status: "paid" }), NOW) === "used");
ok("state: ran out at 24 hours exactly", helperPayState(ON, approved(), NOW + HELPER_PAY_APPROVAL_TTL_MS) === "expired");
ok("live state one second before", payLiveState(approved(), NOW + HELPER_PAY_APPROVAL_TTL_MS - 1000) === "approved");
ok("token goes to the asker", mayIssuePayToken({ row: approved(), userId: OPERATOR, settings: ON, now: NOW }));
ok("token never goes to someone else", !mayIssuePayToken({ row: approved(), userId: OWNER, settings: ON, now: NOW }));
ok("no token while waiting", !mayIssuePayToken({ row: row(), userId: OPERATOR, settings: ON, now: NOW }));
ok("no token once used", !mayIssuePayToken({ row: approved({ redeemedAt: new Date(NOW).toISOString() }), userId: OPERATOR, settings: ON, now: NOW }));
ok("no token with the setting off", !mayIssuePayToken({ row: approved(), userId: OPERATOR, settings: PAY_SETTINGS_OFF, now: NOW }));

const base = { settings: ON, row: approved(), organizationId: ORG, rentalId: PROP, site: "kijiji", amountCents: 3384, tokenHash: "h".repeat(64), userId: OPERATOR, cap: CAP_OK, now: NOW } as const;
const why = (over: Record<string, unknown>) => { const r = payRedeemCheck({ ...base, ...over } as Parameters<typeof payRedeemCheck>[0]); return r.ok ? "ok" : r.reason; };
ok("redeem: all matching passes", why({}) === "ok");
ok("redeem: setting off", why({ settings: PAY_SETTINGS_OFF }) === "setting_off");
ok("redeem: no token", why({ tokenHash: "" }) === "token_wrong");
ok("redeem: wrong token", why({ tokenHash: "x".repeat(64) }) === "token_wrong");
ok("redeem: another account", why({ organizationId: "dddddddd-1111-4111-8111-dddddddddddd" }) === "token_wrong");
ok("redeem: another rental", why({ rentalId: "99999999-2222-4333-8444-555555555555" }) === "wrong_rental");
ok("redeem: another site", why({ site: "rentals_ca" }) === "wrong_rental");
ok("redeem: one cent more", why({ amountCents: 3385 }) === "amount_changed");
ok("redeem: one cent less", why({ amountCents: 3383 }) === "amount_changed");
ok("redeem: ran out", why({ now: NOW + HELPER_PAY_APPROVAL_TTL_MS }) === "expired");
ok("redeem: used once already", why({ row: approved({ status: "redeemed", redeemedAt: new Date(NOW).toISOString() }) }) === "used");
ok("redeem: paid already", why({ row: approved({ status: "paid" }) }) === "used");
ok("redeem: declined", why({ row: row({ status: "declined", tokenHash: "h".repeat(64) }) }) === "declined");
ok("redeem: still waiting", why({ row: row({ tokenHash: "h".repeat(64) }) }) === "expired");
ok("redeem: another person's helper", why({ userId: OWNER }) === "wrong_person");
ok("redeem: limit lowered since approval", why({ cap: { ok: false, reason: "spend_per_ad_cap" } }) === "spend_per_ad_cap");
ok("redeem: no row", why({ row: null }) === "token_wrong");

// ---- 9. After Pay ---------------------------------------------------------------
ok("outcome words are checked", cleanPayOutcome("paid") === "paid" && cleanPayOutcome("yes") === null);
ok("paid writes the ledger", payOutcomeLanding("paid").writeLedger && payOutcomeLanding("paid").status === "paid");
ok("pressed but unseen counts as spent", payOutcomeLanding("unknown").writeLedger);
ok("not pressed costs nothing", !payOutcomeLanding("not_pressed").writeLedger && payOutcomeLanding("not_pressed").status === "failed");
ok("a card check stop costs nothing", !payOutcomeLanding("stopped").writeLedger);

// ---- 10. Alerts -----------------------------------------------------------------
const plan = payNotifyPlan({ settings: ON, smsLive: true, quietHours: false, mobile: "+14165550100" });
ok("all three go by default", plan.email && plan.push && plan.sms);
ok("text off by setting", payNotifyPlan({ settings: { ...ON, notifySms: false }, smsLive: true, quietHours: false, mobile: "+14165550100" }).smsSkipped === "off");
// The 9 pm to 8 am hold is the account's own checkbox, off by default.
ok("quiet box is off by default", PAY_SETTINGS_OFF.smsQuietHours === false && paySettingsFromRow({ enabled: true }).smsQuietHours === false && paySettingsFromRow(null).smsQuietHours === false);
ok("quiet box reads from the row", paySettingsFromRow({ enabled: true, sms_quiet_hours: true }).smsQuietHours === true && paySettingsFromRow({ enabled: true, sms_quiet_hours: "yes" }).smsQuietHours === false);
ok("box off: the text goes at night too", (() => { const n = payNotifyPlan({ settings: ON, smsLive: true, quietHours: true, mobile: "+14165550100" }); return n.sms && n.smsSkipped === null; })());
const QUIET = { ...ON, smsQuietHours: true };
ok("box on: the text waits out 9 pm to 8 am", (() => { const n = payNotifyPlan({ settings: QUIET, smsLive: true, quietHours: true, mobile: "+14165550100" }); return !n.sms && n.smsSkipped === "quiet_hours"; })());
ok("box on: the text goes in the day", payNotifyPlan({ settings: QUIET, smsLive: true, quietHours: false, mobile: "+14165550100" }).sms);
ok("box on at night: email and the alert still go", (() => { const n = payNotifyPlan({ settings: QUIET, smsLive: true, quietHours: true, mobile: "+14165550100" }); return n.email && n.push; })());
ok("box on at night, email and alert off: email goes anyway", payNotifyPlan({ settings: { ...QUIET, notifyEmail: false, notifyPush: false }, smsLive: true, quietHours: true, mobile: "+14165550100" }).email);
ok("the checkbox words", PAY_SMS_QUIET_LABEL === "Don't text me between 9 pm and 8 am");
ok("no mobile, no text", payNotifyPlan({ settings: ON, smsLive: true, quietHours: false, mobile: "" }).smsSkipped === "no_mobile");
ok("texting not live, no text", payNotifyPlan({ settings: ON, smsLive: false, quietHours: false, mobile: "+14165550100" }).smsSkipped === "not_live");
ok("never silent: email goes when nothing else can", payNotifyPlan({ settings: { ...ON, notifyEmail: false, notifyPush: false, notifySms: false }, smsLive: true, quietHours: false, mobile: null }).email);
ok("email off holds when the alert is on", !payNotifyPlan({ settings: { ...ON, notifyEmail: false }, smsLive: false, quietHours: false, mobile: null }).email);

// ---- 10b. Which helper may call (HELPER_EXTENSION_IDS) ---------------------------
const EXT = "abcdefghijklmnopabcdefghijklmnop";
ok("no env: no ids", helperExtensionIds(undefined).length === 0 && helperExtensionIds(null).length === 0 && helperExtensionIds("").length === 0 && helperExtensionIds(" , ,").length === 0);
ok("malformed ids dropped", helperExtensionIds("nope, *, chrome-extension://x, " + EXT.slice(1)).length === 0);
ok("ids read, trimmed, deduped", helperExtensionIds(` ${EXT} ,${EXT.toUpperCase()},`).join() === EXT);
ok("empty list allows nobody", !helperOriginAllowed(`chrome-extension://${EXT}`, []));
ok("listed id passes", helperOriginAllowed(`chrome-extension://${EXT}`, [EXT]));
ok("another extension refused", !helperOriginAllowed("chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba", [EXT]));
ok("a web page refused", !helperOriginAllowed("https://app.vacantless.com", [EXT]) && !helperOriginAllowed(null, [EXT]) && !helperOriginAllowed(`chrome-extension://${EXT}/x`, [EXT]));
ok("not-set-up line names the setting", HELPER_PAY_NOT_CONFIGURED_LINE.includes("HELPER_EXTENSION_IDS"));
{
  const route = readFileSync(join(process.cwd(), "app", "api", "extension", "pay", "route.ts"), "utf8");
  const gate = route.indexOf("ids.length === 0");
  ok("route refuses before anything else when the list is missing", gate > 0 && gate < route.indexOf("getRequestUser()") && route.includes('"not_configured"') && !/ids\.length === 0 \|\|/.test(route));
  const mig = readFileSync(join(process.cwd(), "supabase", "migrations", "0365_helper_pay_approvals.sql"), "utf8");
  ok("migration: feature off by default", /enabled\s+boolean not null default false/.test(mig));
  ok("migration: quiet box off by default", /sms_quiet_hours\s+boolean not null default false/.test(mig));
}

// ---- 11. Audit ------------------------------------------------------------------
const audit = payAuditLines({ amountCents: 3384, site: "kijiji", askedBy: "Odette", askedAt: "2026-12-06T15:00:00Z", decidedBy: "Noam", decidedAt: "2026-12-06T15:02:00Z", status: "paid", paidAt: "2026-12-06T15:03:00Z", note: null, adUrl: "https://www.kijiji.ca/v-apartments-condos/windsor/x/1700000001", when: (i) => i.slice(11, 16) });
ok("audit: who asked", audit[0] === "Odette's helper asked to pay $33.84 on Kijiji, 15:00.");
ok("audit: who approved and when", audit[1] === "Noam approved $33.84, 15:02.");
ok("audit: paid", audit[2] === "Paid $33.84, 15:03.");
ok("audit: the ad link", audit[3].endsWith("/1700000001"));

// ---- 12. Reuse: the existing spend check (runs inside the app folder only) -------
const spendCap = join(process.cwd(), "lib", "spend-cap.ts");
if (existsSync(spendCap)) {
  import(spendCap).then((m: { periodSpendCheck: (i: { spentThisPeriodCents: number; nextChargeCents: number; periodMaxCents: number | null; perAdMaxCents: number | null }) => { ok: boolean; reason?: string } }) => {
    const within = m.periodSpendCheck({ spentThisPeriodCents: 3384, nextChargeCents: 3384, periodMaxCents: 10000, perAdMaxCents: 4000 });
    ok("with lib/spend-cap: within both limits", payCapCheck({ perAdMaxCents: 4000, revoked: false, cap: within as never }).ok);
    const promised = committedPayCents([approved({ id: "other" })], NOW, "r1");
    const over = m.periodSpendCheck({ spentThisPeriodCents: 3384 + promised, nextChargeCents: 3384, periodMaxCents: 10000, perAdMaxCents: 4000 });
    ok("with lib/spend-cap: another approval's money counts toward the month", !over.ok && over.reason === "spend_period_cap");
    done();
  });
} else {
  console.log("SKIP: lib/spend-cap.ts not found here (run from the app folder)");
  done();
}

function done() {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}
