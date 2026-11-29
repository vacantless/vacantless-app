// S847b: npx tsx scripts/test-s847b-price-text-paid-ads.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixPriceText, priceTextMismatches, syncPriceInText } from "../lib/listing-price-text";
import { latestPaidBySite, rentedPlan, shortDay } from "../lib/mark-rented";

// The real Suite 124 sentence.
const manitoba = "Measurements are approximate.\r\n\r\nAsking $3,150 per month. Available December 15, 2026.\r\n\r\nFirst appointment dates to be confirmed.";
const s1 = syncPriceInText(manitoba, 315000, 300000);
assert.equal(s1.replaced, 1);
assert.ok(s1.text!.includes("Asking $3,000 per month."), "Manitoba: rent follows the box");
assert.equal(syncPriceInText("Rent $3150/mo", 315000, 300000).text, "Rent $3000/mo", "keeps no-comma style");
assert.equal(syncPriceInText("Asking $3,150.00 a month", 315000, 300000).text, "Asking $3,000.00 a month");
assert.equal(syncPriceInText("Asking $31,500 total", 315000, 300000).replaced, 0, "not inside a bigger number");
assert.equal(syncPriceInText("Asking $3,1500", 315000, 300000).replaced, 0);
assert.equal(syncPriceInText(manitoba, 315000, 315000).replaced, 0, "no change, no edit");
assert.equal(syncPriceInText(manitoba, null, 300000).replaced, 0);
assert.equal(syncPriceInText(null, 315000, 300000).text, null);

assert.deepEqual(priceTextMismatches(manitoba, 300000), ["$3,150"], "the flag sees the old rent");
assert.deepEqual(priceTextMismatches(manitoba, 315000), [], "matching text is fine");
assert.deepEqual(priceTextMismatches("Parking is $150 per month. Rent is $3,000 per month.", 300000), [], "parking sentence ignored");
assert.deepEqual(priceTextMismatches("First and last required: deposit $6,300.", 300000), [], "deposit is not rent");
assert.deepEqual(priceTextMismatches("Only $2,995/mo!", 300000), ["$2,995"]);
assert.deepEqual(priceTextMismatches("Built in 2015. Close to transit.", 300000), [], "no rent words, no flag");
assert.ok(fixPriceText(manitoba, 300000).includes("Asking $3,000 per month."));
assert.deepEqual(priceTextMismatches(fixPriceText(manitoba, 300000), 300000), []);

// Paid ads named in the Mark as rented warning.
assert.equal(shortDay("2026-11-22"), "Nov 22");
const posts = [
  { id: "k", portal: "kijiji", status: "live", url: "https://k/1" },
  { id: "z", portal: "zumper", status: "live", url: "https://z/1" },
];
const paid = [
  { portal: "kijiji", amountCents: 3384, spentOn: "2026-11-22" },
  { portal: "kijiji", amountCents: 1000, spentOn: "2026-10-01" },
];
assert.equal(latestPaidBySite(paid).get("kijiji")!.amountCents, 3384, "newest payment");
const plan = rentedPlan({ posts, aliveChannels: ["kijiji", "zumper"], postingAllowed: true, paid });
const k = plan.find((l) => l.postId === "k")!;
assert.ok(k.line.includes("You cannot undo this on Kijiji yourself."), k.line);
assert.ok(k.line.includes("You paid $33.84 for it on Nov 22; a new ad costs that again."), k.line);
assert.equal(plan.find((l) => l.postId === "z")!.line, "We take this ad down for you.", "free Zumper unchanged");
const unpaid = rentedPlan({ posts, aliveChannels: ["kijiji"], postingAllowed: true });
assert.equal(unpaid.find((l) => l.postId === "k")!.line, "We delete this ad for you. You cannot undo this on Kijiji yourself.");
assert.ok(plan.every((l) => !/[–—]/.test(l.line)), "no dashes");

const actions = readFileSync("app/dashboard/properties/actions.ts", "utf8");
assert.match(actions, /description: priceSync\.text/, "the save writes the synced text");
assert.match(actions, /export async function fixPriceInText/);
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
assert.match(page, /id="price-text"/, "the rental page flags a wrong rent in the text");
assert.match(readFileSync("lib/mark-rented-server.ts", "utf8"), /from\("marketing_costs"\)/, "warning reads payments");
console.log("ok s847b price text and paid ads");
