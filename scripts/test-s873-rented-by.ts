// Run with: npx tsx scripts/test-s873-rented-by.ts
// S873 (REVIEW-S870): "Who rented it?" on Mark as rented and on a rented unit.
import { readFileSync } from "node:fs";
import {
  LEASE_PICK_OUTSIDE,
  LEASE_WINNER_PICKED_NOTE,
  pickLeaseWinner,
  rentedPickOptions,
  resolveLeaseChoice,
  type RentedPickLead,
} from "../lib/lease-winner";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}`);
  }
}

const base = { email: null, source: null, status: "new", acceptedOffer: false, lastViewingAt: null } as const;
const leads: RentedPickLead[] = [
  { ...base, id: "a", name: "Asker", createdAt: "2026-11-30T15:00:00Z", source: "Kijiji" },
  { ...base, id: "v1", name: "Viewer old", createdAt: "2026-11-01T15:00:00Z", lastViewingAt: "2026-11-10T22:00:00Z", source: "Facebook Marketplace" },
  { ...base, id: "v2", name: "Viewer new", createdAt: "2026-11-02T15:00:00Z", lastViewingAt: "2026-11-26T23:00:00Z", source: "website" },
  { ...base, id: "o", name: "Offer", createdAt: "2026-10-01T15:00:00Z", acceptedOffer: true },
  { ...base, id: "l", name: "Lost", createdAt: "2026-11-20T15:00:00Z", status: "lost" },
  { ...base, id: "x", name: "Already", createdAt: "2026-11-21T15:00:00Z", status: "leased" },
  { ...base, id: "e", name: "  ", email: "e@x.ca", createdAt: "2026-09-01T15:00:00Z" },
];
const opts = rentedPickOptions(leads);
ok("order: offer, viewings newest first, then newest asks", opts.map((o) => o.id).join(",") === "o,v2,v1,a,l,e");
ok("leased renter is not offered", !opts.some((o) => o.id === "x"));
ok("lost renter is offered (marking rented closes everyone as Lost)", opts.some((o) => o.id === "l"));
ok("viewing hint with date and site", opts.find((o) => o.id === "v2")!.hint === "viewing Nov 26, from your page");
ok("marketplace short name", opts.find((o) => o.id === "v1")!.hint.includes("from Marketplace"));
ok("offer hint", opts.find((o) => o.id === "o")!.hint.startsWith("signed the offer"));
ok("ask hint", opts.find((o) => o.id === "a")!.hint === "asked Nov 30, from Kijiji");
ok("blank name falls back to email", opts.find((o) => o.id === "e")!.label === "e@x.ca");
ok("max", rentedPickOptions(leads, { max: 2 }).length === 2);
ok("no dashes", opts.every((o) => !/[–—]/.test(o.label + o.hint)));

const cands = [
  { id: "a", status: "new", acceptedOffer: false },
  { id: "o", status: "new", acceptedOffer: true },
  { id: "x", status: "leased", acceptedOffer: false },
];
ok("empty choice keeps the offer rule", JSON.stringify(resolveLeaseChoice("", cands)) === JSON.stringify({ winner: pickLeaseWinner(cands), picked: false }));
ok("empty choice picks the one offer", resolveLeaseChoice(undefined, cands).winner === "o");
ok("outside: nobody", resolveLeaseChoice(LEASE_PICK_OUTSIDE, cands).winner === null);
ok("picked renter wins over the offer", JSON.stringify(resolveLeaseChoice("a", cands)) === JSON.stringify({ winner: "a", picked: true }));
ok("unknown id falls back to the rule", resolveLeaseChoice("zzz", cands).winner === "o" && !resolveLeaseChoice("zzz", cands).picked);
ok("already leased cannot be picked", resolveLeaseChoice("x", cands).picked === false);
ok("picked note", /picked as the renter who rented/.test(LEASE_WINNER_PICKED_NOTE));

const card = readFileSync("app/dashboard/properties/[id]/mark-rented-card.tsx", "utf8");
ok("card asks who rented it", card.includes("Who rented it?") && card.includes('name="rented_by"'));
ok("card defaults to the signed offer", card.includes("defaultValue={pick.offerPick"));
ok("card offers outside", card.includes("LEASE_PICK_OUTSIDE"));
const actions = readFileSync("app/dashboard/properties/actions.ts", "utf8");
const fnStart = actions.indexOf("export async function markPropertyRented");
const fn = actions.slice(fnStart, actions.indexOf("export async function", fnStart + 10));
ok("choice reaches markLeaseWinner", fn.includes('choice: String(formData.get("rented_by")'));
ok("winner still before the rented notice", fn.indexOf("markLeaseWinner") < fn.indexOf("notifyWaitingRentersRented"));
ok("after-the-fact action exists", actions.includes("export async function setPropertyRentedBy") && actions.includes("setRentedBy({"));
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("rented unit shows the card", page.includes('p.status === "leased" && !unitArchived') && page.includes("<RentedByCard"));
const server = readFileSync("lib/lease-winner-server.ts", "utf8");
ok("after-the-fact never emails", !/send[A-Z]\w*\(/.test(server));
ok("after-the-fact only when nobody is Leased", server.includes('.eq("status", "leased")') && server.includes("(count ?? 0) > 0"));

console.log(`s873-rented-by: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
