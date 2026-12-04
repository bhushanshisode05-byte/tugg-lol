import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => <a href={to} {...props} />,
  ClientOnly: () => null,
}));
vi.mock("@/components/tugg/PaymentTestModeBanner", () => ({ PaymentTestModeBanner: () => null }));
vi.mock("@/components/tugg/PaymentProviderText", () => ({ PaymentProviderText: () => null, PullOfferText: () => null }));

import { Shell } from "@/components/tugg/Shell";

afterEach(cleanup);

it.each([
  ["Leaders", "/leaderboards"],
  ["Hall of Fame", "/hall-of-fame"],
  ["Recap", "/recap"],
  ["Stats", "/stats"],
  ["Rules", "/rules"],
  ["+ Create", "/create"],
])("opens the header sheet and closes it when %s is selected", (name, href) => {
  render(<Shell><div /></Shell>);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const dialog = screen.getByRole("dialog", { name: "tugg." });
  const link = within(dialog).getByRole("link", { name });
  expect(link).toHaveAttribute("href", href);
  fireEvent.click(link);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("closes the sheet with Escape", () => {
  render(<Shell><div /></Shell>);
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});