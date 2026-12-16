/**
 * Atendentes adicionados a uma conversa (tabela conversation_participants).
 *
 * Eles respondem junto com o responsável (assigned_user_id). Só o
 * responsável ou quem atende todos os setores adiciona e remove; o próprio
 * participante pode sair. A lista é limpa pelo banco ao transferir, voltar
 * para a fila ou finalizar (trigger conversations_clear_participants).
 */

/** A pessoa foi adicionada a esta conversa? Em caso de erro, não. */
export async function isConversationParticipant(admin, conversationId: string, userId: string): Promise<boolean> {
  if (!conversationId || !userId) return false;
  const { data, error } = await admin
    .from("conversation_participants")
    .select("id")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("participants.check_failed", conversationId, error);
    return false;
  }
  return !!data;
}

/** user_ids dos participantes da conversa (lista vazia em caso de erro). */
export async function listConversationParticipantIds(admin, conversationId: string): Promise<string[]> {
  const { data, error } = await admin
    .from("conversation_participants")
    .select("user_id")
    .eq("conversation_id", conversationId);
  if (error) {
    console.error("participants.list_failed", conversationId, error);
    return [];
  }
  return (data ?? []).map((row) => row.user_id).filter(Boolean);
}

/**
 * Quem responde numa conversa atribuída: o responsável, os atendentes
 * adicionados e quem vê todas as conversas (admin e cargos com
 * conversations.all), que entram a qualquer momento sem se adicionar.
 * Em caso de erro, não.
 */
export async function canReplyAssignedConversation(
  admin,
  conversation: { id: string; clinic_id: string; assigned_user_id: string | null },
  userId: string,
): Promise<boolean> {
  if (!userId || !conversation?.id) return false;
  if (conversation.assigned_user_id === userId) return true;
  if (await isConversationParticipant(admin, conversation.id, userId)) return true;
  const { data, error } = await admin.rpc("clinic_user_has_permission", {
    p_user_id: userId,
    p_clinic_id: conversation.clinic_id,
    p_permission: "conversations.all",
  });
  if (error) {
    console.error("participants.permission_failed", conversation.id, error);
    return false;
  }
  return data === true;
}
