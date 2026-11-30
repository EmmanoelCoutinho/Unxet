// Contas extras do onboarding: além do primeiro administrador, a empresa já
// nasce com as outras contas pedidas pelo cliente. O total respeita o limite
// de atendentes do plano (o servidor e o banco conferem de novo).

export type ExtraAccountRole = "admin" | "agent";

export type ExtraAccountDraft = {
  key: string;
  name: string;
  email: string;
  role: ExtraAccountRole;
};

const isValidEmail = (email: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Quantas contas extras ainda cabem no plano. null = ilimitado.
export const remainingExtraSlots = (
  maxAttendants: number | null,
  extraCount: number,
  hasFirstUser = true,
) =>
  maxAttendants === null
    ? null
    : Math.max(0, maxAttendants - (hasFirstUser ? 1 : 0) - extraCount);

// Primeiro problema encontrado na lista, ou null se está tudo certo
export const validateExtraAccounts = (
  firstEmail: string,
  extras: Pick<ExtraAccountDraft, "name" | "email">[],
  plan: { name: string; max_attendants: number | null } | null,
  // Com a conta de implantação, o primeiro usuário é opcional
  { hasFirstUser = true, implementationEmail = "" } = {},
): string | null => {
  const total = (hasFirstUser ? 1 : 0) + extras.length;
  if (plan?.max_attendants != null && total > plan.max_attendants) {
    return `O plano ${plan.name} permite até ${plan.max_attendants} contas${hasFirstUser ? ", contando o primeiro usuário" : ""}. Remova ${total - plan.max_attendants} ou escolha outro plano.`;
  }

  const seen = new Set(
    [firstEmail, implementationEmail]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
  for (const [index, extra] of extras.entries()) {
    const label = `Conta ${index + (hasFirstUser ? 2 : 1)}`;
    const email = extra.email.trim().toLowerCase();
    if (!extra.name.trim()) return `${label}: informe o nome.`;
    if (!isValidEmail(email)) return `${label}: informe um e-mail válido.`;
    if (seen.has(email)) return `${label}: o e-mail ${email} já está na lista.`;
    seen.add(email);
  }
  return null;
};
