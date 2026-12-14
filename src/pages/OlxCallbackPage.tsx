import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { Button } from "../components/ui/Button";
import { finishOlxConnect } from "../modules/olx/api/olx";

const INTEGRATIONS = "/inbox/settings/integrations/meta";

/** Volta do login da OLX (endereço cadastrado na OLX). */
export const OlxCallbackPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  // O code da OLX só pode ser trocado uma vez (o React pode rodar o efeito duas vezes)
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    const code = params.get("code") ?? "";
    const state = params.get("state") ?? "";
    const denied = params.get("error");
    if (denied) {
      setError(
        denied === "access_denied"
          ? "A conexão foi cancelada na OLX. Para anunciar pelo Unxet, conecte de novo e aceite as permissões."
          : "A OLX não concluiu o login. Conecte de novo.",
      );
      return;
    }
    if (!code || !state) {
      setError("A volta da OLX veio incompleta. Conecte de novo.");
      return;
    }
    finishOlxConnect(code, state)
      .then((result) => {
        const account = result?.userName ?? result?.userEmail;
        toast.success(account ? `OLX conectada: ${account}.` : "OLX conectada.");
        navigate(INTEGRATIONS, { replace: true });
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Não foi possível conectar a OLX."));
  }, [location.search, navigate]);

  return (
    <div className="max-w-xl p-4 sm:p-6">
      <h1 className="text-xl font-semibold text-gray-900">Conectando a OLX</h1>
      {error ? (
        <>
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
          <Button type="button" variant="secondary" size="sm" className="mt-4" onClick={() => navigate(INTEGRATIONS)}>
            Voltar para Integrações
          </Button>
        </>
      ) : (
        <p className="mt-3 text-sm text-gray-500">Confirmando o acesso com a OLX...</p>
      )}
    </div>
  );
};
