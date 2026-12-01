import { describe, expect, it } from "vitest";

import vectors from "../../../../shared/card-statement-vectors.json";
import {
  addMonthsKeepingDay,
  clampToStatement,
  firstProposal,
  isPastClosing,
  nextStatementProposal,
} from "./statements";

// The Swift twin (CardLogic) runs the same file in CardVectorsTests.swift.
describe("statement windows (shared/card-statement-vectors.json)", () => {
  it("addMonthsKeepingDay", () => {
    expect(vectors.addMonthsKeepingDay.length).toBeGreaterThan(2);
    const wrong = vectors.addMonthsKeepingDay
      .map((c) => [c.name, addMonthsKeepingDay(c.date, c.months), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });

  it("nextStatementProposal", () => {
    expect(vectors.nextStatementProposal.length).toBeGreaterThan(2);
    const wrong = vectors.nextStatementProposal
      .map((c) => [c.name, nextStatementProposal(c.previous), c.expected] as const)
      .filter(([, got, expected]) => JSON.stringify(got) !== JSON.stringify(expected));
    expect(wrong).toEqual([]);
  });

  it("firstProposal", () => {
    expect(vectors.firstProposal.length).toBeGreaterThan(2);
    const wrong = vectors.firstProposal
      .map((c) => [c.name, firstProposal(c.today), c.expected] as const)
      .filter(([, got, expected]) => JSON.stringify(got) !== JSON.stringify(expected));
    expect(wrong).toEqual([]);
  });

  it("isPastClosing", () => {
    expect(vectors.isPastClosing.length).toBeGreaterThan(2);
    const wrong = vectors.isPastClosing
      .map((c) => [c.name, isPastClosing(c.today, c.statement), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });

  it("clampToStatement", () => {
    expect(vectors.clampToStatement.length).toBeGreaterThan(2);
    const wrong = vectors.clampToStatement
      .map((c) => [c.name, clampToStatement(c.today, c.statement), c.expected])
      .filter(([, got, expected]) => got !== expected);
    expect(wrong).toEqual([]);
  });
});
