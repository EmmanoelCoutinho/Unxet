import { describe, expect, it } from "vitest";
import { buildSupportWhatsappUrl } from "./supportWhatsapp";

describe("buildSupportWhatsappUrl", () => {
  it("monta o link do wa.me com a mensagem e o nome da empresa", () => {
    expect(buildSupportWhatsappUrl("+55 (11) 98765-4321", "Clínica Sol")).toBe(
      `https://wa.me/5511987654321?text=${encodeURIComponent(
        "Olá! Sou da empresa Clínica Sol e preciso de ajuda com a Unxet.",
      )}`,
    );
  });

  it("usa a mensagem genérica sem empresa", () => {
    expect(buildSupportWhatsappUrl("5511987654321")).toContain(
      encodeURIComponent("Olá! Preciso de ajuda com a Unxet."),
    );
  });

  it("não monta link sem número válido", () => {
    expect(buildSupportWhatsappUrl("")).toBeNull();
    expect(buildSupportWhatsappUrl("123")).toBeNull();
  });
});
