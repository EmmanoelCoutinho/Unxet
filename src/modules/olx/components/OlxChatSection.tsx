import React, { useState } from "react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { OLX_CHAT_ENABLED } from "../../../lib/olxChatFlag";
import { olxHasChatScope, retryOlxChat, saveOlxChatDepartment, type OlxConnection } from "../api/olx";

type Department = { id: string; name: string };

type Props = {
  clinicId: string;
  connection: OlxConnection;
  departments: Department[];
  busy: boolean;
  onReconnect: () => void;
  onChanged: () => void;
};

/**
 * Chat da OLX na caixa de entrada (dentro do card da OLX): ligado, com o
 * setor das conversas; com erro, tentar de novo; login antigo (sem o acesso
 * às mensagens), conectar de novo.
 */
export const OlxChatSection: React.FC<Props> = ({ clinicId, connection, departments, busy, onReconnect, onChanged }) => {
  const [saving, setSaving] = useState(false);

  if (!OLX_CHAT_ENABLED) return null;

  const retry = async () => {
    setSaving(true);
    try {
      const result = await retryOlxChat(clinicId);
      if (result.chatEnabled) toast.success("Chat da OLX ligado.");
      else toast.error(result.chatError ?? "A OLX não confirmou o chat.");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível ligar o chat da OLX.");
    } finally {
      setSaving(false);
    }
  };

  const saveDepartment = async (departmentId: string | null) => {
    setSaving(true);
    try {
      await saveOlxChatDepartment(clinicId, departmentId);
      toast.success("Setor das conversas da OLX salvo.");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar o setor.");
    } finally {
      setSaving(false);
    }
  };

  const disabled = busy || saving;

  if (!olxHasChatScope(connection)) {
    return (
      <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
        <p>
          Agora as mensagens do chat da OLX podem chegar na caixa de entrada. Para ligar, conecte a OLX de novo e
          aceite o acesso às mensagens.
        </p>
        <Button type="button" size="sm" className="mt-2" disabled={disabled} onClick={onReconnect}>
          Conectar de novo
        </Button>
      </div>
    );
  }

  if (!connection.chat_enabled_at) {
    return (
      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
        <p>{connection.chat_error ?? "O chat da OLX ainda não foi ligado."}</p>
        <Button type="button" variant="secondary" size="sm" className="mt-2" disabled={disabled} onClick={() => void retry()}>
          {saving ? "Ligando..." : "Tentar de novo"}
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-4 text-sm text-gray-700">
      <p>
        <span className="mr-2 inline-block rounded-full bg-purple-50 px-2 py-0.5 text-xs font-semibold text-purple-700">
          Chat ligado
        </span>
        As mensagens dos interessados nos anúncios chegam na caixa de entrada, no canal OLX. A resposta é só por texto.
      </p>
      {departments.length > 1 && (
        <div className="mt-3 max-w-sm">
          <label htmlFor="olx-chat-department" className="block text-xs font-medium uppercase tracking-wide text-gray-400">
            Conversas da OLX entram em
          </label>
          <select
            id="olx-chat-department"
            value={connection.chat_department_id ?? ""}
            onChange={(event) => void saveDepartment(event.target.value || null)}
            disabled={disabled}
            className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A84FF]"
          >
            <option value="">Departamento padrão da empresa</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};
