-- ============================================================================
-- Vacantless - S853: the sales partner course.
-- ============================================================================
-- Three tables, one row set per signed-in person (user_id):
--   partner_course_progress  one row per lesson: when it was opened, when done.
--   partner_course_attempts  one row per final-test try: the drawn questions,
--                            answers, score, pass.
--   partner_agreements       the signed Sales Partner Agreement: version, sha256
--                            of the text shown, typed name, time, IP, browser.
-- People may READ their own rows. Every write is the server's (service role,
-- lib/partner-course-server.ts), so nobody can mark a lesson done early, set
-- their own score or forge a signature. Rules live in lib/partner-course.ts.
-- Additive: three new tables. Nothing existing changes.
-- ============================================================================

create table if not exists public.partner_course_progress (
  user_id          uuid not null references auth.users(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  lesson_key       text not null check (char_length(lesson_key) between 1 and 60),
  started_at       timestamptz not null default now(),
  completed_at     timestamptz,
  primary key (user_id, lesson_key)
);

create table if not exists public.partner_course_attempts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  started_at       timestamptz not null default now(),
  question_ids     text[] not null check (cardinality(question_ids) between 1 and 50),
  answers          jsonb,
  submitted_at     timestamptz,
  score            integer check (score is null or (score >= 0 and score <= 100)),
  passed           boolean
);

create index if not exists partner_course_attempts_user_idx
  on public.partner_course_attempts (user_id, started_at desc);

create table if not exists public.partner_agreements (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  version          text not null check (char_length(version) between 1 and 40),
  text_sha256      text not null check (char_length(text_sha256) = 64),
  signed_name      text not null check (char_length(signed_name) between 1 and 200),
  signer_email     text,
  signed_at        timestamptz not null default now(),
  ip               text,
  user_agent       text,
  unique (user_id, version)
);

alter table public.partner_course_progress enable row level security;
alter table public.partner_course_attempts enable row level security;
alter table public.partner_agreements enable row level security;

create policy partner_course_progress_select_own on public.partner_course_progress
  for select to authenticated using (user_id = auth.uid());
create policy partner_course_attempts_select_own on public.partner_course_attempts
  for select to authenticated using (user_id = auth.uid());
create policy partner_agreements_select_own on public.partner_agreements
  for select to authenticated using (user_id = auth.uid());

grant select on public.partner_course_progress to authenticated;
grant select on public.partner_course_attempts to authenticated;
grant select on public.partner_agreements to authenticated;
grant select, insert, update, delete on public.partner_course_progress to service_role;
grant select, insert, update, delete on public.partner_course_attempts to service_role;
grant select, insert, update, delete on public.partner_agreements to service_role;
