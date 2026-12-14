// deno-lint-ignore-file
// @ts-nocheck
/**
 * olx-connect — conectar a conta da OLX da empresa (Configurações >
 * Integrações > OLX). Só administrador, com o Catálogo no plano.
 *
 * Ações:
 *   start      → cria um código de uso único (10 min) e devolve o link de
 *                login da OLX.
 *   exchange   → na volta da OLX: confere o código (mesma pessoa, dentro do
 *                prazo, uma vez só), troca o code pelo acesso e guarda a conta.
 *   disconnect → apaga o acesso guardado. Os anúncios continuam na OLX.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, getClinicMembership } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import { olxAuthorizeUrl, olxBasicUserInfo, olxConfigured, olxExchangeCode } from "../_shared/olxApi.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const STATE_TTL_MS = 10 * 60 * 1000;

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
const STATE = /^[0-9a-f]{64}$/;

const randomState = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json(401, { error: "Faça login de novo." });
    if (!olxConfigured()) return json(503, { error: "A integração com a OLX ainda não está configurada." });

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");

    if (action === "exchange") {
      const state = String(body?.state ?? "");
      const code = String(body?.code ?? "").trim();
      if (!STATE.test(state) || !code || code.length > 512) {
        return json(400, { error: "A volta da OLX veio incompleta. Conecte de novo." });
      }
      // Uso único: apaga ao ler, e só vale para quem começou o login
      const { data: saved, error: stateErr } = await admin
        .from("olx_oauth_states")
        .delete()
        .eq("state", state)
        .eq("user_id", user.id)
        .select("clinic_id, expires_at")
        .maybeSingle();
      if (stateErr) throw stateErr;
      if (!saved || new Date(saved.expires_at).getTime() < Date.now()) {
        return json(400, { error: "O login da OLX expirou. Conecte de novo." });
      }
      const clinicId = saved.clinic_id;
      const membership = await getClinicMembership(admin, user.id, clinicId);
      if (membership?.role !== "admin") return json(403, { error: "Só administradores conectam a OLX." });

      const token = await olxExchangeCode(code);
      if (!token) return json(502, { error: "A OLX não confirmou o login. Conecte de novo." });
      const info = await olxBasicUserInfo(token);
      const now = new Date().toISOString();
      const { error: saveErr } = await admin.from("olx_connections").upsert(
        {
          clinic_id: clinicId,
          access_token: token,
          user_name: info.name,
          user_email: info.email,
          connected_by: user.id,
          connected_at: now,
          updated_at: now,
        },
        { onConflict: "clinic_id" },
      );
      if (saveErr) throw saveErr;
      return json(200, { ok: true, clinicId, userName: info.name, userEmail: info.email });
    }

    const clinicId = String(body?.clinicId ?? "");
    if (!UUID.test(clinicId)) return json(400, { error: "Empresa inválida." });
    const membership = await getClinicMembership(admin, user.id, clinicId);
    if (membership?.role !== "admin") return json(403, { error: "Só administradores conectam a OLX." });

    if (action === "start") {
      if (!(await clinicHasFeature(admin, clinicId, "catalog"))) {
        return json(403, { error: "O Catálogo não faz parte do seu plano." });
      }
      // Limpa códigos vencidos de qualquer empresa (a tabela fica pequena)
      await admin.from("olx_oauth_states").delete().lt("expires_at", new Date().toISOString());
      const state = randomState();
      const { error } = await admin.from("olx_oauth_states").insert({
        state,
        clinic_id: clinicId,
        user_id: user.id,
        expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
      });
      if (error) throw error;
      return json(200, { url: olxAuthorizeUrl(state) });
    }

    if (action === "disconnect") {
      const { error } = await admin.from("olx_connections").delete().eq("clinic_id", clinicId);
      if (error) throw error;
      return json(200, { ok: true });
    }

    return json(400, { error: "Ação inválida." });
  } catch (err) {
    console.error("[OLX_CONNECT]", err?.message ?? err);
    return json(500, { error: "Não foi possível falar com a OLX. Tente de novo." });
  }
});
