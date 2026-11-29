import { describe, expect, it } from "vitest";
import { aiCostUsd, formatUsd } from "./aiPricing";

describe("aiCostUsd", () => {
  it("usa o preço do modelo por milhão de tokens", () => {
    // Padrão Haiku 5.5: US$ 0,10 entrada, US$ 0,50 saída
    expect(aiCostUsd(1_000_000, 1_000_000)).toBeCloseTo(0.6);
    // Opus 5.5: US$ 4 entrada, US$ 20 saída
    expect(aiCostUsd(1_000_000, 100_000, "claude-opus-5-5")).toBeCloseTo(6);
  });

  it("cai no modelo padrão para modelo desconhecido e ignora negativos", () => {
    expect(aiCostUsd(1_000_000, 0, "outro")).toBeCloseTo(0.1);
    expect(aiCostUsd(-5, -5)).toBe(0);
  });
});

describe("formatUsd", () => {
  it("formata em dólar e mostra valores muito pequenos", () => {
    expect(formatUsd(12.5).replace(/\s/g, " ")).toBe("US$ 12,50");
    expect(formatUsd(0.001)).toBe("< US$ 0,01");
    expect(formatUsd(0).replace(/\s/g, " ")).toBe("US$ 0,00");
  });
});
