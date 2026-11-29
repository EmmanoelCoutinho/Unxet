// Custo estimado do Assistente com IA, a partir dos tokens gravados por mês
// em clinic_ai_usage. Preços oficiais da Anthropic em US$ por milhão de tokens.
//
// O bot-engine usa o modelo da variável AI_MODEL (padrão claude-haiku-5-5):
// mantenha AI_COST_MODEL igual a ela. A entrada gravada soma tokens novos,
// gravados e lidos do cache, todos cobrados aqui pelo preço cheio de entrada:
// o valor é um teto (o cache sai mais barato).

export type AiModelPrice = { input: number; output: number };

export const AI_MODEL_PRICES: Record<string, AiModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  // Até 100 mil tokens por pedido (as respostas do bot ficam bem abaixo disso)
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40 },
};

export const AI_COST_MODEL = "claude-haiku-5-5";

/** Custo em US$ dos tokens, pelo preço do modelo. */
export function aiCostUsd(
  inputTokens: number,
  outputTokens: number,
  model: string = AI_COST_MODEL,
) {
  const price = AI_MODEL_PRICES[model] ?? AI_MODEL_PRICES[AI_COST_MODEL];
  return (
    (Math.max(0, inputTokens) * price.input +
      Math.max(0, outputTokens) * price.output) /
    1_000_000
  );
}

const usd = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatUsd = (value: number) =>
  value > 0 && value < 0.01 ? "< US$ 0,01" : usd.format(value);
