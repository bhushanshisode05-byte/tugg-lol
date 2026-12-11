import { assertPaymentLease, ownedOrderUpdate, writeOwnedOrder, type PaymentLease } from "./lease.server";
import { paymentStatus } from "./refund-state";
import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import { config, moderate } from "../server-utils.server";
import { fixedProductCents } from "./catalog";
import type { PaymentProvider, VerifiedPayment } from "./provider";
import { normalizePayglocal, payglocalSettings, createPayglocalProvider } from "./payglocal.server";
import { decodePayglocalHint, verifyPayglocalToken } from "./payglocal-crypto";
function checked(result: { error: unknown }) { if (result.error) throw new Error("Payment processing unavailable"); }
const failures = new Set(["ISSUER_DECLINE", "GENERAL_DECLINE", "CUSTOMER_CANCELLED", "ABANDONED", "REQUEST_ERROR", "FAILED", "EXPIRED"]);
export function paymentMatches(payment: VerifiedPayment, order: { gid: string | null; merchant_unique_id: string; environment: string; expected_cents: number }, merchantId: string) {
  return payment.payment_id === order.gid && payment.metadata["tugg_environment"] === order.environment &&
    payment.currency === "USD" && payment.total_amount === order.expected_cents &&
    (payment.metadata["merchantTxnId"] === order.merchant_unique_id || payment.metadata["merchantUniqueId"] === order.merchant_unique_id) &&
    (payment.metadata["merchantId"] == null || payment.metadata["merchantId"] === merchantId);
}
export async function processPayglocalOrder(id: string, provider: PaymentProvider, verified?: VerifiedPayment, reconcile = false) {
  const key = crypto.randomUUID();
  const lease: PaymentLease = { table: "payglocal_orders", id, key, environment: provider.environment };
  const claim = await db.rpc("claim_payglocal_order", { p_order: id, p_env: provider.environment, p_key: key });
  checked(claim); if (!claim.data) return { busy: true };
  try {
    const result = await db.from("payglocal_orders").select("*").eq("id", id).eq("environment", provider.environment).single(); checked(result);
    const o = result.data; if (!o) throw new Error("Payment order unavailable");
    await assertPaymentLease(db, lease);
    // These markers fit the existing status CHECK. They are durable holds even if the legacy expiry RPC runs.
    if (["late_payment", "creation_sides_incomplete"].includes(o.review_reason ?? "") || (o.review_reason === "matchup_inactive" && o.refund_status)) return { status: paymentStatus(o) };
    if (o.status === "paid" && o.quantity > 0) return { status: "paid", duplicate: true };
    const payment = verified ?? await provider.payment(o.gid || o.merchant_unique_id, o.status_url);
    if (!o.gid && payment.payment_id && (payment.metadata["merchantTxnId"] === o.merchant_unique_id || payment.metadata["merchantUniqueId"] === o.merchant_unique_id)) {
      await writeOwnedOrder(db, lease, { gid: payment.payment_id }); o.gid = payment.payment_id;
    }
    const merchant = payglocalSettings().merchantId;
    if (!o.gid || payment.payment_id !== o.gid || payment.metadata["tugg_environment"] !== o.environment) throw new Error("Payment identity mismatch");
    if (payment.status === "SENT_FOR_CAPTURE") {
      if (!paymentMatches(payment, o, merchant) || o.expected_cents !== fixedProductCents(o.kind)) throw new Error("Payment does not match purchase");
      if (["expired", "failed"].includes(o.status)) {
        await writeOwnedOrder(db, lease, { review_reason: "late_payment", refund_status: "needs_review", provider_status: payment.status });
        checked(await db.from("events").insert({ kind: "payglocal_late_capture_review", detail: { orderId: id, environment: provider.environment } }));
        return { status: "needs_review" };
      }
      if (o.review_reason === "matchup_inactive") {
        await requestPayglocalRefund(lease, payment, provider, true);
        return { status: "needs_review" };
      }
      await assertPaymentLease(db, lease);
      const applied = await db.rpc("apply_payglocal_payment", { p_order: id, p_gid: payment.payment_id, p_env: provider.environment, p_cents: payment.total_amount, p_country: payment.billing?.country || o.billing_country });
      if (applied.error?.message === "Matchup not active" && o.quantity > 0) {
        await writeOwnedOrder(db, lease, { review_reason: "matchup_inactive", provider_status: payment.status, paid_at: o.paid_at || new Date().toISOString(), reconcile_result: "payment_needs_review" });
        await requestPayglocalRefund(lease, payment, provider, true);
        return { status: "needs_review" };
      }
      checked(applied);
      if (o.quantity === 0 && o.matchup_id) {
        const match = await db.from("matchups").select("id,title,description,status,sides(name,position)").eq("id", o.matchup_id).single(); checked(match);
        const m = match.data; if (!m) throw new Error("Matchup unavailable");
        if (m.sides.length !== 2 || !m.sides.some(s => s.position === 0) || !m.sides.some(s => s.position === 1)) {
          await writeOwnedOrder(db, lease, { review_reason: "creation_sides_incomplete", refund_status: "needs_review", reconcile_result: "creation_needs_review" });
          return { status: "needs_review" };
        }
        if (o.refund_status) return { status: "paid" };
        let allowed = o.review_allowed;
        if (allowed === null) {
          await assertPaymentLease(db, lease);
          checked(await db.from("matchups").update({ status: "pending_review" }).eq("id", m.id).eq("status", "pending_payment"));
          const sides = [...m.sides].sort((a,b) => a.position-b.position);
          const content = `Title: ${m.title}\nSide A: ${sides[0]?.name}\nSide B: ${sides[1]?.name}\nDescription: ${m.description}`;
          const verdict = await moderate("matchup", content);
          await assertPaymentLease(db, lease);
          if (verdict.outcome === "unavailable") {
            await writeOwnedOrder(db, lease, { reconcile_result: "moderation_pending" });
            checked(await db.from("events").insert({ kind: "moderation_unavailable", detail: { provider: "payglocal", orderId: id } }));
            return { status: "paid", awaiting: true };
          }
          allowed = verdict.outcome === "allowed";
          checked(await db.from("moderation_log").insert({ subject_type: "matchup", subject_id: id, content, verdict: allowed ? "allowed" : "rejected", reason: verdict.reason }));
          await writeOwnedOrder(db, lease, { review_allowed: allowed, review_reason: verdict.reason });
        }
        if (allowed) {
          if (m.status === "rejected") throw new Error("Rejected matchup cannot activate");
          await writeOwnedOrder(db, lease, { reconcile_result: "creation_setup_pending" });
          if (m.status !== "retired") {
            await assertPaymentLease(db, lease); checked(await db.rpc("ensure_open_round", { p_matchup: m.id }));
            if (m.status !== "active") {
              await assertPaymentLease(db, lease);
              checked(await db.from("matchups").update({ status: "active", featured_until: o.kind === "featured" ? new Date(Date.now()+7*864e5).toISOString() : null }).eq("id", m.id).eq("status", "pending_review"));
              await assertPaymentLease(db, lease); checked(await db.rpc("ensure_open_round", { p_matchup: m.id }));
            }
          }
          await writeOwnedOrder(db, lease, { reconcile_result: "creation_complete" });
        } else {
          await assertPaymentLease(db, lease);
          checked(await db.from("matchups").update({ status: "rejected" }).eq("id", m.id));
          await requestPayglocalRefund(lease, payment, provider, false);
        }
      }
      if (reconcile) await writeOwnedOrder(db, lease, { reconcile_count: o.reconcile_count+1, reconciled_at: new Date().toISOString(), ...(o.quantity > 0 ? { reconcile_result: "paid" } : {}) });
      return { status: "paid" };
    }
    if (["failed", "expired"].includes(o.status)) return { status: o.status };
    const status = o.status === "paid" ? "paid" : failures.has(payment.status) ? "failed" : o.status;
    if (o.status !== "paid") await writeOwnedOrder(db, lease, { status, provider_status: payment.status });
    return { status };
  } finally {
    checked(await db.from("payglocal_orders").update({ processing_until: null, processing_key: null }).eq("id", id).eq("processing_key", key));
    try { await (await import('../app-email.server')).sendPurchaseNotices(id, provider.environment, 'payglocal'); } catch { /* notices cannot affect payment */ }
  }
}

/** Project documentation verifies submission only; no refund-status URL or retry guarantee is assumed. */
async function requestPayglocalRefund(lease: PaymentLease, payment: VerifiedPayment, provider: PaymentProvider, unapplied: boolean) {
  const claim = await ownedOrderUpdate(db, lease, { refund_status: "requesting" }).is("refund_status", null).select("id").maybeSingle();
  checked(claim); if (!claim.data) return;
  try {
    const refund = await provider.refund(payment.payment_id, lease.id);
    if (!refund.refundId || !["submitted", "pending"].includes(refund.status)) throw new Error("Refund completion requires manual review");
    await writeOwnedOrder(db, lease, { refund_gid: refund.refundId, refund_status: "submitted", ...(unapplied ? { reconcile_result: "payment_needs_review" } : {}) });
  } catch {
    await writeOwnedOrder(db, lease, { refund_status: "needs_review" });
    checked(await db.from("events").insert({ kind: "refund_error", detail: { provider: "payglocal", orderId: lease.id, reason: "Refund outcome needs verification; no automatic retry" } }));
  }
}

export async function handlePayglocalCallback(request: Request) {
  const url = new URL(request.url), c = config();
  if (c.paymentProvider !== "payglocal" || url.searchParams.get("env") !== c.paymentsEnv) return Response.json({ error: "Payment environment unavailable" }, { status: 409 });
  const id = url.searchParams.get("order"); if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Invalid payment reference" }, { status: 400 });
  const text = await request.text(); if (text.length > 24000) return new Response("Too large", { status: 413 });
  let token = request.headers.get("x-gl-token") || "";
  try {
    if (!token) token = request.headers.get("content-type")?.includes("application/json") ? String((JSON.parse(text) as Record<string,unknown>)["x-gl-token"] || "") : new URLSearchParams(text).get("x-gl-token") || "";
    const settings = payglocalSettings();
    const provider = createPayglocalProvider();
    const stored = await db.from("payglocal_orders").select("gid,merchant_unique_id,expected_cents,environment,return_path").eq("id", id).eq("environment", c.paymentsEnv).single(); checked(stored);
    const order = stored.data; if (!order) return new Response("Unknown payment", { status: 404 });
    let verified: VerifiedPayment | undefined;
    try {
      const payload = verifyPayglocalToken(token, settings.publicCert, settings.merchantId);
      const p = normalizePayglocal(payload, c.paymentsEnv);
      if (paymentMatches(p, order, settings.merchantId)) verified = p;
    } catch {
      // Unverified fields are hints only: never use their amount, status or transaction identity.
      try { decodePayglocalHint(token); } catch { /* status uses stored gid below */ }
    }
    const result = await processPayglocalOrder(id, provider, verified);
    // Only a verified, identity-matched provider status may trigger a dispute alert.
    if (verified && ['DISPUTE','DISPUTED','CHARGEBACK','DISPUTE_OPENED'].includes(verified.status)) {
      try { await (await import('../app-email.server')).sendOwnerAlert('dispute', id, c.paymentsEnv); } catch { /* outcome unchanged */ }
    }
    if (result.busy) return new Response("Payment processing; retry", { status: 503 });
    const destination = new URL(order.return_path, url.origin);
    if (destination.origin !== url.origin) throw new Error("Invalid return address");
    return Response.redirect(destination.toString(), 303);
  } catch {
    return Response.json({ error: "Payment confirmation pending; no unverified pulls applied." }, { status: 503 });
  }
}
export async function reconcilePayglocal() {
  if (config().paymentProvider !== "payglocal") return { skipped: "provider dormant" };
  const environment = config().paymentsEnv;
  const due = await db.rpc("payglocal_reconcile_due", { p_env: environment }); checked(due);
  const batch = due.data as { rows: { id: string; reconcile_count: number }[]; expired: number } | null;
  const recovery = await db.from("payglocal_orders").select("id,reconcile_count").eq("environment", environment).eq("status", "paid").eq("quantity", 0).is("refund_status", null)
    .or("reconcile_result.is.null,reconcile_result.neq.creation_complete")
    .or(`reconciled_at.is.null,reconciled_at.lt.${new Date(Date.now()-3600_000).toISOString()}`)
    .or(`processing_until.is.null,processing_until.lt.${new Date().toISOString()}`)
    .order("reconciled_at", { ascending: true, nullsFirst: true }).limit(10);
  checked(recovery);
  const candidates = [...new Map([...(recovery.data ?? []), ...(batch?.rows ?? [])].map(row => [row.id,row])).values()].slice(0,10);
  let finalized=0, expired=batch?.expired ?? 0, errors=0;
  if (!candidates.length) return { checked: 0, finalized, expired, errors };
  const provider = createPayglocalProvider(fetch, 3000);
  await Promise.all(candidates.map(async (row) => {
    try { const r = await processPayglocalOrder(row.id, provider, undefined, true); if (r.status === "paid" && !r.awaiting) finalized++; if (r.status === "expired") expired++; }
    catch { errors++; checked(await db.from("payglocal_orders").update({ reconciled_at: new Date().toISOString(), reconcile_count: row.reconcile_count+1, reconcile_result: "error" }).eq("id", row.id)); checked(await db.from("events").insert({ kind: "payglocal_reconcile_error", detail: { orderId: row.id } }));
      try { await (await import('../app-email.server')).sendOwnerAlert('payment_error', row.id, environment); } catch { /* payment outcome unchanged */ }
    }
  }));
  checked(await db.from("events").insert({ kind: "payglocal_reconcile", detail: { environment: provider.environment, checked: candidates.length, finalized, expired, errors } }));
  return { checked: candidates.length, finalized, expired, errors };
}