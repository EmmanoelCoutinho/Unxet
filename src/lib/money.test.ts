import { describe, expect, it } from "vitest";
import { maskMoneyInput, moneyInput, parseMoney } from "./money";

describe("parseMoney", () => {
  it("aceita os formatos brasileiros e o ponto decimal", () => {
    expect(parseMoney("199,90")).toBe(199.9);
    expect(parseMoney("1.299,90")).toBe(1299.9);
    expect(parseMoney("199.90")).toBe(199.9);
    expect(parseMoney("R$ 50")).toBe(50);
    expect(parseMoney("1.299")).toBe(1299);
    expect(parseMoney("12.000.000")).toBe(12000000);
    expect(parseMoney("1.5")).toBe(1.5);
    expect(parseMoney("  ")).toBeNull();
    expect(parseMoney("abc")).toBeNaN();
  });
});

describe("moneyInput", () => {
  it("volta para vírgula", () => {
    expect(moneyInput(199.9)).toBe("199,90");
    expect(moneyInput(1299.9)).toBe("1.299,90");
    expect(parseMoney(moneyInput(1299.9))).toBe(1299.9);
    expect(moneyInput(null)).toBe("");
  });
});

describe("maskMoneyInput", () => {
  it("os dois últimos números são os centavos", () => {
    expect(maskMoneyInput("18900")).toBe("189,00");
    expect(maskMoneyInput("1")).toBe("0,01");
    expect(maskMoneyInput("129990")).toBe("1.299,90");
  });

  it("ignora o que não é número e reformata o que já estava no campo", () => {
    expect(maskMoneyInput("R$ 189,00")).toBe("189,00");
    expect(maskMoneyInput("189,005")).toBe("1.890,05");
    expect(maskMoneyInput("1.299,9")).toBe("129,99");
  });

  it("vazio continua vazio e só zeros vira 0,00", () => {
    expect(maskMoneyInput("")).toBe("");
    expect(maskMoneyInput("abc")).toBe("");
    expect(maskMoneyInput("000")).toBe("0,00");
  });

  it("parseMoney lê de volta", () => {
    expect(parseMoney(maskMoneyInput("129990"))).toBe(1299.9);
  });
});
