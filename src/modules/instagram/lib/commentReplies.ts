/** Prazo da Meta para mandar no Direct a partir de um comentário. */
export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** A Meta só aceita mandar no Direct até 7 dias depois do comentário. */
export const canSendPrivateReply = (timestamp: string | null, now: number = Date.now()): boolean => {
  if (!timestamp) return false;
  const at = Date.parse(timestamp);
  if (Number.isNaN(at)) return false;
  return now - at < PRIVATE_REPLY_WINDOW_MS;
};

/**
 * Resposta no post marca quem comentou: começa com @usuário se o texto ainda
 * não cita a pessoa.
 */
export const withMention = (text: string, username: string | null): string => {
  const message = text.trim();
  if (!username) return message;
  const mention = `@${username}`;
  const escaped = mention.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(^|\\s)${escaped}(?![\\w.])`, "i").test(message)) return message;
  return `${mention} ${message}`;
};

/** Texto inicial de cada tipo de resposta. */
export const replyDraft = (mode: "public" | "direct", username: string | null, productName: string | null): string =>
  mode === "public"
    ? withMention("Olá! Te mandamos os detalhes no Direct.", username)
    : `Olá${username ? `, ${username}` : ""}! Vi seu comentário${productName ? ` sobre ${productName}` : ""}. Posso te passar mais informações por aqui?`;
