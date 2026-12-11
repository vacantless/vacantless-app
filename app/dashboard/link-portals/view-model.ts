import { isHiddenForOrg, isRobotPostedChannel, robotRunsChannel } from "@/lib/posting-lanes";
import { POSTING_ADDON_HREF, POSTING_ADDON_ON_SALE } from "@/lib/billing";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { createClient } from "@/lib/supabase/server";
import { isSiteSigninChannel, siteSigninHref, siteSigninLinksOn } from "@/lib/site-signin";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  channelByKey,
  formatChannelMoney,
  type ChannelConnectKind,
  type ChannelTileState,
} from "@/lib/distribution-channels";
import type { ChannelTileStatusRow } from "@/lib/distribution-channel-tile-statuses";
import {
  canRenderStage1Connect,
  groupStage1ChannelRows,
  stage1AuthorizeHref,
  stage1ConnectButtonKey,
  stage1ConnectHref,
  stage1ReasonKey,
  stage1StatusCopy,
  STAGE1_CONNECT_KIND_COPY,
  type Stage1GroupId,
  type Stage1StatusTone,
} from "@/lib/stage1-link-portals";
import { assertSupportedLocale } from "@/lib/i18n/locale";
import { listChannelTileStatuses } from "../properties/actions";

// Server-side view model for the Stage 1 tiles. Every string the client tile
// shows is resolved here (client components in this app do not carry the
// next-intl provider), so the same builder serves the page render and the
// poll action. Nothing here writes.

export type LinkPortalTileButton = {
  kind: "connect" | "reconnect" | "authorize";
  href: string;
  label: string;
};

export type LinkPortalTileVM = {
  channel: string;
  label: string;
  connectKind: ChannelConnectKind;
  state: ChannelTileState;
  tone: Stage1StatusTone;
  title: string;
  sub: string;
  kindLine: string;
  accountLine: string | null;
  checkedLine: string | null;
  capLine: string | null;
  costLine: string | null;
  button: LinkPortalTileButton | null;
  igNote: string | null;
  needsCheck: boolean;
  lastCheckedAt: string | null;
  kijijiTier: {
    prompt: string;
    personal: string;
    business: string;
    save: string;
  } | null;
  /**
   * S713: a robot site (Kijiji, Rentals.ca, Zumper) for an org without the
   * Posting add-on. Shown instead of the sign-in button.
   */
  addonNote: { text: string; linkLabel: string; href: string } | null;
  /** S709: "Forget this sign-in" on a robot site with a saved sign-in. */
  forget: {
    button: string;
    confirm: string;
    yes: string;
    cancel: string;
    error: string;
  } | null;
};

export type LinkPortalsGroupVM = {
  id: Stage1GroupId;
  title: string;
  rows: LinkPortalTileVM[];
};

export type LinkPortalsVM = {
  groups: LinkPortalsGroupVM[];
  // True only with DISTRIBUTION_WIZARD_ENABLED=1: the client may POST a check
  // and poll. Off = render once from rows, never write (acceptance 3).
  probeEnabled: boolean;
  generatedAt: string;
  /** S732: false when the org has no Posting add-on, so the page header can
   * say which sites are free and which need Posting instead of promising
   * "we post your ads for you" to every account. */
  postingAddon: boolean;
};

export function linkPortalsProbeEnabled(): boolean {
  return process.env.DISTRIBUTION_WIZARD_ENABLED === "1";
}

export async function buildLinkPortalsViewModel(
  orgId: string,
  locale: string,
  propertyId: string | null = null,
): Promise<LinkPortalsVM> {
  const [rows, t, format, robotAccess] = await Promise.all([
    listChannelTileStatuses(orgId),
    getTranslations("stage1"),
    getFormatter(),
    readRobotPostingAccess(createClient(), orgId),
  ]);
  const now = new Date();
  const probeEnabled = linkPortalsProbeEnabled();
  const moneyLocale = assertSupportedLocale(locale) === "fr" ? "fr" : "en";

  const toVM = (row: ChannelTileStatusRow): LinkPortalTileVM | null => {
    const channel = channelByKey(row.channel);
    if (!channel) return null;
    // S702v: Marketplace shows only for orgs that post it by hand today.
    // S704: Rentals.ca shows only for Agile (our robot cannot post it).
    if (isHiddenForOrg(row.channel, orgId)) return null;

    // S875: a site the robot no longer runs (Rentals.ca) gets no robot sign-in either.
    const needsAddon = (!robotAccess.setup || !robotRunsChannel(row.channel)) && isRobotPostedChannel(row.channel);
    // S732 walk-through: without the add-on a Kijiji, Rentals.ca or Zumper
    // tile read "Needs you - Sign in once. Then we post your ads on it" with no
    // sign-in button, under a header that promised posting. The tile now says
    // what it is (part of the Posting add-on) in a neutral tone, with one button
    // to the add-on and no "Needs you".
    const copy = needsAddon
      ? POSTING_ADDON_ON_SALE
        ? { titleKey: "status.addon", subKey: "status.addonSub", tone: "neutral" as const }
        : { titleKey: "status.addonOff", subKey: "status.addonSubOff", tone: "neutral" as const }
      : stage1StatusCopy(row.state, channel.connectKind);
    const addonNote = null;
    const label = row.accountLabel ?? channel.label;
    const reason = t(`reason.${stage1ReasonKey(row)}`);
    const capCost = row.costCap;

    const showConnect = canRenderStage1Connect(row, channel.connectKind);
    // S705: with "Sign in once" on, Kijiji, Zumper and (S717) Rentals.ca sign in through our
    // window instead of naming the account in Settings.
    const connectHref =
      siteSigninLinksOn() && isSiteSigninChannel(row.channel)
        ? siteSigninHref(row.channel, propertyId)
        : stage1ConnectHref(row.channel, channel.connectKind);
    const buttonKey = stage1ConnectButtonKey(channel.connectKind);
    let button: LinkPortalTileButton | null = null;
    if (needsAddon) {
      // S713: no sign-in button without the Posting add-on. S732: one button
      // to the add-on instead of a bare note.
      // S868f: no button while Posting is not sold.
      button = POSTING_ADDON_ON_SALE
        ? { kind: "connect", href: POSTING_ADDON_HREF, label: t("addon.button") }
        : null;
    } else if (row.state === "dead_session" && showConnect && connectHref) {
      button = {
        kind: "reconnect",
        href: connectHref,
        label: t("buttons.reconnect", { name: channel.label }),
      };
    } else if (showConnect && connectHref && buttonKey) {
      const signinWindow = siteSigninLinksOn() && isSiteSigninChannel(row.channel);
      button = {
        kind: "connect",
        href: connectHref,
        label: t(signinWindow ? "buttons.connect" : buttonKey, { name: channel.label }),
      };
    } else if (row.state === "connected_needs_authorization") {
      button = {
        kind: "authorize",
        href: stage1AuthorizeHref(row.channel),
        label: t("buttons.authorize"),
      };
    }

    const hasAccount =
      row.state !== "not_linked" &&
      row.state !== "not_available_yet" &&
      row.state !== "self_post" &&
      row.state !== "mls_only";

    const accountLine =
      hasAccount && row.accountLabel
        ? t("account.connectedAs", { label: row.accountLabel })
        : null;
    // With the flag off nothing will ever check, so "Not checked yet" would
    // be a permanent, meaningless line; show a check only when one exists.
    const checkedLine = !hasAccount || channel.connectKind === "none" || !probeEnabled
      ? null
      : row.lastCheckedAt
        ? t("account.lastChecked", {
            ago: format.relativeTime(new Date(row.lastCheckedAt), now),
          })
        : t("account.neverChecked");

    // Cap and cost lines through the locale, same keys as the pure resolver.
    const capLine = hasAccount && capCost.cap
      ? t(`cap.${capCost.cap.key}`, { used: capCost.cap.used ?? 0 })
      : hasAccount
        ? row.capLine
        : null;
    // S711 audit: "Free for 5 listings. You use 2 of 5. Free." said Free
    // twice. A cap line already says the site is free, so drop the bare
    // "Free." cost after it.
    const costIsBareFree = capCost.cost?.key === "free" && !capCost.spendSuffix;
    const costLine = !hasAccount || (costIsBareFree && capLine)
      ? null
      : capCost.cost
        ? t(`cost.${capCost.cost.key}`, {
            price: formatChannelMoney(capCost.cost.priceCents ?? 0, moneyLocale),
          }) + (capCost.spendSuffix ? ` ${t("cost.spendSuffix")}` : "")
        : row.costLine;

    // S711 audit: with "Sign in once" on, the button opens our sign-in
    // window, so the line and the button say sign in, not "tell us which
    // account".
    const signsInOnce =
      !needsAddon &&
      siteSigninLinksOn() && isSiteSigninChannel(row.channel) && row.state === "not_linked";
    const sub = t(signsInOnce ? "status.notLinkedSubSignin" : copy.subKey, {
      label,
      name: channel.label,
      reason,
      capLine: capLine ?? "",
    });

    const kijijiTier =
      probeEnabled && channel.key === "kijiji" && hasAccount && row.kijijiTier == null
        ? {
            prompt: t("cap.kijijiTierUnknown"),
            personal: t("kijijiTier.personal"),
            business: t("kijijiTier.business"),
            save: t("kijijiTier.save"),
          }
        : null;

    const forget =
      hasAccount && isSiteSigninChannel(row.channel) && row.lastCheckCode !== "no_session"
        ? {
            button: t("forget.button"),
            confirm: t("forget.confirm", { name: channel.label }),
            yes: t("forget.yes"),
            cancel: t("forget.cancel"),
            error: t("forget.error"),
          }
        : null;

    // S717: the S711 "Ready, posted for you" override for Rentals.ca is gone.
    // Rentals.ca is a normal Sign in once site for every landlord now (home
    // runner), so a landlord who has not signed in must see the sign-in button.

    return {
      channel: row.channel,
      label: channel.label,
      connectKind: channel.connectKind,
      state: row.state,
      tone: copy.tone,
      title: t(copy.titleKey),
      sub,
      // S732: Marketplace said "Ready" and "Not connected through Vacantless"
      // on the same tile. A self-posted site names the kit instead.
      kindLine: t(row.state === "self_post" ? "kindSelfPost" : STAGE1_CONNECT_KIND_COPY[channel.connectKind]),
      accountLine,
      checkedLine,
      capLine,
      costLine,
      button,
      igNote: channel.key === "instagram" ? t("igNote") : null,
      needsCheck: row.needsCheck,
      lastCheckedAt: row.lastCheckedAt,
      kijijiTier,
      forget,
      addonNote,
    };
  };

  // S734: without the Posting add-on the free, one-click sites (Facebook
  // Page, Instagram, the Marketplace kit) come first and the group is not
  // headed "Ready to sign in" over three tiles that have no sign-in.
  const freeFirst = (vms: LinkPortalTileVM[]) =>
    robotAccess.setup
      ? vms
      : [...vms].sort(
          (a, b) =>
            Number(isRobotPostedChannel(a.channel)) - Number(isRobotPostedChannel(b.channel)),
        );
  const groups = groupStage1ChannelRows(rows)
    .map((group) => ({
      id: group.id,
      title: t(
        group.id === "ready" && !robotAccess.setup
          ? POSTING_ADDON_ON_SALE
            ? "groupFreeFirst"
            : "groupFreeFirstOff"
          : group.titleKey,
      ),
      rows: freeFirst(group.rows.map(toVM).filter((vm): vm is LinkPortalTileVM => vm !== null)),
    }))
    // S702u: no "Not yet" list. Show only sites we can post to today.
    .filter((group) => group.id !== "coming" && group.rows.length > 0);

  return {
    groups,
    probeEnabled,
    generatedAt: now.toISOString(),
    postingAddon: robotAccess.setup,
  };
}
