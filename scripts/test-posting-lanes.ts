// Run with: npx tsx scripts/test-posting-lanes.ts
// S702v: robot sites never use the desk allowance; Marketplace only for hand-posting orgs.
import { readFileSync } from "node:fs";
import { KIJIJI_MY_ADS_URL, siteCheckoutHint, siteCheckoutUrl } from "../lib/distribution-publish";
import {
  channelShownFor,
  isHiddenForOrg,
  isHiddenMarketplace,
  isRobotPostedChannel,
  robotRunsChannel,
  ROBOT_RUN_CHANNELS,
  marketplaceShownFor,
  usesDeskAllowance,
  withoutHiddenChannels,
  withoutHiddenMarketplace,
} from "../lib/posting-lanes";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}`);
  }
}

const AGILE = "921f7c08-98af-428f-a238-36f4a781b0de";
const OTHER = "00000000-0000-0000-0000-000000000001";

for (const ch of ["kijiji", "rentals_ca", "zumper"]) {
  ok(`${ch} is robot posted`, isRobotPostedChannel(ch));
  ok(`${ch} skips the desk allowance`, !usesDeskAllowance(ch));
}
// S875: Rentals.ca stays a landlord-account site, but the robot no longer runs it.
ok("robot runs Kijiji and Zumper", robotRunsChannel("kijiji") && robotRunsChannel("zumper"));
ok("robot does not run Rentals.ca", !robotRunsChannel("rentals_ca"));
ok("robot run list", ROBOT_RUN_CHANNELS.join() === "kijiji,zumper");
ok("marketplace uses the desk allowance", usesDeskAllowance("facebook"));
ok("realtor.ca uses the desk allowance", usesDeskAllowance("realtor_ca"));
ok("junk input is not robot posted", !isRobotPostedChannel(null));

ok("Agile sees Marketplace", marketplaceShownFor(AGILE));
ok("S712: other org sees Marketplace too", marketplaceShownFor(OTHER));
ok("no org does not", !marketplaceShownFor(null));
ok("S712: Marketplace shown for other org", !isHiddenMarketplace("facebook", OTHER));
ok("Marketplace shown for Agile", !isHiddenMarketplace("facebook", AGILE));
ok("Kijiji never hidden", !isHiddenMarketplace("kijiji", OTHER));

const all = ["site", "facebook", "kijiji", "zumper"];
ok("Agile keeps null (show all)", withoutHiddenMarketplace(null, all, AGILE) === null);
ok("S712: other org keeps null (show all)", withoutHiddenMarketplace(null, all, OTHER) === null);
ok(
  "S712: other org keeps facebook in a proven list",
  JSON.stringify(withoutHiddenMarketplace(["facebook", "kijiji"], all, OTHER)) === JSON.stringify(["facebook", "kijiji"]),
);

// S717: Rentals.ca posts from the home runner, so every org sees it.
ok("Agile sees Rentals.ca", channelShownFor("rentals_ca", AGILE));
ok("S717: other org sees Rentals.ca", channelShownFor("rentals_ca", OTHER));
ok("S717: no org sees Rentals.ca", channelShownFor("rentals_ca", null));
ok("S712: other org sees Marketplace", !isHiddenForOrg("facebook", OTHER));
ok("Kijiji shown for other org", channelShownFor("kijiji", OTHER));
ok("Zumper shown for other org", channelShownFor("zumper", OTHER));
ok("Zumper shown with no org", channelShownFor("zumper", null));
const all2 = ["site", "facebook", "kijiji", "rentals_ca", "zumper"];
// S710: Realtor.ca is hidden for every org, Agile included, so no org keeps the null "show all".
ok("Agile gets every listed site via withoutHiddenChannels", JSON.stringify(withoutHiddenChannels(null, all2, AGILE)) === JSON.stringify(all2));
ok("Agile does not see Realtor.ca", isHiddenForOrg("realtor_ca", AGILE));
ok("other org does not see Realtor.ca", isHiddenForOrg("realtor_ca", OTHER));
ok("Agile drops Realtor.ca from all", !(withoutHiddenChannels(null, [...all2, "realtor_ca"], AGILE) ?? []).includes("realtor_ca"));
ok(
  "S717: other org keeps every listed site, Rentals.ca included",
  JSON.stringify(withoutHiddenChannels(null, all2, OTHER)) === JSON.stringify(all2),
);
ok(
  "S717: other org keeps rentals_ca in a proven list",
  JSON.stringify(withoutHiddenChannels(["rentals_ca", "zumper"], all2, OTHER)) === JSON.stringify(["rentals_ca", "zumper"]),
);
ok("S717: other org still drops Realtor.ca", !(withoutHiddenChannels(null, [...all2, "realtor_ca"], OTHER) ?? []).includes("realtor_ca"));
ok(
  "Agile keeps a proven list as is",
  JSON.stringify(withoutHiddenChannels(["rentals_ca", "facebook"], all2, AGILE)) === JSON.stringify(["rentals_ca", "facebook"]),
);

// --- wiring ---
const actions = readFileSync("app/dashboard/properties/actions.ts", "utf8");
ok("desk claim gated on usesDeskAllowance", actions.includes('CONCIERGE_DESK_ENABLED === "true" && usesDeskAllowance(item.channel)'));
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("page narrows shown channels", page.includes("withoutHiddenChannels("));
ok("header summary skips hidden sites", page.includes("isHiddenForOrg(card.channel.key, org?.id)") && page.includes("isHiddenForOrg(item.channel, org?.id)"));
const pe = readFileSync("app/dashboard/properties/[id]/publish-everywhere.tsx", "utf8");
ok("robot sites say Post it for me", pe.includes('isRobotPostedChannel(row.key) ? "Post it for me →"'));
ok("no monthly posts line", !pe.includes("monthly posts"));
const vm = readFileSync("app/dashboard/link-portals/view-model.ts", "utf8");
ok("sign-in page hides org-only sites", vm.includes("isHiddenForOrg(row.channel, orgId)"));
ok("Add this site refuses a hidden site", actions.includes("if (isHiddenForOrg(channel, org.id))"));

// S702w: Rentals.ca and Zumper reach the robot through the app.
ok("Add this site accepts robot sites", actions.includes("isCopilotChannel(channel) || isRobotPostedChannel(channel)"));
ok("page marks authorized robot sites ready", page.includes("robotRunsChannel(channel.key) && // S875: not Rentals.ca") && page.includes("robotReady: card.robotReady === true"));
ok("publish surface passes robotReady", pe.includes("robotReady: card.robotReady === true"));

// S703: a site whose ad died can be posted again from the app.
// S762: the repostable rule lives in lib/for-you-row-state.
const rowState = readFileSync("lib/for-you-row-state.ts", "utf8");
ok("dead live item offers Post it again", rowState.includes('item.publishStatus === "live"') && pe.includes("item == null || repostable") && pe.includes('"Post it again →"'));

// S708: a rejected item can be posted again instead of pointing at billing.
ok("rejected item offers Post it again", rowState.includes('item.publishStatus === "rejected"'));

// S708: a paid item the robot left at checkout shows a Pay link, not Approve.
{
  ok("checkout url shown at needs_payment", siteCheckoutUrl("needs_payment", "https://www.kijiji.ca/m-feature-cart.html?invoice=123") === "https://www.kijiji.ca/m-feature-cart.html?invoice=123");
  ok("generic post-ad page is not a checkout", siteCheckoutUrl("needs_payment", "https://www.kijiji.ca/p-post-ad.html") === null);
  ok("other states show no checkout", siteCheckoutUrl("needs_operator", "https://www.kijiji.ca/m-feature-cart.html?invoice=123") === null);
  ok("non-https refused", siteCheckoutUrl("needs_payment", "javascript:alert(1)") === null);
  // S709 (KI1263, rule 218): the exact value the robot wrote on run item 404542f9.
  const robotWrote = "https://www.kijiji.ca/p-post-ad.html?addToCart=true&categoryId=37";
  ok("robot's Kijiji checkout value -> My Ads", siteCheckoutUrl("needs_payment", robotWrote) === KIJIJI_MY_ADS_URL);
  ok("My Ads is the account's ad list", KIJIJI_MY_ADS_URL === "https://www.kijiji.ca/m-my-ads/inactive/1");
  ok("robot's value at any other state -> no link", siteCheckoutUrl("live", robotWrote) === null && siteCheckoutUrl("needs_operator", robotWrote) === null);
  ok("addToCart on another site's post page -> no link", siteCheckoutUrl("needs_payment", "https://evil.example/p-post-ad.html?addToCart=true") === null);
  ok("lookalike host refused", siteCheckoutUrl("needs_payment", "https://kijiji.ca.evil.example/p-post-ad.html?addToCart=true") === null);
  ok("prepared Kijiji item (no addToCart) still needs approval", siteCheckoutUrl("needs_payment", "https://www.kijiji.ca/p-post-ad.html?categoryId=37") === null);
  ok("Kijiji hint names Activate Ad", /Pending/.test(siteCheckoutHint(KIJIJI_MY_ADS_URL)) && /Activate Ad/.test(siteCheckoutHint(KIJIJI_MY_ADS_URL)));
  ok("other checkout keeps the generic hint", /waiting at checkout/.test(siteCheckoutHint("https://www.kijiji.ca/m-feature-cart.html?invoice=1")));
  const dt = readFileSync("app/dashboard/properties/[id]/distribute-tab.tsx", "utf8");
  ok("tile gets the hint from the server", dt.includes("siteCheckoutHint(checkoutUrl)") && pe.includes("item.checkoutHint"));
  ok("tile renders Pay link at checkout", pe.includes("payAtCheckout && item?.checkoutUrl") && pe.includes("Pay on {PAID_SITE_LABEL[row.key] ?? row.label}"));
}

console.log(`\nposting-lanes: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
