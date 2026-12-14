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

/** O que cada número do story quer dizer. */
export const STORY_METRIC_HELP = {
  reach: { label: "Alcance", help: "Contas diferentes que viram o story." },
  views: { label: "Visualizações", help: "Vezes que o story foi exibido, contando as repetições." },
  replies: { label: "Respostas", help: "Mensagens mandadas pelo story. Elas chegam como Direct nas Conversas." },
  shares: { label: "Compartilhamentos", help: "Vezes que o story foi enviado para outra pessoa." },
  profile_visits: { label: "Visitas ao perfil", help: "Pessoas que abriram o perfil a partir do story." },
  follows: { label: "Novos seguidores", help: "Pessoas que passaram a seguir a conta a partir do story." },
  taps_forward: { label: "Avançaram", help: "Toques para ir ao próximo story da conta." },
  taps_back: { label: "Voltaram", help: "Toques para ver de novo o story anterior. Costuma indicar interesse." },
  exits: { label: "Saíram", help: "Vezes que a pessoa fechou os stories aqui." },
  swipes_forward: { label: "Pularam", help: "Vezes que a pessoa passou para os stories de outra conta." },
} as const;

export type StoryMetricKey = keyof typeof STORY_METRIC_HELP;

/** Story some do Instagram 24 h depois de publicado. */
export const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const isStoryLive = (postedAt: string, now: number = Date.now()): boolean => {
  const at = Date.parse(postedAt);
  return !Number.isNaN(at) && now >= at && now - at < STORY_LIFETIME_MS;
};

/**
 * Quantas vezes, em média, cada conta viu o post (visualizações ÷ alcance),
 * com uma casa decimal. Sem os dois números, ou com alcance zero, não há média.
 */
export const viewsPerPerson = (views: number | null | undefined, reach: number | null | undefined): number | null => {
  if (typeof views !== "number" || typeof reach !== "number" || reach <= 0 || views < 0) return null;
  return Math.round((views / reach) * 10) / 10;
};
