import { supabase } from "../../../lib/supabaseClient";
import type { Product, ProductInput, ProductStatusFilter } from "../types";
import { productPhotoPath, searchWords, type PhotoDraft } from "../utils/catalog";

const BUCKET = "whatsapp-media";
export const PRODUCTS_PAGE = 40;

/** Referência da foto no formato público; SecureImage troca pelo link assinado. */
export const productPhotoUrl = (path: string) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

export const catalogErrorMessage = (err: unknown, fallback: string) => {
  const { code, message = "" } = (err ?? {}) as { code?: string; message?: string };
  if (code === "42501" || /row-level security|permission denied/i.test(message)) {
    return "Você não tem permissão para editar o catálogo.";
  }
  // Mensagens das regras do catálogo já vêm prontas para mostrar
  if (code === "P0001" || /^Não foi possível/.test(message)) return message;
  return fallback;
};

type ProductRow = {
  code: number;
  id: string;
  name: string;
  // numeric chega como texto ou número pelo PostgREST
  price: string | number | null;
  description: string | null;
  active: boolean;
  attributes: Record<string, unknown> | null;
  product_images: { storage_path: string; position: number }[] | null;
};

const mapProduct = (row: ProductRow): Product => ({
  id: row.id,
  code: row.code,
  name: row.name,
  price: row.price === null ? null : Number(row.price),
  description: row.description,
  active: row.active,
  attributes: row.attributes && typeof row.attributes === "object" ? row.attributes : {},
  photos: [...(row.product_images ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((image) => image.storage_path),
});

export const listProducts = async (params: {
  clinicId: string;
  search: string;
  status: ProductStatusFilter;
  page: number;
}): Promise<{ products: Product[]; total: number }> => {
  const from = params.page * PRODUCTS_PAGE;
  let query = supabase
    .from("products")
    .select("id, code, name, price, description, active, attributes, product_images(storage_path, position)", { count: "exact" })
    .eq("clinic_id", params.clinicId);
  if (params.status !== "all") query = query.eq("active", params.status === "active");
  for (const word of searchWords(params.search)) query = query.ilike("search_text", `%${word}%`);

  const { data, error, count } = await query
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + PRODUCTS_PAGE - 1);
  // A lista encolheu enquanto a tela estava aberta
  if (error?.code === "PGRST103") return { products: [], total: 0 };
  if (error) throw error;
  const products = ((data ?? []) as ProductRow[]).map(mapProduct);
  return { products, total: count ?? products.length };
};

const uploadPhoto = async (clinicId: string, file: File) => {
  const path = productPhotoPath(clinicId, file);
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type });
  if (error) throw new Error(`Não foi possível enviar a foto ${file.name}. Tente de novo.`);
  return path;
};

/**
 * Sobe as fotos novas e salva produto e fotos de uma vez. onUploaded guarda o
 * caminho já enviado: se o salvamento falhar, tentar de novo não reenvia.
 */
export const saveProduct = async (params: {
  clinicId: string;
  id: string | null;
  input: ProductInput;
  onUploaded: (key: string, path: string) => void;
}) => {
  const { clinicId, id, input, onUploaded } = params;
  const ensureUploaded = async (photo: PhotoDraft) => {
    if (photo.path) return photo.path;
    const path = await uploadPhoto(clinicId, photo.file!);
    onUploaded(photo.key, path);
    return path;
  };
  const paths: string[] = [];
  for (const photo of input.photos) paths.push(await ensureUploaded(photo));

  const { error } = await supabase.rpc("catalog_save_product", {
    p_clinic_id: clinicId,
    p_id: id,
    p_name: input.name,
    p_price: input.price,
    p_description: input.description,
    p_active: input.active,
    p_images: paths,
    p_attributes: input.attributes,
  });
  if (error) throw error;
};

/** A empresa tem pelo menos um produto ativo? (opção "Produto" no anexo da conversa) */
export const hasActiveProducts = async (clinicId: string) => {
  const { count, error } = await supabase
    .from("products")
    .select("id", { count: "exact", head: true })
    .eq("clinic_id", clinicId)
    .eq("active", true);
  if (error) throw error;
  return (count ?? 0) > 0;
};

export const deleteProduct = async (clinicId: string, id: string) => {
  // Sem permissão o banco não apaga nada e não dá erro: confere se apagou
  const { data, error } = await supabase
    .from("products")
    .delete()
    .eq("id", id)
    .eq("clinic_id", clinicId)
    .select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("Não foi possível excluir: o produto não existe mais ou você não tem permissão.");
};
