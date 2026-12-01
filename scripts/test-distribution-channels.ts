// Unit tests for the pure distribution-channels matrix + status reducer.
// Run: npx tsx scripts/test-distribution-channels.ts
import { existsSync, readFileSync } from "node:fs";
import {
  sessionCheckReason,
  CANONICAL_CHANNEL_REGISTRY,
  CHANNEL_CATEGORIES,
  CHANNEL_CONNECT_KINDS,
  CHANNEL_INTEGRATION_STATUSES,
  CHANNEL_MODES,
  DISTRIBUTION_CHANNELS,
  DISTRIBUTION_CHANNEL_DISPLAY_GROUPS,
  channelByKey,
  channelModeLabel,
  channelTileStatus,
  CHANNEL_STATUS_VALUES,
  channelStatusLabel,
  channelStatusTone,
  DEFAULT_REFRESH_DAYS,
  daysBetween,
  computeChannelStatus,
  refreshDaysForChannel,
  distributionChannelDisplayGroupFor,
  getOnlineAssistKindForChannel,
  groupDistributionChannelsForDisplay,
  type ChannelPost,
  firstRunCostLine,
  firstRunIsFree,
} from "../lib/distribution-channels";
import { PORTAL_KEYS } from "../lib/listing-distribution";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  ✗ ${name}`);
  }
}

// --- matrix ----------------------------------------------------------------
ok("14 channels in the matrix", DISTRIBUTION_CHANNELS.length === 14);
ok(
  "matrix excludes 'other'",
  !DISTRIBUTION_CHANNELS.some((c) => (c.key as string) === "other"),
);
ok("channelByKey resolves kijiji", channelByKey("kijiji")?.label === "Kijiji");
ok("channelByKey junk -> null", channelByKey("nope") === null);
ok("channelByKey other -> null (not a matrix row)", channelByKey("other") === null);
ok(
  "canonical registry reuses the channel matrix",
  CANONICAL_CHANNEL_REGISTRY === DISTRIBUTION_CHANNELS,
);

const registryKeys = DISTRIBUTION_CHANNELS.map((c) => c.key);
const expectedDisplayOrder = [
  "kijiji",
  "facebook",
  "rentals_ca",
  "rentfaster",
  "zumper",
  "viewit",
  "spacelist",
  "costar_loopnet",
  "realtor_ca",
  "facebook_feed",
  "instagram",
  "whatsapp",
  "linkedin",
  "snapchat",
];
ok(
  "channel matrix follows ranked display order",
  registryKeys.join("|") === expectedDisplayOrder.join("|"),
);
const registryKeySet = new Set(registryKeys);
ok("registry has no duplicate keys", registryKeySet.size === registryKeys.length);
for (const key of PORTAL_KEYS.filter((key) => key !== "other")) {
  ok(`registry covers listing_posts portal ${key}`, registryKeySet.has(key));
}

const displayGroups = groupDistributionChannelsForDisplay(DISTRIBUTION_CHANNELS);
const displayGroupKeys = displayGroups.flatMap((group) =>
  group.channels.map((channel) => channel.key),
);
ok("two channel display groups", DISTRIBUTION_CHANNEL_DISPLAY_GROUPS.length === 2);
ok(
  "listing sites folds portal and classifieds",
  DISTRIBUTION_CHANNEL_DISPLAY_GROUPS[0]?.categories.join("|") ===
    "portal|classifieds",
);
ok(
  "share and social folds social and chat",
  DISTRIBUTION_CHANNEL_DISPLAY_GROUPS[1]?.categories.join("|") ===
    "social|chat",
);
ok(
  "display grouping keeps every channel exactly once",
  displayGroupKeys.join("|") === registryKeys.join("|") &&
    new Set(displayGroupKeys).size === DISTRIBUTION_CHANNELS.length,
);
ok(
  "listing sites group order",
  displayGroups[0]?.group.title === "Listing sites" &&
    displayGroups[0]?.channels.map((channel) => channel.key).join("|") ===
      "kijiji|facebook|rentals_ca|rentfaster|zumper|viewit|spacelist|costar_loopnet|realtor_ca",
);
ok(
  "share and social group order",
  displayGroups[1]?.group.title === "Share it yourself" &&
    displayGroups[1]?.channels.map((channel) => channel.key).join("|") ===
      "facebook_feed|instagram|whatsapp|linkedin|snapchat",
);
for (const c of DISTRIBUTION_CHANNELS) {
  const group = distributionChannelDisplayGroupFor(c.category);
  ok(`${c.key}: display group is assigned`, Boolean(group));
}
ok(
  "facebook marketplace lands in listing sites",
  distributionChannelDisplayGroupFor(channelByKey("facebook")!.category).title ===
    "Listing sites",
);
ok(
  "whatsapp lands in share and social",
  distributionChannelDisplayGroupFor(channelByKey("whatsapp")!.category).title ===
    "Share it yourself",
);

// Every channel keeps its wiring coherent.
for (const c of DISTRIBUTION_CHANNELS) {
  ok(`${c.key}: mode is valid`, (CHANNEL_MODES as readonly string[]).includes(c.mode));
  ok(`${c.key}: category is valid`, (CHANNEL_CATEGORIES as readonly string[]).includes(c.category));
  ok(
    `${c.key}: integration status is valid`,
    (CHANNEL_INTEGRATION_STATUSES as readonly string[]).includes(c.integrationStatus),
  );
  ok(
    `${c.key}: connect kind is valid`,
    (CHANNEL_CONNECT_KINDS as readonly string[]).includes(c.connectKind),
  );
  ok(`${c.key}: portalUrl is https`, /^https:\/\//.test(c.portalUrl));
  ok(`${c.key}: has a blurb`, c.blurb.length > 20);
  ok(`${c.key}: no em dashes in blurb`, !/[—–]/.test(c.blurb));
  ok(`${c.key}: ttl is number or null`, c.ttlDays === null || Number.isFinite(c.ttlDays));
  ok(`${c.key}: paid class is boolean`, typeof c.paid === "boolean");
}

const keysForIntegration = (status: string) =>
  DISTRIBUTION_CHANNELS.filter((c) => c.integrationStatus === status)
    .map((c) => c.key)
    .sort();
const sameKeys = (actual: string[], expected: string[]) =>
  actual.join("|") === [...expected].sort().join("|");
const liveKeys = keysForIntegration("live");
const plannedKeys = keysForIntegration("planned");
const mlsGatedKeys = keysForIntegration("mls_gated");
ok(
  "live split is grounded in real connect/post paths",
  sameKeys(liveKeys, ["facebook_feed", "instagram", "kijiji", "rentals_ca", "zumper"]),
);
ok(
  "planned split stays dark for non-integrated targets",
  sameKeys(plannedKeys, [
    "costar_loopnet",
    "facebook",
    "linkedin",
    "rentfaster",
    "snapchat",
    "spacelist",
    "viewit",
    "whatsapp",
  ]),
);
ok("mls gated split is Realtor.ca only", sameKeys(mlsGatedKeys, ["realtor_ca"]));

for (const c of DISTRIBUTION_CHANNELS.filter((c) => c.integrationStatus === "live")) {
  const linked = channelTileStatus(c.key, {
    account_status: "connected",
    automation_authorized: true,
  });
  ok(`${c.key}: connected+authorized -> linked`, linked.state === "linked");
  ok(`${c.key}: linked cannot connect again`, linked.canConnect === false);

  const missing = channelTileStatus(c.key, null);
  ok(`${c.key}: no account -> not_linked`, missing.state === "not_linked");
  ok(`${c.key}: no account can connect`, missing.canConnect === true);

  const unauthorized = channelTileStatus(c.key, {
    account_status: "connected",
    automation_authorized: false,
  });
  ok(
    `${c.key}: connected without auth -> connected_needs_authorization (S690)`,
    unauthorized.state === "connected_needs_authorization",
  );
}

for (const c of DISTRIBUTION_CHANNELS.filter((c) => c.integrationStatus === "planned")) {
  const status = channelTileStatus(c.key, {
    account_status: "connected",
    automation_authorized: true,
  });
  ok(
    `${c.key}: planned -> ${c.selfPost ? "self_post (you post it yourself)" : "not_available_yet"}`,
    status.state === (c.selfPost ? "self_post" : "not_available_yet"),
  );
  ok(`${c.key}: planned cannot connect`, status.canConnect === false);
}
{
  const status = channelTileStatus("realtor_ca", {
    account_status: "connected",
    automation_authorized: true,
  });
  ok("realtor_ca -> mls_only", status.state === "mls_only");
  ok("realtor_ca cannot connect", status.canConnect === false);
}
ok("unknown channel -> not_available_yet", channelTileStatus("not_real").state === "not_available_yet");

// Copy/feed/mode facts the plan pins down.
ok("realtor_ca is broker mode", channelByKey("realtor_ca")?.mode === "broker");
ok("realtor_ca has NO self-serve copy", channelByKey("realtor_ca")?.copyKey === null);
ok("facebook copyKey = facebook", channelByKey("facebook")?.copyKey === "facebook");
ok("facebook is assisted_manual", channelByKey("facebook")?.mode === "assisted_manual");
ok("linkedin is assisted_manual", channelByKey("linkedin")?.mode === "assisted_manual");
ok("instagram copyKey = instagram", channelByKey("instagram")?.copyKey === "instagram");
ok("instagram is API posting", channelByKey("instagram")?.mode === "api_automatic");
ok("facebook feed is separate from Marketplace", channelByKey("facebook_feed")?.label === "Facebook Page");
ok("facebook feed is API posting", channelByKey("facebook_feed")?.mode === "api_automatic");
ok("whatsapp uses posting assist", channelByKey("whatsapp")?.mode === "assisted_manual");
ok("snapchat is NOT feed-eligible", channelByKey("snapchat")?.feedEligible === false);
ok("rentals_ca is feed-eligible", channelByKey("rentals_ca")?.feedEligible === true);
ok("rentfaster is feed-eligible", channelByKey("rentfaster")?.feedEligible === true);
ok("rentfaster has copy", channelByKey("rentfaster")?.copyKey === "rentfaster");
ok("rentfaster has guardrails", channelByKey("rentfaster")?.hasGuardrails === true);
ok(
  "rentfaster portal URL opens logged-in add-listing route",
  channelByKey("rentfaster")?.portalUrl === "https://www.rentfaster.ca/admin/add-listing/",
);
ok("zumper is feed-eligible", channelByKey("zumper")?.feedEligible === true);
ok("zumper label carries PadMapper", channelByKey("zumper")?.label === "Zumper + PadMapper");
ok("facebook is NOT feed-eligible", channelByKey("facebook")?.feedEligible === false);
ok("kijiji is NOT feed-eligible", channelByKey("kijiji")?.feedEligible === false);
ok("kijiji TTL is 60 days", channelByKey("kijiji")?.ttlDays === 60);
ok("kijiji is free", channelByKey("kijiji")?.paid === false);
ok("rentfaster is paid", channelByKey("rentfaster")?.paid === true);
ok("viewit is paid", channelByKey("viewit")?.paid === true);
ok("spacelist is commercial-only planned assist", channelByKey("spacelist")?.integrationStatus === "planned" && channelByKey("spacelist")?.paid === false);
ok("spacelist has no residential copy profile", channelByKey("spacelist")?.copyKey === null);
ok("costar_loopnet is paid-exposure planned assist", channelByKey("costar_loopnet")?.integrationStatus === "planned" && channelByKey("costar_loopnet")?.paid === true);
ok("costar_loopnet has no residential copy profile", channelByKey("costar_loopnet")?.copyKey === null);
ok("costar_loopnet names commercial buildings only inventory", /commercial buildings only/.test(channelByKey("costar_loopnet")?.blurb ?? ""));
ok(
  "facebook is explicit Get online posting assist",
  getOnlineAssistKindForChannel(channelByKey("facebook")!) ===
    "posting_assist",
);
ok(
  "spacelist is explicit Get online posting assist",
  getOnlineAssistKindForChannel(channelByKey("spacelist")!) ===
    "posting_assist",
);
ok(
  "costar_loopnet is explicit paid Get online posting assist",
  getOnlineAssistKindForChannel(channelByKey("costar_loopnet")!) ===
    "paid_posting_assist",
);
ok(
  "rentfaster is explicit paid Get online posting assist",
  getOnlineAssistKindForChannel(channelByKey("rentfaster")!) ===
    "paid_posting_assist",
);
ok(
  "viewit paid channel is not implicitly added to Get online assist",
  getOnlineAssistKindForChannel(channelByKey("viewit")!) === null,
);
ok("facebook unknown TTL stays null", channelByKey("facebook")?.ttlDays === null);
ok(
  "all matrix channels have a fill sheet",
  DISTRIBUTION_CHANNELS.every((c) => c.hasFillSheet),
);
ok(
  "all matrix channels have guardrails",
  DISTRIBUTION_CHANNELS.every((c) => c.hasGuardrails),
);

const marketingKitSource = readFileSync(
  "app/dashboard/properties/[id]/marketing-kit-card.tsx",
  "utf8",
);
ok(
  "feed copy does not claim no posting needed",
  !marketingKitSource.includes("no posting needed"),
);
ok(
  "feed copy says partner acceptance is still needed",
  marketingKitSource.includes("Each one decides when to show it"),
);

const distributeTabSource = readFileSync(
  "app/dashboard/properties/[id]/distribute-tab.tsx",
  "utf8",
);
// S695 (DECISION-S694): the RentFaster posting kit (field sheet + gotchas) is
// gone. Guard the removal, not the comment that records it.
ok(
  "RentFaster posting kit is no longer rendered",
  !distributeTabSource.includes("<RentFasterPostingKit") &&
    !distributeTabSource.includes("groupedFillSheetFields(") &&
    !distributeTabSource.includes("listing-fill-sheet"),
);
ok(
  "Distribute channel rows consume portal requirement action plans",
  distributeTabSource.includes("portalRequirementActionPlanFor(channel.channel)") &&
    distributeTabSource.includes("primaryActionLabel"),
);
ok(
  "Distribute channel rows render source-owned requirement flags",
  distributeTabSource.includes("portalRequirementFlagChips") &&
    [
      "requiresAccount",
      "requiresPayment",
      "requiresProof",
      "requiresBroker",
      "requiresFeedRoute",
      "requiresAudience",
    ].every((flag) => distributeTabSource.includes(flag)),
);
ok(
  "Blocked channel rows keep listing facts before operator actions",
  distributeTabSource.includes("Once the questions are answered"),
);

// S695 (DECISION-S694): the assisted launch run panel is gone.
ok(
  "launch run panel stays deleted",
  !existsSync("app/dashboard/properties/[id]/launch-run-panel.tsx"),
);

// --- labels ----------------------------------------------------------------
ok("modeLabel broker", channelModeLabel("broker") === "Broker or MLS");
ok("modeLabel junk -> default", channelModeLabel("???") === "We help you post");
ok("statusLabel posted", channelStatusLabel("posted") === "Posted");
ok("statusLabel needs_refresh", channelStatusLabel("needs_refresh") === "Needs refresh");
ok("statusLabel junk -> Not posted yet", channelStatusLabel("???") === "Not posted yet");
ok("5 status values", CHANNEL_STATUS_VALUES.length === 5);
ok("tone posted = positive", channelStatusTone("posted") === "positive");
ok("tone needs_refresh = warning", channelStatusTone("needs_refresh") === "warning");
ok("tone problem = danger", channelStatusTone("problem") === "danger");
ok("tone not_started = neutral", channelStatusTone("not_started") === "neutral");

// --- daysBetween -----------------------------------------------------------
ok("daysBetween same day = 0", daysBetween("2026-07-04", "2026-07-04") === 0);
ok("daysBetween 14 days", daysBetween("2026-06-20", "2026-07-04") === 14);
ok("daysBetween invalid -> null", daysBetween("nope", "2026-07-04") === null);
ok("daysBetween null -> null", daysBetween(null, "2026-07-04") === null);

// --- computeChannelStatus --------------------------------------------------
const TODAY = "2026-07-04";
const live = (posted_on: string | null, url = "https://kijiji.ca/x", inquiryCount = 0): ChannelPost => ({
  status: "live",
  url,
  posted_on,
  inquiryCount,
});

// No posts, listing live, no blockers -> ready.
{
  const s = computeChannelStatus({ linkIsLive: true, blockers: [], posts: [], today: TODAY });
  ok("no posts + ready listing -> ready", s.value === "ready");
  ok("ready has no blockers", s.blockers.length === 0);
}

// No posts, listing NOT live -> not_started + the Set-Live blocker leads.
{
  const s = computeChannelStatus({ linkIsLive: false, blockers: [], posts: [], today: TODAY });
  ok("not live + no posts -> not_started", s.value === "not_started");
  ok("not live injects the Set-Live blocker", s.blockers[0].includes("Set this rental Live"));
}

// No posts, listing live, but has readiness blockers -> not_started.
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: ["Add photos"],
    posts: [],
    today: TODAY,
  });
  ok("blockers + no posts -> not_started", s.value === "not_started");
  ok("blockers carried through", s.blockers.includes("Add photos"));
}

// Fresh live post -> posted.
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [live("2026-07-01", "https://kijiji.ca/ad", 3)],
    today: TODAY,
  });
  ok("fresh live -> posted", s.value === "posted");
  ok("posted surfaces the live url", s.liveUrl === "https://kijiji.ca/ad");
  ok("posted lastPostedOn set", s.lastPostedOn === "2026-07-01");
  ok("inquiryCount summed", s.inquiryCount === 3);
}

// Stale live post (>= refreshDays) -> needs_refresh.
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [live("2026-06-15")],
    today: TODAY,
  });
  ok("stale live -> needs_refresh", s.value === "needs_refresh");
  ok("needs_refresh keeps the url", s.liveUrl === "https://kijiji.ca/x");
}

// Exactly at the threshold -> needs_refresh (>= is inclusive).
{
  const at = "2026-06-20"; // 14 days before TODAY
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [live(at)],
    today: TODAY,
  });
  ok(`at ${DEFAULT_REFRESH_DAYS}d threshold -> needs_refresh`, s.value === "needs_refresh");
}

// Live post with no posted_on date -> posted (can't be judged stale).
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [live(null)],
    today: TODAY,
  });
  ok("live w/o date -> posted (not stale)", s.value === "posted");
}

// Live post missing url -> problem.
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [{ status: "live", url: null, posted_on: "2026-07-01", inquiryCount: 0 }],
    today: TODAY,
  });
  ok("live w/o url -> problem", s.value === "problem");
  ok("problem liveUrl null", s.liveUrl === null);
}

// Expired/removed, nothing live -> needs_refresh (repost).
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [{ status: "expired", url: "https://x.ca/a", posted_on: "2026-06-01", inquiryCount: 2 }],
    today: TODAY,
  });
  ok("expired -> needs_refresh", s.value === "needs_refresh");
  ok("expired keeps inquiry tally", s.inquiryCount === 2);
}

// Draft only -> ready (a plan noted).
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [{ status: "draft", url: null, posted_on: null, inquiryCount: 0 }],
    today: TODAY,
  });
  ok("draft only -> ready", s.value === "ready");
}

// A live post wins over a draft; picks the most recent live one for the link.
{
  const s = computeChannelStatus({
    linkIsLive: true,
    blockers: [],
    posts: [
      live("2026-07-01", "https://x.ca/old", 1),
      live("2026-07-03", "https://x.ca/new", 4),
      { status: "draft", url: null, posted_on: null, inquiryCount: 0 },
    ],
    today: TODAY,
  });
  ok("most-recent live chosen", s.liveUrl === "https://x.ca/new");
  ok("lastPostedOn = most recent", s.lastPostedOn === "2026-07-03");
  ok("inquiry tally sums all posts", s.inquiryCount === 5);
}

// Live post present but listing not live -> still posted, but Set-Live blocker warns.
{
  const s = computeChannelStatus({
    linkIsLive: false,
    blockers: [],
    posts: [live("2026-07-03")],
    today: TODAY,
  });
  ok("live post + listing not live -> posted", s.value === "posted");
  ok("not-live blocker still surfaced as a warning", s.blockers.some((b) => b.includes("Set this rental Live")));
}

// Set-Live blocker not duplicated if caller already passed one.
{
  const s = computeChannelStatus({
    linkIsLive: false,
    blockers: ["Set this rental Live so its inquiry link works"],
    posts: [],
    today: TODAY,
  });
  ok(
    "Set-Live blocker de-duplicated",
    s.blockers.filter((b) => b.includes("Set this rental Live")).length === 1,
  );
}

// --- S691: first-run cost line (free first) ---------------------------------
ok("kijiji first-run line: 1 free ad then price", firstRunCostLine("kijiji") === "1 free ad per personal account, then $33.84 each.");
ok("rentals_ca first-run line reads the cap", firstRunCostLine("rentals_ca") === "Free: up to 3 listings per account.");
ok("zumper first-run line reads the cap", firstRunCostLine("zumper") === "Free: up to 5 listings per account.");
ok("facebook marketplace is free and the org team posts it (S712)", /Free/.test(firstRunCostLine("facebook") ?? "") && /Your team posts it/.test(firstRunCostLine("facebook") ?? ""));
ok("facebook_feed + instagram free", firstRunCostLine("facebook_feed") === "Free." && firstRunCostLine("instagram") === "Free.");
ok("realtor_ca through an agent", firstRunCostLine("realtor_ca") === "Through your agent.");
ok("rentfaster + viewit paid", firstRunCostLine("rentfaster") === "Paid site." && firstRunCostLine("viewit") === "Paid site.");
ok("unknown channel has no line", firstRunCostLine("nope") === null && firstRunCostLine("other") === null);
ok("free set = the six free lanes", ["facebook", "kijiji", "rentals_ca", "zumper", "facebook_feed", "instagram"].every(firstRunIsFree) && !firstRunIsFree("rentfaster") && !firstRunIsFree("realtor_ca"));

// --- S699: per-site refresh windows --------------------------------------------
ok("S699: kijiji window 28", refreshDaysForChannel("kijiji") === 28);
ok("S856: facebook window 8 (Renew opens 7 x 24 h after the renew time; we keep only the date)", refreshDaysForChannel("facebook") === 8);
ok("S699: zumper never on age", refreshDaysForChannel("zumper") === null);
ok("S699: rentals_ca never on age", refreshDaysForChannel("rentals_ca") === null);
ok("S699: others keep the default", refreshDaysForChannel("rentfaster") === DEFAULT_REFRESH_DAYS);
{
  const old: ChannelPost = { status: "live", url: "https://x", posted_on: "2026-01-01", inquiryCount: 0 };
  const base = { linkIsLive: true, blockers: [], posts: [old], today: "2026-07-01" };
  ok("S699: old live zumper ad reads posted", computeChannelStatus({ ...base, channel: "zumper" }).value === "posted");
  ok("S699: old live kijiji ad reads needs_refresh", computeChannelStatus({ ...base, channel: "kijiji" }).value === "needs_refresh");
  ok("S699: no channel keeps the 14-day default", computeChannelStatus(base).value === "needs_refresh");
  ok("S699: explicit refreshDays still wins", computeChannelStatus({ ...base, channel: "zumper", refreshDays: 14 }).value === "needs_refresh");
}

// ---------------------------------------------------------------------------
// S718: the robot's "needs a code" verdict reads plainly on the tile.
ok("sessionCheckReason: needs_code reads as the emailed code", sessionCheckReason("needs_code") === "it wants the code it emailed you");
ok("sessionCheckReason: needs_login unchanged", sessionCheckReason("needs_login") === "signed out");
console.log(`\ndistribution-channels: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
