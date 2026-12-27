// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ imports: 0, fail: true, fetch: vi.fn() }));
vi.mock("@/lib/error-capture", () => ({ consumeLastCapturedError: () => null }));
vi.mock("@/lib/error-page", () => ({ renderErrorPage: () => "unavailable" }));
beforeEach(() => {
  vi.resetModules();
  state.imports = 0;
  state.fail = false;
  state.fetch.mockReset().mockResolvedValue(new Response("ok"));
  vi.doMock("@tanstack/react-start/server-entry", () => {
    state.imports++;
    return { default: { fetch: state.fetch } };
  });
});
it("caches a finished entry and handles subsequent requests", async () => {
  const { default: server } = await import("@/server");
  expect((await server.fetch(new Request("http://localhost/"), {}, {})).status).toBe(200);
  expect((await server.fetch(new Request("http://localhost/"), {}, {})).status).toBe(200);
  expect(state.imports).toBe(1);
  expect(state.fetch).toHaveBeenCalledTimes(2);
});
it("an import failure returns the normal error page, not a leaked exception", async () => {
  vi.resetModules();
  vi.doUnmock("@tanstack/react-start/server-entry");
  vi.doMock("@tanstack/react-start/server-entry", () => {
    throw new Error("import failure");
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { default: server } = await import("@/server");
  const response = await server.fetch(new Request("http://localhost/"), {}, {});
  expect(response.status).toBe(500);
  expect(await response.text()).toBe("unavailable");
  vi.doMock("@tanstack/react-start/server-entry", () => ({ default: { fetch: state.fetch } }));
  expect((await server.fetch(new Request("http://localhost/"), {}, {})).status).toBe(200);
  log.mockRestore();
});
