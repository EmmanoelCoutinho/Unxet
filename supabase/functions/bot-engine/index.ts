import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { timingSafeEqual } from "../_shared/security.ts";
import { clinicHasFeature } from "../_shared/plan.ts";
import { classifyUnmatchedInput } from "../_shared/botInput.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.3.0";
import { AI_TOOL_END, AI_TOOL_SAVE_NAME, AI_TOOL_TRANSFER, SUMMARY_SYSTEM_PROMPT, aiQuietMs, aiUsageNotification, buildChatTurns, buildContactContext, buildPreviousSummaryContext, buildSummaryInput, buildSystemPrompt, cleanSummary, guardAiReply, normalizeCustomerName, remainingQuietMs } from "../_shared/aiAssistant.ts";
import { runInBackground } from "../_shared/transcription.ts";
import { FUNNEL_PROMPT, FUNNEL_TOOLS, FUNNEL_TOOL_ADD, ensureOpenDeal } from "../_shared/funnel.ts";
import { sendPushToUsers } from "../_shared/push.ts";
import { distributeConversation } from "../_shared/distribution.ts";
import { AGENDA_TOOLS, AGENDA_TOOL_NAMES, DEFAULT_TIMEZONE, buildAgendaClock, buildAgendaMemory, buildAgendaPrompt, formatAgendaLog, loadAgendaCatalog, runAgendaTool } from "../_shared/agendaTools.ts";
import { buildCatalogList, buildProductActions, catalogPageOf, loadCatalogPage, loadProduct, parseCatalogChoice, photosLeft, productPhotoMime, sendProductPhotos } from "../_shared/catalog.ts";
import { normalizeSegment } from "../_shared/catalogSegments.ts";
import { catalogPrompt, catalogTools, CATALOG_TOOL_NAMES, createCatalogContext, runCatalogTool } from "../_shared/catalogTools.ts";
import { MEDIA_BUCKET } from "../_shared/media.ts";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const INTERNAL_BOT_SECRET = Deno.env.get("INTERNAL_BOT_SECRET") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
// Modelo da etapa de IA. Pode ser trocado por variável de ambiente sem deploy de código.
// Haiku: o mais barato, suficiente para conversa de atendimento com esforço baixo
const AI_MODEL = Deno.env.get("AI_MODEL") ?? "claude-haiku-5-5";
// Memória da IA: o atendimento inteiro, até o limite de respostas por
// atendimento (buildChatTurns corta). Este teto só protege a consulta.
const AI_HISTORY_FETCH_LIMIT = 600;
// Resumo dos atendimentos anteriores: mensagens novas que entram de cada vez
// (as mais recentes, se houver mais)
const AI_SUMMARY_MAX_MESSAGES = 200;
const AI_TRANSFER_TEXT = "Vou passar sua conversa para alguém da nossa equipe. Aguarde um momento, por favor.";
// Limite de respostas da IA no mesmo atendimento (clinic_ai_settings)
const AI_DEFAULT_MAX_REPLIES_PER_CONVERSATION = 20;
const AI_LIMIT_TEXT = "Estamos redirecionando você para um dos nossos atendentes, para poder te dar mais informações. Aguarde só um momento, por favor.";
// Rodadas de ferramenta da agenda numa mesma resposta (consultar, marcar...)
const AI_MAX_TOOL_ROUNDS = 6;
const CHANNEL_WHATSAPP = "whatsapp";
const STATUS_OPEN = "open";
const STATUS_PENDING = "pending";
const DIRECTION_INBOUND = "inbound";
const DIRECTION_OUTBOUND = "outbound";
const MESSAGE_TYPE_TEXT = "text";
const MESSAGE_TYPE_INTERACTIVE = "interactive";
const MESSAGE_TYPE_IMAGE = "image";
const SESSION_STATUS_ACTIVE = "active";
const SESSION_STATUS_COMPLETED = "completed";
const SESSION_STATUS_CANCELLED = "cancelled";
const SESSION_STATUS_EXPIRED = "expired";
const DEFAULT_SESSION_TIMEOUT_HOURS = 24;
// Silêncio que o bot espera antes de responder, para juntar mensagens seguidas
const BATCH_QUIET_MS = 4000;
// Mensagens do cliente com até esse intervalo contam como uma sequência
const BURST_WINDOW_MS = 15000;
const MAX_BATCH_MESSAGES = 20;
// Quanto a IA espera a transcrição dos áudios do cliente antes de responder
const AI_TRANSCRIPT_WAIT_MS = 20000;
const AI_TRANSCRIPT_POLL_MS = 1000;
// "Digitando..." no WhatsApp do cliente enquanto a IA prepara a resposta
const AI_TYPING_MS = 15000;
const UNRECOGNIZED_HANDOFF_TEXT = "Certo! Vou encaminhar sua mensagem para um de nossos atendentes. Aguarde um momento, por favor.";
/** Tarefa que não precisa atrasar a resposta ao cliente. */ function background(task) {
  runInBackground(Promise.resolve(task).catch((err)=>console.error("background task error:", err)));
}
/**
 * Mostra "digitando..." para o cliente (só Evolution). Não espera a Evolution
 * terminar: ela só responde depois do tempo do aviso.
 */ function showTyping(channelConnection, phone) {
  if (channelConnection?.provider !== "evolution") return;
  const apiUrl = String(channelConnection.evolution_api_url ?? "").trim().replace(/\/$/, "");
  const apiKey = String(channelConnection.evolution_api_key ?? "").trim();
  const instanceName = String(channelConnection.session_name ?? "").trim();
  const number = String(phone ?? "").replace(/\D/g, "");
  if (!apiUrl || !apiKey || !instanceName || !number) return;
  background(fetch(`${apiUrl}/chat/sendPresence/${encodeURIComponent(instanceName)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: apiKey
    },
    body: JSON.stringify({
      number,
      presence: "composing",
      delay: AI_TYPING_MS
    }),
    signal: AbortSignal.timeout(3000)
  }).then((resp)=>{
    if (!resp.ok) console.warn("showTyping: Evolution respondeu", resp.status);
  }).catch((err)=>{
    // Sem resposta em 3 s é o esperado (a Evolution segura até o fim do aviso)
    if (err?.name !== "TimeoutError") console.warn("showTyping error:", err?.message ?? err);
  }));
}
function logStep(step, meta) {
  console.log(`[bot-engine] ${step}`, meta ? JSON.stringify(meta, null, 2) : "");
}
async function handleRequest(req) {
  try {
    if (req.method !== "POST") {
      return json(405, {
        error: "Method not allowed"
      });
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return json(500, {
        error: "Missing Supabase env"
      });
    }
    const providedSecret = req.headers.get("x-internal-secret") ?? "";
    if (!INTERNAL_BOT_SECRET || !timingSafeEqual(providedSecret, INTERNAL_BOT_SECRET)) {
      return json(401, {
        error: "Unauthorized"
      });
    }
    const body = await req.json();
    if (!body?.clinicId || !body?.channelConnectionId || !body?.conversationId || !body?.messageId) {
      return json(400, {
        error: "Missing required payload fields"
      });
    }
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    // Consultas que não dependem umas das outras vão juntas: cada ida ao banco
    // uma de cada vez atrasava a resposta do bot
    const [inboundMessage, conversation, channelConnection, hasBots, binding] = await Promise.all([
      getMessageById(supabase, body.messageId, body.conversationId),
      getConversation(supabase, body.clinicId, body.conversationId),
      getChannelConnection(supabase, body.clinicId, body.channelConnectionId),
      clinicHasFeature(supabase, body.clinicId, "bots"),
      getActiveBinding(supabase, body.clinicId, body.channelConnectionId)
    ]);
    if (!inboundMessage) {
      return json(404, {
        error: "Inbound message not found"
      });
    }
    if (inboundMessage.direction !== DIRECTION_INBOUND) {
      return json(400, {
        error: "messageId is not inbound"
      });
    }
    if (!conversation) {
      return json(404, {
        error: "Conversation not found"
      });
    }
    if (conversation.channel !== CHANNEL_WHATSAPP) {
      return json(200, {
        ok: true,
        skipped: "channel_not_supported"
      });
    }
    if (conversation.channel_connection_id && conversation.channel_connection_id !== body.channelConnectionId) {
      return json(400, {
        error: "channelConnectionId does not match conversation"
      });
    }
    const [contact, bot, prefetchedSession, inboundCount] = await Promise.all([
      getContact(supabase, conversation.contact_id),
      binding ? getBot(supabase, body.clinicId, binding.bot_id) : null,
      binding ? getActiveSession(supabase, body.conversationId, binding.bot_id, body.channelConnectionId) : null,
      getInboundCount(supabase, body.conversationId, inboundMessage.created_at)
    ]);
    if (!contact?.phone) {
      return json(400, {
        error: "Contact phone not found"
      });
    }
    if (!channelConnection) {
      return json(404, {
        error: "Channel connection not found"
      });
    }
    // Plano sem bots (ex.: rebaixado): o bot antigo para de responder
    if (!hasBots) {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "plan_without_bots"
      });
    }
    if (!binding) {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "no_active_binding"
      });
    }
    if (!bot) {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "bot_not_found"
      });
    }
    if (bot.status !== "active") {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "bot_not_active"
      });
    }
    const isInteractiveMessage = body.messageType === MESSAGE_TYPE_INTERACTIVE;
    const selectionCandidates = [
      body.interactive?.selectedId,
      body.interactive?.selectedTitle,
      body.text,
      inboundMessage.text
    ].map((value)=>String(value ?? "").trim()).filter(Boolean);
    const selectedOptionValue = String(body.interactive?.selectedId ?? body.interactive?.selectedTitle ?? body.text ?? inboundMessage.text ?? "").trim();
    // Falha na contagem (null) não pode ser lida como "primeira mensagem"
    const isFirstInbound = inboundCount !== null && inboundCount <= 1;
    const reopenedFromClosed = body.reopenedFromClosed === true;
    let activeSession = prefetchedSession;
    if (activeSession && isSessionExpired(activeSession, bot)) {
      await insertBotEvent(supabase, {
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        botId: bot.id,
        conversationBotSessionId: activeSession.id,
        nodeId: activeSession.current_node_id,
        eventType: "session_completed",
        payload: {
          reason: "timeout"
        }
      });
      await finishSession({
        supabase,
        sessionId: activeSession.id,
        status: SESSION_STATUS_EXPIRED,
        endedReason: "timeout"
      });
      await insertConversationEvent(supabase, body.conversationId, "bot_session_ended", {
        bot_id: bot.id,
        conversation_bot_session_id: activeSession.id,
        reason: "timeout"
      });
      activeSession = null;
    }
    // Um atendente assumiu a conversa: o bot sai de cena em vez de responder
    // "opção inválida" para o que o cliente escreve ao humano.
    if (conversation.status === STATUS_OPEN) {
      if (activeSession) {
        await insertBotEvent(supabase, {
          clinicId: body.clinicId,
          conversationId: body.conversationId,
          botId: bot.id,
          conversationBotSessionId: activeSession.id,
          nodeId: activeSession.current_node_id,
          eventType: "session_cancelled",
          payload: {
            reason: "human_reply"
          }
        });
        await finishSession({
          supabase,
          sessionId: activeSession.id,
          status: SESSION_STATUS_CANCELLED,
          endedReason: "human_reply"
        });
      }
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "human_attending"
      });
    }
    // Só reinicia a sessão antiga, de antes de a conversa ser encerrada. Uma
    // sessão que começou depois desta mensagem foi aberta agora há pouco por
    // outra mensagem do mesmo lote: derrubá-la mandava boas-vindas em dobro.
    const shouldResetSessionOnReopen = reopenedFromClosed && activeSession && !isInteractiveMessage && startedBefore(activeSession, inboundMessage);
    if (shouldResetSessionOnReopen) {
      logStep("resetting_session_on_reopen", {
        conversationId: body.conversationId,
        previousSessionId: activeSession.id,
        reopenedFromClosed
      });
      await insertBotEvent(supabase, {
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        botId: bot.id,
        conversationBotSessionId: activeSession.id,
        nodeId: activeSession.current_node_id,
        eventType: "session_cancelled",
        payload: {
          reason: "manual_stop",
          cause: "conversation_reopened",
          previous_session_id: activeSession.id
        }
      });
      await endActiveSessionsForConversation({
        supabase,
        conversationId: body.conversationId,
        botId: bot.id,
        channelConnectionId: body.channelConnectionId,
        status: SESSION_STATUS_CANCELLED,
        endedReason: "manual_stop"
      });
      activeSession = null;
    }
    const shouldStart = !activeSession && binding.trigger_type === "first_inbound" && (isFirstInbound || reopenedFromClosed);
    logStep("flow_context", {
      inboundCount,
      isFirstInbound,
      reopenedFromClosed,
      isInteractiveMessage,
      hasActiveSession: !!activeSession,
      shouldStart,
      messageType: body.messageType
    });
    if (shouldStart) {
      const rootNode = await getRootNode(supabase, body.clinicId, bot.id);
      if (!rootNode) {
        await revealConversation(supabase, body.conversationId);
        return json(200, {
          ok: true,
          skipped: "root_node_not_found"
        });
      }
      activeSession = await createSession({
        supabase,
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        botId: bot.id,
        channelConnectionId: body.channelConnectionId,
        currentNodeId: rootNode.id
      });
      // Outra mensagem do mesmo lote abriu a sessão primeiro: ela já manda as
      // boas-vindas e o menu. Esta não manda nada (antes dava erro 500).
      if (!activeSession) {
        logStep("session_start_skipped", {
          conversationId: body.conversationId,
          messageId: inboundMessage.id,
          reason: "session_already_active"
        });
        return json(200, {
          ok: true,
          skipped: "session_already_active"
        });
      }
      await hideConversationWhileBotAnswers(supabase, body.conversationId);
      await insertBotEvent(supabase, {
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        botId: bot.id,
        conversationBotSessionId: activeSession.id,
        nodeId: rootNode.id,
        eventType: "session_started",
        payload: {
          trigger_type: binding.trigger_type,
          reopened_from_closed: reopenedFromClosed
        }
      });
      if (bot.start_message?.trim()) {
        await sendBotText({
          supabase,
          clinicId: body.clinicId,
          channelConnectionId: body.channelConnectionId,
          conversationId: body.conversationId,
          channelConnection,
          bot,
          text: bot.start_message.trim(),
          session: activeSession,
          nodeContext: {
            nodeId: rootNode.id,
            nodeKey: rootNode.node_key,
            nodeType: "start_message"
          }
        });
      }
      await executeNode({
        supabase,
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        channelConnectionId: body.channelConnectionId,
        bot,
        contact,
        channelConnection,
        session: activeSession,
        node: rootNode,
        // IA sem mensagem de abertura responde já à primeira mensagem do cliente
        aiInboundAt: inboundMessage.created_at,
        // Boas-vindas do bot já saíram: a etapa de IA só espera a resposta
        greeted: Boolean(bot.start_message?.trim())
      });
      return json(200, {
        ok: true,
        action: "session_started"
      });
    }
    // Cliente mandou várias mensagens de uma vez no começo da conversa: a
    // primeira pode estar abrindo a sessão agora mesmo. Espera um pouco antes
    // de concluir que não há bot.
    const mayBeStartingSession = inboundCount !== null && inboundCount <= 5;
    if (!activeSession && !isInteractiveMessage && mayBeStartingSession && await hasRecentInbound(supabase, body.conversationId, inboundMessage)) {
      await sleep(3000);
      activeSession = await getActiveSession(supabase, body.conversationId, bot.id, body.channelConnectionId);
    }
    if (!activeSession) {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "no_active_session"
      });
    }
    const [currentNode] = await Promise.all([
      activeSession.current_node_id ? getNodeById(supabase, body.clinicId, activeSession.current_node_id) : null,
      touchSession(supabase, activeSession.id)
    ]);
    if (!currentNode) {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "session_current_node_not_found"
      });
    }
    if (currentNode.node_type === "ai") {
      // Mensagem escrita antes das boas-vindas chegarem (ex.: "Oi" logo depois
      // da primeira): as boas-vindas já respondem a ela. Sem isto a IA se
      // apresentava de novo, e o cliente recebia três boas-vindas seguidas.
      const openingGreets = Boolean(bot.start_message?.trim() || currentNode.message?.trim());
      if (!isInteractiveMessage && openingGreets) {
        const firstBotMessage = await getFirstBotMessageBefore(supabase, body.conversationId, activeSession, inboundMessage.created_at);
        if (firstBotMessage === null) {
          logStep("inbound_skipped", {
            conversationId: body.conversationId,
            messageId: inboundMessage.id,
            reason: "sent_before_greeting"
          });
          return json(200, {
            ok: true,
            skipped: "sent_before_greeting"
          });
        }
      }
      // Clique em botão responde na hora; texto espera o cliente terminar de escrever
      const turn = isInteractiveMessage ? await claimInboundForSession(supabase, activeSession.id, inboundMessage.created_at) : await waitForCustomerPause({
        supabase,
        conversationId: body.conversationId,
        session: activeSession,
        inboundMessage
      });
      if (turn.skipped) {
        return json(200, {
          ok: true,
          skipped: turn.skipped
        });
      }
      await runAiReply({
        supabase,
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        channelConnectionId: body.channelConnectionId,
        bot,
        contact,
        channelConnection,
        session: activeSession,
        node: currentNode,
        claimedAt: inboundMessage.created_at
      });
      return json(200, {
        ok: true,
        action: "ai_reply"
      });
    }
    if (currentNode.node_type !== "menu" && currentNode.node_type !== "catalog") {
      await revealConversation(supabase, body.conversationId);
      return json(200, {
        ok: true,
        skipped: "current_node_not_menu"
      });
    }
    // Mensagens do cliente que o bot vai responder agora. Clique em lista/botão
    // é resposta explícita: segue na hora. Texto e mídia esperam alguns
    // segundos para juntar as mensagens seguidas numa resposta só.
    let pendingInputs = [
      {
        type: inboundMessage.type ?? body.messageType,
        text: inboundMessage.text,
        candidates: selectionCandidates
      }
    ];
    if (isInteractiveMessage) {
      // Marca como respondida para não voltar a contar no próximo menu
      await claimInboundForSession(supabase, activeSession.id, inboundMessage.created_at);
    } else {
      const batch = await collectCustomerBatch({
        supabase,
        conversationId: body.conversationId,
        session: activeSession,
        inboundMessage
      });
      if (batch.skipped) {
        logStep("inbound_skipped", {
          conversationId: body.conversationId,
          messageId: inboundMessage.id,
          reason: batch.skipped
        });
        return json(200, {
          ok: true,
          skipped: batch.skipped
        });
      }
      pendingInputs = batch.messages.map((msg)=>({
          type: msg.type,
          text: msg.text,
          candidates: msg.id === inboundMessage.id ? selectionCandidates : [
            String(msg.text ?? "").trim()
          ].filter(Boolean)
        }));
    }
    const isCatalog = currentNode.node_type === "catalog";
    if (isCatalog) {
      let choice = null;
      for (const input of [
        ...pendingInputs
      ].reverse()){
        choice = parseCatalogChoice(input.candidates, activeSession.catalog_state);
        if (choice) break;
      }
      if (choice) {
        await processCatalogChoice({
          supabase,
          clinicId: body.clinicId,
          conversationId: body.conversationId,
          channelConnectionId: body.channelConnectionId,
          bot,
          contact,
          channelConnection,
          session: activeSession,
          node: currentNode,
          claimedAt: inboundMessage.created_at
        }, choice);
        return json(200, {
          ok: true,
          action: "catalog_choice",
          choice: choice.type
        });
      }
    }
    const options = isCatalog ? [] : await getOptionsByNodeId(supabase, currentNode.id);
    // A mensagem mais recente que bater com uma opção é a escolha do cliente
    let selectedOption = null;
    let selectedRawInput = selectedOptionValue;
    for (const input of [
      ...pendingInputs
    ].reverse()){
      const match = findOptionForCandidates(options, input.candidates);
      if (match) {
        selectedOption = match;
        selectedRawInput = input.candidates[0] ?? selectedOptionValue;
        break;
      }
    }
    if (!selectedOption) {
      const rawInput = pendingInputs.map((input)=>String(input.text ?? "").trim() || `[${input.type ?? "mensagem"}]`).join(" | ");
      const unmatchedKind = classifyUnmatchedInput(pendingInputs);
      // Áudio, foto, documento ou uma frase de verdade: quem resolve é uma
      // pessoa. Responder "Não entendi" aqui só irrita o cliente.
      if (unmatchedKind !== "invalid" && bot.human_handoff_enabled !== false) {
        await handoffUnrecognizedInput({
          supabase,
          clinicId: body.clinicId,
          conversationId: body.conversationId,
          channelConnectionId: body.channelConnectionId,
          bot,
          channelConnection,
          session: activeSession,
          node: currentNode,
          reason: unmatchedKind,
          rawInput
        });
        return json(200, {
          ok: true,
          action: "handoff_unrecognized_input",
          reason: unmatchedKind
        });
      }
      await handleInvalidOption({
        supabase,
        clinicId: body.clinicId,
        conversationId: body.conversationId,
        channelConnectionId: body.channelConnectionId,
        bot,
        channelConnection,
        session: activeSession,
        node: currentNode,
        rawInput
      });
      return json(200, {
        ok: true,
        action: "invalid_option"
      });
    }
    await insertBotEvent(supabase, {
      clinicId: body.clinicId,
      conversationId: body.conversationId,
      botId: bot.id,
      conversationBotSessionId: activeSession.id,
      nodeId: currentNode.id,
      optionId: selectedOption.id,
      eventType: "option_selected",
      payload: {
        option_value: selectedOption.option_value,
        option_label: selectedOption.label,
        raw_input: selectedRawInput,
        interactive: body.interactive ?? null
      }
    });
    await processSelectedOption({
      supabase,
      clinicId: body.clinicId,
      conversationId: body.conversationId,
      channelConnectionId: body.channelConnectionId,
      bot,
      contact,
      channelConnection,
      session: activeSession,
      currentNode,
      option: selectedOption
    });
    return json(200, {
      ok: true,
      action: "option_processed"
    });
  } catch (err) {
    console.error("bot-engine unexpected error:", err);
    return json(500, {
      error: "Internal error"
    });
  }
}
// Setor com rodízio: depois que o bot termina (passou para uma pessoa,
// transferiu de setor ou encerrou a sessão), a conversa vai para o atendente
// da vez. Dentro do fluxo não adianta chamar: a sessão do bot ainda está
// ativa até o fim do processamento, e distribute_conversation espera ela
// acabar. Chamada sem efeito quando a conversa não espera o rodízio.
serve(async (req)=>{
  const payload = await req.clone().json().catch(()=>null);
  const response = await handleRequest(req);
  if (response.status === 200 && payload?.conversationId && SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    await distributeConversation(supabase, String(payload.conversationId));
  }
  return response;
});
function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json"
    }
  });
}
function normalizeOptionValue(value) {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}
function findOptionForCandidates(options, candidates) {
  return options.find((opt)=>{
    const optionValueNormalized = normalizeOptionValue(opt.option_value);
    const labelNormalized = normalizeOptionValue(opt.label);
    return candidates.some((candidate)=>{
      const normalizedCandidate = normalizeOptionValue(candidate);
      return normalizedCandidate === optionValueNormalized || normalizedCandidate === labelNormalized;
    });
  }) ?? null;
}
/** A sessão começou antes de a mensagem chegar? (data inválida: trata como antiga) */ function startedBefore(session, message) {
  const started = new Date(session?.started_at).getTime();
  const arrived = new Date(message?.created_at).getTime();
  if (!Number.isFinite(started) || !Number.isFinite(arrived)) return true;
  return started < arrived;
}
function sleep(ms) {
  return new Promise((resolve)=>setTimeout(resolve, ms));
}
// ---------------------------------------------------------------------------
// Mensagens seguidas do cliente
// ---------------------------------------------------------------------------
async function hasRecentInbound(supabase, conversationId, inboundMessage) {
  const createdAt = new Date(inboundMessage.created_at).getTime();
  if (!Number.isFinite(createdAt)) return false;
  const { data, error } = await supabase.from("messages").select("id").eq("conversation_id", conversationId).eq("direction", DIRECTION_INBOUND).neq("id", inboundMessage.id).lte("created_at", inboundMessage.created_at).gte("created_at", new Date(createdAt - BURST_WINDOW_MS).toISOString()).limit(1);
  if (error) {
    console.error("hasRecentInbound error:", error);
    return false;
  }
  return (data?.length ?? 0) > 0;
}
/**
 * Primeira mensagem do bot nesta sessão antes de `messageAt`: { created_at },
 * null se o bot ainda não tinha falado, undefined se a consulta falhou.
 */ async function getFirstBotMessageBefore(supabase, conversationId, session, messageAt) {
  const { data, error } = await supabase.from("messages").select("created_at").eq("conversation_id", conversationId).eq("direction", DIRECTION_OUTBOUND).gte("created_at", session.started_at).lt("created_at", messageAt).order("created_at", {
    ascending: true
  }).limit(1).maybeSingle();
  if (error) {
    console.error("getFirstBotMessageBefore error:", error);
    return undefined;
  }
  return data ?? null;
}
/**
 * Junta as mensagens do cliente que o bot ainda não respondeu nesta sessão.
 *
 * - Mensagem escrita antes de o menu sair não é resposta ao menu: ignora.
 * - Espera BATCH_QUIET_MS; se chegou mensagem mais nova, ela responde por todas.
 * - A trava (last_handled_inbound_at) impede duas execuções de responderem
 *   às mesmas mensagens.
 *
 * Retorna { messages } com as mensagens a responder, ou { skipped: motivo }.
 */ async function collectCustomerBatch(params) {
  const { supabase, conversationId, session, inboundMessage } = params;
  const current = [
    {
      id: inboundMessage.id,
      type: inboundMessage.type,
      text: inboundMessage.text,
      created_at: inboundMessage.created_at
    }
  ];
  const messageAt = inboundMessage.created_at;
  // 1. O bot já tinha falado nesta sessão quando o cliente escreveu?
  const firstBotMessage = await getFirstBotMessageBefore(supabase, conversationId, session, messageAt);
  if (firstBotMessage === undefined) {
    return {
      messages: current
    };
  }
  if (!firstBotMessage) {
    return {
      skipped: "sent_before_menu"
    };
  }
  // 2. Espera o cliente terminar de escrever
  await sleep(BATCH_QUIET_MS);
  const { data: newer, error: newerErr } = await supabase.from("messages").select("id").eq("conversation_id", conversationId).eq("direction", DIRECTION_INBOUND).gt("created_at", messageAt).limit(1);
  if (newerErr) {
    console.error("collectCustomerBatch newer message error:", newerErr);
  } else if ((newer?.length ?? 0) > 0) {
    return {
      skipped: "newer_message_pending"
    };
  }
  // 3. Trava
  const claim = await claimInboundForSession(supabase, session.id, messageAt);
  if (claim.skipped) {
    return {
      skipped: claim.skipped
    };
  }
  // 4. Mensagens ainda não respondidas, da mais antiga para a mais nova
  let query = supabase.from("messages").select("id, type, text, created_at").eq("conversation_id", conversationId).eq("direction", DIRECTION_INBOUND).gt("created_at", firstBotMessage.created_at).lte("created_at", messageAt);
  if (claim.previous) {
    query = query.gt("created_at", claim.previous);
  }
  const { data: rows, error: rowsErr } = await query.order("created_at", {
    ascending: true
  }).limit(MAX_BATCH_MESSAGES);
  if (rowsErr) {
    console.error("collectCustomerBatch batch error:", rowsErr);
    return {
      messages: current
    };
  }
  const messages = rows?.length ? rows : current;
  if (!messages.some((msg)=>msg.id === inboundMessage.id)) {
    messages.push(current[0]);
  }
  return {
    messages
  };
}
/**
 * Marca a mensagem como respondida (compare-and-swap em
 * last_handled_inbound_at). Retorna a marca anterior em { previous }, ou
 * { skipped } se outra execução já cuidou de uma mensagem igual ou mais nova.
 * Sem a coluna (migration não aplicada), segue sem trava.
 */ async function claimInboundForSession(supabase, sessionId, messageAt) {
  const messageTime = new Date(messageAt).getTime();
  for(let attempt = 0; attempt < 3; attempt++){
    const { data: row, error } = await supabase.from("conversation_bot_sessions").select("status, last_handled_inbound_at").eq("id", sessionId).maybeSingle();
    if (error) {
      console.warn("claimInboundForSession: seguindo sem trava", error.message);
      return {
        previous: null
      };
    }
    if (!row || row.status !== SESSION_STATUS_ACTIVE) {
      return {
        skipped: "session_not_active"
      };
    }
    const previous = row.last_handled_inbound_at ?? null;
    if (previous && new Date(previous).getTime() >= messageTime) {
      return {
        skipped: "already_handled"
      };
    }
    let update = supabase.from("conversation_bot_sessions").update({
      last_handled_inbound_at: messageAt
    }).eq("id", sessionId).eq("status", SESSION_STATUS_ACTIVE);
    update = previous ? update.eq("last_handled_inbound_at", previous) : update.is("last_handled_inbound_at", null);
    const { data: updated, error: updateErr } = await update.select("id");
    if (updateErr) {
      console.warn("claimInboundForSession: seguindo sem trava", updateErr.message);
      return {
        previous
      };
    }
    if ((updated?.length ?? 0) > 0) {
      return {
        previous
      };
    }
  }
  return {
    skipped: "claim_contention"
  };
}
function isSessionExpired(session, bot) {
  const configured = Number(bot.session_timeout_hours);
  const hours = Number.isFinite(configured) && configured >= 1 ? Math.min(configured, DEFAULT_SESSION_TIMEOUT_HOURS) : DEFAULT_SESSION_TIMEOUT_HOURS;
  const lastInteraction = new Date(session.last_interaction_at).getTime();
  if (!Number.isFinite(lastInteraction)) return false;
  return Date.now() - lastInteraction >= hours * 60 * 60 * 1000;
}
function truncateText(value, max) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (text.length <= max) return text;
  return text.slice(0, max);
}
async function getMessageById(supabase, messageId, conversationId) {
  const { data, error } = await supabase.from("messages").select("id, conversation_id, direction, type, text, sent_at, created_at, is_automated, payload").eq("id", messageId).eq("conversation_id", conversationId).maybeSingle();
  if (error) {
    console.error("getMessageById error:", error);
    return null;
  }
  return data ?? null;
}
/**
 * Mensagens do cliente até esta (inclusive). Contar as que chegaram depois
 * fazia duas mensagens gravadas juntas (webhook atrasado) não abrirem a
 * sessão: nenhuma se via como a primeira e o cliente ficava sem resposta.
 */ async function getInboundCount(supabase, conversationId, upToCreatedAt) {
  let query = supabase.from("messages").select("*", {
    count: "exact",
    head: true
  }).eq("conversation_id", conversationId).eq("direction", DIRECTION_INBOUND);
  if (upToCreatedAt) query = query.lte("created_at", upToCreatedAt);
  const { count, error } = await query;
  if (error) {
    console.error("getInboundCount error:", error);
    return null;
  }
  return count ?? 0;
}
async function getConversation(supabase, clinicId, conversationId) {
  const { data, error } = await supabase.from("conversations").select("id, clinic_id, contact_id, channel, status, department_id, whatsapp_number_id, channel_connection_id, closed_at").eq("id", conversationId).eq("clinic_id", clinicId).maybeSingle();
  if (error) {
    console.error("getConversation error:", error);
    return null;
  }
  return data ?? null;
}
async function getContact(supabase, contactId) {
  let { data, error } = await supabase.from("contacts").select("id, phone, name, name_confirmed_at, ai_name, ai_summary, ai_summary_until").eq("id", contactId).maybeSingle();
  // Sem as colunas (migration não aplicada): segue sem a memória da IA
  if (error?.code === "42703") {
    ({ data, error } = await supabase.from("contacts").select("id, phone, name").eq("id", contactId).maybeSingle());
  }
  if (error) {
    console.error("getContact error:", error);
    return null;
  }
  return data ?? null;
}
async function getChannelConnection(supabase, clinicId, channelConnectionId) {
  const { data, error } = await supabase.from("channel_connections").select("id, clinic_id, provider, channel, meta_phone_number_id, access_token, session_name, evolution_api_url, evolution_api_key").eq("id", channelConnectionId).eq("clinic_id", clinicId).maybeSingle();
  if (error) {
    console.error("getChannelConnection error:", error);
    return null;
  }
  return data ?? null;
}
async function getActiveBinding(supabase, clinicId, channelConnectionId) {
  const { data, error } = await supabase.from("bot_channel_bindings").select("id, clinic_id, bot_id, channel_connection_id, enabled, trigger_type").eq("clinic_id", clinicId).eq("channel_connection_id", channelConnectionId).eq("enabled", true).maybeSingle();
  if (error) {
    console.error("getActiveBinding error:", error);
    return null;
  }
  return data;
}
async function getBot(supabase, clinicId, botId) {
  const { data, error } = await supabase.from("bots").select("id, clinic_id, name, status, published, invalid_option_message, start_message, timeout_message, session_timeout_hours, human_handoff_enabled, max_invalid_attempts").eq("id", botId).eq("clinic_id", clinicId).eq("is_deleted", false).maybeSingle();
  if (error) {
    console.error("getBot error:", error);
    return null;
  }
  return data ?? null;
}
async function getRootNode(supabase, clinicId, botId) {
  const { data, error } = await supabase.from("bot_nodes").select("id, bot_id, clinic_id, node_key, title, message, node_type, sort_order, ai_instructions, ai_handoff_department_id, ai_agenda_enabled, ai_funnel_enabled, ai_catalog_enabled").eq("clinic_id", clinicId).eq("bot_id", botId).eq("node_key", "root").maybeSingle();
  if (error) {
    console.error("getRootNode error:", error);
    return null;
  }
  return data ?? null;
}
async function getNodeById(supabase, clinicId, nodeId) {
  const { data, error } = await supabase.from("bot_nodes").select("id, bot_id, clinic_id, node_key, title, message, node_type, sort_order, ai_instructions, ai_handoff_department_id, ai_agenda_enabled, ai_funnel_enabled, ai_catalog_enabled").eq("clinic_id", clinicId).eq("id", nodeId).maybeSingle();
  if (error) {
    console.error("getNodeById error:", error);
    return null;
  }
  return data ?? null;
}
async function getOptionsByNodeId(supabase, nodeId) {
  const { data, error } = await supabase.from("bot_options").select("id, bot_node_id, clinic_id, option_value, label, action_type, next_node_id, target_department_id, tag_id, message_to_send, end_session, sort_order").eq("bot_node_id", nodeId).order("sort_order", {
    ascending: true
  });
  if (error) {
    console.error("getOptionsByNodeId error:", error);
    return [];
  }
  return data ?? [];
}
async function getActiveSession(supabase, conversationId, botId, channelConnectionId) {
  const { data, error } = await supabase.from("conversation_bot_sessions").select("id, clinic_id, conversation_id, bot_id, channel_connection_id, current_node_id, status, invalid_attempts_count, started_at, last_interaction_at, completed_at, ended_reason, catalog_state").eq("conversation_id", conversationId).eq("bot_id", botId).eq("channel_connection_id", channelConnectionId).eq("status", SESSION_STATUS_ACTIVE).order("started_at", {
    ascending: false
  }).limit(1).maybeSingle();
  if (error) {
    console.error("getActiveSession error:", error);
    return null;
  }
  return data ?? null;
}
async function createSession(params) {
  const now = new Date().toISOString();
  const { data, error } = await params.supabase.from("conversation_bot_sessions").insert({
    clinic_id: params.clinicId,
    conversation_id: params.conversationId,
    bot_id: params.botId,
    channel_connection_id: params.channelConnectionId,
    current_node_id: params.currentNodeId,
    status: SESSION_STATUS_ACTIVE,
    invalid_attempts_count: 0,
    started_at: now,
    last_interaction_at: now,
    updated_at: now
  }).select("id, clinic_id, conversation_id, bot_id, channel_connection_id, current_node_id, status, invalid_attempts_count, started_at, last_interaction_at, completed_at, ended_reason, catalog_state").maybeSingle();
  // Já existe sessão ativa na conversa (ux_conversation_bot_sessions_one_active_per_conversation):
  // outra execução chegou primeiro. Null em vez de erro.
  if (error?.code === "23505") {
    return null;
  }
  if (error || !data) {
    throw new Error(`createSession failed: ${error?.message ?? "unknown"}`);
  }
  return data;
}
async function updateSessionNode(supabase, sessionId, nodeId) {
  const now = new Date().toISOString();
  const { error } = await supabase.from("conversation_bot_sessions").update({
    current_node_id: nodeId,
    last_interaction_at: now,
    updated_at: now
  }).eq("id", sessionId);
  if (error) {
    console.error("updateSessionNode error:", error);
  }
}
async function touchSession(supabase, sessionId) {
  const now = new Date().toISOString();
  const { error } = await supabase.from("conversation_bot_sessions").update({
    last_interaction_at: now,
    updated_at: now
  }).eq("id", sessionId);
  if (error) {
    console.error("touchSession error:", error);
  }
}
async function incrementInvalidAttempts(supabase, session) {
  const nextCount = (session.invalid_attempts_count ?? 0) + 1;
  const now = new Date().toISOString();
  const { error } = await supabase.from("conversation_bot_sessions").update({
    invalid_attempts_count: nextCount,
    last_interaction_at: now,
    updated_at: now
  }).eq("id", session.id);
  if (error) {
    console.error("incrementInvalidAttempts error:", error);
  }
  return nextCount;
}
async function resetInvalidAttempts(supabase, sessionId) {
  const now = new Date().toISOString();
  const { error } = await supabase.from("conversation_bot_sessions").update({
    invalid_attempts_count: 0,
    last_interaction_at: now,
    updated_at: now
  }).eq("id", sessionId);
  if (error) {
    console.error("resetInvalidAttempts error:", error);
  }
}
async function finishSession(params) {
  const now = new Date().toISOString();
  const { error } = await params.supabase.from("conversation_bot_sessions").update({
    status: params.status ?? SESSION_STATUS_COMPLETED,
    completed_at: now,
    ended_reason: params.endedReason ?? null,
    current_node_id: null,
    last_interaction_at: now,
    updated_at: now
  }).eq("id", params.sessionId);
  if (error) {
    console.error("finishSession error:", error);
  }
}
async function endActiveSessionsForConversation(params) {
  const now = new Date().toISOString();
  const { error } = await params.supabase.from("conversation_bot_sessions").update({
    status: params.status,
    completed_at: now,
    ended_reason: params.endedReason,
    current_node_id: null,
    last_interaction_at: now,
    updated_at: now
  }).eq("conversation_id", params.conversationId).eq("bot_id", params.botId).eq("channel_connection_id", params.channelConnectionId).eq("status", SESSION_STATUS_ACTIVE);
  if (error) {
    console.error("endActiveSessionsForConversation error:", error);
  }
}
async function insertBotEvent(supabase, params) {
  const { error } = await supabase.from("conversation_bot_events").insert({
    clinic_id: params.clinicId,
    conversation_bot_session_id: params.conversationBotSessionId,
    conversation_id: params.conversationId,
    bot_id: params.botId,
    node_id: params.nodeId ?? null,
    option_id: params.optionId ?? null,
    event_type: params.eventType,
    payload: params.payload ?? {}
  });
  if (error) {
    console.error("insertBotEvent error:", error);
  }
}
function buildMenuText(node, options) {
  const parts = [];
  if (node.message?.trim()) {
    parts.push(node.message.trim());
  }
  if (options.length > 0) {
    parts.push(options.map((opt)=>`${opt.option_value} - ${opt.label}`).join("\n"));
  }
  return parts.join("\n\n").trim();
}
function buildInteractiveMenuPayload(node, options) {
  const validOptions = options.filter((opt)=>truncateText(opt.option_value, 200) && truncateText(opt.label, 24));
  if (!validOptions.length) return null;
  const bodyText = truncateText(node.message, 1024) || "Escolha uma opção:";
  const headerText = truncateText(node.title, 60);
  return {
    type: "list",
    bodyText,
    ...headerText ? {
      headerText
    } : {},
    buttonText: "Ver opções",
    sections: [
      {
        title: truncateText(node.title, 24) || "Opções",
        rows: validOptions.slice(0, 10).map((opt)=>({
            id: truncateText(opt.option_value, 200),
            title: truncateText(opt.label, 24)
          }))
      }
    ]
  };
}
// ---------------------------------------------------------------------------
// Etapa de IA
// ---------------------------------------------------------------------------
/**
 * Espera o cliente terminar de escrever antes de a IA responder. Se chegou
 * mensagem mais nova, a execução dela responde por todas.
 */ async function waitForCustomerPause(params) {
  const { supabase, conversationId, session, inboundMessage } = params;
  // Desconta o tempo que a mensagem levou para chegar até aqui
  const waitMs = remainingQuietMs(aiQuietMs(inboundMessage), inboundMessage.created_at);
  if (waitMs > 0) await sleep(waitMs);
  const { data: newer, error } = await supabase.from("messages").select("id").eq("conversation_id", conversationId).eq("direction", DIRECTION_INBOUND).gt("created_at", inboundMessage.created_at).limit(1);
  if (error) {
    console.error("waitForCustomerPause newer message error:", error);
  } else if ((newer?.length ?? 0) > 0) {
    return {
      skipped: "newer_message_pending"
    };
  }
  return claimInboundForSession(supabase, session.id, inboundMessage.created_at);
}
/** Respostas que a IA já deu neste atendimento (sessão do bot). */ async function countAiReplies(supabase, conversationId, sessionId) {
  const { count, error } = await supabase.from("messages").select("id", {
    count: "exact",
    head: true
  }).eq("conversation_id", conversationId).eq("direction", DIRECTION_OUTBOUND).eq("payload->bot->>conversation_bot_session_id", sessionId).eq("payload->bot->>ai_reply", "true");
  if (error) {
    // Sem a contagem a IA segue respondendo; a cota do mês ainda protege
    console.error("countAiReplies error:", error);
    return 0;
  }
  return count ?? 0;
}
async function getAiSettings(supabase, clinicId) {
  const { data, error } = await supabase.from("clinic_ai_settings").select("assistant_name, tone, use_emojis, business_info, faq, rules, custom_instructions, max_replies_per_conversation").eq("clinic_id", clinicId).maybeSingle();
  if (error) {
    console.error("getAiSettings error:", error);
    return null;
  }
  return data ?? null;
}
async function getClinicName(supabase, clinicId) {
  const { data } = await supabase.from("clinics").select("name").eq("id", clinicId).maybeSingle();
  return data?.name ?? "";
}
/** Catálogo no plano da empresa e o segmento dela (campos e filtros). */ async function getCatalogSetup(supabase, clinicId) {
  const [enabled, { data, error }] = await Promise.all([
    clinicHasFeature(supabase, clinicId, "catalog"),
    supabase.from("clinics").select("segment").eq("id", clinicId).maybeSingle()
  ]);
  if (error) console.error("getCatalogSetup error:", error);
  return {
    enabled: enabled === true,
    segment: normalizeSegment(data?.segment)
  };
}
async function getDepartmentName(supabase, clinicId, departmentId) {
  if (!departmentId) return null;
  const { data } = await supabase.from("departments").select("name").eq("id", departmentId).eq("clinic_id", clinicId).maybeSingle();
  return data?.name ?? null;
}
/**
 * Espera os áudios do cliente desta conversa terminarem de ser transcritos
 * (até AI_TRANSCRIPT_WAIT_MS). Sem isso a IA via só "[áudio]" e pedia para o
 * cliente escrever ou transferia.
 */ async function waitForTranscripts(supabase, conversationId, sessionStartedAt) {
  // Só áudios recentes: um que travou em "pendente" não pode atrasar toda resposta
  const since = new Date(Math.max(new Date(sessionStartedAt).getTime() - 60_000, Date.now() - 2 * 60_000)).toISOString();
  const deadline = Date.now() + AI_TRANSCRIPT_WAIT_MS;
  while(true){
    const { data, error } = await supabase.from("messages").select("id").eq("conversation_id", conversationId).eq("direction", DIRECTION_INBOUND).eq("type", "audio").in("transcript_status", [
      "PENDING",
      "PROCESSING"
    ]).gte("created_at", since).limit(1);
    if (error) {
      console.error("waitForTranscripts error:", error);
      return;
    }
    if ((data?.length ?? 0) === 0) return;
    if (Date.now() >= deadline) {
      logStep("ai_transcript_timeout", {
        conversationId
      });
      return;
    }
    await sleep(AI_TRANSCRIPT_POLL_MS);
  }
}
/** Fuso da empresa (configuração da agenda), mesmo com a agenda desligada. */ async function getClinicTimeZone(supabase, clinicId) {
  const { data, error } = await supabase.from("agenda_settings").select("timezone").eq("clinic_id", clinicId).maybeSingle();
  if (error) console.error("getClinicTimeZone error:", error);
  return String(data?.timezone ?? "") || DEFAULT_TIMEZONE;
}
/** Consultas da agenda da última resposta da IA nesta sessão que usou a agenda. */ async function getAgendaMemory(supabase, conversationId, sessionId) {
  const { data, error } = await supabase.from("messages").select("payload").eq("conversation_id", conversationId).eq("direction", DIRECTION_OUTBOUND).eq("payload->bot->>conversation_bot_session_id", sessionId).not("payload->bot->>ai_agenda_context", "is", null).order("created_at", {
    ascending: false
  }).limit(1).maybeSingle();
  if (error) {
    console.error("getAgendaMemory error:", error);
    return null;
  }
  return data?.payload?.bot?.ai_agenda_context ?? null;
}
/**
 * Onde começa o atendimento atual. A mensagem que abriu a sessão chega antes
 * dela; a que está sendo respondida entra mesmo se a fila de entrada atrasou.
 * O que vem antes disso são os atendimentos anteriores (resumo).
 */ function aiHistorySince(sessionStartedAt, claimedAt = null) {
  const sessionStart = new Date(sessionStartedAt).getTime() - 60_000;
  const claimed = claimedAt ? new Date(claimedAt).getTime() : Infinity;
  return new Date(Math.min(sessionStart, claimed)).toISOString();
}
async function getAiHistory(supabase, conversationId, sessionStartedAt, claimedAt = null) {
  const since = aiHistorySince(sessionStartedAt, claimedAt);
  const { data, error } = await supabase.from("messages").select("direction, type, text, transcript_text, created_at").eq("conversation_id", conversationId)
  // Mensagem apagada pela equipe não vale mais para a IA
  .is("deleted_at", null).gte("created_at", since).order("created_at", {
    ascending: false
  }).limit(AI_HISTORY_FETCH_LIMIT);
  if (error) {
    console.error("getAiHistory error:", error);
    return [];
  }
  return (data ?? []).reverse();
}
// A resposta só sai se ninguém assumiu a conversa e nenhuma mensagem mais
// nova do cliente já está sendo respondida por outra execução
async function isStillAiTurn(supabase, sessionId, conversationId, claimedAt) {
  const [{ data: session }, { data: conversation }] = await Promise.all([
    supabase.from("conversation_bot_sessions").select("status, last_handled_inbound_at").eq("id", sessionId).maybeSingle(),
    supabase.from("conversations").select("status").eq("id", conversationId).maybeSingle()
  ]);
  if (!session || session.status !== SESSION_STATUS_ACTIVE) return false;
  if (conversation?.status === STATUS_OPEN) return false;
  if (claimedAt && session.last_handled_inbound_at && new Date(session.last_handled_inbound_at).getTime() > new Date(claimedAt).getTime()) {
    return false;
  }
  return true;
}
const AI_TOOLS = [
  {
    name: AI_TOOL_TRANSFER,
    description: "Passa a conversa para uma pessoa da equipe da empresa. O bot para de responder depois disso.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        motivo: {
          type: "string",
          description: "Resumo curto para o atendente: o que o cliente quer e o que já foi conversado."
        }
      },
      required: [
        "motivo"
      ],
      additionalProperties: false
    }
  },
  {
    name: AI_TOOL_SAVE_NAME,
    description: "Guarda como o cliente disse que se chama (ou a correção do nome). Nos próximos atendimentos você já vai saber o nome. O cadastro da equipe não muda.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        nome: {
          type: "string",
          description: "Nome do cliente como ele disse, com iniciais maiúsculas. Ex.: João Paulo"
        }
      },
      required: [
        "nome"
      ],
      additionalProperties: false
    }
  },
  {
    name: AI_TOOL_END,
    description: "Encerra o atendimento quando o cliente se despediu ou não precisa de mais nada.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false
    }
  }
];
// Modelos com fallback no servidor quando a resposta é recusada
function supportsServerFallback(model) {
  return /^claude-(opus-5|sonnet-5-5|fable-5)/.test(model);
}
/**
 * `system` fica no cache da API (igual entre respostas); `dynamic` (data e
 * hora) vai depois, fora do cache. `forceText` obriga a IA a responder em
 * texto, sem chamar ferramenta.
 */ async function callClaude(system, turns, tools = AI_TOOLS, options = {}) {
  const client = new Anthropic({
    apiKey: ANTHROPIC_API_KEY,
    timeout: 60_000,
    maxRetries: 1
  });
  const request = {
    model: AI_MODEL,
    max_tokens: 8000,
    // Conversa de atendimento: pouco raciocínio, resposta rápida
    output_config: {
      effort: "low"
    },
    system: [
      {
        type: "text",
        text: system,
        cache_control: {
          type: "ephemeral"
        }
      },
      ...options.dynamic ? [
        {
          type: "text",
          text: options.dynamic
        }
      ] : []
    ],
    tools,
    ...options.forceText ? {
      tool_choice: {
        type: "none"
      }
    } : {},
    messages: turns
  };
  return createClaudeMessage(client, request);
}
function createClaudeMessage(client, request) {
  if (supportsServerFallback(AI_MODEL)) {
    return client.beta.messages.create({
      ...request,
      betas: [
        "server-side-fallback-2026-07-01"
      ],
      fallbacks: "default"
    });
  }
  return client.messages.create(request);
}
/**
 * Resumo dos atendimentos anteriores do cliente, para a IA dar continuidade.
 * Junta o resumo salvo com as mensagens que vieram depois dele (de todas as
 * conversas do cliente, até o início deste atendimento) e salva o novo.
 * Sem mensagens novas, usa o salvo. Se falhar, segue com o que tinha.
 */ async function getPreviousSummary(supabase, clinicId, contact, before) {
  const saved = contact?.ai_summary ?? null;
  if (!contact?.id || !("ai_summary_until" in contact)) return saved;
  try {
    const { data: conversations, error: convErr } = await supabase.from("conversations").select("id").eq("clinic_id", clinicId).eq("contact_id", contact.id);
    if (convErr) throw convErr;
    const ids = (conversations ?? []).map((row)=>row.id);
    if (ids.length === 0) return saved;
    let query = supabase.from("messages").select("direction, type, text, transcript_text, created_at").in("conversation_id", ids).is("deleted_at", null).lt("created_at", before);
    if (contact.ai_summary_until) query = query.gt("created_at", contact.ai_summary_until);
    const { data: rows, error } = await query.order("created_at", {
      ascending: false
    }).limit(AI_SUMMARY_MAX_MESSAGES);
    if (error) throw error;
    const messages = (rows ?? []).reverse();
    if (messages.length === 0) return saved;
    const client = new Anthropic({
      apiKey: ANTHROPIC_API_KEY,
      timeout: 30_000,
      maxRetries: 1
    });
    const response = await createClaudeMessage(client, {
      model: AI_MODEL,
      max_tokens: 2000,
      output_config: {
        effort: "low"
      },
      system: SUMMARY_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: buildSummaryInput(saved, messages)
        }
      ]
    });
    background(recordAiTokens(supabase, clinicId, response.usage));
    const summary = cleanSummary(response.content?.filter((block)=>block.type === "text").map((block)=>block.text).join("\n"));
    if (!summary || response.stop_reason === "refusal") return saved;
    // Valor do banco como veio (com microssegundos), para a próxima consulta
    // não pegar a mesma mensagem de novo
    const until = messages[messages.length - 1].created_at;
    // Outra resposta pode ter resumido junto: fica o resumo que vai mais longe
    let update = supabase.from("contacts").update({
      ai_summary: summary,
      ai_summary_until: until
    }).eq("id", contact.id);
    update = contact.ai_summary_until ? update.lt("ai_summary_until", until) : update.is("ai_summary_until", null);
    const { error: saveErr } = await update;
    if (saveErr) console.error("getPreviousSummary save error:", saveErr);
    logStep("ai_summary", {
      contactId: contact.id,
      messages: messages.length
    });
    return summary;
  } catch (err) {
    console.error("getPreviousSummary error:", err);
    return saved;
  }
}
/**
 * Depois de gastar uma resposta: avisa quem cuida da IA quando o mês chegou a
 * 80% ou acabou (uma vez cada). Falha no aviso não atrapalha a resposta.
 */ async function notifyAiUsage(supabase, clinicId) {
  try {
    const { data: warning, error } = await supabase.rpc("clinic_ai_usage_warning", {
      p_clinic_id: clinicId
    });
    if (error) {
      console.error("clinic_ai_usage_warning error:", error);
      return;
    }
    if (warning !== "warn_80" && warning !== "exhausted") return;
    const notification = aiUsageNotification(warning);
    const url = "/inbox/ai-assistant";
    // Sino de cada pessoa que cuida da IA; devolve quem recebeu
    const { data: users, error: usersErr } = await supabase.rpc("notify_clinic_permission", {
      p_clinic_id: clinicId,
      p_permission: "ai.manage",
      p_kind: `ai_usage_${warning}`,
      p_title: notification.title,
      p_body: notification.body,
      p_url: url
    });
    if (usersErr) {
      console.error("notify_clinic_permission error:", usersErr);
      return;
    }
    const userIds = (users ?? []).map((row)=>typeof row === "string" ? row : row?.notify_clinic_permission).filter(Boolean);
    logStep("ai_usage_warning", {
      clinicId,
      warning,
      recipients: userIds.length
    });
    await sendPushToUsers(supabase, userIds, {
      ...notification,
      // Agrupa os avisos da IA no aparelho (ver public/sw.js)
      conversationId: `ai-usage:${clinicId}`,
      url
    });
  } catch (err) {
    console.error("notifyAiUsage error:", err);
  }
}
async function recordAiTokens(supabase, clinicId, usage) {
  if (!usage) return;
  const input = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const { error } = await supabase.rpc("clinic_ai_record_tokens", {
    p_clinic_id: clinicId,
    p_input_tokens: input,
    p_output_tokens: usage.output_tokens ?? 0
  });
  if (error) console.error("clinic_ai_record_tokens error:", error);
}
/**
 * A IA responde ao cliente. Ela pode passar para a equipe ou encerrar; se
 * algo falhar (sem adicional, limite do mês, erro da API), a conversa vai
 * para a equipe em vez de deixar o cliente sem resposta.
 */ async function runAiReply(params) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node, claimedAt } = params;
  showTyping(channelConnection, params.contact?.phone);
  const nodeContext = {
    nodeId: node.id,
    nodeKey: node.node_key,
    nodeType: "ai"
  };
  // aiReply: resposta escrita pela IA, conta no limite por atendimento
  // aiContext: consultas da agenda desta resposta, para a próxima lembrar
  const send = (text, aiReply = false, aiContext = null)=>sendBotText({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      text,
      session,
      nodeContext: aiReply ? {
        ...nodeContext,
        aiReply: true,
        aiContext
      } : nodeContext
    });
  const handoff = async (reason, text, summary = null)=>{
    if (text) {
      try {
        await send(text);
      } catch (err) {
        // Sem o aviso a conversa ainda precisa chegar a um atendente
        console.error("ai handoff send error:", err);
      }
    }
    await handoffConversation(supabase, conversationId, node.ai_handoff_department_id ?? null);
    // O resumo aparece na conversa só para a equipe (eventos não vão ao cliente)
    await insertConversationEvent(supabase, conversationId, "bot_handoff_to_human", {
      bot_id: bot.id,
      conversation_bot_session_id: session.id,
      reason,
      ai_summary: summary,
      to_department_name: await getDepartmentName(supabase, clinicId, node.ai_handoff_department_id)
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: node.id,
      eventType: "human_handoff",
      payload: {
        reason,
        ai_summary: summary,
        target_department_id: node.ai_handoff_department_id ?? null
      }
    });
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: "handoff"
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: node.id,
      eventType: "session_completed",
      payload: {
        reason: "handoff"
      }
    });
  };
  if (!ANTHROPIC_API_KEY) {
    console.error("runAiReply: ANTHROPIC_API_KEY não configurada");
    return handoff("ai_not_configured", UNRECOGNIZED_HANDOFF_TEXT);
  }
  await waitForTranscripts(supabase, conversationId, session.started_at);
  const [settings, companyName, departmentName, history, repliesSoFar, clinicTimeZone, agendaMemory, funnelOn, contactId] = await Promise.all([
    getAiSettings(supabase, clinicId),
    getClinicName(supabase, clinicId),
    getDepartmentName(supabase, clinicId, node.ai_handoff_department_id),
    getAiHistory(supabase, conversationId, session.started_at, params.claimedAt ?? null),
    countAiReplies(supabase, conversationId, session.id),
    getClinicTimeZone(supabase, clinicId),
    node.ai_agenda_enabled ? getAgendaMemory(supabase, conversationId, session.id) : null,
    // Funil de vendas: ligado na etapa e no plano da empresa
    node.ai_funnel_enabled ? clinicHasFeature(supabase, clinicId, "scheduled_messages") : false,
    getConversationContactId(supabase, conversationId)
  ]);
  // Limite de respostas com o mesmo cliente neste atendimento. Também é o
  // tamanho da memória: a IA lembra as últimas maxReplies falas do cliente
  const maxReplies = Number(settings?.max_replies_per_conversation) || AI_DEFAULT_MAX_REPLIES_PER_CONVERSATION;
  const turns = buildChatTurns(history, maxReplies);
  // Nada do cliente para responder: não gasta resposta do mês
  if (turns.length === 0) return;
  // Chegou ao limite: passa para a equipe com um aviso educado, sem gastar
  // resposta do mês
  if (repliesSoFar >= maxReplies) {
    logStep("ai_conversation_limit", {
      conversationId,
      repliesSoFar,
      maxReplies
    });
    return handoff("ai_conversation_limit", AI_LIMIT_TEXT);
  }
  // Resumo dos atendimentos anteriores (só faz um novo no começo de um
  // atendimento): roda junto com a consulta da cota
  const summaryPromise = getPreviousSummary(supabase, clinicId, params.contact, aiHistorySince(session.started_at, claimedAt));
  const { data: allowed, error: quotaErr } = await supabase.rpc("clinic_ai_try_consume", {
    p_clinic_id: clinicId
  });
  if (quotaErr) console.error("clinic_ai_try_consume error:", quotaErr);
  if (allowed !== true) {
    logStep("ai_unavailable", {
      clinicId,
      conversationId
    });
    return handoff("ai_unavailable", UNRECOGNIZED_HANDOFF_TEXT);
  }
  background(notifyAiUsage(supabase, clinicId));
  let system = buildSystemPrompt({
    companyName,
    settings,
    node,
    departmentName
  });
  // Etapa com agenda ligada: a IA vê serviços e profissionais e ganha as
  // ferramentas de horários (só do cliente desta conversa)
  let tools = AI_TOOLS;
  let agendaCtx = null;
  // Data e hora de agora, mesmo sem agenda ("amanhã", "sexta que vem")
  let clock = buildAgendaClock({
    now: new Date(),
    timeZone: clinicTimeZone
  });
  if (funnelOn) {
    system = `${system}\n\n${FUNNEL_PROMPT}`;
    tools = [
      ...tools,
      ...FUNNEL_TOOLS
    ];
  }
  // Negociação do cliente no funil (criada uma vez por resposta, no máximo)
  const ensureDeal = (title, value = null)=>ensureOpenDeal(supabase, {
      clinicId,
      contactId,
      conversationId,
      title,
      value
    });
  const funnelEvent = async (deal)=>{
    if (!deal.created) return;
    await insertConversationEvent(supabase, conversationId, "deal_created", {
      deal_id: deal.dealId,
      deal_title: deal.title,
      stage_name: deal.stageName,
      by: "ai",
      bot_id: bot.id,
      conversation_bot_session_id: session.id
    });
  };
  // Catálogo ligado na etapa: a IA procura produtos e manda as fotos
  // (só com o Catálogo no plano da empresa)
  let catalogCtx = null;
  const catalogSetup = node.ai_catalog_enabled ? await getCatalogSetup(supabase, clinicId) : null;
  if (catalogSetup?.enabled) {
    system = `${system}\n\n${catalogPrompt(catalogSetup.segment)}`;
    tools = [
      ...tools,
      ...catalogTools(catalogSetup.segment)
    ];
    catalogCtx = createCatalogContext({
      supabase,
      clinicId,
      segment: catalogSetup.segment,
      sendImage: (storagePath, caption)=>sendBotImage({
          supabase,
          clinicId,
          channelConnectionId,
          conversationId,
          channelConnection,
          bot,
          session,
          storagePath,
          caption,
          nodeContext
        }),
      shouldContinue: ()=>isStillAiTurn(supabase, session.id, conversationId, claimedAt),
      photosLeft: ()=>photosLeft(supabase, conversationId)
    });
  }
  if (node.ai_agenda_enabled) {
    try {
      const catalog = await loadAgendaCatalog(supabase, clinicId);
      system = `${system}\n\n${buildAgendaPrompt({
        services: catalog.services,
        professionals: catalog.professionals
      })}`;
      clock = [
        buildAgendaClock({
          now: new Date(),
          timeZone: catalog.timeZone
        }),
        buildAgendaMemory(agendaMemory)
      ].filter(Boolean).join("\n\n");
      tools = [
        ...tools,
        ...AGENDA_TOOLS
      ];
      agendaCtx = {
        supabase,
        clinicId,
        conversationId,
        contactId,
        timeZone: catalog.timeZone
      };
    } catch (err) {
      // Sem a agenda a IA ainda atende (e transfere se precisar marcar)
      console.error("runAiReply agenda catalog error:", err);
    }
  }
  // Cliente: nome e atendimentos anteriores mudam a cada conversa, então vão
  // fora do cache, com a hora
  const previousSummary = await summaryPromise;
  let aiName = params.contact?.ai_name ?? null;
  const dynamic = ()=>[
      clock,
      buildContactContext({
        name: params.contact?.name ?? null,
        name_confirmed_at: params.contact?.name_confirmed_at ?? null,
        ai_name: aiName
      }),
      buildPreviousSummaryContext(previousSummary)
    ].filter(Boolean).join("\n\n");
  const aiTurns = [
    ...turns
  ];
  const agendaLog = [];
  // Resultados das ferramentas (catálogo, agenda): links que vierem daqui valem
  const toolResultTexts = [];
  let response;
  for(let round = 0;; round++){
    try {
      // Última rodada: chega de consultar a agenda, a IA responde ao cliente
      response = await callClaude(system, aiTurns, tools, {
        dynamic: dynamic(),
        forceText: round >= AI_MAX_TOOL_ROUNDS
      });
    } catch (err) {
      console.error("runAiReply Claude error:", err);
      if (!await isStillAiTurn(supabase, session.id, conversationId, claimedAt)) return;
      return handoff("ai_error", UNRECOGNIZED_HANDOFF_TEXT);
    }
    background(recordAiTokens(supabase, clinicId, response.usage));
    logStep("ai_response", {
      conversationId,
      model: response.model,
      stopReason: response.stop_reason,
      round
    });
    const agendaCalls = response.stop_reason === "tool_use" ? response.content.filter((block)=>block.type === "tool_use" && (agendaCtx && AGENDA_TOOL_NAMES.has(block.name) || funnelOn && block.name === FUNNEL_TOOL_ADD || catalogCtx && CATALOG_TOOL_NAMES.has(block.name) || block.name === AI_TOOL_SAVE_NAME)) : [];
    if (agendaCalls.length === 0) break;
    // Alguém assumiu a conversa enquanto a IA pensava: não mexe na agenda
    if (!await isStillAiTurn(supabase, session.id, conversationId, claimedAt)) {
      logStep("ai_reply_dropped", {
        conversationId
      });
      return;
    }
    const results = [];
    for (const call of agendaCalls){
      const isCatalogCall = CATALOG_TOOL_NAMES.has(call.name);
      let outcome;
      if (call.name === AI_TOOL_SAVE_NAME) {
        outcome = await saveContactName(supabase, clinicId, contactId, call.input?.nome);
        if (outcome.savedName) aiName = outcome.savedName;
      } else if (isCatalogCall) {
        outcome = await runCatalogTool(catalogCtx, call.name, call.input);
      } else if (call.name === FUNNEL_TOOL_ADD) {
        outcome = await runFunnelTool(ensureDeal, funnelEvent, call.input);
      } else {
        outcome = await runAgendaTool(agendaCtx, call.name, call.input);
      }
      // Marcou horário: o cliente entra no funil e o agendamento fica ligado
      // à negociação (marcar como atendido leva a negociação para ganho)
      if (funnelOn) {
        for (const event of outcome.events ?? []){
          if (event.type !== "appointment_booked") continue;
          await linkAppointmentToDeal(supabase, ensureDeal, funnelEvent, event.metadata, call.input?.servico_id);
        }
      }
      logStep("ai_agenda_tool", {
        conversationId,
        tool: call.name,
        isError: Boolean(outcome.isError)
      });
      // O catálogo é consultado de novo a cada mensagem e o nome já fica no
      // contato: os dois ficam fora da memória da agenda
      if (!isCatalogCall && call.name !== AI_TOOL_SAVE_NAME) {
        agendaLog.push({
          name: call.name,
          input: call.input,
          result: outcome.result
        });
      }
      // Aviso na conversa só para a equipe (marcou, desmarcou, confirmou)
      for (const event of outcome.events ?? []){
        await insertConversationEvent(supabase, conversationId, event.type, {
          ...event.metadata,
          bot_id: bot.id,
          conversation_bot_session_id: session.id
        });
      }
      toolResultTexts.push(typeof outcome.result === "string" ? outcome.result : JSON.stringify(outcome.result ?? ""));
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: outcome.result,
        ...outcome.isError ? {
          is_error: true
        } : {}
      });
    }
    // Transferir/encerrar junto com a agenda, ou rodadas demais: segue com
    // esta resposta
    const otherTool = response.content.some((block)=>block.type === "tool_use" && !isActionTool(block.name));
    if (otherTool) break;
    aiTurns.push({
      role: "assistant",
      content: response.content
    }, {
      role: "user",
      content: results
    });
  }
  if (!await isStillAiTurn(supabase, session.id, conversationId, claimedAt)) {
    logStep("ai_reply_dropped", {
      conversationId
    });
    return;
  }
  if (response.stop_reason === "refusal") {
    return handoff("ai_refusal", AI_TRANSFER_TEXT);
  }
  const rawText = response.content.filter((block)=>block.type === "text").map((block)=>block.text).join("\n").trim();
  // Conferência em código (prompt injection): não vaza o funcionamento interno
  // e só manda links que a empresa escreveu ou que vieram das ferramentas
  const guarded = rawText ? guardAiReply({
    text: rawText,
    // Fora: dynamic() (nome do perfil e resumo vêm do que o cliente escreveu)
    allowedSource: [
      system,
      ...toolResultTexts
    ].join("\n"),
    toolNames: tools.map((tool)=>tool.name)
  }) : null;
  if (guarded && (guarded.blocked || guarded.removedLinks.length > 0)) {
    logStep("ai_reply_guarded", {
      conversationId,
      reason: guarded.reason ?? "links_removed",
      removedLinks: guarded.removedLinks.length
    });
  }
  const text = guarded?.text ?? "";
  const toolUse = response.content.find((block)=>block.type === "tool_use" && !isActionTool(block.name));
  if (toolUse?.name === AI_TOOL_TRANSFER) {
    const summary = typeof toolUse.input?.motivo === "string" ? toolUse.input.motivo : null;
    return handoff("ai_transfer", text || AI_TRANSFER_TEXT, summary);
  }
  // Só as fotos do produto já são a resposta
  const photosAnswered = (catalogCtx?.photosSent ?? 0) > 0;
  if (!text && !photosAnswered) {
    return handoff("ai_empty", AI_TRANSFER_TEXT);
  }
  if (text) {
    await send(text, true, agendaLog.length > 0 ? formatAgendaLog(agendaLog) : null);
  }
  if (toolUse?.name === AI_TOOL_END) {
    await insertConversationEvent(supabase, conversationId, "bot_flow_ended", {
      bot_id: bot.id,
      conversation_bot_session_id: session.id,
      reason: "ai_end"
    });
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: "flow_end"
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: node.id,
      eventType: "session_completed",
      payload: {
        reason: "flow_end",
        cause: "ai_end"
      }
    });
  }
}
/** Ferramenta que a IA usa no meio da resposta (agenda, funil, catálogo, nome). */ function isActionTool(name) {
  return AGENDA_TOOL_NAMES.has(name) || name === FUNNEL_TOOL_ADD || CATALOG_TOOL_NAMES.has(name) || name === AI_TOOL_SAVE_NAME;
}
/**
 * salvar_nome_cliente: guarda o nome que o cliente disse, só para a IA. O
 * nome do cadastro é o que a equipe escolheu e não muda.
 */ async function saveContactName(supabase, clinicId, contactId, input) {
  const parsed = normalizeCustomerName(input);
  if ("error" in parsed) {
    return {
      result: `Nome não salvo (${parsed.error}). Siga o atendimento normalmente.`,
      isError: true
    };
  }
  if (!contactId) {
    return {
      result: "Não foi possível salvar o nome agora. Siga o atendimento normalmente.",
      isError: true
    };
  }
  const { error } = await supabase.from("contacts").update({
    ai_name: parsed.name
  }).eq("id", contactId).eq("clinic_id", clinicId);
  if (error) {
    console.error("saveContactName error:", error);
    return {
      result: "Não foi possível salvar o nome agora. Siga o atendimento normalmente.",
      isError: true
    };
  }
  return {
    result: `Nome salvo: ${parsed.name}. Continue o atendimento.`,
    savedName: parsed.name
  };
}
async function getConversationContactId(supabase, conversationId) {
  const { data, error } = await supabase.from("conversations").select("contact_id").eq("id", conversationId).maybeSingle();
  if (error) console.error("getConversationContactId error:", error);
  return data?.contact_id ?? null;
}
/** funil_adicionar: negociação aberta do cliente, criando se precisar. */ async function runFunnelTool(ensureDeal, funnelEvent, input) {
  const deal = await ensureDeal(String(input?.interesse ?? ""));
  if (deal.error || !deal.dealId) {
    return {
      result: `Não foi possível colocar no funil: ${deal.error ?? "erro"}. Siga o atendimento normalmente.`,
      isError: true
    };
  }
  await funnelEvent(deal);
  return {
    result: deal.created ? `Cliente colocado no funil: "${deal.title}"${deal.stageName ? `, etapa ${deal.stageName}` : ""}.` : `O cliente já está no funil ("${deal.title}"). Nada mudou.`
  };
}
/** Horário marcado pela IA: negociação do cliente (preço do serviço) ligada ao agendamento. */ async function linkAppointmentToDeal(supabase, ensureDeal, funnelEvent, metadata, serviceId) {
  try {
    let price = null;
    if (serviceId) {
      const { data: service } = await supabase.from("agenda_services").select("price").eq("id", serviceId).maybeSingle();
      price = service?.price != null ? Number(service.price) : null;
    }
    const deal = await ensureDeal(metadata?.service_name || "Atendimento", price);
    if (!deal.dealId) return;
    await funnelEvent(deal);
    const { error } = await supabase.from("appointments").update({
      deal_id: deal.dealId
    }).eq("id", metadata.appointment_id);
    if (error) console.error("linkAppointmentToDeal update error:", error);
  } catch (err) {
    console.error("linkAppointmentToDeal error:", err);
  }
}
async function executeNode(params) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node } = params;
  await updateSessionNode(supabase, session.id, node.id);
  if (node.node_type === "ai") {
    // O bot acabou de mandar as boas-vindas cadastradas: a etapa de IA não
    // manda outra (nem a mensagem de abertura, nem uma resposta da IA). Só
    // espera o cliente responder.
    if (params.greeted) {
      if (params.aiInboundAt) {
        await claimInboundForSession(supabase, session.id, params.aiInboundAt);
      }
      return;
    }
    // Com mensagem de abertura, a IA espera o cliente responder
    if (node.message?.trim()) {
      await sendBotText({
        supabase,
        clinicId,
        channelConnectionId,
        conversationId,
        channelConnection,
        bot,
        text: node.message.trim(),
        session,
        nodeContext: {
          nodeId: node.id,
          nodeKey: node.node_key,
          nodeType: "ai"
        }
      });
      return;
    }
    // Primeira mensagem da conversa: marca como respondida para não ser
    // respondida de novo junto com a próxima
    if (params.aiInboundAt) {
      await claimInboundForSession(supabase, session.id, params.aiInboundAt);
    }
    await runAiReply({
      ...params,
      claimedAt: params.aiInboundAt ?? null
    });
    return;
  }
  if (node.node_type === "catalog") {
    return sendCatalogPage(params, 0);
  }
  if (node.node_type === "menu") {
    const options = await getOptionsByNodeId(supabase, node.id);
    const interactivePayload = buildInteractiveMenuPayload(node, options);
    const fallbackText = buildMenuText(node, options);
    if (interactivePayload) {
      await sendBotInteractive({
        supabase,
        clinicId,
        channelConnectionId,
        conversationId,
        channelConnection,
        bot,
        session,
        interactive: interactivePayload,
        fallbackText,
        nodeContext: {
          nodeId: node.id,
          nodeKey: node.node_key,
          nodeType: node.node_type
        }
      });
    } else if (fallbackText) {
      await sendBotText({
        supabase,
        clinicId,
        channelConnectionId,
        conversationId,
        channelConnection,
        bot,
        text: fallbackText,
        session,
        nodeContext: {
          nodeId: node.id,
          nodeKey: node.node_key,
          nodeType: node.node_type
        }
      });
    }
    if (options.length === 0) {
      await finishSession({
        supabase,
        sessionId: session.id,
        status: SESSION_STATUS_COMPLETED,
        endedReason: "flow_end"
      });
      await insertBotEvent(supabase, {
        clinicId,
        conversationId,
        botId: bot.id,
        conversationBotSessionId: session.id,
        nodeId: node.id,
        eventType: "session_completed",
        payload: {
          reason: "flow_end",
          cause: "node_without_options"
        }
      });
      return {
        sessionFinished: true
      };
    }
    return;
  }
  if (node.message?.trim()) {
    await sendBotText({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      text: node.message.trim(),
      session,
      nodeContext: {
        nodeId: node.id,
        nodeKey: node.node_key,
        nodeType: node.node_type
      }
    });
  }
  // Etapa "Passar para o atendente" (etapa sem botões no editor): depois da
  // mensagem a conversa vai para a equipe, no setor escolhido na etapa
  // (ai_handoff_department_id) ou no atual. Com rodízio no setor, o serve()
  // chama distribute_conversation no fim e ela vai para o atendente da vez.
  if (node.node_type === "handoff") {
    const departmentId = node.ai_handoff_department_id ?? null;
    await handoffConversation(supabase, conversationId, departmentId);
    await insertConversationEvent(supabase, conversationId, "bot_handoff_to_human", {
      bot_id: bot.id,
      conversation_bot_session_id: session.id,
      reason: "stage_handoff",
      to_department_name: await getDepartmentName(supabase, clinicId, departmentId)
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: node.id,
      eventType: "human_handoff",
      payload: {
        reason: "stage_handoff",
        target_department_id: departmentId
      }
    });
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: "handoff"
    });
    // Quem abriu esta etapa por um botão não continua o fluxo depois
    return {
      sessionFinished: true
    };
  }
  if (node.node_type === "end") {
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: "flow_end"
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: node.id,
      eventType: "session_completed",
      payload: {
        reason: "flow_end"
      }
    });
    return;
  }
}
/**
 * O cliente mandou mídia ou uma frase que não é opção do menu: encerra o bot
 * e coloca a conversa na fila dos atendentes, avisando o cliente.
 */ async function handoffUnrecognizedInput(params) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node, reason, rawInput } = params;
  try {
    await sendBotText({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      text: UNRECOGNIZED_HANDOFF_TEXT,
      session,
      nodeContext: {
        nodeId: node.id,
        nodeKey: node.node_key,
        nodeType: "handoff_message"
      }
    });
  } catch (err) {
    // Sem o aviso a conversa ainda precisa chegar a um atendente
    console.error("handoffUnrecognizedInput send error:", err);
  }
  await handoffConversation(supabase, conversationId, null);
  await insertConversationEvent(supabase, conversationId, "bot_handoff_to_human", {
    bot_id: bot.id,
    conversation_bot_session_id: session.id,
    reason: reason === "media" ? "media_received" : "free_text_received"
  });
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: node.id,
    eventType: "human_handoff",
    payload: {
      reason: reason === "media" ? "media_received" : "free_text_received",
      raw_input: rawInput
    }
  });
  await finishSession({
    supabase,
    sessionId: session.id,
    status: SESSION_STATUS_COMPLETED,
    endedReason: "handoff"
  });
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: node.id,
    eventType: "session_completed",
    payload: {
      reason: "handoff"
    }
  });
}
async function handleInvalidOption(params) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node, rawInput } = params;
  const attempts = await incrementInvalidAttempts(supabase, session);
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: node.id,
    eventType: "invalid_option",
    payload: {
      raw_input: rawInput,
      invalid_attempts_count: attempts
    }
  });
  const invalidText = bot.invalid_option_message?.trim() || "Não entendi. Escolha uma opção válida.";
  await sendBotText({
    supabase,
    clinicId,
    channelConnectionId,
    conversationId,
    channelConnection,
    bot,
    text: invalidText,
    session,
    nodeContext: {
      nodeId: node.id,
      nodeKey: node.node_key,
      nodeType: node.node_type
    }
  });
  const maxInvalidAttempts = bot.max_invalid_attempts ?? 3;
  if (attempts >= maxInvalidAttempts) {
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: node.id,
      eventType: "session_completed",
      payload: {
        reason: "invalid_limit"
      }
    });
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: "invalid_limit"
    });
    await revealConversation(supabase, conversationId);
    return;
  }
  if (node.node_type === "catalog") {
    await sendCatalogPage(params, catalogPageOf(session.catalog_state));
    return;
  }
  const options = await getOptionsByNodeId(supabase, node.id);
  const interactivePayload = buildInteractiveMenuPayload(node, options);
  const fallbackText = buildMenuText(node, options);
  if (interactivePayload) {
    await sendBotInteractive({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      session,
      interactive: interactivePayload,
      fallbackText,
      nodeContext: {
        nodeId: node.id,
        nodeKey: node.node_key,
        nodeType: node.node_type
      }
    });
    return;
  }
  if (fallbackText) {
    await sendBotText({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      text: fallbackText,
      session,
      nodeContext: {
        nodeId: node.id,
        nodeKey: node.node_key,
        nodeType: node.node_type
      }
    });
  }
}
// ---------------------------------------------------------------------------
// Etapa Catálogo
// ---------------------------------------------------------------------------
const CATALOG_EMPTY_TEXT = "No momento não temos produtos no catálogo. Vou passar sua conversa para alguém da nossa equipe. Aguarde um momento, por favor.";
const CATALOG_UNAVAILABLE_TEXT = "Este produto não está mais disponível.";
function catalogNodeContext(node) {
  return {
    nodeId: node.id,
    nodeKey: node.node_key,
    nodeType: node.node_type
  };
}
/** "Voltar ao início" só quando há um menu de botões para onde voltar. */ async function getCatalogMenuNode(params) {
  const root = await getRootNode(params.supabase, params.clinicId, params.bot.id);
  return root && root.id !== params.node.id && root.node_type === "menu" ? root : null;
}
/** Guarda a lista antes de enviar: o cliente pode responder o número na hora. */ async function saveCatalogState(supabase, session, state) {
  const { error } = await supabase.from("conversation_bot_sessions").update({
    catalog_state: state
  }).eq("id", session.id);
  if (error) throw new Error(`saveCatalogState failed: ${error.message}`);
  session.catalog_state = state;
}
async function handoffFromCatalog(params, reason, text) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node } = params;
  try {
    await sendBotText({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      text,
      session,
      nodeContext: {
        ...catalogNodeContext(node),
        nodeType: "handoff_message"
      }
    });
  } catch (err) {
    // Sem o aviso a conversa ainda precisa chegar a um atendente
    console.error("catalog handoff send error:", err);
  }
  await handoffConversation(supabase, conversationId, node.ai_handoff_department_id ?? null);
  await insertConversationEvent(supabase, conversationId, "bot_handoff_to_human", {
    bot_id: bot.id,
    conversation_bot_session_id: session.id,
    reason
  });
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: node.id,
    eventType: "human_handoff",
    payload: {
      reason
    }
  });
  await finishSession({
    supabase,
    sessionId: session.id,
    status: SESSION_STATUS_COMPLETED,
    endedReason: "handoff"
  });
  return {
    sessionFinished: true
  };
}
async function sendCatalogPage(params, page) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node } = params;
  let list;
  try {
    const [catalog, menuNode, setup] = await Promise.all([
      loadCatalogPage(supabase, clinicId, page),
      getCatalogMenuNode(params),
      getCatalogSetup(supabase, clinicId)
    ]);
    // Plano sem o Catálogo: a etapa não mostra nada e passa para a equipe
    if (!setup.enabled) {
      return handoffFromCatalog(params, "catalog_unavailable", UNRECOGNIZED_HANDOFF_TEXT);
    }
    if (catalog.products.length === 0) {
      return handoffFromCatalog(params, "catalog_empty", CATALOG_EMPTY_TEXT);
    }
    list = buildCatalogList({
      ...catalog,
      message: node.message ?? "",
      title: node.title ?? "",
      canGoToMenu: Boolean(menuNode),
      segment: setup.segment
    });
    await saveCatalogState(supabase, session, list.state);
  } catch (err) {
    // Catálogo fora do ar não pode deixar o cliente sem resposta
    console.error("sendCatalogPage error:", err);
    return handoffFromCatalog(params, "catalog_error", UNRECOGNIZED_HANDOFF_TEXT);
  }
  await sendBotInteractive({
    supabase,
    clinicId,
    channelConnectionId,
    conversationId,
    channelConnection,
    bot,
    session,
    interactive: list.interactive,
    fallbackText: list.text,
    nodeContext: catalogNodeContext(node)
  });
}
async function processCatalogChoice(params, choice) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, node, claimedAt } = params;
  await resetInvalidAttempts(supabase, session.id);
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: node.id,
    eventType: "option_selected",
    payload: {
      catalog: choice
    }
  });
  if (choice.type === "human") {
    return handoffFromCatalog(params, "catalog_human", AI_TRANSFER_TEXT);
  }
  const setup = await getCatalogSetup(supabase, clinicId);
  if (!setup.enabled) {
    return handoffFromCatalog(params, "catalog_unavailable", UNRECOGNIZED_HANDOFF_TEXT);
  }
  if (choice.type === "menu") {
    const menuNode = await getCatalogMenuNode(params);
    if (menuNode) {
      return executeNode({
        ...params,
        node: menuNode
      });
    }
  }
  const page = choice.type === "page" ? choice.page : catalogPageOf(session.catalog_state);
  if (choice.type !== "product") {
    return sendCatalogPage(params, page);
  }
  let product;
  try {
    product = await loadProduct(supabase, clinicId, choice.id);
  } catch (err) {
    console.error("processCatalogChoice product error:", err);
    return handoffFromCatalog(params, "catalog_error", UNRECOGNIZED_HANDOFF_TEXT);
  }
  const target = {
    supabase,
    clinicId,
    channelConnectionId,
    conversationId,
    channelConnection,
    bot,
    session,
    nodeContext: catalogNodeContext(node)
  };
  const sendText = (text)=>sendBotText({
      ...target,
      text
    });
  if (!product) {
    await sendText(CATALOG_UNAVAILABLE_TEXT);
    return sendCatalogPage(params, page);
  }
  // Atendente assumiu, ou o cliente já escolheu outra coisa: para de enviar
  const shouldContinue = ()=>isStillAiTurn(supabase, session.id, conversationId, claimedAt);
  const { stopped } = await sendProductPhotos({
    product,
    maxPhotos: await photosLeft(supabase, conversationId),
    segment: setup.segment,
    sendText,
    sendImage: (storagePath, caption)=>sendBotImage({
        ...target,
        storagePath,
        caption
      }),
    shouldContinue
  });
  if (stopped || !await shouldContinue()) return;
  const menuNode = await getCatalogMenuNode(params);
  const actions = buildProductActions({
    page,
    canGoToMenu: Boolean(menuNode)
  });
  await saveCatalogState(supabase, session, actions.state);
  await sendBotInteractive({
    ...target,
    interactive: actions.interactive,
    fallbackText: actions.text
  });
}
async function processSelectedOption(params) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, contact, channelConnection, session, currentNode, option } = params;
  await resetInvalidAttempts(supabase, session.id);
  const actionResult = await executeOptionAction({
    supabase,
    clinicId,
    conversationId,
    channelConnectionId,
    bot,
    channelConnection,
    session,
    currentNode,
    option
  });
  if (option.next_node_id) {
    const nextNode = await getNodeById(supabase, clinicId, option.next_node_id);
    if (nextNode) {
      const nodeResult = await executeNode({
        supabase,
        clinicId,
        conversationId,
        channelConnectionId,
        bot,
        contact,
        channelConnection,
        session,
        node: nextNode
      });
      if (nodeResult?.sessionFinished) return;
    }
  }
  if (option.end_session) {
    const actionAlreadyHandledHumanFlow = option.action_type === "handoff_to_human" || option.action_type === "transfer_to_department" || option.action_type === "end_flow";
    if (!actionAlreadyHandledHumanFlow) {
      await handoffConversation(supabase, conversationId, null);
      await insertConversationEvent(supabase, conversationId, "bot_handoff_to_human", {
        bot_id: bot.id,
        conversation_bot_session_id: session.id,
        option_id: option.id,
        source_action_type: option.action_type,
        reason: "end_session"
      });
      await insertBotEvent(supabase, {
        clinicId,
        conversationId,
        botId: bot.id,
        conversationBotSessionId: session.id,
        nodeId: currentNode.id,
        optionId: option.id,
        eventType: "human_handoff",
        payload: {
          source_action_type: option.action_type,
          reason: "end_session"
        }
      });
    }
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: option.action_type === "end_flow" ? "flow_end" : "handoff"
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: currentNode.id,
      optionId: option.id,
      eventType: "session_completed",
      payload: {
        reason: option.action_type === "end_flow" ? "flow_end" : "handoff"
      }
    });
    return;
  }
  if (actionResult?.shouldFinishSession) {
    await finishSession({
      supabase,
      sessionId: session.id,
      status: SESSION_STATUS_COMPLETED,
      endedReason: actionResult.endedReason ?? "flow_end"
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: currentNode.id,
      optionId: option.id,
      eventType: "session_completed",
      payload: {
        reason: actionResult.endedReason ?? "flow_end"
      }
    });
  }
}
async function executeOptionAction(params) {
  const { supabase, clinicId, conversationId, channelConnectionId, bot, channelConnection, session, currentNode, option } = params;
  logStep("execute_option_action", {
    optionId: option.id,
    optionValue: option.option_value,
    optionLabel: option.label,
    actionType: option.action_type,
    nextNodeId: option.next_node_id,
    endSession: option.end_session,
    hasMessageToSend: !!option.message_to_send?.trim()
  });
  const optionMessage = option.message_to_send?.trim();
  if (optionMessage) {
    await sendBotText({
      supabase,
      clinicId,
      channelConnectionId,
      conversationId,
      channelConnection,
      bot,
      text: optionMessage,
      session,
      nodeContext: {
        nodeId: currentNode.id,
        nodeKey: currentNode.node_key,
        nodeType: "option_message"
      }
    });
  }
  // A etiqueta vale para qualquer ação: no editor ela é um extra do botão
  if (option.tag_id || option.action_type === "add_tag") {
    if (option.tag_id) {
      const { error } = await supabase.from("conversation_tags").upsert({
        conversation_id: conversationId,
        tag_id: option.tag_id
      }, {
        onConflict: "conversation_id,tag_id"
      });
      if (error) {
        console.error("add_tag error:", error);
      }
    }
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: option.bot_node_id,
      optionId: option.id,
      eventType: "tag_added",
      payload: {
        tag_id: option.tag_id
      }
    });
  }
  if (option.action_type === "go_to_node" || option.action_type === "send_message" || option.action_type === "add_tag") {
    return null;
  }
  if (option.action_type === "transfer_to_department") {
    const payload = {
      status: STATUS_PENDING,
      assigned_user_id: null,
      ...humanQueueFields(),
      updated_at: new Date().toISOString()
    };
    if (option.target_department_id) {
      payload.department_id = option.target_department_id;
    }
    const { error } = await supabase.from("conversations").update(payload).eq("id", conversationId);
    if (error) {
      console.error("transfer_to_department error:", error);
    }
    await insertConversationEvent(supabase, conversationId, "bot_transferred_to_department", {
      bot_id: bot.id,
      conversation_bot_session_id: session.id,
      option_id: option.id,
      target_department_id: option.target_department_id
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: option.bot_node_id,
      optionId: option.id,
      eventType: "transferred",
      payload: {
        target_department_id: option.target_department_id
      }
    });
    return {
      shouldFinishSession: true,
      endedReason: "handoff"
    };
  }
  if (option.action_type === "handoff_to_human") {
    await handoffConversation(supabase, conversationId, option.target_department_id);
    await insertConversationEvent(supabase, conversationId, "bot_handoff_to_human", {
      bot_id: bot.id,
      conversation_bot_session_id: session.id,
      option_id: option.id,
      target_department_id: option.target_department_id
    });
    await insertBotEvent(supabase, {
      clinicId,
      conversationId,
      botId: bot.id,
      conversationBotSessionId: session.id,
      nodeId: option.bot_node_id,
      optionId: option.id,
      eventType: "human_handoff",
      payload: {
        target_department_id: option.target_department_id
      }
    });
    return {
      shouldFinishSession: true,
      endedReason: "handoff"
    };
  }
  if (option.action_type === "end_flow") {
    await insertConversationEvent(supabase, conversationId, "bot_flow_ended", {
      bot_id: bot.id,
      conversation_bot_session_id: session.id,
      option_id: option.id
    });
    return {
      shouldFinishSession: true,
      endedReason: "flow_end"
    };
  }
  return null;
}
// ---------------------------------------------------------------------------
// Fila dos atendentes
// ---------------------------------------------------------------------------
// Enquanto o bot conduz a conversa ela fica fora da lista "Pendentes"
// (conversations.in_bot_flow). Entra na fila quando o bot passa para uma
// pessoa, desiste, ou quando o cliente escreve e o bot não vai responder.
function humanQueueFields() {
  return {
    in_bot_flow: false,
    // o prazo de 1ª resposta conta a partir do momento em que cai na fila
    first_unanswered_inbound_at: new Date().toISOString(),
    sla_breached_at: null
  };
}
async function hideConversationWhileBotAnswers(supabase, conversationId) {
  const { error } = await supabase.from("conversations").update({
    in_bot_flow: true,
    updated_at: new Date().toISOString()
  }).eq("id", conversationId).eq("status", STATUS_PENDING);
  if (error) {
    console.error("hideConversationWhileBotAnswers error:", error);
  }
}
// Só altera quando a conversa estava com o bot (não gera evento à toa)
async function revealConversation(supabase, conversationId) {
  if (!conversationId) return;
  const { error } = await supabase.from("conversations").update({
    ...humanQueueFields(),
    updated_at: new Date().toISOString()
  }).eq("id", conversationId).eq("in_bot_flow", true);
  if (error) {
    console.error("revealConversation error:", error);
  }
}
async function handoffConversation(supabase, conversationId, departmentId) {
  const payload = {
    status: STATUS_PENDING,
    assigned_user_id: null,
    ...humanQueueFields(),
    updated_at: new Date().toISOString()
  };
  if (departmentId) {
    payload.department_id = departmentId;
  }
  const { error } = await supabase.from("conversations").update(payload).eq("id", conversationId);
  if (error) {
    console.error("handoffConversation error:", error);
    return;
  }
}
async function insertConversationEvent(supabase, conversationId, eventType, metadata) {
  const { error } = await supabase.from("conversation_events").insert({
    conversation_id: conversationId,
    event_type: eventType,
    performed_by: null,
    metadata
  });
  if (error) {
    console.error("insertConversationEvent error:", error);
  }
}
async function sendBotText(params) {
  const { supabase, clinicId, channelConnectionId, conversationId, channelConnection, bot, text, session, nodeContext } = params;
  logStep("send_bot_text_start", {
    clinicId,
    channelConnectionId,
    conversationId,
    nodeContext
  });
  const senderResult = await callBotSenderWhatsApp({
    clinicId,
    channelConnectionId,
    conversationId,
    type: "text",
    text
  });
  const providerMessageId = senderResult.providerMessageId ?? senderResult.data?.providerMessageId ?? null;
  const sentAt = new Date().toISOString();
  const { error: msgErr } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    meta_message_id: providerMessageId,
    direction: DIRECTION_OUTBOUND,
    type: MESSAGE_TYPE_TEXT,
    sender: channelConnection.meta_phone_number_id,
    text,
    payload: {
      provider: channelConnection.provider ?? "meta",
      source: "bot-engine",
      author_type: "bot",
      author_name: bot.name,
      bot: {
        bot_id: bot.id,
        bot_name: bot.name,
        conversation_bot_session_id: session.id,
        node_id: nodeContext.nodeId,
        node_key: nodeContext.nodeKey,
        node_type: nodeContext.nodeType,
        ...nodeContext.aiReply ? {
          ai_reply: true
        } : {},
        ...nodeContext.aiContext ? {
          ai_agenda_context: nodeContext.aiContext
        } : {}
      }
    },
    sent_at: sentAt,
    is_automated: true
  });
  if (msgErr) {
    throw new Error(`Outbound message insert failed: ${msgErr.message}`);
  }
  const { error: convErr } = await supabase.from("conversations").update({
    last_message_at: sentAt,
    last_outbound_at: sentAt,
    updated_at: sentAt,
    closed_at: null
  }).eq("id", conversationId).eq("clinic_id", clinicId);
  if (convErr) {
    console.error("Conversation update after bot send error:", convErr);
  }
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: nodeContext.nodeId,
    eventType: "message_sent",
    payload: {
      node_key: nodeContext.nodeKey,
      node_type: nodeContext.nodeType,
      message_type: "text"
    }
  });
  await touchSession(supabase, session.id);
  logStep("send_bot_text_done", {
    conversationId,
    providerMessageId
  });
}
/** Foto do catálogo (caminho no bucket), com legenda opcional. */ async function sendBotImage(params) {
  const { supabase, clinicId, channelConnectionId, conversationId, channelConnection, bot, session, storagePath, caption, nodeContext } = params;
  const senderResult = await callBotSenderWhatsApp({
    clinicId,
    channelConnectionId,
    conversationId,
    type: MESSAGE_TYPE_IMAGE,
    storagePath,
    text: caption
  });
  const sentAt = new Date().toISOString();
  const { error: msgErr } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    meta_message_id: senderResult.providerMessageId ?? null,
    direction: DIRECTION_OUTBOUND,
    type: MESSAGE_TYPE_IMAGE,
    sender: channelConnection.meta_phone_number_id,
    text: caption,
    media_url: `${SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${storagePath}`,
    media_mime_type: productPhotoMime(storagePath),
    payload: {
      provider: channelConnection.provider ?? "meta",
      source: "bot-engine",
      author_type: "bot",
      author_name: bot.name,
      bot: {
        bot_id: bot.id,
        bot_name: bot.name,
        conversation_bot_session_id: session.id,
        node_id: nodeContext.nodeId,
        node_key: nodeContext.nodeKey,
        node_type: nodeContext.nodeType
      }
    },
    sent_at: sentAt,
    is_automated: true
  });
  // A foto já chegou ao cliente: falha ao gravar não pode fazer mandar de novo
  if (msgErr) console.error("Outbound image insert failed:", msgErr);
  const { error: convErr } = await supabase.from("conversations").update({
    last_message_at: sentAt,
    last_outbound_at: sentAt,
    updated_at: sentAt,
    closed_at: null
  }).eq("id", conversationId).eq("clinic_id", clinicId);
  if (convErr) {
    console.error("Conversation update after bot image send error:", convErr);
  }
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: nodeContext.nodeId,
    eventType: "message_sent",
    payload: {
      node_key: nodeContext.nodeKey,
      node_type: nodeContext.nodeType,
      message_type: MESSAGE_TYPE_IMAGE
    }
  });
  await touchSession(supabase, session.id);
}
async function sendBotInteractive(params) {
  const { supabase, clinicId, channelConnectionId, conversationId, channelConnection, bot, session, interactive, fallbackText, nodeContext } = params;
  logStep("send_bot_interactive_start", {
    clinicId,
    channelConnectionId,
    conversationId,
    interactiveType: interactive.type,
    nodeContext
  });
  const senderResult = await callBotSenderWhatsApp({
    clinicId,
    channelConnectionId,
    conversationId,
    type: "interactive",
    interactive,
    text: fallbackText
  });
  const providerMessageId = senderResult.providerMessageId ?? senderResult.data?.providerMessageId ?? null;
  const sentAt = new Date().toISOString();
  const { error: msgErr } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    meta_message_id: providerMessageId,
    direction: DIRECTION_OUTBOUND,
    type: MESSAGE_TYPE_INTERACTIVE,
    sender: channelConnection.meta_phone_number_id,
    text: fallbackText,
    payload: {
      provider: channelConnection.provider ?? "meta",
      source: "bot-engine",
      author_type: "bot",
      author_name: bot.name,
      interactive,
      bot: {
        bot_id: bot.id,
        bot_name: bot.name,
        conversation_bot_session_id: session.id,
        node_id: nodeContext.nodeId,
        node_key: nodeContext.nodeKey,
        node_type: nodeContext.nodeType,
        ...nodeContext.aiReply ? {
          ai_reply: true
        } : {}
      }
    },
    sent_at: sentAt,
    is_automated: true
  });
  if (msgErr) {
    throw new Error(`Outbound interactive insert failed: ${msgErr.message}`);
  }
  const { error: convErr } = await supabase.from("conversations").update({
    last_message_at: sentAt,
    last_outbound_at: sentAt,
    updated_at: sentAt,
    closed_at: null
  }).eq("id", conversationId).eq("clinic_id", clinicId);
  if (convErr) {
    console.error("Conversation update after bot interactive send error:", convErr);
  }
  await insertBotEvent(supabase, {
    clinicId,
    conversationId,
    botId: bot.id,
    conversationBotSessionId: session.id,
    nodeId: nodeContext.nodeId,
    eventType: "message_sent",
    payload: {
      node_key: nodeContext.nodeKey,
      node_type: nodeContext.nodeType,
      message_type: "interactive",
      interactive_type: interactive.type
    }
  });
  await touchSession(supabase, session.id);
  logStep("send_bot_interactive_done", {
    conversationId,
    providerMessageId,
    interactiveType: interactive.type
  });
}
async function callBotSenderWhatsApp(params) {
  const url = `${SUPABASE_URL}/functions/v1/bot-sender-whatsapp`;
  const payload = params.type === "interactive" ? {
    clinicId: params.clinicId,
    channelConnectionId: params.channelConnectionId,
    conversationId: params.conversationId,
    type: "interactive",
    interactive: params.interactive,
    text: params.text
  } : params.type === MESSAGE_TYPE_IMAGE ? {
    clinicId: params.clinicId,
    channelConnectionId: params.channelConnectionId,
    conversationId: params.conversationId,
    type: MESSAGE_TYPE_IMAGE,
    storagePath: params.storagePath,
    text: params.text
  } : {
    clinicId: params.clinicId,
    channelConnectionId: params.channelConnectionId,
    conversationId: params.conversationId,
    type: "text",
    text: params.text
  };
  logStep("calling_bot_sender_whatsapp", {
    url,
    type: params.type,
    clinicId: params.clinicId,
    channelConnectionId: params.channelConnectionId,
    conversationId: params.conversationId,
    hasText: !!params.text,
    interactiveType: params.interactive?.type ?? null
  });
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-internal-secret": INTERNAL_BOT_SECRET
    },
    body: JSON.stringify(payload)
  });
  const rawText = await resp.text();
  logStep("bot_sender_whatsapp_response", {
    status: resp.status,
    ok: resp.ok
  });
  if (!resp.ok) {
    throw new Error(`bot-sender-whatsapp failed: ${resp.status} ${rawText}`);
  }
  try {
    return rawText ? JSON.parse(rawText) : {
      ok: true
    };
  } catch  {
    return {
      ok: true
    };
  }
}
