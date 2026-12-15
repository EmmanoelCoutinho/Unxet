// deno-lint-ignore-file
// @ts-nocheck
// Chamadas à API da OLX (login OAuth e anúncios). Usado por olx-connect e
// olx-ads. Os endereços podem ser trocados por OLX_AUTH_URL/OLX_APPS_URL só
// para testar no local com uma OLX simulada.
//
// O access_token da OLX não expira e não tem renovação: se a pessoa revogar,
// as chamadas passam a responder 401 e a empresa conecta de novo.

import { olxScopes } from "./olxChat.ts";

const AUTH_URL = (Deno.env.get("OLX_AUTH_URL") ?? "https://auth.olx.com.br").replace(/\/+$/, "");
const APPS_URL = (Deno.env.get("OLX_APPS_URL") ?? "https://apps.olx.com.br").replace(/\/+$/, "");
const CLIENT_ID = Deno.env.get("OLX_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("OLX_CLIENT_SECRET") ?? "";
const REDIRECT_URI = Deno.env.get("OLX_REDIRECT_URI") ?? "";

// Chat da OLX (escopo "chat"): só com a chave ligada, depois do front novo
export const olxChatEnabled = () => (Deno.env.get("OLX_CHAT_ENABLED") ?? "false") === "true";
export const OLX_SCOPES = olxScopes(olxChatEnabled());
const TIMEOUT_MS = 20_000;

export const olxConfigured = () => Boolean(CLIENT_ID && CLIENT_SECRET && REDIRECT_URI);

export type OlxResponse = { ok: boolean; status: number; body: any };

const call = async (url: string, init: RequestInit): Promise<OlxResponse> => {
  try {
    const resp = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, body };
  } catch (err) {
    console.warn("[OLX_FETCH]", url.replace(/\?.*$/, ""), String(err?.name ?? err));
    return { ok: false, status: 0, body: {} };
  }
};

/** Página de login da OLX. */
export const olxAuthorizeUrl = (state: string) => {
  const url = new URL(`${AUTH_URL}/oauth`);
  url.searchParams.set("client_id", CLIENT_ID);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", OLX_SCOPES);
  url.searchParams.set("state", state);
  return url.toString();
};

/** Troca o code (vale 10 min, uso único) pelo access_token. */
export const olxExchangeCode = async (code: string): Promise<string | null> => {
  const form = new URLSearchParams({
    code,
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    redirect_uri: REDIRECT_URI,
    grant_type: "authorization_code",
  });
  const result = await call(`${AUTH_URL}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const token = String(result.body?.access_token ?? "").trim();
  if (!result.ok || !token || token.length > 512) {
    console.warn("[OLX_TOKEN]", result.status, String(result.body?.error ?? ""));
    return null;
  }
  return token;
};

/** Nome e e-mail da conta (para mostrar qual conta está ligada). */
export const olxBasicUserInfo = async (token: string) => {
  const result = await call(`${APPS_URL}/oauth_api/basic_user_info`, {
    method: "POST",
    headers: { "Content-Type": "application/json;charset=UTF-8", "User-Agent": "Unxet" },
    body: JSON.stringify({ access_token: token }),
  });
  if (!result.ok) return { name: null, email: null };
  const text = (value: unknown, max: number) => {
    const t = typeof value === "string" ? value.trim() : "";
    return t ? t.slice(0, max) : null;
  };
  return { name: text(result.body?.user_name, 200), email: text(result.body?.user_email, 254) };
};

/** PUT /autoupload/import com um ou mais anúncios (insert ou delete). */
export const olxImport = (token: string, adList: unknown[]) =>
  call(`${APPS_URL}/autoupload/import`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_token: token, ad_list: adList }),
  });

/** Situação de uma importação (o token vale 7 dias). */
export const olxImportStatus = (token: string, importToken: string) =>
  call(`${APPS_URL}/autoupload/import/${encodeURIComponent(importToken)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_token: token }),
  });

/** Situação atual de um anúncio publicado. */
export const olxAdStatus = (token: string, listId: string) =>
  call(`${APPS_URL}/autoupload/ads/${encodeURIComponent(listId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });

/** Saldo do plano profissional: anúncios e destaques (410 = plano sem limite). */
export const olxBalance = (token: string) =>
  call(`${APPS_URL}/autoupload/balance`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });

/** Destaques aplicados e agendados de até 10 anúncios (por list_id). */
export const olxBumps = (token: string, listIds: string[]) =>
  call(`${APPS_URL}/autoupload/v1/bump/ads?list_ids=${listIds.slice(0, 10).map(encodeURIComponent).join(",")}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });

/** Cadastra (201) ou troca (200) a URL que recebe o chat da conta. */
export const olxChatWebhookSet = (token: string, webhookUrl: string) =>
  call(`${APPS_URL}/autoservice/v1/chat`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ webhook: webhookUrl }),
  });

/** Para de mandar o chat da conta (400 = a conta não tinha cadastro). */
export const olxChatWebhookDelete = (token: string) =>
  call(`${APPS_URL}/autoservice/v1/chat`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

/** Resposta no chat. messageId é nosso: volta no eco do webhook. */
export const olxChatSend = (token: string, params: { chatId: string; text: string; messageId: string }) =>
  call(`${APPS_URL}/autoservice/v1/chat/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ textMessage: params.text, messageId: params.messageId, chatId: params.chatId }),
  });
