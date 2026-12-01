import { describe, expect, it } from "vitest";
import { FUNNEL_TOOLS, dealTitle, ensureOpenDeal } from "./funnel";

// Supabase de mentira: cada tabela devolve a linha configurada e guarda o que
// foi inserido/alterado. Os filtros são ignorados.
const fakeSupabase = (rows: Record<string, any>) => {
  const inserted: any[] = [];
  const updated: any[] = [];
  const from = (table: string) => {
    let mode: "select" | "insert" | "update" = "select";
    let payload: any = null;
    const chain: any = {
      select: () => chain,
      insert: (row: any) => {
        mode = "insert";
        payload = row;
        return chain;
      },
      update: (row: any) => {
        mode = "update";
        payload = row;
        return chain;
      },
      eq: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      single: async () => {
        inserted.push({ table, ...payload });
        return { data: { id: "deal-new" }, error: null };
      },
      then: (resolve: (v: any) => void) => {
        if (mode === "update") updated.push({ table, ...payload });
        return resolve({ error: null });
      },
    };
    return chain;
  };
  return { client: { from }, inserted, updated };
};

const params = { clinicId: "c1", contactId: "ct1", conversationId: "cv1", title: "  Botox   facial " };

describe("ensureOpenDeal", () => {
  it("cliente sem negociação aberta entra na primeira etapa aberta, como criada pela IA", async () => {
    const fake = fakeSupabase({ pipelines: { id: "p1" }, pipeline_stages: { id: "s1", name: "Novo lead" } });
    const out = await ensureOpenDeal(fake.client, { ...params, value: 450 });
    expect(out).toMatchObject({ dealId: "deal-new", created: true, title: "Botox facial", stageName: "Novo lead" });
    expect(fake.inserted[0]).toMatchObject({
      table: "deals",
      pipeline_id: "p1",
      stage_id: "s1",
      contact_id: "ct1",
      value: 450,
      source: "ai",
      source_conversation_id: "cv1",
    });
  });

  it("cliente com negociação aberta não ganha outra; sem valor, recebe o preço do serviço", async () => {
    const fake = fakeSupabase({ deals: { id: "d1", title: "Limpeza", value: null } });
    const out = await ensureOpenDeal(fake.client, { ...params, value: 200 });
    expect(out).toMatchObject({ dealId: "d1", created: false, title: "Limpeza" });
    expect(fake.inserted).toHaveLength(0);
    expect(fake.updated[0]).toMatchObject({ table: "deals", value: 200 });
  });

  it("sem funil ou sem cliente, não cria e explica", async () => {
    const noPipeline = await ensureOpenDeal(fakeSupabase({}).client, params);
    expect(noPipeline.dealId).toBeNull();
    expect(noPipeline.error).toContain("funil");
    const noContact = await ensureOpenDeal(fakeSupabase({}).client, { ...params, contactId: null });
    expect(noContact.error).toContain("cliente");
  });
});

describe("funil", () => {
  it("título curto e sem espaços sobrando", () => {
    expect(dealTitle("  ")).toBe("Atendimento");
    expect(dealTitle("a".repeat(200))).toHaveLength(120);
  });

  it("ferramenta no formato estrito", () => {
    expect(FUNNEL_TOOLS[0].strict).toBe(true);
    expect(FUNNEL_TOOLS[0].input_schema.additionalProperties).toBe(false);
  });
});
