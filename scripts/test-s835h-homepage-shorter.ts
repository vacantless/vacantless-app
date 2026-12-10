// S835h: the homepage is shorter and loses nothing (Noam 2026-11-23: "15
// screens long is tough" and "without losing anything important"). Folds are
// plain <details>, so every line stays in the page.
// S875 (REVIEW-S875-FABLE finding 3, Noam 2026-12-10): the home page now sells
// one job. The full plan list moved to /pricing (components/pricing-sections.tsx)
// and the other feature sections are kept, not shown, in
// components/home-feature-sections.tsx. The folds are checked where they live
// now, and the home page is checked for what it is today.
// Run: npx tsx scripts/test-s835h-homepage-shorter.ts
import { readFileSync } from "node:fs";

let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) console.log(`ok   ${name}`);
  else {
    failed++;
    console.log(`FAIL ${name}`);
  }
}
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const home = noComments(readFileSync("app/page.tsx", "utf8"));
const pricing = noComments(readFileSync("components/pricing-sections.tsx", "utf8"));
const kept = noComments(readFileSync("components/home-feature-sections.tsx", "utf8"));
const plansPage = noComments(readFileSync("app/pricing/page.tsx", "utf8"));
const band = noComments(readFileSync("components/savings-band.tsx", "utf8"));
const table = noComments(readFileSync("components/vendor-cost-table.tsx", "utf8"));

// Pricing: the paid-plan list folds; plan prices stay open.
const paid = pricing.slice(pricing.indexOf('id="paid-plans"'), pricing.indexOf("<VendorCostTable"));
ok("the plans page shows the full plan list", plansPage.includes("<Pricing />") && plansPage.includes("<Questions />") && pricing.includes('id="paid-plans"'));
ok("paid-plan list sits inside a fold", /<details[\s\S]*PAID_FEATURE_GROUPS\.map\(\(g\) => \([\s\S]*g\.items\.map[\s\S]*<\/details>/.test(paid));
ok("the group names stay open above the fold", paid.indexOf("g.head).join") > 0 && paid.indexOf("g.head).join") < paid.indexOf("<details"));
ok("the fold says how many features", /See all \{PAID_FEATURE_GROUPS\.reduce/.test(paid));
ok("the support line stays open", paid.indexOf("PAID_SUPPORT_LINE") > paid.indexOf("</details>"));
const plans = pricing.slice(pricing.indexOf("{PLANS.map"), pricing.indexOf('id="paid-plans"'));
ok("plan cards are not folded", !plans.includes("<details"));
// S868: the Posting card left the homepage; Rent collection keeps its anchor.
ok("no Posting card on the homepage or the plans page", !home.includes("<PostingAddonCard") && !pricing.includes("<PostingAddonCard"));
ok("rent card keeps its anchor, on the plans page", pricing.includes('id="rent-only"') && !home.includes('id="rent-only"'));

// Then it runs the rest (kept, off the home page): three points open, the rest one tap away.
ok("three points shown per card", /AUTOMATION_POINTS_SHOWN = 3/.test(kept));
ok("a fold never hides a single line", /if \(extra < 2\) return <AutomationPointList points=\{points\} \/>/.test(kept));
ok("folded points are still rendered", /points\.slice\(AUTOMATION_POINTS_SHOWN\)/.test(kept));
ok("every card uses the fold", kept.includes("<AutomationPoints points={a.points} />"));
const turn = kept.slice(kept.indexOf('kicker: "Turnovers"'), kept.indexOf('kicker: "Rent increases"'));
const lines = turn.split("\n").filter((l) => /^\s+"/.test(l));
ok("turnovers keeps six points", lines.length === 6);
ok("turnovers shows the stall line in the first three", lines.slice(0, 3).some((l) => l.includes("you hear when one stalls")));

// The paperwork section is now a card in Little things.
const main = home.slice(home.indexOf("<main>"), home.indexOf("</main>"));
ok("no separate paperwork section", !main.includes("AfterTheLease") && !home.includes("function AfterTheLease"));
ok("paperwork card leads Little things", /md:grid-cols-2">\s*<PaperworkCard \/>\s*\{LITTLE_THING_GROUPS\.map/.test(kept));
ok("the #paperwork anchor is kept once", kept.split('id="paperwork"').length === 2);
ok("all three paperwork items and links kept", ["/tools\"", "/tools/standard-lease", "/tools/rent-increase", "Official LTB notices, filled in", "The Ontario Standard Lease", "Free tools, no sign-up"].every((t) => kept.includes(t)));
ok("the Ontario line is kept", kept.includes("For Ontario rentals. The forms come straight from the tenancy you already have."));

// S875: the home page is eight sections, in this order.
const order = ["<Hero />", "<ByHand />", "<SeeItWork />", "<HowItWorks />", "<HomePricing />", "<FounderBand />", "<Questions items={HOME_QUESTIONS} />", "<ClosingCta />"];
ok("eight sections and no more", (main.match(/<[A-Z][A-Za-z]* [^>]*\/>|<[A-Z][A-Za-z]*\/>/g) ?? []).length === order.length);
for (const gone of ["StopDoing", "SavingsBand", "LeasingProof", "Automations", "LessTyping", "LittleThings", "RentOnlyCard", "VendorCostTable", "RentCostTable", "PaperworkCard"]) {
  ok(`home page does not render ${gone}`, !home.includes(gone));
}
ok("home page is short", home.split("\n").length < 800);
ok("home page links to every plan", /<Link href="\/pricing"[^>]*>\s*See all plans/.test(home));
ok("home page keeps the rest to one line", home.split("Also in Vacantless").length === 2 && home.includes('href="/pricing#paid-plans"'));
ok("home page does not lead with booked viewings or inquiry counts", !home.includes("PROOF.viewings") && !home.includes("PROOF.inquiries") && !home.includes("LEASING_PROOF_STATS") && !/viewings booked|renter inquiries/.test(home));
ok("sections in order", order.every((t, i) => main.includes(t) && (i === 0 || main.indexOf(order[i - 1]) < main.indexOf(t))));

// S835g fixes read on the live page.
ok("the band is as wide as the rest of the page", band.includes("w-[min(1120px,calc(100%-32px))]"));
ok("about comes before the number", band.indexOf("about </span>") > 0 && band.indexOf("about </span>") < band.indexOf("CA${sub.low}") && !band.includes("a month, about"));
ok("table prices do not wrap on a wide screen", table.includes("sm:whitespace-nowrap"));
ok("no em dash", ![home, band, table, pricing, kept, plansPage].some((s) => s.includes("—")));

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
