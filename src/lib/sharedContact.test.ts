import { describe, expect, it } from "vitest";
import { buildSharedContact, contactCardFromText, sharedContactFromText, sharedContactText } from "./sharedContact";

describe("sharedContactFromText (Reenviar)", () => {
  it("lê de volta o texto gravado no envio", () => {
    const contact = buildSharedContact("Maria - Financeiro", "+55 91 98888-7777")!;
    expect(sharedContactFromText(sharedContactText(contact))).toEqual(contact);
  });

  it("texto comum não é contato", () => {
    expect(sharedContactFromText("Me liga no +5591988887777")).toBeNull();
    expect(sharedContactFromText("👤 Contato: Maria - sem número")).toBeNull();
    expect(sharedContactFromText(null)).toBeNull();
  });
});

describe("contactCardFromText", () => {
  it("contato enviado pelo Unxet", () => {
    expect(contactCardFromText("👤 Contato: Bruno Lima - +5511998765432")).toEqual([
      { name: "Bruno Lima", phone: "5511998765432" },
    ]);
  });

  it("contato recebido, número como veio no vCard", () => {
    expect(contactCardFromText("👤 Contato: Bruno Lima - +55 11 99876-5432")).toEqual([
      { name: "Bruno Lima", phone: "5511998765432" },
    ]);
  });

  it("vários contatos, um por linha", () => {
    const result = contactCardFromText(
      "👤 Contato: Carla Dias - +55 21 98888-7777\n👤 Contato: João Pereira - (31) 97777-6666",
    );
    expect(result).toEqual([
      { name: "Carla Dias", phone: "5521988887777" },
      { name: "João Pereira", phone: "5531977776666" },
    ]);
  });

  it("nome com hífen continua inteiro", () => {
    expect(contactCardFromText("👤 Contato: Loja Centro - Vendas - +55 11 3333-4444")).toEqual([
      { name: "Loja Centro - Vendas", phone: "551133334444" },
    ]);
  });

  it("sem número", () => {
    expect(contactCardFromText("👤 Contato: Maria")).toEqual([{ name: "Maria", phone: null }]);
  });

  it("sem nome", () => {
    expect(contactCardFromText("👤 Contato: sem nome - +55 11 99876-5432")).toEqual([
      { name: null, phone: "5511998765432" },
    ]);
  });

  it("contato compartilhado sem dados", () => {
    expect(contactCardFromText("👤 Contato compartilhado")).toEqual([{ name: null, phone: null }]);
  });

  it("texto comum não vira cartão", () => {
    expect(contactCardFromText("👤 Contato: Bruno - +55 11 99876-5432\nLiga pra ele")).toBeNull();
    expect(contactCardFromText("Me passa o contato do Bruno?")).toBeNull();
    expect(contactCardFromText(null)).toBeNull();
  });
});
