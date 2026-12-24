import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { Turnstile } from "@/components/tugg/Turnstile";
import { TURNSTILE_ACTIONS } from "@/lib/turnstile";
import { PUBLIC_TURNSTILE_SITE_KEY, turnstileConfigurationError } from "@/lib/turnstile-config";

vi.mock("@/lib/turnstile.functions", () => ({ getTurnstileSiteKey: vi.fn(async () => ({ siteKey: "" })) }));

afterEach(() => {
  cleanup();
  delete window.turnstile;
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("shared Turnstile configuration and token safety", () => {
  for (const action of Object.values(TURNSTILE_ACTIONS)) {
    it(`uses the owner public key for ${action}`, async () => {
      const draw = vi.fn(() => "widget");
      window.turnstile = { render: draw, remove: vi.fn(), reset: vi.fn() };
      render(<Turnstile action={action} onToken={vi.fn()} />);
      await waitFor(() => expect(draw).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
        sitekey: "0x4AAAAAAFsDBwWWCHBKJ2qf", action,
      })));
      expect(PUBLIC_TURNSTILE_SITE_KEY).toBe("0x4AAAAAAFsDBwWWCHBKJ2qf");
    });
  }

  for (const code of ["110100", "110110", "110200", "300030"]) {
    it(`revokes the token on widget error ${code}`, async () => {
      const onToken = vi.fn();
      let options: Record<string, unknown> | undefined;
      window.turnstile = { render: vi.fn((_el, opts) => { options = opts; return "widget"; }), remove: vi.fn(), reset: vi.fn() };
      render(<Turnstile action={TURNSTILE_ACTIONS.pull} onToken={onToken} />);
      await waitFor(() => expect(options).toBeDefined());
      const callback = options?.["callback"] as (token: string) => void;
      const error = options?.["error-callback"] as (code: string) => boolean;
      act(() => callback("valid-token"));
      expect(onToken).toHaveBeenLastCalledWith("valid-token");
      act(() => { error(code); });
      expect(onToken).toHaveBeenLastCalledWith(null);
    });
  }

  it("never loads or issues a token if the public key and fallback are missing", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
    const draw = vi.fn(() => "widget");
    const onToken = vi.fn();
    window.turnstile = { render: draw, remove: vi.fn(), reset: vi.fn() };
    render(<Turnstile action={TURNSTILE_ACTIONS.matchup} onToken={onToken} />);
    await waitFor(() => expect(onToken).toHaveBeenCalledWith(null));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(draw).not.toHaveBeenCalled();
    expect(onToken.mock.calls.every(([token]) => token === null)).toBe(true);
  });

  it("distinguishes key and hostname errors from transient errors", () => {
    expect(turnstileConfigurationError("110100")).toBe(true);
    expect(turnstileConfigurationError("110110")).toBe(true);
    expect(turnstileConfigurationError("110200")).toBe(true);
    expect(turnstileConfigurationError("300030")).toBe(false);
  });

  it("shows retry when a rendered check stalls and only accepts a verified callback", async () => {
    vi.useFakeTimers();
    const onToken = vi.fn();
    let options: Record<string, unknown> = {};
    const draw = vi.fn((_el, opts) => { options = opts; return "widget"; });
    window.turnstile = { render: draw, remove: vi.fn(), reset: vi.fn() };
    const view = render(<Turnstile action={TURNSTILE_ACTIONS.pull} onToken={onToken} />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(20000); });
    expect(view.getByRole("alert").textContent).toContain("couldn’t load");
    expect(onToken).toHaveBeenLastCalledWith(null);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    await act(async () => { await Promise.resolve(); });
    expect(draw).toHaveBeenCalledTimes(2);
    act(() => (options["callback"] as (token: string) => void)("verified"));
    expect(onToken).toHaveBeenLastCalledWith("verified");
    expect(view.queryByRole("alert")).toBeNull();
    act(() => (options["timeout-callback"] as () => void)());
    expect(onToken).toHaveBeenLastCalledWith(null);
    expect(view.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("retries script failure once and then exposes a manual retry", async () => {
    const onToken = vi.fn();
    const view = render(<Turnstile action={TURNSTILE_ACTIONS.pull} onToken={onToken} />);
    const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[src*="challenges.cloudflare.com"]');
    await waitFor(() => expect(scripts()).toHaveLength(1));
    const first = scripts()[0]!;
    fireEvent.error(first);
    await waitFor(() => expect(scripts()[0]).not.toBe(first));
    fireEvent.error(scripts()[0]!);
    await waitFor(() => expect(view.getByRole("alert")).toBeDefined());
    expect(scripts()).toHaveLength(0);
    expect(onToken.mock.calls.every(([token]) => token === null)).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(scripts()).toHaveLength(1));
    window.turnstile = { render: vi.fn(() => "widget"), remove: vi.fn(), reset: vi.fn() };
    fireEvent.load(scripts()[0]!);
    await waitFor(() => expect(window.turnstile?.render).toHaveBeenCalledOnce());
    scripts()[0]?.remove();
  });
});