// Palavras que o atendente mandou aceitar ("Adicionar ao dicionário"):
// nomes de clientes, produtos, gírias da região. Ficam neste navegador.

const STORAGE_KEY = "unxet.spellcheck.words";
const MAX_WORDS = 2000;

type Listener = () => void;
const listeners = new Set<Listener>();
let cache: Set<string> | null = null;

const normalize = (word: string) => word.trim().toLocaleLowerCase("pt-BR");

function read(): Set<string> {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cache = new Set(Array.isArray(parsed) ? parsed.filter((w): w is string => typeof w === "string") : []);
  } catch {
    cache = new Set();
  }
  return cache;
}

// "Ignorar": vale até recarregar a página, não vai para o dicionário
const ignored = new Set<string>();

export function isPersonalWord(word: string): boolean {
  const key = normalize(word);
  return ignored.has(key) || read().has(key);
}

export function ignoreWordForSession(word: string): void {
  const key = normalize(word);
  if (!key || ignored.has(key)) return;
  ignored.add(key);
  listeners.forEach((listener) => listener());
}

export function addPersonalWord(word: string): void {
  const key = normalize(word);
  if (!key) return;
  const words = read();
  if (words.has(key)) return;
  words.add(key);
  // Guarda as mais recentes se passar do limite
  const list = [...words].slice(-MAX_WORDS);
  cache = new Set(list);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Sem espaço ou modo privado: vale só até recarregar
  }
  listeners.forEach((listener) => listener());
}

/** Avisa quando a lista muda (para tirar o sublinhado na hora). */
export function subscribePersonalWords(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Só para testes. */
export function resetPersonalWordsCache(): void {
  cache = null;
}
