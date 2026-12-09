import { describe, expect, it } from "vitest";
import {
  markExistingRows,
  normalizeImportPhone,
  normalizeImportRows,
  parseEvolutionContacts,
  phonesToLookup,
  summarizeRows,
} from "./contactImport";

describe("normalizeImportPhone", () => {
  it("aceita os formatos comuns de planilha", () => {
    expect(normalizeImportPhone("(91) 98000-0000")).toBe("5591980000000");
    expect(normalizeImportPhone("+55 91 98000-0000")).toBe("5591980000000");
    expect(normalizeImportPhone("5591980000000")).toBe("5591980000000");
    expect(normalizeImportPhone("0055 91 98000-0000")).toBe("5591980000000");
    expect(normalizeImportPhone("+351 912 345 678")).toBe("351912345678");
  });

  it("recusa o que não é telefone", () => {
    expect(normalizeImportPhone("")).toBeNull();
    expect(normalizeImportPhone("abc")).toBeNull();
    expect(normalizeImportPhone("12345")).toBeNull();
  });
});

describe("normalizeImportRows", () => {
  it("marca inválidos e repetidos (com e sem o 9)", () => {
    const rows = normalizeImportRows([
      { name: "Maria", phone: "91 98000-0000", email: "MARIA@Exemplo.com" },
      { name: "Maria de novo", phone: "+55 91 8000-0000" },
      { name: "Sem número", phone: "" },
      { name: "  ", phone: "11 99999-0000", email: "não é e-mail" },
    ]);
    expect(rows.map((r) => r.status)).toEqual(["new", "duplicate", "invalid", "new"]);
    expect(rows[0].email).toBe("maria@exemplo.com");
    expect(rows[3].name).toBeNull();
    expect(rows[3].email).toBeNull();
  });
});

describe("markExistingRows", () => {
  it("acha quem já está na Carteira pelo número com ou sem o 9", () => {
    const rows = normalizeImportRows([
      { name: "Ana", phone: "91 98000-0000" },
      { name: "Bia", phone: "11 99999-0000" },
    ]);
    expect(phonesToLookup(rows)).toContain("559180000000");
    const marked = markExistingRows(rows, [{ id: "c1", phone: "559180000000", name: null }]);
    expect(marked[0]).toMatchObject({ status: "existing", existing_contact_id: "c1" });
    expect(marked[1].status).toBe("new");
    expect(summarizeRows(marked)).toMatchObject({ total: 2, new: 1, existing: 1 });
  });
});

describe("parseEvolutionContacts", () => {
  it("fica só com números de WhatsApp e tira o próprio número", () => {
    const rows = parseEvolutionContacts(
      [
        { remoteJid: "5591980000000@s.whatsapp.net", pushName: "Maria" },
        { remoteJid: "5591911112222@s.whatsapp.net", pushName: "5591911112222" },
        { remoteJid: "120363000000000000@g.us", pushName: "Grupo" },
        { remoteJid: "123456789012345@lid", pushName: "Sem número" },
        { remoteJid: "status@broadcast" },
        { remoteJid: "5591933334444@s.whatsapp.net", pushName: "Empresa" },
      ],
      "+55 91 93333-4444",
    );
    expect(rows).toEqual([
      { name: "Maria", phone: "+5591980000000" },
      { name: null, phone: "+5591911112222" },
    ]);
  });

  it("não quebra com resposta estranha", () => {
    expect(parseEvolutionContacts(null)).toEqual([]);
    expect(parseEvolutionContacts({ contacts: [{ id: "5511999990000@s.whatsapp.net" }] })).toEqual([
      { name: null, phone: "+5511999990000" },
    ]);
  });
});
