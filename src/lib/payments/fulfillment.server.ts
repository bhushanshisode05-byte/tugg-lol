import { reconcileClaimedRefund } from "./refund-reconcile.server";
import { refundPending } from "./refund-state";
import { assertPaymentLease, ownedOrderUpdate, writeOwnedOrder, type PaymentLease } from "./lease.server";
import { verifiedRefund } from "./refund-state";
import { z } from "zod";
import { orderPriceMatches } from "./catalog";
import type { PaymentProvider, VerifiedPayment } from "./provider";
import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import { moderate } from "../server-utils.server";
import { processBasketEvent } from "./basket-fulfillment.server";
import { storeBuyerEmail } from "./buyer-email.server";
import { moderationNeedsOwner } from "./moderation-retry";

export const webhookPayload = z
  .object({
    type: z.string().min(1).max(100),
    data: z
      .object({
        payment_id: z.string().min(1).max(200),
        refund_id: z.string().max(200).optional(),
        amount: z.number().int().nonnegative().nullable().optional(),
        currency: z.string().nullable().optional(),
      })
      .passthrough(),
  })
  .passthrough();
type Event = z.infer<typeof webhookPayload>;
function checked(result: { error: { message: string } | null }) {
  if (result.error) throw new Error("Payment processing unavailable");
}
export async function processDodoEvent(event: Event, provider: PaymentProvider, verified?: VerifiedPayment) {
  if (
    !["payment.succeeded", "payment.failed", "refund.succeeded", "refund.failed"].includes(
      event.type,
    ) &&
    !event.type.startsWith("dispute.")
  )
    return;
  const payment = verified ?? await provider.payment(event.data.payment_id);
  if (payment.payment_id !== event.data.payment_id) throw new Error("Payment identity mismatch");
  const id = z.string().uuid().parse(payment.metadata["tugg_order_id"]);
  const key = crypto.randomUUID();
  const lease: PaymentLease = { table: "dodo_orders", id, key, environment: provider.environment };
  const lock = await db.rpc("claim_dodo_immediate_order", {
    p_order: id,
    p_payment: payment.payment_id,
    p_env: provider.environment,
    p_key: key,
  });
  checked(lock);
  if (!lock.data) throw new Error("Payment already processing; retry");
  try {
    const result = await db.from("dodo_orders").select("*").eq("id", id).single();
    checked(result);
    const order = result.data;
    // Private buyer email from the verified Dodo payment; best-effort and outside the fulfilment transaction.
    if (order && event.type === "payment.succeeded") await storeBuyerEmail(db, payment, order);
    if (order?.kind === "basket") {
      await assertPaymentLease(db, lease);
      await processBasketEvent(event, payment, order, provider, lease);
      return;
    }
    if (
      !order ||
      order.wallet_id ||
      order.environment !== provider.environment ||
      payment.metadata["tugg_environment"] !== provider.environment ||
      payment.currency !== "USD" ||
      payment.total_amount !== order.expected_cents ||
      (event.type !== "payment.failed" && (payment.product_cart.length !== 1 ||
      payment.product_cart[0]?.product_id !== order.product_id ||
      payment.product_cart[0]?.quantity !== 1)) ||
      !orderPriceMatches(order.kind, order.expected_cents, order.quantity) ||
      payment.checkout_session_id !== order.checkout_id ||
      (order.payment_id && order.payment_id !== payment.payment_id)
    )
      throw new Error("Payment does not match order");
    await assertPaymentLease(db, lease);
    // Review is a durable hold, not an intermediate step back to paid.
    if (event.type === "payment.succeeded" && (order.review_reason === "late_payment" || (order.status === "needs_review" && (!order.side_id || order.review_reason !== "matchup_inactive")))) return;
    if (["failed", "expired"].includes(order.status) && event.type === "payment.succeeded") {
      await writeOwnedOrder(db, lease, { status: "needs_review", review_reason: "late_payment", provider_status: "succeeded", paid_at: order.paid_at || new Date().toISOString() });
      checked(await db.from("events").insert({ kind: "dodo_late_payment_review", detail: { orderId: id, environment: provider.environment } }));
      return;
    }
    if (event.type.startsWith("dispute.")) {
      checked(
        await db
          .from("events")
          .insert({
            kind: "dodo_dispute",
            detail: { paymentId: payment.payment_id, type: event.type },
          }),
      );
      try { await (await import('../app-email.server')).sendOwnerAlert('dispute', id, provider.environment); } catch { /* dispute processing unchanged */ }
      return;
    }
    if (event.type === "payment.failed") {
      if (payment.status !== "failed" && payment.status !== "cancelled") throw new Error("Failure not confirmed");
      if (order.status === "pending") await writeOwnedOrder(db, lease, { status: "failed" });
      return;
    }
    if (event.type === "refund.failed" || event.type === "refund.succeeded") {
      if (!event.data.refund_id) throw new Error("Refund reference missing");
      if (order.refund_id && order.refund_id !== event.data.refund_id) throw new Error("Refund reference mismatch");
      if (order.refund_status === "succeeded" && event.type === "refund.failed") return;
      const refund = provider.refundStatus ? await provider.refundStatus(event.data.refund_id) : payment.refunds?.find((r) => r.refund_id === event.data.refund_id);
      if (refund && "payment_id" in refund && refund.payment_id !== payment.payment_id) throw new Error("Refund payment mismatch");
      if (!refund || refund.refund_id !== event.data.refund_id || refund.status !== (event.type === "refund.succeeded" ? "succeeded" : "failed"))
        throw new Error("Refund not verified");
      if (event.type === "refund.succeeded" && (refund.currency !== "USD" || refund.amount !== order.expected_cents)) throw new Error("Refund amount or currency mismatch");
      await writeOwnedOrder(db, lease, {
        refund_id: event.data.refund_id,
        refund_status: event.type === "refund.succeeded" ? "succeeded" : "failed",
        ...(order.side_id && order.review_reason === "matchup_inactive" ? { status: event.type === "refund.succeeded" ? "refunded" : "needs_review" } : {}),
      });
      if (event.type === "refund.succeeded")
        checked(await db.from("creators").update({ refunded: true }).eq("dodo_order_id", id));
      if (event.type === 'refund.failed') {
        try { await (await import('../app-email.server')).sendOwnerAlert('refund_review', id, provider.environment); } catch { /* refund outcome unchanged */ }
      }
      checked(
        await db
          .from("events")
          .insert({
            kind: event.type === "refund.failed" ? "refund_error" : "dodo_refund",
            detail: { orderId: id, refundId: event.data.refund_id },
          }),
      );
      return;
    }
    if (event.type !== "payment.succeeded") return;
    if (payment.status !== "succeeded") throw new Error("Payment not confirmed");
    if (order.refund_status && (refundPending(order.refund_status) || order.refund_status === "needs_review")) {
      await reconcileClaimedRefund(lease, provider, payment.payment_id, order.expected_cents, order.refund_id, Boolean(order.side_id && order.review_reason === "matchup_inactive"));
      return;
    }
    if (order.side_id) {
      // Never apply a held/refunded order. A durable refund claim is not retried.
      if (order.status === "needs_review" || order.status === "refunded") {
        if (order.review_reason === "matchup_inactive" && !order.refund_status)
          await requestRefundOnce(order, payment, provider, true, lease);
        return;
      }
      await assertPaymentLease(db, lease);
      const applied = await db.rpc("apply_dodo_bundle", {
          p_order: id,
          p_payment: payment.payment_id,
          p_country: payment.billing?.country || "",
          p_env: provider.environment,
          p_cents: payment.total_amount,
        });
      if (applied.error?.message === "Matchup not active") {
        // The SQL transaction rolled back: nothing was applied. Hold this verified charge
        // before claiming a full refund, so a crash cannot turn it into a fulfilled pull.
        const held = await ownedOrderUpdate(db, lease, { status: "needs_review", review_reason: "matchup_inactive", provider_status: "succeeded", paid_at: order.paid_at || new Date().toISOString() }).eq("status", "pending").select("id").maybeSingle();
        checked(held);
        if (!held.data) throw new Error("Payment recovery needs verification");
        await requestRefundOnce(order, payment, provider, true, lease);
      } else checked(applied);
      return;
    }
    if (!order.matchup_id) throw new Error("Matchup unavailable");
    await writeOwnedOrder(db, lease, { payment_id: payment.payment_id, status: "paid", paid_at: order.paid_at || new Date().toISOString(), provider_status: payment.status });
    checked(
      await db
        .from("creators")
        .update({ dodo_payment_id: payment.payment_id })
        .eq("dodo_order_id", id),
    );
    const match = await db
      .from("matchups")
      .select("id,title,description,status,sides(name,position)")
      .eq("id", order.matchup_id)
      .single();
    checked(match);
    const m = match.data;
    if (!m) throw new Error("Matchup unavailable");
    if (m.sides.length !== 2 || !m.sides.some(s => s.position === 0) || !m.sides.some(s => s.position === 1)) {
      await writeOwnedOrder(db, lease, { status: "needs_review", review_reason: "creation_sides_incomplete", reconcile_result: "creation_needs_review" });
      checked(await db.from("events").insert({ kind: "dodo_creation_review", detail: { orderId: id, reason: "creation_sides_incomplete" } }));
      return;
    }
    if (m.status === "active" || m.status === "retired") {
      if (order.review_allowed !== true || order.refund_status) throw new Error("Creation approval unavailable");
      if (m.status === "active") {
        await writeOwnedOrder(db, lease, { reconcile_result: "creation_setup_pending" });
        await assertPaymentLease(db, lease);
      checked(await db.rpc("ensure_open_round", { p_matchup: m.id }));
      }
      await writeOwnedOrder(db, lease, { reconcile_result: "creation_complete" });
      return;
    }
    let allowed = order.review_allowed;
    if (allowed === null) {
      checked(
        await db
          .from("matchups")
          .update({ status: "pending_review" })
          .eq("id", m.id)
          .eq("status", "pending_payment"),
      );
      const sides = [...m.sides].sort((a, b) => a.position - b.position);
      const text = `Title: ${m.title}\nSide A: ${sides[0]?.name}\nSide B: ${sides[1]?.name}\nDescription: ${m.description}`;
      const verdict = await moderate("matchup", text);
      await assertPaymentLease(db, lease);
      if (verdict.outcome === "unavailable") {
        // Not a verdict: stay unpublished, never refund or send a rejection; reconciliation retries moderation.
        await moderationUnavailable(order, provider.environment, lease);
        return;
      }
      allowed = verdict.outcome === "allowed";
      checked(
        await db
          .from("moderation_log")
          .insert({
            subject_type: "matchup",
            subject_id: id,
            content: text,
            verdict: allowed ? "allowed" : "rejected",
            reason: verdict.reason,
          }),
      );
      await writeOwnedOrder(db, lease, { review_allowed: allowed, review_reason: verdict.reason });
    }
    if (allowed) {
      await writeOwnedOrder(db, lease, { reconcile_result: "creation_setup_pending" });
      if (m.status === "rejected" || order.refund_status)
        throw new Error("Rejected matchup cannot activate");
      // Create the round before publication; retries use the unique open-round guard.
      await assertPaymentLease(db, lease);
      checked(await db.rpc("ensure_open_round", { p_matchup: m.id }));
      await assertPaymentLease(db, lease);
      checked(
        await db
          .from("matchups")
          .update({
            status: "active",
            featured_until:
              order.kind === "featured" ? new Date(Date.now() + 7 * 864e5).toISOString() : null,
          })
          .eq("id", m.id)
          .eq("status", "pending_review"),
      );
      // If the scheduler closed the pending round before activation, finish with a current open round.
      await assertPaymentLease(db, lease);
      checked(await db.rpc("ensure_open_round", { p_matchup: m.id }));
      await writeOwnedOrder(db, lease, { reconcile_result: "creation_complete" });
      return;
    }
    await assertPaymentLease(db, lease);
    checked(await db.from("matchups").update({ status: "rejected" }).eq("id", m.id));
    await requestRefundOnce(order, payment, provider, false, lease);
  } finally {
    checked(await db.from("dodo_orders").update({ processing_until: null, processing_key: null }).eq("id", id).eq("processing_key", key));
    // Email observes the committed outcome after the lease is released; it reads stored state and never affects fulfilment.
    try { await (await import("../app-email.server")).sendPurchaseNotices(id, provider.environment, "dodo"); } catch { /* payment outcome unchanged */ }
  }
}

/** Caller holds the order lease; a crash/uncertain POST leaves the claim for manual review, never a second POST. */
async function requestRefundOnce(order: { id: string }, payment: VerifiedPayment, provider: PaymentProvider, unapplied: boolean, lease: PaymentLease) {
  const id = order.id;
  let claimQuery = ownedOrderUpdate(db, lease, { refund_status: "requesting" }).is("refund_status", null);
  if (unapplied) claimQuery = claimQuery.eq("status", "needs_review").eq("review_reason", "matchup_inactive");
  const claim = await claimQuery.select("id").maybeSingle();
  checked(claim);
  if (!claim.data) return;
  try {
    const refund = await provider.refund(payment.payment_id, id);
    if (!refund.refundId) throw new Error("Unverified refund response");
    // Save every reference before any read. Dodo `review` and unknown states are holds, never a second POST.
    const reported = ["pending", "succeeded", "failed"].includes(refund.status) ? refund.status : "needs_review";
    await writeOwnedOrder(db, lease, { refund_id: refund.refundId, refund_status: reported === "succeeded" ? "pending" : reported });
    const status = reported === "succeeded" ? (await verifiedRefund(provider, refund.refundId, payment.payment_id, payment.total_amount)).status : reported;
    await writeOwnedOrder(db, lease, { refund_status: status, ...(unapplied ? { status: status === "succeeded" ? "refunded" : "needs_review" } : {}) });
    if (!unapplied && status === "succeeded") checked(await db.from("creators").update({ refunded: true }).eq("dodo_order_id", id));
    if (!["failed", "needs_review"].includes(status)) return;
  } catch {
    await writeOwnedOrder(db, lease, { refund_status: "needs_review" });
  }
  checked(await db.from("events").insert({ kind: "refund_error", detail: { orderId: id, reason: "Dodo refund outcome needs verification before retry" } }));
  try { await (await import("../app-email.server")).sendOwnerAlert("refund_review", id, provider.environment); } catch { /* durable event remains actionable */ }
}

type StoredOrder = { id: string; moderation_failures?: number | null; moderation_first_failed_at?: string | null; moderation_alerted_at?: string | null };
/** Counts an unavailable moderation attempt on a paid matchup and, after sustained failure, alerts the owner once. */
async function moderationUnavailable(order: StoredOrder, environment: string, lease: PaymentLease) {
  const failures = (order.moderation_failures ?? 0) + 1;
  const first = order.moderation_first_failed_at ?? new Date().toISOString();
  await writeOwnedOrder(db, lease, { moderation_failures: failures, moderation_first_failed_at: first });
  checked(await db.from("events").insert({ kind: "moderation_unavailable", detail: { orderId: order.id, environment, attempt: failures } }));
  if (order.moderation_alerted_at || !moderationNeedsOwner(failures, first)) return;
  const claim = await ownedOrderUpdate(db, lease, { moderation_alerted_at: new Date().toISOString() }).is("moderation_alerted_at", null).select("id").maybeSingle();
  checked(claim);
  if (!claim.data) return;
  checked(await db.from("events").insert({ kind: "moderation_needs_owner", detail: { orderId: order.id, environment, attempts: failures, since: first } }));
  try { await (await import("../app-email.server")).sendOwnerAlert("moderation_stuck", order.id, environment); } catch { /* order state unchanged */ }
}
