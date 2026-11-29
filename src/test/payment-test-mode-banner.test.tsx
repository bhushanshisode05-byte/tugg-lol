import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";

const mocks = vi.hoisted(() => ({ getPaymentStatus: vi.fn() }));
vi.mock("@/lib/payments.functions", () => ({ getPaymentStatus: mocks.getPaymentStatus }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (f: unknown) => f }));
import { PaymentTestModeBanner } from "@/components/tugg/PaymentTestModeBanner";

beforeEach(() => { mocks.getPaymentStatus.mockReset(); });
afterEach(cleanup);

it("renders nothing during SSR without requesting status", () => {
  expect(renderToString(<PaymentTestModeBanner />)).toBe("");
  expect(mocks.getPaymentStatus).not.toHaveBeenCalled();
});

it("renders nothing while status is loading", () => {
  mocks.getPaymentStatus.mockReturnValue(new Promise(() => {}));
  const { container } = render(<PaymentTestModeBanner />);
  expect(container.childElementCount).toBe(0);
});

it("renders nothing after a genuine fetch failure", async () => {
  mocks.getPaymentStatus.mockRejectedValue(new Error("network"));
  const { container } = render(<PaymentTestModeBanner />);
  await act(async () => {});
  expect(container.childElementCount).toBe(0);
});

it.each([
  ["Checkout temporarily paused", "Checkout temporarily paused"],
  ["", "Checkout is not configured yet. No new payments can be taken."],
])("renders the received not-ready message or fallback: %s", async (message, expected) => {
  mocks.getPaymentStatus.mockResolvedValue({ ready: false, message, environment: "live", provider: "dodo" });
  const { container } = render(<PaymentTestModeBanner />);
  await act(async () => {});
  expect(container.textContent).toBe(expected);
});

it("renders nothing when live checkout is ready", async () => {
  mocks.getPaymentStatus.mockResolvedValue({ ready: true, environment: "live", provider: "dodo" });
  const { container } = render(<PaymentTestModeBanner />);
  await act(async () => {});
  expect(container.childElementCount).toBe(0);
});

it.each(["dodo", "payglocal"])("preserves the ready sandbox banner for %s", async (provider) => {
  mocks.getPaymentStatus.mockResolvedValue({ ready: true, environment: "sandbox", provider });
  const { container } = render(<PaymentTestModeBanner />);
  await act(async () => {});
  expect(container.textContent).toContain(provider === "dodo" ? "Dodo test mode:" : "PayGlocal test mode:");
  expect(container.textContent).toContain("No real money moves.");
});