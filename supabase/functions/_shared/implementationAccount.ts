// deno-lint-ignore-file
// @ts-nocheck
// Conta de implantação da Unxet dentro de uma empresa (admin-onboard-clinic e
// admin-implementation-account).

// Sem caracteres que se confundem (0/O, 1/l/I): a senha é copiada à mão às vezes
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?";

/** Senha temporária, mostrada uma única vez no painel. */
export const generateTemporaryPassword = (length = 16) => {
  // O Auth exige minúscula, maiúscula, número e caractere especial: sorteia de
  // novo até ter os quatro (sem isso, ~1 em 3 senhas sairia faltando algum)
  for (;;) {
    let out = "";
    // Descarta o resto para não favorecer as primeiras letras
    const limit = 256 - (256 % ALPHABET.length);
    while (out.length < length) {
      for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
        if (byte < limit && out.length < length) out += ALPHABET[byte % ALPHABET.length];
      }
    }
    if (/[a-z]/.test(out) && /[A-Z]/.test(out) && /\d/.test(out) && /[^A-Za-z0-9]/.test(out)) return out;
  }
};

const DOMAIN = "unxet.com.br";
const MAX_ATTEMPTS = 5;

/** E-mail de login: implantacao+empresa@unxet.com.br (o sufixo evita repetição). */
export const implementationEmail = (clinicName: string, suffix = "") => {
  const slug = clinicName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 30);
  return `implantacao+${[slug || "empresa", suffix].filter(Boolean).join("-")}@${DOMAIN}`;
};

/**
 * Cria a conta no Auth já confirmada, sem e-mail de convite. O e-mail é gerado
 * pelo nome da empresa; se já existir (empresas com o mesmo nome), ganha um
 * sufixo.
 */
export const createImplementationUser = async (admin, name: string, clinicName: string) => {
  const password = generateTemporaryPassword();
  let error = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const email = implementationEmail(
      clinicName,
      attempt === 0 ? "" : crypto.randomUUID().slice(0, 4)
    );
    const result = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name, role: "admin" }
    });
    error = result.error;
    if (!error) return { userId: result.data?.user?.id ?? null, email, password, error };
    if (error.code !== "email_exists" && !/already.*registered/i.test(error.message ?? "")) break;
  }
  return { userId: null, email: null, password, error };
};

/** Avisa os aparelhos em que a pessoa está logada: o app confere a sessão e desloga. */
export const broadcastSessionRevoked = async (userId: string) => {
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const resp = await fetch(`${Deno.env.get("SUPABASE_URL")}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`
    },
    body: JSON.stringify({
      messages: [{ topic: `user-session:${userId}`, event: "revoked", payload: {} }]
    })
  });
  if (!resp.ok) throw new Error(`broadcast ${resp.status}`);
};
