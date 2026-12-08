// Conversa com o worker do corretor. Um worker só para o app inteiro, criado
// no primeiro uso, e um cache de palavras já conferidas para não perguntar de
// novo a cada tecla.
import type { SpellRequest, SpellResponse } from "./worker/protocol";

type Pending = (response: SpellResponse) => void;

const MAX_CACHE = 20_000;

let worker: Worker | null = null;
let failed = false;
let nextId = 1;
const pending = new Map<number, Pending>();
const checked = new Map<string, boolean>();
const suggestionsCache = new Map<string, string[]>();

function getWorker(): Worker | null {
  if (failed || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./worker/spell.worker.ts", import.meta.url), {
        type: "module",
        name: "corretor",
      });
    } catch {
      failed = true;
      return null;
    }
    worker.onmessage = (event: MessageEvent<SpellResponse>) => {
      const resolve = pending.get(event.data.id);
      pending.delete(event.data.id);
      resolve?.(event.data);
    };
    worker.onerror = () => {
      // Worker não subiu (navegador antigo, bloqueio): desliga o corretor
      failed = true;
      pending.forEach((resolve, id) => resolve({ id, type: "error", message: "worker" }));
      pending.clear();
    };
  }
  return worker;
}

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

function send(request: WithoutId<SpellRequest>): Promise<SpellResponse> {
  const target = getWorker();
  const id = nextId++;
  if (!target) return Promise.resolve({ id, type: "error", message: "indisponível" });
  return new Promise((resolve) => {
    pending.set(id, resolve);
    target.postMessage({ ...request, id } as SpellRequest);
  });
}

/** Das palavras dadas, quais o dicionário não conhece. */
export async function findMisspelled(words: readonly string[]): Promise<Set<string>> {
  const unknown = [...new Set(words.filter((w) => !checked.has(w)))];
  if (unknown.length > 0) {
    const response = await send({ type: "check", words: unknown });
    if (response.type !== "check") return new Set();
    if (checked.size > MAX_CACHE) checked.clear();
    unknown.forEach((word, i) => checked.set(word, response.correct[i]));
  }
  return new Set(words.filter((w) => checked.get(w) === false));
}

/** Sugestões de correção, da mais provável para a menos. */
export async function getSuggestions(word: string): Promise<string[]> {
  const cached = suggestionsCache.get(word);
  if (cached) return cached;
  const response = await send({ type: "suggest", word });
  if (response.type !== "suggest") return [];
  if (suggestionsCache.size > 500) suggestionsCache.clear();
  suggestionsCache.set(word, response.suggestions);
  return response.suggestions;
}
