// Mensagens trocadas entre a tela e o worker do corretor.

export type SpellRequest =
  | { id: number; type: "check"; words: string[] }
  | { id: number; type: "suggest"; word: string };

export type SpellResponse =
  | { id: number; type: "check"; correct: boolean[] }
  | { id: number; type: "suggest"; suggestions: string[] }
  | { id: number; type: "error"; message: string };
