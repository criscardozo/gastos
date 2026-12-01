import { afterEach, describe, expect, it, vi } from "vitest";

import vectors from "../../../../shared/usd-ars-rate-vectors.json";
import { fetchStatementRate, resolveRate } from "./usd-rate";

// The Swift twin (UsdArsRate.resolve) runs the same file in CardVectorsTests.swift.
describe("which rate values a statement (shared/usd-ars-rate-vectors.json)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs every case, and there are cases to run", async () => {
    expect(vectors.cases.length).toBeGreaterThan(2);
    const wrong = [];
    for (const c of vectors.cases) {
      const responses: Record<string, string | undefined> = c.responses;
      const requests: string[] = [];
      // A URL the case does not list does not answer: the network error the
      // real fetch would throw.
      vi.stubGlobal("fetch", async (url: string) => {
        requests.push(url);
        const body = responses[url];
        if (body === undefined) throw new TypeError("fetch failed");
        return { ok: true, json: async () => JSON.parse(body) as unknown };
      });
      const resolved = resolveRate(await fetchStatementRate(c.closingDate, c.today), c.fallback);
      const got = {
        rate: resolved === null ? null : { rate: resolved.rate, origin: resolved.origin },
        requests,
      };
      const expected = { rate: c.expected, requests: c.requests };
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push([c.name, got, expected]);
    }
    expect(wrong).toEqual([]);
  });
});
