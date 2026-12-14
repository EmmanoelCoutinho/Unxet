import { describe, expect, it } from "vitest";
import { METRIC_HELP, isStoryLive, viewsPerPerson } from "./metrics";

describe("viewsPerPerson", () => {
  it("divide visualizações pelo alcance com uma casa", () => {
    expect(viewsPerPerson(310, 152)).toBe(2);
    expect(viewsPerPerson(250, 100)).toBe(2.5);
    expect(viewsPerPerson(100, 100)).toBe(1);
  });

  it("sem dado ou alcance zero não tem média", () => {
    expect(viewsPerPerson(null, 100)).toBeNull();
    expect(viewsPerPerson(100, undefined)).toBeNull();
    expect(viewsPerPerson(10, 0)).toBeNull();
  });
});

describe("METRIC_HELP", () => {
  it("explica alcance e visualizações", () => {
    expect(METRIC_HELP.reach.help).toMatch(/Contas diferentes/);
    expect(METRIC_HELP.views.help).toMatch(/repetições/);
  });
});

describe("isStoryLive", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  it("no ar até 24 h depois", () => {
    expect(isStoryLive("2026-12-14T00:00:00+0000", now)).toBe(true);
    expect(isStoryLive("2026-12-13T12:00:00Z", now)).toBe(false);
    expect(isStoryLive("data ruim", now)).toBe(false);
  });
});
