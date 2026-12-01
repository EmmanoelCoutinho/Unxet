import { describe, expect, it } from "vitest";
import {
  AGENDA_TOOLS,
  AGENDA_TOOL_BOOK,
  AGENDA_TOOL_CANCEL,
  AGENDA_TOOL_SLOTS,
  buildAgendaClock,
  buildAgendaMemory,
  buildAgendaPrompt,
  formatAgendaLog,
  formatSlotLabel,
  localIsoToDate,
  parseLocalDate,
  runAgendaTool,
  spreadPick,
  toLocalIso,
} from "./agendaTools";

const TZ = "America/Sao_Paulo";
const CLINIC = "00000000-0000-4000-8000-000000000001";
const PRO = "00000000-0000-4000-8000-0000000000a1";
const SVC = "00000000-0000-4000-8000-0000000000b1";
const CONTACT = "00000000-0000-4000-8000-0000000000c1";
const APPT = "00000000-0000-4000-8000-0000000000d1";

/**
 * Supabase de mentira: cada tabela devolve as linhas configuradas e guarda o
 * que foi inserido/alterado. Os filtros são ignorados (os testes montam só as
 * linhas que importam).
 */
const fakeSupabase = (config: {
  slots?: { professional_id: string; starts_at: string; ends_at: string }[];
  activeCount?: number;
  appointments?: any[];
  insertError?: { message: string } | null;
}) => {
  const inserted: any[] = [];
  const updated: any[] = [];
  const rpcCalls: any[] = [];
  const names: Record<string, any[]> = {
    agenda_professionals: [{ id: PRO, name: "Dra. Ana" }],
    agenda_services: [{ id: SVC, name: "Consulta" }],
  };
  const builder = (table: string) => {
    let mode: "select" | "insert" | "update" = "select";
    let head = false;
    let payload: any = null;
    const chain: any = {
      select: (_cols?: string, opts?: { head?: boolean }) => {
        head = Boolean(opts?.head);
        return chain;
      },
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
      in: () => chain,
      gt: () => chain,
      order: () => chain,
      limit: () => chain,
      single: async () => {
        if (mode === "insert") {
          if (config.insertError) return { data: null, error: config.insertError };
          inserted.push({ table, ...payload });
          return { data: { id: APPT }, error: null };
        }
        return { data: null, error: null };
      },
      maybeSingle: async () => ({ data: (config.appointments ?? [])[0] ?? null, error: null }),
      then: (resolve: (v: any) => void) => {
        if (mode === "update") {
          updated.push({ table, ...payload });
          return resolve({ error: null });
        }
        if (head) return resolve({ count: config.activeCount ?? 0, error: null });
        if (table in names) return resolve({ data: names[table], error: null });
        return resolve({ data: config.appointments ?? [], error: null });
      },
    };
    return chain;
  };
  return {
    client: {
      from: builder,
      rpc: async (name: string, args: any) => {
        rpcCalls.push({ name, args });
        return { data: config.slots ?? [], error: null };
      },
    },
    inserted,
    updated,
    rpcCalls,
  };
};

const ctx = (supabase: any) => ({
  supabase,
  clinicId: CLINIC,
  conversationId: "conv-1",
  contactId: CONTACT,
  timeZone: TZ,
  now: () => new Date("2026-11-26T12:00:00Z"),
});

describe("datas no fuso da empresa", () => {
  it("converte o horário local para o instante e volta", () => {
    const date = localIsoToDate("2026-11-28T14:30", TZ);
    expect(date?.toISOString()).toBe("2026-11-28T17:30:00.000Z");
    expect(toLocalIso(date!, TZ)).toBe("2026-11-28T14:30");
    expect(formatSlotLabel(date!, TZ)).toBe("sábado, 28/11 às 14:30");
  });

  it("recusa formato ou data que não existe", () => {
    expect(localIsoToDate("28/11/2026 14:30", TZ)).toBeNull();
    expect(localIsoToDate("2026-02-30T10:00", TZ)).toBeNull();
    expect(parseLocalDate("2026-11-31")).toBeNull();
    expect(parseLocalDate("2026-12-01")).toBe("2026-12-01");
  });

  it("acerta fuso com horário de verão (Nova York)", () => {
    expect(localIsoToDate("2026-07-01T09:00", "America/New_York")?.toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(localIsoToDate("2026-12-01T09:00", "America/New_York")?.toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });
});

describe("ferramentas", () => {
  it("todas no formato estrito, com todos os campos obrigatórios", () => {
    for (const tool of AGENDA_TOOLS) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
      expect([...tool.input_schema.required].sort()).toEqual(Object.keys(tool.input_schema.properties).sort());
    }
  });

  it("data de hoje fica fora das instruções (cache), no fuso da empresa", () => {
    const clock = buildAgendaClock({ now: new Date("2026-11-26T12:00:00Z"), timeZone: TZ });
    expect(clock).toContain("quinta-feira, 26/11/2026, 09:00");
  });

  it("instruções trazem serviços e profissionais, sem a hora (iguais a cada resposta)", () => {
    const prompt = buildAgendaPrompt({
      services: [{ id: SVC, name: "Consulta", duration_minutes: 30, price: "150.00", description: "Primeira vez" }],
      professionals: [{ id: PRO, name: "Dra. Ana", specialty: "Dermatologista", service_ids: [SVC] }],
    });
    expect(prompt).not.toMatch(/\d{2}:\d{2}/);
    expect(prompt).toContain(`- Consulta (id ${SVC}; 30 min; preço R$`);
    expect(prompt).toContain("com Dra. Ana): Primeira vez");
    expect(prompt).toContain(`- Dra. Ana, Dermatologista (id ${PRO})`);
  });
});

describe("runAgendaTool", () => {
  const slot = { professional_id: PRO, starts_at: "2026-11-28T17:30:00+00:00", ends_at: "2026-11-28T18:00:00+00:00" };

  it("horários livres saem no horário local, com o profissional", async () => {
    const fake = fakeSupabase({ slots: [slot] });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_SLOTS, {
      servico_id: SVC,
      profissional_id: null,
      data_inicial: "2026-11-28",
      dias: 30,
    });
    expect(out.isError).toBeFalsy();
    expect(out.result).toContain("inicio 2026-11-28T14:30 (sábado, 28/11 às 14:30) com Dra. Ana");
    // No máximo 7 dias por consulta
    expect(fake.rpcCalls[0].args).toMatchObject({ p_from: "2026-11-28", p_days: 7, p_professional_id: null });
  });

  it("marca só horário que está livre, para o cliente da conversa", async () => {
    const fake = fakeSupabase({ slots: [slot] });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_BOOK, {
      servico_id: SVC,
      profissional_id: PRO,
      inicio: "2026-11-28T14:30",
      observacao: "primeira vez",
    });
    expect(out.isError).toBeFalsy();
    expect(out.result).toContain("Marcado: Consulta com Dra. Ana, sábado, 28/11 às 14:30");
    expect(fake.inserted[0]).toMatchObject({
      table: "appointments",
      contact_id: CONTACT,
      source: "ai",
      conversation_id: "conv-1",
      starts_at: slot.starts_at,
      ends_at: slot.ends_at,
      notes: "primeira vez",
    });
    expect(out.events?.[0]?.type).toBe("appointment_booked");
  });

  it("não marca horário que não veio da consulta", async () => {
    const fake = fakeSupabase({ slots: [slot] });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_BOOK, {
      servico_id: SVC,
      profissional_id: PRO,
      inicio: "2026-11-28T15:00",
      observacao: null,
    });
    expect(out.isError).toBe(true);
    expect(fake.inserted).toHaveLength(0);
  });

  it("não deixa o cliente acumular horários", async () => {
    const fake = fakeSupabase({ slots: [slot], activeCount: 3 });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_BOOK, {
      servico_id: SVC,
      profissional_id: PRO,
      inicio: "2026-11-28T14:30",
      observacao: null,
    });
    expect(out.isError).toBe(true);
    expect(out.result).toContain("já tem 3 horários");
  });

  it("remarca mesmo com o limite de horários: marca o novo e desmarca o antigo", async () => {
    const OLD = "00000000-0000-4000-8000-0000000000e1";
    const old = { id: OLD, starts_at: "2026-11-27T17:30:00+00:00", status: "scheduled", professional_id: PRO, service_id: SVC };
    const fake = fakeSupabase({ slots: [slot], activeCount: 3, appointments: [old] });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_BOOK, {
      servico_id: SVC,
      profissional_id: PRO,
      inicio: "2026-11-28T14:30",
      observacao: null,
      remarca_agendamento_id: OLD,
    });
    expect(out.isError).toBeFalsy();
    expect(fake.inserted).toHaveLength(1);
    expect(fake.updated[0]).toMatchObject({ status: "cancelled", cancel_reason: "Remarcado pelo cliente no WhatsApp" });
    expect(out.result).toContain("Horário antigo desmarcado");
    expect(out.events?.map((e) => e.type)).toEqual(["appointment_booked", "appointment_cancelled"]);
    expect(out.events?.[0].metadata.rescheduled_from).toBe(OLD);
  });

  it("não remarca horário que não é do cliente", async () => {
    const fake = fakeSupabase({ slots: [slot], appointments: [] });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_BOOK, {
      servico_id: SVC,
      profissional_id: PRO,
      inicio: "2026-11-28T14:30",
      observacao: null,
      remarca_agendamento_id: APPT,
    });
    expect(out.isError).toBe(true);
    expect(fake.inserted).toHaveLength(0);
  });

  it("sem cliente na conversa, não marca", async () => {
    const fake = fakeSupabase({ slots: [slot] });
    const out = await runAgendaTool({ ...ctx(fake.client), contactId: null }, AGENDA_TOOL_BOOK, {
      servico_id: SVC,
      profissional_id: PRO,
      inicio: "2026-11-28T14:30",
      observacao: null,
    });
    expect(out.isError).toBe(true);
  });

  it("desmarca só horário futuro do próprio cliente", async () => {
    const future = { id: APPT, starts_at: "2026-11-28T17:30:00+00:00", status: "scheduled", professional_id: PRO, service_id: SVC };
    const fake = fakeSupabase({ appointments: [future] });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_CANCEL, { agendamento_id: APPT, motivo: null });
    expect(out.isError).toBeFalsy();
    expect(fake.updated[0]).toMatchObject({ status: "cancelled", cancel_reason: "Desmarcado pelo cliente no WhatsApp" });

    const past = { ...future, starts_at: "2026-11-20T17:30:00+00:00" };
    const fakePast = fakeSupabase({ appointments: [past] });
    const outPast = await runAgendaTool(ctx(fakePast.client), AGENDA_TOOL_CANCEL, { agendamento_id: APPT, motivo: null });
    expect(outPast.isError).toBe(true);
    expect(fakePast.updated).toHaveLength(0);
  });

  // Dia cheio, de 30 em 30 min das 9h às 19h (horário de Brasília = UTC-3)
  const fullDay = Array.from({ length: 20 }, (_, i) => {
    const start = new Date(Date.UTC(2026, 10, 28, 12, 0) + i * 30 * 60_000);
    return {
      professional_id: PRO,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
    };
  });

  it("cliente que quer à tarde recebe só horários da tarde", async () => {
    const fake = fakeSupabase({ slots: fullDay });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_SLOTS, {
      servico_id: SVC,
      profissional_id: null,
      data_inicial: "2026-11-28",
      dias: 1,
      periodo: "tarde",
    });
    expect(out.isError).toBeFalsy();
    expect(out.result).toContain("às 12:00");
    expect(out.result).toContain("às 17:30");
    expect(out.result).not.toContain("às 11:30");
    expect(out.result).not.toContain("às 18:00");
    expect(fake.rpcCalls[0].args.p_limit).toBe(500);
  });

  it("sem período, as opções vão da manhã ao fim do dia", async () => {
    const many = Array.from({ length: 7 }, (_, d) =>
      fullDay.map((row) => ({
        ...row,
        starts_at: new Date(new Date(row.starts_at).getTime() + d * 86_400_000).toISOString(),
      })),
    ).flat();
    const fake = fakeSupabase({ slots: many });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_SLOTS, {
      servico_id: SVC,
      profissional_id: null,
      data_inicial: "2026-11-28",
      dias: 7,
      periodo: "qualquer",
    });
    expect(out.result).toContain("sábado, 28/11 às 09:00");
    expect(out.result).toContain("sábado, 28/11 às 18:30");
    expect(out.result).toContain("consulte de novo com o período");
  });

  it("período sem horário livre avisa a parte do dia", async () => {
    const fake = fakeSupabase({ slots: fullDay.slice(0, 4) });
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_SLOTS, {
      servico_id: SVC,
      profissional_id: null,
      data_inicial: "2026-11-28",
      dias: 1,
      periodo: "noite",
    });
    expect(out.result).toContain("Nenhum horário livre à noite");
  });

  it("id inválido não chega no banco", async () => {
    const fake = fakeSupabase({});
    const out = await runAgendaTool(ctx(fake.client), AGENDA_TOOL_SLOTS, {
      servico_id: "consulta",
      profissional_id: null,
      data_inicial: "2026-11-28",
      dias: 1,
    });
    expect(out.isError).toBe(true);
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

describe("spreadPick", () => {
  it("pega começo, meio e fim, na ordem", () => {
    expect(spreadPick([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([1, 5, 9]);
    expect(spreadPick([1, 2], 4)).toEqual([1, 2]);
    expect(spreadPick([1, 2, 3], 1)).toEqual([1]);
  });
});

describe("memória da agenda", () => {
  it("guarda as consultas mais recentes, inteiras, até o limite", () => {
    const log = formatAgendaLog([
      { name: "agenda_horarios_livres", input: { periodo: "manha" }, result: "x".repeat(3950) },
      { name: "agenda_horarios_livres", input: { periodo: "tarde" }, result: "Horários livres:\n- inicio 2026-11-28T14:30" },
    ]);
    expect(log).toContain('"periodo":"tarde"');
    expect(log).toContain("2026-11-28T14:30");
    expect(log).not.toContain('"periodo":"manha"');
  });

  it("sem consulta, nada entra nas instruções", () => {
    expect(buildAgendaMemory(null)).toBe("");
    expect(buildAgendaMemory("agenda_horarios_livres {}\nok")).toContain("## Consultas da agenda");
  });
});
