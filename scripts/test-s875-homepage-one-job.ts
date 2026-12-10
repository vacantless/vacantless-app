// S875 (REVIEW-S875-FABLE findings 3 and 9, Noam's go 2026-12-10): the home
// page sells one job, answering and booking renters for a vacancy. It shows at
// most three prices, links to every plan, leads with the one proof figure that
// holds, and sends everything else to one line.
// Run: npx tsx scripts/test-s875-homepage-one-job.ts
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { TIERS } from "../lib/billing";
import { FILL_PACK_COPY, FILL_PACK_PRICE_CENTS } from "../lib/fill-pack";
import { HELPER_FILL_LINE } from "../lib/posting-copy";
import { PROOF } from "../lib/proof-stats";
import { HOME_SECTIONS } from "../lib/stranger-funnel";
import { QUESTIONS } from "../components/pricing-sections";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}
const read = (p: string) => readFileSync(p, "utf8");
const noComments = (s: string) =>
  s.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const raw = read("app/page.tsx");
const home = noComments(raw);
const main = home.slice(home.indexOf("<main>"), home.indexOf("</main>"));
const plansPage = read("app/pricing/page.tsx");
const plans = read("components/pricing-sections.tsx");
const kept = read("components/home-feature-sections.tsx");

// 1. One job: the promise, and eight sections.
ok("hero keeps the promise", home.includes("Every renter answered and booked.") && home.includes("You only show up."));
const order = ["<Hero />", "<ByHand />", "<SeeItWork />", "<HowItWorks />", "<HomePricing />", "<FounderBand />", "<Questions items={HOME_QUESTIONS} />", "<ClosingCta />"];
ok("sections in order", order.every((t, i) => main.includes(t) && (i === 0 || main.indexOf(order[i - 1]) < main.indexOf(t))));
ok("eight sections and no more", (main.match(/<[A-Z][A-Za-z]*( [^>]*)?\/>/g) ?? []).length === order.length);
ok("the page is short", raw.split("\n").length < 800);
ok("why it beats answering by hand: four pairs", (home.match(/\bhand: "/g) ?? []).length === 4 && home.includes("Why not just answer Marketplace by hand?"));
ok("the day-before reminder is an email", home.includes("a reminder email the day before"));

// 2. Everything else is off the page, behind one line.
for (const gone of ["StopDoing", "SavingsBand", "LeasingProof", "Automations", "LessTyping", "LittleThings", "RentOnlyCard", "VendorCostTable", "RentCostTable", "PaperworkCard", "PAID_FEATURE_GROUPS", "PRICING_CHOOSER"]) {
  ok(`home page has no ${gone}`, !home.includes(gone));
}
for (const word of [/T776/, /\bN4\b|\bN12\b|\bN1\b/, /Rotessa|Stripe/, /turnover/i, /touch-up|brighten/i, /inspection/i, /accountant/i]) {
  ok(`home page does not sell ${word.source}`, !word.test(home));
}
ok("one Also in Vacantless line", home.split("Also in Vacantless").length === 2);
ok("repairs and rent collection are named once, in that line", (home.match(/repairs?/gi) ?? []).length === 1 && (home.match(/rent collection/gi) ?? []).length === 1);
ok("the line links to pages that exist", ['href="/pricing#paid-plans"', 'href="/tools"', 'href="/how-to"'].every((h) => home.includes(h)) && existsSync("app/tools/page.tsx") && existsSync("app/how-to/page.tsx") && plans.includes('id="paid-plans"'));
ok("the sections that left are kept, unchanged in wording", ["What you stop doing", "Then it runs the rest.", "Less typing. Brighter photos.", "Little things that save you time and money."].every((t) => kept.includes(t)));
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? tsxFiles(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}
ok("no page shows the kept sections today", !tsxFiles("app").some((f) => /from "[^"]*home-feature-sections"/.test(read(f))));

// 3. Prices: at most three, read from the price files, and a link to the rest.
const planBlock = home.slice(home.indexOf("const HOME_PLANS"), home.indexOf("function HomePricing"));
ok("three plan cards", (planBlock.match(/^\s+href: "\/signup/gm) ?? []).length === 3);
ok("cards are Free, the Fill pack and Landlord", planBlock.includes("TIERS.free.name") && planBlock.includes("FILL_PACK_COPY.name") && planBlock.includes("TIERS.starter.name"));
ok("Landlord is the plan billing highlights", TIERS.starter.highlight === true && TIERS.starter.name === "Landlord");
ok("Landlord price comes from the price file", home.includes("Math.round(TIERS.starter.priceCents / 100)") && planBlock.includes("price: `CA$${LANDLORD_MONTHLY}`"));
ok("Fill pack price matches the price file", FILL_PACK_PRICE_CENTS === 5900 && planBlock.includes('price: "CA$59"'));
ok("two months free is true", TIERS.starter.yearlyCents === TIERS.starter.priceCents * 10 && planBlock.includes("Pay yearly and get two months free"));
// Every typed CA$ figure in the file: the three prices, and the made-up rent in the preview.
const typed = [...new Set(home.match(/CA\$[0-9][0-9,]*/g) ?? [])].sort();
ok("typed prices are 0, 59 and 29 only (1,650 is the preview's rent)", typed.join(" ") === ["CA$0", "CA$1,650", "CA$29", "CA$59"].sort().join(" "));
ok("the typed 29 is the Landlord month", Math.round(TIERS.starter.priceCents / 100) === 29);
const computed = [...new Set(home.match(/CA\$\$\{[^}]+\}/g) ?? [])];
ok("computed prices are the Landlord month only", computed.length === 1 && computed[0] === "CA$${LANDLORD_MONTHLY}");
ok("no yearly, Operator or extra-rental price", !/yearlyCents|TIERS\.growth|TIERS\.portfolio|EXTRA_RENTAL|\$290|\$79|\$149/.test(home));
ok("See all plans links to the plans page", /<Link href="\/pricing"[^>]*>\s*See all plans/.test(home));
ok("operators have a door to their plans", home.includes("Run 10 or more rentals?") && home.includes('href="/pricing#operator"') && plans.includes('anchor: "operator"'));
ok("the plans page shows every plan and the questions", plansPage.includes("<Pricing />") && plansPage.includes("<Questions />") && plansPage.includes('canonical: "https://www.vacantless.com/pricing"'));
ok("the plans page is in the sitemap", read("app/sitemap.ts").includes("`${WWW}/pricing`"));
const shownList = (name: string) => [...(home.slice(home.indexOf(`const ${name}`)).split("];")[0].matchAll(/^\s+"(.+)",$/gm))].map((m) => m[1]);
const freeShown = shownList("FREE_SHOWN");
const packShown = shownList("FILL_PACK_SHOWN");
ok("every Free line shown is a real Free feature", freeShown.length === 3 && freeShown.every((f) => TIERS.free.features.includes(f)));
ok("every Fill pack line shown is in the Fill pack copy", packShown.length === 3 && packShown.every((f) => (FILL_PACK_COPY.includes as readonly string[]).includes(f)));

// 4. Proof: the within-an-hour figure, from lib/proof-stats, with the honest label.
ok("proof reads PROOF.withinHour", home.includes("value: PROOF.withinHour") && !home.includes(`"${PROOF.withinHour}"`));
ok("booked viewings and inquiries are not headline numbers", !home.includes("PROOF.viewings") && !home.includes("PROOF.inquiries") && !home.includes("LEASING_PROOF_STATS") && !/viewings booked|renters booked a viewing\.|renter inquiries/.test(home));
ok("no typed count", !new RegExp(`\\b(${PROOF.inquiries}|${PROOF.viewings})\\b`).test(home));
ok("the figure is of renters who booked", home.includes("of renters who booked a viewing did it within an hour of asking."));
ok("related-party line stays", home.includes("a company our founder is a partner in") && home.includes("Your results will vary.") && home.includes("Counted {PROOF.countedOn}"));
ok("the launch partner is never named", ![raw, plansPage, plans, read("components/marketing-ui.tsx")].some((s) => /Agile/.test(s)));

// 5. True for a new account today: the helper fills, the landlord presses Post.
ok("posting line is the shared helper line", home.includes("HELPER_FILL_LINE") && HELPER_FILL_LINE.includes("we fill the form, you press Post"));
ok("step 3 says You press Post", home.includes("You press Post."));
ok("no promise to post for the landlord", !/we post|posted for you|post it for you|post.{0,20}for you|posts? (it )?everywhere/i.test(home));
ok("Kijiji's own fee is said", home.includes("{FILL_PACK_COPY.kijiji}") && FILL_PACK_COPY.kijiji.includes("You pay Kijiji directly."));

// 6. Questions: four, each one of the checked answers.
const keys = shownList("HOME_QUESTION_KEYS");
ok("four questions, all from the checked list", keys.length === 4 && keys.every((k) => QUESTIONS.some((x) => x.q === k)));
ok("the plans page keeps every question", QUESTIONS.length === 11);

// 7. Plumbing kept: header, visit counting, the signed-in redirect.
ok("header", home.includes('<MarketingHeader active="home" />'));
ok("visit beacon with the section list", /<VisitBeacon page="home" sections=\{HOME_SECTIONS/.test(home));
ok("signed-in visitors go to the dashboard", home.includes('if (user) redirect("/dashboard");'));
ok("section ids match the funnel list", HOME_SECTIONS.length === 8 && HOME_SECTIONS.slice(1).every((s) => (s.id === "questions" ? plans : home).includes(`id="${s.id}"`)));
ok("nav anchors still land", home.includes('id="how"') && home.includes('id="pricing"'));

// S875e: /pricing must not be redirected away (the S728 rule sent it to /#pricing).
{
  const cfg = read("next.config.mjs");
  ok("no redirect from /pricing", !/source: "\/pricing"/.test(cfg));
  ok("/plans goes to /pricing", cfg.includes('{ source: "/plans", destination: "/pricing", permanent: true }'));
  ok("no redirect to the gone #product section", !cfg.includes("/#product"));
}

// 8. Copy rules.
for (const [name, src] of [["home", raw], ["plans page", plansPage], ["plan sections", plans], ["kept sections", kept], ["shared bits", read("components/marketing-ui.tsx")]] as const) {
  ok(`${name}: no em dash`, !src.includes("—"));
}
ok("no en dash in the new home copy", !home.includes("–"));

console.log(`\ns875-homepage-one-job: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
