// deno-lint-ignore-file
// @ts-nocheck
/**
 * olx-ads — anunciar imóveis do Catálogo na OLX (botão OLX no imóvel).
 *
 * Quem pode: quem tem catalog.manage, com o Catálogo no plano, a empresa no
 * segmento Imobiliária e a conta da OLX conectada em Integrações.
 *
 * Ações (sempre com productId):
 *   publish → envia (ou atualiza) o anúncio. A OLX valida na hora e modera
 *             depois; o anúncio fica "sending" até a consulta dizer como ficou.
 *   remove  → pede para retirar o anúncio da OLX.
 *   status  → consulta a OLX e atualiza a situação guardada. Devolve também
 *             os destaques do anúncio e quantos interessados vieram pelo chat.
 *
 * As fotos estão no bucket privado: a OLX recebe links assinados de 7 dias,
 * tempo de sobra para a fila dela baixar.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, hasClinicPermission } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import { MEDIA_BUCKET } from "../_shared/media.ts";
import { attributeLines, normalizeSegment } from "../_shared/catalogSegments.ts";
import { buildOlxAd, olxAdProblems, parseAdState, parseImportResponse } from "../_shared/olxAd.ts";
import { olxAdStatus, olxBumps, olxChatEnabled, olxImport, olxImportStatus } from "../_shared/olxApi.ts";
import { bumpSummary, parseOlxBumps } from "../_shared/olxInfo.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const IMAGE_LINK_TTL_SEC = 7 * 24 * 60 * 60;
// Anúncio no ar: consulta a OLX no máximo a cada 10 min (removido ou recusado por lá)
const PUBLISHED_RECHECK_MS = 10 * 60 * 1000;
// Mesmo envio repetido logo depois (clique duplo): não manda duas vezes
const RESEND_WINDOW_MS = 15 * 1000;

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
const LISTING_COLUMNS = "id, product_id, ad_id, status, list_id, url, last_error, last_sent_at, last_checked_at, updated_at";

const INTEREST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const INTEREST_MAX_ROWS = 2000;

/** Destaques (pergunta à OLX) e interessados pelo chat (nossa base). */
const listingDetails = async (admin, token: string, productId: string, listing) => {
  let bumps = null;
  if (listing?.status === "published" && listing.list_id) {
    const result = await olxBumps(token, [listing.list_id]);
    if (result.ok) bumps = bumpSummary(parseOlxBumps(result.body).get(String(listing.list_id)));
    else if (result.status !== 401) console.warn("[OLX_BUMPS]", result.status, String(result.body?.reason ?? ""));
  }

  let interested = null;
  if (olxChatEnabled()) {
    const { data, error } = await admin
      .from("olx_conversations")
      .select("created_at, updated_at, conversation:conversations ( contact_id )")
      .eq("product_id", productId)
      .order("updated_at", { ascending: false })
      .limit(INTEREST_MAX_ROWS);
    if (error) {
      console.warn("[OLX_INTERESTED]", error.message);
    } else {
      const since = Date.now() - INTEREST_WINDOW_MS;
      const all = new Set<string>();
      const recent = new Set<string>();
      for (const row of data ?? []) {
        const conv = Array.isArray(row.conversation) ? row.conversation[0] : row.conversation;
        const contactId = conv?.contact_id;
        if (!contactId) continue;
        all.add(contactId);
        if (new Date(row.created_at).getTime() >= since) recent.add(contactId);
      }
      interested = { total: all.size, last30Days: recent.size, lastAt: data?.[0]?.updated_at ?? null };
    }
  }

  return { bumps, interested };
};

const RECONNECT = "A OLX recusou o acesso. Um administrador precisa conectar a conta de novo em Integrações.";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json(401, { error: "Faça login de novo." });

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");
    const productId = String(body?.productId ?? "");
    if (!["publish", "remove", "status"].includes(action)) return json(400, { error: "Ação inválida." });
    if (!UUID.test(productId)) return json(400, { error: "Imóvel inválido." });

    const { data: product, error: productErr } = await admin
      .from("products")
      .select("id, clinic_id, name, price, description, attributes")
      .eq("id", productId)
      .maybeSingle();
    if (productErr) throw productErr;
    if (!product) return json(404, { error: "Imóvel não encontrado." });
    const clinicId = product.clinic_id;

    if (!(await hasClinicPermission(admin, user.id, clinicId, "catalog.manage"))) {
      return json(403, { error: "Você não tem permissão para editar o catálogo." });
    }
    if (!(await clinicHasFeature(admin, clinicId, "catalog"))) {
      return json(403, { error: "O Catálogo não faz parte do seu plano." });
    }

    const { data: clinic, error: clinicErr } = await admin
      .from("clinics")
      .select("segment, phone")
      .eq("id", clinicId)
      .maybeSingle();
    if (clinicErr) throw clinicErr;
    if (normalizeSegment(clinic?.segment) !== "real_estate") {
      return json(403, { error: "Anúncios na OLX são para empresas do segmento Imobiliária." });
    }

    const { data: connection, error: connErr } = await admin
      .from("olx_connections")
      .select("access_token")
      .eq("clinic_id", clinicId)
      .maybeSingle();
    if (connErr) throw connErr;
    const token = connection?.access_token;
    if (!token) return json(409, { error: "Conecte a conta da OLX em Configurações > Integrações." });

    const { data: existing, error: listingErr } = await admin
      .from("olx_listings")
      .select(`${LISTING_COLUMNS}, import_token`)
      .eq("product_id", productId)
      .maybeSingle();
    if (listingErr) throw listingErr;

    const save = async (id: string, patch: Record<string, unknown>) => {
      const { data, error } = await admin
        .from("olx_listings")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select(LISTING_COLUMNS)
        .single();
      if (error) throw error;
      return data;
    };
    // O token da importação fica só no servidor
    const publicListing = (row) => {
      if (!row) return null;
      const { import_token: _hidden, ...rest } = row;
      return rest;
    };

    // ─── status ────────────────────────────────────────────────────────────
    if (action === "status") {
      if (!existing) return json(200, { listing: null });
      const now = Date.now();
      let patch: Record<string, unknown> = {};
      const operation = existing.status === "removing" ? "delete" : "insert";

      if ((existing.status === "sending" || existing.status === "removing") && existing.import_token) {
        const result = await olxImportStatus(token, existing.import_token);
        if (result.status === 401) return json(409, { error: RECONNECT, listing: publicListing(existing) });
        if (result.ok) {
          const state = parseAdState(result.body?.ads?.[existing.ad_id], operation);
          if (state.state === "published") {
            patch = {
              status: "published",
              list_id: state.listId ?? existing.list_id,
              url: state.url ?? existing.url,
              last_error: null,
            };
          } else if (state.state === "removed") {
            patch = { status: "removed", last_error: null, import_token: null };
          } else if (state.state === "refused") {
            // Retirada recusada: o anúncio continua como estava
            patch = operation === "delete"
              ? { status: existing.list_id ? "published" : "refused", last_error: state.error }
              : { status: "refused", last_error: state.error };
          }
        } else if (result.status === 404 && existing.list_id) {
          // O token da importação vale 7 dias; depois disso, vale a consulta do anúncio
          patch = { import_token: null, status: operation === "delete" ? "removing" : "published" };
        }
      } else if (existing.status === "published" && existing.list_id) {
        const checked = existing.last_checked_at ? new Date(existing.last_checked_at).getTime() : 0;
        if (now - checked > PUBLISHED_RECHECK_MS) {
          const result = await olxAdStatus(token, existing.list_id);
          if (result.status === 401) return json(409, { error: RECONNECT, listing: publicListing(existing) });
          if (result.ok) {
            const state = parseAdState(result.body, "insert");
            if (state.state === "removed") patch = { status: "removed" };
            else if (state.state === "refused") patch = { status: "refused", last_error: state.error };
            else if (state.state === "published" && state.url) patch = { url: state.url };
          }
        }
      }

      const updated = await save(existing.id, { ...patch, last_checked_at: new Date(now).toISOString() });
      return json(200, { listing: updated, details: await listingDetails(admin, token, productId, updated) });
    }

    // ─── remove ────────────────────────────────────────────────────────────
    if (action === "remove") {
      if (!existing || existing.status === "removed") return json(200, { listing: publicListing(existing) });
      const result = await olxImport(token, [{ id: existing.ad_id, operation: "delete" }]);
      if (result.status === 401) return json(409, { error: RECONNECT });
      const parsed = parseImportResponse(result.body);
      if (!parsed.ok) {
        const updated = await save(existing.id, { last_error: parsed.error });
        return json(422, { error: parsed.error, listing: updated });
      }
      const updated = await save(existing.id, {
        status: "removing",
        import_token: parsed.token,
        last_error: null,
        last_sent_at: new Date().toISOString(),
        sent_by: user.id,
      });
      return json(200, { listing: updated });
    }

    // ─── publish ───────────────────────────────────────────────────────────
    if (existing?.status === "removing") {
      return json(409, { error: "A retirada deste anúncio ainda está em andamento. Atualize a situação e tente de novo." });
    }
    if (existing?.last_sent_at && Date.now() - new Date(existing.last_sent_at).getTime() < RESEND_WINDOW_MS) {
      return json(409, { error: "O anúncio acabou de ser enviado. Aguarde alguns segundos." });
    }

    const { data: images, error: imagesErr } = await admin
      .from("product_images")
      .select("storage_path, position")
      .eq("product_id", productId)
      .order("position", { ascending: true });
    if (imagesErr) throw imagesErr;
    const paths = (images ?? []).map((row) => row.storage_path).filter((p) => typeof p === "string" && p);

    const problems = olxAdProblems(product, { phone: clinic?.phone }, paths.length);
    if (problems.length) return json(422, { error: problems[0], problems });

    const { data: signed, error: signErr } = await admin.storage
      .from(MEDIA_BUCKET)
      .createSignedUrls(paths, IMAGE_LINK_TTL_SEC);
    if (signErr) throw signErr;
    const urls = (signed ?? []).map((item) => item?.signedUrl).filter(Boolean);
    if (urls.length !== paths.length) {
      return json(400, { error: "Não foi possível abrir as fotos do imóvel. Tente de novo." });
    }

    // Retirado antes: a OLX recebe um id novo (o antigo ficou apagado lá)
    let listing = existing;
    if (!listing || listing.status === "removed") {
      if (listing) {
        const { error } = await admin.from("olx_listings").delete().eq("id", listing.id);
        if (error) throw error;
      }
      const { data: created, error: createErr } = await admin
        .from("olx_listings")
        .insert({ clinic_id: clinicId, product_id: productId, status: "error", sent_by: user.id })
        .select(`${LISTING_COLUMNS}, import_token`)
        .single();
      if (createErr) throw createErr;
      listing = created;
    }

    const ad = buildOlxAd(
      listing.ad_id,
      product,
      { phone: clinic?.phone },
      urls,
      attributeLines("real_estate", product.attributes),
    );
    const result = await olxImport(token, [ad]);
    if (result.status === 401) {
      await save(listing.id, { last_error: RECONNECT });
      return json(409, { error: RECONNECT });
    }
    const parsed = parseImportResponse(result.body);
    if (!parsed.ok) {
      // Anúncio que já estava no ar continua no ar com os dados antigos
      const keep = listing.status === "published" || listing.status === "sending";
      const updated = await save(listing.id, { last_error: parsed.error, ...(keep ? {} : { status: "error" }) });
      return json(422, { error: parsed.error, listing: updated });
    }
    const updated = await save(listing.id, {
      status: "sending",
      import_token: parsed.token,
      last_error: null,
      last_sent_at: new Date().toISOString(),
      sent_by: user.id,
    });
    return json(200, { listing: updated });
  } catch (err) {
    console.error("[OLX_ADS]", err?.message ?? err);
    return json(500, { error: "Não foi possível falar com a OLX. Tente de novo." });
  }
});
