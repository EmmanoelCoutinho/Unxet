/**
 * instagram-stories-sync
 *
 * De hora em hora (pg_cron, migration 20261231500000): para cada empresa com
 * Instagram conectado e plano com Catálogo, guarda a última leitura dos
 * números dos stories no ar em instagram_story_insights. A Meta só devolve
 * esses números nas 24 h do story, então é preciso ler enquanto ele está no ar.
 *
 * Só para chamada interna: header x-internal-secret (INTERNAL_BOT_SECRET).
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { timingSafeEqual } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import { instagramApiEnabled, loadInstagramConnection } from "../_shared/instagramGraph.ts";
import { syncClinicStories } from "../_shared/instagramStories.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const MAX_CLINICS_PER_RUN = 500;
// Empresas lidas ao mesmo tempo e prazo para parar antes do limite da edge function (150 s)
const CONCURRENCY = 4;
const TIME_BUDGET_MS = 110_000;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const secret = Deno.env.get("INTERNAL_BOT_SECRET") ?? "";
  const provided = req.headers.get("x-internal-secret") ?? "";
  if (!secret || !timingSafeEqual(provided, secret)) return json(401, { error: "Unauthorized" });

  if (!instagramApiEnabled(SUPABASE_URL)) return json(200, { skipped: "Instagram ainda fechado neste ambiente" });

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: rows, error } = await admin
    .from("channel_connections")
    .select("clinic_id")
    .eq("provider", "meta")
    .eq("channel", "instagram")
    .eq("status", "connected")
    .is("archived_at", null)
    .order("updated_at", { ascending: true })
    .limit(MAX_CLINICS_PER_RUN);
  if (error) {
    console.error("[INSTAGRAM_STORIES_SYNC]", error.message);
    return json(500, { error: "Falha ao listar as conexões." });
  }

  // Ordem diferente a cada hora: se o prazo acabar, não são sempre as mesmas que ficam sem leitura
  const unique = [...new Set((rows ?? []).map((row) => String(row.clinic_id)))];
  const offset = unique.length ? new Date().getUTCHours() % unique.length : 0;
  const clinicIds = [...unique.slice(offset), ...unique.slice(0, offset)];
  if ((rows ?? []).length >= MAX_CLINICS_PER_RUN) {
    console.warn("[INSTAGRAM_STORIES_SYNC] limite de conexões por rodada atingido", MAX_CLINICS_PER_RUN);
  }
  const deadline = Date.now() + TIME_BUDGET_MS;
  let synced = 0;
  let stories = 0;
  let failed = 0;
  let skipped = 0;
  let next = 0;

  const syncOne = async (clinicId: string) => {
    try {
      if (!(await clinicHasFeature(admin, clinicId, "catalog"))) return;
      const connection = await loadInstagramConnection(admin, clinicId);
      if (!connection) return;
      const result = await syncClinicStories(admin, clinicId, connection);
      synced += 1;
      stories += result.stories;
      failed += result.failed;
    } catch (err) {
      failed += 1;
      const meta = (err as { meta?: unknown })?.meta;
      console.warn("[INSTAGRAM_STORIES_SYNC]", clinicId, meta ? JSON.stringify(meta) : (err as Error)?.message);
    }
  };

  const worker = async () => {
    while (next < clinicIds.length) {
      if (Date.now() > deadline) {
        skipped = clinicIds.length - next;
        next = clinicIds.length;
        return;
      }
      await syncOne(clinicIds[next++]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, clinicIds.length) }, worker));

  const summary = { clinics: clinicIds.length, synced, stories, failed, skipped };
  console.log(JSON.stringify({ fn: "instagram-stories-sync", ...summary }));
  return json(200, summary);
});
