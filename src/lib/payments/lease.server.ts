import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type PaymentLease = {
  table: "dodo_orders" | "payglocal_orders";
  id: string;
  key: string;
  environment: string;
};
type Patch = Database["public"]["Tables"]["dodo_orders"]["Update"] | Database["public"]["Tables"]["payglocal_orders"]["Update"];

/** Fencing is atomic for this order statement, not for a later RPC or another table. */
export function ownedOrderUpdate(db: SupabaseClient<Database>, lease: PaymentLease, patch: Patch) {
  return db.from(lease.table).update(patch).eq("id", lease.id)
    .eq("environment", lease.environment).eq("processing_key", lease.key)
    .gt("processing_until", new Date().toISOString());
}

export async function writeOwnedOrder(db: SupabaseClient<Database>, lease: PaymentLease, patch: Patch) {
  const result = await ownedOrderUpdate(db, lease, patch).select("id").maybeSingle();
  if (result.error || !result.data) throw new Error("Payment lease lost; retry verification");
}

/** Stops known stale workers before cross-table/RPC work; full transaction fencing needs new SQL. */
export async function assertPaymentLease(db: SupabaseClient<Database>, lease: PaymentLease) {
  const result = await db.from(lease.table).select("processing_key,processing_until")
    .eq("id", lease.id).eq("environment", lease.environment).single();
  const expires = Date.parse(result.data?.processing_until ?? "");
  if (result.error || result.data?.processing_key !== lease.key || !Number.isFinite(expires) || expires <= Date.now()) throw new Error("Payment lease lost; retry verification");
}