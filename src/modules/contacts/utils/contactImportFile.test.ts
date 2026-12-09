import { describe, expect, it } from "vitest";
import { buildTable, guessMapping, parseCsv, parseVcf, tableToRows } from "./contactImportFile";

describe("parseCsv", () => {
  it("lê ponto e vírgula do Excel com aspas", () => {
    const rows = parseCsv('﻿Nome;Telefone\n"Silva; Ana";(91) 98000-0000\r\nJoão;11999990000\n\n');
    expect(rows).toEqual([
      ["Nome", "Telefone"],
      ["Silva; Ana", "(91) 98000-0000"],
      ["João", "11999990000"],
    ]);
  });

  it("lê vírgula e aspas duplas escapadas", () => {
    expect(parseCsv('a,"b ""x""",c')).toEqual([["a", 'b "x"', "c"]]);
  });
});

describe("colunas", () => {
  it("acha as colunas pelo cabeçalho", () => {
    const table = buildTable([
      ["E-mail", "Nome completo", "Celular"],
      ["ana@exemplo.com", "Ana", "91 98000-0000"],
    ]);
    expect(table.hasHeader).toBe(true);
    const mapping = guessMapping(table);
    expect(mapping).toEqual({ name: 1, phone: 2, email: 0 });
    expect(tableToRows(table, mapping)).toEqual([
      { name: "Ana", phone: "91 98000-0000", email: "ana@exemplo.com" },
    ]);
  });

  it("sem cabeçalho, adivinha pelo conteúdo", () => {
    const table = buildTable([
      ["91 98000-0000", "Ana"],
      ["11 99999-0000", "Bia"],
    ]);
    expect(table.hasHeader).toBe(false);
    expect(guessMapping(table)).toMatchObject({ name: 1, phone: 0 });
  });
});

describe("parseVcf", () => {
  it("lê a agenda do Android com quoted-printable e vários números", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:2.1",
      "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;Jo=C3=A3o;;;",
      "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jo=C3=A3o",
      "TEL;CELL:+55 91 98000-0000",
      "TEL;HOME:9132220000",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Souza;Ana;;;",
      "item1.TEL;type=CELL:(11) 99999-0000",
      "EMAIL;type=INTERNET:ana@exemplo.com",
      "END:VCARD",
      "BEGIN:VCARD",
      "FN:Sem telefone",
      "END:VCARD",
    ].join("\r\n");
    expect(parseVcf(vcf)).toEqual([
      { name: "João", phone: "+55 91 98000-0000", email: "" },
      { name: "João", phone: "9132220000", email: "" },
      { name: "Ana Souza", phone: "(11) 99999-0000", email: "ana@exemplo.com" },
    ]);
  });
});
