import { isAllowedWord } from "./allowlist";

/** Uma palavra do texto e onde ela está (índices do texto original). */
export type WordRange = {
  word: string;
  start: number;
  end: number;
};

// Letras (com acento) ligadas por hífen ou apóstrofo: "segunda-feira", "d'água".
const WORD = /\p{L}+(?:[-'’]\p{L}+)*/gu;

// Pedaços sem espaço que não são texto corrido: link, e-mail, @menção,
// #etiqueta, /resposta-rápida, {{variável}}, código, número.
const isNonProseChunk = (chunk: string) =>
  /^[@#/]/.test(chunk) ||
  /:\/\/|^www\./i.test(chunk) ||
  /\S@\S/.test(chunk) ||
  /[{}<>_=\\|`$%]/.test(chunk) ||
  /\d/.test(chunk) ||
  // domínio solto: unxet.com.br, site.com
  /\p{L}\.(com|net|org|br|io|app|me|dev)\b/iu.test(chunk);

/**
 * Palavras que vale conferir no dicionário. Ignora o que não é texto corrido
 * (links, e-mails, menções, números) e o que quase sempre é nome ou sigla:
 * letra solta, tudo maiúsculo (CPF, OK) e maiúscula no meio (WhatsApp, iPhone).
 */
export function extractWords(text: string): WordRange[] {
  const result: WordRange[] = [];
  const chunks = /\S+/g;
  let chunk: RegExpExecArray | null;
  while ((chunk = chunks.exec(text))) {
    if (isNonProseChunk(chunk[0])) continue;
    WORD.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = WORD.exec(chunk[0]))) {
      const word = match[0];
      if (shouldSkipWord(word)) continue;
      const start = chunk.index + match.index;
      result.push({ word, start, end: start + word.length });
    }
  }
  return result;
}

export function shouldSkipWord(word: string): boolean {
  if (word.length < 2) return true;
  if (word === word.toUpperCase()) return true; // sigla ou grito
  if (/.\p{Lu}/u.test(word.replace(/[-'’]\p{Lu}/gu, ""))) return true; // WhatsApp
  return isAllowedWord(word);
}

/** A palavra (do resultado de extractWords) onde está o cursor, se houver. */
export function wordAt<T extends WordRange>(
  words: readonly T[],
  index: number,
): T | undefined {
  return words.find((w) => index >= w.start && index <= w.end);
}
