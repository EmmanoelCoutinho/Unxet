import type {
  CommercialStatus,
  ContactChannel,
  ContactStatus,
} from "../../modules/contacts/types/contacts";
import { recipientLabel } from "../../modules/scheduledMessages/utils/schedule";

export const channelLabels: Record<ContactChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
};

export const statusLabels: Record<ContactStatus, string> = {
  active: "Ativo",
  inactive: "Inativo",
  archived: "Arquivado",
};

export const commercialStatusLabels: Record<CommercialStatus, string> = {
  lead: "Lead",
  interested: "Interessado",
  negotiation: "Negociação",
  customer: "Cliente",
  lost: "Perdido",
};

export const formatDateTime = (value: string | null) => {
  if (!value) return "Sem registro";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
};

// Cliente sem nome (ex.: criado por mensagem enviada pelo celular) aparece pelo telefone
export const contactDisplayName = (contact: { name: string | null; phone: string | null }) =>
  recipientLabel({ name: contact.name, phone: contact.phone ?? "" }) || "Sem nome";

export const getInitials = (name: string | null | undefined) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
