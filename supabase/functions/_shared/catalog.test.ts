import { describe, expect, it, vi } from "vitest";
import {
  CATALOG_PAGE_SIZE,
  MAX_PHOTOS_PER_HOUR,
  MAX_PHOTOS_PER_PRODUCT,
  buildCatalogList,
  buildProductActions,
  formatPrice,
  isProductPhotoPath,
  loadCatalogPage,
  loadProduct,
  normalizeSearch,
  parseCatalogChoice,
  photosLeft,
  productCaption,
  productPhotoMime,
  searchProducts,
  searchTerms,
  sendProductPhotos,
  type CatalogProduct,
} from "./catalog";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const product = (n: number, extra: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: ID(n),
  name: `Produto ${n}`,
  price: 10 * n,
  description: null,
  photos: [],
  ...extra,
});

// Supabase de mentira: guarda os filtros e devolve as respostas na ordem
const fakeSupabase = (...responses: any[]) => {
  const calls: any[][] = [];
  const queue = [...responses];
  const from = (table: string) => {
    calls.push(["from", table]);
    const chain: any = new Proxy(
      {},
      {
        get: (_t, prop: string) => {
          if (prop === "then") {
            const result = queue.shift() ?? { data: [], error: null, count: 0 };
            return (resolve: any) => resolve(result);
          }
          return (...args: any[]) => {
            calls.push([prop, ...args]);
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { client: { from }, calls };
};

describe("formatPrice", () => {
  it("mostra em reais, com milhar", () => {
    expect(formatPrice(1299.9)).toBe("R$ 1.299,90");
    expect(formatPrice(0)).toBe("R$ 0,00");
    // numeric chega como texto pelo PostgREST
    expect(formatPrice("49.5")).toBe("R$ 49,50");
    expect(formatPrice(1234567.8)).toBe("R$ 1.234.567,80");
  });

  it("sem preço é sob consulta", () => {
    expect(formatPrice(null)).toBe("Sob consulta");
    expect(formatPrice(undefined)).toBe("Sob consulta");
    expect(formatPrice("abc")).toBe("Sob consulta");
  });
});

describe("foto do produto", () => {
  const clinic = ID(9);

  it("só arquivo da pasta de produtos da própria empresa", () => {
    expect(isProductPhotoPath(`${clinic}/products/ab-1_x.jpg`, clinic)).toBe(true);
    for (const path of [
      `${ID(8)}/products/a.jpg`,
      `${clinic}/conversa/a.jpg`,
      `${clinic}/products/../x.jpg`,
      `${clinic}/products/sub/a.jpg`,
      `${clinic}/products/a.svg`,
      `${clinic}/products/a.jpg?x=1`,
      "https://site/a.jpg",
      "",
      null,
    ]) {
      expect(isProductPhotoPath(path, clinic)).toBe(false);
    }
    expect(isProductPhotoPath("/products/a.jpg", "")).toBe(false);
  });

  it("tipo pela extensão", () => {
    expect(productPhotoMime("c/products/a.png")).toBe("image/png");
    expect(productPhotoMime("c/products/a.jpeg")).toBe("image/jpeg");
  });
});

describe("busca", () => {
  it("ignora acento, maiúscula e pontuação", () => {
    expect(normalizeSearch("  Água-VIVA, Ção! ")).toBe("agua viva cao");
  });

  it("separa as palavras, tira plural e palavras vazias", () => {
    expect(searchTerms("vocês têm camisetas de algodão?")).toEqual(["camiseta", "algodao"]);
    expect(searchTerms("tênis 42")).toEqual(["teni", "42"]);
    expect(searchTerms("  ")).toEqual([]);
    // Curinga do banco não passa
    expect(searchTerms("100%_,)")).toEqual(["100"]);
  });

  it("procura com todas as palavras, só ativos da empresa", async () => {
    const { client, calls } = fakeSupabase({ data: [{ ...product(1), product_images: [] }], error: null, count: 1 });
    const res = await searchProducts(client, "clinic", "camiseta azul", 10);
    expect(res.total).toBe(1);
    expect(calls).toContainEqual(["eq", "clinic_id", "clinic"]);
    expect(calls).toContainEqual(["eq", "active", true]);
    expect(calls).toContainEqual(["ilike", "search_text", "%camiseta%"]);
    expect(calls).toContainEqual(["ilike", "search_text", "%azul%"]);
  });

  it("sem resultado com todas, aceita qualquer uma das palavras", async () => {
    const { client, calls } = fakeSupabase(
      { data: [], error: null, count: 0 },
      { data: [{ ...product(1), product_images: [] }], error: null, count: 1 },
    );
    const res = await searchProducts(client, "clinic", "camiseta roxa", 10);
    expect(res.products).toHaveLength(1);
    expect(calls).toContainEqual(["or", "search_text.ilike.%camiseta%,search_text.ilike.%roxa%"]);
  });

  it("erro do banco não vira lista vazia", async () => {
    const { client } = fakeSupabase({ data: null, error: { message: "falhou" }, count: null });
    await expect(searchProducts(client, "clinic", "x1", 10)).rejects.toThrow("falhou");
  });
});

describe("productCaption", () => {
  it("nome, preço e descrição", () => {
    expect(productCaption(product(1, { name: "Camiseta", price: 49.9, description: "100% algodão" }))).toBe(
      "*Camiseta*\nR$ 49,90\n\n100% algodão",
    );
  });

  it("asterisco no nome não quebra o negrito e a legenda cabe no WhatsApp", () => {
    const text = productCaption(product(1, { name: "*Promo* 2", description: "x".repeat(2000) }));
    expect(text.startsWith("*Promo 2*")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(1024);
  });
});

describe("emoji no limite do texto", () => {
  it("não é cortado ao meio", () => {
    for (let n = 15; n < 26; n++) {
      const list = buildCatalogList({
        message: "", title: "", page: 0, pages: 1, canGoToMenu: false,
        products: [product(1, { name: "a".repeat(n) + "🎉".repeat(20) })],
      });
      for (const text of [list.interactive.sections[0].rows[0].title, list.interactive.sections[0].rows[0].description ?? ""]) {
        expect(text.isWellFormed()).toBe(true);
      }
      expect(list.interactive.sections[0].rows[0].title.length).toBeLessThanOrEqual(24);
    }
  });
});

describe("photosLeft", () => {
  it("desconta as fotos da última hora", async () => {
    const { client, calls } = fakeSupabase({ count: MAX_PHOTOS_PER_HOUR - 4, error: null });
    expect(await photosLeft(client, "conversa", new Date("2026-12-01T12:00:00Z"))).toBe(4);
    expect(calls).toContainEqual(["eq", "conversation_id", "conversa"]);
    expect(calls).toContainEqual(["gte", "created_at", "2026-12-01T11:00:00.000Z"]);
  });

  it("nunca fica negativo; falha na contagem não trava o atendimento", async () => {
    expect(await photosLeft(fakeSupabase({ count: 500, error: null }).client, "c")).toBe(0);
    expect(await photosLeft(fakeSupabase({ count: null, error: { message: "x" } }).client, "c")).toBe(MAX_PHOTOS_PER_PRODUCT);
  });

  it("sem saldo o produto vai só em texto", async () => {
    const sendImage = vi.fn();
    const sendText = vi.fn(async (_text: string) => {});
    await sendProductPhotos({
      product: product(1, { photos: ["a"] }), sendImage, sendText, shouldContinue: async () => true, maxPhotos: 0,
    });
    expect(sendImage).not.toHaveBeenCalled();
    expect(sendText).toHaveBeenCalledOnce();
  });
});

describe("segmento da empresa", () => {
  const imovel = product(1, {
    name: "Apto Centro",
    price: 2500,
    description: "Reformado",
    attributes: { negocio: "aluguel", tipo: "apartamento", quartos: 2, vagas: 1, bairro: "Centro", cep: "13010000", condominio: 400 },
  });

  it("legenda com o preço por mês, o resumo e os detalhes, sem o CEP", () => {
    const caption = productCaption(imovel, "real_estate");
    expect(caption).toBe(
      "*Apto Centro*\nR$ 2.500,00/mês\nApartamento · 2 quartos · 1 vaga · Centro\nNegócio: Aluguel\nCondomínio: R$ 400,00\n\nReformado",
    );
    expect(caption).not.toContain("13010000");
  });

  it("lista fala em imóveis e mostra o resumo", () => {
    const list = buildCatalogList({ message: "", title: "", products: [imovel], page: 0, pages: 2, canGoToMenu: false, segment: "real_estate" });
    expect(list.interactive.bodyText).toContain("imóveis");
    expect(list.interactive.buttonText).toBe("Ver imóveis");
    const rows = list.interactive.sections[0].rows;
    expect(rows[0].description).toBe("R$ 2.500,00/mês · Apartamento · 2 quartos · 1 vaga · Centro");
    expect(rows[1].title).toBe("Ver mais imóveis");
    expect(list.text).toContain("1 - Apto Centro (R$ 2.500,00/mês) - Apartamento · 2 quartos · 1 vaga · Centro");
  });

  it("busca com filtros traz mais do banco e filtra aqui", async () => {
    const rows = [
      { id: ID(1), name: "A", price: "300000", description: null, attributes: { quartos: 2 }, product_images: [] },
      { id: ID(2), name: "B", price: "500000", description: null, attributes: { quartos: 3 }, product_images: [] },
    ];
    const { client, calls } = fakeSupabase({ data: rows, error: null, count: 2 });
    const res = await searchProducts(client, "clinic", "", 10, {
      segment: "real_estate",
      filters: { quartos_min: 3, preco_max: null },
    });
    expect(res.products.map((p) => p.id)).toEqual([ID(2)]);
    expect(res.total).toBe(1);
    expect(calls).toContainEqual(["limit", 300]);
  });
});

describe("loadCatalogPage", () => {
  it("traz uma página com as fotos na ordem", async () => {
    const { client, calls } = fakeSupabase({
      data: [
        {
          id: ID(1),
          name: "A",
          price: "10.00",
          description: null,
          product_images: [
            { storage_path: "c/products/b.jpg", position: 1 },
            { storage_path: "c/products/a.jpg", position: 0 },
          ],
        },
      ],
      error: null,
      count: 15,
    });
    const page = await loadCatalogPage(client, "clinic", 1);
    expect(calls).toContainEqual(["range", CATALOG_PAGE_SIZE, CATALOG_PAGE_SIZE * 2 - 1]);
    expect(page).toMatchObject({ page: 1, pages: 3 });
    expect(page.products[0].photos).toEqual(["c/products/a.jpg", "c/products/b.jpg"]);
    expect(page.products[0].price).toBe(10);
  });

  it("página que não existe mais volta para o começo", async () => {
    const { client, calls } = fakeSupabase(
      { data: null, error: { code: "PGRST103", message: "range" }, count: null },
      { data: [{ ...product(1), product_images: [] }], error: null, count: 1 },
    );
    const page = await loadCatalogPage(client, "clinic", 9);
    expect(page.page).toBe(0);
    expect(calls).toContainEqual(["range", 0, CATALOG_PAGE_SIZE - 1]);
  });

  it("página inválida vira a primeira", async () => {
    const { client, calls } = fakeSupabase({ data: [], error: null, count: 0 });
    const page = await loadCatalogPage(client, "clinic", -3);
    expect(page).toEqual({ products: [], page: 0, pages: 0 });
    expect(calls).toContainEqual(["range", 0, CATALOG_PAGE_SIZE - 1]);
  });
});

describe("loadProduct", () => {
  it("id que não é uuid nem chega no banco", async () => {
    const { client, calls } = fakeSupabase();
    expect(await loadProduct(client, "clinic", "1 or 1=1")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("só produto ativo da própria empresa", async () => {
    const { client, calls } = fakeSupabase({ data: null, error: null });
    expect(await loadProduct(client, "clinic", ID(1))).toBeNull();
    expect(calls).toContainEqual(["eq", "clinic_id", "clinic"]);
    expect(calls).toContainEqual(["eq", "active", true]);
    expect(calls).toContainEqual(["eq", "id", ID(1)]);
  });
});

describe("buildCatalogList", () => {
  const seven = Array.from({ length: 7 }, (_, i) => product(i + 1));

  it("cabe no limite de 10 itens e numera para o QR Code", () => {
    const list = buildCatalogList({ message: "Veja:", title: "Catálogo", products: seven, page: 0, pages: 3, canGoToMenu: true });
    const rows = list.interactive.sections[0].rows;
    expect(rows).toHaveLength(10);
    expect(rows.slice(7).map((r) => r.title)).toEqual(["Ver mais produtos", "Voltar ao início", "Falar com atendente"]);
    expect(rows.every((r) => r.title.length <= 24 && (r.description ?? "").length <= 72)).toBe(true);
    expect(list.text).toContain("1 - Produto 1 (R$ 10,00)");
    expect(list.text).toContain("8 - Ver mais produtos");
    expect(list.text.startsWith("Veja:")).toBe(true);
  });

  it("na última página recomeça a lista; com uma página só não mostra", () => {
    const last = buildCatalogList({ message: "", title: "", products: seven, page: 2, pages: 3, canGoToMenu: false });
    expect(last.interactive.sections[0].rows.map((r) => r.title)).toContain("Ver do começo");
    expect(last.text).not.toContain("Voltar ao início");
    const only = buildCatalogList({ message: "", title: "", products: [product(1)], page: 0, pages: 1, canGoToMenu: false });
    expect(only.interactive.sections[0].rows.map((r) => r.title)).toEqual(["Produto 1", "Falar com atendente"]);
    expect(only.interactive.bodyText.length).toBeGreaterThan(0);
  });

  it("nome comprido é cortado no botão e fica inteiro na descrição", () => {
    const list = buildCatalogList({
      message: "", title: "", page: 0, pages: 1, canGoToMenu: false,
      products: [product(1, { name: "Camiseta de algodão manga longa azul" })],
    });
    const row = list.interactive.sections[0].rows[0];
    expect(row.title.length).toBeLessThanOrEqual(24);
    expect(list.text).toContain("Camiseta de algodão manga longa azul");
  });
});

describe("parseCatalogChoice", () => {
  const { state } = buildCatalogList({
    message: "", title: "", products: [product(1), product(2, { name: "Boné Preto" })], page: 0, pages: 2, canGoToMenu: true,
  });

  it("número digitado (QR Code)", () => {
    expect(parseCatalogChoice(["2"], state)).toEqual({ type: "product", id: ID(2) });
    expect(parseCatalogChoice(["3"], state)).toEqual({ type: "page", page: 1 });
    expect(parseCatalogChoice(["4"], state)).toEqual({ type: "menu" });
    expect(parseCatalogChoice([" 5 "], state)).toEqual({ type: "human" });
  });

  it("nome digitado, sem acento", () => {
    expect(parseCatalogChoice(["bone preto"], state)).toEqual({ type: "product", id: ID(2) });
  });

  it("clique na lista oficial funciona mesmo sem a última lista guardada", () => {
    expect(parseCatalogChoice([`cat:p:${ID(7)}`, "Produto 7"], null)).toEqual({ type: "product", id: ID(7) });
    expect(parseCatalogChoice(["cat:page:2"], null)).toEqual({ type: "page", page: 2 });
  });

  it("o que não reconhece não vira escolha", () => {
    expect(parseCatalogChoice(["9"], state)).toBeNull();
    expect(parseCatalogChoice(["cat:p:abc"], state)).toBeNull();
    expect(parseCatalogChoice(["cat:page:-1"], state)).toBeNull();
    expect(parseCatalogChoice(["1"], { choices: "x" })).toBeNull();
    expect(parseCatalogChoice(["1"], { choices: [null, {}] })).toBeNull();
    expect(parseCatalogChoice([], state)).toBeNull();
    expect(parseCatalogChoice(["!!!"], state)).toBeNull();
  });
});

describe("buildProductActions", () => {
  it("volta para a mesma página da lista", () => {
    const actions = buildProductActions({ page: 2, canGoToMenu: true });
    expect(actions.interactive.buttons).toHaveLength(3);
    expect(actions.interactive.buttons.every((b) => b.title.length <= 20)).toBe(true);
    expect(parseCatalogChoice(["1"], actions.state)).toEqual({ type: "page", page: 2 });
    expect(parseCatalogChoice(["2"], actions.state)).toEqual({ type: "menu" });
    expect(parseCatalogChoice(["3"], actions.state)).toEqual({ type: "human" });
    expect(actions.state.page).toBe(2);
  });

  it("sem menu inicial, só duas opções", () => {
    expect(buildProductActions({ page: 0, canGoToMenu: false }).interactive.buttons).toHaveLength(2);
  });
});

describe("sendProductPhotos", () => {
  const photos = Array.from({ length: 12 }, (_, i) => `c/products/${i}.jpg`);

  it("manda até 10 fotos, com a legenda só na primeira", async () => {
    const sendImage = vi.fn(async (_path: string, _caption: string) => {});
    const sendText = vi.fn(async (_text: string) => {});
    const res = await sendProductPhotos({ product: product(1, { photos }), sendImage, sendText, shouldContinue: async () => true });
    expect(res).toEqual({ sent: 10, stopped: false });
    expect(sendImage.mock.calls[0]).toEqual([photos[0], "*Produto 1*\nR$ 10,00"]);
    expect(sendImage.mock.calls[1]).toEqual([photos[1], ""]);
    expect(sendText).not.toHaveBeenCalled();
  });

  it("primeira foto falha: a legenda vai na seguinte", async () => {
    const sendImage = vi.fn(async (path: string, _caption: string) => {
      if (path === photos[0]) throw new Error("falhou");
    });
    const res = await sendProductPhotos({
      product: product(1, { photos: photos.slice(0, 2) }), sendImage, sendText: vi.fn(), shouldContinue: async () => true,
    });
    expect(res.sent).toBe(1);
    expect(sendImage.mock.calls[1]).toEqual([photos[1], "*Produto 1*\nR$ 10,00"]);
  });

  it("todas falham ou não tem foto: manda o texto", async () => {
    for (const list of [photos.slice(0, 2), []]) {
      const sendText = vi.fn(async (_text: string) => {});
      const sendImage = vi.fn(async () => {
        throw new Error("falhou");
      });
      const res = await sendProductPhotos({
        product: product(1, { photos: list }), sendImage, sendText, shouldContinue: async () => true,
      });
      expect(res).toEqual({ sent: 0, stopped: false });
      expect(sendText).toHaveBeenCalledWith("*Produto 1*\nR$ 10,00");
    }
  });

  it("atendente assumiu: para de mandar, sem texto", async () => {
    let checks = 0;
    const sendImage = vi.fn(async () => {});
    const sendText = vi.fn();
    const res = await sendProductPhotos({
      product: product(1, { photos: photos.slice(0, 5) }), sendImage, sendText, shouldContinue: async () => ++checks <= 2,
    });
    expect(res).toEqual({ sent: 2, stopped: true });
    expect(sendText).not.toHaveBeenCalled();
  });

  it("respeita o máximo pedido", async () => {
    const sendImage = vi.fn(async () => {});
    const res = await sendProductPhotos({
      product: product(1, { photos }), sendImage, sendText: vi.fn(), shouldContinue: async () => true, maxPhotos: 3,
    });
    expect(res.sent).toBe(3);
  });
});
