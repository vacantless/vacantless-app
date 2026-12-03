-- S857d (REVIEW-S857-TECHNICAL items 1, 2 and 11; Noam approved 2026-12-03).
-- Additive only: indexes and ALTER POLICY. Nothing is removed (KI1782).
-- Apply BEFORE the app deploy: the new proof pruning in document-retention
-- deletes verification rows, and without distribution_publish_attempts_proof_idx
-- each delete scans the whole attempts table (FK ON DELETE SET NULL).

-- Item 2: distribution_verifications had no index on listing_post_id or
-- result. The daily live check (app/api/cron/listing-post-live-check) asks
-- for a post's latest verified_live machine proof; the provenness load
-- (app/dashboard/properties/[id]/provenness-load.ts) and send-live ask for
-- result = 'verified_live'. The time column is checked_at (there is no
-- created_at on this table).
create index if not exists distribution_verifications_post_checked_idx
  on public.distribution_verifications (listing_post_id, checked_at desc);

create index if not exists distribution_verifications_live_idx
  on public.distribution_verifications (listing_post_id, checked_at desc)
  where result = 'verified_live';

-- The document-retention sweep deletes "stale" rows older than 30 days.
create index if not exists distribution_verifications_stale_checked_idx
  on public.distribution_verifications (checked_at)
  where result = 'stale';

-- Deleting a verification sets distribution_publish_attempts.proof_id to null
-- (FK ON DELETE SET NULL); without this index every deleted row scans the
-- whole attempts table.
create index if not exists distribution_publish_attempts_proof_idx
  on public.distribution_publish_attempts (proof_id);

-- Item 11: seven policies called auth.uid() once per row. Wrapping it in a
-- sub-select makes Postgres call it once per query. Same rules, same roles;
-- each USING / WITH CHECK below is the live definition read from pg_policies
-- on 2026-12-03 with only auth.uid() wrapped.
alter policy capture_keys_select_own on public.capture_keys
  using (user_id = (select auth.uid()));

alter policy marketing_costs_member_all on public.marketing_costs
  using (organization_id in (
    select memberships.organization_id
      from memberships
     where memberships.user_id = (select auth.uid())))
  with check (organization_id in (
    select memberships.organization_id
      from memberships
     where memberships.user_id = (select auth.uid())));

alter policy org_invites_insert_referral on public.org_invites
  with check (
    (source = 'referral'::text)
    and (status = 'pending'::text)
    and (referred_by_org_id in (select user_org_ids() as user_org_ids))
    and (referred_by_user_id = (select auth.uid()))
    and (provisioned_org_id is null)
    and (provisioned_user_id is null));

alter policy partner_agreements_select_own on public.partner_agreements
  using (user_id = (select auth.uid()));

alter policy partner_course_attempts_select_own on public.partner_course_attempts
  using (user_id = (select auth.uid()));

alter policy partner_course_progress_select_own on public.partner_course_progress
  using (user_id = (select auth.uid()));

alter policy user_preferences_own on public.user_preferences
  using ((user_id = (select auth.uid()))
    and (organization_id in (select user_org_ids() as user_org_ids)))
  with check ((user_id = (select auth.uid()))
    and (organization_id in (select user_org_ids() as user_org_ids)));
