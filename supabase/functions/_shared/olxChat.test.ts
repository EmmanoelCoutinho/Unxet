import { describe, expect, it } from "vitest";
import {
  allowedIps,
  callerIp,
  findEchoMatch,
  isWebhookKey,
  newWebhookKey,
  olxContactKey,
  olxConversationKey,
  olxMessageKey,
  olxScopes,
  olxWebhookUrl,
  parseOlxChatEvent,
  parseOlxTimestamp,
  scopesIncludeChat,
} from "./olxChat.ts";

const NOW = new Date("2026-12-14T15:00:00.000Z");

const buyerMessage = {
  chatId: "abc-123",
  message: "  Olá, o apartamento ainda está disponível?  ",
  senderType: "account",
  email: "Comprador@Exemplo.com",
  name: "Maria Souza",
  phone: "(11) 98765-4321",
  messageTimestamp: "2026-12-14T10:30:15.250",
  messageId: "m-1",
  origin: "buyer",
  listId: "1234567890",
};

describe("código da URL do chat", () => {
  it("gera 32 caracteres hex, diferentes a cada vez", () => {
    const a = newWebhookKey();
    const b = newWebhookKey();
    expect(isWebhookKey(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("recusa códigos fora do formato", () => {
    expect(isWebhookKey("abc")).toBe(false);
    expect(isWebhookKey("G".repeat(32))).toBe(false);
    expect(isWebhookKey(null)).toBe(false);
  });

  it("cabe nos 100 caracteres da OLX com a URL do Supabase", () => {
    const url = olxWebhookUrl("https://karmtrldanuxqisgzlhk.supabase.co/", "a".repeat(32));
    expect(url).toBe(`https://karmtrldanuxqisgzlhk.supabase.co/functions/v1/olx-chat?k=${"a".repeat(32)}`);
    expect(url!.length).toBeLessThanOrEqual(100);
  });

  it("devolve null quando o endereço passa do limite", () => {
    expect(olxWebhookUrl(`https://${"x".repeat(60)}.example.com`, "a".repeat(32))).toBeNull();
  });
});

describe("escopos", () => {
  it("só pede o chat com a chave ligada", () => {
    expect(olxScopes(false)).toBe("basic_user_info autoupload");
    expect(olxScopes(true)).toBe("basic_user_info autoupload chat");
  });

  it("reconhece o escopo chat guardado", () => {
    expect(scopesIncludeChat("basic_user_info autoupload chat")).toBe(true);
    expect(scopesIncludeChat("basic_user_info autoupload")).toBe(false);
    expect(scopesIncludeChat(null)).toBe(false);
  });
});

describe("IP de quem chamou", () => {
  it("usa o primeiro de x-forwarded-for", () => {
    expect(callerIp("54.162.151.93, 10.0.0.1")).toBe("54.162.151.93");
    expect(callerIp("")).toBeNull();
    expect(callerIp(null)).toBeNull();
  });

  it("lista padrão é o IP da OLX; a variável troca", () => {
    expect(allowedIps(undefined)).toEqual(["54.162.151.93"]);
    expect(allowedIps("1.1.1.1, 2.2.2.2")).toEqual(["1.1.1.1", "2.2.2.2"]);
  });
});

describe("horário da OLX", () => {
  it("sem fuso é horário de Brasília", () => {
    expect(parseOlxTimestamp("2026-12-14T10:30:15.250", NOW)).toBe("2026-12-14T13:30:15.250Z");
  });

  it("respeita o fuso quando vem", () => {
    expect(parseOlxTimestamp("2026-12-14T10:30:15Z", NOW)).toBe("2026-12-14T10:30:15.000Z");
    expect(parseOlxTimestamp("2026-12-14T10:30:15-0300", NOW)).toBe("2026-12-14T13:30:15.000Z");
  });

  it("inválido ou no futuro vale a hora de chegada", () => {
    expect(parseOlxTimestamp("ontem", NOW)).toBe(NOW.toISOString());
    expect(parseOlxTimestamp(undefined, NOW)).toBe(NOW.toISOString());
    expect(parseOlxTimestamp("2026-12-15T10:00:00.000", NOW)).toBe(NOW.toISOString());
  });
});

describe("mensagem do webhook", () => {
  it("traduz a mensagem do comprador", () => {
    expect(parseOlxChatEvent(buyerMessage, NOW)).toEqual({
      chatId: "abc-123",
      messageId: "m-1",
      text: "Olá, o apartamento ainda está disponível?",
      fromSeller: false,
      isSystem: false,
      name: "Maria Souza",
      email: "comprador@exemplo.com",
      phone: "(11) 98765-4321",
      listId: "1234567890",
      timestampIso: "2026-12-14T13:30:15.250Z",
    });
  });

  it("marca mensagem do vendedor e do sistema", () => {
    const event = parseOlxChatEvent({ ...buyerMessage, origin: "seller", senderType: "system" }, NOW);
    expect(event?.fromSeller).toBe(true);
    expect(event?.isSystem).toBe(true);
  });

  it("descarta e-mail e anúncio inválidos sem perder a mensagem", () => {
    const event = parseOlxChatEvent({ ...buyerMessage, email: "sem arroba", listId: "abc" }, NOW);
    expect(event?.email).toBeNull();
    expect(event?.listId).toBeNull();
    expect(event?.text).toBeTruthy();
  });

  it("aceita listId numérico", () => {
    expect(parseOlxChatEvent({ ...buyerMessage, listId: 987 }, NOW)?.listId).toBe("987");
  });

  it("recusa sem chat, sem id ou sem texto", () => {
    expect(parseOlxChatEvent({ ...buyerMessage, chatId: "" }, NOW)).toBeNull();
    expect(parseOlxChatEvent({ ...buyerMessage, chatId: "com espaço" }, NOW)).toBeNull();
    expect(parseOlxChatEvent({ ...buyerMessage, messageId: undefined }, NOW)).toBeNull();
    expect(parseOlxChatEvent({ ...buyerMessage, message: "   " }, NOW)).toBeNull();
    expect(parseOlxChatEvent([buyerMessage], NOW)).toBeNull();
    expect(parseOlxChatEvent(null, NOW)).toBeNull();
  });

  it("corta texto longo demais", () => {
    expect(parseOlxChatEvent({ ...buyerMessage, message: "a".repeat(5000) }, NOW)?.text).toHaveLength(4000);
  });
});

describe("chaves no banco", () => {
  it("cliente pelo e-mail, senão pelo chat", () => {
    expect(olxContactKey({ email: "a@b.com", chatId: "c1" })).toBe("olx:a@b.com");
    expect(olxContactKey({ email: null, chatId: "c1" })).toBe("olx:chat:c1");
  });

  it("conversa e mensagem levam a empresa (únicas no banco todo)", () => {
    expect(olxConversationKey("clinic-1", "c1")).toBe("olx:clinic-1:c1");
    expect(olxMessageKey("clinic-1", "m1")).toBe("olx:clinic-1:m1");
  });
});

describe("eco das respostas", () => {
  const rows = [
    { id: "r1", payload: { olx: { sentText: "Maria:\nBom dia", echoed: "x" } } },
    { id: "r2", payload: { olx: { sentText: "Maria:\nBom dia" } } },
    { id: "r3", payload: {} },
  ];

  it("acha a resposta com o mesmo texto que ainda não teve eco", () => {
    expect(findEchoMatch(rows, " Maria:\nBom dia ")).toBe("r2");
  });

  it("texto diferente é resposta dada pelo app da OLX", () => {
    expect(findEchoMatch(rows, "Outra coisa")).toBeNull();
    expect(findEchoMatch(null, "Bom dia")).toBeNull();
    expect(findEchoMatch(rows, "")).toBeNull();
  });
});
