import { describe, expect, it } from "vitest";

import { keepUntouchedDate } from "./add-row-date";

describe("keepUntouchedDate", () => {
  const today = "2026-12-01";

  it("keeps an untouched date empty, so it still means today tomorrow", () => {
    const stored = { amount: "", date: "" };
    const next = { amount: "1", date: today };
    expect(keepUntouchedDate(stored, next, today)).toEqual({ amount: "1", date: "" });
  });

  it("stores a date the person picked", () => {
    const stored = { amount: "12", date: "" };
    const next = { amount: "12", date: "2026-11-28" };
    expect(keepUntouchedDate(stored, next, today).date).toBe("2026-11-28");
  });

  it("keeps a picked date while other fields change", () => {
    const stored = { amount: "12", date: "2026-11-28" };
    const next = { amount: "125", date: "2026-11-28" };
    expect(keepUntouchedDate(stored, next, "2026-11-28").date).toBe("2026-11-28");
  });
});
