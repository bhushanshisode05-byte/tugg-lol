import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import { writeOwnedOrder, type PaymentLease } from "./lease.server";
import { verifiedRefund } from "./refund-state";
import type { PaymentProvider } from "./provider";

/** Safe read-only provider recovery of an already claimed refund. Never resubmits a POST. */
export async function reconcileClaimedRefund(lease: PaymentLease, provider: PaymentProvider, paymentId: string, cents: number, id: string | null | undefined, unapplied: boolean) {
  try {
    if (!id) throw new Error("Claimed refund has no confirmed reference");
    const refund = await verifiedRefund(provider, id, paymentId, cents);
    await writeOwnedOrder(db, lease, { refund_status: refund.status, ...(unapplied ? { status: refund.status === "succeeded" ? "refunded" : "needs_review" } : {}) });
  } catch {
    // A failed read is unknown, not a failed refund; retain its id and never repeat the POST.
    await writeOwnedOrder(db, lease, { refund_status: "needs_review" });
  }
}