import { describe, expect, it } from "vitest";
import { buildOlxAd, olxAdProblems, olxErrorText, olxPhone, parseAdState, parseImportResponse } from "./olxAd.ts";

const apartment = {
  name: "Apartamento 2 quartos no Centro",
  price: 350000.5,
  description: "Andar alto, sol da manhã.",
  attributes: {
    negocio: "venda",
    tipo: "apartamento",
    quartos: 2,
    banheiros: 0,
    vagas: 7,
    area_util: 70.4,
    iptu: 0,
    condominio: 480,
    cep: "66050000",
    caracteristicas: ["piscina", "varanda", "elevador", "churrasqueira"],
  },
};
const company = { phone: "5591980466347" };
const images = ["https://x.supabase.co/a.jpg", "https://x.supabase.co/b.jpg"];

describe("olxPhone", () => {
  it("tira o 55 e aceita 10 ou 11 números", () => {
    expect(olxPhone("5591980466347")).toBe("91980466347");
    expect(olxPhone("(91) 3222-1111")).toBe("9132221111");
    expect(olxPhone("12345")).toBeNull();
    expect(olxPhone(null)).toBeNull();
  });
});

describe("olxAdProblems", () => {
  it("imóvel completo pode ir", () => {
    expect(olxAdProblems(apartment, company, 2)).toEqual([]);
  });

  it("lista o que falta", () => {
    const problems = olxAdProblems(
      { name: "A", price: null, description: null, attributes: { tipo: "casa" } },
      { phone: "" },
      0,
    );
    expect(problems).toEqual([
      "Escolha o negócio: venda ou aluguel.",
      "Informe o número de quartos.",
      'Informe o preço. A OLX não aceita "Sob consulta".',
      "Informe o CEP do imóvel.",
      "O nome do imóvel precisa ter pelo menos 2 letras.",
      "Coloque pelo menos uma foto.",
      "Cadastre o telefone com DDD em Configurações > Dados da empresa. Ele vai no anúncio.",
    ]);
  });

  it("temporada ainda não vai", () => {
    const problems = olxAdProblems({ ...apartment, attributes: { ...apartment.attributes, negocio: "temporada" } }, company, 1);
    expect(problems).toEqual(["Imóvel de temporada ainda não vai para a OLX pelo Unxet."]);
  });

  it("terreno não pede quartos", () => {
    const land = { ...apartment, attributes: { negocio: "venda", tipo: "terreno", cep: "66050000" } };
    expect(olxAdProblems(land, company, 1)).toEqual([]);
  });
});

describe("buildOlxAd", () => {
  it("monta apartamento com os códigos da OLX", () => {
    expect(buildOlxAd("UX12", apartment, company, images)).toEqual({
      id: "UX12",
      operation: "insert",
      category: 1020,
      subject: "Apartamento 2 quartos no Centro",
      body: "Andar alto, sol da manhã.",
      phone: 91980466347,
      type: "s",
      price: 350001,
      zipcode: "66050000",
      params: {
        apartment_type: "1",
        rooms: "2",
        garage_spaces: "5",
        size: "70",
        condominio: "480",
        apartment_features: ["4"],
        apartment_complex_features: ["7", "2"],
      },
      images,
    });
  });

  it("aluguel de casa em condomínio, sem descrição usa o resumo", () => {
    const ad = buildOlxAd(
      "UX13",
      {
        name: "Casa",
        price: 2500,
        description: null,
        attributes: { negocio: "aluguel", tipo: "casa_condominio", quartos: 3, banheiros: 2, cep: "66050000", caracteristicas: ["churrasqueira", "aceita_pet"] },
      },
      company,
      [images[0], images[0]],
      ["Casa em condomínio · 3 quartos", "Banheiros: 2"],
    );
    expect(ad.type).toBe("u");
    expect(ad.category).toBe(1040);
    expect(ad.body).toBe("Casa em condomínio · 3 quartos\nBanheiros: 2");
    expect(ad.params).toEqual({
      home_type: "3",
      rooms: "3",
      bathrooms: "2",
      home_features: ["6"],
      home_complex_features: ["4"],
    });
    expect(ad.images).toEqual([images[0]]);
  });

  it("terreno não manda quartos nem vagas", () => {
    const ad = buildOlxAd(
      "UX14",
      { name: "Lote", price: 90000, description: "Plano", attributes: { negocio: "venda", tipo: "terreno", vagas: 2, quartos: 1, area_total: 360, cep: "66050000" } },
      company,
      images,
    );
    expect(ad.category).toBe(1100);
    expect(ad.params).toEqual({ re_land_type: "1", size: "360" });
  });

  it("recusa imóvel incompleto", () => {
    expect(() => buildOlxAd("UX1", { ...apartment, price: null }, company, images)).toThrow(/preço/);
  });
});

describe("respostas da OLX", () => {
  it("importação aceita devolve o token", () => {
    expect(parseImportResponse({ token: "06fb235e", statusCode: 0, errors: [] })).toEqual({ ok: true, token: "06fb235e" });
  });

  it("erro de validação vira frase", () => {
    expect(
      parseImportResponse({ token: null, statusCode: -4, errors: [{ id: "UX1", messages: [{ category: "NO_REGION" }] }] }),
    ).toEqual({ ok: false, error: "A OLX não reconheceu o CEP do imóvel." });
    expect(parseImportResponse({ statusCode: -6 })).toEqual({
      ok: false,
      error: "A conta da OLX não tem permissão para anunciar por integração. É preciso um plano profissional para empresas na OLX.",
    });
    expect(parseImportResponse({})).toEqual({ ok: false, error: "A OLX não aceitou o envio. Tente de novo." });
  });

  it("situação do anúncio", () => {
    expect(parseAdState({ status: "accepted", list_id: "8000005", url: "http://www.olx.com.br/vi/8000005.htm" }, "insert")).toEqual({
      state: "published",
      listId: "8000005",
      url: "https://www.olx.com.br/vi/8000005.htm",
    });
    expect(parseAdState({ status: "accepted", url: "https://evil.com/x" }, "insert")).toEqual({
      state: "published",
      listId: null,
      url: null,
    });
    expect(parseAdState({ status: "accepted" }, "delete")).toEqual({ state: "removed" });
    expect(parseAdState({ status: "deleted" }, "insert")).toEqual({ state: "removed" });
    expect(parseAdState({ status: "refused", message: [{ error: "REFUSED_SUSPECT_PRICE" }] }, "insert")).toEqual({
      state: "refused",
      error: "A OLX recusou o preço do anúncio.",
    });
    expect(parseAdState({ status: "queued" }, "insert")).toEqual({ state: "waiting" });
    expect(parseAdState(undefined, "insert")).toEqual({ state: "waiting" });
  });

  it("código desconhecido aparece curto", () => {
    expect(olxErrorText("XYZ")).toBe("A OLX recusou o anúncio (XYZ).");
    expect(olxErrorText("")).toBe("A OLX recusou o anúncio.");
  });
});
