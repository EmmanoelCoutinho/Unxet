import { describe, expect, it } from "vitest";
import { buildPixMessage, formatPixKey, maskPixKeyInput, normalizePixKey } from "./pixKey";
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

describe("maskPixKeyInput", () => {
  it("CPF vai ganhando a máscara enquanto digita e para em 11 dígitos", () => {
    expect(maskPixKeyInput("cpf", "529")).toBe("529");
    expect(maskPixKeyInput("cpf", "5299")).toBe("529.9");
    expect(maskPixKeyInput("cpf", "5299822")).toBe("529.982.2");
    expect(maskPixKeyInput("cpf", "5299822472")).toBe("529.982.247-2");
    expect(maskPixKeyInput("cpf", "529982247255555")).toBe("529.982.247-25");
  });

  it("CNPJ vai ganhando a máscara e para em 14 dígitos", () => {
    expect(maskPixKeyInput("cnpj", "112")).toBe("11.2");
    expect(maskPixKeyInput("cnpj", "112223330")).toBe("11.222.333/0");
    expect(maskPixKeyInput("cnpj", "11222333000181999")).toBe("11.222.333/0001-81");
  });

  it("telefone celular, fixo e colado com +55", () => {
    expect(maskPixKeyInput("phone", "9")).toBe("(9");
    expect(maskPixKeyInput("phone", "919")).toBe("(91) 9");
    expect(maskPixKeyInput("phone", "9132345678")).toBe("(91) 3234-5678");
    expect(maskPixKeyInput("phone", "91987654321")).toBe("(91) 98765-4321");
    expect(maskPixKeyInput("phone", "+55 91 98765-4321")).toBe("(91) 98765-4321");
    expect(maskPixKeyInput("phone", "")).toBe("");
  });

  it("e-mail e chave aleatória não mudam", () => {
    expect(maskPixKeyInput("email", "Loja@Exemplo.com")).toBe("Loja@Exemplo.com");
    expect(maskPixKeyInput("evp", "123e4567-e89b")).toBe("123e4567-e89b");
  });

  it("o valor mascarado continua válido", () => {
    expect(normalizePixKey("phone", maskPixKeyInput("phone", "91987654321")).ok).toBe(true);
    expect(normalizePixKey("cpf", maskPixKeyInput("cpf", "52998224725")).ok).toBe(true);
  });
});

describe("buildPixMessage", () => {
  it("sai no formato que a bolha reconhece para copiar a chave", () => {
    const text = buildPixMessage({ type: "phone", key: "+5511912345678", holderName: " Loja Exemplo " });
    expect(text).toBe("Chave Pix (Telefone): +5511912345678\nLoja Exemplo");
    expect(pixFromText(text)).toEqual({ value: "+5511912345678", kind: "key" });
  });
});
