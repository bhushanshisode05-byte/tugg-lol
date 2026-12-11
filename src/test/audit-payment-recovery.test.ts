// @vitest-environment node
// Real fulfilment over an in-memory store. No provider, email or database requests.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentProvider, VerifiedPayment } from "@/lib/payments/provider";

type Row = Record<string, any>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  operations: [] as string[],
  roundFailures: 0,
  closeDuringActivation: false,
  rounds: new Set<string>(),
  applyError: null as string | null,
  refund: vi.fn(),
  refundStatus: "pending",
  moderation: vi.fn(),
}));
vi.mock("@/lib/server-utils.server", () => ({ moderate: state.moderation }));
vi.mock("@/lib/app-email.server", () => ({
  sendPurchaseNotices: vi.fn(),
  sendOwnerAlert: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let patch: Row | undefined, insert: Row | undefined;
      const run = () => {
        const rows = (state.tables[table] ??= []);
        if (insert) {
          rows.push(insert);
          return { data: [insert], error: null };
        }
        const hit = rows.filter((row) => filters.every((filter) => filter(row)));
        if (patch)
          for (const row of hit) {
            Object.assign(row, patch);
            if (state.closeDuringActivation && table === "matchups" && patch["status"] === "active")
              state.rounds.clear();
            state.operations.push(
              `${table}:${String(patch["status"] ?? patch["refund_status"] ?? patch["reconcile_result"] ?? "update")}`,
            );
          }
        return { data: hit, error: null };
      };
      const q: any = {
        select: () => q,
        update: (value: Row) => {
          patch = value;
          return q;
        },
        insert: (value: Row) => {
          insert = value;
          return q;
        },
        eq: (key: string, value: unknown) => {
          filters.push((row) => row[key] === value);
          return q;
        },
        gt: (key: string, value: string) => { filters.push(row => Date.parse(String(row[key])) > Date.parse(value)); return q; },
        is: (key: string, value: unknown) => {
          filters.push((row) => (row[key] ?? null) === value);
          return q;
        },
        async single() {
          const result = run();
          return {
            data: result.data[0] ?? null,
            error: result.data.length === 1 ? null : { message: "missing" },
          };
        },
        async maybeSingle() {
          return { data: run().data[0] ?? null, error: null };
        },
        then: (resolve: (value: unknown) => void) => resolve(run()),
      };
      return q;
    },
    async rpc(name: string, args: Row) {
      const order = state.tables["dodo_orders"]?.find((row) => row["id"] === args["p_order"]);
      if (name === "claim_dodo_immediate_order" && order) {
        Object.assign(order, { payment_id: args["p_payment"], processing_key: args["p_key"], processing_until: new Date(Date.now()+120000).toISOString() });
        return { data: true, error: null };
      }
      if (name === "apply_dodo_bundle") {
        if (state.applyError) return { data: null, error: { message: state.applyError } };
        if (order?.["status"] === "pending") {
          order["status"] = "paid";
          state.operations.push("pull:applied");
        }
        return { data: { duplicate: true }, error: null };
      }
      if (name === "ensure_open_round") {
        state.operations.push("round:ensure");
        if (state.roundFailures-- > 0)
          return { data: null, error: { message: "temporary failure" } };
        state.rounds.add(String(args["p_matchup"]));
        return { data: "round", error: null };
      }
      return { data: null, error: null };
    },
  },
}));
import { processDodoEvent } from "@/lib/payments/fulfillment.server";

const ID = "12345678-1234-4234-8234-123456789abc";
function order(): Row {
  const row = state.tables["dodo_orders"]?.[0];
  if (!row) throw new Error("Missing fixture");
  return row;
}
function matchup(): Row {
  const row = state.tables["matchups"]?.[0];
  if (!row) throw new Error("Missing fixture");
  return row;
}
function payment(): VerifiedPayment {
  return {
    payment_id: "payment",
    status: "succeeded",
    currency: "USD",
    total_amount: Number(order()["expected_cents"]),
    metadata: { tugg_order_id: ID, tugg_environment: "sandbox" },
    product_cart: [{ product_id: "product", quantity: 1 }],
    checkout_session_id: "checkout",
  };
}
function provider(): PaymentProvider {
  return {
    environment: "sandbox",
    validateProduct: vi.fn(),
    checkout: vi.fn(),
    payment: vi.fn(async () => payment()),
    refund: state.refund,
    refundStatus: vi.fn(async id => ({ refund_id: id, payment_id: "payment", status: state.refundStatus, amount: Number(order()["expected_cents"]), currency: "USD" })),
  };
}
const deliver = () =>
  processDodoEvent({ type: "payment.succeeded", data: { payment_id: "payment" } }, provider());
beforeEach(() => {
  state.tables = {
    dodo_orders: [
      {
        id: ID,
        environment: "sandbox",
        kind: "pull_5",
        quantity: 5,
        expected_cents: 500,
        product_id: "product",
        checkout_id: "checkout",
        status: "pending",
        side_id: ID,
        wallet_id: null,
        refund_status: null,
        review_allowed: null,
        matchup_id: ID,
      },
    ],
    matchups: [
      {
        id: ID,
        title: "A vs B",
        description: "",
        status: "pending_payment",
        sides: [
          { name: "A", position: 0 },
          { name: "B", position: 1 },
        ],
      },
    ],
  };
  state.operations = [];
  state.closeDuringActivation = false;
  state.rounds.clear();
  state.roundFailures = 0;
  state.applyError = null;
  state.refundStatus = "pending";
  state.refund.mockReset().mockResolvedValue({ refundId: "refund", status: "pending" });
  state.moderation.mockReset().mockResolvedValue({ outcome: "allowed", reason: "ok" });
});

describe("inactive paid single-side pull recovery", () => {
  it.each(["pending", "succeeded", "failed"])(
    "durably holds the charge and handles refund %s once across replay",
    async (status) => {
      state.applyError = "Matchup not active";
      state.refundStatus = status;
      state.refund.mockResolvedValue({ refundId: "refund", status });
      await deliver();
      await deliver();
      expect(state.refund).toHaveBeenCalledTimes(1);
      expect(state.refund).toHaveBeenCalledWith("payment", ID);
      expect(order()).toMatchObject({
        status: status === "succeeded" ? "refunded" : "needs_review",
        review_reason: "matchup_inactive",
        refund_status: status,
      });
      expect(state.operations).not.toContain("pull:applied");
      expect(state.operations.indexOf("dodo_orders:needs_review")).toBeLessThan(
        state.operations.indexOf("dodo_orders:requesting"),
      );
    },
  );
  it("an uncertain refund never POSTs again", async () => {
    state.applyError = "Matchup not active";
    state.refund.mockRejectedValue(new Error("timeout"));
    await deliver();
    await deliver();
    expect(order()).toMatchObject({ status: "needs_review", refund_status: "needs_review" });
    expect(state.refund).toHaveBeenCalledTimes(1);
    expect(state.tables["events"]).toContainEqual(
      expect.objectContaining({ kind: "refund_error" }),
    );
  });
  it("a crash before claiming a refund is recoverable", async () => {
    Object.assign(order(), {
      status: "needs_review",
      review_reason: "matchup_inactive",
      payment_id: "payment",
    });
    await deliver();
    await deliver();
    expect(state.refund).toHaveBeenCalledTimes(1);
    expect(state.operations).not.toContain("pull:applied");
  });
  it("an already claimed but uncertain POST is never repeated", async () => {
    Object.assign(order(), {
      status: "needs_review",
      review_reason: "matchup_inactive",
      refund_status: "requesting",
    });
    await deliver();
    expect(state.refund).not.toHaveBeenCalled();
  });
  it("concurrent deliveries cannot both refund the same inactive charge", async () => {
    state.applyError = "Matchup not active";
    await Promise.allSettled([deliver(), deliver()]);
    expect(state.refund).toHaveBeenCalledTimes(1);
    expect(state.operations).not.toContain("pull:applied");
  });
  it("an unrelated application failure does not authorize a refund", async () => {
    state.applyError = "Database unavailable";
    await expect(deliver()).rejects.toThrow("Payment processing unavailable");
    expect(order()["status"]).toBe("pending");
    expect(state.refund).not.toHaveBeenCalled();
  });
  it("a verified refund webhook closes the held order, never creating a pull", async () => {
    Object.assign(order(), {
      status: "needs_review",
      review_reason: "matchup_inactive",
      refund_status: "pending",
    });
    const p = provider();
    p.refundStatus = vi.fn(async () => ({
      refund_id: "refund",
      payment_id: "payment",
      status: "succeeded",
      currency: "USD",
      amount: 500,
    }));
    await processDodoEvent(
      { type: "refund.succeeded", data: { payment_id: "payment", refund_id: "refund" } },
      p,
    );
    expect(order()).toMatchObject({ status: "refunded", refund_status: "succeeded" });
    expect(state.operations).not.toContain("pull:applied");
  });
});

describe("paid creation setup recovery", () => {
  beforeEach(() => {
    Object.assign(order(), { kind: "standard", quantity: 0, expected_cents: 900, side_id: null });
  });
  it("does not publish before round creation, and retries without duplicate rounds or moderation", async () => {
    state.roundFailures = 1;
    await expect(deliver()).rejects.toThrow("Payment processing unavailable");
    expect(matchup()["status"]).toBe("pending_review");
    expect(order()).toMatchObject({
      status: "paid",
      review_allowed: true,
      reconcile_result: "creation_setup_pending",
    });
    await deliver();
    await deliver();
    expect(matchup()["status"]).toBe("active");
    expect(state.rounds.size).toBe(1);
    expect(state.moderation).toHaveBeenCalledTimes(1);
    expect(order()["reconcile_result"]).toBe("creation_complete");
    expect(state.operations.indexOf("round:ensure")).toBeLessThan(
      state.operations.indexOf("matchups:active"),
    );
  });
  it("an approved active matchup still ensures its missing round on retry", async () => {
    Object.assign(order(), { status: "paid", review_allowed: true });
    Object.assign(matchup(), { status: "active", featured_until: "original" });
    await deliver();
    await deliver();
    expect(state.rounds.size).toBe(1);
    expect(matchup()["featured_until"]).toBe("original");
    expect(state.moderation).not.toHaveBeenCalled();
  });
  it("finishes setup if settlement closes the prepared round before publication", async () => {
    state.closeDuringActivation = true;
    await deliver();
    expect(state.rounds.size).toBe(1);
    expect(order()["reconcile_result"]).toBe("creation_complete");
  });
  it("missing sides go to actionable review, never publication or refund", async () => {
    matchup()["sides"] = [{ name: "A", position: 0 }];
    await deliver();
    expect(order()).toMatchObject({
      status: "needs_review",
      review_reason: "creation_sides_incomplete",
    });
    expect(state.rounds.size).toBe(0);
    expect(state.moderation).not.toHaveBeenCalled();
    expect(state.refund).not.toHaveBeenCalled();
  });
});
