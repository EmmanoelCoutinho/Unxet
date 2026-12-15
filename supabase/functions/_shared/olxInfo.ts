// Leitura das informações dos anúncios da OLX: saldo do plano e destaques.
// Funções puras (sem Deno), testadas em olxInfo.test.ts e usadas por
// olx-connect (saldo) e olx-ads (destaques do imóvel).

export type OlxCounter = { performed: number; available: number; total: number };

export type OlxBalance = {
  planName: string | null;
  ads: OlxCounter | null;
  bumpsPlan: OlxCounter | null;
  bumpsAdditional: OlxCounter | null;
  lastRenewAt: string | null;
  nextRenewAt: string | null;
};

export type OlxBumps = { last: string[]; next: string[] };

const MAX_DATES = 10;

const count = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 && n < 1_000_000 ? Math.floor(n) : null;
};

const counter = (value: unknown): OlxCounter | null => {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const performed = count(row.performed);
  const available = count(row.available);
  const total = count(row.total);
  if (performed === null || available === null || total === null) return null;
  return { performed, available, total };
};

/**
 * Data da OLX para ISO. O saldo vem em UTC sem o "Z" ("2022-06-30T16:36:32.069324");
 * os destaques vêm com espaço ("2022-09-01 00:00:00.00000"). Sem fuso = UTC.
 */
export const olxDate = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  const ms = m[3] ? m[3].slice(0, 4).padEnd(4, "0") : "";
  const date = new Date(`${m[1]}T${m[2]}${ms}${m[4] ?? "Z"}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const text = (value: unknown, max: number) => {
  const t = typeof value === "string" ? value.trim() : "";
  return t ? t.slice(0, max) : null;
};

/** Resposta de GET /autoupload/balance. null quando não dá para ler. */
export const parseOlxBalance = (body: unknown): OlxBalance | null => {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const row = body as Record<string, unknown>;
  const bumps = row.bumps && typeof row.bumps === "object" ? (row.bumps as Record<string, unknown>) : {};
  const balance: OlxBalance = {
    planName: text(row.name, 120),
    ads: counter(row.ads),
    bumpsPlan: counter(bumps.plan),
    bumpsAdditional: counter(bumps.additional),
    lastRenewAt: olxDate(row.last_renew_date),
    nextRenewAt: olxDate(row.next_renew_date),
  };
  return balance.ads || balance.bumpsPlan || balance.bumpsAdditional ? balance : null;
};

const dates = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return list
    .map(olxDate)
    .filter((d): d is string => Boolean(d))
    .sort()
    .slice(-MAX_DATES);
};

/**
 * Resposta de GET /autoupload/v1/bump/ads. A documentação usa os dois nomes
 * (lastBumps/nextBump no exemplo, last_bumps/next_bumps na tabela). Anúncio
 * sem destaque vem com reason NOT_FOUND e fica de fora.
 */
export const parseOlxBumps = (body: unknown): Map<string, OlxBumps> => {
  const result = new Map<string, OlxBumps>();
  if (!Array.isArray(body)) return result;
  for (const item of body) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = typeof row.id === "string" || typeof row.id === "number" ? String(row.id) : "";
    if (!/^\d{1,20}$/.test(id) || row.reason) continue;
    const last = dates(row.lastBumps ?? row.last_bumps);
    const next = dates(row.nextBump ?? row.nextBumps ?? row.next_bumps);
    if (last.length || next.length) result.set(id, { last, next });
  }
  return result;
};

/** Último destaque já aplicado e o próximo agendado (para a tela). */
export const bumpSummary = (bumps: OlxBumps | undefined, now = Date.now()) => {
  if (!bumps) return { lastAt: null, nextAt: null };
  const past = [...bumps.last, ...bumps.next].filter((d) => new Date(d).getTime() <= now).sort();
  const future = bumps.next.filter((d) => new Date(d).getTime() > now).sort();
  return { lastAt: past.at(-1) ?? null, nextAt: future[0] ?? null };
};
