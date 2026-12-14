// deno-lint-ignore-file
// @ts-nocheck
/**
 * instagram-content — tela Instagram: posts com métricas e comentários.
 *
 * Quem pode: quem tem catalog.manage na empresa, com o Catálogo no plano.
 * Usa a conta do Instagram ligada em Integrações (token da página, só aqui).
 *
 * Ações (body.action):
 * - status: a conta está conectada? (@usuário)
 * - media: últimos posts com curtidas, comentários, métricas
 *   (instagram_manage_insights) e o cadastro ligado pelo "Cód. N"
 * - comments: comentários e respostas de um post (instagram_manage_comments)
 * - reply: resposta pública a um comentário
 * - private_reply: mensagem no Direct para quem comentou (uma por comentário,
 *   em até 7 dias; instagram_manage_messages)
 *
 * Os comentários são buscados na hora: os webhooks do app da Meta apontam
 * para a produção, e o develop precisa disto para o vídeo do pedido.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, hasClinicPermission } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import {
  FEED_METRICS,
  graphGet,
  graphPost,
  instagramApiEnabled,
  isGraphId,
  loadInstagramConnection,
  metaErrorMessage,
  pickInsights,
  productCodeFromCaption,
} from "../_shared/instagramGraph.ts";
import { storiesReadRecently, syncClinicStories } from "../_shared/instagramStories.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const MEDIA_LIMIT = 12;
// Aba Stories: últimos 30 dias, até 60 stories, imagem por link de 1 h
const STORIES_DAYS = 30;
const STORIES_LIMIT = 60;
const STORY_IMAGE_TTL_SEC = 60 * 60;
const MESSAGE_MAX = 1000;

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

const mapComment = (c: any) => ({
  id: String(c?.id ?? ""),
  text: String(c?.text ?? ""),
  username: c?.username ?? null,
  timestamp: c?.timestamp ?? null,
  replies: (Array.isArray(c?.replies?.data) ? c.replies.data : []).map((r: any) => ({
    id: String(r?.id ?? ""),
    text: String(r?.text ?? ""),
    username: r?.username ?? null,
    timestamp: r?.timestamp ?? null,
  })),
});

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json(401, { error: "Faça login de novo." });
    if (!instagramApiEnabled(SUPABASE_URL)) {
      return json(403, { error: "O Instagram no Unxet ainda não está liberado." });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");
    const clinicId = typeof body?.clinicId === "string" ? body.clinicId : "";
    if (!UUID.test(clinicId)) return json(400, { error: "Empresa inválida." });

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    if (!(await hasClinicPermission(admin, user.id, clinicId, "catalog.manage"))) {
      return json(403, { error: "Você não tem permissão para o Instagram da empresa." });
    }
    if (!(await clinicHasFeature(admin, clinicId, "catalog"))) {
      return json(403, { error: "O Catálogo não faz parte do seu plano." });
    }

    const connection = await loadInstagramConnection(admin, clinicId);
    if (action === "status") {
      return json(200, { connected: Boolean(connection), username: connection?.username ?? null });
    }
    if (!connection) return json(409, { error: "Conecte o Instagram da empresa em Integrações." });
    const { igUserId, token } = connection;

    if (action === "stories") {
      // Lê os stories no ar agora (a Meta só guarda os números por 24 h);
      // falha aqui não impede de mostrar o que já foi guardado
      let syncWarning: string | null = null;
      try {
        if (!(await storiesReadRecently(admin, clinicId))) await syncClinicStories(admin, clinicId, connection);
      } catch (err) {
        const meta = (err as { meta?: unknown })?.meta;
        console.warn("[INSTAGRAM_STORIES]", meta ? JSON.stringify(meta) : (err as Error)?.message);
        syncWarning = metaErrorMessage({ error: meta }, "Não foi possível ler os stories no ar agora.");
      }
      const since = new Date(Date.now() - STORIES_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const { data: rows, error: rowsErr } = await admin
        .from("instagram_story_insights")
        .select(
          "story_id, media_type, permalink, image_path, posted_at, reach, views, replies, shares, total_interactions, follows, profile_visits, taps_forward, taps_back, exits, swipes_forward, last_read_at",
        )
        .eq("clinic_id", clinicId)
        .gte("posted_at", since)
        .order("posted_at", { ascending: false })
        .limit(STORIES_LIMIT);
      if (rowsErr) throw rowsErr;
      const paths = (rows ?? []).map((row) => row.image_path).filter((path): path is string => Boolean(path));
      const signed = new Map<string, string>();
      if (paths.length) {
        const { data: urls } = await admin.storage.from("whatsapp-media").createSignedUrls(paths, STORY_IMAGE_TTL_SEC);
        for (const item of urls ?? []) if (item.path && item.signedUrl) signed.set(item.path, item.signedUrl);
      }
      const stories = (rows ?? []).map(({ image_path, ...row }) => ({
        ...row,
        imageUrl: image_path ? signed.get(image_path) ?? null : null,
      }));
      return json(200, { stories, warning: syncWarning });
    }

    if (action === "media") {
      const list = await graphGet(
        `${igUserId}/media`,
        {
          fields: "id,caption,permalink,timestamp,media_type,media_url,thumbnail_url,like_count,comments_count",
          limit: MEDIA_LIMIT,
        },
        token,
      );
      if (!list.ok) return json(502, { error: metaErrorMessage(list.body, "Não foi possível carregar os posts.") });
      const items = Array.isArray(list.body?.data) ? list.body.data : [];

      // Cadastro ligado pelo "Cód. N" da legenda
      const codes = [...new Set(items.map((m) => productCodeFromCaption(m?.caption)).filter((c) => c !== null))];
      const byCode = new Map<number, { id: string; name: string }>();
      if (codes.length) {
        const { data: products } = await admin
          .from("products")
          .select("id, name, code")
          .eq("clinic_id", clinicId)
          .in("code", codes);
        for (const p of products ?? []) byCode.set(p.code, { id: p.id, name: p.name });
      }

      // Os publicados pelo Unxet ficam marcados
      const ids = items.map((m) => String(m?.id ?? "")).filter(isGraphId);
      const fromUnxet = new Set<string>();
      if (ids.length) {
        const { data: drafts } = await admin
          .from("instagram_post_drafts")
          .select("instagram_media_id")
          .eq("clinic_id", clinicId)
          .in("instagram_media_id", ids);
        for (const d of drafts ?? []) fromUnxet.add(d.instagram_media_id);
      }

      const media = await Promise.all(
        items.map(async (m) => {
          const id = String(m?.id ?? "");
          // Métrica recusada derruba o pedido inteiro: tenta de novo uma a uma
          let insights = await graphGet(`${id}/insights`, { metric: FEED_METRICS.join(",") }, token);
          if (!insights.ok) {
            console.warn("[INSTAGRAM_INSIGHTS]", id, JSON.stringify(insights.body?.error ?? {}));
            const one = await Promise.all(FEED_METRICS.map((metric) => graphGet(`${id}/insights`, { metric }, token)));
            const data = one.filter((r) => r.ok).flatMap((r) => (Array.isArray(r.body?.data) ? r.body.data : []));
            insights = { ok: data.length > 0, status: 200, body: { data } };
          }
          const code = productCodeFromCaption(m?.caption);
          return {
            id,
            caption: m?.caption ?? "",
            permalink: m?.permalink ?? null,
            timestamp: m?.timestamp ?? null,
            mediaType: m?.media_type ?? null,
            imageUrl: m?.media_type === "VIDEO" ? m?.thumbnail_url ?? null : m?.media_url ?? null,
            likes: typeof m?.like_count === "number" ? m.like_count : null,
            comments: typeof m?.comments_count === "number" ? m.comments_count : null,
            metrics: insights.ok ? pickInsights(insights.body) : null,
            code,
            product: code !== null ? byCode.get(code) ?? null : null,
            fromUnxet: fromUnxet.has(id),
          };
        }),
      );
      return json(200, { username: connection.username, media });
    }

    if (action === "comments") {
      const mediaId = body?.mediaId;
      if (!isGraphId(mediaId)) return json(400, { error: "Post inválido." });
      // O token só enxerga posts desta conta: post de outra empresa dá erro na Meta
      const result = await graphGet(
        `${mediaId}/comments`,
        { fields: "id,text,username,timestamp,replies{id,text,username,timestamp}", limit: 50 },
        token,
      );
      if (!result.ok) return json(502, { error: metaErrorMessage(result.body, "Não foi possível carregar os comentários.") });
      const comments = (Array.isArray(result.body?.data) ? result.body.data : []).map(mapComment);
      return json(200, { comments });
    }

    if (action === "reply" || action === "private_reply") {
      const commentId = body?.commentId;
      const message = typeof body?.message === "string" ? body.message.trim() : "";
      if (!isGraphId(commentId)) return json(400, { error: "Comentário inválido." });
      if (!message || message.length > MESSAGE_MAX) {
        return json(400, { error: "A resposta precisa ter entre 1 e 1.000 caracteres." });
      }

      if (action === "reply") {
        const result = await graphPost(`${commentId}/replies`, { message }, token);
        if (!result.ok) {
          console.warn("[INSTAGRAM_REPLY]", JSON.stringify(result.body?.error ?? {}));
          return json(502, { error: metaErrorMessage(result.body, "Não foi possível responder o comentário.") });
        }
        return json(200, { id: String(result.body?.id ?? "") });
      }

      // Igual ao send-meta-message: pela conta do Instagram e, se a Meta não
      // aceitar por ela, pela página ligada
      const payload = { recipient: { comment_id: commentId }, message: { text: message } };
      let result = await graphPost(`${igUserId}/messages`, payload, token);
      const code = Number(result.body?.error?.code);
      if (!result.ok && connection.pageId && (code === 3 || code === 100)) {
        console.warn("[INSTAGRAM_PRIVATE_REPLY_IG]", JSON.stringify(result.body?.error ?? {}));
        result = await graphPost(`${connection.pageId}/messages`, payload, token);
      }
      if (!result.ok) {
        console.warn("[INSTAGRAM_PRIVATE_REPLY]", JSON.stringify(result.body?.error ?? {}));
        const fallback =
          "O Instagram não aceitou a mensagem no Direct. Só dá para mandar uma por comentário, até 7 dias depois dele.";
        return json(502, { error: metaErrorMessage(result.body, fallback) });
      }
      return json(200, { id: String(result.body?.message_id ?? "") });
    }

    return json(400, { error: "Ação inválida." });
  } catch (error) {
    console.error("[INSTAGRAM_CONTENT_ERROR]", error?.message ?? String(error));
    return json(500, { error: "Não foi possível falar com o Instagram agora." });
  }
});
