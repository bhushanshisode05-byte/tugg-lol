// @vitest-environment node
// Application recovery against an in-memory store, NOT proof of SQL locking/concurrency or provider behavior.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentProvider, VerifiedPayment } from "@/lib/payments/provider";

type Row = Record<string, unknown>;
type Result = { data: Row[]; error: { message: string } | null };
interface Query {
  select: (columns?: string) => Query;
  eq: (column: string, value: unknown) => Query;
  gt: (column: string, value: string) => Query;
  is: (column: string, value: unknown) => Query;
  or: (expression: string) => Query;
  order: (column: string, options?: unknown) => Query;
  limit: (count: number) => Query;
  update: (value: Row) => Query;
  insert: (value: Row) => Query;
  single: () => Promise<{ data: Row | null; error: Result["error"] }>;
  maybeSingle: () => Promise<{ data: Row | null; error: Result["error"] }>;
  then: (resolve: (result: Result) => unknown) => unknown;
}
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  rpcCalls: [] as string[],
  applyError: null as string | null,
  roundFailures: 0,
  rounds: new Set<string>(),
  afterRound: null as (() => void) | null,
  moderation: vi.fn(),
  refund: vi.fn(),
  refundRead: vi.fn(),
  paymentRead: vi.fn(),
  notices: vi.fn(),
  providerName: "dodo" as "dodo" | "payglocal",
}));
vi.mock("@/lib/server-utils.server", () => ({
  config: () => ({ paymentProvider: state.providerName, paymentsEnv: "sandbox" }),
  moderate: state.moderation,
}));
vi.mock("@/lib/payments/payglocal.server", () => ({
  payglocalSettings: () => ({ merchantId: "mid" }),
  createPayglocalProvider: () => provider(),
}));
vi.mock("@/lib/app-email.server", () => ({
  sendPurchaseNotices: state.notices,
  sendRefundNotice: vi.fn(async () => ({ sent: false, reason: "not_due" })),
  sendOwnerAlert: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let patch: Row | undefined, insert: Row | undefined;
    const run = (): Result => {
      const rows = state.tables[table] ??= [];
      if (insert) { rows.push(insert); return { data: [insert], error: null }; }
      const hit = rows.filter(row => filters.every(test => test(row)));
      if (patch) for (const row of hit) Object.assign(row, patch);
      return { data: hit, error: null };
    };
    const q: Query = {
      select: () => q,
      eq: (k, v) => { filters.push(row => row[k] === v); return q; },
      gt: (k, v) => { filters.push(row => Date.parse(String(row[k])) > Date.parse(v)); return q; },
      is: (k, v) => { filters.push(row => (row[k] ?? null) === v); return q; },
      or: () => q, order: () => q, limit: () => q,
      update: v => { patch = v; return q; }, insert: v => { insert = v; return q; },
      single: async () => { const r = run(); return { data: r.data[0] ?? null, error: r.data.length === 1 ? null : { message: "missing" } }; },
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: resolve => resolve(run()),
    };
    return q;
  },
  async rpc(name: string, args: Row = {}) {
    state.rpcCalls.push(name);
    if (name === "payglocal_reconcile_due") return { data: { rows: [], expired: 0 }, error: null };
    const o = order();
    if (name.startsWith("claim_")) {
      if (o["processing_key"] && Date.parse(String(o["processing_until"])) > Date.now()) return { data: false, error: null };
      Object.assign(o, { processing_key: args["p_key"], processing_until: new Date(Date.now()+120000).toISOString(), ...(args["p_payment"] ? { payment_id: args["p_payment"] } : {}) });
      return { data: true, error: null };
    }
    if (name.startsWith("apply_")) {
      if (state.applyError) return { data: null, error: { message: state.applyError } };
      if (o["status"] === "pending") o["status"] = "paid";
      return { data: { duplicate: false }, error: null };
    }
    if (name === "ensure_open_round") {
      if (state.roundFailures-- > 0) return { data: null, error: { message: "unavailable" } };
      state.rounds.add(String(args["p_matchup"]));
      state.afterRound?.();
      return { data: "round", error: null };
    }
    return { data: true, error: null };
  },
} }));
import { processDodoEvent } from "@/lib/payments/fulfillment.server";
import { processPayglocalOrder, reconcilePayglocal } from "@/lib/payments/payglocal-fulfillment.server";
import { paymentStatus } from "@/lib/payments/refund-state";

const ID = "12345678-1234-4234-8234-123456789abc";
function order() {
  const row = state.tables[`${state.providerName}_orders`]?.[0];
  if (!row) throw new Error("Missing order fixture");
  return row;
}
function matchup() {
  const row = state.tables["matchups"]?.[0];
  if (!row) throw new Error("Missing matchup fixture");
  return row;
}
function payment(): VerifiedPayment {
  const o = order(), basket = o["kind"] === "basket";
  return { payment_id: "payment", status: state.providerName === "dodo" ? "succeeded" : "SENT_FOR_CAPTURE", currency: "USD", total_amount: Number(o["expected_cents"]),
    checkout_session_id: "checkout", product_cart: [{ product_id: "product", quantity: basket ? Number(o["quantity"]) : 1 }],
    metadata: { tugg_order_id: ID, tugg_environment: "sandbox", merchantTxnId: "unique", merchantId: "mid", ...(basket ? { tugg_kind: "basket" } : {}) },
  };
}
function provider(): PaymentProvider {
  return { environment: "sandbox", validateProduct: vi.fn(), checkout: vi.fn(), payment: state.paymentRead, refund: state.refund, refundStatus: state.refundRead };
}
async function deliver() {
  return state.providerName === "dodo" ? processDodoEvent({ type: "payment.succeeded", data: { payment_id: "payment" } }, provider()) : processPayglocalOrder(ID, provider());
}
function creation(kind = "standard") {
  Object.assign(order(), { kind, quantity: 0, side_id: null, expected_cents: kind === "featured" ? 2900 : 900 });
  matchup()["status"] = "pending_payment";
}
function stealLease() { Object.assign(order(), { processing_key: "new-worker", processing_until: new Date(Date.now()+120000).toISOString() }); }
beforeEach(() => {
  state.providerName = "dodo";
  const row: Row = { id: ID, environment: "sandbox", kind: "pull_5", quantity: 5, expected_cents: 500, product_id: "product", checkout_id: "checkout", payment_id: "payment", gid: "payment", merchant_unique_id: "unique", status: "pending", side_id: ID, matchup_id: ID, wallet_id: null, review_allowed: null, review_reason: null, refund_status: null, refund_id: null, basket_refund_cents: 0, reconcile_count: 0, created_at: new Date(Date.now()-72*3600000).toISOString() };
  state.tables = { dodo_orders: [structuredClone(row)], payglocal_orders: [structuredClone(row)], matchups: [{ id: ID, status: "active", title: "A vs B", description: "", featured_until: "2026-12-20T00:00:00Z", sides: [{ name: "A", position: 0 }, { name: "B", position: 1 }] }] };
  state.rpcCalls = []; state.applyError = null; state.roundFailures = 0; state.afterRound = null; state.rounds.clear();
  state.moderation.mockReset().mockResolvedValue({ outcome: "allowed", reason: "allowed" });
  state.refund.mockReset().mockResolvedValue({ refundId: "refund", status: "pending" });
  state.paymentRead.mockReset().mockImplementation(async () => payment());
  state.refundRead.mockReset().mockImplementation(async (id: string) => ({ refund_id: id, payment_id: "payment", currency: "USD", amount: Number(order()["basket_refund_cents"] || order()["expected_cents"]), status: "pending" }));
  state.notices.mockReset().mockResolvedValue(undefined);
});

describe("Dodo durable review holds", () => {
  it.each(["pull_5", "basket", "standard", "featured"]) ("late %s remains held on every success replay", async kind => {
    if (["standard", "featured"].includes(kind)) creation(kind);
    else if (kind === "basket") Object.assign(order(), { kind, quantity: 10, expected_cents: 1000, side_id: null });
    order()["status"] = "expired";
    await deliver(); await deliver();
    expect(order()).toMatchObject({ status: "needs_review", review_reason: "late_payment", provider_status: "succeeded" });
    expect(state.rpcCalls.some(n => n.startsWith("apply_"))).toBe(false);
    expect(state.refund).not.toHaveBeenCalled(); expect(state.moderation).not.toHaveBeenCalled(); expect(state.rounds.size).toBe(0);
  });
  it.each(["pull_5", "basket", "standard", "featured"]) ("a pre-existing %s review cannot become paid", async kind => {
    if (["standard", "featured"].includes(kind)) creation(kind);
    else if (kind === "basket") Object.assign(order(), { kind, quantity: 10, expected_cents: 1000, side_id: null });
    Object.assign(order(), { status: "needs_review", review_reason: "owner_review" });
    await deliver(); expect(order()["status"]).toBe("needs_review");
    expect(state.rpcCalls.some(n => n.startsWith("apply_"))).toBe(false); expect(state.refund).not.toHaveBeenCalled();
  });
  it("an expired owner cannot save a refund or clear a replacement lease after its POST", async () => {
    state.applyError = "Matchup not active";
    state.refund.mockImplementation(async () => { stealLease(); return { refundId: "refund", status: "pending" }; });
    await expect(deliver()).rejects.toThrow("lease lost");
    expect(order()).toMatchObject({ processing_key: "new-worker", refund_status: "requesting", status: "needs_review" });
    await expect(deliver()).rejects.toThrow("already processing"); expect(state.refund).toHaveBeenCalledTimes(1);
  });
  it("a stale moderation result cannot approve or publish", async () => {
    creation(); state.moderation.mockImplementation(async () => { stealLease(); return { outcome: "allowed", reason: "allowed" }; });
    await expect(deliver()).rejects.toThrow("lease lost");
    expect(order()["review_allowed"]).toBeNull(); expect(matchup()["status"]).toBe("pending_review"); expect(state.rounds.size).toBe(0);
  });
  it("lease loss during round creation stops publication", async () => {
    creation(); Object.assign(order(), { status: "paid", review_allowed: true }); matchup()["status"] = "pending_review"; state.afterRound = stealLease;
    await expect(deliver()).rejects.toThrow("lease lost"); expect(matchup()["status"]).toBe("pending_review");
  });
});

describe("approved paid creation recovery", () => {
  it.each(["dodo", "payglocal"] as const)("%s repairs an active creation's missing round without extending featuring", async name => {
    state.providerName = name; creation("featured"); Object.assign(order(), { status: "paid", review_allowed: true }); matchup()["status"] = "active";
    const featured = matchup()["featured_until"]; await deliver(); await deliver();
    expect(state.rounds.size).toBe(1); expect(order()["reconcile_result"]).toBe("creation_complete");
    expect(matchup()["featured_until"]).toBe(featured); expect(state.moderation).not.toHaveBeenCalled();
  });
  it("PayGlocal retries a failed opening-round RPC before publishing and never duplicates setup", async () => {
    state.providerName = "payglocal"; creation("featured"); Object.assign(order(), { status: "paid", review_allowed: true }); matchup()["status"] = "pending_review"; state.roundFailures = 1;
    await expect(deliver()).rejects.toThrow("processing");
    expect(order()["reconcile_result"]).toBe("creation_setup_pending"); expect(matchup()["status"]).toBe("pending_review");
    await deliver(); const featured = matchup()["featured_until"]; await deliver();
    expect(order()["reconcile_result"]).toBe("creation_complete"); expect(state.rounds.size).toBe(1); expect(matchup()["featured_until"]).toBe(featured);
  });
  it.each(["dodo", "payglocal"] as const)("%s holds missing-side corruption instead of guessing buyer content", async name => {
    state.providerName = name; creation(); Object.assign(order(), { status: "paid", review_allowed: true }); matchup()["sides"] = [{ name: "A", position: 0 }];
    await deliver(); await deliver();
    expect(order()["review_reason"]).toBe("creation_sides_incomplete"); expect(paymentStatus(order() as { status: string; review_reason: string })).toBe("needs_review");
    expect(state.rounds.size).toBe(0); expect(matchup()["sides"]).toEqual([{ name: "A", position: 0 }]);
  });
  it("PayGlocal reconciliation includes a 72-hour-old paid incomplete creation, never expiring it", async () => {
    state.providerName = "payglocal"; creation(); Object.assign(order(), { status: "paid", review_allowed: true }); matchup()["status"] = "active";
    const result = await reconcilePayglocal();
    expect(result).toMatchObject({ checked: 1, finalized: 1, expired: 0 }); expect(order()["status"]).toBe("paid"); expect(state.rounds.size).toBe(1);
  });
});

describe("PayGlocal verified inactive pulls", () => {
  it("persists paid-but-unapplied submission once, including after legacy expiry", async () => {
    state.providerName = "payglocal"; state.applyError = "Matchup not active"; state.refund.mockResolvedValue({ refundId: "refund", status: "submitted" });
    await deliver(); order()["status"] = "expired"; await deliver();
    expect(order()).toMatchObject({ status: "expired", review_reason: "matchup_inactive", refund_status: "submitted", provider_status: "SENT_FOR_CAPTURE" });
    expect(state.refund).toHaveBeenCalledTimes(1); expect(state.refundRead).not.toHaveBeenCalled();
    expect(paymentStatus(order() as { status: string; review_reason: string; refund_status: string })).toBe("refund_pending");
  });
  it("ambiguous submission remains manual review, without another POST or guessed status lookup", async () => {
    state.providerName = "payglocal"; state.applyError = "Matchup not active"; state.refund.mockRejectedValue(new Error("timeout"));
    await deliver(); await deliver();
    expect(order()["refund_status"]).toBe("needs_review"); expect(state.refund).toHaveBeenCalledTimes(1); expect(state.refundRead).not.toHaveBeenCalled();
  });
  it("an unsupported completion response is not proof of a full refund", async () => {
    state.providerName = "payglocal"; state.applyError = "Matchup not active"; state.refund.mockResolvedValue({ refundId: "refund", status: "succeeded" });
    await deliver(); expect(order()["refund_status"]).toBe("needs_review"); expect(order()["status"]).not.toBe("paid");
  });
  it.each([{ total_amount: 499 }, { currency: "INR" }, { payment_id: "other" }])("unverified capture %j cannot apply or refund", async override => {
    state.providerName = "payglocal"; state.paymentRead.mockImplementation(async () => ({ ...payment(), ...override }));
    await expect(deliver()).rejects.toThrow(); expect(state.rpcCalls).not.toContain("apply_payglocal_payment"); expect(state.refund).not.toHaveBeenCalled();
  });
  it("a verified late capture remains held on replay instead of fulfilling", async () => {
    state.providerName = "payglocal"; order()["status"] = "expired"; await deliver(); await deliver();
    expect(order()).toMatchObject({ status: "expired", review_reason: "late_payment", refund_status: "needs_review" });
    expect(state.rpcCalls).not.toContain("apply_payglocal_payment"); expect(paymentStatus(order() as { status: string; review_reason: string; refund_status: string })).toBe("needs_review");
  });
});

describe("Dodo refund lifecycle", () => {
  it("a success POST followed by a pending provider read is still pending", async () => {
    state.applyError = "Matchup not active"; state.refund.mockResolvedValue({ refundId: "refund", status: "succeeded" }); await deliver();
    expect(order()).toMatchObject({ status: "needs_review", refund_status: "pending", refund_id: "refund" });
  });
  it.each(["review", "unexpected"]) ("a %s POST preserves its reference for owner review and never repeats", async reported => {
    state.applyError = "Matchup not active"; state.refund.mockResolvedValue({ refundId: "refund-review", status: reported });
    await deliver();
    expect(order()).toMatchObject({ status: "needs_review", refund_status: "needs_review", refund_id: "refund-review" });
    expect(state.refundRead).not.toHaveBeenCalled();
    await deliver(); expect(state.refund).toHaveBeenCalledTimes(1);
  });
  it("Dodo's documented review read remains a review hold, not success or failure", async () => {
    state.applyError = "Matchup not active"; state.refund.mockResolvedValue({ refundId: "refund", status: "succeeded" });
    state.refundRead.mockResolvedValue({ refund_id: "refund", payment_id: "payment", amount: 500, currency: "USD", status: "review" });
    await deliver();
    expect(order()).toMatchObject({ status: "needs_review", refund_status: "needs_review", refund_id: "refund" });
  });
  it("a partial basket review response keeps its reference and applied purchase", async () => {
    Object.assign(order(), { kind: "basket", side_id: null, status: "paid", quantity: 10, expected_cents: 1000, basket_refund_cents: 300 });
    state.refund.mockResolvedValue({ refundId: "partial-review", status: "review" }); await deliver();
    expect(order()).toMatchObject({ status: "paid", refund_status: "needs_review", refund_id: "partial-review" });
    expect(state.refundRead).not.toHaveBeenCalled(); await deliver(); expect(state.refund).toHaveBeenCalledTimes(1);
  });
  it.each([{ refund_id: "wrong" }, { payment_id: "wrong" }, { amount: 499 }, { currency: "INR" }, { status: "unknown" }])("refund proof %j cannot confirm a full refund", async override => {
    state.applyError = "Matchup not active"; state.refund.mockResolvedValue({ refundId: "refund", status: "succeeded" });
    state.refundRead.mockResolvedValue({ refund_id: "refund", payment_id: "payment", amount: 500, currency: "USD", status: "succeeded", ...override });
    await deliver(); await deliver(); expect(order()["refund_status"]).toBe("needs_review"); expect(order()["status"]).toBe("needs_review"); expect(state.refund).toHaveBeenCalledTimes(1);
  });
  it("a later verified read completes an inactive refund without another POST", async () => {
    state.applyError = "Matchup not active"; await deliver();
    state.refundRead.mockResolvedValue({ refund_id: "refund", payment_id: "payment", amount: 500, currency: "USD", status: "succeeded" }); await deliver();
    expect(order()).toMatchObject({ status: "refunded", refund_status: "succeeded" }); expect(state.refund).toHaveBeenCalledTimes(1);
  });
  it("a partial basket refund can complete while the purchase stays paid", async () => {
    Object.assign(order(), { kind: "basket", side_id: null, status: "paid", quantity: 10, expected_cents: 1000, basket_refund_cents: 300, refund_status: "pending", refund_id: "refund" });
    state.refundRead.mockResolvedValue({ refund_id: "refund", payment_id: "payment", amount: 300, currency: "USD", status: "succeeded" }); await deliver();
    expect(order()).toMatchObject({ status: "paid", refund_status: "succeeded", basket_refund_cents: 300 }); expect(state.refund).not.toHaveBeenCalled();
  });
  it("an unavailable refund read remains unknown, never failed or successful", async () => {
    Object.assign(order(), { status: "needs_review", review_reason: "matchup_inactive", refund_status: "pending", refund_id: "refund" }); state.refundRead.mockRejectedValue(new Error("offline")); await deliver();
    expect(order()["refund_status"]).toBe("needs_review"); expect(state.refund).not.toHaveBeenCalled();
  });
  it("a webhook for a different stored refund cannot replace it", async () => {
    order()["refund_id"] = "original";
    await expect(processDodoEvent({ type: "refund.succeeded", data: { payment_id: "payment", refund_id: "different" } }, provider())).rejects.toThrow("reference mismatch");
    expect(order()["refund_id"]).toBe("original"); expect(order()["refund_status"]).toBeNull();
  });
  it("notice failure never rolls back the committed refund state", async () => {
    state.applyError = "Matchup not active"; state.notices.mockRejectedValue(new Error("mailer unavailable")); await deliver();
    expect(order()).toMatchObject({ status: "needs_review", refund_status: "pending" }); expect(state.refund).toHaveBeenCalledTimes(1);
  });
});