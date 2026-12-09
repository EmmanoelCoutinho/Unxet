import { useEffect, useState } from "react";
import { findMisspelled } from "../spellClient";
import { isPersonalWord, subscribePersonalWords } from "../utils/personalDictionary";
import { extractWords, type WordRange } from "../utils/words";

const DEBOUNCE_MS = 300;

/**
 * Palavras do texto que o dicionário não conhece. Confere depois de uma
 * pausa curta na digitação; enquanto isso mantém só os sublinhados que
 * continuam batendo com o texto (para nada ficar torto ao digitar).
 */
export function useMisspellings(text: string, enabled = true): WordRange[] {
  const [misspelled, setMisspelled] = useState<WordRange[]>([]);
  const [dictionaryVersion, setDictionaryVersion] = useState(0);

  useEffect(
    () => subscribePersonalWords(() => setDictionaryVersion((v) => v + 1)),
    [],
  );

  useEffect(() => {
    if (!enabled || !text.trim()) {
      setMisspelled([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const words = extractWords(text).filter((w) => !isPersonalWord(w.word));
      const bad = words.length ? await findMisspelled(words.map((w) => w.word)) : new Set<string>();
      if (!cancelled) setMisspelled(words.filter((w) => bad.has(w.word)));
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, enabled, dictionaryVersion]);

  return misspelled.filter(
    (range) => text.slice(range.start, range.end) === range.word && !isPersonalWord(range.word),
  );
}
