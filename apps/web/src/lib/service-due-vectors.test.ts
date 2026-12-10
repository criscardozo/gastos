import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/service-due-vectors.json";
import {
  dueCountInMonth,
  monthTotals,
  nextDueDate,
  serviceStatuses,
  unmatchedServiceExpenses,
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

  it("serviceStatuses runs every case", () => {
    expect(vectors.statuses.cases.length).toBeGreaterThan(3);
    for (const c of vectors.statuses.cases) {
      const services = c.services as unknown as ServiceLike[];
      const statuses = serviceStatuses(services, c.expenses, c.year, c.month);
      const got = Object.fromEntries(
        services.map((s) => {
          const st = statuses.get(s.id)!;
          return [
            s.id,
            {
              dueCount: st.dueCount,
              landed: st.landed,
              waiting: st.waiting,
              chargeId: st.charge?.id ?? null,
              differenceCents: st.differenceCents,
            },
          ];
        }),
      );
      expect([c.name, got]).toEqual([c.name, c.expected]);
    }
  });

  it("unmatchedServiceExpenses runs every case", () => {
    for (const c of vectors.unmatched.cases) {
      const services = c.services as unknown as ServiceLike[];
      const got = unmatchedServiceExpenses(services, c.expenses).map((e) => e.id);
      expect([c.name, got]).toEqual([c.name, c.expected]);
    }
  });
});
