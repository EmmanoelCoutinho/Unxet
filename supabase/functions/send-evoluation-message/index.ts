import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isClinicMediaUrl, toProviderMediaUrl } from "../_shared/media.ts";
import { queueTranscription, runInBackground, storagePathFromPublicUrl } from "../_shared/transcription.ts";
import { getClinicMembership } from "../_shared/security.ts";
import { BLOCKED_CONTACT_CODE, BLOCKED_CONTACT_ERROR } from "../_shared/contactBlock.ts";
import { clinicIsSuspended } from "../_shared/plan.ts";
import { parseSharedContact, sharedContactText, toEvolutionContact } from "../_shared/contactCard.ts";
import { loadAgentSender, signText } from "../_shared/agentSignature.ts";
import { canReplyAssignedConversation } from "../_shared/conversationParticipants.ts";
import { evolutionQuoted, loadReplyTarget, replyColumns } from "../_shared/messageReply.ts";
import { isGroupJid } from "../_shared/whatsappGroups.ts";
import { parseSharedLocation, sharedLocationText, toEvolutionLocation } from "../_shared/sharedLocation.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Content-Type": "application/json"
};
// ---------------------------------------------------------------------------
// Helper: resolve LID ou número suspeito para telefone real via Evolution API
// ---------------------------------------------------------------------------
async function resolvePhoneNumber(params) {
  const { evolutionApiUrl, evolutionApiKey, instanceName, rawNumber } = params;
  // Números reais brasileiros têm 10-13 dígitos (55 + DDD + número)
  // LIDs do WhatsApp têm tipicamente 14-15 dígitos
  const looksLikePhone = /^\d{10,13}$/.test(rawNumber);
  if (looksLikePhone) {
    return rawNumber;
  }
  console.log("[RESOLVE_PHONE] Número suspeito (possível LID), resolvendo:", rawNumber);
  try {
    const candidates = [
      `${rawNumber}@lid`,
      rawNumber
    ];
    for (const candidate of candidates){
      const resp = await fetch(`${evolutionApiUrl.replace(/\/$/, "")}/chat/whatsappNumbers/${instanceName}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: evolutionApiKey
        },
        body: JSON.stringify({
          numbers: [
            candidate
          ]
        })
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      console.log("[RESOLVE_PHONE] Resposta whatsappNumbers:", JSON.stringify(json));
      const resolved = json?.[0]?.number ?? json?.[0]?.jid?.replace("@s.whatsapp.net", "").replace("@lid", "") ?? null;
      if (resolved && /^\d{10,13}$/.test(resolved.replace(/\D/g, ""))) {
        const clean = resolved.replace(/\D/g, "");
        console.log("[RESOLVE_PHONE] Resolvido com sucesso:", {
          rawNumber,
          resolved: clean
        });
        return clean;
      }
    }
    console.warn("[RESOLVE_PHONE] Não resolvido, usando original:", rawNumber);
  } catch (err) {
    console.error("[RESOLVE_PHONE] Erro:", err);
  }
  return rawNumber;
}
serve(async (req)=>{
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 200,
      headers: corsHeaders
    });
  }
  try {
    /*
     * =========================================================
     * AUTH
     * =========================================================
     */ const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({
        error: "Missing authorization header"
      }), {
        status: 401,
        headers: corsHeaders
      });
    }
    const supabase = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_ANON_KEY"), {
      global: {
        headers: {
          Authorization: authHeader
        }
      }
    });
    const adminSupabase = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({
        error: "Unauthorized"
      }), {
        status: 401,
        headers: corsHeaders
      });
    }
    /*
     * =========================================================
     * BODY
     * =========================================================
     */ const body = await req.json();
    console.log("[EVOLUTION_SEND_FULL]", JSON.stringify(body, null, 2));
    const { conversationId, text, mediaUrl, mimeType, mediaMimeType, nonce, type } = body;
    // O app envia "filename" / "mediaMimeType"; os nomes antigos continuam aceitos
    const fileName = body.fileName || body.filename || null;
    const finalMimeType = mimeType || mediaMimeType || "";
    if (!conversationId) {
      return new Response(JSON.stringify({
        error: "conversationId is required"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    // Contato compartilhado (vCard): vai pela rota própria e fica no histórico como texto
    const sharedContact = type === "contact" ? parseSharedContact(body.contact) : null;
    if (type === "contact" && !sharedContact) {
      return new Response(JSON.stringify({
        error: "Contato inválido: informe nome e telefone com DDD"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    // Localização: vai pela rota própria e fica no histórico como texto com o link do mapa
    const sharedLocation = type === "location" ? parseSharedLocation(body.location) : null;
    if (type === "location" && !sharedLocation) {
      return new Response(JSON.stringify({
        error: "Localização inválida: informe latitude e longitude"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    /*
     * =========================================================
     * CONVERSATION
     * =========================================================
     */ const { data: conversation, error: conversationError } = await adminSupabase.from("conversations").select(`*, contacts (*), whatsapp_groups (jid), channel_connections (*)`).eq("id", conversationId).single();
    if (conversationError || !conversation) {
      return new Response(JSON.stringify({
        error: "Conversation not found"
      }), {
        status: 404,
        headers: corsHeaders
      });
    }
    // Contato bloqueado: a empresa também não envia para ele
    if (conversation.contacts?.blocked_at) {
      return new Response(JSON.stringify({
        error: BLOCKED_CONTACT_ERROR,
        code: BLOCKED_CONTACT_CODE
      }), {
        status: 409,
        headers: corsHeaders
      });
    }
    /*
     * =========================================================
     * AUTORIZAÇÃO (mesma regra do send-whatsapp-message)
     * - precisa ser membro da clínica da conversa
     * - conversa atribuída: o responsável, os atendentes adicionados a ela e
     *   quem vê todas as conversas (admin, supervisor)
     * - sem responsável: só membros do departamento da conversa
     * =========================================================
     */ const membership = await getClinicMembership(adminSupabase, user.id, conversation.clinic_id);
    let allowed = !!membership;
    if (allowed && conversation.assigned_user_id) {
      allowed = await canReplyAssignedConversation(adminSupabase, conversation, user.id);
    } else if (allowed) {
      const { data: deptMember } = await adminSupabase.from("department_members").select("department_id").eq("department_id", conversation.department_id).eq("clinic_user_id", user.id).maybeSingle();
      allowed = !!deptMember;
    }
    // Empresa suspensa não envia (o app já fica travado; isto barra chamadas diretas)
    if (allowed && await clinicIsSuspended(adminSupabase, conversation.clinic_id)) {
      allowed = false;
    }
    // Arquivo do nosso Storage: só da pasta da própria empresa
    if (allowed && !isClinicMediaUrl(mediaUrl, conversation.clinic_id)) {
      allowed = false;
    }
    if (!allowed) {
      return new Response(JSON.stringify({
        error: "Not allowed"
      }), {
        status: 403,
        headers: corsHeaders
      });
    }
    /*
     * =========================================================
     * NONCE (uso único, igual aos envios pela Meta): evita reenvio do mesmo
     * pedido e envios que não passaram pelo create-send-nonce
     * =========================================================
     */ const nonceId = typeof nonce === "string" ? nonce.trim() : "";
    const nowMs = Date.now();
    const { data: consumedNonce, error: nonceError } = nonceId ? await adminSupabase.from("send_nonces").update({
      used_at: new Date(nowMs).toISOString()
    }).eq("id", nonceId).eq("user_id", user.id).eq("conversation_id", conversationId).is("used_at", null).gt("expires_at", new Date(nowMs).toISOString()).select("id").maybeSingle() : {
      data: null,
      error: null
    };
    if (nonceError || !consumedNonce) {
      return new Response(JSON.stringify({
        error: "Invalid nonce",
        reason: "nonce_invalid"
      }), {
        status: 403,
        headers: corsHeaders
      });
    }
    /*
     * =========================================================
     * PROVIDER VALIDATION
     * =========================================================
     */ const connection = conversation.channel_connections;
    if (!connection) {
      return new Response(JSON.stringify({
        error: "Channel connection not found"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    if (connection.provider !== "evolution") {
      return new Response(JSON.stringify({
        error: "Conversation is not using Evolution provider"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    if (connection.archived_at) {
      return new Response(JSON.stringify({
        error: "O número de WhatsApp desta conversa foi removido da empresa.",
        code: "number_removed"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    if (!connection.evolution_api_url || !connection.evolution_api_key || !connection.session_name) {
      return new Response(JSON.stringify({
        error: "Evolution connection is incomplete"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    const baseUrl = connection.evolution_api_url.replace(/\/$/, "");
    const apiKey = connection.evolution_api_key;
    const session = connection.session_name;
    /*
     * =========================================================
     * CONTACT + RESOLVE NÚMERO REAL
     * =========================================================
     */ const contact = conversation.contacts;
    // Conversa de grupo: envia para o JID do grupo (a Evolution aceita no "number")
    const groupJid = isGroupJid(conversation.whatsapp_groups?.jid) ? conversation.whatsapp_groups.jid : null;
    if (!groupJid && !contact?.phone) {
      return new Response(JSON.stringify({
        error: "Contact phone not found"
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    // Limpeza inicial — remove tudo que não é dígito
    const rawNumber = groupJid ?? String(contact.phone).replace(/\D/g, "").trim();
    // Resolve LID → telefone real se necessário
    const number = groupJid ?? await resolvePhoneNumber({
      evolutionApiUrl: baseUrl,
      evolutionApiKey: apiKey,
      instanceName: session,
      rawNumber
    });
    const remoteJid = groupJid ?? `${number}@s.whatsapp.net`;
    console.log("[SEND] Número final para envio:", {
      rawNumber,
      number
    });
    // Valida que é telefone real (10-13 dígitos) antes de enviar
    // Números com 14-15 dígitos são LIDs que não foram resolvidos
    if (!groupJid && !/^\d{10,13}$/.test(number)) {
      return new Response(JSON.stringify({
        error: "Não foi possível resolver o número do contato",
        rawNumber,
        resolvedNumber: number
      }), {
        status: 400,
        headers: corsHeaders
      });
    }
    /*
     * =========================================================
     * INFERIR TIPO DE MÍDIA
     * =========================================================
     */ const mime = finalMimeType.toLowerCase();
    const lowerFile = (fileName || "").toLowerCase();
    // Figurinha: vai pela rota própria (a Evolution converte a imagem em webp)
    const isSticker = type === "sticker" && !!mediaUrl;
    const isAudio = !isSticker && mime.startsWith("audio/");
    const isImage = !isSticker && (type === "image" || mime.startsWith("image/") || lowerFile.endsWith(".jpg") || lowerFile.endsWith(".jpeg") || lowerFile.endsWith(".png") || lowerFile.endsWith(".webp"));
    // Vídeo vai como vídeo (toca na conversa do cliente). No Unxet continua
    // com o tipo "document" e o tipo do arquivo video/*, como o recebido.
    const isVideo = !isAudio && !isImage && (mime.startsWith("video/") || lowerFile.endsWith(".mp4") || lowerFile.endsWith(".3gp"));
    const isDocument = !!mediaUrl && !isAudio && !isImage && !isSticker;
    let outboundType = "text";
    if (mediaUrl) {
      if (isSticker) outboundType = "sticker";
      else if (isAudio) outboundType = "audio";
      else if (isImage) outboundType = "image";
      else outboundType = "document";
    }
    /*
     * =========================================================
     * SEND MESSAGE
     * =========================================================
     */ let evolutionResponse = null;
    // ── ÁUDIO ─────────────────────────────────────────────────────────────
    // Rota dedicada: /message/sendWhatsAppAudio
    // Aceita URL pública diretamente — Baileys converte internamente.
    // Não é necessário converter para ogg como na Meta API.
    // Bucket privado: a Evolution recebe um link assinado e temporário do arquivo
    const providerMediaUrl = mediaUrl ? await toProviderMediaUrl(adminSupabase, mediaUrl) : null;
    // Nome do atendente na 1ª linha do texto/legenda (áudio e contato não têm onde)
    const sender = await loadAgentSender(adminSupabase, user.id, conversation.clinic_id);
    const outboundText = sender.sign ? signText(text ?? "", sender.name, {
      bold: true
    }) : text ?? "";
    // Resposta citando uma mensagem da conversa (menu da setinha no balão)
    const replyTarget = await loadReplyTarget(adminSupabase, conversation.id, body.replyToMessageId);
    const quotedFields = replyTarget ? {
      quoted: evolutionQuoted(replyTarget, remoteJid)
    } : {};
    if (sharedLocation) {
      console.log("[EVOLUTION_SEND_LOCATION]", JSON.stringify({
        number
      }));
      const resp = await fetch(`${baseUrl}/message/sendLocation/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          ...toEvolutionLocation(sharedLocation)
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_LOCATION_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send location",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    } else if (sharedContact) {
      console.log("[EVOLUTION_SEND_CONTACT]", JSON.stringify({
        number,
        contact: sharedContact
      }));
      const resp = await fetch(`${baseUrl}/message/sendContact/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          contact: [
            toEvolutionContact(sharedContact)
          ]
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_CONTACT_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send contact",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    } else if (isSticker) {
      console.log("[EVOLUTION_SEND_STICKER]", JSON.stringify({
        number,
        mediaUrl
      }));
      const resp = await fetch(`${baseUrl}/message/sendSticker/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          sticker: providerMediaUrl
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_STICKER_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send sticker",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    } else if (isAudio && mediaUrl) {
      console.log("[EVOLUTION_SEND_AUDIO]", JSON.stringify({
        number,
        mediaUrl
      }));
      const resp = await fetch(`${baseUrl}/message/sendWhatsAppAudio/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          audio: providerMediaUrl,
          encoding: true
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_AUDIO_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send audio",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    } else if (isImage && mediaUrl) {
      console.log("[EVOLUTION_SEND_IMAGE]", JSON.stringify({
        number,
        mediaUrl
      }));
      const resp = await fetch(`${baseUrl}/message/sendMedia/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          mediatype: "image",
          media: providerMediaUrl,
          caption: outboundText
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_IMAGE_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send image",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    } else if (isDocument && mediaUrl) {
      console.log("[EVOLUTION_SEND_DOCUMENT]", JSON.stringify({
        number,
        mediaUrl,
        fileName,
        isVideo
      }));
      const resp = await fetch(`${baseUrl}/message/sendMedia/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          mediatype: isVideo ? "video" : "document",
          media: providerMediaUrl,
          caption: outboundText,
          fileName: fileName ?? `file-${Date.now()}`,
          ...isVideo ? {
            mimetype: mime.startsWith("video/") ? mime : "video/mp4"
          } : {}
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_DOCUMENT_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send document",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    } else {
      console.log("[EVOLUTION_SEND_TEXT]", JSON.stringify({
        number,
        text
      }));
      const resp = await fetch(`${baseUrl}/message/sendText/${session}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey
        },
        body: JSON.stringify({
          number,
          ...quotedFields,
          text: outboundText
        })
      });
      evolutionResponse = await resp.json().catch(()=>null);
      if (!resp.ok) {
        console.error("[EVOLUTION_TEXT_ERROR]", evolutionResponse);
        return new Response(JSON.stringify({
          error: "Failed to send message",
          details: evolutionResponse
        }), {
          status: 500,
          headers: corsHeaders
        });
      }
    }
    /*
     * =========================================================
     * SAVE MESSAGE
     * =========================================================
     */ const providerMessageId = evolutionResponse?.key?.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    const messageRow = {
      conversation_id: conversation.id,
      direction: "outbound",
      type: outboundType,
      // ID da mensagem no WhatsApp (necessário para apagar e para status)
      meta_message_id: evolutionResponse?.key?.id ?? null,
      sender: session,
      receiver: number,
      text: sharedLocation ? sharedLocationText(sharedLocation) : sharedContact ? sharedContactText(sharedContact) : text ?? "",
      media_url: mediaUrl ?? null,
      media_mime_type: finalMimeType || null,
      filename: fileName ?? null,
      payload: evolutionResponse,
      sent_at: now,
      created_at: now,
      sender_user_id: user.id,
      sender_name: sender.name,
      ...replyColumns(replyTarget)
    };
    // A mensagem já saiu para o cliente: devolver erro aqui faria o atendente
    // reenviar e o cliente receber em dobro. Tenta gravar de novo e, se não
    // der, responde sucesso avisando que o histórico não foi salvo.
    let savedMessage = null;
    let messageError = null;
    for(let attempt = 1; attempt <= 2 && !savedMessage; attempt++){
      const result = await adminSupabase.from("messages").insert(messageRow).select("*").maybeSingle();
      savedMessage = result.data ?? null;
      messageError = result.error ?? null;
      if (messageError) {
        console.error("[SAVE_MESSAGE_ERROR]", {
          attempt,
          error: messageError
        });
      }
    }
    // Transcrição do áudio enviado (antes não era criada: ficava "carregando")
    if (outboundType === "audio" && savedMessage?.id) {
      const queued = await queueTranscription(adminSupabase, {
        messageId: savedMessage.id,
        storagePath: storagePathFromPublicUrl(mediaUrl)
      });
      runInBackground(queued?.done);
    }
    /*
     * =========================================================
     * UPDATE CONVERSATION
     * =========================================================
     */ const conversationUpdates = {
      updated_at: now,
      last_message_at: now,
      last_outbound_at: now,
      // respondido: zera a contagem do SLA de 1ª resposta
      first_unanswered_inbound_at: null
    };
    if (!conversation.first_outbound_at) {
      conversationUpdates.first_outbound_at = now;
    }
    await adminSupabase.from("conversations").update(conversationUpdates).eq("id", conversation.id);
    // Atualiza o phone do contato para o número resolvido,
    // evitando nova resolução nas próximas mensagens
    if (!groupJid && rawNumber !== number) {
      await adminSupabase.from("contacts").update({
        phone: number
      }).eq("id", contact.id);
      console.log("[CONTACT_PHONE_UPDATED]", {
        contactId: contact.id,
        oldPhone: rawNumber,
        newPhone: number
      });
    }
    /*
     * =========================================================
     * SUCCESS
     * =========================================================
     */ return new Response(JSON.stringify({
      success: true,
      providerMessageId,
      // a tela troca a mensagem "enviando" por esta sem depender do realtime
      message: savedMessage,
      persisted: !!savedMessage,
      response: evolutionResponse
    }), {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json"
      }
    });
  } catch (error) {
    console.error("[SEND_EVOLUTION_MESSAGE_ERROR]", error);
    return new Response(JSON.stringify({
      error: "Internal server error"
    }), {
      status: 500,
      headers: corsHeaders
    });
  }
});
