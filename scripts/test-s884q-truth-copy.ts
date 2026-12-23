// S884q (2026-12-22): the truth pass on public copy, after an outside review of
// the live site and the owner's decisions the same day: "Bank debit remains a
// paid feature. Preserve free e-transfer recognition for one tenancy. Present
// three primary pricing options while retaining access to additional relevant
// plans." Each check below guards one fix. Run: CI=1 npx tsx scripts/test-s884q-truth-copy.ts
import assert from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProofStats } from "../components/marketing-chrome";
import { CONTACT_LABEL } from "../components/marketing-ui";
import { FREE_RENT_LINE, Pricing, QUESTIONS } from "../components/pricing-sections";
import { EXTRA_RENTAL, POSTING_OFFER, TIERS, canCollectRentByPlan, etransferAutoLeaseLimit, isPaidPlan } from "../lib/billing";
import { FILL_PACK_COPY, FILL_PACK_PRICE_CENTS } from "../lib/fill-pack";
import { checkPlainLanguage } from "../lib/i18n/plain-words";
import { LIFECYCLE_LINE, LIFECYCLE_TENANCY, LIFECYCLE_VACANCY } from "../lib/lifecycle-line";
import { PARTNER_FREE_PLAN, PARTNER_PLAN_SHOWN } from "../lib/partner-course";
import { LEASING_PROOF_STATS, POSTING_OFFER_PROOF, PROOF, PROOF_DISCLOSURE } from "../lib/proof-stats";

let passed = 0;
function ok(name: string, cond: unknown) {
  assert.ok(cond, name);
  passed++;
}
const read = (p: string) => readFileSync(p, "utf8");
const noComments = (s: string) => s.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
function tsx(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsx(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}
const words = (s: string) => s.trim().split(/\s+/).length;
const dollars = (cents: number) => `CA$${Math.round(cents / 100).toLocaleString("en-CA")}`;

// 1. The one statistic never appears bare.
ok("the disclosure is the owner's wording", PROOF_DISCLOSURE === "From rentals in Windsor, Ontario run by our launch partner, a company our founder is a partner in. Your results will vary.");
ok("every stat carries the disclosure as data", LEASING_PROOF_STATS.length > 0 && LEASING_PROOF_STATS.every((s) => s.disclosure === PROOF_DISCLOSURE));
const statsHtml = renderToStaticMarkup(createElement(ProofStats, { stats: LEASING_PROOF_STATS }));
ok("ProofStats prints the figure and the disclosure together", statsHtml.includes(PROOF.withinHour) && statsHtml.includes(PROOF_DISCLOSURE.replace(/&/g, "&amp;")));
ok("ProofStats cannot be given a stat without a disclosure", /stats: readonly ProofStat\[\]/.test(read("components/marketing-chrome.tsx")) && /disclosure: string/.test(read("lib/proof-stats.ts")));
// Every page or component that shows the figure either renders it through
// ProofStats or prints the related-party line and "Your results will vary."
const showsFigure = [...tsx("app"), ...tsx("components")].filter((f) => /PROOF\.withinHour|LEASING_PROOF_STATS/.test(noComments(read(f))));
ok("the figure is shown somewhere", showsFigure.length >= 4);
for (const f of showsFigure) {
  const src = noComments(read(f));
  const viaComponent = src.includes("LEASING_PROOF_STATS") && /<ProofStats stats=\{(LEASING_PROOF_STATS|STATS)\}/.test(src) && !/STATS\.map|LEASING_PROOF_STATS\.map/.test(src);
  const typedIn = src.includes("a company our founder is a partner in") && src.includes("Your results will vary.");
  ok(`${f}: the disclosure renders with the figure`, viaComponent || typedIn);
}
ok("no page types the figure in", [...tsx("app"), ...tsx("components")].every((f) => !read(f).includes(`"${PROOF.withinHour}"`)));

ok("the Posting offer proof line carries it too", POSTING_OFFER_PROOF.includes("a company our founder is a partner in") && POSTING_OFFER_PROOF.endsWith("Your results will vary."));

// 2a. Prepared for you, not done for you.
const kept = read("components/home-feature-sections.tsx");
ok("2a: the kept section says prepared", kept.includes("rent recorded, the rent increase notice filled in, repairs lined up for your OK, and tax papers ready for your accountant"));
ok("2a: the old done-for-you line is gone", !/rent collected, rent increases served|repairs booked, and the books and tax papers done/.test(kept));

// 2b. The sites have their own limits. No number is stated here.
const kijijiAnswer = QUESTIONS.find((q) => q.q === "Who pays the Kijiji fee?")?.a ?? "";
ok("2b: pricing FAQ says free up to their own limits", kijijiAnswer.includes("Rentals.ca and Zumper are free up to their own limits."));
ok("2b: the Posting offer says the same", POSTING_OFFER.fees.includes("Rentals.ca and Zumper are free up to their own limits."));
ok("2b: no file says the two sites are simply free", [...tsx("app"), ...tsx("components"), ...tsx("lib")].every((f) => !/Zumper are free[.",]/.test(read(f))));

// 2c. Set Live posts to the Facebook Page only when the Page is connected.
const mail = read("lib/onboarding-emails.ts");
ok("2c: the welcome steps make the Page conditional", mail.includes("Press Set Live. If your Facebook Page is connected, your rental is posted there.") && !mail.includes("Your Facebook Page posts from here"));

// 2d. The company is its founder.
ok("2d: the shared label", CONTACT_LABEL === "Talk to the founder");
ok("2d: no page or component says our team", [...tsx("app"), ...tsx("components")].every((f) => !noComments(read(f)).includes("Talk to our team")));
ok("2d: the shared closing band and About use the constant", read("components/marketing-chrome.tsx").includes("{CONTACT_LABEL}") && read("app/about/page.tsx").includes("{CONTACT_LABEL}"));
ok("2d: a person can still be reached from About", read("app/about/page.tsx").includes("href={CONTACT_HREF}"));

// 3. About says what the product does, and makes no unverified claim.
const about = noComments(read("app/about/page.tsx"));
ok("3: the lines that argued against the product are gone", !/Not an all-in-one|not trying to manage|narrow on purpose/.test(about));
ok("3: the outcome claim is gone", !/results are the reason|numbers are the reason/.test(about));
ok("3: the founder's story and his related-party line stay", about.includes("I am a working landlord.") && about.includes("at a company I am a partner in") && about.includes("<ProofStats stats={STATS} />"));
ok("3: new, small, Toronto, and the founder answers", about.includes("Vacantless is new and small.") && about.includes("made in") && about.includes("Toronto") && about.includes("I answer the email"));
ok("3: nothing about hosting, insurance, staff, customer counts or a brokerage", !/database|hosted|insur|employees|staff|customers|landlords use|brokerage|Royal LePage/i.test(about));
ok("3: the e-Transfer limit on Free is read from the code", about.includes('etransferAutoLeaseLimit("free")') && etransferAutoLeaseLimit("free") === 1);
ok("3: bank debit is named as a paid feature", about.includes("Rent by bank debit is on paid plans"));

// 4. The partner page names a real plan, and the example is marked as one.
const partners = noComments(read("app/partners/page.tsx"));
ok("4: no plan called Growth on the partner page", !/Growth|GROWTH/.test(partners));
ok("4: the plan name comes from the code that grants it", PARTNER_FREE_PLAN === "growth" && PARTNER_PLAN_SHOWN === TIERS.growth.name && partners.includes("${PARTNER_PLAN_SHOWN} free with no card"));
ok("4: the example caveat", partners.includes("An example, not a forecast. The program is new and no partner has earned this yet.") && partners.includes("{EXAMPLE_CAVEAT}"));
ok("4: the caveat sits under the worked example", partners.indexOf("{EXAMPLE_CAVEAT}") > partners.indexOf("those 24 landlords are worth up to"));

// 5. Bank debit is a paid feature. Free records the e-Transfer for one lease.
ok("5: the entitlements", canCollectRentByPlan("free") === false && canCollectRentByPlan("starter") === true && etransferAutoLeaseLimit("free") === 1 && etransferAutoLeaseLimit("starter") === null);
ok("5: the Free rent line", FREE_RENT_LINE === "Your tenant's e-Transfer is recorded for one lease. Rent by bank debit is on paid plans.");
ok("5: the FAQ answer on Free says it", (QUESTIONS.find((q) => q.q === "What does Free include?")?.a ?? "").includes(FREE_RENT_LINE));
const DEBIT_FREE = /(pre-authorized debit|bank debit)[^.]{0,80}\b(is free|for free|free on every plan|on every plan|on all plans|included on Free)\b|\b(free|every plan|all plans)\b[^.]{0,40}(pre-authorized debit|bank debit)/i;
const offenders = [...tsx("app"), ...tsx("components"), ...tsx("lib")]
  .flatMap((f) => noComments(read(f)).split("\n").filter((l) => DEBIT_FREE.test(l) && !/every paid plan|on paid plans|Free you record|On Free you|not Free|the free plan\. A paid plan adds/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 140)}`));
ok(`5: no sentence calls bank debit free or on every plan${offenders.length ? `\n${offenders.join("\n")}` : ""}`, offenders.length === 0);
ok("5: the vendor table and Money page keep 'every paid plan'", read("lib/vendor-costs.ts").includes("included on every paid plan") && read("app/dashboard/money/page.tsx").includes("Included on every paid plan"));

// 6. Three primary cards in order, prices read from TIERS, every plan kept.
const html = renderToStaticMarkup(createElement(Pricing));
const cardsHtml = html.slice(0, html.indexOf("More ways to start or grow"));
const moreHtml = html.slice(html.indexOf("More ways to start or grow"), html.indexOf('id="paid-plans"'));
const cardNames = [...cardsHtml.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map((m) => m[1]);
ok("6: three primary cards, in order", cardNames.length === 3 && cardNames[0] === TIERS.free.name && cardNames[1] === TIERS.starter.name && cardNames[2] === TIERS.growth.name);
ok("6: the card names are Free, Landlord, Operator 25", cardNames.join("|") === "Free|Landlord|Operator 25");
const text = (h: string) => h.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const cardsText = text(cardsHtml);
ok("6: Landlord price and size read from TIERS", cardsText.includes(`${dollars(TIERS.starter.priceCents)} a month, up to ${TIERS.starter.rentalCap} rentals`) && dollars(TIERS.starter.priceCents) === "CA$29" && TIERS.starter.rentalCap === 9);
ok("6: Operator 25 price and size read from TIERS", cardsText.includes(`${dollars(TIERS.growth.priceCents)} a month, up to ${TIERS.growth.rentalCap} rentals`) && dollars(TIERS.growth.priceCents) === "CA$79" && TIERS.growth.rentalCap === 25);
ok("6: Free shows CA$0 and its rent line", cardsText.includes("CA$0 one rental, no card") && cardsText.includes("Rent on Free: your tenant's e-Transfer is recorded for one lease. Rent by bank debit is on paid plans."));
ok("6: the yearly prices stay on the cards", cardsText.includes(`or ${dollars(TIERS.starter.yearlyCents ?? 0)} a year. Two months free.`) && cardsText.includes(`or ${dollars(TIERS.growth.yearlyCents ?? 0)} a year. Two months free.`) && TIERS.starter.yearlyCents === TIERS.starter.priceCents * 10 && TIERS.growth.yearlyCents === TIERS.growth.priceCents * 10);
ok("6: Landlord is the marked card, and only Landlord", (cardsHtml.match(/Best for most landlords/g) ?? []).length === 1 && cardsHtml.indexOf("Best for most landlords") > cardsHtml.indexOf(">Landlord<") && cardsHtml.indexOf("Best for most landlords") < cardsHtml.indexOf(">Operator 25<"));
ok("6: every Free feature is still listed", TIERS.free.features.every((f) => cardsText.includes(f)));
ok("6: the three buy paths are the ones the page had", cardsHtml.includes('href="/signup"') && cardsHtml.includes('href="/signup?plan=starter"') && cardsHtml.includes('href="/signup?plan=growth"'));
ok("6: the anchors other pages link to are on the cards", cardsHtml.includes('id="landlord"') && cardsHtml.includes('id="operator"') && html.includes('id="paid-plans"') && html.includes('id="rent-only"'));
const moreText = text(moreHtml);
ok("6: the Fill pack is kept with its price and path", moreHtml.includes('id="fill-pack"') && moreText.includes("One vacancy?") && moreText.includes(`${FILL_PACK_COPY.name}: ${dollars(FILL_PACK_PRICE_CENTS)} once`) && dollars(FILL_PACK_PRICE_CENTS) === "CA$59" && moreHtml.includes('href="/signup"') && moreText.includes("Start free, add a Fill pack at Set Live"));
ok("6: the Fill pack sentence is read from its own list", moreText.includes(FILL_PACK_COPY.includes[0]) && moreText.includes("applications and a signed offer online") && moreText.includes(FILL_PACK_COPY.refund) && moreText.includes(FILL_PACK_COPY.kijiji));
ok("6: Operator 75 is kept with its price and a path sign-up accepts", moreText.includes(`${TIERS.portfolio.name}: ${dollars(TIERS.portfolio.priceCents)} a month`) && moreText.includes(`Up to ${TIERS.portfolio.rentalCap} rentals`) && moreHtml.includes('href="/signup?plan=portfolio"') && isPaidPlan("portfolio") && dollars(TIERS.portfolio.priceCents) === "CA$149");
ok("6: the price above 75 rentals is kept", moreText.includes(`${dollars(EXTRA_RENTAL.priceCents)} a month`) && moreText.includes(`More than ${TIERS.portfolio.rentalCap} rentals?`) && moreHtml.includes('href="mailto:hello@vacantless.com"') && dollars(EXTRA_RENTAL.priceCents) === "CA$2");
ok("6: the row has three entries and no plan the page did not sell", (moreHtml.match(/<h4/g) ?? []).length === 3 && !/Premium|Managed|Posting/.test(moreText));
const src = read("components/pricing-sections.tsx");
ok("6: no price is typed into the cards or the row", !/CA\$\d/.test(noComments(src.slice(src.indexOf("export function Pricing"), src.indexOf('id="paid-plans"')))) && !/CA\$\d/.test(noComments(src.slice(src.indexOf("const PLANS"), src.indexOf("Questions */")))));
ok("6: the pricing page still shows the section", read("app/pricing/page.tsx").includes("<Pricing />") && read("app/pricing/page.tsx").includes("<Questions />"));

// 7. The lifecycle line, on /pricing above the cards and on /about.
ok("7: each sentence is under 14 words", words(LIFECYCLE_VACANCY) < 14 && words(LIFECYCLE_TENANCY) < 14 && LIFECYCLE_LINE === `${LIFECYCLE_VACANCY} ${LIFECYCLE_TENANCY}`);
ok("7: vacancy first, then tenancy", /vacancy/.test(LIFECYCLE_VACANCY) && /rented/.test(LIFECYCLE_TENANCY) && /rent recorded/.test(LIFECYCLE_TENANCY));
ok("7: on /pricing, above the cards", html.includes(LIFECYCLE_VACANCY) && html.indexOf(LIFECYCLE_VACANCY) < html.indexOf(">Landlord<"));
ok("7: on /about", about.includes("{LIFECYCLE_VACANCY} {LIFECYCLE_TENANCY}"));

// Plain words and no em dashes in the new interface strings.
// The disclosure is the owner's given wording ("launch partner" is also on the
// home page), so it is checked for em dashes below but not for banned words.
ok("no em dash in the disclosure", !PROOF_DISCLOSURE.includes("\u2014"));
const NEW_STRINGS = [CONTACT_LABEL, FREE_RENT_LINE, LIFECYCLE_VACANCY, LIFECYCLE_TENANCY, "Best for most landlords", "An example, not a forecast. The program is new and no partner has earned this yet.", "Email us about a larger account", "Each rental above that"];
for (const s of NEW_STRINGS) {
  // "plan" is banned for rental-site wording; on the price list "paid plans" is
  // the product's own term (lib/billing.ts PAD_PLAN_LINE), so that one is let by.
  const banned = checkPlainLanguage(s).filter((f) => f.rule === "banned_word" && !/"plan"/.test(f.detail ?? ""));
  ok(`plain words: ${s.slice(0, 40)}${banned.length ? ` (${JSON.stringify(banned)})` : ""}`, banned.length === 0);
  ok(`no em dash: ${s.slice(0, 40)}`, !s.includes("\u2014"));
}
for (const f of ["lib/lifecycle-line.ts", "lib/proof-stats.ts", "components/pricing-sections.tsx", "app/about/page.tsx", "app/partners/page.tsx", "components/marketing-ui.tsx", "scripts/test-s884q-truth-copy.ts"]) {
  ok(`no em dash in ${f}`, !read(f).includes("\u2014"));
}

console.log(`s884q truth copy: ${passed} passed: ok`);
