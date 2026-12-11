import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/tugg/ShareButton", () => ({ ShareButton: () => null }));
import { CreationStatusView } from "@/components/tugg/CreationStatus";
import { PaymentConfirmation, PaymentReceipt } from "@/components/tugg/PaymentReceipt";
import { creationResult, creationPhase, CREATION_MESSAGES } from "@/lib/payments/creation-status";
import { CONFIRM_MESSAGES, refundMessage } from "@/lib/payments/confirmation";
afterEach(cleanup);
it.each([
  [null, "Your refund has not been confirmed. Please don't pay again."],
  ["requesting", "Your refund request is being checked. Please don't pay again."],
  ["pending", "Your refund is pending with the payment provider."],
  ["succeeded", "You've been refunded in full."],
  ["failed", "Your refund needs review. Contact hello@tugg.lol; please don't pay again."],
  ["needs_review", "Your refund needs review. Contact hello@tugg.lol; please don't pay again."],
])("rejected creation accurately displays refund state %s", (refund_status, text) => {
  const result = creationResult({
    status: "paid",
    refund_status,
    review_reason: "Not allowed",
    matchups: { status: "rejected", slug: "a-vs-b", title: "A vs B" },
  });
  if (!result) throw new Error("Missing fixture");
  render(<CreationStatusView state={{ phase: "paid", result }} onCheckAgain={() => {}} />);
  expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.queryByText("A full refund is on its way.")).toBeNull();
});
it("closed checkout does not claim that nothing was charged", () => {
  const message =
    "Checkout closed. We’re checking whether your payment went through. Please don’t pay again.";
  expect(CREATION_MESSAGES.cancelled).toBe(message);
  expect(CONFIRM_MESSAGES.cancelled).toBe(message);
});
it("a fully refunded unapplied purchase cannot say pulls were applied", () => {
  render(
    <PaymentConfirmation
      state={{
        phase: "paid",
        result: { status: "refunded", quantity: 5, refundedPulls: 5, refundStatus: "succeeded" },
      }}
      paidText="5 pulls applied"
      onCheckAgain={() => {}}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "You've been refunded in full. No pulls were applied.",
  );
  expect(screen.queryByText("5 pulls applied")).toBeNull();
});
it("partial activation does not report a live creation until setup completes", () => {
  expect(
    creationResult({
      status: "paid",
      refund_status: null,
      review_reason: null,
      reconcile_result: "creation_setup_pending",
      matchups: { status: "active", slug: "a-vs-b", title: "A vs B" },
    }),
  ).toMatchObject({ status: "waiting", paid: true });
});
it("provider-pending creation refunds keep checking while showing the rejection outcome", () => {
  const result = creationResult({
    status: "paid",
    refund_status: "pending",
    review_reason: "Not allowed",
    matchups: { status: "rejected", slug: "a-vs-b", title: "A vs B" },
  });
  if (!result) throw new Error("Missing fixture");
  expect(creationPhase(result)).toBeNull();
  render(<CreationStatusView state={{ phase: "checking", result }} onCheckAgain={() => {}} />);
  expect(screen.getByText("Not approved")).toBeInTheDocument();
  expect(screen.getByText("Your refund is pending with the payment provider.")).toBeInTheDocument();
});
it("a partial refund never claims the full payment was refunded", () => {
  expect(refundMessage("succeeded", false)).toBe("Your refund has been completed.");
});
it.each([true, false])("receipt scrolling respects reduced motion: %s", (reduced) => {
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: reduced,
  }));
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  try {
    render(
      <PaymentReceipt
        receipt={{
          amountCents: 500,
          pulls: 5,
          refundedPulls: 0,
          lines: [],
          siteUrl: "https://tugg.lol",
        }}
      />,
    );
    expect(scroll).toHaveBeenCalledWith({ behavior: reduced ? "auto" : "smooth", block: "center" });
  } finally {
    vi.restoreAllMocks();
    if (original) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
