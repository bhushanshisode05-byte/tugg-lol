// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  fail: "",
  calls: [] as string[],
  writes: [] as string[],
  pings: vi.fn(),
  stats: { total_cents: 4000, total_pulls: 3, pulls_today: 1, today_cents: 2500, countries: 1 },
  day: { total_cents: 2500, pulls: 1, countries: [{ country: "US", cents: 2500, pulls: 1 }] },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    inputValidator() {
      return this;
    },
    handler:
      (fn: any) =>
      (arg: unknown = {}) =>
        fn(arg),
  }),
}));
vi.mock("@/lib/server-utils.server", () => ({
  publicDb: () => db,
  config: () => ({ paymentsEnv: "live", aiGenerator: false }),
  liveOnly: () => true,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: db }));
vi.mock("@/lib/indexnow.server", () => ({ pingIndexNow: state.pings }));
const errorFor = (key: string) =>
  state.fail === key ? { message: "Private database detail" } : null;
const db = {
  async rpc(name: string) {
    state.calls.push(name);
    return {
      error: errorFor(name),
      data: name === "tugg_stats" ? [state.stats] : name === "tugg_day_facts" ? state.day : [],
    };
  },
  from(table: string) {
    let head = false,
      write = false;
    const resolve = () => ({
      error: errorFor(table),
      data: write ? null : head ? null : table === "recaps" ? null : [],
      count: head ? 0 : null,
    });
    const q: any = {
      select: (_s: string, opts?: { head?: boolean }) => {
        head = !!opts?.head;
        return q;
      },
      eq: () => q,
      in: () => q,
      not: () => q,
      gte: () => q,
      lt: () => q,
      order: () => q,
      limit: () => q,
      insert: () => {
        write = true;
        state.writes.push(table);
        return q;
      },
      update: () => {
        write = true;
        state.writes.push(table);
        return q;
      },
      delete: () => q,
      upsert: () => {
        write = true;
        state.writes.push(table);
        return q;
      },
      maybeSingle: async () => resolve(),
      then: (res: (value: unknown) => void) => res(resolve()),
    };
    return q;
  },
};
import { getStats, loadMatchups } from "@/lib/tugg.functions";
import { collectFacts, runRecap } from "@/lib/jobs.server";
import { getRecap } from "@/lib/recap.functions";
beforeEach(() => {
  state.fail = "";
  state.calls = [];
  state.writes = [];
  state.pings.mockReset();
});
it("public stats count 40 individual pulls across three purchases, with 25 today", async () => {
  expect(await getStats()).toMatchObject({ totalCents: 4000, totalPulls: 40, pullsToday: 25 });
});
it("day-facts counts individual units and preserves cents", async () => {
  expect(await collectFacts("2026-12-10")).toMatchObject({
    total_cents: 2500,
    pulls: 25,
    countries: [{ country: "US", cents: 2500, pulls: 25 }],
  });
});
it.each(["tugg_stats", "matchups", "rounds"])(
  "a failed %s stats read never returns zero facts",
  async (name) => {
    state.fail = name;
    await expect(getStats()).rejects.toThrow("temporarily unavailable");
  },
);
it.each(["tugg_day_facts", "tugg_day_matchups", "rounds"])(
  "a failed %s daily read never writes or pings a recap",
  async (name) => {
    state.fail = name;
    await expect(runRecap({ day: "2026-12-10" })).rejects.toThrow("temporarily unavailable");
    expect(state.writes).not.toContain("recaps");
    expect(state.pings).not.toHaveBeenCalled();
  },
);
it("an unavailable matchup list fails instead of pretending the site is empty", async () => {
  state.fail = "matchups";
  await expect(loadMatchups()).rejects.toThrow();
});
it("an unavailable recap archive fails instead of showing no recap", async () => {
  state.fail = "recaps";
  await expect(getRecap({ data: {} })).rejects.toThrow("temporarily unavailable");
});
