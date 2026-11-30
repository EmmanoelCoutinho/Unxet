import { FormEvent, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { Input } from "../../../components/ui/Input";
import { adminSupabase } from "../lib/adminSupabaseClient";
import {
  suggestImplementationEmail,
  type ImplementationCredentials,
} from "../lib/implementation";
import type { SubscriberRow } from "../lib/subscriptions";
import { ImplementationCredentialsBox } from "./ImplementationCredentialsBox";

const invoke = async (body: Record<string, unknown>) => {
  const { data, error } = await adminSupabase.functions.invoke(
    "admin-implementation-account",
    { body },
  );
  if (!error) return data;
  // A edge function responde { error }; o supabase-js só expõe o Response
  const detail =
    error.context instanceof Response
      ? await error.context.clone().json().catch(() => null)
      : null;
  throw new Error(detail?.error || "Não foi possível concluir. Tente novamente.");
};

// Conteúdo da modal de implantação em Assinantes: criar, gerar senha e encerrar
export const ImplementationDialog = ({
  clinic,
  onClose,
  onChanged,
}: {
  clinic: SubscriberRow;
  onClose: () => void;
  onChanged: () => void;
}) => {
  const confirm = useConfirm();
  const account = clinic.implementation ?? null;
  const [name, setName] = useState("Implantação Unxet");
  const [email, setEmail] = useState(suggestImplementationEmail(clinic.name));
  const [busy, setBusy] = useState(false);
  const [credentials, setCredentials] =
    useState<ImplementationCredentials | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setCredentials(
        await invoke({
          action: "create",
          clinic_id: clinic.id,
          name: name.trim(),
          email: email.trim().toLowerCase(),
        }),
      );
      onChanged();
    });
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: "Gerar nova senha?",
      description: "A senha atual da conta de implantação deixa de funcionar.",
      confirmLabel: "Gerar senha",
    });
    if (!ok) return;
    void run(async () =>
      setCredentials(
        await invoke({ action: "reset_password", clinic_id: clinic.id }),
      ),
    );
  };

  const handleEnd = async () => {
    const ok = await confirm({
      title: "Encerrar implantação?",
      description: `A conta ${account?.email ?? ""} perde o acesso a ${clinic.name} e é apagada. As conversas dela voltam para a fila e o histórico fica.`,
      confirmLabel: "Encerrar e apagar conta",
      tone: "danger",
    });
    if (!ok) return;
    void run(async () => {
      const data = await invoke({ action: "end", clinic_id: clinic.id });
      const warnings: string[] = data?.warnings ?? [];
      if (warnings.length > 0) toast.warning(warnings.join(" "));
      else toast.success(`Implantação de ${clinic.name} encerrada.`);
      onChanged();
      onClose();
    });
  };

  if (credentials) {
    return (
      <div className="space-y-4">
        <ImplementationCredentialsBox {...credentials} />
        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={onClose}>
            Pronto
          </Button>
        </div>
      </div>
    );
  }

  if (!account) {
    return (
      <form onSubmit={handleCreate} className="space-y-4">
        <p className="text-sm text-slate-600">
          Cria um administrador da Unxet nesta empresa. Ele não ocupa vaga do
          plano e aparece para o cliente em Atendentes como Implantação Unxet.
        </p>
        <Input
          label="Nome"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          required
        />
        <Input
          label="E-mail"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <p className="text-xs text-slate-500">
          Precisa ser diferente em cada empresa.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="secondary" isLoading={busy}>
            Criar conta
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <dl className="space-y-1 text-sm text-slate-700">
        <div>
          <dt className="text-xs text-slate-500">Conta</dt>
          <dd>{account.name}</dd>
          <dd className="break-all">{account.email}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Criada em</dt>
          <dd>
            {account.since
              ? new Date(account.since).toLocaleDateString("pt-BR")
              : "–"}
          </dd>
        </div>
      </dl>
      {!account.client_admin_ready && (
        <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Nenhum administrador da empresa aceitou o convite ainda. Para
            encerrar, convide um pela tela Atendentes da empresa e espere o
            aceite.
          </span>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={handleReset}
          disabled={busy}
        >
          Gerar nova senha
        </Button>
        <button
          type="button"
          onClick={handleEnd}
          disabled={busy || !account.client_admin_ready}
          className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Encerrar implantação
        </button>
      </div>
    </div>
  );
};
