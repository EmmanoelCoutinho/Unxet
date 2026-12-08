import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHunspell, type Hunspell } from "./hunspell";
import { rankSuggestions } from "../utils/suggestions";

// Hunspell de verdade com o dicionário pt-BR que vai para o app
let hunspell: Hunspell;

beforeAll(async () => {
  // O runtime "browser" só aceita navegador ou worker: finge um worker
  vi.stubGlobal("importScripts", () => undefined);
  vi.stubGlobal("self", { location: { href: "http://localhost/worker.js" } });
  const dir = new URL("../../../../node_modules/dictionary-pt/", import.meta.url);
  hunspell = await createHunspell(
    readFileSync(new URL("index.aff", dir)),
    readFileSync(new URL("index.dic", dir)),
  );
}, 30_000);

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("Hunspell pt-BR", () => {
  it("aceita palavras certas, com acento e flexões", () => {
    for (const word of ["texto", "você", "não", "orçamento", "agendamento", "fizéssemos", "segunda-feira", "João"]) {
      expect(hunspell.spell(word), word).toBe(true);
    }
  });

  it("marca palavras erradas", () => {
    for (const word of ["texte", "voce", "nao", "orcamento", "disponivel", "excessão", "conciencia"]) {
      expect(hunspell.spell(word), word).toBe(false);
    }
  });

  it("sugere a correção esperada em primeiro lugar", () => {
    const top = (word: string) =>
      rankSuggestions(word, hunspell.suggest(word), (c) => hunspell.spell(c))[0];
    expect(top("texte")).toBe("texto");
    expect(top("voce")).toBe("você");
    expect(top("nao")).toBe("não");
    expect(top("orcamento")).toBe("orçamento");
    expect(top("disponivel")).toBe("disponível");
    expect(top("conciencia")).toBe("consciência");
    expect(top("Voce")).toBe("Você");
  });
});
