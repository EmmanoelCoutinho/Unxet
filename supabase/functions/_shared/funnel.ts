// IA no funil de vendas: põe o cliente da conversa no funil (cria a
// negociação na primeira etapa aberta do primeiro funil). Sem chamadas fora
// do Supabase, para dar para testar.

export const FUNNEL_TOOL_ADD = "funil_adicionar";

export const FUNNEL_TOOLS = [
  {
    name: FUNNEL_TOOL_ADD,
    description:
      "Coloca o cliente desta conversa no funil de vendas da empresa (cria a negociação dele). Use quando ele mostrar interesse de verdade em um serviço: pediu preço, quer marcar, quer saber como funciona para fazer. Se ele já tiver uma negociação aberta, nada muda.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        interesse: {
          type: "string",
          description: "O que o cliente quer, em poucas palavras (ex.: Botox, Limpeza de pele). Vira o título da negociação.",
        },
      },
      required: ["interesse"],
      additionalProperties: false,
    },
  },
];

export const FUNNEL_PROMPT = `## Funil de vendas
Quando o cliente mostrar interesse de verdade em um serviço, use ${FUNNEL_TOOL_ADD} uma vez, sem avisar o cliente. Ao marcar um horário, o cliente entra no funil sozinho.`;

export type FunnelResult = {
  dealId: string | null;
  created: boolean;
  title: string | null;
  stageName: string | null;
  error?: string;
};

const DEAL_TITLE_MAX = 120;

/** Título da negociação: o interesse do cliente, curto e sem espaços sobrando. */
export const dealTitle = (value: unknown, fallback = "Atendimento") => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, DEAL_TITLE_MAX);
};

/**
 * Negociação aberta do cliente; sem ela, cria uma na primeira etapa aberta do
 * primeiro funil. Nunca lança: o erro volta em `error`.
 */
export async function ensureOpenDeal(
  supabase: any,
  params: {
    clinicId: string;
    contactId: string | null;
    conversationId: string;
    title: string;
    value?: number | null;
  },
): Promise<FunnelResult> {
  const empty = { dealId: null, created: false, title: null, stageName: null };
  try {
    if (!params.contactId) return { ...empty, error: "Conversa sem cliente cadastrado." };

    const { data: open, error: openErr } = await supabase
      .from("deals")
      .select("id, title, stage_id, value")
      .eq("clinic_id", params.clinicId)
      .eq("contact_id", params.contactId)
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (openErr) throw openErr;
    if (open) {
      // Negociação sem valor ganha o preço do serviço marcado
      if (open.value == null && params.value != null) {
        await supabase.from("deals").update({ value: params.value }).eq("id", open.id);
      }
      return { dealId: open.id, created: false, title: open.title, stageName: null };
    }

    const { data: pipeline, error: pipeErr } = await supabase
      .from("pipelines")
      .select("id")
      .eq("clinic_id", params.clinicId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (pipeErr) throw pipeErr;
    if (!pipeline) return { ...empty, error: "A empresa não tem funil de vendas." };

    const { data: stage, error: stageErr } = await supabase
      .from("pipeline_stages")
      .select("id, name")
      .eq("pipeline_id", pipeline.id)
      .eq("kind", "open")
      .order("position", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (stageErr) throw stageErr;
    if (!stage) return { ...empty, error: "O funil não tem etapa aberta." };

    const title = dealTitle(params.title);
    const { data: created, error: insertErr } = await supabase
      .from("deals")
      .insert({
        clinic_id: params.clinicId,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        contact_id: params.contactId,
        title,
        value: params.value ?? null,
        source: "ai",
        source_conversation_id: params.conversationId,
        // No topo da etapa
        position: -Date.now() / 1000,
      })
      .select("id")
      .single();
    if (insertErr) throw insertErr;
    return { dealId: created.id, created: true, title, stageName: stage.name };
  } catch (err: any) {
    console.error("ensureOpenDeal error:", err);
    return { ...empty, error: String(err?.message ?? err) };
  }
}
