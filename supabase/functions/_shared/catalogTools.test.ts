import { describe, expect, it, vi } from "vitest";
import {
  CATALOG_TOOLS,
  catalogPrompt,
  catalogTools,
  CATALOG_TOOL_NAMES,
  CATALOG_TOOL_SEARCH,
  CATALOG_TOOL_SEND,
  MAX_PHOTOS_PER_REPLY,
  MAX_PRODUCTS_PER_REPLY,
  createCatalogContext,
  runCatalogTool,
} from "./catalogTools";
import { AGENDA_TOOLS } from "./agendaTools";
import { FUNNEL_TOOLS } from "./funnel";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const row = (n: number, photos = 2) => ({
  id: ID(n),
  name: `Produto ${n}`,
  price: "49.90",
  description: "Algodão",
  product_images: Array.from({ length: photos }, (_, i) => ({ storage_path: `c/products/${n}_${i}.jpg`, position: i })),
});

// Devolve a linha do id pedido (ou a lista, na busca)
const context = (rows: any[], extra: Record<string, unknown> = {}) => {
  const sendImage = vi.fn(async () => {});
  const sendText = vi.fn(async () => {});
  const from = () => {
    let id: string | null = null;
    const chain: any = {
      select: () => chain,
      eq: (col: string, value: string) => {
        if (col === "id") id = value;
        return chain;
      },
      ilike: () => chain,
      or: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: rows.find((r) => r.id === id) ?? null, error: null }),
      then: (resolve: any) => resolve({ data: rows, error: null, count: rows.length }),
    };
    return chain;
  };
  const ctx = createCatalogContext({
    supabase: { from },
    clinicId: "clinic",
    sendImage,
    sendText,
    shouldContinue: async () => true,
    photosLeft: async () => 100,
    ...extra,
  } as any);
  return { ctx, sendImage, sendText };
};

describe("ferramentas", () => {
  it("têm nome único e entrada estrita", () => {
    expect(CATALOG_TOOLS.map((t) => t.name)).toEqual([CATALOG_TOOL_SEARCH, CATALOG_TOOL_SEND]);
    expect([...CATALOG_TOOL_NAMES]).toEqual(CATALOG_TOOLS.map((t) => t.name));
    for (const tool of CATALOG_TOOLS) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });

  it("ferramenta desconhecida é erro", async () => {
    const { ctx } = context([]);
    expect((await runCatalogTool(ctx, "outra", {})).isError).toBe(true);
  });
});

describe("segmento da empresa", () => {
  it("a busca ganha os filtros do segmento, todos obrigatórios (aceitam null)", () => {
    const search = catalogTools("real_estate")[0];
    const props = search.input_schema.properties as Record<string, unknown>;
    expect(Object.keys(props)).toEqual(expect.arrayContaining(["busca", "preco_max", "quartos_min", "negocio", "bairro"]));
    expect(search.input_schema.required).toEqual(Object.keys(props));
    expect(Object.keys(catalogTools("general")[0].input_schema.properties)).toEqual(["busca", "preco_min", "preco_max"]);
    expect(catalogPrompt("real_estate")).toContain("imóveis");
  });

  it("filtra e devolve o resumo e o preço por mês", async () => {
    const rows = [
      { ...row(1), price: "2500", attributes: { negocio: "aluguel", tipo: "apartamento", quartos: 2 } },
      { ...row(2), price: "3000", attributes: { negocio: "aluguel", tipo: "casa", quartos: 3 } },
    ];
    const { ctx } = context(rows, { segment: "real_estate" });
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEARCH, { busca: "", quartos_min: 3, preco_max: null, negocio: null });
    const data = JSON.parse(res.result);
    expect(data.produtos.map((p: { produto_id: string }) => p.produto_id)).toEqual([ID(2)]);
    expect(data.produtos[0]).toMatchObject({ preco: "R$ 3.000,00/mês", resumo: "Casa · 3 quartos" });
  });
});

describe("limite da API", () => {
  // Ferramentas estritas: no máximo 16 parâmetros com união (ex.: ["string", "null"])
  // na requisição inteira. A etapa de IA soma agenda, funil e catálogo; folga de 2.
  const unions = (tools: { input_schema: { properties: Record<string, { type?: unknown; anyOf?: unknown }> } }[]) =>
    tools.flatMap((t) => Object.values(t.input_schema.properties)).filter((p) => Array.isArray(p.type) || p.anyOf).length;

  it("agenda + funil + catálogo cabem em 16 em todo segmento", () => {
    for (const segment of ["general", "real_estate", "vehicles", "fashion"]) {
      const total = unions([...AGENDA_TOOLS, ...FUNNEL_TOOLS, ...catalogTools(segment)] as never);
      expect(total, segment).toBeLessThanOrEqual(14);
    }
  });
});

describe("catalogo_buscar", () => {
  it("devolve nome, preço pronto e quantas fotos, sem caminho de arquivo", async () => {
    const { ctx } = context([row(1)]);
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEARCH, { busca: "camiseta" });
    expect(res.isError).toBeFalsy();
    const data = JSON.parse(res.result);
    expect(data.total).toBe(1);
    expect(data.produtos[0]).toEqual({
      produto_id: ID(1), nome: "Produto 1", preco: "R$ 49,90", resumo: null, descricao: "Algodão", fotos: 2,
    });
    expect(res.result).not.toContain("products/");
  });

  it("nada encontrado orienta a não inventar", async () => {
    const { ctx } = context([]);
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEARCH, { busca: "avião" });
    expect(res.result).toMatch(/nenhum produto/i);
  });

  it("banco fora do ar vira erro para a IA, sem detalhe interno", async () => {
    const { ctx } = context([], {
      supabase: { from: () => { throw new Error("segredo interno"); } },
    });
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEARCH, { busca: "x" });
    expect(res.isError).toBe(true);
    expect(res.result).not.toContain("segredo");
  });
});

describe("catalogo_enviar_fotos", () => {
  it("manda as fotos pedidas e avisa a IA para não repetir", async () => {
    const { ctx, sendImage } = context([row(1, 4)]);
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 3 });
    expect(sendImage).toHaveBeenCalledTimes(3);
    expect(res.result).toContain("3 fotos");
  });

  it("produto de outra empresa ou inativo (não volta do banco) não é enviado", async () => {
    const { ctx, sendImage } = context([row(1)]);
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(2), quantidade: 1 });
    expect(res.isError).toBe(true);
    expect(sendImage).not.toHaveBeenCalled();
  });

  it("não manda o mesmo produto duas vezes na resposta", async () => {
    const { ctx, sendImage } = context([row(1, 1)]);
    await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 1 });
    const again = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 1 });
    expect(again.isError).toBe(true);
    expect(sendImage).toHaveBeenCalledTimes(1);
  });

  it("no máximo 3 produtos e 10 fotos por resposta", async () => {
    const { ctx, sendImage } = context([row(1, 10), row(2, 10), row(3, 1), row(4, 1)]);
    await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 8 });
    await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(2), quantidade: 8 });
    expect(sendImage).toHaveBeenCalledTimes(MAX_PHOTOS_PER_REPLY);
    const over = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(3), quantidade: 1 });
    expect(over.isError).toBe(true);

    const other = context([row(1, 1), row(2, 1), row(3, 1), row(4, 1)]);
    for (let n = 1; n <= 4; n++) {
      await runCatalogTool(other.ctx, CATALOG_TOOL_SEND, { produto_id: ID(n), quantidade: 1 });
    }
    expect(other.sendImage).toHaveBeenCalledTimes(MAX_PRODUCTS_PER_REPLY);
  });

  it("respeita o saldo de fotos da conversa", async () => {
    const { ctx, sendImage } = context([row(1, 5)], { photosLeft: async () => 2 });
    await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 5 });
    expect(sendImage).toHaveBeenCalledTimes(2);
    const none = context([row(1, 5)], { photosLeft: async () => 0 });
    expect((await runCatalogTool(none.ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 5 })).isError).toBe(true);
  });

  it("quantidade inválida usa o padrão", async () => {
    const { ctx, sendImage } = context([row(1, 10)]);
    await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: "muitas" });
    expect(sendImage).toHaveBeenCalledTimes(3);
  });

  it("sem foto: não manda nada e a IA descreve por texto", async () => {
    const { ctx, sendImage, sendText } = context([row(1, 0)]);
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 1 });
    expect(res.result).toMatch(/não tem foto/i);
    expect(sendImage).not.toHaveBeenCalled();
    expect(sendText).not.toHaveBeenCalled();
  });

  it("envio falhou: a IA não pode dizer que mandou", async () => {
    const { ctx } = context([row(1, 2)], {
      sendImage: async () => {
        throw new Error("falhou");
      },
    });
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 2 });
    expect(res.isError).toBe(true);
  });

  it("atendente assumiu no meio: interrompe", async () => {
    const { ctx, sendImage } = context([row(1, 3)], { shouldContinue: async () => false });
    const res = await runCatalogTool(ctx, CATALOG_TOOL_SEND, { produto_id: ID(1), quantidade: 3 });
    expect(sendImage).not.toHaveBeenCalled();
    expect(res.result).toMatch(/interrompido/i);
  });
});
