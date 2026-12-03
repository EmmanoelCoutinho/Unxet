// Chave Pix da empresa: validação por tipo e o texto que vai para o cliente.
// O texto segue o formato que a bolha já reconhece (messageQuickActions.ts)
// para mostrar "Copiar chave Pix", o mesmo que o WhatsApp gera ao receber Pix
// (evolutionContent.ts).

export type PixKeyType = "cpf" | "cnpj" | "phone" | "email" | "evp";

export const PIX_KEY_TYPES: { value: PixKeyType; label: string }[] = [
  { value: "phone", label: "Telefone" },
  { value: "cpf", label: "CPF" },
  { value: "cnpj", label: "CNPJ" },
  { value: "email", label: "E-mail" },
  { value: "evp", label: "Chave aleatória" },
];

export const pixKeyTypeLabel = (type: PixKeyType) =>
  PIX_KEY_TYPES.find((item) => item.value === type)?.label ?? "Pix";

// Limite do nome do recebedor (o mesmo do WhatsApp)
export const PIX_HOLDER_MAX = 56;

const digits = (value: string) => value.replace(/\D/g, "");
const allSame = (value: string) => /^(\d)\1*$/.test(value);

const isValidCpf = (cpf: string) => {
  if (cpf.length !== 11 || allSame(cpf)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += Number(cpf[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === Number(cpf[9]) && check(10) === Number(cpf[10]);
};

const isValidCnpj = (cnpj: string) => {
  if (cnpj.length !== 14 || allSame(cnpj)) return false;
  const check = (length: number) => {
    let sum = 0;
    let weight = length - 7;
    for (let i = 0; i < length; i += 1) {
      sum += Number(cnpj[i]) * weight;
      weight = weight === 2 ? 9 : weight - 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(cnpj[12]) && check(13) === Number(cnpj[13]);
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EVP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type PixKeyCheck = { ok: true; key: string } | { ok: false; error: string };

/**
 * Confere a chave digitada e devolve como ela é gravada e enviada:
 * CPF e CNPJ só com números, telefone como +55DDDNÚMERO, e-mail e chave
 * aleatória em minúsculas. É o formato que os bancos aceitam ao colar.
 */
export function normalizePixKey(type: PixKeyType, raw: string): PixKeyCheck {
  const value = String(raw ?? "").trim();
  if (!value) return { ok: false, error: "Digite a chave Pix." };

  switch (type) {
    case "cpf": {
      const cpf = digits(value);
      return isValidCpf(cpf) ? { ok: true, key: cpf } : { ok: false, error: "CPF inválido." };
    }
    case "cnpj": {
      const cnpj = digits(value);
      return isValidCnpj(cnpj) ? { ok: true, key: cnpj } : { ok: false, error: "CNPJ inválido." };
    }
    case "phone": {
      let phone = digits(value);
      // Aceita com ou sem o 55 do Brasil na frente
      if ((phone.length === 12 || phone.length === 13) && phone.startsWith("55")) {
        phone = phone.slice(2);
      }
      const ddd = Number(phone.slice(0, 2));
      const local = phone.slice(2);
      const validLocal =
        (local.length === 9 && local.startsWith("9")) || (local.length === 8 && /^[2-5]/.test(local));
      return ddd >= 11 && ddd <= 99 && validLocal
        ? { ok: true, key: `+55${phone}` }
        : { ok: false, error: "Telefone inválido. Use o DDD e o número, como (11) 91234-5678." };
    }
    case "email": {
      const email = value.toLowerCase();
      return EMAIL.test(email) && email.length <= 77
        ? { ok: true, key: email }
        : { ok: false, error: "E-mail inválido." };
    }
    case "evp": {
      const evp = value.toLowerCase();
      return EVP.test(evp)
        ? { ok: true, key: evp }
        : { ok: false, error: "Chave aleatória inválida. Ela tem 32 letras e números separados por traços." };
    }
  }
}

/** Chave para mostrar na tela (CPF, CNPJ e telefone com máscara) */
export function formatPixKey(type: PixKeyType, key: string): string {
  const d = digits(key);
  if (type === "cpf" && d.length === 11) {
    return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  if (type === "cnpj" && d.length === 14) {
    return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  }
  if (type === "phone" && (d.length === 12 || d.length === 13)) {
    const local = d.slice(4);
    const split = local.length - 4;
    return `+55 (${d.slice(2, 4)}) ${local.slice(0, split)}-${local.slice(split)}`;
  }
  return key;
}

/**
 * Mensagem enviada ao cliente. A chave vai sem máscara para o "Copiar chave
 * Pix" entregar exatamente o que se cola no banco.
 */
export function buildPixMessage(params: { type: PixKeyType; key: string; holderName: string }): string {
  return [
    `Chave Pix (${pixKeyTypeLabel(params.type)}): ${params.key}`,
    params.holderName.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
