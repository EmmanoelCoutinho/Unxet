import { useCallback, useEffect, useRef, useState } from "react";

// Mesma duração da animação "chat-close" do tailwind.config.js
export const EXIT_ANIMATION_MS = 180;

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Animação de saída antes de tirar algo da tela: `leave(done)` liga
 * `leaving` (para a classe da animação) e só chama `done` quando ela acaba.
 * Sem animação para quem pediu menos movimento no sistema.
 */
export function useExitAnimation(durationMs = EXIT_ANIMATION_MS) {
  const [leaving, setLeaving] = useState(false);
  const timerRef = useRef<number | null>(null);
  const leavingRef = useRef(false);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const leave = useCallback(
    (done: () => void) => {
      // Segundo clique durante a saída não repete a ação
      if (leavingRef.current) return;
      if (prefersReducedMotion()) {
        done();
        return;
      }
      leavingRef.current = true;
      setLeaving(true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        leavingRef.current = false;
        setLeaving(false);
        done();
      }, durationMs);
    },
    [durationMs],
  );

  return { leaving, leave };
}
