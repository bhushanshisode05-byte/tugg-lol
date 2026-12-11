import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import { config } from "../server-utils.server";
import { createDodoProvider } from "./dodo.server";
import { processDodoEvent } from "./fulfillment.server";

export async function reconcileDodo() {
  if (config().paymentProvider !== "dodo") return { skipped: "provider dormant" };
  const environment = config().paymentsEnv;
  const due = await db.rpc("dodo_reconcile_due", { p_env: environment });
  if (due.error) throw new Error("Reconciliation unavailable");
  const batch = due.data as { rows: { id: string; checkout_id: string; payment_id: string | null; reconcile_count: number }[]; expired: number } | null;
  // The legacy RPC excludes approved-but-incomplete creations and paid orders older than 24h.
  // Supplement it with bounded service-only reads; no new schema or blind refund retries.
  const cutoff = new Date(Date.now() - 3600_000).toISOString();
  const recovery = await db.from("dodo_orders").select("id,checkout_id,payment_id,reconcile_count")
    .eq("environment", environment).is("wallet_id", null).not("checkout_id", "is", null)
    .or("and(status.eq.paid,kind.in.(standard,featured),refund_status.is.null),and(status.eq.needs_review,review_reason.eq.matchup_inactive,refund_status.is.null)")
    .or("reconcile_result.is.null,reconcile_result.neq.creation_complete")
    .or(`reconciled_at.is.null,reconciled_at.lt.${cutoff}`)
    .or(`processing_until.is.null,processing_until.lt.${new Date().toISOString()}`)
    .order("reconciled_at", { ascending: true, nullsFirst: true }).limit(10);
  if (recovery.error) throw new Error("Reconciliation unavailable");
  const candidates = [...new Map([...(recovery.data ?? []), ...(batch?.rows ?? [])].map(row => [row.id, row])).values()].slice(0, 10);
  let finalized = 0, errors = 0;
  if (!candidates.length) return { checked: 0, finalized, expired: batch?.expired ?? 0, errors };
  const provider = createDodoProvider(fetch, 3000);
  await Promise.all(candidates.map(async row => {
    let result = "pending";
    try {
      const session = await provider.checkoutStatus?.(row.checkout_id);
      const paymentId = row.payment_id || session?.payment_id;
      if (paymentId) {
        if (session?.payment_id && row.payment_id && session.payment_id !== row.payment_id) throw new Error("Payment identity mismatch");
        const payment = await provider.payment(paymentId);
        if (payment.metadata["tugg_order_id"] !== row.id || payment.checkout_session_id !== row.checkout_id || payment.metadata["tugg_environment"] !== environment) throw new Error("Payment does not match stored order");
        if (["succeeded","failed","cancelled"].includes(payment.status)) {
          await processDodoEvent({ type: payment.status === "succeeded" ? "payment.succeeded" : "payment.failed", data: { payment_id: paymentId } }, provider, payment);
          const stored = await db.from("dodo_orders").select("status,kind,review_allowed,refund_status,reconcile_result").eq("id",row.id).single();
          if (stored.error) throw new Error("Result unavailable");
          // A paid matchup still waiting on moderation is retried here; it is not yet a finished order.
          const awaiting = stored.data.status === "paid" && ["standard","featured"].includes(stored.data.kind) && (stored.data.review_allowed === null || stored.data.reconcile_result === "creation_setup_pending") && !stored.data.refund_status;
          result = awaiting ? (stored.data.review_allowed === true ? "creation_setup_pending" : "moderation_pending") : stored.data.status;
          if (result === "paid") finalized++;
          if (stored.data.reconcile_result === "creation_complete") result = "creation_complete";
        }
      }
    } catch { result = "error"; errors++; }
    const saved = await db.from("dodo_orders").update({ reconciled_at: new Date().toISOString(), reconcile_count: row.reconcile_count+1, reconcile_result: result }).eq("id",row.id);
    if (saved.error) throw new Error("Reconciliation result unavailable");
  }));
  const summary = { environment, checked: candidates.length, finalized, expired: batch?.expired ?? 0, errors };
  await db.from("events").insert({ kind: "dodo_reconcile", detail: summary });
  return summary;
}