// Contato (vCard) enviado no chat do WhatsApp. Mesmas regras de
// supabase/functions/_shared/contactCard.ts: a edge function valida de novo
// e grava a mensagem como texto neste formato.

export type SharedContact = {
  name: string;
  // só dígitos, com DDI
  phone: string;
};

const MAX_NAME_LENGTH = 100;

// Começando com "+", o DDI já veio junto; sem "+", número brasileiro sem
// o 55 (DDD + 8 ou 9 dígitos) ganha o DDI
export function normalizeContactPhone(raw: string): string | null {
  const value = raw.trim();
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) {
    return digits.length >= 10 && digits.length <= 15 ? digits : null;
  }
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  // sem "+", só número brasileiro (já com o 55)
  return /^55\d{10,11}$/.test(digits) ? digits : null;
}

export function buildSharedContact(
  name: string,
  phone: string,
): SharedContact | null {
  const cleanName = name.trim().slice(0, MAX_NAME_LENGTH);
  const cleanPhone = normalizeContactPhone(phone);
  if (!cleanName || !cleanPhone) return null;
  return { name: cleanName, phone: cleanPhone };
}

export function sharedContactText(contact: SharedContact): string {
  return `👤 Contato: ${contact.name} - +${contact.phone}`;
}

/**
 * Contato de uma mensagem enviada pelo Unxet (para o "Reenviar"): ela fica
 * gravada como texto, no formato de sharedContactText.
 */
export function sharedContactFromText(
  text: string | null | undefined,
): SharedContact | null {
  const match = String(text ?? "")
    .trim()
    .match(/^👤 Contato: (.+) - \+(\d{10,15})$/u);
  if (!match) return null;
  return buildSharedContact(match[1], `+${match[2]}`);
}

/** Um contato do cartão mostrado na conversa (enviado ou recebido). */
export type ContactCardEntry = {
  /** null quando o WhatsApp não mandou nome ("sem nome" / "Contato compartilhado") */
  name: string | null;
  /** só dígitos, com DDI; null quando não veio número que dê para usar */
  phone: string | null;
};

const CONTACT_LINE = /^👤 Contato: (.+)$/u;
const CONTACT_WITH_PHONE = /^(.*\S)\s+-\s+([+\d\s().-]+)$/;
const CONTACT_WITHOUT_DATA = "👤 Contato compartilhado";

/**
 * Contatos de uma mensagem para mostrar como cartão. Além do formato de
 * sharedContactText, aceita o que o evolution-in grava ao receber
 * (supabase/functions/_shared/evolutionContent.ts): vários contatos, um por
 * linha, número como veio no vCard (com ou sem +), "sem nome" e
 * "👤 Contato compartilhado". Qualquer outra linha: não é cartão.
 */
export function contactCardFromText(
  text: string | null | undefined,
): ContactCardEntry[] | null {
  const value = String(text ?? "").trim();
  if (!value.startsWith("👤")) return null;
  if (value === CONTACT_WITHOUT_DATA) return [{ name: null, phone: null }];
  const entries: ContactCardEntry[] = [];
  for (const line of value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const body = line.match(CONTACT_LINE)?.[1]?.trim();
    if (!body) return null;
    const withPhone = body.match(CONTACT_WITH_PHONE);
    const phone = withPhone ? normalizeContactPhone(withPhone[2]) : null;
    const name = (phone ? withPhone?.[1] : body)?.trim().slice(0, MAX_NAME_LENGTH) ?? "";
    entries.push({ name: name && name !== "sem nome" ? name : null, phone });
  }
  return entries.length ? entries : null;
}
