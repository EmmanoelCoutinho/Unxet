import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { getAuthCallbackUrl } from "../../../lib/appUrl";
import { adminSupabase } from "../lib/adminSupabaseClient";
import type { SubscriberRow } from "../lib/subscriptions";

type PendingInvite = {
  user_id: string;
  name: string | null;
  email: string | null;
  role: "admin" | "agent";
  invited_at: string | null;
  // Administrador criado no onboarding
  is_first_user: boolean;
};

const fetchPendingInvites = async (clinicId: string) => {
  const { data, error } = await adminSupabase.rpc("platform_pending_invites", {
    p_clinic_id: clinicId,
  });
  if (error) throw error;
  return (data ?? []) as PendingInvite[];
};

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "–";

// Conteúdo da modal "Convites" em Assinantes: reenviar o link para quem ainda
// não definiu a senha (principalmente o primeiro usuário da empresa)
export const PendingInvitesDialog = ({
  clinic,
  onClose,
  onChanged,
}: {
  clinic: SubscriberRow;
  onClose: () => void;
  onChanged: () => void;
}) => {
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ["platform-pending-invites", clinic.id],
    queryFn: () => fetchPendingInvites(clinic.id),
  });
  const [sendingId, setSendingId] = useState<string | null>(null);

  const handleResend = async (invite: PendingInvite) => {
    setSendingId(invite.user_id);
    const { error: sendError } = await adminSupabase.functions.invoke(
      "resend-invite",
      {
        body: {
          clinic_id: clinic.id,
          user_id: invite.user_id,
          redirect_to: getAuthCallbackUrl(),
        },
      },
    );
    setSendingId(null);
    if (sendError) {
      // A edge function responde { error }; o supabase-js só expõe o Response
      const detail =
        sendError.context instanceof Response
          ? await sendError.context
              .clone()
              .json()
              .catch(() => null)
          : null;
      toast.error(
        detail?.error || "Não foi possível reenviar o convite. Tente novamente.",
      );
      // Quem já aceitou sai da lista
      void refetch();
      onChanged();
      return;
    }
    toast.success(`Convite reenviado para ${invite.email ?? invite.name}.`);
    void refetch();
    onChanged();
  };

  return (
    <div className="space-y-4">
      {error ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          Não foi possível carregar os convites.
        </p>
      ) : isLoading || !data ? (
        <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
      ) : data.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-500">
          Todos já aceitaram o convite. Quem esqueceu a senha usa "Esqueci
          minha senha" na tela de login.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {data.map((invite) => (
            <li
              key={invite.user_id}
              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                  {invite.name || invite.email || "Sem nome"}
                  {invite.is_first_user && (
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                      Primeiro usuário
                    </span>
                  )}
                  {!invite.is_first_user && invite.role === "admin" && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      Administrador
                    </span>
                  )}
                </p>
                <p className="break-all text-xs text-slate-500">
                  {invite.email ?? "–"} · último envio{" "}
                  {formatDateTime(invite.invited_at)}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleResend(invite)}
                disabled={sendingId !== null}
                className="inline-flex items-center gap-1.5"
              >
                <Send className="h-4 w-4" />
                {sendingId === invite.user_id ? "Enviando…" : "Reenviar link"}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-slate-500">
        Quem nunca abriu o link recebe um convite novo. Quem abriu mas não
        definiu a senha recebe um link para definir a senha.
      </p>

      <div className="flex justify-end">
        <Button type="button" variant="ghost" onClick={onClose}>
          Fechar
        </Button>
      </div>
    </div>
  );
};
