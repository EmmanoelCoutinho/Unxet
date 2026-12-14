// Números dos stories do Instagram. A Meta só os devolve nas 24 h em que o
// story está no ar, então instagram-stories-sync (de hora em hora) e a aba
// Stories (instagram-content, ação "stories") guardam a última leitura em
// instagram_story_insights. As partes sem rede têm teste em
// instagramStories.test.ts.
import { GRAPH_URL, graphGet, isGraphId, type InstagramConnection } from "./instagramGraph.ts";

/** Números de story que pedimos (impressions foi descontinuada pela Meta). */
export const STORY_METRICS = [
  "reach",
  "views",
  "replies",
  "shares",
  "total_interactions",
  "follows",
  "profile_visits",
] as const;
export type StoryMetric = (typeof STORY_METRICS)[number];

export type StoryNavigation = {
  taps_forward: number | null;
  taps_back: number | null;
  exits: number | null;
  swipes_forward: number | null;
};

const asCount = (raw: unknown): number | null =>
  typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;

/** Resposta de /{story}/insights em { métrica: valor }. Sem dado = null. */
export const pickStoryInsights = (body: any): Record<StoryMetric, number | null> => {
  const out = Object.fromEntries(STORY_METRICS.map((metric) => [metric, null])) as Record<StoryMetric, number | null>;
  for (const item of Array.isArray(body?.data) ? body.data : []) {
    const name = item?.name as StoryMetric;
    if (!STORY_METRICS.includes(name)) continue;
    out[name] = asCount(item?.total_value?.value ?? item?.values?.[0]?.value);
  }
  return out;
};

const NAVIGATION_FIELDS: Record<string, keyof StoryNavigation> = {
  tap_forward: "taps_forward",
  tap_back: "taps_back",
  tap_exit: "exits",
  swipe_forward: "swipes_forward",
};

/**
 * Métrica navigation com breakdown story_navigation_action_type: quantos
 * avançaram, voltaram, saíram ou pularam para o próximo perfil.
 */
export const pickStoryNavigation = (body: any): StoryNavigation => {
  const out: StoryNavigation = { taps_forward: null, taps_back: null, exits: null, swipes_forward: null };
  for (const item of Array.isArray(body?.data) ? body.data : []) {
    if (item?.name !== "navigation") continue;
    for (const breakdown of Array.isArray(item?.total_value?.breakdowns) ? item.total_value.breakdowns : []) {
      for (const result of Array.isArray(breakdown?.results) ? breakdown.results : []) {
        const key = String(result?.dimension_values?.[0] ?? "").toLowerCase();
        const field = NAVIGATION_FIELDS[key];
        if (field) out[field] = asCount(result?.value);
      }
    }
  }
  return out;
};

/** Só os números que vieram: leitura que falhou não apaga o que já foi guardado. */
export const onlyKnown = <T extends Record<string, number | null>>(values: T): Partial<T> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)) as Partial<T>;

/** Imagem do story só vem dos servidores da Meta (fora do teste local). */
export const isMetaImageUrl = (url: string, graphUrl: string = GRAPH_URL): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!graphUrl.startsWith("https://graph.facebook.com")) return /^https?:$/.test(parsed.protocol);
  return (
    parsed.protocol === "https:" &&
    (parsed.hostname.endsWith(".fbcdn.net") || parsed.hostname.endsWith(".cdninstagram.com"))
  );
};

/** Caminho da cópia da imagem do story no bucket privado. */
export const storyImagePath = (clinicId: string, storyId: string) => `${clinicId}/instagram-stories/${storyId}.jpg`;

const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 10_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const BUCKET = "whatsapp-media";

/** Copia a imagem (ou a capa do vídeo) do story, porque o link da Meta expira. */
const copyStoryImage = async (admin: any, url: string, path: string): Promise<string | null> => {
  try {
    if (!isMetaImageUrl(url)) return null;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (!response.ok || !IMAGE_TYPES.includes(type) || declared > IMAGE_MAX_BYTES) {
      await response.body?.cancel();
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > IMAGE_MAX_BYTES) return null;
    const { error } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: true });
    return error ? null : path;
  } catch {
    return null;
  }
};

/** Pede as métricas juntas; se a Meta recusar uma (abaixo de 5 dá erro), pede uma a uma. */
const readInsights = async (storyId: string, token: string) => {
  const all = await graphGet(`${storyId}/insights`, { metric: STORY_METRICS.join(",") }, token);
  if (all.ok) return pickStoryInsights(all.body);
  const one = await Promise.all(STORY_METRICS.map((metric) => graphGet(`${storyId}/insights`, { metric }, token)));
  const data = one.filter((r) => r.ok).flatMap((r) => (Array.isArray(r.body?.data) ? r.body.data : []));
  return pickStoryInsights({ data });
};

export type StorySyncResult = { stories: number; failed: number };

/** Leitura feita há menos disso não se repete ao abrir a aba (poupa a cota da Meta). */
export const STORY_RESYNC_MS = 10 * 60 * 1000;

/** Se a empresa já teve os stories lidos há pouco (pelo cron ou pela aba). */
export const storiesReadRecently = async (admin: any, clinicId: string, now: number = Date.now()) => {
  const { data, error } = await admin
    .from("instagram_story_insights")
    .select("last_read_at")
    .eq("clinic_id", clinicId)
    .gte("posted_at", new Date(now - 24 * 60 * 60 * 1000).toISOString())
    .order("last_read_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error || !data?.last_read_at) return false;
  return now - Date.parse(data.last_read_at) < STORY_RESYNC_MS;
};

/**
 * Lê os stories no ar da empresa e grava a última leitura de cada um.
 * Erro em um story não para os outros.
 */
export const syncClinicStories = async (
  admin: any,
  clinicId: string,
  connection: InstagramConnection,
): Promise<StorySyncResult> => {
  const { igUserId, token } = connection;
  const list = await graphGet(
    `${igUserId}/stories`,
    { fields: "id,media_type,media_url,thumbnail_url,permalink,timestamp" },
    token,
  );
  if (!list.ok) throw Object.assign(new Error("stories"), { meta: list.body?.error ?? null });
  const stories = (Array.isArray(list.body?.data) ? list.body.data : []).filter((s: any) => isGraphId(s?.id));
  if (!stories.length) return { stories: 0, failed: 0 };

  const { data: known, error: knownErr } = await admin
    .from("instagram_story_insights")
    .select("story_id, image_path")
    .eq("clinic_id", clinicId)
    .in("story_id", stories.map((s: any) => s.id));
  if (knownErr) throw knownErr;
  const savedImage = new Map<string, string | null>((known ?? []).map((row: any) => [row.story_id, row.image_path]));

  let failed = 0;
  for (const story of stories) {
    try {
      const [insights, navigation] = await Promise.all([
        readInsights(story.id, token),
        graphGet(`${story.id}/insights`, { metric: "navigation", breakdown: "story_navigation_action_type" }, token),
      ]);
      let imagePath = savedImage.get(story.id) ?? null;
      if (!imagePath) {
        const source = story.media_type === "VIDEO" ? story.thumbnail_url : story.media_url;
        if (typeof source === "string") {
          imagePath = await copyStoryImage(admin, source, storyImagePath(clinicId, story.id));
        }
      }
      const postedAt = Date.parse(story.timestamp);
      const { error } = await admin.from("instagram_story_insights").upsert(
        {
          clinic_id: clinicId,
          story_id: story.id,
          media_type: typeof story.media_type === "string" ? story.media_type : null,
          permalink: typeof story.permalink === "string" ? story.permalink : null,
          image_path: imagePath,
          posted_at: new Date(Number.isNaN(postedAt) ? Date.now() : postedAt).toISOString(),
          ...onlyKnown(insights),
          ...(navigation.ok ? onlyKnown(pickStoryNavigation(navigation.body)) : {}),
          last_read_at: new Date().toISOString(),
        },
        { onConflict: "clinic_id,story_id" },
      );
      if (error) throw error;
    } catch (error) {
      failed += 1;
      console.warn("[INSTAGRAM_STORY_SYNC]", clinicId, story.id, (error as Error)?.message ?? String(error));
    }
  }
  return { stories: stories.length, failed };
};
