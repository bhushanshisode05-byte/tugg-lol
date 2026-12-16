# Dodo-only payment operations runbook

Status: prepared locally on 2026-12-16. This runbook does not authorize a deployment, migration, refund, email, job or setting change.

## Launch boundary

- Dodo Payments is the only launch payment provider and merchant of record.
- PayGlocal is dormant historical code/schema and is out of launch scope. Do not set `PAYMENT_PROVIDER=payglocal`, add/configure its credentials, enable CodeDrop, or send it checkout/callback/reconciliation traffic.
- Do not remove PayGlocal historical code/schema in this phase.
- Launch uses immediate Dodo purchases only. Wallets, stored balances, credits, payouts, managed Stripe/Paddle and legacy Stripe webhooks remain disabled.
- The pull basket and live engagement email remain off unless separately approved. Core launch products are fixed/custom single-side pulls and $9/$29 matchup creation.

## Source of truth

The browser, checkout return URL, overlay callback and webhook body never prove payment. Fulfilment requires a server read of the Dodo payment bound to the stored order, environment, checkout ID, USD amount, product/cart and metadata. Only stored order state drives buyer status and owner review.

Refund states mean:

| Stored state | Meaning | Permitted automatic action |
| --- | --- | --- |
| `requesting` | A durable request claim exists; provider acceptance is not proved | Read a known refund ID if available; never repeat the POST blindly |
| `pending` | Dodo reports the refund pending | GET the same refund later |
| `needs_review` | Dodo reports `review`, the response/read is unknown, or verification failed | Owner review; no automatic second POST |
| `failed` | Dodo reports failure for the bound refund | Owner review; do not describe it as pending or refunded |
| `succeeded` | The bound Dodo refund ID, payment ID, USD amount and expected full/partial amount are verified | Mark the relevant full/partial refund complete |

A Dodo POST response of `succeeded` is still read back before completion is stored. Dodo's documented `review` state is stored as `needs_review`; its refund reference is retained. An unknown response is never converted to success or failure.

## Read-only owner review

1. Sign in at `/auth` with the configured owner identity, then open `/admin`.
2. In **Dodo payments**, find the internal order reference and inspect environment, kind, status, `provider_status`, `review_reason`, `review_allowed`, paid/created timestamps, expected cents, basket refund cents, payment reference, refund reference, refund state and reconciliation result.
3. Confirm that the row's environment matches the intended Dodo dashboard mode. Never use a sandbox reference in live mode or vice versa.
4. Use the private Dodo dashboard to compare payment ID, refund ID, payment status, refund status, amount and currency. Do not paste buyer email, card details, full provider payloads or secrets into chat, events or public support.
5. Record the resolution through the provider's own evidence and the existing private event/order states. The owner page is intentionally read-only: there is no force-fulfil, force-publish, moderation override or refund-retry button.

## Held-order procedures

### `late_payment`

A success arrived after the local order had failed/expired, or replay attempted to escape that hold.

- Do not apply pulls, activate a matchup, change featuring dates or change the row back to paid.
- Establish in Dodo whether the bound payment actually succeeded and whether any refund already exists.
- If money was captured after Tugg expired the order, the safe launch resolution is a full refund after proving no earlier/ambiguous refund exists. If any refund outcome is uncertain, stop and escalate to Dodo support rather than creating another refund.
- Never resolve by editing the database or manually publishing a creation.

### `matchup_inactive`

A verified pull could not be applied because the matchup stopped accepting pulls.

- Confirm no application/pull exists for the order before treating it as unapplied.
- Follow the retained refund reference with Dodo's GET refund detail flow. `requesting`, `pending` and `review` are not completion.
- Only a matching successful full USD refund resolves the order as refunded. A basket keeps its paid/applied receipt while its exact partial refund is reconciled.
- Do not submit a second refund after a timeout, missing response, uncertain GET or mismatched reference.

### `creation_sides_incomplete`

A paid creation lacks exactly one side at each position.

- Keep it unpublished and held. Do not invent missing buyer content or activate it.
- Recover setup only through the approved idempotent creation path when both stored sides already exist and match the submission.
- If stored content cannot be proven complete, use the same evidence-first full-refund procedure; never force approval or publication.

### `owner_review` / basket integrity reasons

- Keep the order held. Do not apply, publish or refund automatically.
- Re-read provider and stored facts. A metadata, amount, cart, environment, side or allocation mismatch is an integrity incident, not a retryable checkout.
- Escalate unexplained mismatches before any money action.

### Moderation unavailable

This is not rejection. The paid matchup stays unpublished and unrefunded while bounded retries continue. After sustained failure, the owner alert means “review the outage”; it is not permission to reject or bypass moderation. A genuine rejection follows the existing once-only full-refund path.

## Refund notices

- Pull refund updates use independent state-keyed notice events; a purchase-receipt claim does not consume them.
- A failed notice send does not roll back payment/refund state. The existing notice claim permits at most three attempts for the same event and then requires owner review; it is not an unlimited retry queue.
- `pending`/`requesting` wording says pending/checking, `needs_review` says review is required, and only `succeeded` says refunded.
- Email suppression, missing buyer email, paused email or exhausted attempts must be handled as a support/operations issue, never by changing payment state.

## Scheduled reconciliation

The existing authenticated five-minute payment job dispatches to Dodo when Dodo is selected. It must:

- expire only genuinely unpaid pending orders;
- retain paid/incomplete obligations beyond the unpaid 24-hour expiry window;
- retry approved creation setup and unavailable moderation with bounded age backoff;
- read known pending/review refund IDs without another POST;
- leave late-payment and arbitrary review holds for the owner;
- avoid provider construction/API calls for an empty batch.

An empty batch intentionally has no provider activity. Scheduler presence alone does not prove a run succeeded; launch acceptance requires an observed authorized test run and an owner-visible aged-review alert.

## Incident stop conditions

Stop launch or new checkout promotion if any of these occurs:

- paid but unexplained/unapplied order;
- duplicate application, duplicate refund or mismatched payment/refund identity;
- non-USD or wrong-amount fulfilment/refund;
- sandbox activity changing a live/public permanent result;
- failed/expired order becoming paid without a durable late-payment hold;
- unavailable moderation causing rejection/refund/publication;
- uncertain refund being submitted again automatically;
- webhook authentication/environment failure or unexplained reconciliation errors.

Use the existing owner-approved pause control for new pulls if an active incident requires it. That operational change requires separate authorization; nothing was paused or changed while preparing this runbook.
