// Catálogo de produtos no bot: consulta, textos e listas que o cliente recebe,
// leitura da escolha dele e envio das fotos.
//
// Sem dependência de Deno (testado no Vitest). Quem chama passa o cliente do
// Supabase (service role) e a empresa da conversa: toda consulta filtra por
// ela e só por produtos ativos.

import { attributeLines, attributeSummary, databaseFilters, matchesFilters, priceSuffix, segmentInfo } from "./catalogSegments.ts";

/** 7 produtos + ver mais + voltar + atendente = 10, o limite da lista do WhatsApp. */
export const CATALOG_PAGE_SIZE = 7;
export const MAX_PHOTOS_PER_PRODUCT = 10;
/** Por conversa: ninguém faz o bot disparar fotos sem parar. */
export const MAX_PHOTOS_PER_HOUR = 100;

const CAPTION_MAX = 1024;
const ROW_TITLE_MAX = 24;
const ROW_DESCRIPTION_MAX = 72;
const DEFAULT_LIST_TEXT = "Veja nossos produtos e escolha um para receber as fotos e os detalhes:";
const PRODUCT_ACTIONS_TEXT = "Como deseja continuar?";

export type CatalogProduct = {
  id: string;
  name: string;
  price: number | null;
  description: string | null;
  /** Caminhos no bucket whatsapp-media, a capa primeiro. */
  photos: string[];
  /** Campos do segmento da empresa (quartos, ano, tamanhos...). */
  attributes?: Record<string, unknown>;
};

export type CatalogChoice =
  | { type: "product"; id: string }
  | { type: "page"; page: number }
  | { type: "menu" }
  | { type: "human" };

/** Última lista enviada (conversation_bot_sessions.catalog_state). */
export type CatalogState = {
  page: number;
  choices: { number: string; id: string; label: string }[];
};

const ID_PRODUCT = "cat:p:";
const ID_PAGE = "cat:page:";
const ID_MENU = "cat:menu";
const ID_HUMAN = "cat:human";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Foto da pasta de produtos da empresa (mesma regra de product_images_path_valid). */
export const isProductPhotoPath = (path: unknown, clinicId: string): path is string =>
  typeof path === "string" &&
  UUID.test(clinicId) &&
  path.startsWith(`${clinicId}/products/`) &&
  /^[A-Za-z0-9_-]+\.(jpg|jpeg|png)$/.test(path.slice(clinicId.length + "/products/".length));

/** Tipo do arquivo pela extensão. */
export const productPhotoMime = (path: string) => (path.endsWith(".png") ? "image/png" : "image/jpeg");

// Emoji ocupa duas posições: metade dele deixaria a mensagem inválida
const cut = (value: string, max: number) =>
  value.length <= max ? value : `${value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;

const oneLine = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

// numeric chega como texto pelo PostgREST
const toPrice = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const formatPrice = (value: unknown): string => {
  const price = toPrice(value);
  if (price === null) return "Sob consulta";
  const [reais, centavos] = price.toFixed(2).split(".");
  return `R$ ${reais.replace(/\B(?=(\d{3})+$)/g, ".")},${centavos}`;
};

/** Preço com "/mês" no aluguel (imobiliária); sob consulta fica sem. */
export const productPrice = (product: Pick<CatalogProduct, "price" | "attributes">, segment?: unknown) => {
  const text = formatPrice(product.price);
  return toPrice(product.price) === null ? text : `${text}${priceSuffix(segment, product.attributes)}`;
};

// ─── Busca ───────────────────────────────────────────────────────────────────

/** Mesma regra de public.catalog_normalize (products.search_text). */
export const normalizeSearch = (value: unknown): string =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const STOP_WORDS = new Set([
  "a", "o", "as", "os", "um", "uma", "de", "do", "da", "dos", "das", "e", "em", "no", "na", "com", "para", "pra",
  "por", "que", "tem", "voce", "voces", "vc", "vcs", "quero", "queria", "gostaria", "ver", "algum", "alguma", "me",
]);
const MAX_TERMS = 6;

/** Palavras da busca (só letras e números: nada de curinga do banco). */
export const searchTerms = (query: unknown): string[] =>
  normalizeSearch(query)
    .split(" ")
    .filter((word) => word && !STOP_WORDS.has(word))
    // "camisetas" acha "camiseta" (a busca é por pedaço da palavra)
    .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word))
    .slice(0, MAX_TERMS);

const COLUMNS = "id, name, price, description, attributes, product_images(storage_path, position)";
// Com filtros (quartos, preço...) a busca traz mais e filtra aqui
const FILTER_SCAN_LIMIT = 300;

const mapProduct = (row: any): CatalogProduct => ({
  id: row.id,
  name: oneLine(row.name),
  price: toPrice(row.price),
  description: row.description ?? null,
  attributes: row.attributes && typeof row.attributes === "object" ? row.attributes : {},
  photos: [...(row.product_images ?? [])]
    .sort((a: any, b: any) => a.position - b.position)
    .map((image: any) => image.storage_path),
});

const activeProducts = (supabase: any, clinicId: string) =>
  supabase.from("products").select(COLUMNS, { count: "exact" }).eq("clinic_id", clinicId).eq("active", true);

/** Produtos que batem com todas as palavras; sem nenhum, com qualquer uma. Busca vazia lista do começo. */
export async function searchProducts(
  supabase: any,
  clinicId: string,
  query: unknown,
  limit: number,
  options: { segment?: unknown; filters?: Record<string, unknown> } = {},
): Promise<{ products: CatalogProduct[]; total: number; partial?: boolean }> {
  const terms = searchTerms(query);
  const filters = Object.fromEntries(
    Object.entries(options.filters ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== ""),
  );
  const filtering = Object.keys(filters).length > 0;
  const run = async (request: any) => {
    const { data, error, count } = await request
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .limit(filtering ? FILTER_SCAN_LIMIT : limit);
    if (error) throw new Error(error.message);
    const products: CatalogProduct[] = (data ?? []).map(mapProduct);
    if (!filtering) return { products, total: count ?? products.length };
    const matched = products.filter((p) => matchesFilters(options.segment, p, filters));
    // Veio o máximo do banco: pode haver mais itens que batem
    return { products: matched.slice(0, limit), total: matched.length, partial: products.length >= FILTER_SCAN_LIMIT };
  };
  // Igual e contém vão para o banco; mínimo, máximo e listas são conferidos aqui
  const withFilters = (request: any) =>
    databaseFilters(options.segment, filters).reduce(
      (req, f) => (f.kind === "eq" ? req.eq(f.column, f.value) : req.ilike(f.column, `%${f.value}%`)),
      request,
    );

  const all = await run(
    terms.reduce(
      (request, term) => request.ilike("search_text", `%${term}%`),
      withFilters(activeProducts(supabase, clinicId)),
    ),
  );
  if (all.products.length > 0 || terms.length < 2) return all;
  return run(withFilters(activeProducts(supabase, clinicId)).or(terms.map((t) => `search_text.ilike.%${t}%`).join(",")));
}

export async function loadCatalogPage(
  supabase: any,
  clinicId: string,
  requestedPage: number,
): Promise<{ products: CatalogProduct[]; page: number; pages: number }> {
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 0;
  const from = page * CATALOG_PAGE_SIZE;
  const { data, error, count } = await activeProducts(supabase, clinicId)
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + CATALOG_PAGE_SIZE - 1);
  // Produtos saíram do catálogo desde a última lista: volta para o começo
  if (page > 0 && (error?.code === "PGRST103" || (!error && !data?.length))) {
    return loadCatalogPage(supabase, clinicId, 0);
  }
  if (error) throw new Error(error.message);
  const products = (data ?? []).map(mapProduct);
  return { products, page, pages: Math.ceil((count ?? products.length) / CATALOG_PAGE_SIZE) };
}

export async function loadProduct(supabase: any, clinicId: string, id: unknown): Promise<CatalogProduct | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { data, error } = await supabase
    .from("products")
    .select(COLUMNS)
    .eq("clinic_id", clinicId)
    .eq("active", true)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapProduct(data) : null;
}

// ─── O que o cliente recebe ──────────────────────────────────────────────────

/** Legenda da primeira foto: nome, preço, campos do segmento e descrição. */
export const productCaption = (product: CatalogProduct, segment?: unknown): string => {
  // Asterisco no nome quebraria o negrito
  const name = oneLine(product.name.replace(/\*/g, ""));
  const description = String(product.description ?? "").trim();
  const head = [`*${name}*`, productPrice(product, segment), ...attributeLines(segment, product.attributes)].join("\n");
  return cut(description ? `${head}\n\n${description}` : head, CAPTION_MAX);
};

const numbered = (items: { id: string; label: string }[]) =>
  items.map((item, index) => ({ number: String(index + 1), id: item.id, label: item.label }));

/** Lista de produtos: clicável no WhatsApp oficial, numerada no QR Code (`text`). */
export const buildCatalogList = (params: {
  message: string;
  title: string;
  products: CatalogProduct[];
  page: number;
  pages: number;
  canGoToMenu: boolean;
  segment?: unknown;
}) => {
  const { products, page, pages, canGoToMenu, segment } = params;
  // "imóveis", "veículos" ou "produtos", conforme o segmento da empresa
  const noun = segmentInfo(segment).plural.toLowerCase();
  const intro =
    params.message.trim() ||
    (segment ? `Veja nossos ${noun} e escolha um para receber as fotos e os detalhes:` : DEFAULT_LIST_TEXT);
  const lastPage = page + 1 >= pages;

  const items: { id: string; label: string; text: string; description?: string }[] = products.map((p) => {
    const price = productPrice(p, segment);
    const summary = attributeSummary(segment, p.attributes);
    return {
      id: `${ID_PRODUCT}${p.id}`,
      label: p.name,
      text: summary ? `${p.name} (${price}) - ${summary}` : `${p.name} (${price})`,
      // Nome cortado no título da lista aparece inteiro embaixo, com o preço
      description: cut(
        // Preço primeiro: nome longo não pode empurrar o preço para fora
        [price, p.name.length > ROW_TITLE_MAX ? p.name : "", summary].filter(Boolean).join(" · "),
        ROW_DESCRIPTION_MAX,
      ),
    };
  });
  const add = (id: string, label: string) => items.push({ id, label, text: label });
  if (pages > 1) {
    if (lastPage) add(`${ID_PAGE}0`, "Ver do começo");
    else add(`${ID_PAGE}${page + 1}`, `Ver mais ${noun}`);
  }
  if (canGoToMenu) add(ID_MENU, "Voltar ao início");
  add(ID_HUMAN, "Falar com atendente");

  const choices = numbered(items);
  return {
    interactive: {
      type: "list" as const,
      bodyText: cut(intro, 1024),
      buttonText: cut(`Ver ${noun}`, 20),
      sections: [
        {
          title: cut(params.title.trim() || segmentInfo(segment).plural, ROW_TITLE_MAX),
          rows: items.map((item) => ({
            id: item.id,
            title: cut(item.label, ROW_TITLE_MAX),
            ...(item.description ? { description: item.description } : {}),
          })),
        },
      ],
    },
    text: `${intro}\n\n${items.map((item, i) => `${choices[i].number} - ${item.text}`).join("\n")}`,
    state: { page, choices } as CatalogState,
  };
};

/** Opções depois das fotos do produto. */
export const buildProductActions = (params: { page: number; canGoToMenu: boolean }) => {
  const items = [
    { id: `${ID_PAGE}${params.page}`, label: "Ver outros produtos" },
    ...(params.canGoToMenu ? [{ id: ID_MENU, label: "Voltar ao início" }] : []),
    { id: ID_HUMAN, label: "Falar com atendente" },
  ];
  const choices = numbered(items);
  return {
    interactive: {
      type: "button" as const,
      bodyText: PRODUCT_ACTIONS_TEXT,
      buttons: items.map((item) => ({ id: item.id, title: item.label })),
    },
    text: `${PRODUCT_ACTIONS_TEXT}\n\n${choices.map((c) => `${c.number} - ${c.label}`).join("\n")}`,
    state: { page: params.page, choices } as CatalogState,
  };
};

const choiceFromId = (id: string): CatalogChoice | null => {
  if (id === ID_MENU) return { type: "menu" };
  if (id === ID_HUMAN) return { type: "human" };
  if (id.startsWith(ID_PRODUCT)) {
    const productId = id.slice(ID_PRODUCT.length);
    return UUID.test(productId) ? { type: "product", id: productId } : null;
  }
  if (id.startsWith(ID_PAGE)) {
    const page = id.slice(ID_PAGE.length);
    return /^\d{1,4}$/.test(page) ? { type: "page", page: Number(page) } : null;
  }
  return null;
};

/** Escolha do cliente: clique na lista, número ou nome digitado. */
export const parseCatalogChoice = (candidates: unknown[], state: unknown): CatalogChoice | null => {
  const saved = (state as CatalogState | null)?.choices;
  const choices = (Array.isArray(saved) ? saved : []).filter((c) => c && typeof c.id === "string");
  for (const raw of candidates) {
    const value = String(raw ?? "").trim();
    const clicked = choiceFromId(value);
    if (clicked) return clicked;
    const typed = normalizeSearch(value);
    if (!typed) continue;
    const match =
      choices.find((c) => c.number === typed) ?? choices.find((c) => normalizeSearch(c.label) === typed);
    if (match) return choiceFromId(match.id);
  }
  return null;
};

/** Página da lista em que o cliente estava. */
export const catalogPageOf = (state: unknown): number => {
  const page = (state as CatalogState | null)?.page;
  return Number.isInteger(page) && (page as number) > 0 ? (page as number) : 0;
};

/** Quantas fotos o bot ainda pode mandar nesta conversa agora. */
export async function photosLeft(supabase: any, conversationId: string, now = new Date()): Promise<number> {
  const { count, error } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    .eq("type", "image")
    .eq("is_automated", true)
    .gte("created_at", new Date(now.getTime() - 60 * 60 * 1000).toISOString());
  if (error) {
    console.error("photosLeft error:", error);
    return MAX_PHOTOS_PER_PRODUCT;
  }
  return Math.max(0, MAX_PHOTOS_PER_HOUR - (count ?? 0));
}

/**
 * Manda as fotos com a legenda na primeira que sair. Nenhuma saiu (ou o produto
 * não tem foto): manda o texto. Para se a conversa deixou de ser do bot.
 */
export async function sendProductPhotos(params: {
  product: CatalogProduct;
  sendImage: (storagePath: string, caption: string) => Promise<unknown>;
  sendText: (text: string) => Promise<unknown>;
  shouldContinue: () => Promise<boolean>;
  maxPhotos?: number;
  segment?: unknown;
}): Promise<{ sent: number; stopped: boolean }> {
  const caption = productCaption(params.product, params.segment);
  const max = Math.min(params.maxPhotos ?? MAX_PHOTOS_PER_PRODUCT, MAX_PHOTOS_PER_PRODUCT);
  let sent = 0;
  for (const path of params.product.photos.slice(0, max)) {
    if (!(await params.shouldContinue())) return { sent, stopped: true };
    try {
      await params.sendImage(path, sent === 0 ? caption : "");
      sent++;
    } catch (err) {
      console.error("sendProductPhotos: foto não enviada", err);
    }
  }
  if (sent === 0) {
    if (!(await params.shouldContinue())) return { sent, stopped: true };
    await params.sendText(caption);
  }
  return { sent, stopped: false };
}
