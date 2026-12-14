import React, { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { disconnectOlx, fetchOlxConnection, startOlxConnect, type OlxConnection } from "../api/olx";

/**
 * Conta da OLX da empresa (Integrações). Aparece para imobiliárias com o
 * Catálogo no plano; os imóveis vão para a OLX pelo botão no Catálogo.
 */
export const OlxIntegrationCard: React.FC<{ clinicId: string }> = ({ clinicId }) => {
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
      description:
        "Os anúncios que já estão na OLX continuam no ar. Para atualizar ou retirar algum deles pelo Unxet, conecte a conta de novo.",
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

  return (
    <Card className="p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-gray-900">OLX</h2>
          <p className="text-sm text-gray-500">
            Anuncie os imóveis do Catálogo na OLX: publique, atualize e retire sem sair do Unxet.
          </p>
          {loading ? (
            <p className="mt-3 text-sm text-gray-400">Carregando...</p>
          ) : error ? (
            <p className="mt-3 text-sm text-red-600">{error}</p>
          ) : connection ? (
            <p className="mt-3 text-sm text-gray-700">
              <span className="mr-2 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                Conectada
              </span>
              {accountName ? (
                <>
                  Conta <span className="font-medium">{accountName}</span>
                  {connection.user_name && connection.user_email ? ` (${connection.user_email})` : ""}
                </>
              ) : (
                "Conta da OLX ligada à empresa."
              )}
            </p>
          ) : (
            <p className="mt-3 text-xs text-gray-500">
              A conta precisa ter um plano profissional para empresas na OLX para anunciar por integração.
            </p>
          )}
        </div>
        {!loading && !error && (
          <div className="flex flex-wrap gap-2">
            {connection ? (
              <>
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void connect()}>
                  Trocar conta
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void disconnect()}>
                  Desconectar
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" disabled={busy} onClick={() => void connect()}>
                {busy ? "Abrindo a OLX..." : "Conectar a OLX"}
              </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
};
