import React, { useCallback, useEffect, useState } from "react";
import { RefreshCwIcon } from "lucide-react";
import { fetchOlxBalance, type OlxBalance } from "../api/olx";

const formatDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) : null;

// Aviso quando sobra pouco: até 2 anúncios ou até 10% do plano
const isLow = (available: number, total: number) => total > 0 && (available <= 2 || available / total <= 0.1);

/** Saldo do plano da OLX (anúncios e destaques), dentro do card de Integrações. */
export const OlxBalanceSection: React.FC<{ clinicId: string }> = ({ clinicId }) => {
  const [data, setData] = useState<OlxBalance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchOlxBalance(clinicId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível ver o saldo do plano da OLX.");
    } finally {
      setLoading(false);
    }
  }, [clinicId]);

  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <div className="flex items-center justify-between gap-2">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-400">Plano da OLX</p>
      <button
        type="button"
        onClick={() => void load()}
        disabled={loading}
        className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800 disabled:opacity-50"
      >
        <RefreshCwIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
        Atualizar
      </button>
    </div>
  );

  if (loading && !data) {
    return (
      <div className="mt-4">
        {header}
        <p className="mt-2 text-sm text-gray-400">Consultando a OLX...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-4">
        {header}
        <p className="mt-2 text-sm text-gray-500">{error}</p>
      </div>
    );
  }

  if (!data) return null;

  if (data.unlimited || !data.balance) {
    return (
      <div className="mt-4">
        {header}
        <p className="mt-2 text-sm text-gray-600">
          {data.unlimited
            ? "O plano da conta não tem limite de anúncios."
            : "A OLX não informou o saldo desta conta. A conta precisa de um plano profissional."}
        </p>
      </div>
    );
  }

  const { planName, ads, bumpsPlan, bumpsAdditional, nextRenewAt } = data.balance;
  const used = ads ? Math.min(100, Math.round((ads.performed / Math.max(ads.total, 1)) * 100)) : 0;
  const low = ads ? isLow(ads.available, ads.total) : false;
  const bumpsAvailable = (bumpsPlan?.available ?? 0) + (bumpsAdditional?.available ?? 0);
  const renew = formatDay(nextRenewAt);

  return (
    <div className="mt-4">
      {header}
      {planName && <p className="mt-2 text-sm font-medium text-gray-900">{planName}</p>}

      {ads && (
        <div className="mt-2">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-gray-700">Anúncios</span>
            <span className="text-gray-900">
              <strong>{ads.performed}</strong> de {ads.total} usados
            </span>
          </div>
          <div
            className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100"
            role="progressbar"
            aria-valuenow={used}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Anúncios usados do plano"
          >
            <div className={`h-full rounded-full ${low ? "bg-amber-500" : "bg-blue-600"}`} style={{ width: `${used}%` }} />
          </div>
          <p className={`mt-1 text-xs ${low ? "font-medium text-amber-700" : "text-gray-500"}`}>
            {ads.available === 0
              ? "Acabaram os anúncios do plano. Novos imóveis só entram na OLX depois da renovação."
              : ads.available === 1
                ? "Resta 1 anúncio no plano."
                : `Restam ${ads.available} anúncios no plano.`}
          </p>
        </div>
      )}

      {(bumpsPlan || bumpsAdditional) && (
        <div className="mt-3 flex items-baseline justify-between gap-2 text-sm">
          <span className="text-gray-700">Destaques disponíveis</span>
          <span className="text-right text-gray-900">
            <strong>{bumpsAvailable}</strong>
            {bumpsPlan && bumpsAdditional && bumpsAdditional.total > 0 && (
              <span className="text-xs text-gray-500">
                {" "}
                ({bumpsPlan.available} do plano, {bumpsAdditional.available} avulsos)
              </span>
            )}
          </span>
        </div>
      )}

      {renew && <p className="mt-2 text-xs text-gray-500">O saldo renova em {renew}.</p>}
    </div>
  );
};
