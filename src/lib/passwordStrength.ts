// Regras de senha da Unxet. O Supabase Auth repete no servidor o tamanho e os
// tipos de caractere (lower_upper_letters_digits_symbols) e recusa senhas que
// já vazaram na internet; a regra do nome fica só aqui.

export const PASSWORD_MIN_LENGTH = 8;

export type PasswordRuleId = "length" | "lower" | "upper" | "digit" | "symbol" | "no_name";
export type PasswordRule = { id: PasswordRuleId; label: string; ok: boolean };

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Pedaços do nome e do e-mail que não podem estar na senha (3 letras ou mais). */
export const personalWords = (params: { name?: string | null; email?: string | null }) => {
  const fromName = normalize(params.name ?? "").split(/[^a-z0-9]+/);
  const fromEmail = normalize((params.email ?? "").split("@")[0]).split(/[^a-z0-9]+/);
  return [...new Set([...fromName, ...fromEmail])].filter((w) => w.length >= 3);
};

export const containsPersonalWord = (password: string, words: string[]) => {
  const p = normalize(password);
  return words.some((w) => p.includes(w));
};

export const passwordRules = (password: string, words: string[] = []): PasswordRule[] => [
  { id: "length", label: `Pelo menos ${PASSWORD_MIN_LENGTH} caracteres`, ok: password.length >= PASSWORD_MIN_LENGTH },
  { id: "upper", label: "Uma letra maiúscula", ok: /[A-Z]/.test(password) },
  { id: "lower", label: "Uma letra minúscula", ok: /[a-z]/.test(password) },
  { id: "digit", label: "Um número", ok: /\d/.test(password) },
  { id: "symbol", label: "Um caractere especial (!@#$%&*…)", ok: /[^A-Za-z0-9\s]/.test(password) },
  { id: "no_name", label: "Sem o seu nome", ok: password.length > 0 && !containsPersonalWord(password, words) },
];

export const isStrongPassword = (password: string, words: string[] = []) =>
  passwordRules(password, words).every((rule) => rule.ok);
