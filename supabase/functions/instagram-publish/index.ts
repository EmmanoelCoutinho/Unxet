// deno-lint-ignore-file
// @ts-nocheck
/**
 * instagram-publish — "Publicar no Instagram" no Post do Instagram.
 *
 * Quem pode: quem tem catalog.manage na empresa, com o Catálogo no plano e o
 * Instagram conectado em Integrações (login do Facebook com
 * instagram_content_publish).
 *
 * O navegador prepara as fotos em 4:5 (1080x1350, JPEG) e sobe na pasta da
 * empresa (<empresa>/instagram/...). Aqui elas ganham link temporário para a
 * Meta baixar, viram um post (ou carrossel) e são publicadas. A peça fica em
 * instagram_post_drafts com ação "publish", id e link do post.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, hasClinicPermission } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import { MEDIA_BUCKET } from "../_shared/media.ts";
import { INSTAGRAM_CAPTION_MAX, INSTAGRAM_MAX_PHOTOS, captionHasCode, productCodeLabel } from "../_shared/instagramPost.ts";
import {
  graphGet,
  graphPost,
  instagramApiEnabled,
  loadInstagramConnection,
  metaErrorMessage,
} from "../_shared/instagramGraph.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// A Meta baixa as fotos logo ao criar o post; 1 hora sobra
const SIGNED_URL_TTL_SEC = 60 * 60;
// Foto costuma ficar pronta em segundos. O pedido inteiro tem um teto para
// responder antes do limite da edge function (150 s) e limpar as fotos.
const STATUS_POLL_MS = 2000;
const TIME_BUDGET_MS = 100_000;
// Mesmo post de novo logo depois (tentou de novo após erro): não publica duas vezes
const REPEAT_WINDOW_MS = 2 * 60 * 1000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class PublishError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera a Meta terminar de montar o post (status_code FINISHED) até o prazo. */
const waitReady = async (containerId: string, token: string, deadline: number) => {
  while (Date.now() < deadline) {
    const status = await graphGet(containerId, { fields: "status_code,status" }, token);
    if (!status.ok) throw new PublishError(502, metaErrorMessage(status.body, "O Instagram não respondeu. Tente de novo."));
    const code = status.body?.status_code;
    if (code === "FINISHED") return;
    if (code === "ERROR" || code === "EXPIRED") {
      console.warn("[INSTAGRAM_PUBLISH_CONTAINER]", code, status.body?.status);
      throw new PublishError(422, "O Instagram não aceitou as fotos. Confira com \"Ajustar ao Instagram\" e tente de novo.");
    }
    await sleep(STATUS_POLL_MS);
  }
  throw new PublishError(504, "O Instagram demorou para preparar o post. Tente de novo em alguns minutos.");
};

const createContainer = async (igUserId: string, params: Record<string, unknown>, token: string) => {
  const result = await graphPost(`${igUserId}/media`, params, token);
  const id = String(result.body?.id ?? "");
  if (!result.ok || !id) {
    console.warn("[INSTAGRAM_PUBLISH_MEDIA]", result.status, JSON.stringify(result.body?.error ?? {}));
    throw new PublishError(502, metaErrorMessage(result.body, "O Instagram não aceitou o post. Tente de novo."));
  }
  return id;
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  let uploaded: string[] = [];
  const deadline = Date.now() + TIME_BUDGET_MS;
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json(401, { error: "Faça login de novo." });
    if (!instagramApiEnabled(SUPABASE_URL)) {
      return json(403, { error: "Publicar no Instagram ainda não está liberado." });
    }

    const body = await req.json().catch(() => ({}));
    const productId = typeof body?.productId === "string" ? body.productId : "";
    const caption = typeof body?.caption === "string" ? body.caption.trim() : "";
    const files: string[] = Array.isArray(body?.files) ? body.files.filter((f) => typeof f === "string") : [];
    const sourcePhotos: string[] = Array.isArray(body?.sourcePhotos)
      ? body.sourcePhotos.filter((f) => typeof f === "string")
      : [];
    const aiRewritten = body?.aiRewritten === true;

    if (!UUID.test(productId)) return json(400, { error: "Produto inválido." });
    if (!caption || caption.length > INSTAGRAM_CAPTION_MAX) {
      return json(400, { error: "A legenda precisa ter entre 1 e 2.200 caracteres." });
    }
    if (files.length < 1 || files.length > INSTAGRAM_MAX_PHOTOS || sourcePhotos.length !== files.length) {
      return json(400, { error: `Escolha de 1 a ${INSTAGRAM_MAX_PHOTOS} fotos.` });
    }

    const { data: product, error: productErr } = await admin
      .from("products")
      .select("id, clinic_id, code")
      .eq("id", productId)
      .maybeSingle();
    if (productErr) throw productErr;
    if (!product) return json(404, { error: "Produto não encontrado." });
    const clinicId = product.clinic_id;

    if (!(await hasClinicPermission(admin, user.id, clinicId, "catalog.manage"))) {
      return json(403, { error: "Você não tem permissão para editar o catálogo." });
    }
    if (!(await clinicHasFeature(admin, clinicId, "catalog"))) {
      return json(403, { error: "O Catálogo não faz parte do seu plano." });
    }

    // Só arquivos preparados na pasta da empresa; daqui para frente a limpeza é nossa
    const folder = `${clinicId}/instagram/`;
    const safe = (path: string) =>
      path.startsWith(folder) && path.endsWith(".jpg") && !path.split("/").some((part) => part === ".." || part === "");
    if (!files.every(safe)) return json(400, { error: "Fotos inválidas." });
    uploaded = files;

    if (!captionHasCode(caption, product.code)) {
      return json(400, { error: `Deixe o ${productCodeLabel(product.code)} na legenda: ele liga os comentários ao cadastro.` });
    }

    const { data: images, error: imagesErr } = await admin
      .from("product_images")
      .select("storage_path")
      .eq("product_id", productId);
    if (imagesErr) throw imagesErr;
    const owned = new Set((images ?? []).map((row) => row.storage_path));
    if (!sourcePhotos.every((path) => owned.has(path))) return json(400, { error: "Fotos inválidas." });

    const { data: recent, error: recentErr } = await admin
      .from("instagram_post_drafts")
      .select("permalink")
      .eq("product_id", productId)
      .eq("action", "publish")
      .eq("caption", caption)
      .gte("published_at", new Date(Date.now() - REPEAT_WINDOW_MS).toISOString())
      .limit(1);
    if (recentErr) throw recentErr;
    if (recent?.length) {
      return json(409, { error: "Este post acabou de ser publicado. Confira no Instagram antes de publicar de novo." });
    }

    const connection = await loadInstagramConnection(admin, clinicId);
    if (!connection) {
      return json(409, { error: "Conecte o Instagram da empresa em Integrações para publicar." });
    }

    const { data: signed, error: signErr } = await admin.storage
      .from(MEDIA_BUCKET)
      .createSignedUrls(files, SIGNED_URL_TTL_SEC);
    if (signErr) throw signErr;
    const urls = (signed ?? []).map((item) => item?.signedUrl);
    if (urls.length !== files.length || urls.some((url) => !url)) {
      return json(400, { error: "Não foi possível abrir as fotos preparadas. Tente de novo." });
    }

    const { igUserId, token } = connection;
    let containerId: string;
    if (urls.length === 1) {
      containerId = await createContainer(igUserId, { image_url: urls[0], caption }, token);
    } else {
      // As fotos do carrossel sobem juntas, e cada uma precisa estar pronta antes do carrossel
      const children = await Promise.all(
        urls.map((url) => createContainer(igUserId, { image_url: url, is_carousel_item: true }, token)),
      );
      await Promise.all(children.map((child) => waitReady(child, token, deadline)));
      containerId = await createContainer(
        igUserId,
        { media_type: "CAROUSEL", children: children.join(","), caption },
        token,
      );
    }
    await waitReady(containerId, token, deadline);

    const published = await graphPost(`${igUserId}/media_publish`, { creation_id: containerId }, token);
    const mediaId = String(published.body?.id ?? "");
    if (!published.ok || !mediaId) {
      console.warn("[INSTAGRAM_PUBLISH]", published.status, JSON.stringify(published.body?.error ?? {}));
      return json(502, { error: metaErrorMessage(published.body, "O Instagram não publicou o post. Tente de novo.") });
    }

    // Daqui para frente o post já está no ar: nada aqui pode virar erro
    let permalink: string | null = null;
    try {
      const info = await graphGet(mediaId, { fields: "permalink" }, token);
      if (info.ok && typeof info.body?.permalink === "string") permalink = info.body.permalink;
    } catch (error) {
      console.warn("[INSTAGRAM_PUBLISH_PERMALINK]", error?.message ?? String(error));
    }

    const { error: draftErr } = await admin.from("instagram_post_drafts").insert({
      clinic_id: clinicId,
      product_id: productId,
      format: "4x5",
      caption,
      photos: sourcePhotos,
      ai_rewritten: aiRewritten,
      action: "publish",
      instagram_media_id: mediaId,
      published_at: new Date().toISOString(),
      permalink,
      created_by: user.id,
    });
    // O post já está no ar: falha no registro não vira erro para quem publicou
    if (draftErr) console.error("[INSTAGRAM_PUBLISH_DRAFT]", draftErr.message);

    return json(200, { mediaId, permalink });
  } catch (error) {
    if (error instanceof PublishError) return json(error.status, { error: error.message });
    console.error("[INSTAGRAM_PUBLISH_ERROR]", error?.message ?? String(error));
    return json(500, { error: "Não foi possível publicar agora. Tente de novo." });
  } finally {
    // As fotos preparadas só servem para a Meta baixar
    if (uploaded.length) {
      const { error } = await admin.storage.from(MEDIA_BUCKET).remove(uploaded);
      if (error) console.warn("[INSTAGRAM_PUBLISH_CLEANUP]", error.message);
    }
  }
});
