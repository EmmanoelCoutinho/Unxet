import { describe, expect, it } from "vitest";
import { canSendPrivateReply, replyDraft, withMention } from "./commentReplies";

describe("canSendPrivateReply", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");

  it("aceita comentário com menos de 7 dias", () => {
    expect(canSendPrivateReply("2026-12-08T12:00:01Z", now)).toBe(true);
    expect(canSendPrivateReply("2026-12-14T11:00:00+0000", now)).toBe(true);
  });

  it("recusa comentário com 7 dias ou mais, sem data ou com data inválida", () => {
    expect(canSendPrivateReply("2026-12-07T12:00:00Z", now)).toBe(false);
    expect(canSendPrivateReply("2026-10-24T15:09:00Z", now)).toBe(false);
    expect(canSendPrivateReply(null, now)).toBe(false);
    expect(canSendPrivateReply("ontem", now)).toBe(false);
  });
});

describe("withMention", () => {
  it("põe o @ de quem comentou no começo", () => {
    expect(withMention("Olá! Vi seu comentário.", "meowmeow_papelaria")).toBe(
      "@meowmeow_papelaria Olá! Vi seu comentário.",
    );
  });

  it("não repete quando o texto já cita a pessoa", () => {
    expect(withMention("@meowmeow_papelaria Olá!", "meowmeow_papelaria")).toBe("@meowmeow_papelaria Olá!");
    expect(withMention("Oi @Meowmeow_Papelaria, tudo bem?", "meowmeow_papelaria")).toBe(
      "Oi @Meowmeow_Papelaria, tudo bem?",
    );
  });

  it("não confunde com outro usuário que começa igual", () => {
    expect(withMention("@ana.paula oi", "ana")).toBe("@ana @ana.paula oi");
  });

  it("sem usuário devolve o texto", () => {
    expect(withMention("  Olá!  ", null)).toBe("Olá!");
  });
});

describe("replyDraft", () => {
  it("resposta no post já vem com o @", () => {
    expect(replyDraft("public", "cliente", null)).toBe("@cliente Olá! Te mandamos os detalhes no Direct.");
  });

  it("Direct cita o item do Catálogo", () => {
    expect(replyDraft("direct", "cliente", "Casa no Umarizal")).toBe(
      "Olá, cliente! Vi seu comentário sobre Casa no Umarizal. Posso te passar mais informações por aqui?",
    );
  });
});
