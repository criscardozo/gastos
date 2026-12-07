import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/service-due-vectors.json";
import {
  dueCountInMonth,
  monthTotals,
  nextDueDate,
  serviceStatuses,
  type DueRule,
  type ServiceLike,
} from "./services";

// The JSON's `interval` is a plain string; the vectors are the contract, so a
// typo there should fail the cases, not the compile.
const rule = (r: object) => r as DueRule;

describe("service due dates (shared/service-due-vectors.json)", () => {
  it("nextDueDate runs every case", () => {
    expect(vectors.nextDueDate.cases.length).toBeGreaterThan(5);
    const wrong = vectors.nextDueDate.cases
      .map((c) => [c.name, nextDueDate(rule(c.rule), c.today), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });

  it("dueCountInMonth runs every case", () => {
    expect(vectors.dueCountInMonth.cases.length).toBeGreaterThan(3);
    const wrong = vectors.dueCountInMonth.cases
      .map((c) => [c.name, dueCountInMonth(rule(c.rule), c.year, c.month), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });

  it("monthTotals runs every case", () => {
    expect(vectors.monthTotals.cases.length).toBeGreaterThan(1);
    for (const c of vectors.monthTotals.cases) {
      const services = c.services as unknown as ServiceLike[];
      const statuses = serviceStatuses(services, c.expenses, c.year, c.month);
      expect([c.name, monthTotals(services, statuses)]).toEqual([c.name, c.expected]);
    }
  });
});
