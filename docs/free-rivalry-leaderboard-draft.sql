-- DRAFT ONLY. Apply after free-rivalries-draft.sql in an isolated test database.
-- Aggregate only; no individual voter identities returned.
create function public.free_rivalry_leaderboard()
returns table (rivalry_id uuid, title text, side_a text, side_b text, pull_count bigint, average_rating numeric, review_count bigint)
language sql stable security definer set search_path = ''
as $$
 select r.id, r.title, r.side_a, r.side_b,
   (select count(*) from public.free_rivalry_pulls p where p.rivalry_id = r.id),
   (select avg(v.rating) from public.free_rivalry_reviews v where v.rivalry_id = r.id),
   (select count(*) from public.free_rivalry_reviews v where v.rivalry_id = r.id)
 from public.free_rivalries r
 order by 5 desc, r.created_at desc, r.id
 limit 100
$$;
revoke all on function public.free_rivalry_leaderboard() from public;
grant execute on function public.free_rivalry_leaderboard() to anon, authenticated;
