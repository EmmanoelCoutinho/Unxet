import { describe, expect, it } from "vitest";
import {
  DOCK_EXPANDED_WIDTH,
  DOCK_GAP,
  DOCK_TAB_WIDTH,
  internalDockTabOffset,
  internalDockWidth,
  parseStoredDock,
} from "./dockStore";

describe("parseStoredDock", () => {
  it("volta minimizada sem conversa quando não há nada salvo", () => {
    expect(parseStoredDock(null)).toEqual({ expanded: false, threadId: null });
    expect(parseStoredDock("lixo")).toEqual({ expanded: false, threadId: null });
  });

  it("aceita só valores válidos", () => {
    expect(parseStoredDock({ expanded: true, threadId: "t1" })).toEqual({
      expanded: true,
      threadId: "t1",
    });
    expect(parseStoredDock({ expanded: "sim", threadId: 42 })).toEqual({
      expanded: false,
      threadId: null,
    });
    expect(parseStoredDock({ expanded: true, threadId: "" })).toEqual({
      expanded: true,
      threadId: null,
    });
  });
});

describe("internalDockWidth", () => {
  it("não ocupa espaço fora da tela", () => {
    expect(
      internalDockWidth({ available: false, expanded: true, threadId: null }),
    ).toBe(0);
  });

  it("minimizada, afasta as caixas de clientes da aba em pé na borda", () => {
    const dock = { available: true, expanded: false, threadId: null };
    // A fileira fica a 16px da borda: a mais, só o que falta para passar da aba
    expect(internalDockTabOffset(dock)).toBe(DOCK_TAB_WIDTH + 8 - 16);
    expect(internalDockWidth(dock)).toBe(internalDockTabOffset(dock));
  });

  it("aberta, reserva a largura da janela com o espaço entre as caixas", () => {
    expect(
      internalDockTabOffset({ available: true, expanded: true, threadId: "t1" }),
    ).toBe(0);
    expect(
      internalDockWidth({ available: true, expanded: true, threadId: "t1" }),
    ).toBe(DOCK_EXPANDED_WIDTH + DOCK_GAP);
  });
});
