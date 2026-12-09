// deno-lint-ignore-file
// @ts-nocheck
// Regras da importação de contatos (sem dependência de Deno: testadas no
// Vitest). Usadas pela edge function import-contacts.

import { brazilianPhoneVariants, isPlaceholderName, normalizeTypedPhone, onlyDigits } from "./startConversation.ts";

export const MAX_IMPORT_ROWS = 5000;
const MAX_NAME = 120;
const MAX_EMAIL = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ImportRowInput = { name?: unknown; phone?: unknown; email?: unknown };

export type ImportRowStatus = "new" | "existing" | "duplicate" | "invalid";

export type ImportRow = {
  name: string | null;
  phone: string | null;
  email: string | null;
  /** Telefone como veio, para mostrar na prévia quando não deu para ler. */
  raw_phone: string;
  status: ImportRowStatus;
  existing_contact_id?: string | null;
  existing_name?: string | null;
};

const cleanName = (value: unknown) => {
  const name = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  return name && !isPlaceholderName(name) ? name : null;
};

const cleanEmail = (value: unknown) => {
  const email = String(value ?? "").trim().toLowerCase();
  return email && email.length <= MAX_EMAIL && EMAIL_RE.test(email) ? email : null;
};

/**
 * Telefone da planilha -> dígitos com DDI. Aceita "+55 (91) 98000-0000",
 * "91980000000", "5591980000000" e "+351 912 345 678". Número de outro país
 * sem o + só entra se tiver 12 ou 13 dígitos (mesma regra do Novo cliente).
 */
export const normalizeImportPhone = (value: unknown): string | null => {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  // "00" na frente é o jeito internacional de discar o +
  const withPlus = raw.replace(/^00(?=\d)/, "+");
  return normalizeTypedPhone(withPlus);
};

/**
 * Normaliza as linhas e marca as repetidas dentro do próprio arquivo (o mesmo
 * celular com e sem o 9 conta como repetido). Ainda não olha a Carteira.
 */
export const normalizeImportRows = (rows: ImportRowInput[]): ImportRow[] => {
  const seen = new Set<string>();
  return (rows ?? []).slice(0, MAX_IMPORT_ROWS).map((row) => {
    const rawPhone = String(row?.phone ?? "").trim().slice(0, 40);
    const phone = normalizeImportPhone(rawPhone);
    const base = {
      name: cleanName(row?.name),
      phone,
      email: cleanEmail(row?.email),
      raw_phone: rawPhone,
    };
    if (!phone) return { ...base, status: "invalid" as const };
    const variants = brazilianPhoneVariants(phone);
    if (variants.some((v) => seen.has(v))) return { ...base, status: "duplicate" as const };
    variants.forEach((v) => seen.add(v));
    return { ...base, status: "new" as const };
  });
};

/**
 * Marca como "existing" as linhas cujo telefone (com ou sem o 9) já está na
 * Carteira. existing: contatos da empresa { id, phone, name }.
 */
export const markExistingRows = (
  rows: ImportRow[],
  existing: Array<{ id: string; phone: string | null; name: string | null }>,
): ImportRow[] => {
  const byPhone = new Map<string, { id: string; name: string | null }>();
  for (const contact of existing ?? []) {
    if (contact?.phone && !byPhone.has(contact.phone)) byPhone.set(contact.phone, contact);
  }
  return rows.map((row) => {
    if (row.status !== "new" || !row.phone) return row;
    const found = byPhone.get(row.phone) ??
      brazilianPhoneVariants(row.phone).map((v) => byPhone.get(v)).find(Boolean);
    if (!found) return row;
    return { ...row, status: "existing" as const, existing_contact_id: found.id, existing_name: found.name ?? null };
  });
};

/** Todos os formatos de telefone a procurar na Carteira (com e sem o 9). */
export const phonesToLookup = (rows: ImportRow[]) => {
  const phones = new Set<string>();
  for (const row of rows) {
    if (row.status === "new" && row.phone) brazilianPhoneVariants(row.phone).forEach((p) => phones.add(p));
  }
  return [...phones];
};

/**
 * Resposta do /chat/findContacts da Evolution -> linhas para importar.
 * Fica só quem tem número de WhatsApp (@s.whatsapp.net): grupos, listas de
 * transmissão, status e contatos que só vieram com o código interno (@lid)
 * ficam de fora. O próprio número da conexão também.
 */
export const parseEvolutionContacts = (json: unknown, ownPhone?: string | null): ImportRowInput[] => {
  const list = Array.isArray(json) ? json : Array.isArray(json?.contacts) ? json.contacts : [];
  const own = onlyDigits(ownPhone);
  const ownVariants = own ? new Set(brazilianPhoneVariants(own)) : new Set<string>();
  const rows: ImportRowInput[] = [];
  for (const entry of list) {
    const jid = String(entry?.remoteJid ?? entry?.id ?? "");
    if (!jid.endsWith("@s.whatsapp.net")) continue;
    const phone = onlyDigits(jid.split("@")[0].split(":")[0]);
    if (!/^\d{8,15}$/.test(phone) || ownVariants.has(phone)) continue;
    // Sem nome, a Evolution repete o número no pushName
    const pushName = String(entry?.pushName ?? entry?.name ?? "").trim();
    const name = pushName && /\p{L}/u.test(pushName) ? pushName : null;
    rows.push({ name, phone: `+${phone}` });
  }
  return rows;
};

export const summarizeRows = (rows: ImportRow[]) => {
  const summary = { total: rows.length, new: 0, existing: 0, duplicate: 0, invalid: 0 };
  for (const row of rows) summary[row.status] += 1;
  return summary;
};
