import { parseMoney } from "../../../lib/money";
import { productCaption as sharedCaption, productPrice } from "../../../../supabase/functions/_shared/catalog.ts";
import { segmentFields } from "../../../../supabase/functions/_shared/catalogSegments.ts";

// Limite do banco (product_images.position) e do envio pelo bot
export const MAX_PHOTOS = 10;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 700;
// numeric(12, 2)
const PRICE_MAX = 9999999999.99;

const PHOTO_EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png" };
export const PHOTO_ACCEPT = "image/jpeg,image/png";

/** Foto no formulário: já salva (path) ou escolhida agora (file). */
export type PhotoDraft = {
  key: string;
  path: string | null;
  file: File | null;
  /** Prévia local da foto escolhida agora. */
  previewUrl: string | null;
};

/** Motivo de recusar a foto, ou null se pode. */
export const checkPhoto = (file: File): string | null => {
  if (!PHOTO_EXTENSION[file.type]) return "use fotos em JPG ou PNG";
  if (file.size === 0) return "o arquivo está vazio";
  if (file.size > MAX_PHOTO_BYTES) return "a foto passa de 5 MB";
  return null;
};

export const addPhotos = (current: PhotoDraft[], files: File[], make: (file: File) => PhotoDraft) => {
  const photos = [...current];
  const errors: string[] = [];
  let left = 0;
  for (const file of files) {
    const problem = checkPhoto(file);
    if (problem) errors.push(`${file.name}: ${problem}.`);
    else if (photos.length >= MAX_PHOTOS) left++;
    else photos.push(make(file));
  }
  if (left > 0) {
    errors.push(
      `Cada produto pode ter até ${MAX_PHOTOS} fotos. ${left === 1 ? "1 foto ficou" : `${left} fotos ficaram`} de fora.`,
    );
  }
  return { photos, errors };
};

export const movePhoto = (photos: PhotoDraft[], from: number, to: number) => {
  if (to < 0 || to >= photos.length || from < 0 || from >= photos.length) return photos;
  const next = [...photos];
  const [photo] = next.splice(from, 1);
  next.splice(to, 0, photo);
  return next;
};

type ProductFields = { name: string; price: number | null; description: string | null };

export const validateProduct = (
  form: {
    name: string;
    price: string;
    description: string;
  },
  /** "produto", "imóvel", "veículo"... (segmento da empresa) */
  noun = "produto",
): { ok: true; value: ProductFields } | { ok: false; error: string; field?: "name" | "price" } => {
  const name = form.name.trim();
  if (!name) return { ok: false, error: `Escreva o nome do ${noun}.`, field: "name" };
  const price = parseMoney(form.price);
  if (price !== null && !(price >= 0 && price <= PRICE_MAX)) {
    return { ok: false, error: "Preço inválido. Ex.: 150 ou 1.500,00", field: "price" };
  }
  return { ok: true, value: { name, price, description: form.description.trim() || null } };
};

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const formatPrice = (price: number | null) => (price === null ? "Sob consulta" : currency.format(price));

// numeric(12, 2): até 12 dígitos contando os centavos
const PRICE_MAX_DIGITS = 12;

/**
 * Campo de preço com máscara de real: só números, e cada dígito entra pelos
 * centavos ("4990" vira "R$ 49,90"). Apagar tudo deixa vazio (sob consulta).
 */
export const maskPriceInput = (value: string) => {
  const digits = value.replace(/\D/g, "").slice(0, PRICE_MAX_DIGITS);
  // Menos de 3 dígitos só com zeros: a pessoa apagou o preço
  if (!digits || (digits.length < 3 && /^0+$/.test(digits))) return "";
  const cents = digits.replace(/^0+(?=\d{3})/, "").padStart(3, "0");
  const reais = cents.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ".");
  return `R$ ${reais},${cents.slice(-2)}`;
};

type CaptionProduct = {
  name: string;
  price: number | null;
  description: string | null;
  attributes?: Record<string, unknown>;
};

/** Legenda do produto: a mesma que o bot e a IA mandam (nome, preço, campos e descrição). */
export const productCaption = (product: CaptionProduct, segment?: unknown) =>
  sharedCaption({ id: "", photos: [], ...product }, segment);

/** Preço com "/mês" no aluguel de imóvel. */
export const priceLabel = (product: Pick<CaptionProduct, "price" | "attributes">, segment?: unknown) =>
  productPrice(product, segment);

/** Valores salvos → texto do formulário (máscara de real e de CEP, decimal com vírgula). */
export const attributesToForm = (segment: unknown, attributes: Record<string, unknown>) => {
  const form: Record<string, unknown> = { ...attributes };
  for (const field of segmentFields(segment)) {
    const value = attributes[field.key];
    if (typeof value === "number") {
      form[field.key] = field.type === "money" ? maskPriceInput(value.toFixed(2)) : String(value).replace(".", ",");
    } else if (field.type === "postal_code" && typeof value === "string" && value.length === 8) {
      form[field.key] = `${value.slice(0, 5)}-${value.slice(5)}`;
    }
  }
  return form;
};

export type ProductMessage = { type: "image" | "text"; text?: string; mediaUrl?: string; mediaMimeType?: string };

/**
 * Mensagens para enviar o produto na conversa: as fotos na ordem, com a
 * legenda na primeira. Canal sem legenda (Instagram, Messenger): fotos e depois
 * o texto. Sem foto: só o texto.
 */
export const productMessages = (
  product: CaptionProduct & { photos: string[] },
  options: { captionsSupported: boolean; photoUrl: (path: string) => string; segment?: unknown },
): ProductMessage[] => {
  const caption = productCaption(product, options.segment);
  const photos: ProductMessage[] = product.photos.slice(0, MAX_PHOTOS).map((path, index) => ({
    type: "image",
    mediaUrl: options.photoUrl(path),
    mediaMimeType: path.endsWith(".png") ? "image/png" : "image/jpeg",
    ...(index === 0 && options.captionsSupported ? { text: caption } : {}),
  }));
  if (photos.length > 0 && options.captionsSupported) return photos;
  return [...photos, { type: "text", text: caption }];
};

/** Palavras da busca; mesma regra de public.catalog_normalize (products.search_text). */
export const searchWords = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

/** Nome gerado: o nome original pode ter acento, que o Storage recusa. */
export const productPhotoPath = (clinicId: string, file: File) =>
  `${clinicId}/products/${crypto.randomUUID()}.${PHOTO_EXTENSION[file.type]}`;
