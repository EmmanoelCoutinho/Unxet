// deno-lint-ignore-file
// @ts-nocheck
// Conta de implantação da Unxet dentro de uma empresa (admin-onboard-clinic e
// admin-implementation-account).

// Sem caracteres que se confundem (0/O, 1/l/I): a senha é copiada à mão às vezes
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Senha temporária, mostrada uma única vez no painel. */
export const generateTemporaryPassword = (length = 16) => {
  let out = "";
  // Descarta o resto para não favorecer as primeiras letras
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && out.length < length) out += ALPHABET[byte % ALPHABET.length];
    }
  }
  return out;
};

/** Cria a conta no Auth já confirmada, sem e-mail de convite. */
export const createImplementationUser = async (admin, name: string, email: string) => {
  const password = generateTemporaryPassword();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name, role: "admin" }
  });
  return { userId: data?.user?.id ?? null, password, error };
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
