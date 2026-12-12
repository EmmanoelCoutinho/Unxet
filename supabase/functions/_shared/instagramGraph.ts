// API do Instagram (login do Facebook: conta profissional ligada a uma página,
// token da página em channel_connections). Usado por instagram-publish e
// instagram-content. As partes sem rede (código na legenda, métricas, erros)
// têm teste em instagramGraph.test.ts.

// META_GRAPH_URL só no teste local (Meta falsa); em develop e produção fica o padrão
export const GRAPH_URL =
  (globalThis as any).Deno?.env.get("META_GRAPH_URL") || "https://graph.facebook.com/v21.0";

export type GraphResult = { ok: boolean; status: number; body: any };

// O token vai no cabeçalho, nunca na URL: erro de rede do fetch traz a URL
// inteira na mensagem, e ela acaba nos logs.
const call = async (method: "GET" | "POST", path: string, params: Record<string, unknown>, token: string) => {
  const url = new URL(`${GRAPH_URL}/${path}`);
  const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}` } };
  if (method === "GET") {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
  } else {
    init.headers = { ...init.headers, "Content-Type": "application/json" };
    init.body = JSON.stringify(params);
  }
  const response = await fetch(url.toString(), init);
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok && !body?.error, status: response.status, body } as GraphResult;
};

export const graphGet = (path: string, params: Record<string, unknown>, token: string) =>
  call("GET", path, params, token);

export const graphPost = (path: string, params: Record<string, unknown>, token: string) =>
  call("POST", path, params, token);

/** Ids da Meta são só números: evita montar caminho com o que veio do navegador. */
export const isGraphId = (value: unknown): value is string =>
  typeof value === "string" && /^\d{1,30}$/.test(value);

/** Número do "Cód. N" na legenda (o primeiro), ou null. */
export const productCodeFromCaption = (caption: string | null | undefined): number | null => {
  const match = /C[óo]d\.?\s*(\d{1,9})(?!\d)/i.exec(caption ?? "");
  return match ? Number(match[1]) : null;
};

/** Métricas de post do feed que pedimos (impressions foi descontinuada pela Meta). */
export const FEED_METRICS = ["reach", "views", "saved", "shares", "total_interactions"] as const;
export type FeedMetric = (typeof FEED_METRICS)[number];

/** Resposta de /{media}/insights em { métrica: valor }. Sem dado = null. */
export const pickInsights = (body: any): Record<FeedMetric, number | null> => {
  const out = Object.fromEntries(FEED_METRICS.map((metric) => [metric, null])) as Record<FeedMetric, number | null>;
  for (const item of Array.isArray(body?.data) ? body.data : []) {
    const name = item?.name as FeedMetric;
    if (!FEED_METRICS.includes(name)) continue;
    const raw = item?.total_value?.value ?? item?.values?.[0]?.value;
    out[name] = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  }
  return out;
};

/** Erro da Meta em uma frase para quem usa o Unxet. */
export const metaErrorMessage = (body: any, fallback: string): string => {
  const error = body?.error ?? {};
  const code = Number(error.code);
  const subcode = Number(error.error_subcode);
  if (code === 190) return "A conexão com o Instagram expirou. Conecte de novo em Integrações.";
  if (subcode === 2534022) {
    return "O Instagram não deixou mandar no Direct: só dá uma mensagem por comentário, em até 7 dias.";
  }
  if (code === 4 || code === 17 || code === 32 || code === 613) {
    return "O Instagram pediu uma pausa por excesso de pedidos. Tente de novo em alguns minutos.";
  }
  if (code === 9 || subcode === 2207042) return "A conta chegou ao limite de posts do dia no Instagram. Tente amanhã.";
  if (subcode === 2207026 || subcode === 2207009) {
    return "O Instagram não aceitou o formato de uma das fotos. Use \"Ajustar ao Instagram\".";
  }
  if (subcode === 2207052 || subcode === 2207003) return "O Instagram não conseguiu baixar as fotos. Tente de novo.";
  if (code === 10 || (code >= 200 && code < 300)) {
    return "O Instagram recusou por falta de permissão. Conecte de novo em Integrações e aceite todas as permissões.";
  }
  return fallback;
};

export type InstagramConnection = { igUserId: string; pageId: string | null; token: string; username: string | null };

/** Conta do Instagram ligada à empresa (Integrações > Meta), ou null. */
export const loadInstagramConnection = async (admin: any, clinicId: string): Promise<InstagramConnection | null> => {
  const { data, error } = await admin
    .from("channel_connections")
    .select("meta_ig_user_id, meta_page_id, access_token, connected_name, status")
    .eq("clinic_id", clinicId)
    .eq("provider", "meta")
    .eq("channel", "instagram")
    .is("archived_at", null)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const igUserId = String(data?.meta_ig_user_id ?? "").trim();
  const token = String(data?.access_token ?? "").trim();
  if (!data || data.status !== "connected" || !isGraphId(igUserId) || !token) return null;
  const pageId = String(data.meta_page_id ?? "").trim();
  return { igUserId, pageId: isGraphId(pageId) ? pageId : null, token, username: data.connected_name ?? null };
};

/** Ref do projeto Supabase da produção (o mesmo de src/lib/environment.ts) */
const PRODUCTION_SUPABASE_REF = "karmtrldanuxqisgzlhk";

/**
 * Publicar, comentários e métricas só valem fora da produção até a Meta
 * aprovar as permissões (no front: src/lib/instagramFlag.ts). Ao lançar,
 * trocar por true junto com o front.
 */
export const instagramApiEnabled = (supabaseUrl: string): boolean =>
  !supabaseUrl.includes(`${PRODUCTION_SUPABASE_REF}.supabase.co`);
