import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookPlusIcon, EyeOffIcon } from "lucide-react";
import { useMisspellings } from "../hooks/useMisspellings";
import { getSuggestions } from "../spellClient";
import { addPersonalWord, ignoreWordForSession } from "../utils/personalDictionary";
import type { WordRange } from "../utils/words";

type Props = {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  disabled?: boolean;
};

type MenuState = {
  range: WordRange;
  left: number;
  /** Topo e base da palavra na tela, para abrir o menu acima ou abaixo dela */
  wordTop: number;
  wordBottom: number;
  suggestions: string[] | null; // null = buscando
};

const MENU_GAP = 6;

// Propriedades que definem onde cada letra cai: a camada copia do campo
const MIRRORED_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "lineHeight",
  "textTransform",
  "textIndent",
  "wordSpacing",
  "tabSize",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

/**
 * Corretor ortográfico do Unxet para um <textarea>. Desenha o sublinhado
 * vermelho numa camada transparente por cima do campo (que não recebe
 * cliques) e abre as sugestões ao clicar na palavra sublinhada, com o botão
 * esquerdo, o direito ou o toque no celular.
 *
 * Uso: o textarea fica dentro de um elemento `relative` junto com esta camada,
 * e com spellCheck={false} para não aparecer o sublinhado do navegador junto.
 */
export const SpellcheckLayer: React.FC<Props> = ({ textareaRef, value, disabled }) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);

  const misspelled = useMisspellings(value, !disabled);
  // A palavra que ainda está sendo digitada (cursor no fim dela) só ganha
  // sublinhado quando o atendente sai dela, como no corretor do navegador.
  const visible = misspelled.filter((range) => caret === null || caret !== range.end);

  // Mantém a camada do mesmo tamanho, fonte e rolagem do campo
  const syncOverlay = useCallback(() => {
    const textarea = textareaRef.current;
    const overlay = overlayRef.current;
    if (!textarea || !overlay) return;
    const style = getComputedStyle(textarea);
    for (const prop of MIRRORED_STYLES) overlay.style[prop] = style[prop];
    overlay.style.left = `${textarea.offsetLeft + textarea.clientLeft}px`;
    overlay.style.top = `${textarea.offsetTop + textarea.clientTop}px`;
    overlay.style.width = `${textarea.clientWidth}px`;
    overlay.style.height = `${textarea.clientHeight}px`;
    overlay.scrollTop = textarea.scrollTop;
    overlay.scrollLeft = textarea.scrollLeft;
  }, [textareaRef]);

  useLayoutEffect(() => {
    syncOverlay();
  });

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    // Só o teclado "segura" o sublinhado; clicar ou sair do campo mostra tudo
    const updateCaret = () =>
      setCaret(document.activeElement === textarea ? textarea.selectionEnd : null);
    const showAll = () => setCaret(null);
    const resize = new ResizeObserver(syncOverlay);
    resize.observe(textarea);
    textarea.addEventListener("scroll", syncOverlay);
    textarea.addEventListener("input", updateCaret);
    textarea.addEventListener("keyup", updateCaret);
    textarea.addEventListener("pointerdown", showAll);
    textarea.addEventListener("blur", showAll);
    return () => {
      resize.disconnect();
      textarea.removeEventListener("scroll", syncOverlay);
      textarea.removeEventListener("input", updateCaret);
      textarea.removeEventListener("keyup", updateCaret);
      textarea.removeEventListener("pointerdown", showAll);
      textarea.removeEventListener("blur", showAll);
    };
  }, [textareaRef, syncOverlay]);

  // Qual palavra sublinhada está debaixo do ponteiro?
  const hitTest = useCallback(
    (x: number, y: number): { range: WordRange; rect: DOMRect } | null => {
      const overlay = overlayRef.current;
      if (!overlay) return null;
      for (const mark of Array.from(overlay.querySelectorAll<HTMLElement>("[data-start]"))) {
        for (const rect of Array.from(mark.getClientRects())) {
          if (x >= rect.left && x <= rect.right && y >= rect.top - 2 && y <= rect.bottom + 2) {
            const start = Number(mark.dataset.start);
            const range = visible.find((r) => r.start === start);
            if (range) return { range, rect };
          }
        }
      }
      return null;
    },
    [visible],
  );

  const openMenu = useCallback((range: WordRange, rect: DOMRect) => {
    const width = 224;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setMenu({ range, left, wordTop: rect.top, wordBottom: rect.bottom, suggestions: null });
    void getSuggestions(range.word).then((suggestions) =>
      setMenu((current) =>
        current && current.range.start === range.start && current.range.word === range.word
          ? { ...current, suggestions }
          : current,
      ),
    );
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || disabled) return;
    const onClick = (event: MouseEvent) => {
      const hit = hitTest(event.clientX, event.clientY);
      // Clique comum só abre se não for seleção de texto
      if (hit && textarea.selectionStart === textarea.selectionEnd) openMenu(hit.range, hit.rect);
      else setMenu(null);
    };
    const onContextMenu = (event: MouseEvent) => {
      const hit = hitTest(event.clientX, event.clientY);
      if (!hit) return; // fora de palavra sublinhada: menu normal do navegador
      event.preventDefault();
      openMenu(hit.range, hit.rect);
    };
    const onInput = () => setMenu(null);
    textarea.addEventListener("click", onClick);
    textarea.addEventListener("contextmenu", onContextMenu);
    textarea.addEventListener("input", onInput);
    return () => {
      textarea.removeEventListener("click", onClick);
      textarea.removeEventListener("contextmenu", onContextMenu);
      textarea.removeEventListener("input", onInput);
    };
  }, [textareaRef, disabled, hitTest, openMenu]);

  // Fecha com Esc, clique fora, rolagem ou mudança de tamanho da janela
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || textareaRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu, textareaRef]);

  // Abre acima da palavra (o campo de mensagem fica no rodapé); se não
  // couber em cima, abre embaixo. Mede depois de montar e a cada mudança
  // de altura (de "Buscando sugestões…" para a lista).
  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!menu || !element) return;
    const height = element.offsetHeight;
    const above = menu.wordTop - MENU_GAP - height;
    element.style.top = `${above >= 8 ? above : menu.wordBottom + MENU_GAP}px`;
  }, [menu]);

  // A palavra do menu sumiu (corrigida, apagada, mensagem enviada): fecha
  useEffect(() => {
    if (menu && !visible.some((r) => r.start === menu.range.start && r.word === menu.range.word)) {
      setMenu(null);
    }
  }, [menu, visible]);

  const replaceWord = (range: WordRange, replacement: string) => {
    const textarea = textareaRef.current;
    setMenu(null);
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(range.start, range.end);
    // insertText mantém o Ctrl+Z e avisa o React como se fosse digitação
    const inserted = document.execCommand?.("insertText", false, replacement);
    if (!inserted) {
      const next = textarea.value.slice(0, range.start) + replacement + textarea.value.slice(range.end);
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, next);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      const caretAt = range.start + replacement.length;
      textarea.setSelectionRange(caretAt, caretAt);
    }
  };

  // Texto da camada: invisível, só o sublinhado das palavras erradas aparece
  const segments: React.ReactNode[] = [];
  let cursor = 0;
  for (const range of visible) {
    if (range.start < cursor) continue;
    if (range.start > cursor) {
      segments.push(
        <span key={`t${cursor}`} style={{ visibility: "hidden" }}>
          {value.slice(cursor, range.start)}
        </span>,
      );
    }
    segments.push(
      <span
        key={`w${range.start}`}
        data-start={range.start}
        style={{
          textDecorationLine: "underline",
          textDecorationStyle: "wavy",
          textDecorationColor: "#ef4444",
          textDecorationThickness: "1.5px",
          textUnderlineOffset: "3px",
          textDecorationSkipInk: "none",
        }}
      >
        {value.slice(range.start, range.end)}
      </span>,
    );
    cursor = range.end;
  }
  if (cursor < value.length) {
    segments.push(
      <span key={`t${cursor}`} style={{ visibility: "hidden" }}>
        {value.slice(cursor)}
      </span>,
    );
  }

  const itemClass =
    "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 sm:py-1.5";

  return (
    <>
      <div
        ref={overlayRef}
        aria-hidden="true"
        className="pointer-events-none absolute overflow-hidden"
        style={{
          color: "transparent",
          whiteSpace: "pre-wrap",
          overflowWrap: "break-word",
          wordBreak: "normal",
          boxSizing: "border-box",
        }}
      >
        {visible.length > 0 ? segments : null}
        {/* Uma linha a mais, como o textarea reserva quando o texto termina em quebra */}
        {"​"}
      </div>

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Correções para ${menu.range.word}`}
            className="fixed z-[9999] w-56 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg"
            // top vem do useLayoutEffect acima (precisa da altura do menu)
            style={{ left: menu.left }}
            // Mantém o foco no campo enquanto escolhe
            onMouseDown={(event) => event.preventDefault()}
          >
            {menu.suggestions === null ? (
              <p className="px-3 py-2 text-sm text-gray-500">Buscando sugestões…</p>
            ) : menu.suggestions.length === 0 ? (
              <p className="px-3 py-2 text-sm text-gray-500">Nenhuma sugestão</p>
            ) : (
              menu.suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  role="menuitem"
                  onClick={() => replaceWord(menu.range, suggestion)}
                  className={`${itemClass} font-semibold text-gray-900`}
                >
                  {suggestion}
                </button>
              ))
            )}
            <div className="my-1 border-t border-gray-100" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                addPersonalWord(menu.range.word);
                setMenu(null);
              }}
              className={`${itemClass} text-gray-700`}
            >
              <BookPlusIcon className="h-4 w-4 text-gray-500" />
              Adicionar ao dicionário
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                ignoreWordForSession(menu.range.word);
                setMenu(null);
              }}
              className={`${itemClass} text-gray-700`}
            >
              <EyeOffIcon className="h-4 w-4 text-gray-500" />
              Ignorar
            </button>
          </div>,
          document.body,
        )}
    </>
  );
};
