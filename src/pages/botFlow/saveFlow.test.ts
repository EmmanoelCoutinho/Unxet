import { describe, expect, it, vi } from "vitest";
import { botsService } from "../../services/bots";
import type { BotNodeRow } from "../../types/bots";
import { fromRows, type FlowOption, type FlowState } from "./flowModel";
import { saveFlow } from "./saveFlow";

// O que vai para o banco quando a etapa sem botões passa para o atendente
// (node_type "handoff") e quando ela ganha ou perde botões.

const root = (extra: Partial<BotNodeRow> = {}): BotNodeRow => ({
  id: "root",
  bot_id: "b",
  clinic_id: "c",
  node_key: "root",
  title: "Boas-vindas",
  message: "Olá! Seja bem-vindo.",
  node_type: "menu",
  sort_order: 1,
  ...extra,
});

const newButton = (id: string): FlowOption => ({
  id,
  isNew: true,
  stageId: "root",
  label: "Falar com atendente",
  action: "human",
  target: "",
  departmentId: "",
  reply: "",
  tagId: "",
  savedValue: "",
});

const mockService = () => {
  const ok = <T,>(data: T) => Promise.resolve({ data, error: null });
  return {
    updateNode: vi.spyOn(botsService, "updateNode").mockImplementation(() => ok({} as never)),
    createNode: vi.spyOn(botsService, "createNode").mockImplementation(() => ok({ id: "novo" } as never)),
    createOption: vi.spyOn(botsService, "createOption").mockImplementation(() => ok({} as never)),
    updateOption: vi.spyOn(botsService, "updateOption").mockImplementation(() => ok({} as never)),
    deleteOption: vi.spyOn(botsService, "deleteOption").mockImplementation(() => ok(null as never)),
    deleteNode: vi.spyOn(botsService, "deleteNode").mockImplementation(() => ok(null as never)),
  };
};

const save = (saved: FlowState, current: FlowState) =>
  saveFlow({ clinicId: "c", botId: "b", saved, current });

describe("saveFlow: etapa sem botões", () => {
  it("escolher Passar para o atendente grava node_type handoff com o setor", async () => {
    const svc = mockService();
    const saved = fromRows([root()], {});
    const current: FlowState = {
      ...saved,
      stages: saved.stages.map((s) => ({ ...s, afterMessage: "handoff", handoffDepartmentId: "dep-1" })),
    };
    const res = await save(saved, current);
    expect(res.error).toBeNull();
    expect(svc.updateNode).toHaveBeenCalledWith(
      "root",
      expect.objectContaining({ node_type: "handoff", ai_handoff_department_id: "dep-1" }),
    );
  });

  it("voltar para Encerrar o bot grava menu sem setor", async () => {
    const svc = mockService();
    const saved = fromRows([root({ node_type: "handoff", ai_handoff_department_id: "dep-1" })], {});
    const current: FlowState = {
      ...saved,
      stages: saved.stages.map((s) => ({ ...s, afterMessage: "end" })),
    };
    await save(saved, current);
    expect(svc.updateNode).toHaveBeenCalledWith(
      "root",
      expect.objectContaining({ node_type: "menu", ai_handoff_department_id: null }),
    );
  });

  it("etapa handoff que ganha um botão volta a ser menu (mesmo sem mexer na etapa)", async () => {
    const svc = mockService();
    const saved = fromRows([root({ node_type: "handoff", ai_handoff_department_id: "dep-1" })], {});
    const current: FlowState = { ...saved, options: [newButton("o1")] };
    await save(saved, current);
    expect(svc.updateNode).toHaveBeenCalledWith(
      "root",
      expect.objectContaining({ node_type: "menu", ai_handoff_department_id: null }),
    );
    expect(svc.createOption).toHaveBeenCalledTimes(1);
  });

  it("etapa que perde todos os botões volta a ser handoff se a escolha era essa", async () => {
    const svc = mockService();
    // Gravada como menu com um botão; a escolha "handoff" ficou guardada no editor
    const savedRows = fromRows([root()], {
      root: [
        {
          id: "o1",
          bot_node_id: "root",
          clinic_id: "c",
          option_value: "1",
          label: "Falar com atendente",
          action_type: "handoff_to_human",
          next_node_id: null,
          target_department_id: null,
          tag_id: null,
          message_to_send: null,
          end_session: true,
          sort_order: 1,
        } as never,
      ],
    });
    const saved: FlowState = {
      ...savedRows,
      stages: savedRows.stages.map((s) => ({ ...s, afterMessage: "handoff" })),
    };
    const current: FlowState = { ...saved, options: [] };
    await save(saved, current);
    expect(svc.deleteOption).toHaveBeenCalledWith("o1");
    expect(svc.updateNode).toHaveBeenCalledWith("root", expect.objectContaining({ node_type: "handoff" }));
  });

  it("etapa com Encerrar o bot que ganha botão não é regravada à toa", async () => {
    const svc = mockService();
    const saved = fromRows([root()], {});
    const current: FlowState = { ...saved, options: [newButton("o1")] };
    await save(saved, current);
    expect(svc.updateNode).not.toHaveBeenCalled();
    expect(svc.createOption).toHaveBeenCalledTimes(1);
  });

  it("etapa nova sem botões e com Passar para o atendente já nasce handoff", async () => {
    const svc = mockService();
    const saved = fromRows([root()], {});
    const current: FlowState = {
      ...saved,
      stages: [
        ...saved.stages,
        {
          ...saved.stages[0],
          id: "draft-1",
          isNew: true,
          isRoot: false,
          nodeKey: "node_1",
          name: "Falar com a equipe",
          afterMessage: "handoff",
          handoffDepartmentId: "",
        },
      ],
    };
    await save(saved, current);
    expect(svc.createNode).toHaveBeenCalledWith(
      expect.objectContaining({ node_key: "node_1", node_type: "handoff", ai_handoff_department_id: null }),
    );
  });
});
