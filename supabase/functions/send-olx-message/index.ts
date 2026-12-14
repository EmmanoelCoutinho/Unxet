// deno-lint-ignore-file
// @ts-nocheck
/**
 * send-olx-message — resposta do atendente no chat da OLX (só texto).
 *
 * Mesmas regras de quem pode responder dos outros canais: responsável ou
 * participante; conversa na fila, membro do setor. Uso único do nonce
 * (create-send-nonce) e no máximo 20 mensagens por minuto na conversa.
 *
 * O messageId mandado à OLX é nosso e fica em meta_message_id: o eco que a
 * OLX devolve pelo webhook (olx-chat) é reconhecido e ignorado.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser } from "../_shared/security.ts";
import { clinicIsSuspended } from "../_shared/plan.ts";
import { BLOCKED_CONTACT_CODE, BLOCKED_CONTACT_ERROR, isContactBlocked } from "../_shared/contactBlock.ts";
import { loadAgentSender, signText } from "../_shared/agentSignature.ts";
import { isConversationParticipant } from "../_shared/conversationParticipants.ts";
import { olxChatSend } from "../_shared/olxApi.ts";
import { OLX_CHAT_TEXT_MAX, olxMessageKey, scopesIncludeChat } from "../_shared/olxChat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RATE_LIMIT_PER_MINUTE = 20;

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
const RECONNECT = "A OLX recusou o acesso ao chat. Um administrador precisa conectar a conta de novo em Integrações.";

/** Quem pode responder esta conversa (as mesmas regras de send-meta-message). */
async function authorize(admin, userId: string, conversation) {
  const { data: cu } = await admin
    .from("clinic_users")
    .select("role")
    .eq("clinic_id", conversation.clinic_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!cu) return "not_in_clinic";
  if (await clinicIsSuspended(admin, conversation.clinic_id)) return "clinic_suspended";
  if (conversation.assigned_user_id) {
    if (conversation.assigned_user_id === userId) return null;
    return (await isConversationParticipant(admin, conversation.id, userId)) ? null : "assigned_not_owner";
  }
  if (String(cu.role ?? "").toLowerCase() === "admin") return "admin_cannot_send_unassigned";
  const { data: member } = await admin
    .from("department_members")
    .select("department_id")
    .eq("department_id", conversation.department_id)
    .eq("clinic_user_id", userId)
    .maybeSingle();
  return member ? null : "not_in_department";
}

async function consumeNonce(admin, nonce: string, userId: string, conversationId: string) {
  if (!nonce) return "nonce_invalid";
  const { data: n } = await admin
    .from("send_nonces")
    .select("user_id, conversation_id, expires_at, used_at")
    .eq("id", nonce)
    .maybeSingle();
  if (!n || n.user_id !== userId || n.conversation_id !== conversationId) return "nonce_invalid";
  if (n.used_at) return "nonce_used";
  if (!(new Date(n.expires_at).getTime() > Date.now())) return "nonce_expired";
  const { data: used, error } = await admin
    .from("send_nonces")
    .update({ used_at: new Date().toISOString() })
    .eq("id", nonce)
    .is("used_at", null)
    .select("id")
    .maybeSingle();
  if (error) return "nonce_error";
  return used ? null : "nonce_used";
}

async function rateLimited(admin, userId: string, conversationId: string) {
  const bucket = new Date();
  bucket.setSeconds(0, 0);
  const bucketIso = bucket.toISOString();
  const key = `send_olx:${userId}:${conversationId}:${bucketIso}`;
  const { data: row } = await admin.from("edge_rate_limits").select("count").eq("key", key).maybeSingle();
  const count = Number(row?.count ?? 0);
  if (count >= RATE_LIMIT_PER_MINUTE) return true;
  if (!row) {
    await admin
      .from("edge_rate_limits")
      .insert({ key, user_id: userId, conversation_id: conversationId, bucket_start: bucketIso, count: 1 });
  } else {
    await admin.from("edge_rate_limits").update({ count: count + 1 }).eq("key", key);
  }
  return false;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json(401, { error: "Invalid token" });

    const body = await req.json().catch(() => ({}));
    const conversationId = String(body?.conversationId ?? "");
    const nonce = String(body?.nonce ?? "").trim();
    const text = String(body?.text ?? "").trim();
    if (!UUID.test(conversationId)) return json(400, { error: "Conversa inválida." });
    if (body?.mediaUrl || (body?.type && body.type !== "text")) {
      return json(400, { error: "O chat da OLX só aceita mensagens de texto." });
    }
    if (!text) return json(400, { error: "Nada para enviar." });
    if (text.length > OLX_CHAT_TEXT_MAX) {
      return json(400, { error: `Mensagem longa demais para a OLX (até ${OLX_CHAT_TEXT_MAX} caracteres).` });
    }

    const { data: conversation } = await admin
      .from("conversations")
      .select("id, clinic_id, department_id, contact_id, channel, assigned_user_id, first_outbound_at")
      .eq("id", conversationId)
      .maybeSingle();
    if (!conversation) return json(404, { error: "Conversa não encontrada." });
    if (conversation.channel !== "olx") return json(400, { error: "Esta conversa não é do chat da OLX." });

    if (await isContactBlocked(admin, conversation.contact_id)) {
      return json(409, { error: BLOCKED_CONTACT_ERROR, code: BLOCKED_CONTACT_CODE });
    }

    const denied = await authorize(admin, user.id, conversation);
    if (denied) return json(403, { error: denied });
    if (await rateLimited(admin, user.id, conversation.id)) return json(429, { error: "rate_limited" });
    const nonceProblem = await consumeNonce(admin, nonce, user.id, conversation.id);
    if (nonceProblem) return json(400, { error: nonceProblem });

    const { data: link } = await admin
      .from("olx_conversations")
      .select("chat_id")
      .eq("conversation_id", conversation.id)
      .maybeSingle();
    if (!link?.chat_id) return json(409, { error: "Não foi possível achar o chat desta conversa na OLX." });

    const { data: connection } = await admin
      .from("olx_connections")
      .select("access_token, scopes")
      .eq("clinic_id", conversation.clinic_id)
      .maybeSingle();
    if (!connection?.access_token) {
      return json(409, { error: "A conta da OLX foi desconectada. Conecte de novo em Integrações para responder." });
    }
    if (!scopesIncludeChat(connection.scopes)) return json(409, { error: RECONNECT });

    // Nome do atendente na 1ª linha (o chat da OLX não tem negrito)
    const sender = await loadAgentSender(admin, user.id, conversation.clinic_id);
    const sentText = sender.sign ? signText(text, sender.name, { bold: false }) : text;
    const olxMessageId = crypto.randomUUID();
    const result = await olxChatSend(connection.access_token, {
      chatId: link.chat_id,
      text: sentText,
      messageId: olxMessageId,
    });
    if (!result.ok) {
      console.warn("[SEND_OLX] OLX recusou", result.status);
      if (result.status === 401) return json(409, { error: RECONNECT });
      if (result.status === 429) return json(429, { error: "rate_limited" });
      if (result.status === 400) {
        return json(409, { error: "A OLX não aceitou a mensagem. Confira se o chat da OLX está ligado em Integrações." });
      }
      return json(502, { error: "A OLX não respondeu. Tente de novo." });
    }

    const nowIso = new Date().toISOString();
    const { data: inserted, error: msgErr } = await admin
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        meta_message_id: olxMessageKey(conversation.clinic_id, olxMessageId),
        direction: "outbound",
        type: "text",
        sender: "olx:seller",
        receiver: "olx:buyer",
        text,
        payload: { olx: { chatId: link.chat_id, messageId: olxMessageId, sentText } },
        sent_at: nowIso,
        is_automated: false,
        sender_user_id: user.id,
        sender_name: sender.name,
      })
      .select()
      .maybeSingle();
    if (msgErr || !inserted) {
      // A OLX já entregou: o front avisa que não precisa reenviar
      console.error("[SEND_OLX] messages.insert", msgErr?.message ?? "no_row");
      return json(200, { message: null, persisted: false });
    }

    const updates: Record<string, unknown> = {
      last_message_at: nowIso,
      last_outbound_at: nowIso,
      updated_at: nowIso,
      first_unanswered_inbound_at: null,
    };
    if (!conversation.first_outbound_at) updates.first_outbound_at = nowIso;
    const { error: convErr } = await admin.from("conversations").update(updates).eq("id", conversation.id);
    if (convErr) console.error("[SEND_OLX] conversations.update", convErr.message);

    return json(200, { message: inserted });
  } catch (err) {
    console.error("[SEND_OLX]", err?.message ?? err);
    return json(500, { error: "Internal error" });
  }
});
