import { useSyncExternalStore } from "react";

// Janela do chat interno no canto inferior direito (computador e tablet).
// O estado fica fora do React para o InternalChatBridge abrir a janela ao
// clicar no aviso de mensagem nova, de qualquer tela.

export type InternalDockState = {
  /** A janela está montada na tela (desligada no celular e na página do chat). */
  available: boolean;
  expanded: boolean;
  /** A aba em pé foi fechada no X: na borda fica só uma setinha para trazê-la de volta. */
  hidden: boolean;
  threadId: string | null;
};

// Minimizada, a janela é uma aba em pé na borda direita; aberta, fica no
// canto de baixo. As caixas de conversa de clientes ficam à esquerda das duas.
export const DOCK_TAB_WIDTH = 34;
// Setinha que sobra na borda quando a aba é fechada
export const DOCK_HANDLE_WIDTH = 16;
export const DOCK_EXPANDED_WIDTH = 640;
export const DOCK_GAP = 12;
// Margem da fileira de caixas até a borda (right-4 da camada) e a folga
// entre a última caixa e a aba
const LAYER_MARGIN = 16;
const TAB_CLEARANCE = 8;

const STORAGE_KEY = "unxet:internal-chat-dock";

type Stored = Pick<InternalDockState, "expanded" | "hidden" | "threadId">;

const EMPTY_STORED: Stored = { expanded: false, hidden: false, threadId: null };

export function parseStoredDock(raw: unknown): Stored {
  if (!raw || typeof raw !== "object") return { ...EMPTY_STORED };
  const { expanded, hidden, threadId } = raw as Record<string, unknown>;
  return {
    expanded: expanded === true,
    hidden: hidden === true,
    threadId: typeof threadId === "string" && threadId ? threadId : null,
  };
}

function readStored(): Stored {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return parseStoredDock(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...EMPTY_STORED };
  }
}

let state: InternalDockState = {
  available: false,
  ...(typeof window === "undefined"
    ? { ...EMPTY_STORED }
    : readStored()),
};
const listeners = new Set<() => void>();

function setState(patch: Partial<InternalDockState>) {
  const next = { ...state, ...patch };
  if (
    next.available === state.available &&
    next.expanded === state.expanded &&
    next.hidden === state.hidden &&
    next.threadId === state.threadId
  ) {
    return;
  }
  state = next;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        expanded: state.expanded,
        hidden: state.hidden,
        threadId: state.threadId,
      }),
    );
  } catch {
    // sem armazenamento: a janela só não volta como estava depois de recarregar
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getInternalDockState = () => state;

export const useInternalDock = () =>
  useSyncExternalStore(subscribe, getInternalDockState, getInternalDockState);

/** Largura que a janela ocupa na fileira de baixo (0 quando não está na tela). */
export const internalDockWidth = (dock: InternalDockState) =>
  !dock.available
    ? 0
    : dock.expanded
      ? DOCK_EXPANDED_WIDTH + DOCK_GAP
      : internalDockTabOffset(dock);

/**
 * Quanto a fileira das caixas de clientes se afasta da borda direita para não
 * encostar na aba em pé (ou na setinha, com a aba fechada). Só com a janela
 * minimizada.
 */
export const internalDockTabOffset = (dock: InternalDockState) =>
  dock.available && !dock.expanded
    ? Math.max(
        0,
        (dock.hidden ? DOCK_HANDLE_WIDTH : DOCK_TAB_WIDTH) +
          TAB_CLEARANCE -
          LAYER_MARGIN,
      )
    : 0;

/**
 * Faixa da borda direita que a aba em pé (ou a setinha) cobre. As telas
 * reservam essa largura para a aba não esconder o que encosta na direita,
 * como a bolinha de não lidas da lista de conversas. Aberta no canto, a
 * janela flutua por cima e não reserva nada.
 */
export const internalDockEdgeWidth = (dock: InternalDockState) =>
  dock.available && !dock.expanded
    ? dock.hidden
      ? DOCK_HANDLE_WIDTH
      : DOCK_TAB_WIDTH
    : 0;

export const internalDock = {
  setAvailable: (available: boolean) => setState({ available }),
  /** Expande a janela; com `threadId`, já abre essa conversa. */
  open: (threadId?: string) =>
    setState({ expanded: true, hidden: false, ...(threadId ? { threadId } : {}) }),
  minimize: () => setState({ expanded: false }),
  /** Fecha a aba em pé no X: fica só a setinha na borda. */
  hideTab: () => setState({ expanded: false, hidden: true }),
  /** A setinha traz a aba em pé de volta. */
  showTab: () => setState({ hidden: false }),
  selectThread: (threadId: string | null) => setState({ threadId }),
};
