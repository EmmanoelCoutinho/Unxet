// Conta de implantação: administrador da Unxet dentro da empresa, enquanto a
// implantação acontece. Não ocupa vaga do plano e é encerrada pelo painel.

export type ImplementationAccount = {
  user_id: string;
  name: string | null;
  email: string | null;
  since: string | null;
  // Outro administrador já aceitou o convite: dá para encerrar
  client_admin_ready: boolean;
};

export type ImplementationCredentials = { email: string; password: string };

// Aviso no painel depois disso: a conta lê as conversas da empresa
export const IMPLEMENTATION_LONG_DAYS = 30;

// Cada conta pertence a uma única empresa, então o e-mail muda por empresa.
// O "+empresa" entrega tudo na mesma caixa.
export const suggestImplementationEmail = (clinicName: string) => {
  const slug = clinicName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 30);
  return slug ? `implantacao+${slug}@unxet.com.br` : "";
};

export const implementationDays = (since: string | null, now = new Date()) =>
  since
    ? Math.max(0, Math.floor((now.getTime() - new Date(since).getTime()) / 86_400_000))
    : 0;
