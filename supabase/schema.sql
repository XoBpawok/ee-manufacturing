-- supabase/schema.sql
create table if not exists public.prices (
  item_id    bigint primary key,
  price      double precision not null,
  updated_at timestamptz not null default now()
);

alter table public.prices enable row level security;

drop policy if exists "anon read prices" on public.prices;
create policy "anon read prices"   on public.prices for select to anon using (true);
drop policy if exists "anon insert prices" on public.prices;
create policy "anon insert prices" on public.prices for insert to anon with check (true);
drop policy if exists "anon update prices" on public.prices;
create policy "anon update prices" on public.prices for update to anon using (true) with check (true);

create table if not exists public.feedback (
  id         bigint generated always as identity primary key,
  name       text,
  message    text not null,
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

-- Anyone may read all feedback and append a new entry; no update/delete from the client.
drop policy if exists "anon read feedback" on public.feedback;
create policy "anon read feedback"   on public.feedback for select to anon using (true);
drop policy if exists "anon insert feedback" on public.feedback;
create policy "anon insert feedback" on public.feedback for insert to anon with check (true);

-- Sales history state (scripts/track-sales.mjs): one row, written by CI with the service-role key.
-- RLS on and no policies → anon cannot read or write it; service_role bypasses RLS.
create table if not exists public.sales_state (
  id         smallint primary key default 1 check (id = 1),
  state      jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.sales_state enable row level security;

-- Shared market books: the first page of an item's sell orders, uploaded by whoever fetched it live
-- (the rating's "refresh now"/"refresh selected", the calculator, CI), so others see fresh prices
-- without syncing themselves. Book = the orderbook.json snapshot format: { m: has_more 0|1, o: [[price,
-- remaining, entered, issued_unix_s] | [price, -1]] }. Anyone may write (as with `prices`); the trigger
-- keeps only a newer book, refuses dates from the future and oversized/malformed books.
create table if not exists public.market_books (
  type_id    bigint primary key,
  at         timestamptz not null,
  book       jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists market_books_at on public.market_books (at);

alter table public.market_books enable row level security;

drop policy if exists "anon read market_books" on public.market_books;
create policy "anon read market_books"   on public.market_books for select to anon using (true);
drop policy if exists "anon insert market_books" on public.market_books;
create policy "anon insert market_books" on public.market_books for insert to anon with check (true);
drop policy if exists "anon update market_books" on public.market_books;
create policy "anon update market_books" on public.market_books for update to anon using (true) with check (true);

create or replace function public.market_books_guard() returns trigger
language plpgsql as $$
begin
  if new.at > now() + interval '1 minute' or new.at < now() - interval '2 days' then
    return null;
  end if;
  if jsonb_typeof(new.book) <> 'object'
     or jsonb_typeof(new.book -> 'o') <> 'array'
     or jsonb_array_length(new.book -> 'o') > 100
     or pg_column_size(new.book) > 16384 then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.at <= old.at then
    return null; -- an older or same book: keep the stored one
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists market_books_guard on public.market_books;
create trigger market_books_guard before insert or update on public.market_books
  for each row execute function public.market_books_guard();

-- PLEX ticks: one row per item per hourly run (scripts/fetch-plex.mjs). Anyone reads; only CI (service role) writes.
create table if not exists public.plex_ticks (
  type_id  bigint not null,
  at       timestamptz not null,
  ask      double precision,           -- cheapest player sell order
  fill     jsonb,                      -- {"100": avg, "1000": avg, "10000": avg|null}
  units    bigint,                     -- player units on all pages
  orders   integer,                    -- player orders on all pages
  sold     bigint,                     -- confirmed sales since the previous tick (null = unknown)
  probable bigint,                     -- vanished orders' remaining units
  vwap     double precision,           -- of confirmed sold units
  stale    boolean not null default false,
  primary key (type_id, at)
);
alter table public.plex_ticks enable row level security;
drop policy if exists "anon read plex_ticks" on public.plex_ticks;
create policy "anon read plex_ticks" on public.plex_ticks for select to anon using (true);

-- Last seen PLEX orders, for sales between runs. No policies: anon can't see it.
create table if not exists public.plex_state (
  id         integer primary key default 1,
  state      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.plex_state enable row level security;
