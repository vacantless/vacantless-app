"use server";

import { triggerPostNow } from "@/lib/post-now";
import { isRobotPostedChannel, robotRunsChannel } from "@/lib/posting-lanes";
import { readRobotPostingAccess } from "@/lib/robot-posting-access";
import { checkPeriodSpend, spendCapBlockMessage } from "@/lib/spend-cap";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminEmail } from "@/lib/provisioning";
import { adminEmails } from "@/lib/provisioning-server";
import {
  isPortalKey,
  normalizePortal,
  normalizeUrl,
  normalizeText,
  portalLabel,
  validateListingPost,
} from "@/lib/listing-distribution";
import {
  isResolvedPublishStatus,
  normalizePublishStatus,
  CONCIERGE_OPEN_STATUSES,
  conciergeClaimedAuditForChannel,
  conciergeLiveAuditForChannel,
  conciergeRejectedAuditForChannel,
} from "@/lib/distribution-publish";
import { scheduleNextVerification } from "@/lib/distribution-verification";
import { buildAttemptRecord } from "@/lib/distribution-attempts";
import { buildRelistRadarClockUpdate } from "@/lib/relist-radar";
import { envFlagEnabled } from "@/lib/auto-listing-copy";
import type { SupabaseClient } from "@supabase/supabase-js";

const DESK = "/dashboard/admin/concierge";

function commercialListingPostLabelForPortal(
  portal: ReturnType<typeof normalizePortal>,
): string | undefined {
  return portal === "spacelist" || portal === "costar_loopnet"
    ? portalLabel(portal)
    : undefined;
}

// A concierge claim left untouched past this window is treated as abandoned, so
// another staff member can take the item over instead of it locking forever.
const CONCIERGE_CLAIM_TAKEOVER_MS = 15 * 60 * 1000; // 15 minutes

// Gate every concierge-desk mutation on the superadmin allowlist (the page 404s
// for non-admins; this rechecks server-side before the service-role client, which
// bypasses RLS to work across orgs) — mirrors the guideline console (S465).
async function requireConciergeAdmin(): Promise<
  { admin: SupabaseClient; userId: string } | null
> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!isAdminEmail(user?.email, adminEmails())) return null;
  const admin = createAdminClient();
  if (!admin || !user) return null;
  return { admin, userId: user.id };
}

// A staff member claims an item so two people don't post the same listing.
export async function claimConciergeItem(formData: FormData) {
  const itemId = String(formData.get("item_id") ?? "");
  const ctx = await requireConciergeAdmin();
  if (!ctx) redirect("/dashboard");
  if (!itemId) redirect(DESK);
  const now = new Date().toISOString();
  const { data: itemForAudit } = await ctx.admin
    .from("distribution_run_items")
    .select("channel")
    .eq("id", itemId)
    .maybeSingle();
  const auditMessage = conciergeClaimedAuditForChannel(
    (itemForAudit?.channel as string | null) ?? "",
  );
  // Only an unclaimed, still-open concierge item can be claimed. The predicates
  // (mode + open status + claimed_by IS NULL) make this atomic: a second staff
  // click, or a claim on an item already marked live, matches 0 rows -> stale.
  const { data: claimed } = await ctx.admin
    .from("distribution_run_items")
    .update({
      concierge_claimed_by: ctx.userId,
      concierge_claimed_at: now,
      publish_status: "submitting",
      status: "in_progress",
      audit_message: auditMessage,
      last_attempted_at: now,
      updated_at: now,
    })
    .eq("id", itemId)
    .eq("mode", "concierge")
    .in("publish_status", CONCIERGE_OPEN_STATUSES as unknown as string[])
    .is("concierge_claimed_by", null)
    .select("id");
  if (!claimed || claimed.length === 0) redirect(`${DESK}?err=stale`);
  revalidatePath(DESK);
  redirect(`${DESK}?done=claimed`);
}

// Staff posted the ad and pastes its live URL. Produces/refreshes the tracked
// listing_posts row (so lead attribution works) exactly like the operator's
// updateRunItem path, then flips the item to Live.
export async function completeConciergeItem(formData: FormData) {
  const itemId = String(formData.get("item_id") ?? "");
  const ctx = await requireConciergeAdmin();
  if (!ctx) redirect("/dashboard");
  if (!itemId) redirect(DESK);
  const admin = ctx.admin;
  const url = normalizeUrl(formData.get("external_url"));

  // Reserve exclusive ownership of THIS completion attempt BEFORE any external
  // side effect. This CAS atomically (a) confirms the item is still an OPEN
  // concierge item and (b) takes/holds the completion lock via
  // concierge_claimed_by: it claims an unclaimed item, lets the existing claimer
  // proceed, or takes over a claim left stale (abandoned) past the takeover
  // window. A concurrent completer by ANOTHER staff loses this CAS and stops at
  // ?err=stale BEFORE the listing_posts write, so two people can never both
  // overwrite the tracked post for one item (the old race: side effect ran first,
  // then the guarded final update rejected the loser AFTER it had written).
  const reservedAt = new Date().toISOString();
  const takeoverCutoff = new Date(Date.now() - CONCIERGE_CLAIM_TAKEOVER_MS)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
  const radarClockEnabled = envFlagEnabled(process.env.RELIST_RADAR_CLOCK_ENABLED);
  const itemSelect: string = radarClockEnabled
    ? "id, run_id, channel, listing_post_id, external_url, external_posted_at"
    : "id, run_id, channel, listing_post_id";
  const { data: itemRaw } = await admin
    .from("distribution_run_items")
    .update({
      concierge_claimed_by: ctx.userId,
      concierge_claimed_at: reservedAt,
      publish_status: "submitting",
      status: "in_progress",
      last_attempted_at: reservedAt,
      updated_at: reservedAt,
    })
    .eq("id", itemId)
    .eq("mode", "concierge")
    .in("publish_status", CONCIERGE_OPEN_STATUSES as unknown as string[])
    .or(
      `concierge_claimed_by.is.null,concierge_claimed_by.eq.${ctx.userId},concierge_claimed_at.lt.${takeoverCutoff}`,
    )
    .select(itemSelect)
    .maybeSingle();
  const item = itemRaw as unknown as {
    id: string;
    run_id: string;
    channel: string;
    listing_post_id: string | null;
    external_url?: string | null;
    external_posted_at?: string | null;
  } | null;
  if (!item) redirect(`${DESK}?err=stale`);
  const { data: run } = await admin
    .from("distribution_runs")
    .select("property_id, organization_id")
    .eq("id", item.run_id as string)
    .maybeSingle();
  if (!run) redirect(`${DESK}?err=notfound`);
  const propertyId = run.property_id as string;
  const orgId = run.organization_id as string;
  const channel = item.channel as string;

  // A live external ad needs a real web link to be tracked/reopened.
  if (isPortalKey(channel)) {
    const portal = normalizePortal(channel);
    const check = validateListingPost({ portal, status: "live", url });
    if (!check.ok) redirect(`${DESK}?err=needurl`);
  } else if (!url) {
    redirect(`${DESK}?err=needurl`);
  }

  // Create or refresh the tracked post for this property+channel. This runs under
  // the SERVICE-ROLE client (no RLS), so every listing_posts touch is pinned to
  // the org+property+portal derived from the RUN — never trusted blindly from the
  // denormalized listing_post_id (a stale/corrupt FK must not let staff overwrite
  // another property's post), and every write is error-checked before we mark the
  // item live.
  let listingPostId = (item.listing_post_id as string | null) ?? null;
  if (url && isPortalKey(channel)) {
    const portal = normalizePortal(channel);
    const label = commercialListingPostLabelForPortal(portal);
    // Trust the denormalized FK only if it still points at THIS org+property+
    // portal and isn't removed; otherwise discard it and re-resolve.
    if (listingPostId) {
      const { data: fk } = await admin
        .from("listing_posts")
        .select("id")
        .eq("id", listingPostId)
        .eq("organization_id", orgId)
        .eq("property_id", propertyId)
        .eq("portal", portal)
        .neq("status", "removed")
        .maybeSingle();
      if (!fk?.id) listingPostId = null;
    }
    if (!listingPostId) {
      const { data: existingPost } = await admin
        .from("listing_posts")
        .select("id")
        .eq("organization_id", orgId)
        .eq("property_id", propertyId)
        .eq("portal", portal)
        .neq("status", "removed")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingPost?.id) listingPostId = existingPost.id as string;
    }
    if (listingPostId) {
      const { error: upErr } = await admin
        .from("listing_posts")
        .update({ url, status: "live", ...(label ? { label } : {}) })
        .eq("id", listingPostId)
        .eq("organization_id", orgId)
        .eq("property_id", propertyId)
        .eq("portal", portal);
      if (upErr) redirect(`${DESK}?err=trackfail`);
    } else {
      const { data: post, error: insErr } = await admin
        .from("listing_posts")
        .insert({
          organization_id: orgId,
          property_id: propertyId,
          portal,
          url,
          status: "live",
          ...(label ? { label } : {}),
        })
        .select("id")
        .single();
      if (insErr || !post?.id) redirect(`${DESK}?err=trackfail`);
      listingPostId = post.id as string;
    }
  }

  // A portal channel must have a live tracker before we can honestly mark it live.
  if (isPortalKey(channel) && !listingPostId) redirect(`${DESK}?err=trackfail`);

  const now = new Date().toISOString();
  const clockUpdate = buildRelistRadarClockUpdate({
    enabled: radarClockEnabled,
    organizationId: orgId,
    channel,
    nowISO: now,
    existingExternalPostedAt: item.external_posted_at as string | null,
    existingExternalUrl: item.external_url as string | null,
    nextExternalUrl: url,
  });
  // Atomic completion guard: only flip an item that is still an OPEN concierge
  // item AND still held by this staffer's reservation lock. If another staff
  // member completed/rejected it (or took over an abandoned claim), this matches
  // 0 rows and we stop before double-completing or re-tracking.
  const { data: completed } = await admin
    .from("distribution_run_items")
    .update({
      publish_status: "live",
      status: "done",
      external_url: url,
      ...clockUpdate,
      listing_post_id: listingPostId,
      audit_message: conciergeLiveAuditForChannel(channel),
      error_code: null,
      error_message: null,
      last_verified_at: now,
      updated_at: now,
    })
    .eq("id", itemId)
    .eq("mode", "concierge")
    .eq("concierge_claimed_by", ctx.userId)
    .in("publish_status", CONCIERGE_OPEN_STATUSES as unknown as string[])
    .select("id, attempt_count");
  if (!completed || completed.length === 0) redirect(`${DESK}?err=stale`);

  // S480: durable proof + append-only attempt for this concierge-completed
  // channel, and point the run item at them. Reached ONLY by the winning
  // completer (after the S479 atomic flip), so the reservation/ownership
  // invariant is untouched; purely additive writes.
  const verifiedAt = new Date().toISOString();
  const nextCheck = scheduleNextVerification(channel, "verified_live", verifiedAt);
  const { data: proof } = await admin
    .from("distribution_verifications")
    .insert({
      organization_id: orgId,
      property_id: propertyId,
      run_id: item.run_id as string,
      run_item_id: itemId,
      listing_post_id: listingPostId,
      channel,
      verification_type: "manual_concierge",
      result: "verified_live",
      external_url: url,
      checked_by: ctx.userId,
      next_check_at: nextCheck,
      metadata: { source: "concierge_desk" },
    })
    .select("id")
    .single();
  const proofId = (proof?.id as string | undefined) ?? null;
  const priorAttempts = (completed[0]?.attempt_count as number | undefined) ?? 0;
  const attempt = buildAttemptRecord({
    organizationId: orgId,
    runId: item.run_id as string,
    runItemId: itemId,
    channel,
    transport: "concierge",
    currentAttemptCount: priorAttempts,
    actorType: "concierge",
    actorUserId: ctx.userId,
    statusBefore: "submitting",
    statusAfter: "verified_live",
    proofId,
    metadata: { source: "concierge_desk" },
  });
  const { data: att } = await admin
    .from("distribution_publish_attempts")
    .insert({
      organization_id: attempt.organization_id,
      run_id: attempt.run_id,
      run_item_id: attempt.run_item_id,
      channel: attempt.channel,
      transport: attempt.transport,
      attempt_no: attempt.attempt_no,
      actor_type: attempt.actor_type,
      actor_user_id: attempt.actor_user_id,
      status_before: attempt.status_before,
      status_after: attempt.status_after,
      proof_id: attempt.proof_id,
      metadata: attempt.metadata,
    })
    .select("id")
    .single();
  await admin
    .from("distribution_run_items")
    .update({
      verification_status: "verified_live",
      last_verification_id: proofId,
      last_attempt_id: (att?.id as string | undefined) ?? null,
      proof_url: url,
      attempt_count: priorAttempts + 1,
      stale_after: nextCheck,
      updated_at: verifiedAt,
    })
    .eq("id", itemId);

  // Complete the run once every item is resolved (live/submitted/skipped).
  const { data: siblings } = await admin
    .from("distribution_run_items")
    .select("publish_status")
    .eq("run_id", item.run_id as string);
  const rows = (siblings ?? []) as { publish_status: string | null }[];
  const allResolved =
    rows.length > 0 &&
    rows.every((r) => isResolvedPublishStatus(normalizePublishStatus(r.publish_status)));
  await admin
    .from("distribution_runs")
    .update({
      status: allResolved ? "completed" : "active",
      completed_at: allResolved ? now : null,
    })
    .eq("id", item.run_id as string);

  revalidatePath(DESK);
  revalidatePath(`/dashboard/properties/${propertyId}`);
  redirect(`${DESK}?done=live`);
}

// S555 Slice 2 (Phase B): the operator reviews the agent-prepared post at the
// needs_operator gate and approves the FINAL submit. This sets ONLY the approval
// signal — it does not submit anything. The done-for-you worker's approval-read
// pass (a separate deployable) is what actually completes the submit, captures
// the live URL, and marks the item live via the same proof-before-Live path;
// payment is never automated. Dark until that worker pass is deployed + enabled:
// on its own, setting the signal is inert. The item stays at needs_operator.
export async function approveConciergeSubmit(formData: FormData) {
  const itemId = String(formData.get("item_id") ?? "");
  const ctx = await requireConciergeAdmin();
  if (!ctx) redirect("/dashboard");
  if (!itemId) redirect(DESK);
  const admin = ctx.admin;
  const now = new Date().toISOString();

  // Approve exactly once, and only an item still waiting at the needs_operator
  // gate. A stale form (already approved, or the item moved on) matches 0 rows ->
  // stale. publish_status is deliberately UNCHANGED: the item stays needs_operator
  // until the worker actually completes the submit, so the desk still shows it.
  // Spend cap first: a paid post must stay inside the org's per-ad and
  // monthly limits from Settings.
  const { data: capItem } = await admin
    .from("distribution_run_items")
    .select("id, organization_id, channel, run:distribution_runs(property_id)")
    .eq("id", itemId)
    .maybeSingle();
  const capProperty =
    ((capItem as { run?: { property_id?: string | null } | null } | null)?.run?.property_id as string | null) ?? null;
  // S713: the desk cannot approve a robot post for an org without the
  // Posting add-on (the worker claim RPC would refuse it anyway).
  if (
    capItem?.channel &&
    isRobotPostedChannel(capItem.channel as string) &&
    // S875: Rentals.ca is never posted by the robot now.
    (!robotRunsChannel(capItem.channel as string) ||
      !(await readRobotPostingAccess(admin, capItem.organization_id as string, { rental: capProperty })).allowed)
  ) {
    redirect(`${DESK}?err=posting_addon`);
  }
  if (capItem?.organization_id && capItem.channel) {
    const capOrg = capItem.organization_id as string;
    const capChannel = capItem.channel as string;
    const { data: capAccount } = await admin
      .from("distribution_channel_accounts")
      .select("requires_payment, spend_max_cents, spend_period_max_cents")
      .eq("organization_id", capOrg)
      .eq("channel", capChannel)
      .maybeSingle();
    if (capAccount?.requires_payment === true) {
      const periodMaxCents = (capAccount.spend_period_max_cents as number | null) ?? null;
      const perAdMaxCents = (capAccount.spend_max_cents as number | null) ?? null;
      const capCheck = await checkPeriodSpend(admin, {
        organizationId: capOrg,
        channel: capChannel,
        periodMaxCents,
        perAdMaxCents,
        excludeItemId: itemId,
      });
      if (!capCheck.ok) {
        await admin
          .from("distribution_run_items")
          .update({
            error_code: capCheck.reason,
            error_message: spendCapBlockMessage({
              reason: capCheck.reason,
              channel: capChannel,
              periodMaxCents,
              perAdMaxCents,
            }),
            updated_at: now,
          })
          .eq("id", itemId);
        redirect(`${DESK}?err=spend_cap`);
      }
    }
  }

  const { data: approved } = await admin
    .from("distribution_run_items")
    .update({
      operator_submit_approved_at: now,
      operator_submit_approved_by: ctx.userId,
      updated_at: now,
    })
    .eq("id", itemId)
    .eq("mode", "concierge")
    .eq("publish_status", "needs_operator")
    .is("operator_submit_approved_at", null)
    .is("external_url", null)
    .select("id, run_id, organization_id, channel, attempt_count")
    .maybeSingle();
  if (!approved) {
    const { data: alreadyPosted } = await admin
      .from("distribution_run_items")
      .select("id")
      .eq("id", itemId)
      .eq("mode", "concierge")
      .eq("publish_status", "needs_operator")
      .is("operator_submit_approved_at", null)
      .not("external_url", "is", null)
      .maybeSingle();
    if (alreadyPosted) redirect(`${DESK}?err=already_posted`);
    redirect(`${DESK}?err=stale`);
  }

  // S702s: run the posting worker now rather than at the next hourly check.
  await triggerPostNow();

  // Append-only audit of the human approval (actor = the operator). Status is
  // unchanged (needs_operator -> needs_operator); the metadata records the
  // decision so the run timeline shows who approved the submit and when.
  const priorAttempts = (approved.attempt_count as number | undefined) ?? 0;
  const attempt = buildAttemptRecord({
    organizationId: approved.organization_id as string,
    runId: approved.run_id as string,
    runItemId: itemId,
    channel: approved.channel as string,
    transport: "concierge",
    currentAttemptCount: priorAttempts,
    actorType: "concierge",
    actorUserId: ctx.userId,
    statusBefore: "needs_operator",
    statusAfter: "needs_operator",
    proofId: null,
    metadata: { source: "operator_approved_submit" },
  });
  await admin.from("distribution_publish_attempts").insert({
    organization_id: attempt.organization_id,
    run_id: attempt.run_id,
    run_item_id: attempt.run_item_id,
    channel: attempt.channel,
    transport: attempt.transport,
    attempt_no: attempt.attempt_no,
    actor_type: attempt.actor_type,
    actor_user_id: attempt.actor_user_id,
    status_before: attempt.status_before,
    status_after: attempt.status_after,
    proof_id: attempt.proof_id,
    metadata: attempt.metadata,
  });

  revalidatePath(DESK);
  redirect(`${DESK}?done=approved`);
}

export async function clearConciergeExternalUrl(formData: FormData) {
  const itemId = String(formData.get("item_id") ?? "");
  const ctx = await requireConciergeAdmin();
  if (!ctx) redirect("/dashboard");
  if (!itemId) redirect(DESK);
  const now = new Date().toISOString();

  // Clearing a captured URL is the explicit escape hatch for the rare case
  // where the posted ad is wrong or already gone. It does not approve submit.
  const { data: cleared } = await ctx.admin
    .from("distribution_run_items")
    .update({
      external_url: null,
      external_posted_at: null,
      audit_message:
        "Captured live ad URL cleared by the concierge desk; submit approval must be given again.",
      updated_at: now,
    })
    .eq("id", itemId)
    .eq("mode", "concierge")
    .eq("publish_status", "needs_operator")
    .is("operator_submit_approved_at", null)
    .not("external_url", "is", null)
    .select("id");
  if (!cleared || cleared.length === 0) redirect(`${DESK}?err=stale`);

  revalidatePath(DESK);
  redirect(`${DESK}?done=url_cleared`);
}

// Staff couldn't post it (channel blocked, listing pulled, etc.). Records the
// reason and flips to rejected so the operator sees it on their run timeline.
export async function rejectConciergeItem(formData: FormData) {
  const itemId = String(formData.get("item_id") ?? "");
  const ctx = await requireConciergeAdmin();
  if (!ctx) redirect("/dashboard");
  if (!itemId) redirect(DESK);
  const reason = normalizeText(formData.get("reason")) ?? "Could not post to this channel.";
  const now = new Date().toISOString();
  const { data: itemForAudit } = await ctx.admin
    .from("distribution_run_items")
    .select("channel")
    .eq("id", itemId)
    .maybeSingle();
  const auditMessage = conciergeRejectedAuditForChannel(
    (itemForAudit?.channel as string | null) ?? "",
  );
  const takeoverCutoff = new Date(Date.now() - CONCIERGE_CLAIM_TAKEOVER_MS)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
  // Only an OPEN concierge item can be rejected; a stale form on an already
  // live/rejected item matches 0 rows -> stale (can't un-live a posted ad). The
  // ownership predicate (unclaimed / self / abandoned-past-takeover) MIRRORS the
  // completion reservation so a DIFFERENT staffer cannot reject an item a
  // completion has just reserved (publish_status='submitting', claimed_by=other)
  // out from under its in-flight listing_posts write -> no stale tracker side
  // effect. A concurrent reject by a non-owner matches 0 rows -> ?err=stale.
  const { data: rejected } = await ctx.admin
    .from("distribution_run_items")
    .update({
      publish_status: "rejected",
      status: "in_progress",
      error_code: "rejected",
      error_message: reason,
      audit_message: auditMessage,
      last_attempted_at: now,
      updated_at: now,
    })
    .eq("id", itemId)
    .eq("mode", "concierge")
    .in("publish_status", CONCIERGE_OPEN_STATUSES as unknown as string[])
    .or(
      `concierge_claimed_by.is.null,concierge_claimed_by.eq.${ctx.userId},concierge_claimed_at.lt.${takeoverCutoff}`,
    )
    .select("id");
  if (!rejected || rejected.length === 0) redirect(`${DESK}?err=stale`);
  revalidatePath(DESK);
  redirect(`${DESK}?done=rejected`);
}
