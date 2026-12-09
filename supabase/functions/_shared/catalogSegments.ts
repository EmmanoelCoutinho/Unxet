// Segmento da empresa (clinics.segment) e os campos extras do catálogo em cada
// um (products.attributes). Uma definição só para a tela de cadastro, o bot, a
// IA e, mais tarde, a OLX: mudar um campo aqui muda em todos.
//
// Sem dependência de Deno: o front importa este arquivo e o Vitest testa.

export const SEGMENTS = ["general", "real_estate", "vehicles", "fashion"] as const;
export type Segment = (typeof SEGMENTS)[number];

export type Option = { value: string; label: string };

export type SegmentField = {
  key: string;
  label: string;
  type: "select" | "multiselect" | "number" | "money" | "text" | "postal_code";
  options?: Option[];
  min?: number;
  max?: number;
  integer?: boolean;
  maxLength?: number;
  /** Campo que o cliente não vê (ex.: CEP do imóvel). */
  private?: boolean;
  /** Como aparece no resumo curto (card, lista do bot, 1ª linha da legenda). */
  summary?:
    | { kind: "label" | "text" | "year" }
    | { kind: "count"; singular: string; plural: string }
    | { kind: "unit"; unit: string }
    | { kind: "list"; prefix: string };
  /** Campos seguidos com o mesmo grupo viram um item só no resumo ("Fiat Argo"). */
  summaryJoin?: { group: string; separator: string };
  /** Junta campos numa linha só nos detalhes ("Condomínio: … · IPTU: …"). */
  detailGroup?: string;
  /** Filtro que a IA pode usar. */
  filter?: "eq" | "min" | "max" | "contains" | "includes";
  /** Texto de ajuda na tela. */
  placeholder?: string;
};

type SegmentInfo = { label: string; singular: string; plural: string; menu: string; description: string };

const INFO: Record<Segment, SegmentInfo> = {
  general: {
    label: "Outro",
    singular: "produto",
    plural: "Produtos",
    menu: "Catálogo",
    description: "Cadastro padrão: nome, preço, descrição e fotos.",
  },
  real_estate: {
    label: "Imobiliária",
    singular: "imóvel",
    plural: "Imóveis",
    menu: "Imóveis",
    description: "Venda e aluguel, quartos, vagas, área, condomínio, IPTU e localização.",
  },
  vehicles: {
    label: "Veículos",
    singular: "veículo",
    plural: "Veículos",
    menu: "Veículos",
    description: "Marca, modelo, ano, quilometragem, câmbio e combustível.",
  },
  fashion: {
    label: "Moda e roupas",
    singular: "produto",
    plural: "Produtos",
    menu: "Catálogo",
    description: "Tamanhos, cores, gênero, marca e material.",
  },
};

const opts = (...pairs: [string, string][]): Option[] => pairs.map(([value, label]) => ({ value, label }));

const FIELDS: Record<Segment, SegmentField[]> = {
  general: [],
  real_estate: [
    { key: "negocio", label: "Negócio", type: "select", filter: "eq", options: opts(["venda", "Venda"], ["aluguel", "Aluguel"], ["temporada", "Temporada"]) },
    {
      key: "tipo",
      label: "Tipo de imóvel",
      type: "select",
      filter: "eq",
      summary: { kind: "label" },
      options: opts(
        ["apartamento", "Apartamento"],
        ["casa", "Casa"],
        ["casa_condominio", "Casa em condomínio"],
        ["cobertura", "Cobertura"],
        ["kitnet", "Kitnet ou studio"],
        ["terreno", "Terreno ou lote"],
        ["comercial", "Sala ou loja comercial"],
        ["galpao", "Galpão"],
        ["rural", "Chácara, sítio ou fazenda"],
      ),
    },
    { key: "quartos", label: "Quartos", type: "number", integer: true, min: 0, max: 50, filter: "min", summary: { kind: "count", singular: "quarto", plural: "quartos" } },
    { key: "suites", label: "Suítes", type: "number", integer: true, min: 0, max: 50 },
    { key: "banheiros", label: "Banheiros", type: "number", integer: true, min: 0, max: 50 },
    { key: "vagas", label: "Vagas de garagem", type: "number", integer: true, min: 0, max: 100, filter: "min", summary: { kind: "count", singular: "vaga", plural: "vagas" } },
    { key: "area_util", label: "Área útil (m²)", type: "number", min: 1, max: 10000000, summary: { kind: "unit", unit: "m²" } },
    { key: "area_total", label: "Área total (m²)", type: "number", min: 1, max: 100000000 },
    { key: "condominio", label: "Condomínio", type: "money", detailGroup: "custos" },
    { key: "iptu", label: "IPTU", type: "money", detailGroup: "custos" },
    { key: "cep", label: "CEP", type: "postal_code", private: true, placeholder: "Não aparece para o cliente" },
    { key: "bairro", label: "Bairro", type: "text", maxLength: 80, filter: "contains", summary: { kind: "text" }, summaryJoin: { group: "local", separator: ", " } },
    { key: "cidade", label: "Cidade", type: "text", maxLength: 80, filter: "contains", summary: { kind: "text" }, summaryJoin: { group: "local", separator: ", " } },
    {
      key: "caracteristicas",
      label: "Características",
      type: "multiselect",
      filter: "includes",
      options: opts(
        ["piscina", "Piscina"],
        ["churrasqueira", "Churrasqueira"],
        ["elevador", "Elevador"],
        ["academia", "Academia"],
        ["portaria_24h", "Portaria 24h"],
        ["varanda", "Varanda"],
        ["area_servico", "Área de serviço"],
        ["ar_condicionado", "Ar-condicionado"],
        ["mobiliado", "Mobiliado"],
        ["aceita_pet", "Aceita pet"],
      ),
    },
  ],
  vehicles: [
    { key: "tipo", label: "Tipo", type: "select", filter: "eq", options: opts(["carro", "Carro"], ["moto", "Moto"], ["caminhao", "Caminhão"], ["outro", "Outro"]) },
    { key: "marca", label: "Marca", type: "text", maxLength: 40, filter: "contains", summary: { kind: "text" }, summaryJoin: { group: "nome", separator: " " } },
    { key: "modelo", label: "Modelo", type: "text", maxLength: 60, filter: "contains", summary: { kind: "text" }, summaryJoin: { group: "nome", separator: " " } },
    { key: "ano", label: "Ano", type: "number", integer: true, min: 1900, max: 2100, filter: "min", summary: { kind: "year" } },
    { key: "km", label: "Quilometragem", type: "number", integer: true, min: 0, max: 5000000, filter: "max", summary: { kind: "unit", unit: "km" } },
    { key: "cambio", label: "Câmbio", type: "select", filter: "eq", summary: { kind: "label" }, options: opts(["manual", "Manual"], ["automatico", "Automático"]) },
    {
      key: "combustivel",
      label: "Combustível",
      type: "select",
      filter: "eq",
      options: opts(["flex", "Flex"], ["gasolina", "Gasolina"], ["etanol", "Etanol"], ["diesel", "Diesel"], ["eletrico", "Elétrico"], ["hibrido", "Híbrido"]),
    },
    { key: "cor", label: "Cor", type: "text", maxLength: 30 },
    { key: "portas", label: "Portas", type: "number", integer: true, min: 0, max: 10 },
  ],
  fashion: [
    {
      key: "tamanhos",
      label: "Tamanhos",
      type: "multiselect",
      filter: "includes",
      summary: { kind: "list", prefix: "Tamanhos" },
      options: opts(
        ["PP", "PP"], ["P", "P"], ["M", "M"], ["G", "G"], ["GG", "GG"], ["XGG", "XGG"],
        ["34", "34"], ["36", "36"], ["38", "38"], ["40", "40"], ["42", "42"], ["44", "44"], ["46", "46"], ["48", "48"],
        ["unico", "Tamanho único"],
      ),
    },
    { key: "cores", label: "Cores", type: "text", maxLength: 80, filter: "contains", summary: { kind: "text" }, placeholder: "Ex.: Azul, preto" },
    { key: "genero", label: "Gênero", type: "select", filter: "eq", options: opts(["feminino", "Feminino"], ["masculino", "Masculino"], ["unissex", "Unissex"], ["infantil", "Infantil"]) },
    { key: "marca", label: "Marca", type: "text", maxLength: 40, filter: "contains" },
    { key: "material", label: "Material", type: "text", maxLength: 60 },
  ],
};

export const normalizeSegment = (value: unknown): Segment =>
  (SEGMENTS as readonly string[]).includes(String(value)) ? (value as Segment) : "general";

export const segmentInfo = (segment: unknown) => INFO[normalizeSegment(segment)];

export const segmentFields = (segment: unknown) => FIELDS[normalizeSegment(segment)];

// ─── Valores ────────────────────────────────────────────────────────────────

const toNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  let text = value.trim().replace(/^R\$\s*/, "");
  if (!text) return null;
  // Formato brasileiro: ponto de milhar e vírgula decimal
  if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

const cleanValue = (field: SegmentField, raw: unknown): unknown => {
  const allowed = new Set((field.options ?? []).map((o) => o.value));
  switch (field.type) {
    case "select":
      return typeof raw === "string" && allowed.has(raw) ? raw : undefined;
    case "multiselect": {
      if (!Array.isArray(raw)) return undefined;
      const list = [...new Set(raw.filter((v): v is string => typeof v === "string" && allowed.has(v)))];
      return list.length ? list : undefined;
    }
    case "number":
    case "money": {
      const n = toNumber(raw);
      if (n === null) return undefined;
      if (field.type === "money") return n >= 0 && n <= 9999999999.99 ? Math.round(n * 100) / 100 : undefined;
      if (field.integer && !Number.isInteger(n)) return undefined;
      if ((field.min !== undefined && n < field.min) || (field.max !== undefined && n > field.max)) return undefined;
      return n;
    }
    case "postal_code": {
      const digits = typeof raw === "string" || typeof raw === "number" ? String(raw).replace(/\D/g, "") : "";
      return digits.length === 8 ? digits : undefined;
    }
    case "text": {
      if (typeof raw !== "string") return undefined;
      const text = raw.replace(/\s+/g, " ").trim().slice(0, field.maxLength ?? 80);
      return text || undefined;
    }
  }
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isBlank = (raw: unknown) =>
  raw === undefined ||
  raw === null ||
  (typeof raw === "string" && !raw.trim()) ||
  (Array.isArray(raw) && raw.length === 0);

/** Faixa aceita pelo campo, para a mensagem de erro ("entre 0 e 50"). */
const rangeHint = (field: SegmentField) => {
  if (field.type === "postal_code") return "use os 8 números do CEP";
  if (field.type === "money") return "use um valor em reais";
  if (field.min === undefined || field.max === undefined) return "confira o valor";
  const fmt = (n: number) => n.toLocaleString("pt-BR");
  return `use ${field.integer ? "um número inteiro" : "um número"} entre ${fmt(field.min)} e ${fmt(field.max)}`;
};

/**
 * Campos do segmento que foram preenchidos mas seriam descartados ao salvar
 * (fora da faixa, CEP incompleto...). O cadastro avisa em vez de perder o
 * valor em silêncio.
 */
export const rejectedAttributeFields = (
  segment: unknown,
  raw: unknown,
): Array<{ key: string; label: string; hint: string }> => {
  if (!isPlainObject(raw)) return [];
  return segmentFields(segment)
    .filter((field) => !isBlank(raw[field.key]) && cleanValue(field, raw[field.key]) === undefined)
    .map((field) => ({ key: field.key, label: field.label, hint: rangeHint(field) }));
};

/**
 * Só valores válidos dos campos do segmento. Com keepOtherSegments, guarda
 * também os campos de outros segmentos (a empresa trocou de segmento e não
 * pode perder o que já cadastrou).
 */
export const normalizeAttributes = (
  segment: unknown,
  raw: unknown,
  options: { keepOtherSegments?: boolean } = {},
): Record<string, unknown> => {
  if (!isPlainObject(raw)) return {};
  const current = segmentFields(segment);
  const result: Record<string, unknown> = {};
  const clean = (field: SegmentField) => {
    if (!(field.key in raw) || field.key in result) return;
    const value = cleanValue(field, raw[field.key]);
    if (value !== undefined) result[field.key] = value;
  };
  current.forEach(clean);
  if (options.keepOtherSegments) {
    for (const other of SEGMENTS) {
      // Campo com o mesmo nome em outro segmento (tipo, marca): o valor válido lá não se perde
      for (const field of FIELDS[other]) clean(field);
    }
  }
  return result;
};

// ─── Textos ─────────────────────────────────────────────────────────────────

const thousands = (n: number) => {
  const [int, dec] = String(n).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+$)/g, ".");
  return dec ? `${grouped},${dec}` : grouped;
};

export const formatMoney = (n: number) => {
  const [reais, centavos] = n.toFixed(2).split(".");
  return `R$ ${reais.replace(/\B(?=(\d{3})+$)/g, ".")},${centavos}`;
};

const optionLabel = (field: SegmentField, value: string) =>
  field.options?.find((o) => o.value === value)?.label ?? value;

/** Valor pronto para mostrar ("Apartamento", "R$ 500,00", "Piscina, Elevador"). */
export const formatValue = (field: SegmentField, value: unknown): string => {
  if (value === undefined || value === null || value === "") return "";
  switch (field.type) {
    // Valor que não é opção do campo (de outro segmento, ou gravado fora da tela) não aparece
    case "select":
      return field.options?.some((o) => o.value === String(value)) ? optionLabel(field, String(value)) : "";
    case "multiselect":
      return Array.isArray(value)
        ? value
            .filter((v) => field.options?.some((o) => o.value === String(v)))
            .map((v) => optionLabel(field, String(v)))
            .join(", ")
        : "";
    case "money":
      return typeof value === "number" ? formatMoney(value) : "";
    case "number":
      return typeof value === "number" ? thousands(value) : "";
    default:
      // O banco só garante um objeto pequeno: o texto não passa do tamanho do campo
      return typeof value === "string" ? value.slice(0, field.maxLength ?? 80) : "";
  }
};

const summaryText = (field: SegmentField, value: unknown): string => {
  const summary = field.summary;
  if (!summary) return "";
  const text = formatValue(field, value);
  if (!text) return "";
  switch (summary.kind) {
    case "count":
      return `${text} ${value === 1 ? summary.singular : summary.plural}`;
    case "unit":
      return `${text} ${summary.unit}`;
    case "year":
      return String(value);
    case "list":
      return `${summary.prefix}: ${text}`;
    default:
      return text;
  }
};

/** Resumo de uma linha: "Apartamento · 2 quartos · 1 vaga · 70 m² · Centro, Campinas". */
export const attributeSummary = (segment: unknown, attributes: unknown): string => {
  const attrs = isPlainObject(attributes) ? attributes : {};
  const parts: { text: string; group?: string }[] = [];
  for (const field of segmentFields(segment)) {
    const text = summaryText(field, attrs[field.key]);
    if (!text) continue;
    const last = parts[parts.length - 1];
    if (field.summaryJoin && last?.group === field.summaryJoin.group) {
      last.text = `${last.text}${field.summaryJoin.separator}${text}`;
    } else {
      parts.push({ text, group: field.summaryJoin?.group });
    }
  }
  return parts.map((p) => p.text).join(" · ");
};

/** Linhas da legenda: o resumo e os detalhes (sem campos privados). */
export const attributeLines = (segment: unknown, attributes: unknown): string[] => {
  const attrs = isPlainObject(attributes) ? attributes : {};
  const lines: (string | string[])[] = [];
  const summary = attributeSummary(segment, attrs);
  if (summary) lines.push(summary);
  const groups = new Map<string, string[]>();
  for (const field of segmentFields(segment)) {
    if (field.summary || field.private) continue;
    const text = formatValue(field, attrs[field.key]);
    if (!text) continue;
    const item = `${field.label}: ${text}`;
    if (!field.detailGroup) {
      lines.push(item);
      continue;
    }
    // Campos do mesmo grupo ficam na linha do primeiro deles
    const group = groups.get(field.detailGroup);
    if (group) {
      group.push(item);
    } else {
      const created = [item];
      groups.set(field.detailGroup, created);
      lines.push(created);
    }
  }
  return lines.map((line) => (Array.isArray(line) ? line.join(" · ") : line));
};

/** "/mês" no aluguel e "/diária" na temporada (imobiliária). */
export const priceSuffix = (segment: unknown, attributes: unknown): string => {
  if (normalizeSegment(segment) !== "real_estate" || !isPlainObject(attributes)) return "";
  if (attributes.negocio === "aluguel") return "/mês";
  if (attributes.negocio === "temporada") return "/diária";
  return "";
};

// ─── Filtros da IA ──────────────────────────────────────────────────────────

const filterKey = (field: SegmentField) =>
  field.filter === "min" ? `${field.key}_min` : field.filter === "max" ? `${field.key}_max` : field.key;

export type JsonProp = { type: string | string[]; description: string; enum?: (string | null)[]; items?: unknown };

/** Propriedades da ferramenta de busca da IA: preço e os filtros do segmento (null = sem filtro). */
/** Filtros que o banco aplica direto (igual e contém), para não perder itens além do limite de busca. */
export const databaseFilters = (segment: unknown, filters: Record<string, unknown>) =>
  segmentFields(segment)
    .filter((field) => (field.filter === "eq" || field.filter === "contains") && typeof filters[field.key] === "string")
    .map((field) => ({
      column: `attributes->>${field.key}`,
      kind: field.filter as "eq" | "contains",
      // Só letras, números e espaço: nada de curinga nem separador do PostgREST
      value: String(filters[field.key]).replace(/[^\p{L}\p{N} -]/gu, " ").replace(/\s+/g, " ").trim(),
    }))
    .filter((f) => f.value);

export const filterToolProperties = (segment: unknown): Record<string, JsonProp> => {
  const props: Record<string, JsonProp> = {
    preco_min: { type: ["number", "null"], description: "Preço mínimo em reais, ou null." },
    preco_max: { type: ["number", "null"], description: "Preço máximo em reais, ou null." },
  };
  for (const field of segmentFields(segment)) {
    if (!field.filter || field.private) continue;
    const key = filterKey(field);
    const values = (field.options ?? []).map((o) => o.value);
    if (field.filter === "eq") {
      props[key] = { type: ["string", "null"], enum: [...values, null], description: `${field.label}, ou null.` };
    } else if (field.filter === "includes") {
      props[key] = {
        type: ["array", "null"],
        items: { type: "string", enum: values },
        description: `${field.label} que o cliente exige (todos), ou null.`,
      };
    } else if (field.filter === "contains") {
      props[key] = { type: ["string", "null"], description: `${field.label} (parte do texto), ou null.` };
    } else {
      props[key] = {
        type: [field.integer ? "integer" : "number", "null"],
        description: `${field.label} ${field.filter === "min" ? "mínimo" : "máximo"}, ou null.`,
      };
    }
  }
  return props;
};

const normalizeText = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/** O produto atende a todos os filtros preenchidos? */
export const matchesFilters = (
  segment: unknown,
  product: { price: number | null; attributes?: unknown },
  filters: Record<string, unknown>,
): boolean => {
  const attrs = isPlainObject(product.attributes) ? product.attributes : {};
  // Sem valor, lista vazia ou mínimo 0 = sem filtro (a IA às vezes manda 0 em vez de null)
  const has = (key: string) => {
    const value = filters[key];
    if (value === null || value === undefined || value === "") return false;
    if (Array.isArray(value)) return value.length > 0;
    if (key.endsWith("_min") && Number(value) <= 0) return false;
    return true;
  };
  if (has("preco_min") && !(product.price !== null && product.price >= Number(filters.preco_min))) return false;
  if (has("preco_max") && !(product.price !== null && product.price <= Number(filters.preco_max))) return false;
  for (const field of segmentFields(segment)) {
    if (!field.filter) continue;
    const key = filterKey(field);
    if (!has(key)) continue;
    const wanted = filters[key];
    const value = attrs[field.key];
    switch (field.filter) {
      case "eq":
        if (value !== wanted) return false;
        break;
      case "min":
        if (typeof value !== "number" || value < Number(wanted)) return false;
        break;
      case "max":
        if (typeof value !== "number" || value > Number(wanted)) return false;
        break;
      case "contains":
        if (!normalizeText(value).includes(normalizeText(wanted))) return false;
        break;
      case "includes": {
        const list = Array.isArray(value) ? value : [];
        if (!Array.isArray(wanted) || !wanted.every((w) => list.includes(w))) return false;
        break;
      }
    }
  }
  return true;
};
