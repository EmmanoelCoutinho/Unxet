import { describe, expect, it } from "vitest";
import {
  DOCK_EXPANDED_WIDTH,
  DOCK_GAP,
  DOCK_HANDLE_WIDTH,
  DOCK_TAB_WIDTH,
  internalDockEdgeWidth,
  internalDockTabOffset,
  internalDockWidth,
  parseStoredDock,
} from "./dockStore";

describe("parseStoredDock", () => {
  it("volta minimizada sem conversa quando não há nada salvo", () => {
    const empty = { expanded: false, hidden: false, threadId: null };
    expect(parseStoredDock(null)).toEqual(empty);
    expect(parseStoredDock("lixo")).toEqual(empty);
  });

  it("aceita só valores válidos", () => {
    expect(parseStoredDock({ expanded: true, threadId: "t1" })).toEqual({
      expanded: true,
      hidden: false,
      threadId: "t1",
    });
    expect(parseStoredDock({ expanded: "sim", hidden: 1, threadId: 42 })).toEqual({
      expanded: false,
      hidden: false,
      threadId: null,
    });
    expect(parseStoredDock({ expanded: true, hidden: true, threadId: "" })).toEqual({
      expanded: true,
      hidden: true,
      threadId: null,
    });
  });
});

describe("internalDockWidth", () => {
  it("não ocupa espaço fora da tela", () => {
    expect(
      internalDockWidth({ available: false, expanded: true, hidden: false, threadId: null }),
    ).toBe(0);
  });

  it("minimizada, afasta as caixas de clientes da aba em pé na borda", () => {
    const dock = { available: true, expanded: false, hidden: false, threadId: null };
    // A fileira fica a 16px da borda: a mais, só o que falta para passar da aba
    expect(internalDockTabOffset(dock)).toBe(DOCK_TAB_WIDTH + 8 - 16);
    expect(internalDockWidth(dock)).toBe(internalDockTabOffset(dock));
  });

  it("com a aba fechada, sobra só a setinha e as caixas quase encostam na borda", () => {
    const dock = { available: true, expanded: false, hidden: true, threadId: null };
    expect(internalDockTabOffset(dock)).toBe(Math.max(0, DOCK_HANDLE_WIDTH + 8 - 16));
    expect(internalDockTabOffset(dock)).toBeLessThan(
      internalDockTabOffset({ ...dock, hidden: false }),
    );
  });

  it("aberta, reserva a largura da janela com o espaço entre as caixas", () => {
    expect(
      internalDockTabOffset({ available: true, expanded: true, hidden: false, threadId: "t1" }),
    ).toBe(0);
    expect(
      internalDockWidth({ available: true, expanded: true, hidden: false, threadId: "t1" }),
    ).toBe(DOCK_EXPANDED_WIDTH + DOCK_GAP);
  });
});

describe("internalDockEdgeWidth", () => {
  it("reserva a largura da aba em pé para ela não cobrir o conteúdo da tela", () => {
    const dock = { available: true, expanded: false, hidden: false, threadId: null };
    expect(internalDockEdgeWidth(dock)).toBe(DOCK_TAB_WIDTH);
  });

  it("com a aba fechada, reserva só a setinha", () => {
    const dock = { available: true, expanded: false, hidden: true, threadId: null };
    expect(internalDockEdgeWidth(dock)).toBe(DOCK_HANDLE_WIDTH);
  });

  it("não reserva nada com a janela aberta no canto nem fora da tela", () => {
    expect(
      internalDockEdgeWidth({ available: true, expanded: true, hidden: false, threadId: null }),
    ).toBe(0);
    expect(
      internalDockEdgeWidth({ available: false, expanded: false, hidden: false, threadId: null }),
    ).toBe(0);
  });
});
