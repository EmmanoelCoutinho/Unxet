// Post do Instagram: dados da empresa para a legenda, fotos prontas, registro
// de cada peça usada (instagram_post_drafts) e "Reescrever com IA".
import { supabase } from "../../../lib/supabaseClient";
import { resolveMediaUrl } from "../../../lib/mediaUrls";
import { productPhotoUrl } from "./catalog";
import { renderInstagramPhoto } from "../utils/instagramImage";

export type PostContext = { name: string | null; phone: string | null; segment: string | null };

export const fetchPostContext = async (clinicId: string): Promise<PostContext> => {
  const { data, error } = await supabase.rpc("catalog_post_context", { p_clinic_id: clinicId });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { name: row?.name ?? null, phone: row?.phone ?? null, segment: row?.segment ?? null };
};

/** Baixa a foto do produto (link assinado) e prepara para o Instagram. */
export const instagramPhotoBlob = async (path: string, fitFrame: boolean): Promise<Blob> => {
  const url = await resolveMediaUrl(productPhotoUrl(path));
  if (!url) throw new Error("Não foi possível abrir uma das fotos.");
  const response = await fetch(url);
  if (!response.ok) throw new Error("Não foi possível baixar uma das fotos.");
  return renderInstagramPhoto(await response.blob(), fitFrame);
};

export type PostAction = "share" | "download" | "copy";

/** Guarda a peça usada. Falhar aqui não atrapalha quem está postando. */
export const recordPostDraft = async (params: {
  clinicId: string;
  productId: string;
  format: "4x5" | "original";
  caption: string;
  photos: string[];
  aiRewritten: boolean;
  action: PostAction;
}) => {
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("instagram_post_drafts").insert({
    clinic_id: params.clinicId,
    product_id: params.productId,
    format: params.format,
    caption: params.caption,
    photos: params.photos,
    ai_rewritten: params.aiRewritten,
    action: params.action,
    created_by: auth.user?.id,
  });
  if (error) console.warn("[INSTAGRAM_POST_DRAFT]", error.message);
};

/** "Reescrever com IA": a function confere o texto antes de devolver. */
export const rewriteCaptionWithAi = async (productId: string, caption: string): Promise<string> => {
  const { data, error } = await supabase.functions.invoke("instagram-caption", {
    body: { productId, caption },
  });
  if (error) {
    // A mensagem da function vem no corpo da resposta de erro
    const context = (error as { context?: Response }).context;
    const body = context ? await context.json().catch(() => null) : null;
    throw new Error(body?.error ?? "Não foi possível reescrever a legenda agora.");
  }
  if (typeof data?.caption !== "string") throw new Error("Não foi possível reescrever a legenda agora.");
  return data.caption;
};
