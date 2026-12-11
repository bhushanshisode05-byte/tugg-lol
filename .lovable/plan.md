# Tugg payment integrity and readiness plan

## Decision and authorization boundary

**No-go for scaling paid acquisition.** One permanent result is demonstrably contaminated by sandbox activity, the live site has not received the 827-test fixes, and refund/provider verification remains incomplete. **PayGlocal remains no-go and dormant.**

This is a review and proposed work sequence, not authorization to execute SQL, send notices, charge/refund, run jobs, change credentials/settings or publish. Approval of this plan permits only separately scoped code and isolated-test work. Production migration, historical repair, provider tests and publication each require explicit subsequent authorization.

Only the reviewable plan is saved in this planning phase. Application source, roadmap, migration history, production data and settings remain unchanged. No SQL/concurrency scripts or provider operations were run. Production inspection used SELECT-only, aggregate/anonymized results; HTTP inspection used GET without executing browser scripts.

## 1. Evidence: production versus source

### Production findings confirmed on December 11, 2026 UTC

- Migration history has **31 entries, IDs 1–31**, consistent with 0000–0030. The live `apply_dodo_bundle` definition includes custom-pull validation from 0030. No later migration exists.
- **11 Dodo orders:** live has one paid $5 pull bundle, two failed $5 orders, six expired $5 orders and one expired $25 order; sandbox has one paid $25 bundle. No refund states or review orders. References exist on the two paid orders and two failed orders; a reference alone is not proof of payment.
- Pull ledger: **one live row, 500 cents = five units; one sandbox row, 2,500 cents = 25 units**. Both paid single-side orders have matching applications; zero application/order/amount/environment mismatches and zero failed/expired orders with applications.
- **Four webhook records**, three live and one sandbox: all done, maximum one attempt. This establishes historical delivery, not retry/refund/dispute robustness.
- No PayGlocal orders and no legacy wallet-ledger entries.
- **199 closed rounds, 34 open rounds; zero overdue open rounds and zero duplicate open-round groups.** All 33 active matchups have two sides and an open round.
- Live-only recomputation identifies **one closed round with a different winner and totals**, and **one side differing in all-time cents, wins, current streak and best streak**. That side has sandbox activity, no live money and nonzero permanent records. This independently confirms the supplied contamination finding without disclosing identities.
- `record_pull` mutates stored round totals/puller counts, extensions and side all-time cents without environment separation. `close_round` settles those mixed totals and unfiltered final-pull timestamps into permanent winners/streaks. `tugg_round_totals(true, …)` filters live money, but permanent winner/streak records do not.
- `ensure_open_round` is SELECT-then-INSERT. Its partial unique index prevents duplicate committed open rounds, but does not prevent a concurrent insertion error.
- `tugg_stats` and `tugg_countries` count rows; day-facts/day-matchup SQL also use row counts. **Weekly notice facts already use cents / 100** and should not be described as presently incorrect.
- All **34 application tables have RLS**. Raw pulls, Dodo orders, support, engagement and drafts lack anon/authenticated SELECT grants. PayGlocal orders and creators still have SELECT grants, but no SELECT policies: RLS denies access; this is not a confirmed leak. Settlement/application RPCs are SECURITY DEFINER, `search_path=public`, service-role-only. Public aggregate RPCs retain public execution.
- One role holder has the `owner` role. Anonymous production `/api/public/admin/data` returns **401**; `/auth` has a password field. Owner success, reset delivery and hosted signup/password settings were not exercised.
- Seven schedules are active, including payments every five minutes, round closes at 00:00/10/20/30/40 UTC, daily recap 00:45, generator 01:05, Monday summary 08:00 and engagement every two minutes. Recent job rows show ten generator completions and ten quiet-day recap skips. No relevant events exist in the last 24 hours; an empty payment reconciliation intentionally returns without logging, so this is **not proof of a failed schedule**. Cron run-detail inspection is blocked by the platform.
- Engagement: live sending disabled, sandbox sending enabled; one sandbox notification is sent, no failed notifications/expired sending leases observed. Do not enable live sending through this plan.

### Current source and verification evidence

- `AUDIT_REMEDIATION.md` records **827 passing tests, one skipped, 72 passing files**, automatic preview compilation OK, and 390px/1280px checks of Stats/Hall of Fame. These checks do not certify provider behavior or SQL concurrency.
- Changed-source lint is **603 errors versus 559 at HEAD**, with the same 51 explicit-any errors and 44 additional formatting complaints. Focused new-helper/server-entry lint passes; repository-wide lint was cancelled. Do not call lint clean.
- Live `/`, example matchup, Stats, Hall of Fame, legal pages, robots, sitemap and llms returned 200. However, **production Stats says one pull for $5**, Hall of Fame still claims every winner, and live llms retains the owner-cadence mismatch. This confirms source/live drift; the remediation is not published.
- Local configuration projection: Dodo selected, live selected, pulls/emails not paused, basket/trend off, core Dodo products and live custom product present, PayGlocal credentials incomplete, owner/Turnstile/Resend/sender/canonical-site configuration present. These are booleans from project configuration, **not confirmation of deployed secret versions or provider account approval**. The configured-secret inventory has no sandbox custom product.
- Existing app/database scans dated December 11 have no listed findings. Dependency results are dated December 4 and stale; no deep code-security result was available. This is not a security certification.

## 2. Payment lifecycle review and prioritized gaps

Severity describes user/money impact, not a new security-scanner rating. Code paths below are confirmed; occurrence beyond the production aggregates above is unverified.

| Priority | Confirmed finding and references | Work and acceptance criteria |
|---|---|---|
| P0 High | Mixed-environment settlement/permanent records: `record_pull`, `close_round`, `tugg_matchup_history`; public side wins/streaks reused by `src/lib/tugg.functions.ts`. One production corruption confirmed. | Forward hardening plus separately approved historical repair. Sandbox has zero effect on live settlement, side money, winner/streak and extensions; all live-derived permanent discrepancies become zero. |
| P0 High | PayGlocal inactive paid pulls: `processPayglocalOrder` → `apply_payglocal_payment` raises “Matchup not active”, with no Dodo-style refund/review recovery. | Add a verified, atomic no-application review/refund path. Preserve once-only claims and refuse automatic retries of uncertain POSTs. Dormant until parity tests and provider verification pass. |
| P0 High | PayGlocal creation: early return on paid + `review_allowed=true`, and active-matchup bypass; activation precedes round setup. `payglocal_reconcile_due` excludes approved incomplete/older paid creations. | Ensure setup before publication and finish active approved retries. Check sides, round results and update success. Reconcile incomplete paid creations independently of unpaid expiry. Never duplicate sides/rounds or extend featuring on replay. |
| P0 High | Dodo late creation replay: `processDodoEvent` changes expired/failed to `needs_review/late_payment`; a subsequent success on a creation order falls through to an unconditional paid update. The held guard currently applies only to side orders. | Make review holds explicit across single pulls, baskets and creations. Replayed success must not escape a late-payment hold without an authorized resolution. Add a creation replay regression absent from the 827 baseline. |
| P0 High | Dodo refunds: `createDodoProvider.refund` sends stable `refund-${orderId}`; durable claims prevent repeated application POSTs. Header presence does **not establish** Dodo's guarantee/retention for refund idempotency. POST responses parse only ID/status; full-amount success is independently verified only on webhook/status handling. | Keep claim-before-POST. Verify payment/refund identity, currency and refunded amount before “refunded in full”; reconcile known refund IDs using GET only. Unknown/uncertain requests remain manual review. Never infer permission to retry from a stable key. |
| P0 High | PayGlocal refunds: stable `R…` merchant reference in the POST body, no implemented `refundStatus`; response becomes `submitted` with a possibly empty reference. No final refund readback path. | Validate returned reference and support documented authenticated refund-status reads, or keep a clearly marked operator-proof workflow. Confirm provider idempotency semantics before any retry feature. `submitted` must display provider-pending, not succeeded. |
| P0 Medium/High | Dodo recovered inactive single orders become needs_review/refunded, but `sendPurchaseNotices` returns unless status is paid. Buyer refund notices for this path are absent. Basket receipt email is claimed once and lacks a separate later-refund update. | Add distinct, state-keyed refund notices that do not require applied pulls or reuse the purchase-receipt claim. Preserve transactional limits/privacy, separate engagement, and failed-email independence. Mock all sends. |
| P0 High potential | Payment leases last two minutes; several Dodo/PayGlocal updates/refund claims lack processing-key fencing. Dodo inactive hold is fenced, but other transitions are not universally fenced. | Audit every mutation against lease expiry. Reject stale ownership inside the relevant locked transaction, not just at browser level. Prove with forced lease expiry/concurrent fixtures. No actual stale-worker loss is confirmed. |
| P1 Medium | Dodo `requestRefundOnce` and basket refund claim share a safety pattern but basket results accept any returned status. `getImmediatePayment` omits PayGlocal refund state; `refundMessage` treats submitted as unconfirmed. | Normalize provider refund states; preserve pending/requested/succeeded/failed/unknown distinctions in UI and notices. Keep full versus partial refund wording exact. |
| P1 Medium | `phaseForStatus` ends polling at paid, including a basket with a still-pending partial refund. The receipt therefore has no automatic final-refund readback. | Recheck the refund independently without hiding or reversing the applied-pull receipt; failed reads remain unknown, not failed refunds. |
| P1 Medium | `creationResult` can treat an active matchup as live without independently proving paid/approved setup; PayGlocal omits the setup marker. | Require stored payment + approval + completed setup. Never let browser hints, an active flag alone, or a stale order synthesize payment confirmation. |
| P1 Medium | SQL statistics/counts and stale live copy differ from source; Hall caps 60, recap archive caps 90, history aggregation caps 200 IDs. | Align units in SQL; preserve cents; test zero and non-live view semantics. Publish limits/cadence honestly or paginate where approved; do not silently broaden queries. |
| P1 Medium | Private owner orders do not include an actionable reason/refund reference, and admin has no safe stuck-payment resolution control. Alert claimed before sending can suppress retries after a failed send. | First supply owner-only reason, age, provider/refund-state and proof checklist; durable safe alerts/heartbeat. Any new write-capable owner resolution is a separate scoped approval, never a moderation override. |
| P2 provider gate | PayGlocal `request` uses `redirect: "error"`, unsupported by the production runtime documented for this project. | Use manual redirects with refusal of any redirect before credentials can be forwarded; test published-runtime behavior on an isolated approved deployment. No production PayGlocal incident exists: it is dormant. |

### Controls that should remain unchanged

- Dodo checkout binds tax-inclusive USD product/cart/amount, metadata order/environment and checkout ID; fixed and custom amounts are server validated and SQL constrained. Current applications are atomic and unique by order/payment/pull.
- Signed Dodo raw-body HMAC includes ID/timestamp with five-minute skew, persists a minimized event, uses durable event/order claims, re-reads provider payment facts and returns 503 for retryable processing failures. Already-done deliveries dedupe.
- PayGlocal signs exact request bytes; callbacks verify RS256/merchant identity or ignore callback claims and Get Status using stored references. USD/amount/merchant-reference/GID binding applies; catalog/quantity is enforced by its SQL shape constraint, not a Dodo product SKU.
- Basket creation/application is atomic, limited to $5–$500/ten distinct matchups/one side each, revalidates stored allocation and applies none on integrity failure. Inactive portions have a once-claimed partial refund. Basket remains disabled; PayGlocal does not implement it.
- Real rejection and moderation unavailability stay distinct. No outage-triggered refund/rejection/publication; Dodo retries and sustained-failure alerts remain. PayGlocal needs equivalent sustained-failure visibility rather than an assumption of parity.
- Browser callbacks only request stored-status refresh. No wallets, payouts, managed Stripe/Paddle, automatic social posting, or new prices.

## 3. Ordered implementation and migration design

### Step A — Remaining provider/code correctness, backward compatible

Files: `src/lib/payments/{fulfillment.server,dodo-reconcile.server,basket-fulfillment.server,payglocal-fulfillment.server,dodo.server,payglocal.server,provider,creation-status,confirmation}.ts`; `src/lib/{immediate-payments.functions,tugg.functions,app-email.server,admin.server}.ts`; confirmation components; focused payment tests.

Implement the remaining P0/P1 transitions above, including safe failure classification, refund GET reconciliation and provider-specific display mapping. Keep existing API contracts backward-compatible while schema hardening is staged. A refund request is not a refund completion. Ensure all “paid but not fulfilled” reasons remain available to the owner without exposing private references publicly.

Do not retrospectively refund the existing paid sandbox order or its live counterpart: both applied consistently. Repair false permanent scores, not payment history.

### Step B — Proposed 0031: shared money-integrity hardening

**Proposed name only; no migration file is created.** One forward transaction, no destructive changes or customer/order rewriting.
Proposed managed tag: `0031_money_integrity_hardening`; the migration tool must supply the actual registered file/history, after separate application approval.

1. Replace `ensure_open_round` with insert-on-conflict/reselect, retaining daily/weekly settings and the existing partial unique index. Lock/check the selected open round; if it closes before acquisition, retry. Preserve callers that prepare a pending approved creation before publication.
2. Replace `record_pull`: validate environment and positive whole-dollar cents; retain unique session and atomic snapshot insertion. For live pulls, close/recheck only the target due round under a documented consistent lock order, ensure an open round, derive pre/post lead from live money and apply live-only puller/extension/side updates. A sandbox pull may be stored against an existing current round but must never create/close/extend a permanent round or update permanent aggregates. If none exists, fail explicitly before starting test checkout, or persist a review outcome after a verified test charge; do not invent a sandbox winner.
3. Replace `close_round`: lock and recheck the open row, derive A/B cents and final timestamps from **live pulls only**, and use the existing earlier-last-pull tie rule (`last_a <= last_b` favors A on equal timestamps). Empty = no winner and **no streak reset**. Preserve lengths, extensions already recorded, timestamps and normal next-round creation; route next-round creation through the race-safe helper.
4. Harden Dodo and PayGlocal single-application RPCs with active-matchup locking and explicit durable inactive/no-application outcomes; do not treat arbitrary database errors as refund authorization. Keep unique applications and immediate credit/debit atomicity. Fence lease ownership where the transition depends on it. Review sorted locking for basket/multi-matchup application to prevent lock inversions.
5. Replace `tugg_stats`, `tugg_countries`, `tugg_day_facts`, `tugg_day_matchups` row counts with individual unit sums. Keep revenue cents distinct. Weekly notice facts already count units: retain its correct result and add a regression contract. `p_live=false` retains the existing all-environment/non-live view, not a silent switch to sandbox-only; owner environment reports remain separated.
6. Make reconciliation SQL include approved-but-incomplete paid creation and durable due-refund work, with bounded age backoff. Expire unpaid unknown orders only; paid/incomplete obligations must not silently age out. Known refund IDs get status reads; ambiguous claims never authorize another POST. Then remove the temporary overlapping application-side Dodo eligibility query only after parity tests pass.
7. PayGlocal recovery states require a forward extension of its currently restrictive status CHECK (pending/paid/failed/expired). Preserve old values and the terminal-unpaid guard; allow review/refunded without allowing failed/expired → paid through a review detour.
8. Preserve all return shapes or use distinctly named compatible RPCs; preserve `SECURITY DEFINER`, `SET search_path=public`, explicit service-only grants and public read-only grants. No wider RLS policy or public access to orders/snapshots.

**Lock-order gate:** write the order/side/matchup/round lock-order table before implementation. Record/close/ensure and both provider applications must pass actual concurrent tests, including settlement while basket lines are applied. A unique index alone is not a concurrency test.

### Step C — Proposed 0032: historical live-result repair with private audit snapshot

Separate authorization from hardening; make the repair one transaction and idempotent by a fixed repair-version key.
Proposed managed tag: `0032_historical_live_result_repair`; no file or historical data is changed in this planning phase.

1. Re-run aggregate preflight and compare the approved fingerprint: currently one differing closed round, one differing side in each permanent field; no order/application mismatches. Abort on invalid cents/environments, missing sides, unexplained winner discrepancies or scope expansion pending owner review.
2. Obtain a controlled write fence for settlement/payment SQL and a short lock timeout. Drain in-flight operations; preserve webhooks for retry. This is a later operator action, not a setting change now.
3. Create private `integrity_repair_runs`, `integrity_round_snapshots`, `integrity_side_snapshots` with explicit service-role grants, RLS and no public policies. Store repair key, pre/post counts, prior function definitions and only affected round/side aggregate fields—no customer email, names, payment IDs or raw provider payloads. Snapshot both sides of affected matchups because a changed winner can alter either streak.
4. Insert immutable pre-repair rows before any update; verify snapshot counts/checksums. A completed repair version skips data rewriting on replay.
5. Compute expected closed results from live pulls; repair only approved differing aggregate/winner/note fields. Keep round IDs, dates, durations, existing extension history, matchup/sides and all payment/pull/application rows. A test-only round becomes empty with no winner; do not delete it. Extension provenance is not recoverable merely from final totals, so do not invent historical timing repairs.
6. Recompute side live all-time cents including open rounds, wins from corrected nonempty closed results, and current/best streaks across the affected matchup's **entire ordered history**. Empty rounds are omitted from streak transitions; losses reset, wins increment. Use deterministic historical ordering `(coalesce(closed_at, ends_at), ends_at, starts_at, id)`; test equal-time cases against the existing history contract.
7. Verify the live $5 order/pull and its valid winner remain unchanged; the sandbox paid order and its pull remain intact. Only polluted permanent results change. Expected current changed-value scope: one round and one side; snapshot scope can include unchanged counterpart sides.
8. Persist post-image/fingerprint, assert invariants, mark repair complete, commit. Any assertion/error rolls back snapshots and repair together. Refresh/version result/share caches through existing score-derived keys; old test-only winner links must not claim a real champion.

### Rollback and recovery

- Prefer a **forward corrective migration**, retaining the environment hardening. Restoring unsafe old functions would reintroduce the defect.
- Before an approved deployment, obtain and verify a fresh database export/backup through the owner UI and protect the audit snapshots. Never export customer data to chat.
- Conditional snapshot restore is allowed only during a write fence and only where current fields still equal the repair's saved post-image. Abort if later live activity occurred; recompute from the ledger instead of overwriting new money/streaks with old values.
- Full daily-backup restore is a last-resort owner action: it rolls back schema and data in place, loses post-snapshot orders/changes, causes downtime and excludes storage files. It is not PITR or a safe partial rollback. Reconcile provider truth before any recovery of monetary records.

## 4. SQL review artifact — unexecuted design contracts

There is **no supported agent-side repository-only managed-migration authoring operation**: the migration tool applies immediately; direct managed-folder writes are blocked. Git synchronization itself does not apply migration files, but that does not authorize this agent to fabricate managed history. An owner can retain the SQL review artifact outside managed history through their external repository; eventual managed registration/application remains separately authorized. The following excerpts are review contracts, **not a complete runnable migration**, and were not executed.

```sql
-- Proposed race-safe helper; verify lock ordering against every caller in isolated DB tests.
CREATE OR REPLACE FUNCTION public.ensure_open_round(p_matchup uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid uuid; len text;
BEGIN
  LOOP
    SELECT id INTO rid FROM rounds
      WHERE matchup_id=p_matchup AND status='open' FOR UPDATE;
    IF rid IS NOT NULL THEN RETURN rid; END IF;
    len := matchup_round_length(p_matchup);
    INSERT INTO rounds(matchup_id, ends_at, round_length)
      VALUES(p_matchup, round_end_after(len, now()), len)
      ON CONFLICT (matchup_id) WHERE status='open' DO NOTHING
      RETURNING id INTO rid;
    IF rid IS NOT NULL THEN RETURN rid; END IF;
    -- Re-select with a fresh statement snapshot after a conflicting insert.
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.ensure_open_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_open_round(uuid) TO service_role;

-- Shared settlement/repair truth, to replace reliance on stored mixed totals.
SELECT coalesce(sum(p.amount_cents) FILTER(WHERE s.position=0),0) AS a_cents,
       coalesce(sum(p.amount_cents) FILTER(WHERE s.position=1),0) AS b_cents,
       max(p.created_at) FILTER(WHERE s.position=0) AS last_a,
       max(p.created_at) FILTER(WHERE s.position=1) AS last_b
FROM public.pulls p JOIN public.sides s ON s.id=p.side_id
WHERE p.round_id = :round_id AND p.environment='live';
-- winner: NULL if both zero; larger total; else A when last_a<=last_b, otherwise B.
-- Units: coalesce(sum(amount_cents / 100),0); cents: coalesce(sum(amount_cents),0).
-- Preserve UTC-day filters, public matchup filters, limits and grants in each RPC.

-- Private snapshot shape: create/grant/RLS ordering is required.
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
-- No anon/authenticated grants or policies.
-- Round/side snapshot tables use (repair_key, entity_id) primary keys,
-- before/after aggregate JSON plus fingerprints, with the same service-only access.
-- Save immutable before-images before repair; completed repair_key prevents replay.
```

### Post-migration invariant queries/contracts

These are SELECT-only designs. Production checks must report counts, not row identities.

```sql
SELECT count(*) AS duplicate_open_groups FROM (
  SELECT matchup_id FROM public.rounds WHERE status='open'
  GROUP BY matchup_id HAVING count(*)>1
) x;

SELECT count(*) AS non_whole_dollar_pulls
FROM public.pulls WHERE amount_cents<=0 OR amount_cents%100<>0;

SELECT coalesce(sum(amount_cents),0) AS live_cents,
       coalesce(sum(amount_cents/100),0) AS live_units
FROM public.pulls WHERE environment='live';

SELECT count(*) AS permanent_money_differences FROM public.sides s
WHERE s.all_time_cents <> coalesce((
  SELECT sum(p.amount_cents) FROM public.pulls p
  WHERE p.side_id=s.id AND p.environment='live'
),0);
```

Also repeat the verified winner/streak recomputation CTE, order/application/pull consistency counts, paid creation missing-setup counts, private-table/function grants, snapshot completeness and unrelated-record fingerprints. All discrepancy counts must be zero. With today's ledger, live units are five and sandbox units 25; re-read after any later legitimate activity rather than hardcoding production totals forever.

## 5. Test and operator sequence

### Code tests (mocked; no real activity)

- Both providers: fixed/custom supported boundaries, USD/environment/reference/cart binding, partial/missing persistence, signed/tampered/expired callbacks, success/failure replay, late paid review replay for **all three purchase kinds**, disputes and unavailable moderation.
- Refunds: one POST across replay/concurrency/lease expiry, crash before/after claim, lost response, failed/pending/submitted/succeeded, empty/wrong ID, wrong payment/currency/amount, GET failure, full/partial notice and copy, no second POST after uncertain outcome. Test Dodo stable header and PayGlocal stable merchant reference without assuming provider guarantees.
- Creation: sides insertion failure before checkout, missing sides after payment, round failure before/after activation, active retry, feature-date stability, scheduler race, older paid eligibility, stale lease cannot publish/refund, refund blocks activation.
- Stats/facts: five units for a $5 bundle, 25 for $25, same cents, public/live-only versus non-live view, country/weekly/day consistency; every unavailable read fails rather than manufacturing zeros. Zero remains a legitimate value.
- Status: active alone is insufficient; held orders cannot look failed/fulfilled; pending refunds keep checking; failed/unknown remain actionable; exact copy and notice dedupe; email failures cannot change fulfilment.

### Database/concurrency tests (future, isolated database only)

Build deterministic fixtures in a separately owned disposable database, never this project's managed PG connection. Test harness must refuse production hosts/names. Do not run existing SQL/Python scripts blindly.

- 10/20 simultaneous Dodo and PayGlocal deliveries: one application, exact units/cents, zero wallet carryover.
- Concurrent first creation/settlement/last-minute lead changes; one open round, bounded extensions, no deadlock, no pull inserted into a closed round after lock acquisition.
- Mixed live/sandbox pulls in the final hour: sandbox changes no stored live aggregates, winner, tie clock, puller count, extension or side record. A sandbox-only round closes empty.
- Tie reached first, equal final timestamps, wins/losses separated by empty rounds; exact current/best streaks.
- Basket line retirement and failure midway: no partial unintended application, exact due refund, one claim.
- Migration applied twice, crash before snapshot/after snapshot/mid-repair, scope mismatch, lock timeout, invalid historical data and unauthorized snapshot reads. Unrelated live orders/pulls/results and all IDs stay byte-equivalent.
- Measure transaction waits/throughput and investigate deadlocks before approving the production window.

### Operator gates

1. Review this plan; approve code/isolated testing separately. Clean the 44 introduced formatting complaints without hiding them; retain documented baseline lint debt.
2. Confirm provider-account approval, webhook endpoint/environment/subscriptions/retry policy, Dodo refund-key semantics/retention and PayGlocal final-refund evidence. Presence of configured keys is insufficient.
3. Verify newest backup timestamp/export and a restore rehearsal in an owned isolated destination; storage backed up separately. No backup inventory/restore proof was available here.
4. Re-run anonymized preflight, approve exact repair scope, write-fence/drain plan and rollback owner. Then explicitly authorize 0031 and 0032 through the supported migration tool.
5. Verify postflight and owner access/monitoring; explicitly authorize publication only after database/code compatibility. No automatic publication with migration approval.
6. Separately authorize provider sandbox/inbox/device acceptance tests; do not conflate unit fixtures with real payments or emails. Keep PayGlocal/basket/live engagement dormant until their own gates pass.

## 6. Production and marketing readiness gaps

| Area | Evidence/status | Gate |
|---|---|---|
| Payment readiness | Two applied paid orders consistent; only one is live. No production refund/dispute/creation/basket coverage. | All P0 paths verified in isolated DB, then separately authorized provider tests. No unexplained paid-but-unapplied orders. |
| Auth/privacy/security | Anonymous owner endpoint denied, owner role present, relevant RLS/grants confirmed. Deep scan missing; dependency scan stale. | Owner success and non-owner denial, hosted auth policy verification, current dependency/deep scan and no unresolved high-impact findings. Do not declare secure from the empty listed scans. |
| Monitoring/jobs | Schedules active and generator/quiet recap runs observed; payment/refund/owner-summary execution history not available. | Safe heartbeat and aged-order/review alerts; owner acknowledges an alert in an approved test. No inference of failure from quiet zero-event logs. |
| Email | Direct Resend and sender configuration present; domain tool inconsistently reports domain not found alongside legacy auth-setup complete. Public DNS lookup failed. | Resend domain/SPF/DKIM/DMARC, suppression, delivery and inbox rendering independently verified. No claim that transactional email is disabled solely because managed-domain lookup failed. |
| Backups/restore | Inventory unavailable. Docs: daily database snapshots, roughly 14 days, no PITR, no storage coverage. | Owner-provided fresh timestamp and tested isolated restoration; protect current export before any irreversible restore. |
| Legal/support | Shared prices, entertainment/no payouts, MoR descriptor and support policy in source; legal URLs return 200. Refund promises need parity with manual-review outcomes. | Visible processor/support/refund states accurate; operator can resolve an uncertain refund without retrying it blindly. Legal/merchant classification approval is not independently verified. |
| SEO/performance | Public pages/robots/sitemap work; live metadata/copy drift confirmed. Single GETs around 0.1–3.1s and homepage ~177KB are observations, not CWV. | Publish approved accurate source; validate canonical/OG/feed/llms metadata and indexing. p75 field targets LCP≤2.5s, INP≤200ms, CLS≤0.1, or explicitly label lab-only evidence when traffic is insufficient. Search Console access remains unavailable. |
| Mobile/accessibility | Source phone Sheet, accessible custom errors and reduced motion; earlier 390px/1280px checks passed on two pages only. | Physical iOS/Android checkout/native share, keyboard/screen-reader errors/focus, all critical entry/status views and image loading verified after authorization. |
| Analytics | Dec 4–11 inclusive: **54 visits, 62 pageviews, 1.15 pageviews/visit**; 50 direct/unattributed, three referral, one search, zero measured social/ads/AI. Desktop 36/mobile 18. Range includes a partial Dec 11 and differs from the earlier rolling-seven-day snapshot. | Tagged manual links and reliable server-confirmed completion/refund events; do not infer visitors/customer identity, bots or conversion journeys from page/channel counts. |
| Customer demand | Dec 4 owner-confirmed baseline: no genuine paying customers excluding tests. One live paid order now does not identify an unrelated customer. | Owner confirms genuine customer evidence separately; validate willingness to pay and refund/fee economics before ads. |

### Marketing sequence after payment gates

Position Tugg as **paid rivalry entertainment**, not an objective vote or survey; every dollar shifts a side, no prizes/payouts. Free-poll alternatives mean willingness to pay cannot be assumed. Preserve the invitation-style empty state and explicit $5 minimum/custom bounds/MoR disclosures; no fabricated popularity, free-pull work or new offers.

1. Owner manually invites ten relevant fans to one existing rivalry with tagged links and asks what makes spending worthwhile; review hesitation and true purchases, not sessions alone.
2. Use existing personal receipt/live share cards and public rivalry links; verify native phone handoff and correct live-only results before encouraging sharing.
3. Seek community/creator permission before posting; prior basketball/Product Hunt research is dated and not blanket permission. No automatic posting or campaign creation.
4. Establish Search Console/indexing evidence and improve existing pages before speculative content volume.
5. Recommended paid-acquisition gate: at least three owner-confirmed unrelated customers from tagged outreach, no unresolved integrity issues, verified refunds/support and positive contribution after actual provider fees/taxes. This is a proposed experimental threshold, not a new business rule or an assumed customer count. Budget and target geography remain owner decisions.

## 7. Objective go/no-go summary

- **Dodo scaling: NO-GO now.** Go only after source/live alignment, zero permanent live-derived discrepancies, all application/refund invariants, owner monitoring/support, backup evidence, isolated concurrency and separately authorized provider/device acceptance.
- **PayGlocal: NO-GO now.** Incomplete configuration plus confirmed recovery/runtime gaps; remain dormant until independent parity and provider approval.
- **Basket/live engagement: remain OFF.** Each requires separate acceptance/authorization; neither is needed for the core Dodo launch.
- **Low-spend manual validation: conditional go after core money gates**, not a substitute for them. Ads/campaigns/publication are not authorized by this plan.
- **Unknowns are gates, not findings of failure:** provider dashboards/refund guarantees, deployed secret revision, actual owner successful login, email DNS/delivery, backup inventory/PITR configuration beyond documented offering, restore rehearsal, field CWV, real-device sharing/accessibility and genuine customer identity.
