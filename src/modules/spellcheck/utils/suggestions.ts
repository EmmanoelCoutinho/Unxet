const LETTERS = "abcdefghijklmnopqrstuvwxyzáàâãéêíóôõúüç";
const VOWELS = new Set("aeiouáàâãéêíóôõúü");

export const MAX_SUGGESTIONS = 5;

/** Tira acentos e cedilha: "Você" → "voce". */
export const stripAccents = (word: string) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

/** Todas as palavras a uma troca de distância (apagar, trocar, inserir, inverter). */
export function edits1(word: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i <= word.length; i++) {
    const head = word.slice(0, i);
    const tail = word.slice(i);
    if (tail) out.add(head + tail.slice(1));
    if (tail.length > 1) out.add(head + tail[1] + tail[0] + tail.slice(2));
    for (const c of LETTERS) {
      if (tail) out.add(head + c + tail.slice(1));
      out.add(head + c + tail);
    }
  }
  out.delete(word);
  return [...out];
}

/** A troca foi só de uma vogal por outra (ou c ↔ ç)? É o erro mais comum. */
function isVowelSwap(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (diff !== -1) return false;
    diff = i;
  }
  if (diff === -1) return false;
  const pair = a[diff] + b[diff];
  return (VOWELS.has(a[diff]) && VOWELS.has(b[diff])) || pair === "cç" || pair === "çc";
}

/**
 * Como a palavra soa, para achar erro de "som igual": "vizita"/"visita",
 * "excessão"/"exceção", "chícara"/"xícara", "geito"/"jeito",
 * "acessor"/"assessor".
 */
export const soundKey = (word: string) =>
  // ç soa como s: troca antes de tirar a cedilha
  stripAccents(word.toLocaleLowerCase("pt-BR").replace(/ç/g, "s"))
    .replace(/ch/g, "x")
    .replace(/sc(?=[ei])/g, "s")
    .replace(/xc(?=[ei])/g, "s")
    .replace(/c(?=[ei])/g, "s")
    .replace(/g(?=[ei])/g, "j")
    .replace(/ss/g, "s")
    .replace(/z/g, "s")
    .replace(/h/g, "");

/** Copia o jeito de escrever da palavra original: "Voce" → "Você". */
export function matchCase(original: string, suggestion: string): string {
  if (original[0] && original[0] === original[0].toLocaleUpperCase("pt-BR")) {
    return suggestion[0].toLocaleUpperCase("pt-BR") + suggestion.slice(1);
  }
  return suggestion;
}

/**
 * Junta as sugestões do Hunspell com as palavras a uma letra de distância,
 * nesta ordem: só faltou acento ("voce" → "você"), troca de vogal
 * ("texte" → "texto"), o que o Hunspell sugeriu, e o resto das trocas.
 */
export function rankSuggestions(
  word: string,
  hunspell: readonly string[],
  isValid: (candidate: string) => boolean,
): string[] {
  const lower = word.toLocaleLowerCase("pt-BR");
  const plain = stripAccents(lower);
  const nearby = edits1(lower).filter(isValid);

  const accentOnly = [...nearby, ...hunspell.map((s) => s.toLocaleLowerCase("pt-BR"))].filter(
    (c) => stripAccents(c) === plain,
  );
  const vowelSwaps = nearby.filter((c) => isVowelSwap(lower, c));
  // Escreveu como se fala (s/z, ç/ss, x/ch, g/j): vem logo depois do acento
  const sound = soundKey(lower);
  const soundAlike = [...nearby, ...hunspell.map((s) => s.toLocaleLowerCase("pt-BR"))].filter(
    (c) => soundKey(c) === sound,
  );

  const ordered = [...accentOnly, ...soundAlike, ...vowelSwaps, ...hunspell, ...nearby];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of ordered) {
    const key = candidate.toLocaleLowerCase("pt-BR");
    if (key === lower || seen.has(key)) continue;
    seen.add(key);
    result.push(matchCase(word, candidate));
    if (result.length === MAX_SUGGESTIONS) break;
  }
  return result;
}
