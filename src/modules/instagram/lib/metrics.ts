/** O que cada número do post quer dizer, para mostrar na tela. */
export const METRIC_HELP = {
  reach: {
    label: "Alcance",
    help: "Contas diferentes que viram o post. Quem viu várias vezes conta uma só.",
  },
  views: {
    label: "Visualizações",
    help: "Vezes que o post foi exibido, contando as repetições. É sempre igual ou maior que o alcance.",
  },
  likes: { label: "Curtidas", help: "Pessoas que curtiram o post." },
  comments: { label: "Comentários", help: "Comentários no post, sem contar as respostas." },
  saved: {
    label: "Salvamentos",
    help: "Pessoas que salvaram o post para ver depois. Costuma indicar interesse de verdade.",
  },
  shares: { label: "Compartilhamentos", help: "Vezes que o post foi enviado para outra pessoa ou para os stories." },
} as const;

export type MetricKey = keyof typeof METRIC_HELP;

/**
 * Quantas vezes, em média, cada conta viu o post (visualizações ÷ alcance),
 * com uma casa decimal. Sem os dois números, ou com alcance zero, não há média.
 */
export const viewsPerPerson = (views: number | null | undefined, reach: number | null | undefined): number | null => {
  if (typeof views !== "number" || typeof reach !== "number" || reach <= 0 || views < 0) return null;
  return Math.round((views / reach) * 10) / 10;
};
