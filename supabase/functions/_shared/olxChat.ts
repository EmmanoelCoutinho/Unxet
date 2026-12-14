// deno-lint-ignore-file
// @ts-nocheck
// Chat da OLX como canal da caixa de entrada (sem dependência de Deno:
// testado no Vitest). Usado por olx-connect, olx-chat e send-olx-message.
//
// O webhook da OLX não tem assinatura e o corpo não diz de qual conta
// vendedora é a mensagem: cada empresa recebe numa URL com um código
// aleatório (chat_webhook_key). A OLX aceita URLs de até 100 caracteres.

export const OLX_CHAT_IPS_DEFAULT = ["54.162.151.93"];
export const OLX_WEBHOOK_URL_MAX = 100;
export const OLX_CHAT_TEXT_MAX = 4000;

const KEY_RE = /^[0-9a-f]{32}$/;
const LIST_ID_RE = /^\d{1,20}$/;
const NO_SPACE_RE = /^[^\s]{1,200}$/;

export const isWebhookKey = (value: unknown) => typeof value === "string" && KEY_RE.test(value);

/** Código novo da URL de recebimento (128 bits em hex). */
export const newWebhookKey = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/** URL cadastrada na OLX, ou null se passar do limite de 100 caracteres. */
export const olxWebhookUrl = (supabaseUrl: string, key: string) => {
  const base = String(supabaseUrl ?? "").replace(/\/+$/, "");
  const url = `${base}/functions/v1/olx-chat?k=${key}`;
  return url.length <= OLX_WEBHOOK_URL_MAX ? url : null;
};

/** Escopos pedidos no login: o chat só entra com a chave ligada. */
export const olxScopes = (chatEnabled: boolean) =>
  chatEnabled ? "basic_user_info autoupload chat" : "basic_user_info autoupload";

export const scopesIncludeChat = (scopes: unknown) =>
  typeof scopes === "string" && scopes.split(/\s+/).includes("chat");

/** Primeiro IP de x-forwarded-for (quem chamou, antes dos proxies). */
export const callerIp = (forwardedFor: unknown) => {
  const first = String(forwardedFor ?? "").split(",")[0]?.trim() ?? "";
  return first || null;
};

export const allowedIps = (envValue: unknown) => {
  const list = String(envValue ?? "")
    .split(/[\s,]+/)
    .map((ip) => ip.trim())
    .filter(Boolean);
  return list.length ? list : OLX_CHAT_IPS_DEFAULT;
};

const text = (value: unknown, max: number) => {
  const t = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  return t ? t.slice(0, max) : null;
};

/**
 * Horário da OLX: "yyyy-MM-ddThh:mm:ss.ms" sem fuso (horário de Brasília).
 * Com fuso explícito, respeita. Inválido ou no futuro (relógio adiantado),
 * vale a hora de chegada.
 */
export const parseOlxTimestamp = (value: unknown, now = new Date()) => {
  const raw = typeof value === "string" ? value.trim() : "";
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return now.toISOString();
  const [, y, mo, d, h, mi, s, frac = "0", zone] = m;
  const ms = Number(frac.padEnd(3, "0").slice(0, 3));
  let date: Date;
  if (zone) {
    const offset = zone === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
    date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}.${String(ms).padStart(3, "0")}${offset}`);
  } else {
    // Brasília: UTC-3 (sem horário de verão desde 2019)
    date = new Date(Date.UTC(+y, +mo - 1, +d, +h + 3, +mi, +s, ms));
  }
  const time = date.getTime();
  if (!Number.isFinite(time) || time > now.getTime() + 5 * 60 * 1000) return now.toISOString();
  return date.toISOString();
};

export type OlxChatEvent = {
  chatId: string;
  messageId: string;
  text: string;
  fromSeller: boolean;
  isSystem: boolean;
  name: string | null;
  email: string | null;
  phone: string | null;
  listId: string | null;
  timestampIso: string;
};

/** Corpo do webhook → evento, ou null se faltar o essencial. */
export const parseOlxChatEvent = (body: unknown, now = new Date()): OlxChatEvent | null => {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const chatId = text(b.chatId, 200);
  const messageId = text(b.messageId, 200);
  const message = typeof b.message === "string" ? b.message.trim().slice(0, OLX_CHAT_TEXT_MAX) : "";
  if (!chatId || !NO_SPACE_RE.test(chatId) || !messageId || !NO_SPACE_RE.test(messageId) || !message) return null;
  const listId = text(b.listId, 20);
  const email = text(b.email, 254)?.toLowerCase() ?? null;
  return {
    chatId,
    messageId,
    text: message,
    fromSeller: String(b.origin ?? "").toLowerCase() === "seller",
    isSystem: String(b.senderType ?? "").toLowerCase() === "system",
    name: text(b.name, 120),
    email: email && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null,
    phone: text(b.phone, 40),
    listId: listId && LIST_ID_RE.test(listId) ? listId : null,
    timestampIso: parseOlxTimestamp(b.messageTimestamp, now),
  };
};

/** Chave do cliente da OLX sem telefone: pelo e-mail, senão pelo chat. */
export const olxContactKey = (event: Pick<OlxChatEvent, "email" | "chatId">) =>
  event.email ? `olx:${event.email}` : `olx:chat:${event.chatId}`;

/** conversations.meta_conversation_id é único no banco todo: leva a empresa. */
export const olxConversationKey = (clinicId: string, chatId: string) => `olx:${clinicId}:${chatId}`;

/** messages.meta_message_id também é único no banco todo. */
export const olxMessageKey = (clinicId: string, messageId: string) => `olx:${clinicId}:${messageId}`;

/**
 * Eco de uma resposta enviada pela Unxet: a OLX devolve a mensagem do
 * vendedor pelo webhook. Se o id não bater com o que mandamos, compara o
 * texto com as respostas recentes ainda sem eco.
 */
export const findEchoMatch = (
  rows: Array<{ id: string; payload?: any }> | null | undefined,
  echoText: string,
) => {
  const target = String(echoText ?? "").trim();
  if (!target) return null;
  for (const row of rows ?? []) {
    const olx = row?.payload?.olx;
    if (!olx || olx.echoed) continue;
    if (String(olx.sentText ?? "").trim() === target) return row.id;
  }
  return null;
};
