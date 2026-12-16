"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import {
  isSlaBreached,
  type Conversation,
  type Channel,
  type Tag,
} from "../types";
import { useAuth } from "../contexts/AuthContext";
import { useClinic } from "../contexts/ClinicContext";
import { DELETED_MESSAGE_TEXT } from "./useMessages";
import { CONVERSATION_GROUP_SELECT, conversationGroupOf, groupConversationFields } from "../utils/whatsappGroup";
import {
  conversationConnectionLabel,
  isConnectionRemoved,
} from "../lib/whatsappConnections";
import { playMessageSound } from "../modules/notifications/notificationSounds";
import { isVideoFile } from "../lib/videoFile";

// Quanto tempo esperar a conversa nova aparecer na lista para tocar o som
const NEW_CONVERSATION_SOUND_WINDOW_MS = 10000;

// Conversa aguardando o rodízio fica fora de "Pendentes" no máximo por este
// tempo: se a distribuição travar, ela aparece na fila e ninguém perde o cliente
const DISTRIBUTION_GRACE_MS = 30000;

// Chegou a um setor com rodízio e o atendente da vez ainda não foi escolhido
// (com o bot conduzindo, ela fica na aba do bot)
const awaitingDistributionOf = (row: any) =>
  row?.distribution_pending === true &&
  row?.in_bot_flow !== true &&
  row?.status === "pending";

type UseConversationsOptions = {
  status?: string;
  channel?: string;
  /** Conversas na tela agora: a da tela cheia e as caixas flutuantes expandidas. */
  activeConversationIds?: string[];
};

const NO_IDS: string[] = [];

type DbMessage = {
  id: string;
  conversation_id: string;
  direction: string | null;
  text: string | null;
  sent_at: string | null;
  type?: string | null;
  payload?: any;
  created_at?: string | null;
  deleted_at?: string | null;
};

// Conversa de outro atendente (a que você foi adicionado conta como sua)
const isAssignedToOther = (conversation: Conversation, userId: string) =>
  !!conversation.assignedTo &&
  conversation.assignedTo !== userId &&
  !conversation.isParticipant;

export function useConversations(options: UseConversationsOptions = {}) {
  const { authUser, loading: authLoading } = useAuth();
  const { clinicId, membership, can } = useClinic();
  // Admin acompanha todas as conversas da empresa, inclusive as de outros atendentes
  const seesAllConversations = can("conversations.all");

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<any>(null);

  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  // Primeira mensagem de conversas que ainda não estão na lista
  const newConversationSoundsRef = useRef(new Map<string, number>());

  const lastRefetchAtRef = useRef(0);
  const refetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didInitialLoadRef = useRef(false);
  const fetchSeqRef = useRef(0);
  // Conversas a que você foi adicionado (podem ser de outro setor)
  const participantConversationIdsRef = useRef<Set<string>>(new Set());

  const activeConversationIds = options.activeConversationIds ?? NO_IDS;
  const activeConversationIdsRef = useRef(activeConversationIds);
  activeConversationIdsRef.current = activeConversationIds;

  // Leituras feitas neste aparelho. Enquanto o servidor não confirma (pending)
  // ou se confirmou depois que uma contagem foi pedida (confirmedAt), essa
  // contagem ainda não enxergava a leitura e não pode sobrescrever o estado local.
  const readMarksRef = useRef(
    new Map<string, { pending: number; confirmedAt: number }>(),
  );

  // O atendente está com esta conversa aberta e com o app na tela
  const isViewing = (conversationId: string) =>
    activeConversationIdsRef.current.includes(conversationId) &&
    document.visibilityState === "visible";

  const parsePayload = (raw: any) => {
    if (!raw) return {};
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw);
      } catch {
        return {};
      }
    }
    return raw ?? {};
  };

  const detectMediaType = (
    msg?: {
      type?: string | null;
      payload?: any;
      media_mime_type?: string | null;
      filename?: string | null;
    },
    payload?: any,
  ): Conversation["lastMessageType"] => {
    const parsedPayload = payload ?? parsePayload(msg?.payload);
    const directType = msg?.type ?? parsedPayload?.type;

    // Vídeo fica gravado como documento: vale o tipo do arquivo
    if (
      (directType === "document" || directType === "video") &&
      isVideoFile(msg?.media_mime_type, msg?.filename)
    ) {
      return "video";
    }
    const candidate =
      parsedPayload?.message ?? parsedPayload?.messages?.[0] ?? parsedPayload;

    const hasMedia = (key: string) =>
      directType === key ||
      candidate?.[key] ||
      parsedPayload?.[key] ||
      parsedPayload?.data?.[key];

    if (hasMedia("image")) return "image";
    if (hasMedia("audio")) return "audio";
    if (hasMedia("sticker")) return "sticker";
    if (hasMedia("video")) return "video";
    if (hasMedia("document")) return "document";

    if (directType) return directType as Conversation["lastMessageType"];
    return "text";
  };

  const getPreview = (msg?: {
    text: string | null;
    type?: string | null;
    payload?: any;
    deleted_at?: string | null;
    media_mime_type?: string | null;
    filename?: string | null;
  }) => {
    if (!msg) {
      return { text: "", type: "text" as Conversation["lastMessageType"] };
    }

    // Mensagem apagada não expõe o conteúdo na prévia
    if (msg.deleted_at) {
      return {
        text: DELETED_MESSAGE_TEXT,
        type: "text" as Conversation["lastMessageType"],
      };
    }

    const payload = parsePayload(msg.payload);
    const kind = detectMediaType(msg, payload);
    const text = msg.text ?? "";

    const fallback =
      kind === "image"
        ? "Imagem"
        : kind === "audio"
          ? "Áudio"
          : kind === "sticker"
            ? "Figurinha"
            : kind === "video"
              ? "Vídeo"
              : kind === "document"
                ? "Documento"
                : "Mensagem";

    return {
      text: text || fallback,
      type: kind,
    };
  };

  const getAccessibleDepartmentIds = useCallback(async (): Promise<string[]> => {
    if (!clinicId || !authUser) return [];

    const { data, error } = await supabase
      .from("department_members")
      .select("department_id")
      .eq("clinic_user_id", authUser.id);

    if (!error) {
      const ids = (data ?? []).map((r: any) => r.department_id).filter(Boolean);
      if (ids.length > 0) return ids;
    }

    return membership?.department_id ? [membership.department_id] : [];
  }, [authUser, clinicId, membership?.department_id]);

  const getAccessibleDeptIdsRef = useRef(getAccessibleDepartmentIds);
  useEffect(() => {
    getAccessibleDeptIdsRef.current = getAccessibleDepartmentIds;
  }, [getAccessibleDepartmentIds]);

  const scheduleRefetch = useCallback((fetcher: () => void) => {
    const cooldownMs = 2500;
    const now = Date.now();
    const elapsed = now - lastRefetchAtRef.current;

    if (elapsed >= cooldownMs) {
      lastRefetchAtRef.current = now;
      fetcher();
      return;
    }

    if (refetchTimeoutRef.current) return;

    refetchTimeoutRef.current = setTimeout(() => {
      lastRefetchAtRef.current = Date.now();
      refetchTimeoutRef.current = null;
      fetcher();
    }, cooldownMs - elapsed);
  }, []);

  const conversationsLengthRef = useRef(0);
  useEffect(() => {
    conversationsLengthRef.current = conversations.length;
  }, [conversations.length]);

  const fetchConversations = useCallback(
    async (opts?: { reason?: "initial" | "refetch" }) => {
      const reason =
        opts?.reason ?? (didInitialLoadRef.current ? "refetch" : "initial");
      const fetchSeq = ++fetchSeqRef.current;

      if (!authUser || !clinicId) {
        setConversations([]);
        setError(null);
        setLoading(true);
        return;
      }

      const shouldShowHardLoading =
        reason === "initial" &&
        !didInitialLoadRef.current &&
        conversationsLengthRef.current === 0;

      if (shouldShowHardLoading) setLoading(true);
      else setRefreshing(true);

      setError(null);

      try {
        const [accessibleDepartmentIds, participantConversationIds] =
          await Promise.all([
            seesAllConversations ? [] : getAccessibleDepartmentIds(),
            (async () => {
              const { data, error } = await supabase
                .from("conversation_participants")
                .select("conversation_id")
                .eq("clinic_id", clinicId)
                .eq("user_id", authUser.id);
              if (error) {
                console.warn("Erro ao buscar conversas compartilhadas:", error);
                return [] as string[];
              }
              return ((data as any[]) ?? []).map((r) => String(r.conversation_id));
            })(),
          ]);
        participantConversationIdsRef.current = new Set(participantConversationIds);

        const baseSelect = `
          id,
          status,
          channel,
          channel_connections (
            id,
            provider,
            display_name,
            connected_phone,
            connected_name,
            archived_at
          ),
          last_message_at,
          created_at,
          department_id,
          assigned_user_id,
          in_bot_flow,
          distribution_pending,
          sla_breached_at,
          first_unanswered_inbound_at,
          contacts:contact_id (*),
          ${CONVERSATION_GROUP_SELECT},
          messages (
            id,
            text,
            sent_at,
            created_at,
            direction,
            type,
            media_mime_type,
            filename,
            payload,
            deleted_at
          ),
          conversation_tags (
            tag_id,
            tags (
              id,
              name,
              color
            )
          )
        `;

        const makeBase = (byDepartment = true) => {
          let q = supabase
            .from("conversations")
            .select(baseSelect)
            .eq("clinic_id", clinicId);
          if (!seesAllConversations && byDepartment) {
            q = q.in("department_id", accessibleDepartmentIds);
          }
          return q
            .neq("status", "closed")
            .order("last_message_at", { ascending: false })
            // Só a última mensagem de cada conversa (prévia na lista)
            .order("sent_at", { referencedTable: "messages", ascending: false })
            .limit(1, { referencedTable: "messages" });
        };

        const applyChannel = (q: any) =>
          options.channel ? q.eq("channel", options.channel) : q;

        const nothing = Promise.resolve({ data: [] as any[], error: null });
        const wantsOpen = !options.status || options.status === "open";
        const wantsPending = !options.status || options.status === "pending";

        // Em atendimento: admin vê as de todos; atendente vê as dele, de
        // qualquer setor (a conversa transferida para uma pessoa continua no
        // setor de origem)
        const openPromise = !wantsOpen
          ? nothing
          : seesAllConversations
            ? applyChannel(makeBase()).eq("status", "open")
            : applyChannel(makeBase(false))
                .eq("status", "open")
                .eq("assigned_user_id", authUser.id);

        // Fila: só a dos setores do atendente
        const pendingPromise =
          wantsPending &&
          (seesAllConversations || accessibleDepartmentIds.length > 0)
            ? applyChannel(makeBase()).eq("status", "pending")
            : nothing;

        // Em atendimento com você adicionado: entram na aba "abertas" de
        // qualquer setor (quem vê todas já recebe essas conversas)
        const sharedOpenPromise =
          wantsOpen && !seesAllConversations && participantConversationIds.length > 0
            ? applyChannel(makeBase(false))
                .eq("status", "open")
                .in("id", participantConversationIds)
            : nothing;

        const [openRes, pendingRes, sharedRes] = await Promise.all([
          openPromise,
          pendingPromise,
          sharedOpenPromise,
        ]);

        if (openRes.error) throw openRes.error;
        if (pendingRes.error) throw pendingRes.error;
        if (sharedRes.error) throw sharedRes.error;

        const byId = new Map<string, any>();
        (openRes.data ?? []).forEach((r: any) => byId.set(r.id, r));
        (pendingRes.data ?? []).forEach((r: any) => byId.set(r.id, r));
        (sharedRes.data ?? []).forEach((r: any) => byId.set(r.id, r));
        const data: any[] = Array.from(byId.values());

        data.sort(
          (a, b) =>
            new Date(b.last_message_at ?? 0).getTime() -
            new Date(a.last_message_at ?? 0).getTime(),
        );

        let mapped: Conversation[] =
          data?.map((row: any) => {
            const messages = (row.messages as any[]) ?? [];

            const last = messages
              .slice()
              .sort(
                (a, b) =>
                  new Date(b.sent_at ?? b.created_at ?? 0).getTime() -
                  new Date(a.sent_at ?? a.created_at ?? 0).getTime(),
              )[0];

            const preview = getPreview(last);

            const rawContacts: any = row.contacts;
            const contactRow = Array.isArray(rawContacts)
              ? rawContacts[0]
              : rawContacts;

            const contactAvatar =
              contactRow?.avatar ??
              contactRow?.avatar_url ??
              contactRow?.photo_url ??
              contactRow?.profile_pic_url ??
              contactRow?.image_url;

            const ct = (row.conversation_tags as any[]) ?? [];
            const tags: Tag[] = ct
              .map((x) => x.tags)
              .flat()
              .filter(Boolean)
              .map((t: any) => ({
                id: t.id,
                name: t.name,
                color: t.color ?? "#0A84FF",
              }));

            return {
              id: row.id,
              departmentId: row.department_id ?? undefined,
              channel: row.channel as Channel,
              status: row.status,
              provider: row.channel_connections?.provider,
              connectionId: row.channel_connections?.id ?? undefined,
              connectionLabel: conversationConnectionLabel(row.channel_connections),
              connectionRemoved: isConnectionRemoved(row.channel_connections),
              contactId: contactRow?.id ?? undefined,
              contactName:
                contactRow?.name ?? contactRow?.phone ?? "Contato sem nome",
              contactNumber: contactRow?.phone ?? "",
              contactAvatar: contactAvatar ?? undefined,
              // Grupo: nome e foto do grupo no lugar do contato
              ...(conversationGroupOf(row)
                ? groupConversationFields(conversationGroupOf(row)!)
                : {}),

              lastMessage: preview.text,
              lastMessageType: preview.type,
              lastMessageId: last?.id ?? undefined,
              lastTimestamp:
                last?.sent_at ?? row.last_message_at ?? row.created_at ?? "",

              unreadCount: 0,

              tags,
              assignedTo: row.assigned_user_id ?? undefined,
              isParticipant: participantConversationIdsRef.current.has(row.id),
              inBotFlow: row.in_bot_flow === true,
              awaitingDistribution: awaitingDistributionOf(row),
              slaBreached: isSlaBreached(row),
            };
          }) ?? [];

        const ids = mapped.map((c) => c.id).filter(Boolean);
        const countsRequestedAt = Date.now();

        if (ids.length > 0) {
          const { data: counts, error: countsError } = await supabase.rpc(
            "get_unread_counts",
            { p_user_id: authUser.id, p_conversation_ids: ids },
          );

          if (countsError) throw countsError;

          const countMap = new Map<string, number>();
          (counts ?? []).forEach((r: any) => {
            countMap.set(
              String(r.conversation_id),
              Number(r.unread_count ?? 0),
            );
          });

          // Conversa de outro atendente: quem vê todas (admin) acompanha o
          // que o responsável ainda não leu
          const assigneeIds = seesAllConversations
            ? mapped
                .filter((c) => !c.inBotFlow && isAssignedToOther(c, authUser.id))
                .map((c) => c.id)
            : [];
          const assigneeCountMap = new Map<string, number>();
          if (assigneeIds.length > 0) {
            const { data: assigneeCounts, error: assigneeError } =
              await supabase.rpc("get_assignee_unread_counts", {
                p_conversation_ids: assigneeIds,
              });
            // Sem a contagem do responsável, a bolinha só não aparece
            if (assigneeError) {
              console.warn("get_assignee_unread_counts falhou:", assigneeError);
            }
            (assigneeCounts ?? []).forEach((r: any) => {
              assigneeCountMap.set(
                String(r.conversation_id),
                Number(r.unread_count ?? 0),
              );
            });
          }

          mapped = mapped.map((c) => {
            // A que está com o bot ainda não entrou na fila
            if (c.inBotFlow) return { ...c, unreadCount: 0, unreadByAssignee: false };
            if (isAssignedToOther(c, authUser.id)) {
              return {
                ...c,
                unreadCount: seesAllConversations
                  ? (assigneeCountMap.get(c.id) ?? 0)
                  : 0,
                unreadByAssignee: seesAllConversations,
              };
            }
            return {
              ...c,
              unreadCount: countMap.get(c.id) ?? 0,
              unreadByAssignee: false,
            };
          });
        }

        // Uma busca mais nova já foi disparada: este resultado está defasado
        if (fetchSeq !== fetchSeqRef.current) return;

        newConversationSoundsRef.current.forEach((arrivedAt, conversationId) => {
          // Aguardando o rodízio: o som espera saber para quem ela vai
          if (
            mapped.some(
              (c) =>
                c.id === conversationId &&
                c.unreadCount > 0 &&
                !c.awaitingDistribution,
            )
          ) {
            playMessageSound();
            newConversationSoundsRef.current.delete(conversationId);
          } else if (Date.now() - arrivedAt > NEW_CONVERSATION_SOUND_WINDOW_MS) {
            newConversationSoundsRef.current.delete(conversationId);
          }
        });

        setConversations((prev) => {
          const prevById = new Map(prev.map((c) => [c.id, c]));

          return mapped.map((c) => {
            const mark = readMarksRef.current.get(c.id);
            if (!mark) return c;

            if (mark.pending === 0 && mark.confirmedAt < countsRequestedAt) {
              readMarksRef.current.delete(c.id);
              return c;
            }

            return { ...c, unreadCount: prevById.get(c.id)?.unreadCount ?? 0 };
          });
        });
      } catch (err: any) {
        console.error("Erro ao buscar conversas (mantendo estado anterior):", err);
        setError(err);
        // Proteção essencial: não limpamos mais as conversas da tela se houver um erro de infraestrutura temporário.
      } finally {
        // Busca defasada não mexe no loading: a mais nova ainda está em curso
        if (fetchSeq === fetchSeqRef.current) {
          didInitialLoadRef.current = true;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      authUser,
      clinicId,
      seesAllConversations,
      getAccessibleDepartmentIds,
      options.status,
      options.channel,
    ],
  );

  const scheduleRefetchStable = useCallback(() => {
    scheduleRefetch(() => fetchConversations({ reason: "refetch" }));
  }, [fetchConversations, scheduleRefetch]);

  const scheduleRefetchRef = useRef(scheduleRefetchStable);
  useEffect(() => {
    scheduleRefetchRef.current = scheduleRefetchStable;
  }, [scheduleRefetchStable]);

  // realtime: tags
  useEffect(() => {
    if (!authUser) return;

    const reloadTagForConversation = async (conversationId: string) => {
      const { data, error } = await supabase
        .from("conversation_tags")
        .select("tags(id,name,color)")
        .eq("conversation_id", conversationId);

      if (error) {
        console.warn("[RT] erro ao recarregar tags:", error);
        return;
      }

      const tags: Tag[] = ((data as any[]) ?? [])
        .map((r) => r.tags)
        .flat()
        .filter(Boolean)
        .map((t: any) => ({
          id: t.id,
          name: t.name,
          color: t.color ?? "#0A84FF",
        }));

      setConversations((current) => {
        const idx = current.findIndex((c) => c.id === conversationId);
        if (idx === -1) {
          scheduleRefetchRef.current();
          return current;
        }

        const clone = [...current];
        clone[idx] = { ...clone[idx], tags };
        return clone;
      });
    };

    const channel = supabase
      .channel("inbox-conversation-tags-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversation_tags" },
        (payload) => {
          const conversationId =
            (payload.new as any)?.conversation_id ??
            (payload.old as any)?.conversation_id;

          if (!conversationId) return;
          reloadTagForConversation(conversationId);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [authUser]);

  // realtime: update conversations
  useEffect(() => {
    if (!authUser || !clinicId) return;

    let active = true;
    let rtChannel: any = null;

    const initConversationsUpdateChannel = async () => {
      const accessibleDepartmentIds = seesAllConversations
        ? []
        : await getAccessibleDeptIdsRef.current();
      if (!active) return;

      const filter = `clinic_id=eq.${clinicId}`;

      rtChannel = supabase
        .channel(`inbox-conversations-updates:${clinicId}`)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "conversations",
            filter,
          },
          (payload) => {
            const nextRow = payload.new as any;
            const prevRow = payload.old as any;

            const conversationId = String(nextRow?.id ?? prevRow?.id ?? "");
            if (!conversationId) return;

            const nextDept = nextRow?.department_id
              ? String(nextRow.department_id)
              : null;

            // De outro setor só interessa a conversa que é (ou era) sua ou
            // a que você foi adicionado
            const mineNowOrBefore =
              nextRow?.assigned_user_id === authUser.id ||
              prevRow?.assigned_user_id === authUser.id;
            if (
              !seesAllConversations &&
              nextDept &&
              !accessibleDepartmentIds.includes(nextDept) &&
              !mineNowOrBefore &&
              !participantConversationIdsRef.current.has(conversationId)
            ) {
              return;
            }

            setConversations((current) => {
              const idx = current.findIndex((c) => c.id === conversationId);

              if (String(nextRow?.status) === "closed") {
                if (idx === -1) return current;
                const clone = [...current];
                clone.splice(idx, 1);
                return clone;
              }

              if (idx === -1) {
                scheduleRefetchRef.current();
                return current;
              }

              const old = current[idx];
              const inBotFlow = nextRow?.in_bot_flow === true;

              // Saiu do bot: a contagem de não lidas passa a valer
              if (old.inBotFlow && !inBotFlow) scheduleRefetchRef.current();

              const updated: Conversation = {
                ...old,
                status: nextRow?.status ?? old.status,
                departmentId: nextDept ?? old.departmentId,
                assignedTo: nextRow?.assigned_user_id ?? undefined,
                inBotFlow,
                awaitingDistribution:
                  nextRow && "distribution_pending" in nextRow
                    ? awaitingDistributionOf(nextRow)
                    : old.awaitingDistribution,
                unreadCount: inBotFlow ? 0 : old.unreadCount,
                slaBreached: isSlaBreached(nextRow ?? {}),
                lastTimestamp:
                  nextRow?.last_message_at ?? old.lastTimestamp ?? undefined,
              };

              const clone = [...current];
              clone[idx] = updated;

              clone.sort(
                (a, b) =>
                  new Date(b.lastTimestamp ?? 0).getTime() -
                  new Date(a.lastTimestamp ?? 0).getTime(),
              );

              return clone;
            });

            if (
              String(prevRow?.status ?? "") !== String(nextRow?.status ?? "") ||
              String(prevRow?.assigned_user_id ?? "") !==
                String(nextRow?.assigned_user_id ?? "")
            ) {
              scheduleRefetchRef.current();
            }
          },
        )
        .subscribe();
    };

    initConversationsUpdateChannel();

    return () => {
      active = false;
      if (rtChannel) supabase.removeChannel(rtChannel);
    };
  }, [authUser, clinicId, seesAllConversations]);

  // realtime: você foi adicionado a uma conversa (ou saiu dela)
  useEffect(() => {
    if (!authUser || !clinicId) return;

    const channel = supabase
      .channel(`inbox-conversation-participants:${authUser.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversation_participants" },
        (payload) => {
          const userId =
            (payload.new as any)?.user_id ?? (payload.old as any)?.user_id;
          if (userId && userId !== authUser.id) return;
          scheduleRefetchRef.current();
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [authUser, clinicId]);

  // realtime: o responsável leu a conversa (admin vê a bolinha dele sumir)
  useEffect(() => {
    if (!authUser || !clinicId || !seesAllConversations) return;

    const onRead = (payload: any) => {
      const row = payload.new as { conversation_id?: string; user_id?: string };
      if (!row?.conversation_id || !row.user_id) return;
      setConversations((current) =>
        current.some(
          (c) =>
            c.id === row.conversation_id &&
            c.unreadByAssignee &&
            c.assignedTo === row.user_id &&
            c.unreadCount > 0,
        )
          ? current.map((c) =>
              c.id === row.conversation_id ? { ...c, unreadCount: 0 } : c,
            )
          : current,
      );
    };

    const filter = `clinic_id=eq.${clinicId}`;
    const channel = supabase
      .channel(`inbox-conversation-reads:${clinicId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "conversation_reads", filter },
        onRead,
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "conversation_reads", filter },
        onRead,
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [authUser, clinicId, seesAllConversations]);

  // inicial
  useEffect(() => {
    if (authLoading) {
      if (!didInitialLoadRef.current && conversationsLengthRef.current === 0) {
        setLoading(true);
      }
      return;
    }

    fetchConversations({ reason: "initial" });
  }, [authLoading, fetchConversations]);

  useEffect(() => {
    return () => {
      if (refetchTimeoutRef.current) clearTimeout(refetchTimeoutRef.current);
    };
  }, []);

  // realtime: mensagem nova
  useEffect(() => {
    if (!authUser) return;

    const channel = supabase
      .channel("inbox-conversations-realtime")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
        },
        (payload) => {
          const msg = payload.new as DbMessage;
          if (!msg) return;

          const isInbound = msg.direction === "inbound";
          // Mensagem chegando na conversa que está aberta na tela já nasce lida
          const viewing = isInbound && isViewing(msg.conversation_id);

          // Toca nas mesmas mensagens que contam como não lidas
          if (isInbound && !viewing) {
            const known = conversationsRef.current.find((c) => c.id === msg.conversation_id);
            if (!known) {
              newConversationSoundsRef.current.set(msg.conversation_id, Date.now());
            } else if (
              !known.inBotFlow &&
              !known.awaitingDistribution &&
              !isAssignedToOther(known, authUser.id)
            ) {
              playMessageSound();
            }
          }

          setConversations((current) => {
            const idx = current.findIndex((c) => c.id === msg.conversation_id);
            if (idx === -1) {
              // Só consulta o banco de dados se for uma mensagem de um cliente novo que não está na lista!
              if (isInbound) scheduleRefetchRef.current();
              return current;
            }

            const old = current[idx];
            const preview = getPreview(msg as any);

            const updated: Conversation = {
              ...old,
              lastMessage: preview.text || old.lastMessage,
              lastMessageType: preview.type ?? old.lastMessageType,
              lastMessageId: msg.id,
              lastTimestamp: msg.sent_at ?? msg.created_at ?? old.lastTimestamp,
              // Conversa de outro atendente vista pelo admin: soma até o
              // responsável ler, mesmo com o admin olhando
              unreadCount:
                isInbound &&
                !old.inBotFlow &&
                (old.unreadByAssignee ||
                  (!viewing && !isAssignedToOther(old, authUser.id)))
                  ? (old.unreadCount ?? 0) + 1
                : (old.unreadCount ?? 0),
            };

            const clone = [...current];
            clone[idx] = updated;

            clone.sort(
              (a, b) =>
                new Date(b.lastTimestamp ?? 0).getTime() -
                new Date(a.lastTimestamp ?? 0).getTime(),
            );

            return clone;
          });

          // 🚀 SEGUNDA PROTEÇÃO: Só agenda refetch no banco se a mensagem for de entrada.
          // Mensagens enviadas pelo disparo (outbound) já atualizaram o estado local acima.
          if (isInbound) {
            if (viewing) markAsReadRef.current(msg.conversation_id);
            scheduleRefetchRef.current();
          }
        },
      )
      // Mensagem apagada ou editada: se era a última da conversa, a prévia acompanha
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
        },
        (payload) => {
          const msg = payload.new as DbMessage & { edited_at?: string | null };
          if (!msg?.deleted_at && !msg?.edited_at) return;

          setConversations((current) => {
            const idx = current.findIndex(
              (c) => c.id === msg.conversation_id && c.lastMessageId === msg.id,
            );
            if (idx === -1) return current;

            const preview = getPreview(msg);
            if (current[idx].lastMessage === preview.text) return current;

            const clone = [...current];
            clone[idx] = {
              ...clone[idx],
              lastMessage: preview.text,
              lastMessageType: preview.type,
            };
            return clone;
          });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [authUser]);

  const markAsRead = useCallback(
    async (conversationId: string) => {
      if (!authUser) return;

      // Admin abrindo a conversa de outro atendente: a leitura dele fica
      // registrada, mas a bolinha (do responsável) continua
      const target = conversationsRef.current.find((c) => c.id === conversationId);
      if (target?.unreadByAssignee) {
        const { error } = await supabase.rpc("mark_conversation_read", {
          p_conversation_id: conversationId,
          p_user_id: authUser.id,
        });
        if (error) console.warn("mark_conversation_read falhou:", error);
        return;
      }

      const marks = readMarksRef.current;
      const mark = marks.get(conversationId) ?? { pending: 0, confirmedAt: 0 };
      mark.pending += 1;
      marks.set(conversationId, mark);

      setConversations((current) =>
        current.some((c) => c.id === conversationId && c.unreadCount > 0)
          ? current.map((c) =>
              c.id === conversationId ? { ...c, unreadCount: 0 } : c,
            )
          : current,
      );

      const { error } = await supabase.rpc("mark_conversation_read", {
        p_conversation_id: conversationId,
        p_user_id: authUser.id,
      });

      mark.pending -= 1;

      if (error) {
        console.warn("mark_conversation_read falhou:", error);
        // Sem confirmação, a contagem do servidor volta a valer
        if (mark.pending === 0 && mark.confirmedAt === 0) {
          marks.delete(conversationId);
        }
        scheduleRefetchRef.current();
        return;
      }

      mark.confirmedAt = Date.now();
    },
    [authUser],
  );

  const markAsReadRef = useRef(markAsRead);
  useEffect(() => {
    markAsReadRef.current = markAsRead;
  }, [markAsRead]);

  // Abrir a conversa por qualquer caminho (lista, link direto, notificação)
  // marca como lida; voltar para o app com ela aberta, também.
  // Com várias caixas abertas, só as que acabaram de entrar na tela são
  // marcadas: abrir uma caixa nova não marca de novo as outras
  const markedOnScreenRef = useRef<{
    markAsRead: typeof markAsRead | null;
    ids: Set<string>;
  }>({ markAsRead: null, ids: new Set() });
  useEffect(() => {
    const previous = markedOnScreenRef.current;
    // Usuário mudou (markAsRead novo): as marcações anteriores não valem
    const alreadyMarked =
      previous.markAsRead === markAsRead ? previous.ids : new Set<string>();
    markedOnScreenRef.current = {
      markAsRead,
      ids: new Set(activeConversationIds),
    };
    if (document.visibilityState === "visible") {
      for (const id of activeConversationIds) {
        if (!alreadyMarked.has(id)) markAsRead(id);
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      for (const id of activeConversationIds) markAsRead(id);
      // O realtime pode ter perdido eventos com o app em segundo plano
      scheduleRefetchRef.current();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [activeConversationIds, markAsRead]);

  // Desde quando cada conversa está aguardando o rodízio neste aparelho.
  // Passado o prazo, ela volta a contar como pendente comum.
  const awaitingSinceRef = useRef(new Map<string, number>());
  const [graceTick, setGraceTick] = useState(0);

  const visibleConversations = useMemo(() => {
    const now = Date.now();
    const since = awaitingSinceRef.current;
    const awaitingIds = new Set<string>();
    const result = conversations.map((c) => {
      if (!c.awaitingDistribution) return c;
      awaitingIds.add(c.id);
      const first = since.get(c.id) ?? now;
      since.set(c.id, first);
      return now - first >= DISTRIBUTION_GRACE_MS
        ? { ...c, awaitingDistribution: false }
        : c;
    });
    for (const id of Array.from(since.keys())) {
      if (!awaitingIds.has(id)) since.delete(id);
    }
    return result;
    // graceTick: reavalia quando o prazo de alguma conversa vence
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, graceTick]);

  useEffect(() => {
    const now = Date.now();
    let nextExpiry = Infinity;
    visibleConversations.forEach((c) => {
      if (!c.awaitingDistribution) return;
      const first = awaitingSinceRef.current.get(c.id);
      if (first !== undefined) {
        nextExpiry = Math.min(nextExpiry, first + DISTRIBUTION_GRACE_MS);
      }
    });
    if (nextExpiry === Infinity) return;
    const timer = setTimeout(
      () => setGraceTick((t) => t + 1),
      Math.max(0, nextExpiry - now) + 50,
    );
    return () => clearTimeout(timer);
  }, [visibleConversations]);

  // Totais: só o que quem está vendo tem para ler (a bolinha das conversas
  // de outros atendentes, no admin, é do responsável e fica de fora)
  const totalUnreadCount = useMemo(() => {
    return visibleConversations
      .filter((conv) => !conv.awaitingDistribution && !conv.unreadByAssignee)
      .reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);
  }, [visibleConversations]);

  const totalUnreadOpen = useMemo(() => {
    return visibleConversations
      .filter((conv) => conv.status === "open" && !conv.unreadByAssignee)
      .reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);
  }, [visibleConversations]);

  const totalUnreadPending = useMemo(() => {
    return visibleConversations
      .filter(
        (conv) =>
          conv.status === "pending" &&
          !conv.inBotFlow &&
          !conv.awaitingDistribution &&
          !conv.unreadByAssignee,
      )
      .reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);
  }, [visibleConversations]);

  return {
    conversations: visibleConversations,
    loading,
    refreshing,
    error,
    totalUnreadCount,
    totalUnreadOpen,
    totalUnreadPending,
    refetch: () => fetchConversations({ reason: "refetch" }),
    markAsRead,
  };
}