import { describe, expect, it } from "vitest";
import {
  SEGMENTS,
  attributeLines,
  attributeSummary,
  filterToolProperties,
  matchesFilters,
  databaseFilters,
  normalizeAttributes,
  normalizeSegment,
  priceSuffix,
  rejectedAttributeFields,
  segmentFields,
  segmentInfo,
} from "./catalogSegments";

describe("segmentos", () => {
  it("tem os 4 segmentos e o padrão para valor desconhecido", () => {
    expect(SEGMENTS).toEqual(["general", "real_estate", "vehicles", "fashion"]);
    expect(normalizeSegment("real_estate")).toBe("real_estate");
    expect(normalizeSegment("x")).toBe("general");
    expect(normalizeSegment(null)).toBe("general");
  });

  it("imobiliária chama os produtos de imóveis", () => {
    expect(segmentInfo("real_estate")).toMatchObject({ label: "Imobiliária", plural: "Imóveis", singular: "imóvel" });
    expect(segmentInfo("general").plural).toBe("Produtos");
    expect(segmentFields("general")).toEqual([]);
  });

  it("campo privado só o CEP (a busca no banco, catalog_attributes_text, tira esta mesma lista)", () => {
    const privados = SEGMENTS.flatMap((s) => segmentFields(s)).filter((f) => f.private).map((f) => f.key);
    expect(privados).toEqual(["cep"]);
  });

  it("chaves de campo não se repetem dentro do segmento", () => {
    for (const segment of SEGMENTS) {
      const keys = segmentFields(segment).map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("rejectedAttributeFields", () => {
  it("aponta o que foi preenchido e seria descartado, com a faixa aceita", () => {
    expect(
      rejectedAttributeFields("real_estate", {
        quartos: "51",
        area_util: "99999999999,999",
        cep: "123",
        bairro: "Centro",
        suites: "",
        vagas: "2",
      }),
    ).toEqual([
      { key: "quartos", label: "Quartos", hint: "use um número inteiro entre 0 e 50" },
      { key: "area_util", label: "Área útil (m²)", hint: "use um número entre 1 e 10.000.000" },
      { key: "cep", label: "CEP", hint: "use os 8 números do CEP" },
    ]);
  });

  it("vazio ou válido não é erro", () => {
    expect(rejectedAttributeFields("vehicles", { ano: "2020", km: "", cambio: [] })).toEqual([]);
    expect(rejectedAttributeFields("general", { qualquer: "x" })).toEqual([]);
    expect(rejectedAttributeFields("real_estate", null)).toEqual([]);
  });
});

describe("normalizeAttributes", () => {
  it("guarda só valores válidos do segmento", () => {
    expect(
      normalizeAttributes("real_estate", {
        negocio: "venda",
        tipo: "foguete",
        quartos: "3",
        vagas: 2.5,
        area_util: "85,5",
        condominio: "R$ 1.250,90",
        cep: "13010-000",
        bairro: "  Centro  ",
        caracteristicas: ["piscina", "piscina", "nave", "elevador"],
        senha: "x",
      }),
    ).toEqual({
      negocio: "venda",
      quartos: 3,
      area_util: 85.5,
      condominio: 1250.9,
      cep: "13010000",
      bairro: "Centro",
      caracteristicas: ["piscina", "elevador"],
    });
  });

  it("fora da faixa, vazio ou tipo errado some", () => {
    expect(normalizeAttributes("vehicles", { ano: 1500, km: -3, portas: "", cor: "", cambio: ["manual"] })).toEqual({});
    expect(normalizeAttributes("real_estate", { cep: "123" })).toEqual({});
    expect(normalizeAttributes("general", { qualquer: 1 })).toEqual({});
    expect(normalizeAttributes("real_estate", null)).toEqual({});
    expect(normalizeAttributes("real_estate", "texto")).toEqual({});
  });

  it("trocar de segmento não apaga os campos do outro", () => {
    expect(normalizeAttributes("vehicles", { quartos: 3, ano: "2020" }, { keepOtherSegments: true })).toEqual({
      quartos: 3,
      ano: 2020,
    });
    // Chave que não é de segmento nenhum não passa
    expect(normalizeAttributes("vehicles", { hack: "x" }, { keepOtherSegments: true })).toEqual({});
  });

  it("texto longo é cortado", () => {
    const attrs = normalizeAttributes("fashion", { marca: "x".repeat(500) });
    expect(String(attrs.marca).length).toBeLessThanOrEqual(80);
  });
});

describe("textos do produto", () => {
  const apto = {
    negocio: "aluguel",
    tipo: "apartamento",
    quartos: 1,
    vagas: 2,
    area_util: 85,
    bairro: "Centro",
    cidade: "Campinas",
    cep: "13010000",
    condominio: 500,
    iptu: 1200,
    caracteristicas: ["piscina", "aceita_pet"],
  };

  it("resumo curto com plural certo, sem o CEP", () => {
    expect(attributeSummary("real_estate", apto)).toBe("Apartamento · 1 quarto · 2 vagas · 85 m² · Centro, Campinas");
    expect(attributeSummary("real_estate", {})).toBe("");
  });

  it("linhas da legenda: resumo e detalhes, sem campo privado", () => {
    const lines = attributeLines("real_estate", apto);
    expect(lines[0]).toBe("Apartamento · 1 quarto · 2 vagas · 85 m² · Centro, Campinas");
    expect(lines).toContain("Condomínio: R$ 500,00 · IPTU: R$ 1.200,00");
    expect(lines).toContain("Características: Piscina, Aceita pet");
    expect(lines.join(" ")).not.toContain("13010000");
  });

  it("veículo e roupa", () => {
    expect(attributeSummary("vehicles", { marca: "Fiat", modelo: "Argo", ano: 2021, km: 35000, cambio: "automatico" })).toBe(
      "Fiat Argo · 2021 · 35.000 km · Automático",
    );
    expect(attributeSummary("fashion", { tamanhos: ["P", "M"], cores: "Azul" })).toBe("Tamanhos: P, M · Azul");
  });

  it("aluguel mostra o preço por mês", () => {
    expect(priceSuffix("real_estate", { negocio: "aluguel" })).toBe("/mês");
    expect(priceSuffix("real_estate", { negocio: "temporada" })).toBe("/diária");
    expect(priceSuffix("real_estate", { negocio: "venda" })).toBe("");
    expect(priceSuffix("vehicles", { negocio: "aluguel" })).toBe("");
  });
});

describe("revisão", () => {
  it("valor de outro segmento não aparece e não se perde ao salvar", () => {
    expect(attributeSummary("vehicles", { tipo: "apartamento", marca: "Fiat" })).toBe("Fiat");
    expect(normalizeAttributes("vehicles", { tipo: "apartamento", ano: "2020" }, { keepOtherSegments: true })).toEqual({
      tipo: "apartamento",
      ano: 2020,
    });
  });

  it("mínimo 0 e lista vazia não filtram", () => {
    const terreno = { price: null, attributes: { tipo: "terreno" } };
    expect(matchesFilters("real_estate", terreno, { quartos_min: 0, preco_min: 0, caracteristicas: [] })).toBe(true);
  });

  it("filtros de igualdade e texto vão para o banco, sem curinga", () => {
    expect(databaseFilters("real_estate", { negocio: "venda", bairro: "Jd. 100%_,()", quartos_min: 2 })).toEqual([
      { column: "attributes->>negocio", kind: "eq", value: "venda" },
      { column: "attributes->>bairro", kind: "contains", value: "Jd 100" },
    ]);
  });
});

describe("filtros da IA", () => {
  it("cada filtro aceita null e as opções viram enum", () => {
    const props = filterToolProperties("real_estate");
    expect(props.preco_max.type).toEqual(["number", "null"]);
    expect(props.quartos_min.type).toEqual(["integer", "null"]);
    expect(props).not.toHaveProperty("banheiros_min");
    expect(props.negocio.enum).toEqual(["venda", "aluguel", "temporada", null]);
    expect(props.caracteristicas.type).toEqual(["array", "null"]);
    expect(props).not.toHaveProperty("cep");
    expect(Object.keys(filterToolProperties("general"))).toEqual(["preco_min", "preco_max"]);
  });

  const casa = { price: 450000, attributes: { negocio: "venda", tipo: "casa", quartos: 3, bairro: "Jardim Paulista", caracteristicas: ["piscina", "churrasqueira"] } };

  it("confere todos os filtros preenchidos", () => {
    const ok = (filters: Record<string, unknown>) => matchesFilters("real_estate", casa, filters);
    expect(ok({})).toBe(true);
    expect(ok({ negocio: "venda", quartos_min: 2, preco_max: 500000, bairro: "paulista" })).toBe(true);
    expect(ok({ caracteristicas: ["piscina"] })).toBe(true);
    expect(ok({ negocio: "aluguel" })).toBe(false);
    expect(ok({ quartos_min: 4 })).toBe(false);
    expect(ok({ preco_max: 400000 })).toBe(false);
    expect(ok({ preco_min: 500000 })).toBe(false);
    expect(ok({ bairro: "centro" })).toBe(false);
    expect(ok({ caracteristicas: ["piscina", "elevador"] })).toBe(false);
    // null = sem filtro
    expect(ok({ negocio: null, quartos_min: null })).toBe(true);
  });

  it("sem preço não passa em filtro de preço; km é máximo", () => {
    expect(matchesFilters("real_estate", { price: null, attributes: {} }, { preco_max: 10 })).toBe(false);
    expect(matchesFilters("vehicles", { price: 1, attributes: { km: 50000 } }, { km_max: 40000 })).toBe(false);
    expect(matchesFilters("fashion", { price: 1, attributes: { tamanhos: ["P", "M"] } }, { tamanhos: ["M"] })).toBe(true);
  });
});
