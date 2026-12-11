import { describe, expect, it } from "vitest";

import { formRule, serviceFormInput, type ServiceForm } from "./service-form";

const base: ServiceForm = {
  name: "Gimnasio",
  aud: "20",
  usd: "",
  interval: "monthly",
  dueDay: "7",
  anchorMonth: "3",
  anchorDate: "2026-12-04",
  anchorTyping: false,
  paidWith: "debit",
};
const input = (over: Partial<ServiceForm>) => serviceFormInput({ ...base, ...over }, "es");

describe("serviceFormInput", () => {
  it("writes a monthly bill with no anchor of either kind", () => {
    expect(input({})).toMatchObject({
      name: "Gimnasio",
      amountAudCents: 2000,
      amountUsdCents: null,
      interval: "monthly",
      dueDay: 7,
      anchorMonth: null,
      anchorDate: null,
    });
  });

  it("keeps the anchor month off-monthly, and only then", () => {
    expect(input({ interval: "quarterly" })).toMatchObject({ anchorMonth: 3, anchorDate: null });
  });

  it("writes a fortnightly bill with its date, its day taken from it", () => {
    // The day field says 7 and is ignored: the rules want the anchor's day.
    expect(input({ interval: "fortnightly" })).toMatchObject({
      dueDay: 4,
      anchorDate: "2026-12-04",
      anchorMonth: null,
    });
  });

  it("saves nothing while the date field holds text that is not a date (WEB-21)", () => {
    expect(input({ interval: "fortnightly", anchorTyping: true })).toBeNull();
    expect(input({ interval: "fortnightly", anchorDate: "" })).toBeNull();
    // A half-typed date in a field that does not apply does not block.
    expect(input({ anchorTyping: true })).not.toBeNull();
  });

  it("saves nothing with no name, no price, an impossible day, or a price it cannot read", () => {
    expect(input({ name: "  " })).toBeNull();
    expect(input({ aud: "" })).toBeNull();
    expect(input({ dueDay: "32" })).toBeNull();
    expect(input({ usd: "1,2,3" })).toBeNull();
  });
});

describe("formRule", () => {
  it("is what the preview and an interval change read, even with no name yet", () => {
    expect(formRule({ ...base, name: "" })).toEqual({
      interval: "monthly",
      dueDay: 7,
      anchorMonth: null,
      anchorDate: null,
    });
  });
});
