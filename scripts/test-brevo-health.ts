// S875: the health email's Brevo check (lib/brevo-health.ts), with a fake fetch.
import assert from "node:assert/strict";
import { brevoEventsToList, brevoProblems, brevoWaitMs, BREVO_EVENTS } from "../lib/brevo-health";

let passed = 0;
let failed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { failed++; console.error(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`); }
}
const NOW = Date.parse("2026-12-10T13:00:00Z");
function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}
function fake(script: (url: string, n: number) => Response) {
  const urls: string[] = [];
  const waits: number[] = [];
  const f = async (url: string) => { urls.push(url); return script(url, urls.length); };
  const sleep = async (ms: number) => { waits.push(ms); };
  return { urls, waits, f, sleep };
}
const ZERO = { hardBounces: 0, softBounces: 0, blocked: 0, invalid: 0, spamReports: 0 };

(async () => {
  await t("wait comes from Brevo's reset header, 1 to 15 s, 5 s if missing", () => {
    assert.equal(brevoWaitMs("3"), 3000);
    assert.equal(brevoWaitMs("0"), 1000);
    assert.equal(brevoWaitMs("45"), 15000);
    assert.equal(brevoWaitMs(null), 5000);
    assert.equal(brevoWaitMs("soon"), 5000);
  });
  await t("zero totals: only 'error' is listed; missing totals: list all six", () => {
    assert.deepEqual(brevoEventsToList(ZERO), ["error"]);
    assert.deepEqual(brevoEventsToList({ ...ZERO, spamReports: 2, hardBounces: 1 }), ["hardBounces", "error", "spam"]);
    assert.deepEqual(brevoEventsToList(null), [...BREVO_EVENTS]);
  });
  await t("a quiet day is two calls and checked", async () => {
    const x = fake((u) => (u.includes("aggregatedReport") ? reply(200, ZERO) : reply(200, { events: [] })));
    const r = await brevoProblems("k", x.f, x.sleep, NOW);
    assert.equal(r.checked, true);
    assert.equal(x.urls.length, 2);
    assert.ok(x.urls[1].includes("event=error"));
  });
  await t("Dec 10 case: spam 429 then fine after Brevo's wait", async () => {
    let spamHits = 0;
    const x = fake((u) => {
      if (u.includes("aggregatedReport")) return reply(200, { ...ZERO, spamReports: 1 });
      if (u.includes("event=spam") && spamHits++ === 0) return reply(429, {}, { "x-sib-ratelimit-reset": "8" });
      if (u.includes("event=spam")) return reply(200, { events: [{ email: "a@b.c", subject: "Hi", date: "2026-12-10T05:00:00Z" }] });
      return reply(200, { events: [] });
    });
    const r = await brevoProblems("k", x.f, x.sleep, NOW);
    assert.equal(r.checked, true, r.note);
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].event, "spam");
    assert.ok(x.waits.includes(8000));
  });
  await t("three 429s in a row: not checked, says which list", async () => {
    const x = fake((u) => (u.includes("aggregatedReport") ? reply(200, { ...ZERO, blocked: 1 }) : u.includes("blocked") ? reply(429, {}) : reply(200, { events: [] })));
    const r = await brevoProblems("k", x.f, x.sleep, NOW);
    assert.equal(r.checked, false);
    assert.equal(r.note, "brevo blocked 429");
  });
  await t("waits never pass the 35 s budget", async () => {
    const x = fake((u) => (u.includes("aggregatedReport") ? reply(200, null) : reply(429, {}, { "x-sib-ratelimit-reset": "60" })));
    await brevoProblems("k", x.f, x.sleep, NOW);
    const rateWaits = x.waits.filter((w) => w > 1000);
    assert.ok(rateWaits.reduce((a, b) => a + b, 0) <= 35000, String(rateWaits));
  });
  await t("totals call failing falls back to all six lists", async () => {
    const x = fake((u) => (u.includes("aggregatedReport") ? reply(500, {}) : reply(200, { events: [] })));
    const r = await brevoProblems("k", x.f, x.sleep, NOW);
    assert.equal(r.checked, true);
    assert.equal(x.urls.length, 7);
  });
  await t("events older than 24 hours are dropped", async () => {
    const x = fake((u) => (u.includes("aggregatedReport") ? reply(200, { ...ZERO, hardBounces: 2 }) : u.includes("hardBounces")
      ? reply(200, { events: [{ email: "old@x", date: "2026-12-09T05:00:00Z" }, { email: "new@x", date: "2026-12-10T05:00:00Z" }] })
      : reply(200, { events: [] })));
    const r = await brevoProblems("k", x.f, x.sleep, NOW);
    assert.deepEqual(r.problems.map((p) => p.email), ["new@x"]);
  });
  await t("no key: not checked", async () => {
    const r = await brevoProblems(undefined);
    assert.equal(r.checked, false);
    assert.equal(r.note, "no Brevo key");
  });
  await t("route uses the module and no longer has its own Brevo loop", async () => {
    const { readFileSync } = await import("node:fs");
    const route = readFileSync("app/api/cron/health-digest/route.ts", "utf8");
    assert.ok(route.includes('from "@/lib/brevo-health"'));
    assert.ok(route.includes("brevoProblems(process.env.BREVO_API_KEY)"));
    assert.ok(!route.includes("statistics/events"));
  });
  console.log(`\nbrevo-health: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
