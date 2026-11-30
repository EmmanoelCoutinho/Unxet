import { describe, expect, it } from "vitest";
import { implementationDays } from "./implementation";

describe("implementationDays", () => {
  it("conta os dias completos", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(implementationDays("2026-10-31T11:00:00Z", now)).toBe(30);
    expect(implementationDays("2026-11-30T11:00:00Z", now)).toBe(0);
    expect(implementationDays(null, now)).toBe(0);
  });
});
