import { describe, expect, it } from "vitest";
import { instagramApiEnabled, isGraphId, metaErrorMessage, pickInsights, productCodeFromCaption } from "./instagramGraph.ts";

describe("productCodeFromCaption", () => {
  it("acha o código no fim da legenda", () => {
    expect(productCodeFromCaption("Casa linda\n📲 WhatsApp\nCód. 12\n#imoveis")).toBe(12);
    expect(productCodeFromCaption("cod 7")).toBe(7);
    expect(productCodeFromCaption("Cód.3")).toBe(3);
  });

  it("sem código devolve null", () => {
    expect(productCodeFromCaption("Casa linda")).toBeNull();
    expect(productCodeFromCaption(null)).toBeNull();
  });
});

describe("isGraphId", () => {
  it("só aceita números", () => {
    expect(isGraphId("17895695668004550")).toBe(true);
    expect(isGraphId("123/../me")).toBe(false);
    expect(isGraphId("")).toBe(false);
    expect(isGraphId(123)).toBe(false);
  });
});

describe("pickInsights", () => {
  it("lê total_value e values e ignora o resto", () => {
    const body = {
      data: [
        { name: "reach", total_value: { value: 120 } },
        { name: "saved", values: [{ value: 4 }] },
        { name: "impressions", values: [{ value: 999 }] },
        { name: "views", total_value: { value: "x" } },
      ],
    };
    expect(pickInsights(body)).toEqual({ reach: 120, views: null, saved: 4, shares: null, total_interactions: null });
  });

  it("resposta vazia vira tudo null", () => {
    expect(pickInsights({})).toEqual({ reach: null, views: null, saved: null, shares: null, total_interactions: null });
  });
});

describe("metaErrorMessage", () => {
  it("traduz os erros comuns", () => {
    expect(metaErrorMessage({ error: { code: 190 } }, "x")).toMatch(/expirou/);
    expect(metaErrorMessage({ error: { code: 10 } }, "x")).toMatch(/permissão/);
    expect(metaErrorMessage({ error: { code: 4 } }, "x")).toMatch(/pausa/);
    expect(metaErrorMessage({ error: { code: 9, error_subcode: 2207042 } }, "x")).toMatch(/limite de posts/);
    expect(metaErrorMessage({ error: { code: 10, error_subcode: 2534022 } }, "x")).toMatch(/uma mensagem por comentário/);
  });

  it("erro desconhecido usa a mensagem padrão", () => {
    expect(metaErrorMessage({ error: { code: 1 } }, "Falhou.")).toBe("Falhou.");
    expect(metaErrorMessage(null, "Falhou.")).toBe("Falhou.");
  });
});

describe("instagramApiEnabled", () => {
  it("fica desligado só na produção", () => {
    expect(instagramApiEnabled("https://karmtrldanuxqisgzlhk.supabase.co")).toBe(false);
    expect(instagramApiEnabled("https://ketolvqnptmdczkzrqba.supabase.co")).toBe(true);
    expect(instagramApiEnabled("http://kong:8000")).toBe(true);
  });
});
