import { describe, expect, it } from "vitest";
import {
  INSTAGRAM_CAPTION_MAX,
  buildInstagramCaption,
  captionHasCode,
  instagramHashtags,
  productCodeLabel,
  rewrittenCaptionProblem,
} from "./instagramPost.ts";

const house = {
  name: "Casa no Umarizal",
  price: 650000,
  description: "Casa ampla, com quintal e área gourmet.",
  code: 12,
  attributes: {
    negocio: "venda",
    tipo: "casa",
    quartos: 3,
    vagas: 2,
    area_util: 180,
    bairro: "Umarizal",
    cidade: "Belém",
    cep: "66000000",
  },
};

const company = { name: "Imobiliária Pará", phone: "5591980466347" };

describe("buildInstagramCaption", () => {
  it("monta título, negócio e preço, destaques, descrição, WhatsApp, código e hashtags", () => {
    const caption = buildInstagramCaption({ product: house, segment: "real_estate", company });
    expect(caption).toContain("Casa no Umarizal");
    expect(caption).toContain("À venda: R$ 650.000,00");
    expect(caption).toContain("3 quartos");
    expect(caption).toContain("2 vagas");
    expect(caption).toContain("Umarizal, Belém");
    expect(caption).toContain("Casa ampla, com quintal");
    expect(caption).toContain("WhatsApp: (91) 98046-6347");
    expect(caption).toContain("Cód. 12");
    expect(caption).toMatch(/#imoveis\b/);
    expect(caption).toMatch(/#imovelavenda\b/);
    expect(caption).toMatch(/#belem\b/);
    expect(caption).toMatch(/#umarizal\b/);
    // CEP é privado
    expect(caption).not.toContain("66000000");
  });

  it("aluguel sai com /mês e sem preço vira Sob consulta", () => {
    const rent = buildInstagramCaption({
      product: { ...house, price: 2500, attributes: { ...house.attributes, negocio: "aluguel" } },
      segment: "real_estate",
      company,
    });
    expect(rent).toContain("Para alugar: R$ 2.500,00/mês");
    expect(rent).toMatch(/#imovelparaalugar\b/);

    const noPrice = buildInstagramCaption({ product: { ...house, price: null }, segment: "real_estate", company });
    expect(noPrice).toContain("Sob consulta");
  });

  it("sem telefone chama para o Direct", () => {
    const caption = buildInstagramCaption({ product: house, segment: "real_estate", company: { name: "X", phone: null } });
    expect(caption).toContain("Direct");
    expect(caption).not.toContain("WhatsApp:");
  });

  it("veículos e segmento geral usam os próprios campos e hashtags", () => {
    const car = buildInstagramCaption({
      product: {
        name: "Onix LT",
        price: 72000,
        description: null,
        code: 3,
        attributes: { tipo: "carro", marca: "Chevrolet", modelo: "Onix", ano: 2022, km: 30000, cambio: "manual" },
      },
      segment: "vehicles",
      company,
    });
    expect(car).toContain("2022");
    expect(car).toContain("30.000 km");
    expect(car).toMatch(/#chevrolet\b/);
    expect(car).not.toContain("À venda");

    const general = buildInstagramCaption({
      product: { name: "Bolo de pote", price: 12, description: "Sabor ninho.", code: 1, attributes: {} },
      segment: "general",
      company,
    });
    expect(general).toContain("R$ 12,00");
    expect(general).toMatch(/#imobiliariapara\b/);
  });

  it("nunca passa de 2.200 caracteres e mantém código e hashtags no fim", () => {
    const caption = buildInstagramCaption({
      product: { ...house, description: "Muito espaço. ".repeat(400) },
      segment: "real_estate",
      company,
    });
    expect(caption.length).toBeLessThanOrEqual(INSTAGRAM_CAPTION_MAX);
    expect(caption).toContain("Cód. 12");
    expect(caption).toMatch(/#imoveis\b/);
    expect(caption).toContain("…");
  });

  it("tira asterisco do nome (o Instagram não usa negrito do WhatsApp)", () => {
    const caption = buildInstagramCaption({ product: { ...house, name: "*Casa* top" }, segment: "real_estate", company });
    expect(caption).toContain("Casa top");
    expect(caption).not.toContain("*");
  });
});

describe("instagramHashtags", () => {
  it("sem acento, sem repetir e no máximo 12", () => {
    const tags = instagramHashtags({ product: house, segment: "real_estate", companyName: "São João Imóveis" });
    expect(tags.length).toBeLessThanOrEqual(12);
    expect(new Set(tags).size).toBe(tags.length);
    for (const tag of tags) expect(tag).toMatch(/^#[a-z0-9]{2,30}$/);
    expect(tags).toContain("#saojoaoimoveis");
  });
});

describe("productCodeLabel", () => {
  it("formata o código", () => {
    expect(productCodeLabel(12)).toBe("Cód. 12");
  });
});

describe("rewrittenCaptionProblem", () => {
  const original = buildInstagramCaption({ product: house, segment: "real_estate", company });

  it("aceita texto que mantém código, preço e WhatsApp", () => {
    const rewritten = `Seu novo lar no Umarizal! À venda por R$ 650.000,00.\nWhatsApp: (91) 98046-6347\nCód. 12\n#imoveis`;
    expect(rewrittenCaptionProblem({ original, rewritten, code: 12, priceText: "R$ 650.000,00", phoneText: "(91) 98046-6347" })).toBeNull();
  });

  it("recusa quando some o código, o preço ou o WhatsApp, ou fica longo/vazio", () => {
    const base = { original, code: 12, priceText: "R$ 650.000,00", phoneText: "(91) 98046-6347" };
    expect(rewrittenCaptionProblem({ ...base, rewritten: "R$ 650.000,00 (91) 98046-6347" })).toMatch(/código/);
    expect(rewrittenCaptionProblem({ ...base, rewritten: "Cód. 12 (91) 98046-6347 R$ 600.000,00" })).toMatch(/preço/);
    expect(rewrittenCaptionProblem({ ...base, rewritten: "Cód. 12 R$ 650.000,00" })).toMatch(/WhatsApp/);
    expect(rewrittenCaptionProblem({ ...base, rewritten: "   " })).toMatch(/vazia/);
    expect(rewrittenCaptionProblem({ ...base, rewritten: `Cód. 12 R$ 650.000,00 (91) 98046-6347 ${"a".repeat(2200)}` })).toMatch(/2\.200/);
  });

  it("aceita Cód. 120 só se o código for 120 (não confunde com 12)", () => {
    expect(
      rewrittenCaptionProblem({ original, rewritten: "Cód. 120 R$ 650.000,00 (91) 98046-6347", code: 12, priceText: "R$ 650.000,00", phoneText: "(91) 98046-6347" }),
    ).toMatch(/código/);
  });
});

describe("captionHasCode", () => {
  it("aceita variações do código e recusa outro número", () => {
    expect(captionHasCode("Cód. 12", 12)).toBe(true);
    expect(captionHasCode("cod 12", 12)).toBe(true);
    expect(captionHasCode("Cód.12\n#casa", 12)).toBe(true);
    expect(captionHasCode("Cód. 123", 12)).toBe(false);
    expect(captionHasCode("Casa linda", 12)).toBe(false);
  });
});

describe("rewrittenCaptionProblem: valor inventado", () => {
  it("recusa valor em reais que não estava na legenda", () => {
    const original = "Casa\n💰 Sob consulta\nCód. 3";
    const rewritten = "Casa por apenas R$ 499.000!\nCód. 3";
    expect(rewrittenCaptionProblem({ original, rewritten, code: 3, priceText: null, phoneText: null })).toMatch(/valor/);
  });

  it("aceita o mesmo valor que já estava, mesmo seguido de pontuação", () => {
    const original = "Casa\n💰 R$ 650.000,00\nCód. 3";
    const rewritten = "Linda casa por R$ 650.000,00.\nCód. 3";
    expect(rewrittenCaptionProblem({ original, rewritten, code: 3, priceText: "R$ 650.000,00", phoneText: null })).toBeNull();
  });
});
