import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractWords, wordAt } from "./words";
import { edits1, matchCase, rankSuggestions, soundKey, stripAccents } from "./suggestions";
import {
  addPersonalWord,
  isPersonalWord,
  resetPersonalWordsCache,
  subscribePersonalWords,
} from "./personalDictionary";

const words = (text: string) => extractWords(text).map((w) => w.word);

describe("extractWords", () => {
  it("separa palavras com acento, hífen e apóstrofo, com a posição certa", () => {
    const text = "Bom, segunda-feira tem d'água?";
    const result = extractWords(text);
    expect(result.map((w) => w.word)).toEqual(["Bom", "segunda-feira", "tem", "d'água"]);
    for (const w of result) expect(text.slice(w.start, w.end)).toBe(w.word);
  });

  it("ignora links, e-mails, menções, respostas rápidas, variáveis e números", () => {
    expect(
      words(
        "veja https://site.com/pagina www.loja.com.br unxet.com.br a@b.com @maria #promo /saudacao {{nome}} 10h R$50 texte",
      ),
    ).toEqual(["veja", "texte"]);
  });

  it("ignora letra solta, siglas, maiúscula no meio e palavras de conversa", () => {
    expect(words("a CPF OK WhatsApp iPhone vc blz Pix obg texte")).toEqual(["texte"]);
  });

  it("confere nome comum com inicial maiúscula", () => {
    expect(words("Texte aqui")).toEqual(["Texte", "aqui"]);
  });

  it("wordAt acha a palavra pelo cursor, inclusive no fim dela", () => {
    const list = extractWords("um texte dois");
    expect(wordAt(list, 4)?.word).toBe("texte");
    expect(wordAt(list, 8)?.word).toBe("texte");
    expect(wordAt(list, 2)?.word).toBe("um");
  });
});

describe("sugestões", () => {
  const dictionary = new Set(["texto", "teste", "tente", "você", "vice", "orçamento", "casa"]);
  const isValid = (w: string) => dictionary.has(w);

  it("edits1 inclui troca, apagar, inserir e inverter", () => {
    expect(edits1("txeto")).toContain("texto"); // inverter
    expect(edits1("texte")).toContain("texto"); // trocar
    expect(edits1("textoo")).toContain("texto"); // apagar
    expect(edits1("txto")).toContain("texto"); // inserir
    expect(edits1("texte")).not.toContain("texte");
  });

  it("troca de vogal vem antes do que o Hunspell sugeriu", () => {
    expect(rankSuggestions("texte", ["teste", "tete", "tente"], isValid)).toEqual([
      "texto",
      "teste",
      "tete",
      "tente",
    ]);
  });

  it("só faltou acento vem primeiro", () => {
    expect(rankSuggestions("voce", ["vice", "você"], isValid)[0]).toBe("você");
    expect(rankSuggestions("orcamento", [], isValid)[0]).toBe("orçamento");
  });

  it("erro de som igual (s/z, ç/ss, x/ch, g/j) vem antes de outra palavra parecida", () => {
    const valid = (w: string) => ["visita", "vizinha", "tizita", "xícara", "jeito", "exceção"].includes(w);
    expect(rankSuggestions("vizita", ["vizinha", "visita", "tizita"], valid)[0]).toBe("visita");
    expect(rankSuggestions("chícara", ["xícara"], valid)[0]).toBe("xícara");
    expect(soundKey("geito")).toBe(soundKey("jeito"));
    expect(soundKey("excessão")).toBe(soundKey("exceção"));
    expect(soundKey("acessor")).toBe(soundKey("assessor"));
  });

  it("mantém a maiúscula inicial e não repete", () => {
    expect(rankSuggestions("Voce", ["você", "Você"], isValid)).toEqual(["Você", "Vice"]);
    expect(matchCase("casa", "texto")).toBe("texto");
  });

  it("limita a 5 sugestões", () => {
    const all = (w: string) => w.length === 4;
    expect(rankSuggestions("caza", [], all).length).toBe(5);
  });

  it("stripAccents", () => {
    expect(stripAccents("Você Açaí")).toBe("voce acai");
  });
});

describe("dicionário pessoal", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    resetPersonalWordsCache();
  });

  it("guarda sem diferenciar maiúscula e avisa quem escuta", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePersonalWords(listener);
    expect(isPersonalWord("Cezar")).toBe(false);
    addPersonalWord("Cezar");
    expect(isPersonalWord("cezar")).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    addPersonalWord("CEZAR");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();

    resetPersonalWordsCache();
    expect(isPersonalWord("Cezar")).toBe(true); // veio do localStorage
  });

  it("sobrevive a localStorage corrompido", () => {
    localStorage.setItem("unxet.spellcheck.words", "{não é json");
    resetPersonalWordsCache();
    expect(isPersonalWord("x")).toBe(false);
  });
});
