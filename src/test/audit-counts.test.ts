import { describe, expect, it } from "vitest";
import { pullUnits } from "@/lib/payments/catalog";
import { parseBasketAmount } from "@/lib/payments/basket";
import { assertAvailable, requireFact } from "@/lib/read-result";
describe("individual pull units stay separate from revenue cents", () => {
  it.each([
    [500, 5],
    [1000, 10],
    [2500, 25],
    [1700, 17],
    [100000, 1000],
    [0, 0],
  ])("%s cents is %s individual pulls", (cents, pulls) => expect(pullUnits(cents)).toBe(pulls));
  it("three bundle rows represent 40 pulls and $40, not three pulls", () => {
    const cents = [500, 1000, 2500].reduce((a, b) => a + b, 0);
    expect(cents).toBe(4000);
    expect(pullUnits(cents)).toBe(40);
  });
  it.each([NaN, Infinity, -100, 750, 150.5])("invalid money %s never becomes a count", (value) =>
    expect(() => pullUnits(value)).toThrow("unavailable"),
  );
});
describe("strict basket amounts", () => {
  it.each(["7.50", "5.0", "1001", "4", "501", "-5", "1e2", " 5", "0005", ""])(
    "rejects %s without stripping or truncating",
    (value) => expect(parseBasketAmount(value)).toBeNull(),
  );
  it.each(["5", "17", "500"])("preserves valid whole amount %s", (value) =>
    expect(parseBasketAmount(value)).toBe(Number(value)),
  );
});
describe("unavailable facts are not zero", () => {
  it("fails safely without exposing database details", () =>
    expect(() => assertAvailable({ error: { message: "private detail" } })).toThrow(
      "Data is temporarily unavailable. Please try again.",
    ));
  it("keeps a real zero", () => expect(requireFact(0)).toBe(0));
  it.each([null, undefined])("rejects missing fact %s", (value) =>
    expect(() => requireFact(value)).toThrow("temporarily unavailable"),
  );
});
