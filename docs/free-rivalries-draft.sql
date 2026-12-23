-- DRAFT ONLY: review against existing schema before applying. Not an automatic migration.
-- No production tables or payment flows are modified.
create table public.free_rivalries (
 id uuid primary key default gen_random_uuid(),
 creator_id uuid not null references auth.users(id),
 title text not null check (char_length(title) between 1 and 160),
 side_a text not null check (char_length(side_a) between 1 and 100),
 side_b text not null check (char_length(side_b) between 1 and 100),
 created_at timestamptz not null default now()
);
create table public.free_rivalry_pulls (
 rivalry_id uuid not null references public.free_rivalries(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 week_start date not null,
 side text not null check (side in ('A','B')),
 created_at timestamptz not null default now(),
 primary key (rivalry_id,user_id,week_start)
);
create table public.free_rivalry_reviews (
 rivalry_id uuid not null references public.free_rivalries(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 rating integer not null check (rating between 1 and 5),
 review text not null default '' check (char_length(review) <= 500),
 updated_at timestamptz not null default now(),
 primary key (rivalry_id,user_id)
);
alter table public.free_rivalries enable row level security;
alter table public.free_rivalry_pulls enable row level security;
alter table public.free_rivalry_reviews enable row level security;
-- Restrict writes to authenticated users. Server calculates the UTC week.
create policy rivalry_read on public.free_rivalries for select using (true);
create policy rivalry_create on public.free_rivalries for insert to authenticated with check (creator_id = auth.uid());
create policy pulls_read_own on public.free_rivalry_pulls for select to authenticated using (user_id = auth.uid());
create policy pulls_insert_own on public.free_rivalry_pulls for insert to authenticated with check (
 user_id = auth.uid() and week_start = date_trunc('week', now() at time zone 'UTC')::date
);
create policy reviews_read on public.free_rivalry_reviews for select using (true);
create policy reviews_insert_own on public.free_rivalry_reviews for insert to authenticated with check (user_id = auth.uid());
create policy reviews_update_own on public.free_rivalry_reviews for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- Explicit privileges; aggregate public scores need a separately reviewed read API.
revoke all on public.free_rivalries, public.free_rivalry_pulls, public.free_rivalry_reviews from anon, authenticated;
grant select on public.free_rivalries, public.free_rivalry_reviews to anon, authenticated;
grant insert on public.free_rivalries to authenticated;
grant select, insert on public.free_rivalry_pulls to authenticated;
grant insert, update on public.free_rivalry_reviews to authenticated;
-- Follow-up: moderation, anti-abuse, score aggregation and existing schema mapping.
