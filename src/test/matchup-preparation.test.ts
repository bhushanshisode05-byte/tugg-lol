// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ sideError: false, checkout: vi.fn(), writes: [] as string[] }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    inputValidator() {
      return this;
    },
    handler: (fn: any) => (arg: unknown) => fn(arg),
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://tugg.lol/create"),
  getRequestIP: () => "test-network",
}));
vi.mock("@/lib/turnstile.server", () => ({
  verifyTurnstileForRequest: vi.fn(),
  TurnstileError: class extends Error {},
}));
vi.mock("@/lib/server-utils.server", () => ({
  config: () => ({ paymentProvider: "dodo", paymentsEnv: "sandbox", pausePulls: false }),
  resolvePaymentsEnv: () => ({ env: "sandbox" }),
  slugify: () => "a-vs-b",
}));
vi.mock("@/lib/payments/selection.server", () => ({
  paymentReadiness: vi.fn(),
  selectedProduct: () => "standard",
  selectedProvider: () => ({ validateProduct: vi.fn(), checkout: state.checkout }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        insert: () => {
          state.writes.push(table);
          return q;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: { id: "matchup" }, error: null }),
        then: (resolve: (value: unknown) => void) =>
          resolve({ error: table === "sides" && state.sideError ? { message: "failure" } : null }),
      };
      return q;
    },
  },
}));
import { createMatchupCheckout } from "@/lib/tugg.functions";
beforeEach(() => {
  state.sideError = true;
  state.writes = [];
  state.checkout.mockReset();
});
it("failed side preparation cannot open checkout or create an order", async () => {
  const side = { name: "A", emoji: "", color: "#ff3b30" };
  const result = await createMatchupCheckout({
    data: {
      title: "A vs B",
      description: "",
      category: "Other",
      a: side,
      b: { ...side, name: "B" },
      tier: "standard",
      returnUrl: "https://tugg.lol/create",
      turnstileToken: "test-token",
    },
  });
  expect(result).toEqual({ error: "Could not prepare matchup sides. No checkout was opened." });
  expect(state.checkout).not.toHaveBeenCalled();
  expect(state.writes).not.toContain("dodo_orders");
});
