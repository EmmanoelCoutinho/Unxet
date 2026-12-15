import React, { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { ExternalLinkIcon, LogOutIcon } from "lucide-react";
import { disconnectOlx, fetchOlxConnection, startOlxConnect, type OlxConnection } from "../api/olx";
import { OLX_CHAT_ENABLED } from "../../../lib/olxChatFlag";
import { OlxBalanceSection } from "./OlxBalanceSection";
import { OlxChatSection } from "./OlxChatSection";
import { OlxLogo } from "./OlxLogo";

const ACCESS_ITEMS = [
  "Publicar os imóveis do Catálogo na OLX.",
  "Atualizar e retirar anúncios sem sair do Unxet.",
  "Ver se cada anúncio está no ar, na fila ou recusado.",
  "Acompanhar o saldo do plano e os destaques de cada anúncio.",
  ...(OLX_CHAT_ENABLED ? ["Receber e responder o chat da OLX na caixa de entrada."] : []),
];

/**
 * Conta da OLX da empresa (Integrações). Aparece para imobiliárias com o
 * Catálogo no plano; os imóveis vão para a OLX pelo botão no Catálogo.
 */
export const OlxIntegrationCard: React.FC<{
  clinicId: string;
  // Setores ativos da empresa (para escolher onde caem as conversas da OLX)
  departments?: { id: string; name: string }[];
}> = ({ clinicId, departments = [] }) => {
  const confirm = useConfirm();
  const [connection, setConnection] = useState<OlxConnection | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setConnection(await fetchOlxConnection(clinicId));
    } catch {
      setError("Não foi possível ver a conta da OLX.");
    } finally {
      setLoading(false);
    }
  }, [clinicId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Depois de mexer no chat: atualiza sem piscar o "Carregando..."
  const refresh = async () => {
    try {
      setConnection(await fetchOlxConnection(clinicId));
    } catch {
      // mantém o que está na tela
    }
  };

  const connect = async () => {
    setBusy(true);
    try {
      window.location.assign(await startOlxConnect(clinicId));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível abrir o login da OLX.");
      setBusy(false);
    }
  };

  const disconnect = async () => {
    const ok = await confirm({
      title: "Desconectar a OLX?",
      description: connection?.chat_enabled_at
        ? "Os anúncios que já estão na OLX continuam no ar, mas as mensagens do chat da OLX param de chegar no Unxet. Para atualizar ou retirar algum anúncio pelo Unxet, conecte a conta de novo."
        : "Os anúncios que já estão na OLX continuam no ar. Para atualizar ou retirar algum deles pelo Unxet, conecte a conta de novo.",
      confirmLabel: "Desconectar",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await disconnectOlx(clinicId);
      setConnection(null);
      toast.success("OLX desconectada.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível desconectar a OLX.");
    } finally {
      setBusy(false);
    }
  };

  const accountName = connection?.user_name ?? connection?.user_email ?? null;

  const connected = Boolean(connection);

  // Mesmo desenho dos cartões da Meta (PlatformCard em IntegrationsMetaPage)
  return (
    <Card className="p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Anúncios</h2>
        <p className="text-sm text-gray-500">Publique os imóveis do Catálogo em portais de anúncio.</p>
      </div>

      <div className="mt-6 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gray-50">
                <OlxLogo className="h-5 w-auto" />
              </div>
              <div>
                <p className="text-sm font-semibold text-gray-900">OLX</p>
                <p className="text-xs text-gray-500">Anúncios de imóveis pela integração oficial da OLX.</p>
              </div>
            </div>
            {!loading && !error && (
              <span
                className={`rounded-full border px-2 py-1 text-xs ${
                  connected ? "border-green-200 bg-green-50 text-green-700" : "border-gray-200 bg-gray-50 text-gray-700"
                }`}
              >
                {connected ? "Conectado" : "Desconectado"}
              </span>
            )}
          </div>

          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Acesso liberado</p>
            <ul className="mt-2 space-y-2 text-sm text-gray-700">
              {ACCESS_ITEMS.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1 h-1.5 w-1.5 rounded-full bg-gray-300" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {loading ? (
            <p className="mt-4 text-sm text-gray-400">Carregando...</p>
          ) : error ? (
            <p className="mt-4 text-sm text-red-600">{error}</p>
          ) : connection ? (
            <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
              <p className="font-medium text-gray-900">{accountName ?? "Conta da OLX ligada à empresa"}</p>
              {connection.user_name && connection.user_email && (
                <p className="text-xs text-gray-500">{connection.user_email}</p>
              )}
              <p className="mt-2 border-t border-gray-200 pt-2 text-xs text-gray-500">
                Conectado em{" "}
                {new Date(connection.connected_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
              </p>
            </div>
          ) : (
            <p className="mt-4 text-xs text-gray-500">
              A conta precisa ter um plano profissional para empresas na OLX para anunciar por integração.
            </p>
          )}

          {!loading && !error && connection && <OlxBalanceSection clinicId={clinicId} />}

          {!loading && !error && connection && (
            <OlxChatSection
              clinicId={clinicId}
              connection={connection}
              departments={departments}
              busy={busy}
              onReconnect={() => void connect()}
              onChanged={() => void refresh()}
            />
          )}

          {!loading && !error && (
            <div className="mt-4 flex flex-wrap gap-2">
              {connection ? (
                <>
                  <Button type="button" size="sm" className="bg-blue-600" disabled={busy} onClick={() => void connect()}>
                    <span className="flex items-center gap-2">
                      <ExternalLinkIcon className="h-4 w-4" />
                      {busy ? "Abrindo a OLX..." : "Trocar conta"}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => void disconnect()}
                    className="bg-red-600 hover:bg-red-700"
                  >
                    <span className="flex items-center gap-2">
                      <LogOutIcon className="h-4 w-4" />
                      Desconectar
                    </span>
                  </Button>
                </>
              ) : (
                <Button type="button" size="sm" className="bg-blue-600" disabled={busy} onClick={() => void connect()}>
                  <span className="flex items-center gap-2">
                    <ExternalLinkIcon className="h-4 w-4" />
                    {busy ? "Abrindo a OLX..." : "Conectar a OLX"}
                  </span>
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
};
