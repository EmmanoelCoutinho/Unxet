export type Channel = "whatsapp" | "instagram" | "messenger" | "olx";

export type Tag = {
  id: string;
  name: string;
  color: string;
  clinicId?: string;
  createdAt?: string;
};

export type QuickMessage = {
  id: string;
  clinicId: string;
  message: string;
  createdAt?: string;
  updatedAt?: string;
};

export type MessageDirection = "inbound" | "outbound";

export type MessageSendStatus = "sending" | "failed" | "sent";
export type TranscriptStatus = "PENDING" | "PROCESSING" | "DONE" | "FAILED";
// Ticks do WhatsApp para mensagens enviadas: ✓ enviada, ✓✓ entregue, ✓✓ verde lida
// e "failed" quando o WhatsApp avisou que não entregou
export type MessageDeliveryStatus = "sent" | "delivered" | "read" | "failed";

export type Conversation = {
  id: string;
  clinicId?: string;
  departmentId?: string;
  departmentName?: string;
  channel: Channel;
  // Cliente da carteira (liga a conversa ao funil de vendas)
  contactId?: string;
  // Contato bloqueado pela empresa: não recebe nem envia mensagens
  contactBlocked?: boolean;
  contactName: string;
  contactNumber?: string;
  contactAvatar?: string;
  // Conversa de um grupo do WhatsApp: nome e foto acima são os do grupo e
  // não há contato (cada mensagem traz quem escreveu)
  isGroup?: boolean;
  groupId?: string;
  lastMessage: string;
  lastMessageType?:
    | "text"
    | "image"
    | "audio"
    | "sticker"
    | "video"
    | "document"
    | "other";
  // Mensagem exibida na prévia (para atualizá-la se for apagada)
  lastMessageId?: string;
  lastTimestamp: string;
  unreadCount: number;
  // Conversa de outro atendente vista pelo admin: unreadCount é o que o
  // responsável ainda não leu (não entra nos totais de quem está vendo)
  unreadByAssignee?: boolean;
  tags?: Tag[];
  assignedTo?: string;
  // Você foi adicionado a esta conversa por outro atendente (responde junto)
  isParticipant?: boolean;
  status: "open" | "pending" | "closed";
  // O bot ainda conduz a conversa: fica na aba "No bot", fora da fila
  inBotFlow?: boolean;
  // Acabou de chegar a um setor com rodízio e o atendente da vez ainda está
  // sendo escolhido: fica fora de "Pendentes" para não piscar lá antes de
  // abrir para alguém
  awaitingDistribution?: boolean;
  provider?: "meta" | "evolution";
  // Número de WhatsApp da empresa por onde a conversa acontece
  connectionId?: string;
  connectionLabel?: string;
  // O número da conversa foi removido da empresa: não dá para responder
  connectionRemoved?: boolean;
  // Nome do número sem o "(removido)"
  connectionName?: string;
  // Última mensagem do cliente (janela de 24h do WhatsApp oficial)
  lastInboundAt?: string;
  // Cliente ainda aguarda a 1ª resposta e o prazo de SLA da clínica já passou
  slaBreached?: boolean;
};

/**
 * O SLA de 1ª resposta está estourado enquanto o cliente segue sem resposta
 * desde a mensagem que gerou a violação. Depois que alguém responde (o banco
 * zera first_unanswered_inbound_at) o alerta some; uma mensagem nova do
 * cliente não o traz de volta, porque o prazo vale só para a 1ª resposta.
 */
export const isSlaBreached = (row: {
  sla_breached_at?: string | null;
  first_unanswered_inbound_at?: string | null;
  status?: string | null;
}) => {
  if (!row.sla_breached_at || !row.first_unanswered_inbound_at) return false;
  if (row.status === "closed") return false;
  return (
    new Date(row.sla_breached_at).getTime() >=
    new Date(row.first_unanswered_inbound_at).getTime()
  );
};
export type MessageReplyPreview = {
  /** Mensagem citada; ausente quando ela não está mais no Unxet */
  id?: string;
  author: "cliente" | "atendente";
  type?: string;
  text: string;
  senderName?: string;
};

export type Message = {
  id: string;
  conversationId: string;
  author: "cliente" | "atendente";
  text?: string;
  type?: string;
  mediaUrl?: string;
  image_url?: string;
  direction?: MessageDirection;
  mediaMimeType?: string;
  filename?: string;
  fileSize?: number;
  payload?: any;
  caption?: string;
  transcriptStatus?: TranscriptStatus;
  transcriptText?: string;
  deletedAt?: string;
  deletedForEveryone?: boolean;
  /** Editada no WhatsApp (última edição) */
  editedAt?: string;
  /** Texto antes da primeira edição */
  originalText?: string;
  /** A edição chegou, mas o texto novo não pôde ser lido */
  editUnreadable?: boolean;
  /** Votos da enquete do WhatsApp, por JID de quem votou (ver lib/whatsappPoll.ts) */
  pollVotes?: Record<string, { options: string[]; at?: string; name?: string | null; fromMe?: boolean }>;
  deliveryStatus?: MessageDeliveryStatus;
  /** Motivo que o provedor deu para não entregar (deliveryStatus "failed") */
  failureReason?: string;
  createdAt: string;
  // Atendente que enviou pelo app (o cliente recebe o nome na 1ª linha)
  senderUserId?: string;
  senderName?: string;
  // Mensagem citada (resposta pelo menu da setinha ou do cliente no WhatsApp)
  replyTo?: MessageReplyPreview;
  // Reações (uma do cliente e uma da empresa, como no WhatsApp)
  clientReaction?: string;
  agentReaction?: string;

  localStatus?: MessageSendStatus;
  localError?: string | null;
  localPayload?: {
    type: "text" | "image" | "audio" | "document" | "contact" | "location" | "sticker";
    text?: string;
    mediaUrl?: string;
    mediaMimeType?: string;
    filename?: string;
    fileSize?: number;
    contact?: { name: string; phone: string };
    location?: { latitude: number; longitude: number; name?: string; address?: string };
    replyToMessageId?: string;
  };
};

export type ConversationEvent = {
  id: string;
  conversationId: string;
  type: string;
  createdAt: string;
  performedBy?: string | null;
  performedByName?: string | null;
  metadata?: Record<string, any> | null;
};
export type Metrics = {
  avgFirstResponseMin: number;
  avgResolutionMin: number;
  totalConversations: number;
  conversionRate: number;
  perAgent: Array<{
    agent: string;
    firstResponseMin: number;
    count: number;
    conversionRate: number;
  }>;
};
export type User = {
  id: string;
  name: string;
  email: string;
  role: "Atendente" | "Gestor";
  avatar?: string;
};
