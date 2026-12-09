// Etiqueta "Novo" nos itens do menu: chama a atenção de quem não lê as
// novidades do sino. Some quando a pessoa abre a tela (fica guardado neste
// navegador) ou quando passa a data de validade do item.
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "unxet.menu.seenNew";
const MAX_IDS = 100;

type Listener = () => void;
const listeners = new Set<Listener>();
let cache: string[] | null = null;

function read(): string[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    cache = [];
  }
  return cache;
}

/** A etiqueta aparece? Até a validade (YYYY-MM-DD, o dia inteiro) e sem visita. */
export function isNewFeature(
  id: string,
  newUntil: string | undefined,
  seen: readonly string[],
  now: Date = new Date(),
): boolean {
  if (!newUntil) return false;
  const until = new Date(`${newUntil}T23:59:59`);
  if (Number.isNaN(until.getTime()) || now > until) return false;
  return !seen.includes(id);
}

/** A pessoa abriu a tela: a etiqueta não volta neste navegador. */
export function markFeatureSeen(id: string): void {
  const seen = read();
  if (seen.includes(id)) return;
  cache = [...seen, id].slice(-MAX_IDS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Sem armazenamento: some só até recarregar a página
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  // Outra aba abriu a tela
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    cache = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

const EMPTY: readonly string[] = [];

/** Telas já visitadas, atualizada quando muda (nesta ou em outra aba). */
export function useSeenNewFeatures(): readonly string[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** Só para testes: esquece o que foi lido do localStorage. */
export function resetSeenNewFeaturesCache(): void {
  cache = null;
}
