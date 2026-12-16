-- UNEXECUTED REVIEW TEMPLATE — NOT A MANAGED MIGRATION AND NOT PRODUCTION-APPROVED.
-- Proposed tag: 0032_historical_live_result_repair. Prepared 2026-12-16; Dodo launch scope only.
-- This is deliberately NOT runnable: approved entity IDs/fingerprints and the exact repair CTEs must be finalized
-- from a fresh SELECT-only preflight. Do not substitute guessed IDs or execute against the project database.
-- Apply 0031 and pass its isolated concurrency gates before a separately authorized historical repair.

-- Required fixed repair key: '2026-12-live-ledger-repair-v1' (proposal only; owner must approve final key).
-- Required scope from the earlier review: one differing closed round and one differing side in permanent fields.
-- That fingerprint is historical evidence, not authorization. Re-read counts immediately before approval and abort
-- on any unexplained expansion, invalid amount/environment, missing side or order/application mismatch.

-- Private aggregate-only audit schema. No buyer email, display name, payment ID, provider payload or raw pull row.
CREATE TABLE public.integrity_repair_runs (
  repair_key text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  preflight jsonb NOT NULL,
  postflight jsonb,
  prior_functions jsonb NOT NULL
);
GRANT ALL ON public.integrity_repair_runs TO service_role;
ALTER TABLE public.integrity_repair_runs ENABLE ROW LEVEL SECURITY;
-- No PUBLIC/anon/authenticated grants or policies.

CREATE TABLE public.integrity_round_snapshots (
  repair_key text NOT NULL REFERENCES public.integrity_repair_runs(repair_key),
  round_id uuid NOT NULL,
  before_image jsonb NOT NULL,
  after_image jsonb,
  before_fingerprint text NOT NULL,
  after_fingerprint text,
  PRIMARY KEY (repair_key, round_id)
);
GRANT ALL ON public.integrity_round_snapshots TO service_role;
ALTER TABLE public.integrity_round_snapshots ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.integrity_side_snapshots (
  repair_key text NOT NULL REFERENCES public.integrity_repair_runs(repair_key),
  side_id uuid NOT NULL,
  before_image jsonb NOT NULL,
  after_image jsonb,
  before_fingerprint text NOT NULL,
  after_fingerprint text,
  PRIMARY KEY (repair_key, side_id)
);
GRANT ALL ON public.integrity_side_snapshots TO service_role;
ALTER TABLE public.integrity_side_snapshots ENABLE ROW LEVEL SECURITY;

-- SELECT-only preflight: duplicate open rounds must remain zero.
SELECT count(*) AS duplicate_open_groups FROM (
  SELECT matchup_id FROM public.rounds WHERE status = 'open'
  GROUP BY matchup_id HAVING count(*) > 1
) x;

-- Positive whole-dollar ledger values and recognized environments are mandatory.
SELECT count(*) AS invalid_pulls FROM public.pulls
WHERE amount_cents <= 0 OR amount_cents % 100 <> 0 OR environment NOT IN ('sandbox', 'live');

-- Live ledger units and cents remain separate; values are re-read, never hardcoded.
SELECT coalesce(sum(amount_cents), 0) AS live_cents,
       coalesce(sum(amount_cents / 100), 0) AS live_units
FROM public.pulls WHERE environment = 'live';

-- Permanent side-money differences must be zero after repair.
SELECT count(*) AS permanent_money_differences FROM public.sides s
WHERE s.all_time_cents <> coalesce((
  SELECT sum(p.amount_cents) FROM public.pulls p
  WHERE p.side_id = s.id AND p.environment = 'live'
), 0);

-- Live-derived expected result per closed round. Empty live rounds must have no winner/result other than empty.
WITH live_round AS (
  SELECT r.id, r.matchup_id,
    coalesce(sum(p.amount_cents) FILTER (WHERE s.position = 0), 0)::bigint AS a_cents,
    coalesce(sum(p.amount_cents) FILTER (WHERE s.position = 1), 0)::bigint AS b_cents,
    max(p.created_at) FILTER (WHERE s.position = 0) AS last_a,
    max(p.created_at) FILTER (WHERE s.position = 1) AS last_b
  FROM public.rounds r
  LEFT JOIN public.pulls p ON p.round_id = r.id AND p.environment = 'live'
  LEFT JOIN public.sides s ON s.id = p.side_id
  WHERE r.status = 'closed'
  GROUP BY r.id, r.matchup_id
), expected AS (
  SELECT lr.id, lr.matchup_id, lr.a_cents, lr.b_cents,
    CASE WHEN lr.a_cents = 0 AND lr.b_cents = 0 THEN NULL
      WHEN lr.a_cents > lr.b_cents THEN a.id
      WHEN lr.b_cents > lr.a_cents THEN b.id
      WHEN lr.last_a <= lr.last_b THEN a.id ELSE b.id END AS winner_side_id,
    CASE WHEN lr.a_cents = 0 AND lr.b_cents = 0 THEN 'empty'
      WHEN lr.a_cents = lr.b_cents THEN 'tie' ELSE NULL END AS result_note
  FROM live_round lr
  JOIN public.sides a ON a.matchup_id = lr.matchup_id AND a.position = 0
  JOIN public.sides b ON b.matchup_id = lr.matchup_id AND b.position = 1
)
SELECT count(*) AS closed_result_differences
FROM public.rounds r JOIN expected e ON e.id = r.id
WHERE r.total_a_cents IS DISTINCT FROM e.a_cents
   OR r.total_b_cents IS DISTINCT FROM e.b_cents
   OR r.winner_side_id IS DISTINCT FROM e.winner_side_id
   OR r.result_note IS DISTINCT FROM e.result_note;

-- Dodo order/application consistency: every paid single-side order has exactly one matching application;
-- failed/expired/review orders have none; amount, units, payment and environment match.
SELECT count(*) AS dodo_application_mismatches
FROM public.dodo_orders o
LEFT JOIN public.dodo_bundle_applications a ON a.order_id = o.id
WHERE o.wallet_id IS NULL AND o.side_id IS NOT NULL AND (
  (o.status = 'paid' AND (a.order_id IS NULL OR a.payment_id IS DISTINCT FROM o.payment_id
    OR a.environment IS DISTINCT FROM o.environment OR a.amount_cents IS DISTINCT FROM o.expected_cents
    OR a.quantity IS DISTINCT FROM o.quantity))
  OR (o.status <> 'paid' AND a.order_id IS NOT NULL)
);

-- Repair procedure contract (to be made concrete only after fresh approval):
-- 1. In one transaction, acquire the owner-approved write fence, SET LOCAL lock_timeout='3s', and drain writers.
-- 2. Insert integrity_repair_runs with the fixed key and full aggregate preflight. If completed_at is set, skip all
--    rewriting. Any different in-progress/completed key state aborts rather than merging repair versions.
-- 3. Insert immutable before-images/fingerprints for approved differing rounds and BOTH sides of each affected
--    matchup. Verify exact snapshot counts/checksums before any UPDATE. Save prior function definitions privately.
-- 4. Update only approved differing closed rounds using the live_round/expected derivation above. Preserve IDs,
--    dates, durations, starts/ends, extensions, matchups, sides, pulls, orders and applications. Do not delete an
--    empty test-only round and do not invent historical extension timing.
-- 5. Recompute affected sides' all_time_cents from ALL live pulls (including open rounds), wins from corrected
--    nonempty closed rounds, and current/best streak over the matchup's ENTIRE ordered history.
-- 6. Historical order is (coalesce(closed_at, ends_at), ends_at, starts_at, id). Empty rounds are omitted from streak
--    transitions; losses reset current streak; wins increment; best is the maximum. Test equal-time cases explicitly.
-- 7. Save post-images/fingerprints and postflight counts, assert every invariant is zero, then mark completed_at.
--    Any assertion/error rolls back audit rows and repair together. A later replay with completed repair_key is a no-op.
-- 8. Verify legitimate live and sandbox orders/pulls are unchanged and refresh only existing score-derived cache keys.

-- Conditional snapshot restore is a separate incident procedure: allowed only under a write fence where current
-- fields still equal after_image. Abort if later live activity occurred; recompute from the ledger instead.

-- Required postflight queries:
-- - duplicate_open_groups = 0
-- - invalid_pulls = 0
-- - permanent_money_differences = 0
-- - closed_result_differences = 0
-- - dodo_application_mismatches = 0
-- - explicit winner/current-streak/best-streak recomputation differences = 0 (final CTE required before approval)
-- - snapshot before/after counts and checksums exactly match the owner-approved scope
-- - unrelated aggregate/order/pull fingerprints are byte-equivalent
-- - private audit tables have RLS, service-role-only grants and no anon/authenticated policies
