// Instagram da empresa: conta conectada, posts com métricas, comentários e
// publicação. Tudo passa pelas functions instagram-content e
// instagram-publish (o token da Meta nunca chega ao navegador).
import { supabase } from "../../../lib/supabaseClient";

export type FeedMetrics = {
  reach: number | null;
  views: number | null;
  saved: number | null;
  shares: number | null;
  total_interactions: number | null;
};

export type InstagramMedia = {
  id: string;
  caption: string;
  permalink: string | null;
  timestamp: string | null;
  mediaType: string | null;
  imageUrl: string | null;
  likes: number | null;
  comments: number | null;
  metrics: FeedMetrics | null;
  code: number | null;
  product: { id: string; name: string } | null;
  fromUnxet: boolean;
};

/** Story com a última leitura dos números (a Meta só informa nas 24 h dele). */
export type InstagramStory = {
  story_id: string;
  media_type: string | null;
  permalink: string | null;
  imageUrl: string | null;
  posted_at: string;
  last_read_at: string | null;
  reach: number | null;
  views: number | null;
  replies: number | null;
  shares: number | null;
  total_interactions: number | null;
  follows: number | null;
  profile_visits: number | null;
  taps_forward: number | null;
  taps_back: number | null;
  exits: number | null;
  swipes_forward: number | null;
};

export type InstagramReply = { id: string; text: string; username: string | null; timestamp: string | null };
export type InstagramComment = InstagramReply & { replies: InstagramReply[] };

/** Chama a function e devolve a mensagem de erro dela, em português. */
const invoke = async <T>(name: string, body: Record<string, unknown>, fallback: string): Promise<T> => {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    const payload = context ? await context.json().catch(() => null) : null;
    throw new Error(payload?.error ?? fallback);
  }
  return data as T;
};

export const fetchInstagramStatus = (clinicId: string) =>
  invoke<{ connected: boolean; username: string | null }>(
    "instagram-content",
    { action: "status", clinicId },
    "Não foi possível ver a conexão com o Instagram.",
  );

export const fetchInstagramMedia = (clinicId: string) =>
  invoke<{ username: string | null; media: InstagramMedia[] }>(
    "instagram-content",
    { action: "media", clinicId },
    "Não foi possível carregar os posts.",
  );

/** Lê os stories no ar agora e devolve os dos últimos 30 dias. */
export const fetchInstagramStories = (clinicId: string) =>
  invoke<{ stories: InstagramStory[]; warning: string | null }>(
    "instagram-content",
    { action: "stories", clinicId },
    "Não foi possível carregar os stories.",
  );

export const fetchInstagramComments = async (clinicId: string, mediaId: string) =>
  (
    await invoke<{ comments: InstagramComment[] }>(
      "instagram-content",
      { action: "comments", clinicId, mediaId },
      "Não foi possível carregar os comentários.",
    )
  ).comments;

export const replyToComment = (clinicId: string, commentId: string, message: string) =>
  invoke<{ id: string }>(
    "instagram-content",
    { action: "reply", clinicId, commentId, message },
    "Não foi possível responder o comentário.",
  );

export const sendPrivateReply = (clinicId: string, commentId: string, message: string) =>
  invoke<{ id: string }>(
    "instagram-content",
    { action: "private_reply", clinicId, commentId, message },
    "Não foi possível mandar a mensagem no Direct.",
  );

/**
 * Sobe as fotos já em 4:5 para a pasta da empresa e publica. A function apaga
 * as fotos temporárias depois que a Meta baixa.
 */
export const publishToInstagram = async (params: {
  clinicId: string;
  productId: string;
  caption: string;
  photos: Blob[];
  sourcePhotos: string[];
  aiRewritten: boolean;
}) => {
  const batch = crypto.randomUUID();
  const files: string[] = [];
  for (const [index, blob] of params.photos.entries()) {
    const path = `${params.clinicId}/instagram/${batch}/${String(index + 1).padStart(2, "0")}.jpg`;
    // Blob (não File): o supabase-js respeita o contentType
    const jpeg = new Blob([blob], { type: "image/jpeg" });
    const { error } = await supabase.storage
      .from("whatsapp-media")
      .upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
    if (error) {
      if (files.length) await supabase.storage.from("whatsapp-media").remove(files);
      throw new Error("Não foi possível enviar as fotos. Tente de novo.");
    }
    files.push(path);
  }
  return invoke<{ mediaId: string; permalink: string | null }>(
    "instagram-publish",
    {
      productId: params.productId,
      caption: params.caption,
      files,
      sourcePhotos: params.sourcePhotos,
      aiRewritten: params.aiRewritten,
    },
    "Não foi possível publicar no Instagram.",
  );
};
