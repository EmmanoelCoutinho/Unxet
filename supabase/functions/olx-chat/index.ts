// deno-lint-ignore-file
// @ts-nocheck
/**
 * olx-chat — mensagens do chat da OLX entrando na caixa de entrada.
 *
 * A OLX chama POST <functions>/olx-chat?k=<código da empresa> com uma
 * mensagem por vez. O webhook não tem assinatura e o corpo não diz de qual
 * conta é: o código aleatório da URL (olx_connections.chat_webhook_key)
 * identifica a empresa. O IP de saída da OLX é registrado no log; com
 * OLX_CHAT_ENFORCE_IP=true, outro IP é recusado.
 *
 *  - origin buyer  → mensagem do cliente (entra na fila, rodízio e push).
 *  - origin seller → resposta do vendedor: eco do que a Unxet mandou (é
 *                    ignorado) ou resposta dada pelo app da OLX (grava como
 *                    enviada).
 *
 * Bot e IA ainda não respondem na OLX.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { queueInboundPush } from "../_shared/push.ts";
import { distributeConversation } from "../_shared/distribution.ts";
import { blockIdentifiers, registerBlockedInbound } from "../_shared/contactBlock.ts";
import { pickDefaultDepartmentId } from "../_shared/connectionDepartment.ts";
import { findContactByPhone, isPlaceholderName, normalizeTypedPhone } from "../_shared/startConversation.ts";
import {
  allowedIps,
  callerIp,
  findEchoMatch,
  isWebhookKey,
  olxContactKey,
  olxConversationKey,
  olxMessageKey,
  parseOlxChatEvent,
} from "../_shared/olxChat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ENFORCE_IP = (Deno.env.get("OLX_CHAT_ENFORCE_IP") ?? "false") === "true";
const ALLOWED_IPS = allowedIps(Deno.env.get("OLX_CHAT_IPS"));

const MAX_BODY_BYTES = 64 * 1024;
// O eco de uma resposta pode chegar antes de send-olx-message gravar a linha
const ECHO_WAIT_MS = 3000;
const ECHO_LOOKBACK_MS = 10 * 60 * 1000;

const STATUS_PENDING = "pending";
const STATUS_CLOSED = "closed";
const CHANNEL = "olx";

const CONVERSATION_FIELDS =
  "id, status, department_id, reopened_count, first_inbound_at, first_outbound_at, first_unanswered_inbound_at";

const reply = (status: number, body = "") => new Response(body, { status });

const log = (step: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ fn: "olx-chat", step, ...extra }));

async function defaultDepartmentId(supabase, connection) {
  const { data: clinicDefault } = await supabase
    .from("departments")
    .select("id")
    .eq("clinic_id", connection.clinic_id)
    .eq("is_default", true)
    .eq("is_active", true)
    .maybeSingle();
  let chosen = null;
  if (connection.chat_department_id) {
    const { data } = await supabase
      .from("departments")
      .select("id, clinic_id, is_active")
      .eq("id", connection.chat_department_id)
      .maybeSingle();
    chosen = data ?? null;
  }
  return pickDefaultDepartmentId(chosen, connection.clinic_id, clinicDefault?.id ?? null);
}

async function reopenOnInbound(supabase, clinicId) {
  const { data } = await supabase
    .from("conversation_automation_settings")
    .select("reopen_on_inbound_enabled")
    .eq("clinic_id", clinicId)
    .maybeSingle();
  return data?.reopen_on_inbound_enabled !== false;
}

/** Cliente pelo telefone (o mesmo do WhatsApp), senão pela chave da OLX. */
async function findOrCreateContact(supabase, clinicId, event) {
  const contactKey = olxContactKey(event);
  const phone = normalizeTypedPhone(event.phone);
  let contact = null;
  if (phone) {
    const { contact: byPhone, error } = await findContactByPhone(supabase, clinicId, phone, "id, name, email, phone");
    if (error) throw error;
    contact = byPhone;
  }
  if (!contact) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id, name, email, phone")
      .eq("clinic_id", clinicId)
      .eq("meta_contact_id", contactKey)
      .maybeSingle();
    if (error) throw error;
    contact = data;
  }

  const now = event.timestampIso;
  if (!contact) {
    const { data, error } = await supabase
      .from("contacts")
      .insert({
        clinic_id: clinicId,
        meta_contact_id: contactKey,
        phone: phone ?? contactKey,
        name: event.name || "Cliente",
        email: event.email,
        first_seen_at: now,
        last_seen_at: now,
      })
      .select("id, name, email, phone")
      .single();
    if (!error) return data;
    if (String(error.code ?? "") !== "23505") throw error;
    const { data: retry, error: retryErr } = await supabase
      .from("contacts")
      .select("id, name, email, phone")
      .eq("clinic_id", clinicId)
      .eq("meta_contact_id", contactKey)
      .maybeSingle();
    if (retryErr || !retry) throw retryErr ?? error;
    return retry;
  }

  // Completa o que faltava, sem trocar o que a empresa já editou
  const updates: Record<string, unknown> = { last_seen_at: now };
  const currentName = String(contact.name ?? "").trim();
  if (event.name && (!currentName || currentName === "Cliente" || isPlaceholderName(currentName))) updates.name = event.name;
  if (event.email && !contact.email) updates.email = event.email;
  // Cliente que veio sem telefone e agora mandou: passa a ser achado pelo WhatsApp
  if (phone && String(contact.phone ?? "").startsWith("olx:")) updates.phone = phone;
  const { error } = await supabase.from("contacts").update(updates).eq("id", contact.id);
  if (error) console.error("[OLX_CHAT] contacts.update", error.message);
  return { ...contact, ...updates };
}

async function findConversation(supabase, clinicId, metaConversationId) {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_FIELDS)
    .eq("clinic_id", clinicId)
    .eq("meta_conversation_id", metaConversationId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function createConversation(supabase, payload) {
  const { data, error } = await supabase.from("conversations").insert(payload).select(CONVERSATION_FIELDS).single();
  if (!error) return data;
  if (String(error.code ?? "") !== "23505") throw error;
  // Duas mensagens ao mesmo tempo: a outra criou primeiro
  const found = await findConversation(supabase, payload.clinic_id, payload.meta_conversation_id);
  if (!found) throw error;
  return found;
}

/** Liga a conversa ao chat e ao anúncio (imóvel do Catálogo, se for da Unxet). */
async function linkConversation(supabase, conversationId, clinicId, event) {
  let productId = null;
  let adUrl = null;
  if (event.listId) {
    const { data: listing } = await supabase
      .from("olx_listings")
      .select("product_id, url")
      .eq("clinic_id", clinicId)
      .eq("list_id", event.listId)
      .limit(1)
      .maybeSingle();
    productId = listing?.product_id ?? null;
    adUrl = listing?.url ?? null;
  }
  const { error } = await supabase.from("olx_conversations").upsert(
    {
      conversation_id: conversationId,
      clinic_id: clinicId,
      chat_id: event.chatId,
      list_id: event.listId,
      product_id: productId,
      ad_url: adUrl,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "conversation_id" },
  );
  if (error) console.error("[OLX_CHAT] olx_conversations.upsert", error.message);
}

/** Resposta do vendedor: é o eco de uma mensagem mandada pela Unxet? */
async function isEchoOfSent(supabase, conversationId, event, messageKey) {
  const check = async () => {
    const { data: byKey } = await supabase.from("messages").select("id").eq("meta_message_id", messageKey).maybeSingle();
    if (byKey) return true;
    const since = new Date(Date.now() - ECHO_LOOKBACK_MS).toISOString();
    const { data: recent } = await supabase
      .from("messages")
      .select("id, payload")
      .eq("conversation_id", conversationId)
      .eq("direction", "outbound")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(20);
    const rowId = findEchoMatch(recent, event.text);
    if (!rowId) return false;
    // Marca para não casar de novo com outra resposta igual
    const row = recent.find((r) => r.id === rowId);
    await supabase
      .from("messages")
      .update({ payload: { ...(row?.payload ?? {}), olx: { ...(row?.payload?.olx ?? {}), echoed: event.messageId } } })
      .eq("id", rowId);
    return true;
  };
  if (await check()) return true;
  await new Promise((resolve) => setTimeout(resolve, ECHO_WAIT_MS));
  return await check();
}

serve(async (req) => {
  if (req.method !== "POST") return reply(405);

  const ip = callerIp(req.headers.get("x-forwarded-for"));
  if (!ip || !ALLOWED_IPS.includes(ip)) {
    log("ip.unexpected", { ip, enforced: ENFORCE_IP });
    if (ENFORCE_IP) return reply(403);
  }

  const key = new URL(req.url).searchParams.get("k");
  if (!isWebhookKey(key)) return reply(401);

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return reply(413);
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply(400);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const { data: connection, error: connErr } = await supabase
      .from("olx_connections")
      .select("clinic_id, chat_department_id, chat_enabled_at")
      .eq("chat_webhook_key", key)
      .maybeSingle();
    if (connErr) throw connErr;
    // Código antigo (conta trocada ou desconectada): recusa
    if (!connection?.chat_enabled_at) return reply(401);
    const clinicId = connection.clinic_id;

    const event = parseOlxChatEvent(body);
    if (!event) {
      log("payload.invalid", { clinicId, keys: Object.keys(body ?? {}) });
      return reply(400);
    }

    const messageKey = olxMessageKey(clinicId, event.messageId);
    const { data: already } = await supabase.from("messages").select("id").eq("meta_message_id", messageKey).maybeSingle();
    if (already) {
      log("message.duplicate", { clinicId });
      return reply(200, "OK");
    }

    const metaConversationId = olxConversationKey(clinicId, event.chatId);
    const direction = event.fromSeller ? "outbound" : "inbound";
    let conversation = await findConversation(supabase, clinicId, metaConversationId);

    // Mensagem do vendedor: o nome, e-mail e telefone que vêm são do
    // vendedor. Sem conversa aberta por um cliente, não há o que mostrar.
    if (event.fromSeller) {
      if (!conversation) {
        log("seller.without_conversation", { clinicId });
        return reply(200, "OK");
      }
      if (await isEchoOfSent(supabase, conversation.id, event, messageKey)) {
        log("seller.echo", { clinicId, conversationId: conversation.id });
        return reply(200, "OK");
      }
    }

    let contactId = null;
    let reopenEnabled = true;
    if (!event.fromSeller) {
      const identifiers = blockIdentifiers(normalizeTypedPhone(event.phone), olxContactKey(event));
      if (await registerBlockedInbound(supabase, clinicId, identifiers)) {
        log("contact.blocked", { clinicId });
        return reply(200, "OK");
      }
      contactId = (await findOrCreateContact(supabase, clinicId, event)).id;
      reopenEnabled = await reopenOnInbound(supabase, clinicId);
    }

    // Reabertura automática desligada: a conversa encerrada fica como está e
    // um atendimento novo começa (meta_conversation_id é único: desvincula)
    if (conversation && conversation.status === STATUS_CLOSED && !event.fromSeller && !reopenEnabled) {
      const { error } = await supabase.from("conversations").update({ meta_conversation_id: null }).eq("id", conversation.id);
      if (error) throw error;
      conversation = null;
    }

    const ts = event.timestampIso;
    if (!conversation) {
      conversation = await createConversation(supabase, {
        clinic_id: clinicId,
        contact_id: contactId,
        channel: CHANNEL,
        status: STATUS_PENDING,
        meta_conversation_id: metaConversationId,
        last_message_at: ts,
        last_inbound_at: ts,
        first_inbound_at: ts,
        first_unanswered_inbound_at: ts,
        department_id: await defaultDepartmentId(supabase, connection),
        status_changed_at: new Date().toISOString(),
      });
    }
    await linkConversation(supabase, conversation.id, clinicId, event);

    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversation.id,
      meta_message_id: messageKey,
      direction,
      type: "text",
      sender: event.fromSeller ? "olx:seller" : olxContactKey(event),
      receiver: event.fromSeller ? "olx:buyer" : "olx:seller",
      text: event.text,
      payload: { olx: { chatId: event.chatId, messageId: event.messageId, listId: event.listId, system: event.isSystem } },
      sent_at: ts,
      is_automated: event.isSystem,
    });
    if (msgErr) {
      // A mesma mensagem entregue duas vezes ao mesmo tempo
      if (String(msgErr.code ?? "") === "23505") return reply(200, "OK");
      throw msgErr;
    }

    const shouldReopen = direction === "inbound" && conversation.status === STATUS_CLOSED && reopenEnabled;
    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = { last_message_at: ts, updated_at: nowIso };
    if (direction === "inbound") {
      updates.last_inbound_at = ts;
      if (!conversation.first_inbound_at) updates.first_inbound_at = ts;
      if (!conversation.first_unanswered_inbound_at) updates.first_unanswered_inbound_at = ts;
      if (shouldReopen) {
        Object.assign(updates, {
          status: STATUS_PENDING,
          status_changed_at: nowIso,
          reopened_count: (conversation.reopened_count ?? 0) + 1,
          // Volta para a fila do setor (mesma regra dos outros canais)
          assigned_user_id: null,
          closed_at: null,
          first_unanswered_inbound_at: ts,
          sla_breached_at: null,
        });
      }
    } else {
      updates.last_outbound_at = ts;
      if (!conversation.first_outbound_at) updates.first_outbound_at = ts;
      updates.first_unanswered_inbound_at = null;
    }
    const { error: updErr } = await supabase.from("conversations").update(updates).eq("id", conversation.id);
    if (updErr) throw updErr;

    if (shouldReopen) {
      const { error: evErr } = await supabase.from("conversation_events").insert({
        conversation_id: conversation.id,
        event_type: "reopened_automatically",
        performed_by: null,
        metadata: { reason: "incoming_message", channel: CHANNEL, from_status: STATUS_CLOSED, to_status: STATUS_PENDING },
      });
      if (evErr) console.error("[OLX_CHAT] conversation_events.insert", evErr.message);
    }

    if (direction === "inbound" && !event.isSystem) {
      // Setor com rodízio: a conversa vai para o atendente da vez; o push
      // espera para avisar a pessoa certa
      const routed = distributeConversation(supabase, conversation.id);
      queueInboundPush(supabase, { conversationId: conversation.id, messageType: "text", after: routed });
    }

    log("message.saved", { clinicId, conversationId: conversation.id, direction, reopened: shouldReopen });
    return reply(200, "OK");
  } catch (err) {
    console.error("[OLX_CHAT]", err?.message ?? err);
    return reply(500);
  }
});
