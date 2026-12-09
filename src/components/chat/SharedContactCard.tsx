import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import {
  BookUserIcon,
  MessageCircleIcon,
  UserCheckIcon,
  UserPlusIcon,
  UserRoundIcon,
} from "lucide-react";
import { supabase } from "../../lib/supabaseClient";
import type { ContactCardEntry } from "../../lib/sharedContact";
import { useClinic } from "../../contexts/ClinicContext";
import { contactQueryKeys } from "../../modules/contacts/hooks/useContacts";
import { StartConversationModal } from "../../modules/contacts/components/StartConversationModal";
import { formatPhone } from "../../modules/scheduledMessages/utils/schedule";

/**
 * O mesmo celular brasileiro com e sem o 9 da frente (como o
 * brazilianPhoneVariants do servidor): o cliente pode estar na carteira de um
 * jeito e chegar no cartão do outro.
 */
const phoneVariants = (phone: string): string[] => {
  const variants = new Set([phone]);
  if (phone.startsWith("55")) {
    const ddd = phone.slice(2, 4);
    const rest = phone.slice(4);
    if (rest.length === 9 && rest.startsWith("9")) variants.add(`55${ddd}${rest.slice(1)}`);
    if (rest.length === 8 && /^[6-9]/.test(rest)) variants.add(`55${ddd}9${rest}`);
  }
  return [...variants];
};

type WalletContact = { id: string; name: string | null; phone: string | null };

const initials = (name: string | null) => {
  const words = (name ?? "")
    .replace(/[^\p{L}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return `${words[0][0]}${last}`.toUpperCase();
};

const ContactEntry: React.FC<{
  contact: ContactCardEntry;
  outgoing: boolean;
  last: boolean;
}> = ({ contact, outgoing, last }) => {
  const { clinicId, can } = useClinic();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [startOpen, setStartOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const phone = contact.phone;
  const title = contact.name ?? (phone ? formatPhone(phone) : "Contato compartilhado");
  const subtitle = !phone
    ? "Sem número no cartão"
    : contact.name
      ? formatPhone(phone)
      : "Sem nome no cartão";
  const avatar = initials(contact.name);

  // O número já está na carteira? (a carteira guarda só dígitos, com DDI)
  const walletQuery = useQuery({
    queryKey: [...contactQueryKeys.all, "by-phone", clinicId, phone],
    enabled: Boolean(clinicId && phone),
    staleTime: 60_000,
    queryFn: async (): Promise<WalletContact | null> => {
      const { data, error } = await supabase
        .from("contacts")
        .select("id, name, phone")
        .eq("clinic_id", clinicId as string)
        .in("phone", phoneVariants(phone as string))
        .order("created_at", { ascending: true })
        .limit(5);
      if (error) throw error;
      const rows = (data ?? []) as WalletContact[];
      return rows.find((row) => row.phone === phone) ?? rows[0] ?? null;
    },
  });
  const walletContact = walletQuery.data ?? null;

  // Mesmo caminho do "Só salvar" da Carteira: o servidor reaproveita o
  // cliente que já tiver o número
  const handleAddToWallet = async () => {
    if (!clinicId || !phone) return;
    setSaving(true);
    const { error } = await supabase.functions.invoke("start-conversation", {
      body: {
        clinicId,
        contactId: null,
        name: contact.name ?? "",
        phone: `+${phone}`,
        connectionId: null,
      },
    });
    setSaving(false);
    if (error) {
      const response = (error as { context?: Response }).context;
      const payload = await response?.json?.().catch(() => null);
      toast.error(payload?.error ?? "Não foi possível salvar o cliente.");
      return;
    }
    void queryClient.invalidateQueries({ queryKey: contactQueryKeys.all });
    toast.success("Cliente salvo na carteira.");
  };

  const actionClass = `flex w-full min-w-0 items-center justify-center gap-1.5 px-3 py-2 transition-colors disabled:cursor-default disabled:opacity-60 ${
    outgoing ? "hover:bg-[#fff]/10" : "hover:bg-gray-300/60"
  }`;

  let walletAction: React.ReactNode;
  if (walletContact && can("contacts.view")) {
    walletAction = (
      <button
        type="button"
        onClick={() => navigate(`/contacts?contato=${encodeURIComponent(walletContact.id)}`)}
        className={actionClass}
      >
        <BookUserIcon className="h-4 w-4 shrink-0" />
        <span className="truncate">Ver na carteira</span>
      </button>
    );
  } else if (walletContact) {
    walletAction = (
      <span className={`${actionClass} opacity-80`}>
        <UserCheckIcon className="h-4 w-4 shrink-0" />
        <span className="truncate">Na carteira</span>
      </span>
    );
  } else {
    walletAction = (
      <button
        type="button"
        onClick={() => void handleAddToWallet()}
        disabled={saving || walletQuery.isLoading}
        className={actionClass}
      >
        <UserPlusIcon className="h-4 w-4 shrink-0" />
        <span className="truncate">{saving ? "Salvando..." : "Adicionar à carteira"}</span>
      </button>
    );
  }

  return (
    <>
      <div className="flex items-center gap-3">
        <span
          className={`flex h-11 w-11 shrink-0 select-none items-center justify-center rounded-full text-sm font-semibold ${
            outgoing ? "bg-[#fff]/20 text-white" : "bg-white text-gray-500"
          }`}
          aria-hidden="true"
        >
          {avatar || <UserRoundIcon className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className={`truncate text-xs ${outgoing ? "text-blue-100" : "text-gray-500"}`}>
            {subtitle}
          </p>
        </div>
      </div>

      {phone && clinicId && (
        <div
          className={`-mx-4 mt-3 flex flex-col divide-y border-t text-sm font-medium ${
            last ? "-mb-3 overflow-hidden rounded-b-lg" : "mb-3 border-b"
          } ${
            outgoing
              ? "divide-white/25 border-white/25 text-white"
              : "divide-gray-300 border-gray-300 text-[#0A84FF]"
          }`}
        >
          <button type="button" onClick={() => setStartOpen(true)} className={actionClass}>
            <MessageCircleIcon className="h-4 w-4 shrink-0" />
            <span className="truncate">Conversar</span>
          </button>
          {walletAction}
        </div>
      )}

      {startOpen && clinicId && (
        <StartConversationModal
          clinicId={clinicId}
          contact={walletContact ?? undefined}
          initial={walletContact ? undefined : { name: contact.name, phone }}
          onClose={() => setStartOpen(false)}
        />
      )}
    </>
  );
};

/**
 * Cartão do contato compartilhado (recebido ou enviado), no lugar do texto
 * "👤 Contato: Nome - telefone". Embaixo de cada contato: iniciar conversa e
 * adicionar à carteira (ou abrir, se já estiver lá).
 */
export const SharedContactCard: React.FC<{
  contacts: ContactCardEntry[];
  outgoing: boolean;
}> = ({ contacts, outgoing }) => (
  <div className="w-64 max-w-full">
    {contacts.map((contact, index) => (
      <ContactEntry
        key={`${contact.phone ?? ""}-${index}`}
        contact={contact}
        outgoing={outgoing}
        last={index === contacts.length - 1}
      />
    ))}
  </div>
);
