import { describe, expect, it } from "vitest";
import { canReplyAssignedConversation } from "./conversationParticipants";

// Cliente falso: participantes da conversa e quem tem "ver todas as conversas"
const fakeAdmin = ({
  participants = [] as string[],
  seesAll = [] as string[],
  permissionError = false,
} = {}) => ({
  from: () => {
    const filters: Record<string, string> = {};
    const query = {
      select: () => query,
      eq: (column: string, value: string) => {
        filters[column] = value;
        return query;
      },
      maybeSingle: async () => ({
        data: participants.includes(filters.user_id) ? { id: "p1" } : null,
        error: null,
      }),
    };
    return query;
  },
  rpc: async (_name: string, args: { p_user_id: string; p_permission: string }) =>
    permissionError
      ? { data: null, error: { message: "falhou" } }
      : {
          data: args.p_permission === "conversations.all" && seesAll.includes(args.p_user_id),
          error: null,
        },
});

const conversation = { id: "c1", clinic_id: "k1", assigned_user_id: "dono" };

describe("canReplyAssignedConversation", () => {
  it("o responsável responde", async () => {
    expect(await canReplyAssignedConversation(fakeAdmin(), conversation, "dono")).toBe(true);
  });

  it("quem foi adicionado à conversa responde", async () => {
    const admin = fakeAdmin({ participants: ["ajudante"] });
    expect(await canReplyAssignedConversation(admin, conversation, "ajudante")).toBe(true);
  });

  it("admin e supervisor (ver todas) respondem sem se adicionar", async () => {
    const admin = fakeAdmin({ seesAll: ["chefe"] });
    expect(await canReplyAssignedConversation(admin, conversation, "chefe")).toBe(true);
  });

  it("outro atendente não responde", async () => {
    expect(await canReplyAssignedConversation(fakeAdmin(), conversation, "colega")).toBe(false);
  });

  it("erro ao checar a permissão nega", async () => {
    const admin = fakeAdmin({ seesAll: ["chefe"], permissionError: true });
    expect(await canReplyAssignedConversation(admin, conversation, "chefe")).toBe(false);
  });
});
