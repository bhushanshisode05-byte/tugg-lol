// Post-payment confirmation: browser-side checking of a stored order until it reaches a real end state.
// Browser callbacks (Dodo overlay, PayGlocal drawer) only prompt an earlier check; they never decide the outcome.
import type { Side } from "@/lib/tugg.functions";
import type { RoundLength } from "@/lib/rounds";

/** `pull` is the public pull id plus the round totals right after it, for the personal share card. */
export type ReceiptPull = { id: string; totalA: number; totalB: number };
/** `roundLength` is display-only: it words the round ("today's" or "this week's"); missing means neutral wording, never a guessed length. */
export type ReceiptLine = { matchupId: string; slug: string; title: string; sides: Side[]; sideId: string; pulls: number; totalA: number; totalB: number; pull?: ReceiptPull | null | undefined; roundLength?: RoundLength | undefined };
export type PaymentReceipt = { refundStatus?: string | null; amountCents: number; pulls: number; refundedPulls: number; lines: ReceiptLine[]; siteUrl: string };
export type PaymentResult = { refundStatus?: string | null; status: string; quantity: number; refundedPulls: number; receipt?: PaymentReceipt | null | undefined };

/** idle: nothing to track; checking: waiting for confirmation; closed: checkout window closed after a sign of payment,
 *  still checking; cancelled: window closed with no sign of payment, still checking quietly for a short while (a close
 *  never proves nothing was paid); slow: stopped checking without an answer (calm, never an error); the rest are end states. */
export type ConfirmPhase = "idle" | "checking" | "closed" | "cancelled" | "slow" | "paid" | "failed" | "review";
export type ConfirmState<R = PaymentResult> = { phase: ConfirmPhase; result?: R | undefined; refundCheckStopped?: boolean };
export type ConfirmSignal = "closed" | "status" | "completed" | "failed";

/** Gradual backoff: 1s, 1.15s, 1.3s … capped at 4s for the first 3 minutes after tracking starts (when almost every
 *  confirmation lands), then capped at 15s, for 10 minutes before showing the calm "still confirming" note.
 *  After a close with no sign of payment, checking runs on the short gaps for 90 seconds from the close, then stops silently. */
export const CONFIRM_SCHEDULE = { firstMs: 1000, factor: 1.15, earlyMaxMs: 4000, earlyWindowMs: 3 * 60 * 1000, maxMs: 15000, giveUpMs: 10 * 60 * 1000, cancelledGiveUpMs: 90 * 1000 } as const;
type DelaySchedule = { firstMs: number; factor: number; earlyMaxMs: number; earlyWindowMs: number; maxMs: number };
/** Gap before the next check: `attempt` counts checks since the last backoff reset, `elapsedMs` is time since tracking started. */
export const confirmDelay = (attempt: number, elapsedMs = 0, s: DelaySchedule = CONFIRM_SCHEDULE) =>
  Math.min(elapsedMs < s.earlyWindowMs ? s.earlyMaxMs : s.maxMs, Math.round(s.firstMs * s.factor ** Math.max(0, attempt)));

const END: Record<string, ConfirmPhase> = { paid: "paid", refunded: "paid", failed: "failed", expired: "failed", needs_review: "review" };
/** Only these stored statuses end checking. Anything else, a missing order or a network error means "still confirming". */
export const phaseForStatus = (status: string | undefined | null): ConfirmPhase | null => (status ? END[status] ?? null : null);
export const isEndPhase = (p: ConfirmPhase) => p === "paid" || p === "failed" || p === "review";
/** Notes shown while the outcome is still unknown; the buyer may hide these, never an end state. */
export const isWaitingPhase = (p: ConfirmPhase) => p === "checking" || p === "closed" || p === "cancelled" || p === "slow";

export const CONFIRM_MESSAGES = {
  checking: "Confirming your payment… This usually takes under a minute. Please don't pay again.",
  closed: "Checkout closed. If you paid, we're confirming it now and your pulls will appear here. Please don't pay again.",
  cancelled: "Checkout closed. We’re checking whether your payment went through. Please don’t pay again.",
  slow: "Your payment is still being confirmed. If it went through, your pulls will appear on the rope shortly — you don't need to pay again.",
  failed: "Payment failed or expired. No pulls were applied.",
  review: "Your payment is being reviewed. No pulls have been applied yet; please do not pay again.",
} as const;

type Timer = ReturnType<typeof setTimeout>;
/** Checks one stored order on the schedule above. Pulls use the order status; other purchases (a new matchup) pass
 *  `phaseFor` to say when their own outcome is final, and `confirmed` when a read already proves payment while the
 *  outcome is still pending, so a quiet close never hides a paid order. */
export function createConfirmationPoller<R extends { status?: string | null | undefined } = PaymentResult>(opts: {
  read: (orderId: string) => Promise<R | null | undefined>;
  onChange: (state: ConfirmState<R>) => void;
  phaseFor?: ((result: R) => ConfirmPhase | null) | undefined;
  confirmed?: ((result: R) => boolean) | undefined;
  continueAfterPaid?: ((result: R) => boolean) | undefined;
  mergePaid?: ((previous: R | undefined, next: R) => R) | undefined;
  schedule?: typeof CONFIRM_SCHEDULE;
  now?: () => number;
}) {
  const schedule = opts.schedule ?? CONFIRM_SCHEDULE, now = opts.now ?? (() => Date.now());
  const phaseFor = opts.phaseFor ?? ((r: R) => phaseForStatus(r.status));
  let state: ConfirmState<R> = { phase: "idle" }, orderId = "", attempt = 0, started = 0, closed = false;
  // sawPayment: the checkout window reported progress or a hand-back at least once for this order.
  // quietDone: this order was closed with no sign of payment and its short window has run out.
  let sawPayment = false, closedAt = 0, quietDone = false, awaitingRefund = false;
  let timer: Timer | undefined, inflight = false, again = false, generation = 0, stopped = false;
  const set = (next: ConfirmState<R>) => { state = next; opts.onChange(next); };
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  // Purchases with a pending outcome after payment (a new matchup) also report what each waiting read showed.
  const fresh = (r: R | null | undefined) => !!opts.confirmed && !!r && JSON.stringify(r) !== JSON.stringify(state.result);
  const waiting = (): ConfirmPhase => (closed ? (sawPayment ? "closed" : "cancelled") : "checking");
  const cancelled = () => closed && !sawPayment;
  async function check(): Promise<void> {
    if (stopped || !orderId || (isEndPhase(state.phase) && !awaitingRefund)) return;
    if (inflight) { again = true; return; }
    clear(); inflight = true; again = false;
    const gen = generation;
    let result: R | null | undefined = null;
    try { result = await opts.read(orderId); } catch { result = null; /* A failed check is not a failed payment. */ }
    inflight = false;
    if (stopped || gen !== generation) return;
    if (awaitingRefund && result) result = opts.mergePaid?.(state.result, result) ?? result;
    const end = result ? phaseFor(result) : null;
    if ((end === "paid" && result) || (awaitingRefund && !result)) {
      const next = result ?? state.result;
      awaitingRefund = !!next && !!opts.continueAfterPaid?.(next);
      if (awaitingRefund) {
        const done = now() - started >= schedule.giveUpMs;
        set({ phase: "paid", result: next, ...(done ? { refundCheckStopped: true } : {}) });
        if (!done) timer = setTimeout(() => void check(), confirmDelay(attempt++, now() - started, schedule));
        return;
      }
    }
    if (end && result) { clear(); set({ phase: end, result }); return; }
    // A stored payment is a sign of payment: after a quiet close, take the full path instead of stopping silently.
    if (result && opts.confirmed?.(result)) sawPayment = true;
    if (again) { void check(); return; }
    if (cancelled()) {
      // Closed with no sign of payment: never the "still being confirmed" note, just stop quietly.
      const left = closedAt + schedule.cancelledGiveUpMs - now();
      if (left <= 0) { quietDone = true; set({ phase: "idle" }); return; }
      if (state.phase !== "cancelled" || fresh(result)) set({ phase: "cancelled", result: result ?? undefined });
      timer = setTimeout(() => void check(), Math.min(left, confirmDelay(attempt++, now() - closedAt, schedule)));
      return;
    }
    if (now() - started >= schedule.giveUpMs) { set({ phase: "slow", result: result ?? undefined }); return; }
    if (state.phase !== waiting() || fresh(result)) set({ phase: waiting(), result: result ?? undefined });
    timer = setTimeout(() => void check(), confirmDelay(attempt++, now() - started, schedule));
  }
  return {
    get state() { return state; },
    /** Start (or restart) tracking an order. The same order keeps its end state. */
    track(id: string) {
      if (!id || (id === orderId && (state.phase !== "idle" || quietDone))) return;
      generation++; clear(); orderId = id; attempt = 0; started = now(); closed = false; inflight = false;
      sawPayment = false; closedAt = 0; quietDone = false; awaitingRefund = false;
      set({ phase: "checking" }); void check();
    },
    /** Checkout window hints: check sooner, adjust the waiting note, never undo an end state. */
    signal(kind: ConfirmSignal) {
      if (!orderId || (isEndPhase(state.phase) && !awaitingRefund)) return;
      if (awaitingRefund) { void check(); return; }
      const payment = kind === "completed" || kind === "status";
      if (state.phase === "idle") {
        // Only a sign of payment after the quiet window ran out resumes checking, on the full path.
        if (!quietDone || !payment) return;
        quietDone = false; sawPayment = true; started = now(); attempt = 0;
        set({ phase: waiting() }); void check(); return;
      }
      if (kind === "closed") { closed = true; if (!sawPayment) closedAt = now(); }
      if (payment) {
        // A sign of payment after a quiet close keeps the window closed but takes the full 10-minute path.
        if (!cancelled()) closed = false;
        sawPayment = true;
      }
      // Any hint restarts the short gaps; only resuming from "slow" restarts the 10-minute give-up deadline.
      attempt = 0;
      if (state.phase === "slow") started = now();
      if (state.phase !== "slow" && state.phase !== waiting()) set({ phase: waiting(), result: state.result });
      void check();
    },
    /** Resume after the calm "still confirming" note or when the tab becomes visible again. */
    checkAgain() {
      if (!orderId || (isEndPhase(state.phase) && !awaitingRefund) || state.phase === "idle") return;
      if (awaitingRefund) { started = now(); attempt = 0; void check(); return; }
      attempt = 0;
      if (state.phase === "slow") { started = now(); set({ phase: waiting(), result: state.result }); }
      void check();
    },
    stop() { stopped = true; clear(); },
  };
}

/** Rope position before this payment, for the receipt animation (never below zero). */
export function totalsBefore(line: ReceiptLine) {
  const cents = line.pulls * 100, a = line.sides[0]?.id === line.sideId;
  return { a: Math.max(0, line.totalA - (a ? cents : 0)), b: Math.max(0, line.totalB - (a ? 0 : cents)) };
}

/** Only succeeded means refunded; a durable claim alone does not prove provider acceptance. */
export function refundMessage(status: string | null | undefined, full = true) {
  if (status === "succeeded") return full ? "You've been refunded in full." : "Your refund has been completed.";
  if (["pending", "submitted", "SENT_FOR_REFUND"].includes(status ?? "")) return "Your refund is pending with the payment provider.";
  if (status === "requesting") return "Your refund request is being checked. Please don't pay again.";
  if (status === "failed" || status === "needs_review") return "Your refund needs review. Contact hello@tugg.lol; please don't pay again.";
  return "Your refund has not been confirmed. Please don't pay again.";
}
