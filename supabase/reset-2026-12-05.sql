-- One-off (2026-12-05): wipe the data and prepare the sales history.
-- Run once in Supabase → SQL Editor. Safe to re-run (the wipe repeats, everything else is idempotent).

-- 1. Wipe: manual price overrides start from scratch.
truncate table public.prices;

-- 2. Feedback table (was never created in this project) — empty, same as supabase/schema.sql.
drop table if exists public.feedback;
create table public.feedback (
  id         bigint generated always as identity primary key,
  name       text,
  message    text not null,
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
create policy "anon read feedback"   on public.feedback for select to anon using (true);
create policy "anon insert feedback" on public.feedback for insert to anon with check (true);

-- 3. Sales history state (scripts/track-sales.mjs): one row, written by CI with the service-role key.
--    RLS on and no policies → anon cannot read or write it; service_role bypasses RLS.
drop table if exists public.sales_state;
create table public.sales_state (
  id         smallint primary key default 1 check (id = 1),
  state      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.sales_state enable row level security;
