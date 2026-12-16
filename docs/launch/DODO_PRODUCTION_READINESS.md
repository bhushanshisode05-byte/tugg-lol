# Dodo-only production and marketing readiness checklist

Prepared locally on 2026-12-16. **Current decision: NO-GO for production launch and paid scaling.** This checklist is evidence and gates, not authorization to publish, migrate, configure, charge, refund, email or run jobs.

## Evidence available in this phase

- Step A application work is local and uses mocked/unit tests only. It covers Dodo late/review replay holds, inactive-pull recovery, creation setup, refund identity/amount/currency reads, Dodo `review`, once-only ambiguous claims, lease-loss fixtures, independent refund notices, owner review fields and partial-refund polling.
- Dodo public API documentation confirms `GET /refunds/{refund_id}`, refund states `succeeded`, `failed`, `pending` and `review`, and response payment/refund identity plus amount/currency. It also documents `currency` for partial item amounts.
- Dodo refund POST idempotency guarantees/retention are **not established** by the presence of `Idempotency-Key: refund-${orderId}`. Durable once-only claims and no blind retry remain mandatory.
- No production/provider request, payment, refund, webhook, email, job, migration, SQL/concurrency script, secret/settings change, deployment or publish was performed for this phase.
- The two SQL files beside this checklist are unexecuted review artifacts, not registered managed migrations and not production approval.

## Precise go-live gates

Every box must have dated evidence. “Configured” or “code exists” is not acceptance.

### 1. Application correctness

- [ ] Full safe unit suite passes after the final diff, with the one explicitly opt-in live moderation test either skipped and named or separately authorized and run.
- [ ] Focused Dodo tests pass for fixed/custom pulls, creation, late success replay for every order kind, inactive pulls, partial/full refunds, Dodo `review`, unknown reads, wrong payment/refund ID, wrong amount/currency, lost response, stale lease and notice failure.
- [ ] A paid creation displays live only when stored state proves paid + approved + `creation_complete` + public matchup; active alone is insufficient.
- [ ] Pending partial-refund polling leaves the applied receipt visible; failed reads never become success/failure facts.
- [ ] Owner review remains read-only and exposes the internal order/payment/refund references and reasons without buyer email, processing keys or public private data.
- [ ] Build/diff checks pass; no unrelated generated route or provider changes are accidentally shipped.

### 2. Database hardening — separate authorization required

- [ ] Finalize `0031_money_integrity_hardening.review.sql` into a managed migration only after review. Its noted fenced-application work is a blocker, not an optional comment.
- [ ] Apply it in a separately owned disposable database and run deterministic migration, rollback and concurrency tests there. Production SQL/scripts remain prohibited until separately authorized.
- [ ] Prove 10/20 concurrent Dodo deliveries produce exactly one application, exact cents/pull units and no wallet/credit entry.
- [ ] Prove simultaneous first-round creation, last-minute pulls and close produce one open round, no deadlock, no pull applied after a close lock and bounded extensions.
- [ ] Prove sandbox pulls cannot create/close/extend a permanent round or alter live totals, winner, tie timestamps, puller counts, all-time money, wins or streaks.
- [ ] Prove empty rounds have no winner and do not reset streaks; ties use live money and earlier final live pull (`last_a <= last_b` favors A).
- [ ] Prove public/owner count RPCs sum `amount_cents / 100` units while money stays in cents; unavailable reads never become zero.
- [ ] Prove paid/incomplete creations and known pending refunds remain reconciliation-eligible after 24 hours; only unpaid pending orders expire.
- [ ] Complete transaction-level processing-key fencing for Dodo single/basket application and dependent transitions. The current application checks are not proof of database concurrency safety.
- [ ] Verify function signatures, `SECURITY DEFINER`, `SET search_path=public`, service-only writes/grants and unchanged public read shapes. No broader RLS or raw order/pull access.

### 3. Historical repair — separate authorization and migration required

- [ ] Re-run aggregate/anonymized production preflight immediately before approval. Do not rely forever on the earlier one-round/one-side fingerprint.
- [ ] Owner approves the exact affected round/side scope, repair key, write fence, drain window, lock timeout and rollback owner.
- [ ] Obtain a fresh verified backup/export and complete an isolated restore rehearsal; storage backup is separate. No PITR is assumed.
- [ ] Finalize and apply `0032_historical_live_result_repair.review.sql` through the supported migration tool only after that approval.
- [ ] Private before/after snapshots contain aggregates only—no buyer email/name/payment payload—and completed repair key makes replay a no-op.
- [ ] Postflight shows zero live-derived permanent money/winner/streak discrepancies, zero duplicate open rounds, zero invalid pull amounts and zero order/application mismatches.
- [ ] Existing legitimate live/sandbox orders and pulls remain intact; only approved false permanent results change. Share/result URLs derive fresh scores and no test-only winner is presented as a real champion.

### 4. Dodo account, catalog and checkout acceptance — separately authorized

- [ ] Dodo approves the merchant/product classification for paid digital rivalry entertainment, no prizes/payouts, USD collection and intended launch geography.
- [ ] Live Dodo API key, webhook secret and product IDs exist only in their intended environment; test/live values differ and no opposite-environment fallback occurs.
- [ ] Fixed products validate as one-time, tax-inclusive USD $5/$10/$25 and $9/$29; custom pull is tax-inclusive PWYW USD with $5 minimum and server-enforced $5–$1,000 whole dollars.
- [ ] Purchasing-power parity, Adaptive Currency, discounts and currency selection are off; statement descriptor/support disclosures match checkout and legal pages.
- [ ] Authorized sandbox end-to-end tests cover successful, declined, abandoned and delayed checkout; fixed/custom amounts; both creation tiers; approved/rejected/unavailable moderation; inactive pull; full/partial refund; Dodo `review`; dispute; replay and reconciliation.
- [ ] Dodo's written refund idempotency semantics and retention are confirmed, or the no-automatic-retry/manual-review control remains a permanent launch requirement.
- [ ] Live acceptance uses an owner-authorized low-value transaction/refund only after sandbox and database gates pass. No live charge is implied by this checklist.

### 5. Webhooks, schedules and monitoring

- [ ] The published webhook URL/environment is reachable by Dodo and subscribed to payment success/failure, refund success/failure and all currently handled dispute events.
- [ ] Real signed delivery passes raw-body HMAC/ID/timestamp verification; tampered, expired and wrong-environment deliveries fail; retries dedupe durably.
- [ ] The authenticated five-minute schedule is observed running the new Dodo build; an empty run makes zero Dodo API calls and a nonempty test run reconciles correctly.
- [ ] Owner can see aged paid-but-unapplied/review orders and receives a test alert; alert delivery failure has a documented operational check.
- [ ] Monitoring distinguishes quiet batches from failures and records reconciliation errors without secrets, addresses or provider payloads.

### 6. Email, support and owner operations

- [ ] Resend sender domain SPF/DKIM/DMARC and suppression behavior are verified independently; test inbox rendering and delivery cover receipt, rejection, pending/refunded/review updates and owner alerts.
- [ ] Notice retry caps, `PAUSE_EMAILS`, environment separation and missing-email behavior are verified without changing fulfilment.
- [ ] Owner successfully signs in at `/auth`, opens `/admin`, sees review references and follows `DODO_OPERATIONS.md`; a non-owner and anonymous caller remain denied.
- [ ] Owner rehearses late payment, inactive pull, uncertain refund and moderation-outage procedures. No force-publish/fulfil or blind-refund action exists.
- [ ] Support at hello@tugg.lol can receive payment questions and meet the published two-business-day response commitment.

### 7. Security, privacy, backup and legal

- [ ] Current dependency and deep code-security scans complete with no unresolved high-impact finding; stale/empty historical scans are not treated as certification.
- [ ] Hosted auth password policy, owner identity/role, Turnstile hostname/secret and fail-closed server verification are exercised on the intended public host.
- [ ] Anonymous/public responses and feeds/cards contain no raw orders, pulls ledger identifiers, buyer contact, payment/session/refund IDs, processing keys or secrets.
- [ ] Privacy, Terms, Refund and Rules accurately describe Dodo merchant-of-record processing, whole-US-dollar pricing, entertainment only/no prizes or payouts, moderation and uncertain refund review.
- [ ] Backup timestamp/export and isolated restore evidence are current immediately before migration and again before publish.

### 8. Public UX, SEO and performance

- [ ] The exact reviewed code is published only by a separate explicit instruction after database compatibility and postflight pass.
- [ ] Production smoke tests cover home, matchup, create/status, receipt/refund states, admin denial/success, Rules/Privacy/Refund, robots, sitemap, feeds, llms.txt and share cards.
- [ ] 390px and 1280px checks pass, plus authorized physical iOS/Android checkout, native share, keyboard/focus/screen-reader and reduced-motion checks.
- [ ] Canonical/OG/feed/llms metadata matches live pricing, owner-set daily/weekly cadence and real confirmed-payment facts; no stale PayGlocal/Stripe launch copy.
- [ ] Measure field CWV when traffic permits: p75 LCP ≤ 2.5s, INP ≤ 200ms, CLS ≤ 0.1. Until then report lab results as lab-only.
- [ ] Search Console/indexing is verified; no fabricated traffic, customers, popularity or payout claims.

## Marketing/scaling gates

Manual outreach may begin only after the core money, owner-support and public-result gates above pass; it is not a workaround for them.

1. Use tagged personal invitations to one existing rivalry and ask what makes a paid pull worthwhile. Measure confirmed purchases/refunds and qualitative hesitation, not direct/visit counts as people.
2. Verify receipt/live share cards on real phones before encouraging sharing. Obtain community/creator permission before posting; no automatic social posting.
3. Establish Search Console evidence and improve existing rivalry pages before speculative content volume.
4. Before paid ads, obtain at least three owner-confirmed unrelated paying customers from tagged outreach, no unresolved integrity issue, verified refund/support operations and positive contribution after actual Dodo fees/tax treatment. This is the proposed experimental gate from the approved plan, not an assumed current customer count.
5. Keep the basket, live engagement email, PayGlocal and every other noncore provider/feature off unless separately accepted and authorized.

## Rollback/go-no-go rule

Any failed money, environment-separation, authorization or historical-repair invariant is **NO-GO**. Prefer a forward corrective migration and keep the safety hardening. Restore snapshots only under a write fence when current fields still match the saved post-image; otherwise recompute from the ledger. Never overwrite later legitimate activity with an old snapshot.
