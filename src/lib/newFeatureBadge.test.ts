import { beforeEach, describe, expect, it, vi } from "vitest";
import { isNewFeature, markFeatureSeen, resetSeenNewFeaturesCache } from "./newFeatureBadge";

describe("etiqueta Novo do menu", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    resetSeenNewFeaturesCache();
  });

  const day = (iso: string) => new Date(`${iso}T12:00:00`);

  it("aparece até o fim do dia da validade e some depois", () => {
    expect(isNewFeature("catalog", "2027-01-15", [], day("2026-12-10"))).toBe(true);
    expect(isNewFeature("catalog", "2027-01-15", [], new Date("2027-01-15T23:00:00"))).toBe(true);
    expect(isNewFeature("catalog", "2027-01-15", [], day("2027-01-16"))).toBe(false);
  });

  it("some quando a pessoa já abriu a tela", () => {
    expect(isNewFeature("catalog", "2027-01-15", ["catalog"], day("2026-12-10"))).toBe(false);
  });

  it("sem validade ou com data inválida não aparece", () => {
    expect(isNewFeature("catalog", undefined, [], day("2026-12-10"))).toBe(false);
    expect(isNewFeature("catalog", "amanhã", [], day("2026-12-10"))).toBe(false);
  });

  it("markFeatureSeen guarda no navegador e não repete", () => {
    markFeatureSeen("catalog");
    markFeatureSeen("catalog");
    expect(JSON.parse(localStorage.getItem("unxet.menu.seenNew") ?? "[]")).toEqual(["catalog"]);
    resetSeenNewFeaturesCache();
    markFeatureSeen("agenda");
    expect(JSON.parse(localStorage.getItem("unxet.menu.seenNew") ?? "[]")).toEqual(["catalog", "agenda"]);
  });
});
