# Audit remediation — local-only verification

No deployment, production configuration change, migration application or customer-data operation is authorized by this task.

## Changes

- A verified single-side Dodo payment whose atomic application fails with `Matchup not active` is durably held for review under the current lease before claiming one full refund. Requested, pending, failed and uncertain refunds never cause another automatic POST. Verified refund success finalizes the unapplied order; late success on an expired/failed order is held for manual review, not fulfilled.
- Approved paid creations ensure their round before publication. Active approved retries finish missing round setup and preserve featuring dates. Missing sides are held for manual review; new side-insert failures stop before checkout. A bounded, environment-filtered recovery read supplements the legacy reconciliation RPC and retains the completion marker.
- Confirmation copy distinguishes provider-pending, succeeded and review-required refunds. Closing checkout does not prove no charge occurred. Pending refunds continue checking.
- Public stats, country counts and daily recap facts calculate individual $1 units from the aggregate cents already returned by SQL; revenue cents remain unchanged. The existing SQL RPC count fields themselves are not changed.
- Failed aggregate/history/archive reads fail visibly instead of returning fabricated empty or zero facts. Failed daily-facts collection marks the recap run failed; it writes/pings no recap.
- Basket input preserves malformed values, reports an accessible error and disables checkout. Bounds remain $5–$500; single-side custom bounds remain $5–$1,000.
- Deterministic image fixtures live under `src/test/fixtures/side-images`, with no temporary-directory dependency.
- Hall of Fame says latest 60; the recap archive says latest 90; cadence is explicitly owner-set; statistics no longer claim realtime subscriptions. Reduced-motion receipt scrolling and rope movement are respected.
- The server entry caches only a resolved module value. Tests cover reuse and recovery after import failure. This is not evidence that the old cache caused historical 1016 errors.

## Database gate — not fixed by this task

Live-only settlement, tie-breaking, extensions and permanent wins/streaks require forward-only SQL changes. The available migration tool both applies SQL immediately and creates the managed migration file; it does not offer a create-without-applying operation. The platform rejected creating a migration file directly. No migration was created or applied, and no alternate write path was attempted.

A separately authorized migration must make `record_pull` sandbox writes incapable of changing permanent round/side records or invoking live settlement, and make `close_round` calculate money and tie timestamps from live pulls only. Historical polluted winners/streaks require an independently approved repair plan; do not silently rewrite them. SQL RPC count definitions should also be brought into line with the corrected application counts.

The existing unique open-round index prevents duplicate committed rounds. Concurrent first-round setup can still require a retry under the legacy `ensure_open_round`; changing that SQL also belongs behind the migration gate.

## Verification boundaries

Only mocked/unit tests and safe local checks are permitted. Do not run SQL files, concurrency scripts, `email-database-check.ts`, real checkout/refund/email requests, or scheduled jobs. Provider delivery, database-level concurrency, owner review and physical-device behavior remain unverified.

## Actual verification results

- `env -u LIVE_MODERATION bunx vitest run --maxWorkers=2`: **827 passed, 1 skipped**, all 72 files passed on the final run. Earlier runs exposed outdated assertions and mock setup errors, which were corrected before this final result.
- `bunx eslint src/lib/read-result.ts src/server.ts`: passed.
- `bunx prettier --check src/lib/read-result.ts src/server.ts src/test/audit-counts.test.ts src/test/audit-status-copy.test.tsx src/test/audit-payment-recovery.test.ts src/test/audit-data-reads.test.ts src/test/server-entry.test.ts src/test/matchup-preparation.test.ts`: passed. The two audit test files edited afterward were formatted again with `bunx prettier --write` before the final suite.
- Changed application source was linted with `bunx eslint <changed application TS/TSX paths> src/lib/read-result.ts --format json`: **603 errors, 2 warnings**. The same tracked files at HEAD had **559 errors, 2 warnings**. Explicit-any errors stayed at 51; formatting complaints increased from 508 to 552. Broad reformatting was not performed. This is not a clean repository lint result.
- `bun run lint`: cancelled after more than two minutes; no complete result claimed.
- `git diff --check`: passed after removing one trailing space.
- `python3 /tmp/browser/audit-remediation/check_public_pages.py`: `/hall-of-fame` and `/stats` returned 200 at 390×844 and 1280×1800, with no horizontal overflow or page errors. Every non-GET/HEAD request was blocked; none occurred. Screenshots were inspected.
- Automatic preview build/typecheck logs reported `build OK`. No manual build/typecheck was run because this environment runs them automatically.

## Changed-file map

- Payment recovery/status: `src/lib/payments/fulfillment.server.ts`, `dodo-reconcile.server.ts`, `confirmation.ts`, `creation-status.ts`, `receipt.server.ts`, `catalog.ts`; `src/lib/immediate-payments.functions.ts`; `CreationStatus.tsx` and `PaymentReceipt.tsx`.
- Facts/counts/availability: `src/lib/read-result.ts`, `tugg.functions.ts`, `jobs.server.ts`, `recap.functions.ts`.
- Input/discovery/motion: `src/lib/payments/basket.ts`; `BasketPullPanel.tsx`, `RecapView.tsx`, `Rope.tsx`; `src/routes/hall-of-fame.tsx`, `stats.tsx`; `public/llms.txt`; `src/server.ts`.
- Added six focused test files: `audit-payment-recovery`, `audit-counts`, `audit-status-copy`, `audit-data-reads`, `matchup-preparation`, `server-entry`. Updated eight affected existing test files and added four deterministic image fixtures under `src/test/fixtures/side-images`.
- Documentation: this file and `roadmap.md`. No dependency, secret, generated client, migration or configuration files changed.