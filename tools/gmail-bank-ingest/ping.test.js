import { describe, expect, it } from "vitest";

import {
  MAX_MESSAGE_AGE_MS,
  PING_THROTTLE_MS,
  REQUEST_WINDOW_MS,
  isRequestFresh,
  isThrottled,
  isTooOldToFile,
} from "./ping.js";

/**
 * The gate on the manual trigger. Everything about the button's safety comes
 * down to this: a ping without a recent stamp must do no work.
 */
describe("isRequestFresh", () => {
  const now = new Date("2026-08-25T10:00:00Z");
  const ago = (ms) => new Date(now.getTime() - ms);

  it("accepts a stamp from just now", () => {
    expect(isRequestFresh(now, now)).toBe(true);
    expect(isRequestFresh(ago(1000), now)).toBe(true);
  });

  it("accepts up to the edge of the window and not past it", () => {
    expect(isRequestFresh(ago(REQUEST_WINDOW_MS), now)).toBe(true);
    expect(isRequestFresh(ago(REQUEST_WINDOW_MS + 1), now)).toBe(false);
  });

  it("refuses a stale stamp, which is what makes the URL safe to be public", () => {
    // Somebody poking the endpoint hours later gets nothing done.
    expect(isRequestFresh(ago(60 * 60 * 1000), now)).toBe(false);
  });

  it("refuses a household that was never stamped", () => {
    expect(isRequestFresh(null, now)).toBe(false);
    expect(isRequestFresh(undefined, now)).toBe(false);
  });

  it("refuses a stamp from the future instead of trusting it", () => {
    // The rules require the server's clock, so a future stamp means something
    // is wrong — and treating it as fresh would hold the window open forever.
    expect(isRequestFresh(new Date(now.getTime() + 1000), now)).toBe(false);
    expect(isRequestFresh(new Date("2030-01-01T00:00:00Z"), now)).toBe(false);
  });
});

describe("isThrottled", () => {
  it("lets the first ping through", () => {
    expect(isThrottled(null, 1_000_000)).toBe(false);
    expect(isThrottled(NaN, 1_000_000)).toBe(false);
  });
  it("holds pings inside the window, and lets the next one out after it", () => {
    const last = 1_000_000;
    expect(isThrottled(last, last + 1)).toBe(true);
    expect(isThrottled(last, last + PING_THROTTLE_MS - 1)).toBe(true);
    expect(isThrottled(last, last + PING_THROTTLE_MS)).toBe(false);
  });
  it("does not trust a last ping in the future", () => {
    expect(isThrottled(2_000_000, 1_000_000)).toBe(false);
  });
});

describe("isTooOldToFile", () => {
  const now = new Date("2026-12-02T10:00:00Z");
  it("files anything younger than the apps keep a resolved charge", () => {
    expect(isTooOldToFile(new Date(now.getTime() - 3600_000), now)).toBe(false);
    expect(isTooOldToFile(new Date(now.getTime() - MAX_MESSAGE_AGE_MS), now)).toBe(false);
  });
  it("skips what the 48-hour sweep may already have deleted", () => {
    expect(isTooOldToFile(new Date(now.getTime() - MAX_MESSAGE_AGE_MS - 1), now)).toBe(true);
    expect(isTooOldToFile(new Date("2026-11-27T10:00:00Z"), now)).toBe(true);
    // And it stays under that sweep, which is the whole point.
    expect(MAX_MESSAGE_AGE_MS).toBeLessThan(48 * 3600 * 1000);
  });
});
