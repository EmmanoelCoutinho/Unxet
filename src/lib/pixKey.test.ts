import { describe, expect, it } from "vitest";
import { buildPixMessage, formatPixKey, normalizePixKey } from "./pixKey";
import { pixFromText } from "./messageQuickActions";

describe("normalizePixKey", () => {
  it("CPF com ou sem máscara, conferindo os dígitos", () => {
    expect(normalizePixKey("cpf", "529.982.247-25")).toEqual({ ok: true, key: "52998224725" });
    expect(normalizePixKey("cpf", "52998224724").ok).toBe(false);
    expect(normalizePixKey("cpf", "111.111.111-11").ok).toBe(false);
  });

  it("CNPJ com ou sem máscara, conferindo os dígitos", () => {
    expect(normalizePixKey("cnpj", "11.222.333/0001-81")).toEqual({ ok: true, key: "11222333000181" });
    expect(normalizePixKey("cnpj", "11222333000180").ok).toBe(false);
  });

  it("telefone vira +55DDDNÚMERO, com ou sem o 55", () => {
    expect(normalizePixKey("phone", "(11) 91234-5678")).toEqual({ ok: true, key: "+5511912345678" });
    expect(normalizePixKey("phone", "+55 11 91234-5678")).toEqual({ ok: true, key: "+5511912345678" });
    expect(normalizePixKey("phone", "1132345678")).toEqual({ ok: true, key: "+551132345678" });
    expect(normalizePixKey("phone", "1234-5678").ok).toBe(false);
    expect(normalizePixKey("phone", "(11) 81234-5678").ok).toBe(false);
  });

  it("e-mail e chave aleatória em minúsculas", () => {
    expect(normalizePixKey("email", " Loja@Exemplo.com ")).toEqual({ ok: true, key: "loja@exemplo.com" });
    expect(normalizePixKey("email", "loja@").ok).toBe(false);
    expect(normalizePixKey("evp", "123E4567-E89B-12D3-A456-426614174000")).toEqual({
      ok: true,
      key: "123e4567-e89b-12d3-a456-426614174000",
    });
    expect(normalizePixKey("evp", "123e4567").ok).toBe(false);
  });

  it("vazio pede a chave", () => {
    expect(normalizePixKey("cpf", "  ")).toEqual({ ok: false, error: "Digite a chave Pix." });
  });
});

describe("formatPixKey", () => {
  it("põe máscara em CPF, CNPJ e telefone", () => {
    expect(formatPixKey("cpf", "52998224725")).toBe("529.982.247-25");
    expect(formatPixKey("cnpj", "11222333000181")).toBe("11.222.333/0001-81");
    expect(formatPixKey("phone", "+5511912345678")).toBe("+55 (11) 91234-5678");
    expect(formatPixKey("phone", "+551132345678")).toBe("+55 (11) 3234-5678");
    expect(formatPixKey("email", "loja@exemplo.com")).toBe("loja@exemplo.com");
  });
});

describe("buildPixMessage", () => {
  it("sai no formato que a bolha reconhece para copiar a chave", () => {
    const text = buildPixMessage({ type: "phone", key: "+5511912345678", holderName: " Loja Exemplo " });
    expect(text).toBe("Chave Pix (Telefone): +5511912345678\nLoja Exemplo");
    expect(pixFromText(text)).toEqual({ value: "+5511912345678", kind: "key" });
  });
});
