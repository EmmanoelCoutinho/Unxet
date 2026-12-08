/// <reference lib="webworker" />
// Corretor ortográfico em segundo plano: Hunspell (WebAssembly) com o
// dicionário pt-BR do LibreOffice (VERO). Roda fora da tela para a digitação
// nunca travar; o dicionário só é baixado quando um campo de mensagem abre.
import { createHunspell, type Hunspell } from "./hunspell";
import { rankSuggestions } from "../utils/suggestions";
import type { SpellRequest, SpellResponse } from "./protocol";

let speller: Promise<Hunspell> | null = null;

function getSpeller(): Promise<Hunspell> {
  speller ??= (async () => {
    const [aff, dic] = await Promise.all([
      import("@dictionary-pt/index.aff?raw").then((m) => m.default),
      import("@dictionary-pt/index.dic?raw").then((m) => m.default),
    ]);
    const encoder = new TextEncoder();
    return createHunspell(encoder.encode(aff), encoder.encode(dic));
  })();
  return speller;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<SpellRequest>) => {
  const request = event.data;
  let response: SpellResponse;
  try {
    const hunspell = await getSpeller();
    if (request.type === "check") {
      response = {
        id: request.id,
        type: "check",
        correct: request.words.map((word) => hunspell.spell(word)),
      };
    } else {
      const isValid = (candidate: string) => hunspell.spell(candidate);
      response = {
        id: request.id,
        type: "suggest",
        suggestions: rankSuggestions(request.word, hunspell.suggest(request.word), isValid),
      };
    }
  } catch (error) {
    // Sem corretor (falha ao baixar o dicionário): o campo segue normal
    speller = null;
    response = { id: request.id, type: "error", message: String(error) };
  }
  scope.postMessage(response);
};
