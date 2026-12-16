import type { PaymentProvider } from "./provider";

export const refundPending = (status: string | null | undefined) => ["pending", "submitted", "requesting", "SENT_FOR_REFUND"].includes(status ?? "");
export const refundFinal = (status: string | null | undefined) => ["succeeded", "failed", "needs_review"].includes(status ?? "");

/** Only provider-read facts for this exact refund can establish completion. Never POST here. */
export async function verifiedRefund(provider: PaymentProvider, id: string, paymentId: string, cents: number) {
  if (!provider.refundStatus) throw new Error("Refund completion requires manual review");
  const refund = await provider.refundStatus(id);
  if (refund.refund_id !== id || refund.payment_id !== paymentId) throw new Error("Refund identity mismatch");
  if (refund.status === "succeeded" && (refund.currency !== "USD" || refund.amount !== cents)) throw new Error("Refund amount or currency mismatch");
  if (!["pending", "submitted", "succeeded", "failed", "review"].includes(refund.status)) throw new Error("Refund outcome requires review");
  // Dodo's documented `review` state is an owner-review hold, not pending money or proof of failure/success.
  return refund.status === "review" ? { ...refund, status: "needs_review" } : refund;
}

/** Public projection of review markers that fit the legacy PayGlocal status CHECK. */
export function paymentStatus(o: { status: string; review_reason?: string | null; refund_status?: string | null; provider_status?: string | null }) {
  if (o.review_reason && ["matchup_inactive", "late_payment", "creation_sides_incomplete"].includes(o.review_reason)) {
    if (o.refund_status === "succeeded") return "refunded";
    return refundPending(o.refund_status) ? "refund_pending" : "needs_review";
  }
  return o.status;
}