import { describe, expect, it } from "vitest";
import { containsPersonalWord, isStrongPassword, passwordRules, personalWords } from "./passwordStrength";

const failing = (password: string, words: string[] = []) =>
  passwordRules(password, words).filter((r) => !r.ok).map((r) => r.id);

describe("isStrongPassword", () => {
  it("aceita senha com maiúscula, minúscula, número e especial", () => {
    expect(isStrongPassword("Ponte42rio!")).toBe(true);
    expect(isStrongPassword("C@fe7Quente")).toBe(true);
  });

  it("aponta cada regra que falta", () => {
    expect(failing("12345678")).toEqual(["upper", "lower", "symbol"]);
    expect(failing("ponte42rio")).toEqual(["upper", "symbol"]);
    expect(failing("PONTE42RIO!")).toEqual(["lower"]);
    expect(failing("PonteRio!!")).toEqual(["digit"]);
    expect(failing("Pt4!")).toEqual(["length"]);
  });

  it("senha vazia não marca nenhuma regra", () => {
    expect(passwordRules("").some((r) => r.ok)).toBe(false);
  });
});

describe("nome na senha", () => {
  const words = personalWords({ name: "João Silva", email: "joao.silva@padaria.com.br" });

  it("pega palavras do nome e do e-mail, sem acento", () => {
    expect(words).toEqual(["joao", "silva"]);
  });

  it("recusa senha com o nome, com ou sem acento e maiúscula", () => {
    expect(isStrongPassword("Joao@2024", words)).toBe(false);
    expect(isStrongPassword("XxJOÃO!9x", words)).toBe(false);
    expect(isStrongPassword("Silva#1990", words)).toBe(false);
    expect(failing("Silva#1990", words)).toEqual(["no_name"]);
  });

  it("aceita senha sem o nome", () => {
    expect(isStrongPassword("Ponte42rio!", words)).toBe(true);
  });

  it("ignora pedaços curtos do nome", () => {
    expect(personalWords({ name: "Ana de Sá" })).toEqual(["ana"]);
    expect(containsPersonalWord("Banana#12", ["ana"])).toBe(true);
  });
});
