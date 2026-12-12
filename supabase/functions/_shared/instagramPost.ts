// Post do Instagram (etapa 1): legenda pronta a partir do cadastro e do
// segmento. Sem dependência de Deno: o front monta a legenda e a function
// instagram-caption usa as mesmas regras para conferir o texto da IA.
import {
  attributeSummary,
  formatMoney,
  normalizeSegment,
  priceSuffix,
} from "./catalogSegments.ts";

export const INSTAGRAM_CAPTION_MAX = 2200;
export const INSTAGRAM_MAX_PHOTOS = 10;
const MAX_HASHTAGS = 12;

export type InstagramPostProduct = {
  name: string;
  price: number | string | null;
  description: string | null;
  code: number;
  attributes: Record<string, unknown> | null | undefined;
};

export type InstagramPostCompany = {
  name: string | null | undefined;
  phone: string | null | undefined;
};

export const productCodeLabel = (code: number) => `Cód. ${code}`;

/** A legenda ainda tem o "Cód. N" deste produto (aceita "Cod 12", "Cód.12")? */
export const captionHasCode = (text: string, code: number): boolean =>
  new RegExp(`C[óo]d\\.?\\s*${code}(?!\\d)`, "i").test(text);

const toPrice = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** "R$ 650.000,00", "R$ 2.500,00/mês" ou null (sob consulta). */
export const captionPriceText = (product: Pick<InstagramPostProduct, "price" | "attributes">, segment: unknown) => {
  const price = toPrice(product.price);
  return price === null ? null : `${formatMoney(price)}${priceSuffix(segment, product.attributes)}`;
};

/** Telefone da empresa como aparece na legenda: "(91) 98046-6347". */
export const formatCompanyWhatsapp = (phone: string | null | undefined): string | null => {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length > 11 && digits.startsWith("55")) digits = digits.slice(2);
  if (digits.length < 10 || digits.length > 11) return null;
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  const split = rest.length === 9 ? 5 : 4;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
};

const oneLine = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

const slug = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const NEGOCIO_LABEL: Record<string, string> = {
  venda: "À venda",
  aluguel: "Para alugar",
  temporada: "Temporada",
};

const NEGOCIO_TAG: Record<string, string> = {
  venda: "imovelavenda",
  aluguel: "imovelparaalugar",
  temporada: "aluguelportemporada",
};

const NEGOCIO_SUFFIX: Record<string, string> = {
  venda: "avenda",
  aluguel: "paraalugar",
  temporada: "temporada",
};

const IMOVEL_TAG: Record<string, string> = {
  apartamento: "apartamento",
  casa: "casa",
  casa_condominio: "casaemcondominio",
  cobertura: "cobertura",
  kitnet: "kitnet",
  terreno: "terreno",
  comercial: "salacomercial",
  galpao: "galpao",
  rural: "chacara",
};

const VEICULO_TAG: Record<string, string> = {
  carro: "carros",
  moto: "motos",
  caminhao: "caminhoes",
};

const GENERO_TAG: Record<string, string> = {
  feminino: "modafeminina",
  masculino: "modamasculina",
  infantil: "modainfantil",
  unissex: "modaunissex",
};

const text = (attrs: Record<string, unknown>, key: string) =>
  typeof attrs[key] === "string" ? (attrs[key] as string) : "";

/** Hashtags do segmento, do tipo, do lugar e da empresa: sem acento e sem repetir. */
export const instagramHashtags = (params: {
  product: Pick<InstagramPostProduct, "attributes">;
  segment: unknown;
  companyName: string | null | undefined;
}): string[] => {
  const attrs = params.product.attributes ?? {};
  const words: string[] = [];
  switch (normalizeSegment(params.segment)) {
    case "real_estate": {
      const negocio = text(attrs, "negocio");
      const tipo = IMOVEL_TAG[text(attrs, "tipo")];
      words.push("imoveis");
      if (NEGOCIO_TAG[negocio]) words.push(NEGOCIO_TAG[negocio]);
      if (tipo) {
        words.push(tipo);
        if (NEGOCIO_SUFFIX[negocio]) words.push(`${tipo}${NEGOCIO_SUFFIX[negocio]}`);
      }
      const cidade = slug(text(attrs, "cidade"));
      if (cidade) words.push(cidade, `imoveis${cidade}`);
      words.push(slug(text(attrs, "bairro")));
      break;
    }
    case "vehicles": {
      words.push(VEICULO_TAG[text(attrs, "tipo")] ?? "veiculos", "veiculos", "seminovos");
      const marca = slug(text(attrs, "marca"));
      const modelo = slug(text(attrs, "modelo"));
      words.push(marca, modelo);
      if (marca && modelo) words.push(`${marca}${modelo}`);
      break;
    }
    case "fashion":
      words.push("moda", "lookdodia", GENERO_TAG[text(attrs, "genero")] ?? "", slug(text(attrs, "marca")));
      break;
    default:
      break;
  }
  words.push(slug(params.companyName));

  const tags: string[] = [];
  for (const word of words) {
    if (word.length < 2 || word.length > 30) continue;
    const tag = `#${word}`;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length === MAX_HASHTAGS) break;
  }
  return tags;
};

const cut = (value: string, max: number) => {
  if (value.length <= max) return value;
  // Emoji ocupa duas posições: metade dele deixaria o texto inválido
  return `${value.slice(0, Math.max(0, max - 1)).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
};

/**
 * Legenda pronta: título, negócio e preço, destaques do segmento, descrição,
 * chamada para o WhatsApp, código e hashtags. Se passar de 2.200 caracteres,
 * corta o texto do meio e mantém o fim (contato, código e hashtags).
 */
export const buildInstagramCaption = (params: {
  product: InstagramPostProduct;
  segment: unknown;
  company: InstagramPostCompany;
}): string => {
  const { product, segment, company } = params;
  const attrs = product.attributes ?? {};
  const name = oneLine(String(product.name ?? "").replace(/\*/g, ""));
  const price = captionPriceText(product, segment) ?? "Sob consulta";
  const negocio = normalizeSegment(segment) === "real_estate" ? NEGOCIO_LABEL[text(attrs, "negocio")] : undefined;

  const head = [`✨ ${name}`, `💰 ${negocio ? `${negocio}: ` : ""}${price}`];
  const highlights = attributeSummary(segment, attrs)
    .split(" · ")
    .filter(Boolean)
    .map((item) => `▪️ ${item}`);
  const description = String(product.description ?? "").trim();
  const body = [head.join("\n"), highlights.join("\n"), description].filter(Boolean).join("\n\n");

  const whatsapp = formatCompanyWhatsapp(company.phone);
  const contact = whatsapp ? `📲 Chame no WhatsApp: ${whatsapp}` : "📲 Chame a gente no Direct";
  const tags = instagramHashtags({ product, segment, companyName: company.name });
  const tail = `\n\n${contact}\n${productCodeLabel(product.code)}${tags.length ? `\n\n${tags.join(" ")}` : ""}`;

  return `${cut(body, INSTAGRAM_CAPTION_MAX - tail.length)}${tail}`;
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Confere a legenda reescrita pela IA: não pode sumir com o código, o preço
 * ou o WhatsApp, nem passar do limite. Devolve o motivo, ou null se está boa.
 */
export const rewrittenCaptionProblem = (params: {
  original: string;
  rewritten: string;
  code: number;
  priceText: string | null;
  phoneText: string | null;
}): string | null => {
  const rewritten = params.rewritten.trim();
  if (!rewritten) return "A legenda veio vazia.";
  if (rewritten.length > INSTAGRAM_CAPTION_MAX) return "A legenda passou de 2.200 caracteres.";
  if (!captionHasCode(rewritten, params.code)) return "A IA tirou o código do produto.";
  if (params.priceText && !rewritten.includes(params.priceText)) return "A IA mudou o preço.";
  // Valor em reais que não estava na legenda mandada é preço inventado
  const amounts = rewritten.match(/R\$\s*\d[\d.,]*/g) ?? [];
  if (amounts.some((amount) => !params.original.includes(amount.replace(/[.,]$/, "")))) {
    return "A IA colocou um valor que não está no cadastro.";
  }
  if (params.phoneText && !new RegExp(escapeRegExp(params.phoneText)).test(rewritten)) {
    return "A IA tirou o WhatsApp da empresa.";
  }
  return null;
};
