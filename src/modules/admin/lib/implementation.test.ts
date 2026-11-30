import { describe, expect, it } from "vitest";
import { implementationDays, suggestImplementationEmail } from "./implementation";

describe("suggestImplementationEmail", () => {
  it("tira acentos, espaços e símbolos do nome da empresa", () => {
    expect(suggestImplementationEmail("Clínica São João & Cia.")).toBe(
      "implantacao+clinicasaojoaocia@unxet.com.br",
    );
  });

  it("sem nome, não sugere nada", () => {
    expect(suggestImplementationEmail(" & ")).toBe("");
  });
});

describe("implementationDays", () => {
  it("conta os dias completos", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(implementationDays("2026-10-31T11:00:00Z", now)).toBe(30);
    expect(implementationDays("2026-11-30T11:00:00Z", now)).toBe(0);
    expect(implementationDays(null, now)).toBe(0);
  });
});
