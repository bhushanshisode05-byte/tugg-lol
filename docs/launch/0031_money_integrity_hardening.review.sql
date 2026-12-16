-- UNEXECUTED REVIEW ARTIFACT — NOT A MANAGED MIGRATION AND NOT PRODUCTION-APPROVED.
-- Proposed tag: 0031_money_integrity_hardening. Prepared 2026-12-16; Dodo launch scope only.
-- Do not execute against the project database. Finalize and test in a separately owned disposable database first.
-- Known blocker: transaction-level processing-key fencing for apply_dodo_bundle/apply_dodo_basket is not
-- implemented in this artifact. Those replacements must be completed and concurrency-tested before this is
-- considered a complete migration. Applying this file alone is NOT a launch gate pass.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

-- Lock-order contract:
--   creation/ensure: matchup metadata read -> open round.
--   close: both sides in position order -> target round -> next open round.
--   live record: both sides in position order -> due rounds for this matchup -> open round -> inserted pull.
--   sandbox record: existing open round FOR SHARE only; no close/create/extend/permanent update.
-- Basket/order locks and fenced application replacements must be proven compatible before final approval.

CREATE OR REPLACE FUNCTION public.ensure_open_round(p_matchup uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rid uuid; len text;
BEGIN
  LOOP
    SELECT id INTO rid FROM rounds WHERE matchup_id = p_matchup AND status = 'open' FOR UPDATE;
    IF rid IS NOT NULL THEN RETURN rid; END IF;
    len := matchup_round_length(p_matchup);
    INSERT INTO rounds(matchup_id, ends_at, round_length)
    VALUES (p_matchup, round_end_after(len, now()), len)
    ON CONFLICT (matchup_id) WHERE status = 'open' DO NOTHING
    RETURNING id INTO rid;
    IF rid IS NOT NULL THEN RETURN rid; END IF;
    -- A conflicting concurrent insert is re-read with a fresh READ COMMITTED statement snapshot.
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.ensure_open_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_open_round(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.close_round(p_round uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  rd rounds; matchup uuid; sa uuid; sb uuid; winner uuid; loser uuid;
  a_cents bigint := 0; b_cents bigint := 0; live_pullers integer := 0;
  last_a timestamptz; last_b timestamptz; note text;
BEGIN
  SELECT matchup_id INTO matchup FROM rounds WHERE id = p_round;
  IF NOT FOUND THEN RETURN; END IF;
  -- Consistent side-then-round order with record_pull; position order avoids opposite-side inversion.
  PERFORM s.id FROM sides s WHERE s.matchup_id = matchup ORDER BY s.position FOR SHARE;
  SELECT id INTO sa FROM sides WHERE matchup_id = matchup AND position = 0;
  SELECT id INTO sb FROM sides WHERE matchup_id = matchup AND position = 1;
  SELECT * INTO rd FROM rounds WHERE id = p_round AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT
    coalesce(sum(p.amount_cents) FILTER (WHERE s.position = 0), 0)::bigint,
    coalesce(sum(p.amount_cents) FILTER (WHERE s.position = 1), 0)::bigint,
    count(DISTINCT coalesce(nullif(p.display_name, ''), p.id::text))::integer,
    max(p.created_at) FILTER (WHERE s.position = 0),
    max(p.created_at) FILTER (WHERE s.position = 1)
  INTO a_cents, b_cents, live_pullers, last_a, last_b
  FROM pulls p JOIN sides s ON s.id = p.side_id
  WHERE p.round_id = p_round AND p.environment = 'live';

  IF a_cents = 0 AND b_cents = 0 THEN
    note := 'empty'; winner := NULL; loser := NULL;
  ELSIF a_cents > b_cents THEN winner := sa; loser := sb;
  ELSIF b_cents > a_cents THEN winner := sb; loser := sa;
  ELSE
    -- Equal nonzero totals: earlier final live pull wins; NULL timestamps cannot occur here.
    IF last_a <= last_b THEN winner := sa; loser := sb; ELSE winner := sb; loser := sa; END IF;
    note := 'tie';
  END IF;

  UPDATE rounds SET status = 'closed', closed_at = now(), winner_side_id = winner,
    result_note = note, total_a_cents = a_cents, total_b_cents = b_cents, pullers = live_pullers
  WHERE id = p_round;
  IF winner IS NOT NULL THEN
    UPDATE sides SET wins = wins + 1, current_streak = current_streak + 1,
      best_streak = greatest(best_streak, current_streak + 1) WHERE id = winner;
    UPDATE sides SET current_streak = 0 WHERE id = loser;
  END IF;
  INSERT INTO events(kind, detail) VALUES
    ('round_closed', jsonb_build_object('round', p_round, 'winner', winner, 'note', note));
  IF EXISTS (SELECT 1 FROM matchups WHERE id = rd.matchup_id AND status = 'active') THEN
    PERFORM ensure_open_round(rd.matchup_id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.close_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_round(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.record_pull(
  p_session text, p_side uuid, p_amount int, p_name text, p_shout text, p_country text, p_env text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s sides; rd rounds; rid uuid; new_pull uuid; matchup uuid; due record;
  before_lead smallint; after_lead smallint; extended boolean := false;
  a_cents bigint; b_cents bigint; live_pullers integer;
BEGIN
  IF p_env NOT IN ('sandbox', 'live') OR p_amount <= 0 OR p_amount % 100 <> 0 THEN
    RAISE EXCEPTION 'Invalid pull amount or environment';
  END IF;
  IF EXISTS (SELECT 1 FROM pulls WHERE stripe_session_id = p_session) THEN
    RETURN jsonb_build_object('duplicate', true);
  END IF;

  IF p_env = 'sandbox' THEN
    SELECT * INTO s FROM sides WHERE id = p_side;
    IF NOT FOUND THEN RAISE EXCEPTION 'side not found'; END IF;
    -- Sandbox never opens or closes a round and never changes a stored aggregate/permanent side field.
    SELECT r.id INTO rid FROM rounds r
      WHERE r.matchup_id = s.matchup_id AND r.status = 'open'
      ORDER BY r.starts_at DESC, r.id LIMIT 1 FOR SHARE;
    IF rid IS NULL THEN RAISE EXCEPTION 'No existing open round for sandbox pull'; END IF;
    INSERT INTO pulls(round_id, matchup_id, side_id, amount_cents, display_name, shout_out, country, stripe_session_id, environment)
    VALUES (rid, s.matchup_id, p_side, p_amount, nullif(p_name, ''), nullif(p_shout, ''),
      upper(nullif(p_country, '')), p_session, 'sandbox')
    ON CONFLICT (stripe_session_id) DO NOTHING RETURNING id INTO new_pull;
    IF new_pull IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
    RETURN jsonb_build_object('duplicate', false, 'round', rid, 'extended', false);
  END IF;

  SELECT matchup_id INTO matchup FROM sides WHERE id = p_side;
  IF NOT FOUND THEN RAISE EXCEPTION 'side not found'; END IF;
  PERFORM s.id FROM sides s WHERE s.matchup_id = matchup ORDER BY s.position FOR SHARE;
  SELECT * INTO s FROM sides WHERE id = p_side;

  LOOP
    -- Do not scan/close every matchup in each purchase transaction.
    FOR due IN SELECT r.id FROM rounds r
      WHERE r.matchup_id = matchup AND r.status = 'open' AND r.ends_at <= now()
      ORDER BY r.ends_at, r.id LOOP
      PERFORM close_round(due.id);
    END LOOP;
    rid := ensure_open_round(matchup);
    SELECT * INTO rd FROM rounds WHERE id = rid AND status = 'open' FOR UPDATE;
    IF FOUND AND rd.ends_at > now() THEN EXIT; END IF;
  END LOOP;

  -- Recompute from the live ledger so historical stored totals cannot influence lead/extension behavior.
  SELECT coalesce(sum(p.amount_cents) FILTER (WHERE x.position = 0), 0)::bigint,
         coalesce(sum(p.amount_cents) FILTER (WHERE x.position = 1), 0)::bigint
  INTO a_cents, b_cents
  FROM pulls p JOIN sides x ON x.id = p.side_id
  WHERE p.round_id = rid AND p.environment = 'live';
  before_lead := CASE WHEN a_cents > b_cents THEN 0 WHEN b_cents > a_cents THEN 1 ELSE NULL END;

  INSERT INTO pulls(round_id, matchup_id, side_id, amount_cents, display_name, shout_out, country, stripe_session_id, environment)
  VALUES (rid, matchup, p_side, p_amount, nullif(p_name, ''), nullif(p_shout, ''),
    upper(nullif(p_country, '')), p_session, 'live')
  ON CONFLICT (stripe_session_id) DO NOTHING RETURNING id INTO new_pull;
  IF new_pull IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;

  SELECT coalesce(sum(p.amount_cents) FILTER (WHERE x.position = 0), 0)::bigint,
         coalesce(sum(p.amount_cents) FILTER (WHERE x.position = 1), 0)::bigint,
         count(DISTINCT coalesce(nullif(p.display_name, ''), p.id::text))::integer
  INTO a_cents, b_cents, live_pullers
  FROM pulls p JOIN sides x ON x.id = p.side_id
  WHERE p.round_id = rid AND p.environment = 'live';
  after_lead := CASE WHEN a_cents > b_cents THEN 0 WHEN b_cents > a_cents THEN 1 ELSE NULL END;
  UPDATE rounds SET total_a_cents = a_cents, total_b_cents = b_cents, pullers = live_pullers WHERE id = rid;

  IF now() >= rd.ends_at - interval '10 minutes' AND after_lead = s.position
     AND before_lead IS DISTINCT FROM s.position AND rd.extensions < 3 THEN
    UPDATE rounds SET ends_at = ends_at + interval '10 minutes', extensions = extensions + 1 WHERE id = rid;
    extended := true;
  END IF;
  UPDATE sides SET all_time_cents = all_time_cents + p_amount WHERE id = p_side;
  RETURN jsonb_build_object('duplicate', false, 'round', rid, 'extended', extended);
END $$;
REVOKE ALL ON FUNCTION public.record_pull(text, uuid, int, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_pull(text, uuid, int, text, text, text, text) TO service_role;

-- Count individual $1 units; retain cents separately. p_live=false retains the historical all-environment view.
CREATE OR REPLACE FUNCTION public.tugg_countries(p_live boolean, p_matchup uuid DEFAULT NULL, p_limit int DEFAULT 20)
RETURNS TABLE(country text, cents bigint, pulls bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.country, sum(p.amount_cents)::bigint, sum(p.amount_cents / 100)::bigint
  FROM pulls p JOIN matchups m ON m.id = p.matchup_id AND m.status IN ('active', 'retired')
  WHERE coalesce(p.country, '') <> '' AND (NOT p_live OR p.environment = 'live')
    AND (p_matchup IS NULL OR p.matchup_id = p_matchup)
  GROUP BY p.country ORDER BY 2 DESC LIMIT least(greatest(p_limit, 1), 250)
$$;
REVOKE ALL ON FUNCTION public.tugg_countries(boolean, uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tugg_countries(boolean, uuid, int) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tugg_stats(p_live boolean)
RETURNS TABLE(total_cents bigint, total_pulls bigint, pulls_today bigint, today_cents bigint, countries bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(p.amount_cents), 0)::bigint,
    coalesce(sum(p.amount_cents / 100), 0)::bigint,
    coalesce(sum(p.amount_cents / 100) FILTER
      (WHERE p.created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'), 0)::bigint,
    coalesce(sum(p.amount_cents) FILTER
      (WHERE p.created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'), 0)::bigint,
    count(DISTINCT nullif(p.country, ''))::bigint
  FROM pulls p JOIN matchups m ON m.id = p.matchup_id AND m.status IN ('active', 'retired')
  WHERE NOT p_live OR p.environment = 'live'
$$;
REVOKE ALL ON FUNCTION public.tugg_stats(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tugg_stats(boolean) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tugg_day_facts(p_live boolean, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'total_cents', coalesce((SELECT sum(amount_cents) FROM pulls
      WHERE created_at >= p_from AND created_at < p_to AND (NOT p_live OR environment = 'live')), 0),
    'pulls', coalesce((SELECT sum(amount_cents / 100) FROM pulls
      WHERE created_at >= p_from AND created_at < p_to AND (NOT p_live OR environment = 'live')), 0),
    'countries', coalesce((SELECT jsonb_agg(jsonb_build_object('country', country, 'pulls', n, 'cents', c) ORDER BY n DESC) FROM (
      SELECT country, sum(amount_cents / 100) n, sum(amount_cents) c FROM pulls
      WHERE created_at >= p_from AND created_at < p_to AND (NOT p_live OR environment = 'live') AND country IS NOT NULL
      GROUP BY country ORDER BY sum(amount_cents / 100) DESC LIMIT 15) x), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION public.tugg_day_facts(boolean, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tugg_day_facts(boolean, timestamptz, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.tugg_day_matchups(p_live boolean, p_from timestamptz, p_to timestamptz)
RETURNS TABLE(matchup_id uuid, a_cents bigint, b_cents bigint, pulls bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.matchup_id,
    coalesce(sum(p.amount_cents) FILTER (WHERE s.position = 0), 0)::bigint,
    coalesce(sum(p.amount_cents) FILTER (WHERE s.position = 1), 0)::bigint,
    coalesce(sum(p.amount_cents / 100), 0)::bigint
  FROM pulls p JOIN sides s ON s.id = p.side_id
  JOIN matchups m ON m.id = p.matchup_id AND m.status IN ('active', 'retired')
  WHERE p.created_at >= p_from AND p.created_at < p_to AND (NOT p_live OR p.environment = 'live')
  GROUP BY p.matchup_id
$$;
REVOKE ALL ON FUNCTION public.tugg_day_matchups(boolean, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tugg_day_matchups(boolean, timestamptz, timestamptz) TO service_role;

-- Paid obligations do not expire. Late-payment/arbitrary review holds remain owner-only and are not selected.
CREATE OR REPLACE FUNCTION public.dodo_reconcile_due(p_env text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE expired_count integer; result jsonb;
BEGIN
  UPDATE dodo_orders SET status = 'expired', reconcile_result = 'expiry_window', reconciled_at = now()
  WHERE environment = p_env AND wallet_id IS NULL AND status = 'pending'
    AND created_at <= now() - interval '24 hours'
    AND (processing_until IS NULL OR processing_until < now());
  GET DIAGNOSTICS expired_count = ROW_COUNT;

  SELECT coalesce(jsonb_agg(t), '[]'::jsonb) INTO result FROM (
    SELECT id, checkout_id, payment_id, reconcile_count FROM dodo_orders
    WHERE environment = p_env AND wallet_id IS NULL AND checkout_id IS NOT NULL
      AND created_at < now() - interval '5 minutes'
      AND (processing_until IS NULL OR processing_until < now())
      AND (
        (status = 'pending' AND created_at > now() - interval '24 hours')
        OR (status = 'paid' AND quantity = 0 AND refund_status IS NULL
            AND (review_allowed IS DISTINCT FROM true OR reconcile_result IS DISTINCT FROM 'creation_complete'))
        OR (status = 'paid' AND kind = 'basket' AND basket_refund_cents > 0 AND refund_status IS NULL)
        OR (status = 'needs_review' AND review_reason = 'matchup_inactive'
            AND (refund_status IS NULL OR refund_status IN ('pending', 'requesting', 'needs_review')))
        OR (refund_id IS NOT NULL AND refund_status IN ('pending', 'requesting', 'needs_review'))
      )
      AND (reconciled_at IS NULL OR reconciled_at <= now() - CASE
        WHEN created_at > now() - interval '1 hour' THEN interval '5 minutes'
        WHEN created_at > now() - interval '6 hours' THEN interval '15 minutes'
        ELSE interval '1 hour' END)
    ORDER BY reconciled_at NULLS FIRST, created_at LIMIT 10
  ) t;
  RETURN jsonb_build_object('rows', result, 'expired', expired_count);
END $$;
REVOKE ALL ON FUNCTION public.dodo_reconcile_due(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dodo_reconcile_due(text) TO service_role;

-- REQUIRED BEFORE FINALIZATION:
-- 1. Add transaction-fenced Dodo single and basket application replacements with processing-key checks,
--    durable inactive/no-application outcomes and unique applications preserved.
-- 2. Coordinate backward-compatible application/RPC deployment; do not break the existing signature mid-rollout.
-- 3. Prove basket line locking cannot invert record/close locks; prove refund claims cannot outlive a stale lease.
-- 4. Add disposable-DB tests for every contract in DODO_PRODUCTION_READINESS.md.

COMMIT;
