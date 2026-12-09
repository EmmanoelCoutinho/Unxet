import { describe, expect, it, vi } from "vitest";
import type { BotNodeRow, BotOptionRow } from "../types/bots";
import { botsService } from "./bots";

const node = (extra: Partial<BotNodeRow>): BotNodeRow => ({
  id: "n1",
  bot_id: "b",
  clinic_id: "c",
  node_key: "root",
  title: "Início",
  message: "Olá",
  node_type: "menu",
  sort_order: 1,
  ...extra,
});

const validate = async (nodes: BotNodeRow[], options: Record<string, BotOptionRow[]> = {}) => {
  vi.spyOn(botsService, "listNodes").mockResolvedValue({ data: nodes, error: null });
  vi.spyOn(botsService, "listOptionsByNodeIds").mockResolvedValue({ data: options, error: null });
  return (await botsService.validateBotFlow("b")).data;
};

describe("validateBotFlow", () => {
  it("etapa Catálogo pode ser a inicial, sem botões nem mensagem", async () => {
    expect(await validate([node({ node_type: "catalog", message: "" })])).toEqual([]);
  });

  it("menu sem botões nem mensagem continua recusado", async () => {
    expect(await validate([node({ message: "" })])).toEqual(['Etapa "Início": sem mensagem.']);
  });

  // Hotfix #262: o bot só manda as boas-vindas e encerra
  it("menu inicial só com a mensagem de boas-vindas, sem botões, é aceito", async () => {
    expect(await validate([node({ message: "Olá! Seja bem-vindo." })])).toEqual([]);
  });
});
