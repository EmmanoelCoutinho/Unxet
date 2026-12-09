// Permissões que um cargo personalizado pode ter. Mesma lista de
// public.clinic_permission_catalog() (migration 20261109000000_custom_roles):
// adicionar uma permissão nova exige mudar os dois lugares.

export type Permission =
  | "conversations.all"
  | "dashboard.view"
  | "quick_messages.manage"
  | "tags.manage"
  | "file_library.manage"
  | "contacts.block"
  | "messages.delete"
  | "pix.manage"
  | "contacts.view"
  | "contacts.import"
  | "leads.all"
  | "campaigns.all"
  | "meta_templates.create"
  | "catalog.manage"
  | "agenda.manage"
  | "bots.manage"
  | "ai.manage"
  | "reports.view";

export type PermissionGroup = "Atendimento" | "Vendas e marketing" | "Automação" | "Gestão";

export type PermissionInfo = {
  key: Permission;
  group: PermissionGroup;
  label: string;
  description: string;
};

export const PERMISSIONS: PermissionInfo[] = [
  {
    key: "conversations.all",
    group: "Atendimento",
    label: "Todas as conversas",
    description: "Vê e atende conversas de todos os departamentos, como o administrador.",
  },
  {
    key: "dashboard.view",
    group: "Atendimento",
    label: "Painel",
    description: "Vê o Painel com a fila e a equipe em tempo real.",
  },
  {
    key: "quick_messages.manage",
    group: "Atendimento",
    label: "Gerenciar mensagens rápidas",
    description: "Cria, edita e apaga mensagens rápidas. Sem isso, só usa.",
  },
  {
    key: "tags.manage",
    group: "Atendimento",
    label: "Gerenciar etiquetas",
    description: "Cria, edita e apaga etiquetas. Sem isso, só aplica nas conversas.",
  },
  {
    key: "file_library.manage",
    group: "Atendimento",
    label: "Gerenciar banco de arquivos",
    description: "Adiciona, edita e apaga arquivos da biblioteca. Sem isso, só envia nas conversas.",
  },
  {
    key: "contacts.block",
    group: "Atendimento",
    label: "Bloquear contatos",
    description:
      "Bloqueia e desbloqueia contatos. As mensagens de um contato bloqueado não chegam e a empresa não envia para ele.",
  },
  {
    key: "messages.delete",
    group: "Atendimento",
    label: "Apagar mensagens",
    description:
      "Apaga mensagens enviadas nas conversas que atende. No WhatsApp por QR Code some também para o cliente.",
  },
  {
    key: "pix.manage",
    group: "Atendimento",
    label: "Gerenciar chaves Pix",
    description:
      "Cadastra e apaga as chaves Pix da empresa. Sem isso, só envia as chaves já cadastradas nas conversas.",
  },
  {
    key: "contacts.view",
    group: "Vendas e marketing",
    label: "Carteira de clientes",
    description: "Abre a Carteira de clientes.",
  },
  {
    key: "contacts.import",
    group: "Vendas e marketing",
    label: "Importar contatos",
    description:
      "Importa contatos para a Carteira por planilha, agenda do celular (.vcf) ou pelo WhatsApp por QR Code.",
  },
  {
    key: "leads.all",
    group: "Vendas e marketing",
    label: "Funil de toda a equipe",
    description: "Vê, passa para outra pessoa e apaga negociações de todos. Sem isso, só as próprias.",
  },
  {
    key: "campaigns.all",
    group: "Vendas e marketing",
    label: "Campanhas de toda a equipe",
    description: "Vê e edita campanhas criadas por outras pessoas. Sem isso, só as próprias.",
  },
  {
    key: "meta_templates.create",
    group: "Vendas e marketing",
    label: "Criar modelos da Meta",
    description: "Envia modelos de mensagem para a Meta aprovar.",
  },
  {
    key: "catalog.manage",
    group: "Vendas e marketing",
    label: "Gerenciar o catálogo",
    description: "Cadastra, edita e apaga produtos e fotos. Sem isso, só consulta.",
  },
  {
    key: "agenda.manage",
    group: "Atendimento",
    label: "Configurar a agenda",
    description:
      "Cadastra profissionais, serviços, horários de trabalho, folgas e lembretes. Sem isso, só marca e desmarca horários.",
  },
  {
    key: "bots.manage",
    group: "Automação",
    label: "Bots",
    description: "Cria e edita os bots de atendimento.",
  },
  {
    key: "ai.manage",
    group: "Automação",
    label: "Assistente com IA",
    description: "Edita o que a IA sabe sobre a empresa e vê o consumo do mês.",
  },
  {
    key: "reports.view",
    group: "Gestão",
    label: "Relatórios",
    description: "Vê os relatórios do período e exporta.",
  },
];

export const PERMISSION_GROUPS: PermissionGroup[] = [
  "Atendimento",
  "Vendas e marketing",
  "Automação",
  "Gestão",
];

/** O que o Atendente (cargo padrão) já pode. Igual a clinic_agent_default_permissions(). */
export const AGENT_DEFAULT_PERMISSIONS: Permission[] = ["meta_templates.create"];

/** Só o administrador: não entra em nenhum cargo personalizado. */
export const ADMIN_ONLY_AREAS = [
  "Atendentes e cargos",
  "Departamentos",
  "Configurações e integrações",
];

const KNOWN = new Set<string>(PERMISSIONS.map((p) => p.key));
export const isPermission = (value: string): value is Permission => KNOWN.has(value);

/**
 * Permissões de quem está logado. Administrador tem todas; atendente sem cargo
 * tem as do Atendente; com cargo, as do cargo (o que não está no catálogo é
 * ignorado).
 */
export const resolvePermissions = (
  role: string | null | undefined,
  rolePermissions: string[] | null | undefined,
): Set<Permission> => {
  if (role === "admin") return new Set(PERMISSIONS.map((p) => p.key));
  if (!rolePermissions) return new Set(AGENT_DEFAULT_PERMISSIONS);
  return new Set(rolePermissions.filter(isPermission));
};
