// S870a: the Send to Vacantless reply names the next 2 open viewing times
// (Noam, 2026-12-06: "Hi Priya, yes Unit 33 is available. Next viewings: Tue
// 6 pm, Wed 5:30 pm. Book here: <link>").
// Run: npx tsx scripts/test-s870a-shortcut-next-times.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildReplyKitCards, nextTwoTimesLabel, shortDayLabel, type ReplyKitCard } from "../lib/reply-kit";
import { shortcutReply, withNextTwoTimes } from "../lib/send-shortcut";
import type { DaySlots } from "../lib/booking";

let n = 0;
const ok = (cond: boolean, msg: string) => {
  assert.ok(cond, msg);
  n++;
};
const slot = (label: string) => ({ iso: "", label });

// The label.
ok(shortDayLabel("2026-12-08") === "Tue Dec 8", `short day: ${shortDayLabel("2026-12-08")}`);
const twoDays: DaySlots[] = [
  { dayKey: "2026-12-07", dayLabel: "", slots: [] },
  { dayKey: "2026-12-08", dayLabel: "", slots: [slot("6:00 PM"), slot("6:15 PM")] },
  { dayKey: "2026-12-09", dayLabel: "", slots: [slot("5:30 PM")] },
  { dayKey: "2026-12-10", dayLabel: "", slots: [slot("7:00 PM")] },
];
ok(nextTwoTimesLabel(twoDays) === "Tue Dec 8 at 6 PM, Wed Dec 9 at 5:30 PM", `first time of the next 2 open days: ${nextTwoTimesLabel(twoDays)}`);
ok(
  nextTwoTimesLabel([{ dayKey: "2026-12-08", dayLabel: "", slots: [slot("6:00 PM"), slot("6:30 PM"), slot("7:00 PM")] }]) === "Tue Dec 8 at 6 PM or 6:30 PM",
  "one open day: its first 2 times",
);
ok(nextTwoTimesLabel([{ dayKey: "2026-12-08", dayLabel: "", slots: [slot("11:00 AM")] }]) === "Tue Dec 8 at 11 AM", "one time only");
ok(nextTwoTimesLabel([{ dayKey: "2026-12-08", dayLabel: "", slots: [] }]) === null && nextTwoTimesLabel([]) === null, "no times = null");

// The reply.
const APP = "https://app.vacantless.com";
const cardsFor = (times: { hasViewingTimes: boolean; nextTimes: string | null; nextTwoTimes?: string | null }) =>
  buildReplyKitCards({
    appUrl: APP,
    properties: [{ id: "u33", address: "833 Pillette Rd, Unit 33, Windsor, ON", rent_cents: 125000, beds: 1, baths: 1, status: "available", archived_at: null }],
    posts: [{ id: "fb33", property_id: "u33", portal: "facebook", status: "live" }],
    timesByProperty: new Map([["u33", times]]),
    featuresByProperty: new Map([["u33", { pets_cats: true, pets_dogs: false, heat_included: true, hydro_included: false }]]),
  });
const open = cardsFor({ hasViewingTimes: true, nextTimes: "Tuesday, December 8 at 6:00 or 6:15 PM", nextTwoTimes: "Tue Dec 8 at 6 PM, Wed Dec 9 at 5:30 PM" })[0];
ok(open.nextTwoTimes === "Tue Dec 8 at 6 PM, Wed Dec 9 at 5:30 PM", "card carries the 2 times");

const first = shortcutReply({ card: open, site: "Facebook Marketplace", question: "Is this still available?", phone: null, renterName: "Priya Shah" });
ok(first.why === "ok" && !!first.text, "first reply copied");
const t = first.text!;
ok(t.startsWith("Hi Priya, yes, Unit 33 at 833 Pillette Rd is still available."), `names the renter and unit: ${t}`);
ok(t.includes("Next open viewings: Tue Dec 8 at 6 PM, Wed Dec 9 at 5:30 PM."), "the 2 times");
ok(t.indexOf("fb33") < t.indexOf("Next open viewings"), "times come right after the link");
ok(!t.includes("The next open times are"), "the first-day list is not repeated");
ok((t.match(/Next open viewings/g) ?? []).length === 1, "said once");
ok(!/[–—]/.test(t), "no dashes");

const viewing = shortcutReply({ card: open, site: "Facebook Marketplace", question: "", topic: "viewing", phone: null, renterName: "Priya" });
ok(!!viewing.text && viewing.text.includes("Next open viewings: Tue Dec 8 at 6 PM, Wed Dec 9 at 5:30 PM."), "a viewing question gets the times");
const pets = shortcutReply({ card: open, site: "Facebook Marketplace", question: "", topic: "pets", phone: null, renterName: "Priya" });
ok(!!pets.text && /Cats are welcome/.test(pets.text) && pets.text.includes("Next open viewings"), "an answered question gets the times too");
const both = shortcutReply({ card: open, site: "Facebook Marketplace", question: "", topic: "pets, utilities", phone: null, renterName: "Priya" });
ok(!!both.text && (both.text.match(/Next open viewings/g) ?? []).length === 1, "two answers: times once");
const applied = shortcutReply({ card: open, site: "Facebook Marketplace", question: "", topic: "applied", phone: null, renterName: "Priya" });
ok(!!applied.text && !applied.text.includes("Next open viewings"), "\"we got it\" reply has no times");

// By request: no times, keeps "Request a viewing".
const byRequest = cardsFor({ hasViewingTimes: false, nextTimes: null, nextTwoTimes: null })[0];
const br = shortcutReply({ card: byRequest, site: "Facebook Marketplace", question: "Is this still available?", phone: null, renterName: "Priya" });
ok(!!br.text && br.text.includes("Request a viewing") && !br.text.includes("Next open viewings"), "by-request rental: no times");
const stale = { ...open, hasViewingTimes: false } as ReplyKitCard;
ok(withNextTwoTimes("x https://a/b y", "https://a/b", stale, null) === "x https://a/b y", "guard: no viewing times");

// No 2-times label (older card): the old first-day line still shows.
const old = cardsFor({ hasViewingTimes: true, nextTimes: "Tuesday, December 8 at 6:00 or 6:15 PM" })[0];
const o = shortcutReply({ card: old, site: "Facebook Marketplace", question: "", phone: null, renterName: "Priya" });
ok(!!o.text && o.text.includes("The next open times are Tuesday, December 8") && !o.text.includes("Next open viewings"), "fallback keeps the old line");

// Rented: no times.
const rented = { ...open, available: false } as ReplyKitCard;
const r = shortcutReply({ card: rented, site: "Facebook Marketplace", question: "", phone: null, renterName: "Priya" });
ok(!!r.text && /rented now/.test(r.text) && !r.text.includes("Next open viewings"), "rented: no times");

// The loader reads the times the way /r does (get_public_availability + generateSlots).
const loader = readFileSync("lib/reply-kit-server.ts", "utf8");
ok(loader.includes("nextTwoTimes: nextTwoTimesLabel(days)") && loader.includes('rpc("get_public_availability"'), "loader fills the 2 times from the public availability");

console.log(`test-s870a-shortcut-next-times: ${n} passed`);
