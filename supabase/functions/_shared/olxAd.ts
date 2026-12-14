// Anúncio da OLX a partir de um imóvel do Catálogo (segmento Imobiliária).
// Documentação: developers.olx.com.br/anuncio/api/import.html e
// anuncio/api/real_estate/*.html.
//
// Sem dependência de Deno: a function olx-ads monta o anúncio e o front usa
// olxAdProblems para mostrar o que falta antes de enviar.

export const OLX_MAX_IMAGES = 20;
export const OLX_SUBJECT_MAX = 90;
export const OLX_BODY_MAX = 6000;

type Attrs = Record<string, unknown>;

export type OlxProduct = {
  name: string;
  price: number | null;
  description: string | null;
  attributes: Attrs | null | undefined;
};

export type OlxCompany = { phone: string | null | undefined };

/** Subcategoria e tipo de cada "Tipo de imóvel" do nosso cadastro. */
const KIND: Record<string, { category: number; typeParam?: string; typeValue?: string }> = {
  apartamento: { category: 1020, typeParam: "apartment_type", typeValue: "1" },
  cobertura: { category: 1020, typeParam: "apartment_type", typeValue: "2" },
  kitnet: { category: 1020, typeParam: "apartment_type", typeValue: "4" },
  casa: { category: 1040, typeParam: "home_type", typeValue: "1" },
  casa_condominio: { category: 1040, typeParam: "home_type", typeValue: "3" },
  terreno: { category: 1100, typeParam: "re_land_type", typeValue: "1" },
  rural: { category: 1100, typeParam: "re_land_type", typeValue: "2" },
  comercial: { category: 1120 },
  galpao: { category: 1120, typeParam: "commercial_type", typeValue: "2" },
};

/** Características do cadastro → códigos da OLX, por subcategoria. */
const FEATURES: Record<number, Record<string, Record<string, string>>> = {
  1020: {
    apartment_features: { ar_condicionado: "1", varanda: "4", area_servico: "5", mobiliado: "12" },
    apartment_complex_features: { elevador: "2", portaria_24h: "4", aceita_pet: "5", academia: "6", piscina: "7" },
  },
  1040: {
    home_features: {
      ar_condicionado: "1",
      piscina: "2",
      varanda: "4",
      area_servico: "5",
      churrasqueira: "6",
      portaria_24h: "8",
      mobiliado: "10",
    },
    home_complex_features: { aceita_pet: "4", academia: "6" },
  },
  1100: { re_land_features: { piscina: "4", churrasqueira: "5" } },
  1120: { commercial_features: { elevador: "4", portaria_24h: "5" } },
};

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** 0 a 5 ("5 ou mais"), como a OLX pede quartos e vagas. */
const upToFive = (value: number) => String(Math.min(5, Math.max(0, Math.floor(value))));

/** Telefone com DDD, sem o 55: 10 ou 11 números. */
export const olxPhone = (phone: unknown): string | null => {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) digits = digits.slice(2);
  return /^\d{10,11}$/.test(digits) ? digits : null;
};

const cleanText = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();

/** Descrição do anúncio: a do cadastro ou, sem ela, o resumo do imóvel. */
const adBody = (product: OlxProduct, fallbackLines: string[]) => {
  const description = cleanText(product.description ?? "");
  const lines = fallbackLines.map(cleanText).filter(Boolean);
  const text = description || lines.join("\n");
  return text.slice(0, OLX_BODY_MAX);
};

/**
 * O que impede o imóvel de ir para a OLX, em frases prontas para a tela.
 * Lista vazia = pode enviar.
 */
export const olxAdProblems = (product: OlxProduct, company: OlxCompany, photoCount: number): string[] => {
  const attrs = product.attributes ?? {};
  const problems: string[] = [];
  const negocio = attrs.negocio;
  if (negocio === "temporada") problems.push("Imóvel de temporada ainda não vai para a OLX pelo Unxet.");
  else if (negocio !== "venda" && negocio !== "aluguel") problems.push("Escolha o negócio: venda ou aluguel.");
  const kind = typeof attrs.tipo === "string" ? KIND[attrs.tipo] : undefined;
  if (!kind) problems.push("Escolha o tipo de imóvel.");
  if (kind && (kind.category === 1020 || kind.category === 1040) && num(attrs.quartos) === null) {
    problems.push("Informe o número de quartos.");
  }
  if (!(product.price !== null && product.price >= 1)) problems.push("Informe o preço. A OLX não aceita \"Sob consulta\".");
  if (typeof attrs.cep !== "string" || !/^\d{8}$/.test(attrs.cep)) problems.push("Informe o CEP do imóvel.");
  const name = cleanText(product.name ?? "");
  if (name.length < 2) problems.push("O nome do imóvel precisa ter pelo menos 2 letras.");
  if (photoCount < 1) problems.push("Coloque pelo menos uma foto.");
  if (!olxPhone(company.phone)) {
    problems.push("Cadastre o telefone com DDD em Configurações > Dados da empresa. Ele vai no anúncio.");
  }
  return problems;
};

export type OlxInsertAd = {
  id: string;
  operation: "insert";
  category: number;
  subject: string;
  body: string;
  phone: number;
  type: "s" | "u";
  price: number;
  zipcode: string;
  params: Record<string, string | string[]>;
  images: string[];
};

/**
 * Anúncio pronto para /autoupload/import. Chame só depois de olxAdProblems
 * vir vazio; aqui os campos obrigatórios já são garantidos.
 */
export const buildOlxAd = (
  adId: string,
  product: OlxProduct,
  company: OlxCompany,
  imageUrls: string[],
  fallbackLines: string[] = [],
): OlxInsertAd => {
  const problems = olxAdProblems(product, company, imageUrls.length);
  if (problems.length) throw new Error(problems[0]);
  const attrs = product.attributes ?? {};
  const kind = KIND[String(attrs.tipo)];
  const params: Record<string, string | string[]> = {};
  if (kind.typeParam && kind.typeValue) params[kind.typeParam] = kind.typeValue;

  const quartos = num(attrs.quartos);
  if ((kind.category === 1020 || kind.category === 1040) && quartos !== null) params.rooms = upToFive(quartos);
  const banheiros = num(attrs.banheiros);
  // Banheiros vão de 1 a 5; 0 não é aceito, então não envia
  if ((kind.category === 1020 || kind.category === 1040) && banheiros !== null && banheiros >= 1) {
    params.bathrooms = upToFive(banheiros);
  }
  const vagas = num(attrs.vagas);
  if (kind.category !== 1100 && vagas !== null) params.garage_spaces = upToFive(vagas);
  const area = num(attrs.area_util) ?? num(attrs.area_total);
  if (area !== null && area >= 1) params.size = String(Math.round(area));
  // Valor 0 faz a OLX recusar o anúncio inteiro: só envia o que for maior que zero
  const iptu = num(attrs.iptu);
  if (iptu !== null && iptu >= 1) params.iptu = String(Math.round(iptu));
  const condominio = num(attrs.condominio);
  if (condominio !== null && condominio >= 1) params.condominio = String(Math.round(condominio));

  const chosen = Array.isArray(attrs.caracteristicas) ? attrs.caracteristicas.map(String) : [];
  for (const [param, map] of Object.entries(FEATURES[kind.category] ?? {})) {
    const codes = [...new Set(chosen.map((c) => map[c]).filter(Boolean))];
    if (codes.length) params[param] = codes;
  }

  return {
    id: adId,
    operation: "insert",
    category: kind.category,
    subject: cleanText(product.name).replace(/\n/g, " ").slice(0, OLX_SUBJECT_MAX),
    body: adBody(product, fallbackLines) || cleanText(product.name),
    phone: Number(olxPhone(company.phone)),
    type: attrs.negocio === "aluguel" ? "u" : "s",
    price: Math.round(Number(product.price)),
    zipcode: String(attrs.cep),
    params,
    images: [...new Set(imageUrls)].slice(0, OLX_MAX_IMAGES),
  };
};

// ─── Respostas da OLX ───────────────────────────────────────────────────────

const ERROR_TEXT: Record<string, string> = {
  NO_IMAGE: "A OLX não recebeu as fotos.",
  NO_REGION: "A OLX não reconheceu o CEP do imóvel.",
  UNDEFINED_AD_ID: "O anúncio foi enviado sem identificação.",
  ERROR_IMAGE_TOO_SMALL: "Alguma foto é pequena demais para a OLX.",
  ERROR_DOWNLOADING_IMAGE: "A OLX não conseguiu baixar as fotos. Tente enviar de novo.",
  ERROR_UPLOADING_IMAGE: "A OLX não conseguiu salvar as fotos. Tente enviar de novo.",
  NOT_ENOUGH_AD_SLOTS: "O plano da conta na OLX não tem mais vagas de anúncio.",
  REFUSED_SUSPECT_PRICE: "A OLX recusou o preço do anúncio.",
  REFUSED_SUSPECT_REGION: "A OLX recusou a região do anúncio.",
  REFUSED_SUSPECT_DUPLICATES: "A OLX achou que o anúncio é repetido.",
  REFUSED_SUSPECT_CATEGORY: "A OLX achou que o anúncio está na categoria errada.",
  REFUSED_DENOUNCE: "O anúncio foi denunciado na OLX.",
  REFUSED_GENERIC: "A OLX recusou o anúncio na moderação.",
};

const IMPORT_STATUS_TEXT: Record<number, string> = {
  [-1]: "A OLX teve um erro inesperado. Tente de novo em alguns minutos.",
  [-2]: "A OLX bloqueou por excesso de envios. Tente de novo mais tarde.",
  [-3]: "Não havia anúncio para enviar.",
  [-5]: "O envio de anúncios da OLX está fora do ar. Tente de novo mais tarde.",
  [-6]: "A conta da OLX não tem permissão para anunciar por integração. É preciso um plano profissional para empresas na OLX.",
  [-7]: "O plano da conta na OLX não tem mais vagas de anúncio.",
  [-8]: "O plano da conta na OLX não tem mais vagas de anúncio.",
};

/** Código da OLX (NO_REGION...) em frase para a tela. */
export const olxErrorText = (code: unknown): string => {
  const key = String(code ?? "").trim();
  return ERROR_TEXT[key] ?? (key ? `A OLX recusou o anúncio (${key.slice(0, 60)}).` : "A OLX recusou o anúncio.");
};

const firstMessageCode = (messages: unknown): string | null => {
  if (!Array.isArray(messages)) return null;
  for (const m of messages) {
    if (typeof m === "string" && m.trim()) return m.trim();
    const value = (m as Record<string, unknown>)?.error ?? (m as Record<string, unknown>)?.category;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
};

export type OlxImportResult = { ok: true; token: string } | { ok: false; error: string };

/** Resposta do PUT /autoupload/import. */
export const parseImportResponse = (body: unknown): OlxImportResult => {
  const data = (body ?? {}) as Record<string, unknown>;
  const code = Number(data.statusCode);
  const token = typeof data.token === "string" ? data.token : "";
  if (code === 0 && /^[A-Za-z0-9_-]{1,100}$/.test(token)) return { ok: true, token };
  if (code === -4) {
    const errors = Array.isArray(data.errors) ? data.errors : [];
    const first = errors[0] as Record<string, unknown> | undefined;
    return { ok: false, error: olxErrorText(firstMessageCode(first?.messages)) };
  }
  return { ok: false, error: IMPORT_STATUS_TEXT[code] ?? "A OLX não aceitou o envio. Tente de novo." };
};

export type OlxAdState =
  | { state: "waiting" }
  | { state: "published"; listId: string | null; url: string | null }
  | { state: "removed" }
  | { state: "refused"; error: string };

const safeUrl = (value: unknown): string | null => {
  const url = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\/([a-z0-9-]+\.)*olx\.com\.br\/\S{1,250}$/i.test(url) ? url.replace(/^http:/i, "https:") : null;
};

const safeListId = (value: unknown): string | null => {
  const id = String(value ?? "").trim();
  return /^\d{1,20}$/.test(id) ? id : null;
};

/**
 * Situação de um anúncio no POST /autoupload/import/{token} (campo ads[adId])
 * ou no GET /autoupload/ads/{list_id}.
 */
export const parseAdState = (entry: unknown, operation: "insert" | "delete"): OlxAdState => {
  const data = (entry ?? {}) as Record<string, unknown>;
  const status = String(data.status ?? "").toLowerCase();
  if (status === "accepted" || status === "accept") {
    if (operation === "delete") return { state: "removed" };
    return { state: "published", listId: safeListId(data.list_id), url: safeUrl(data.url) };
  }
  if (status === "deleted") return { state: "removed" };
  if (status === "refused" || status === "error") {
    return { state: "refused", error: olxErrorText(firstMessageCode(data.message ?? data.messages)) };
  }
  return { state: "waiting" };
};
