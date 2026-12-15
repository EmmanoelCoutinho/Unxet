// deno-lint-ignore-file
// @ts-nocheck
/**
 * olx-connect — conectar a conta da OLX da empresa (Configurações >
 * Integrações > OLX). Só administrador, com o Catálogo no plano.
 *
 * Ações:
 *   start         → cria um código de uso único (10 min) e devolve o link de
 *                   login da OLX.
 *   exchange      → na volta da OLX: confere o código (mesma pessoa, dentro do
 *                   prazo, uma vez só), troca o code pelo acesso e guarda a
 *                   conta. Com o chat ligado (OLX_CHAT_ENABLED), cadastra na
 *                   OLX a URL que recebe as mensagens.
 *   disconnect    → descadastra o chat e apaga o acesso guardado. Os anúncios
 *                   continuam na OLX.
 *   chat_retry    → tenta de novo cadastrar o chat, sem novo login.
 *   chat_settings → setor em que caem as conversas da OLX (vazio = padrão).
 *   balance       → saldo do plano da OLX: anúncios e destaques usados,
 *                   disponíveis e a próxima renovação.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, getClinicMembership } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import {
  OLX_SCOPES,
  olxAuthorizeUrl,
  olxBalance,
  olxBasicUserInfo,
  olxChatEnabled,
  olxChatWebhookDelete,
  olxChatWebhookSet,
  olxConfigured,
  olxExchangeCode,
} from "../_shared/olxApi.ts";
import { newWebhookKey, olxWebhookUrl, scopesIncludeChat } from "../_shared/olxChat.ts";
import { parseOlxBalance } from "../_shared/olxInfo.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
// URL pública das functions, se for diferente da interna (ex.: local)
const PUBLIC_FUNCTIONS_BASE = Deno.env.get("OLX_CHAT_WEBHOOK_BASE") ?? SUPABASE_URL;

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

/**
 * Cadastra na OLX a URL do chat da empresa (código novo a cada cadastro) e
 * guarda como ficou. Falha não impede a conexão: os anúncios seguem
 * funcionando e o card mostra o motivo.
 */
async function registerChat(admin, clinicId: string, token: string) {
  const key = newWebhookKey();
  const url = olxWebhookUrl(PUBLIC_FUNCTIONS_BASE, key);
  let chatError: string | null = null;
  if (!url) {
    console.error("[OLX_CHAT] URL do webhook passa de 100 caracteres");
    chatError = "Não foi possível ligar o chat da OLX (endereço longo demais).";
  } else {
    const result = await olxChatWebhookSet(token, url);
    if (!result.ok) {
      console.warn("[OLX_CHAT] cadastro recusado", result.status);
      chatError =
        result.status === 401
          ? "A OLX não liberou o chat para esta conta. Conecte de novo e aceite o acesso às mensagens."
          : "A OLX não confirmou o chat. Tente de novo em alguns minutos.";
    }
  }
  const now = new Date().toISOString();
  const { error } = await admin
    .from("olx_connections")
    .update(
      chatError
        ? { chat_webhook_key: null, chat_enabled_at: null, chat_error: chatError, updated_at: now }
        : { chat_webhook_key: key, chat_enabled_at: now, chat_error: null, updated_at: now },
    )
    .eq("clinic_id", clinicId);
  if (error) throw error;
  return { chatEnabled: !chatError, chatError };
}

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

      // Troca de conta: a conta antiga para de mandar o chat para cá
      const { data: previous } = await admin
        .from("olx_connections")
        .select("access_token, chat_enabled_at")
        .eq("clinic_id", clinicId)
        .maybeSingle();
      if (previous?.chat_enabled_at && previous.access_token && previous.access_token !== token) {
        await olxChatWebhookDelete(previous.access_token);
      }

      const now = new Date().toISOString();
      const { error: saveErr } = await admin.from("olx_connections").upsert(
        {
          clinic_id: clinicId,
          access_token: token,
          user_name: info.name,
          user_email: info.email,
          scopes: OLX_SCOPES,
          chat_webhook_key: null,
          chat_enabled_at: null,
          chat_error: null,
          connected_by: user.id,
          connected_at: now,
          updated_at: now,
        },
        { onConflict: "clinic_id" },
      );
      if (saveErr) throw saveErr;

      const chat =
        olxChatEnabled() && scopesIncludeChat(OLX_SCOPES)
          ? await registerChat(admin, clinicId, token)
          : { chatEnabled: false, chatError: null };
      return json(200, { ok: true, clinicId, userName: info.name, userEmail: info.email, ...chat });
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
      const { data: current } = await admin
        .from("olx_connections")
        .select("access_token, chat_enabled_at")
        .eq("clinic_id", clinicId)
        .maybeSingle();
      // Sem isso a OLX continuaria mandando o chat para uma URL que recusa
      if (current?.chat_enabled_at && current.access_token) {
        await olxChatWebhookDelete(current.access_token);
      }
      const { error } = await admin.from("olx_connections").delete().eq("clinic_id", clinicId);
      if (error) throw error;
      return json(200, { ok: true });
    }

    if (action === "chat_retry") {
      if (!olxChatEnabled()) return json(409, { error: "O chat da OLX ainda não está disponível." });
      const { data: current, error } = await admin
        .from("olx_connections")
        .select("access_token, scopes")
        .eq("clinic_id", clinicId)
        .maybeSingle();
      if (error) throw error;
      if (!current) return json(409, { error: "Conecte a conta da OLX primeiro." });
      if (!scopesIncludeChat(current.scopes)) {
        return json(409, { error: "Conecte a OLX de novo para liberar as mensagens do chat." });
      }
      return json(200, { ok: true, ...(await registerChat(admin, clinicId, current.access_token)) });
    }

    if (action === "chat_settings") {
      const raw = body?.departmentId;
      const departmentId = raw == null || raw === "" ? null : String(raw);
      if (departmentId) {
        if (!UUID.test(departmentId)) return json(400, { error: "Setor inválido." });
        const { data: dept } = await admin
          .from("departments")
          .select("id")
          .eq("id", departmentId)
          .eq("clinic_id", clinicId)
          .eq("is_active", true)
          .maybeSingle();
        if (!dept) return json(400, { error: "Setor não encontrado." });
      }
      const { data: updated, error } = await admin
        .from("olx_connections")
        .update({ chat_department_id: departmentId, updated_at: new Date().toISOString() })
        .eq("clinic_id", clinicId)
        .select("clinic_id")
        .maybeSingle();
      if (error) throw error;
      if (!updated) return json(409, { error: "Conecte a conta da OLX primeiro." });
      return json(200, { ok: true, departmentId });
    }

    if (action === "balance") {
      const { data: current, error } = await admin
        .from("olx_connections")
        .select("access_token")
        .eq("clinic_id", clinicId)
        .maybeSingle();
      if (error) throw error;
      if (!current?.access_token) return json(409, { error: "Conecte a conta da OLX primeiro." });
      const result = await olxBalance(current.access_token);
      if (result.status === 401) {
        return json(409, { error: "A OLX recusou o acesso. Conecte a conta de novo." });
      }
      // 410: o plano da conta não controla limite de anúncios
      if (result.status === 410) return json(200, { balance: null, unlimited: true });
      if (!result.ok) {
        console.warn("[OLX_BALANCE]", result.status, String(result.body?.reason ?? ""));
        return json(502, { error: "A OLX não respondeu o saldo do plano. Tente de novo." });
      }
      return json(200, { balance: parseOlxBalance(result.body), unlimited: false });
    }

    return json(400, { error: "Ação inválida." });
  } catch (err) {
    console.error("[OLX_CONNECT]", err?.message ?? err);
    return json(500, { error: "Não foi possível falar com a OLX. Tente de novo." });
  }
});
