import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangleIcon, ExternalLinkIcon, MessageCircleIcon, RefreshCwIcon, TrendingUpIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useClinic } from "../../../contexts/ClinicContext";
import { AgendaModal } from "../../agenda/components/AgendaModal";
import { fetchPostContext } from "../../catalog/api/instagramPost";
import type { Product } from "../../catalog/types";
import { olxAdProblems } from "../../../../supabase/functions/_shared/olxAd.ts";
import {
  fetchOlxConnection,
  olxAdActionWithDetails,
  OlxError,
  OLX_STATUS_LABEL,
  type OlxAdAction,
  type OlxListing,
  type OlxListingDetails,
} from "../api/olx";

const STATUS_TONE: Record<OlxListing["status"], string> = {
  sending: "bg-amber-50 text-amber-700",
  published: "bg-emerald-50 text-emerald-700",
  refused: "bg-red-50 text-red-700",
  removing: "bg-slate-100 text-slate-600",
  removed: "bg-slate-100 text-slate-600",
  error: "bg-red-50 text-red-700",
};

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";

const formatDay = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { dateStyle: "short" });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Anúncio do imóvel na OLX: o que falta, enviar, atualizar e retirar. */
export const OlxAdModal: React.FC<{
  clinicId: string;
  product: Product;
  listing: OlxListing | null;
  onClose: () => void;
  onChange: (listing: OlxListing | null) => void;
}> = ({ clinicId, product, listing: initial, onClose, onChange }) => {
  const { membership } = useClinic();
  const isAdmin = membership?.role === "admin";
  const confirm = useConfirm();
  const [listing, setListing] = useState<OlxListing | null>(initial);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [phone, setPhone] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState<OlxAdAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<OlxListingDetails | null>(null);
  const refreshed = useRef(false);

  const apply = (next: OlxListing | null) => {
    setListing(next);
    onChange(next);
  };

  useEffect(() => {
    let alive = true;
    fetchOlxConnection(clinicId)
      .then((row) => alive && setConnected(Boolean(row)))
      .catch(() => alive && setConnected(false));
    fetchPostContext(clinicId)
      .then((ctx) => alive && setPhone(ctx.phone))
      .catch(() => alive && setPhone(null));
    return () => {
      alive = false;
    };
  }, [clinicId]);

  const run = async (action: OlxAdAction, quiet = false) => {
    setBusy(action);
    setError(null);
    try {
      const { listing: next, details: nextDetails } = await olxAdActionWithDetails(product.id, action);
      apply(next);
      if (action === "status") setDetails(nextDetails);
      if (!quiet && action === "publish") toast.success("Anúncio enviado. A OLX confere antes de colocar no ar.");
      if (!quiet && action === "remove") toast.success("Retirada pedida à OLX.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível falar com a OLX.";
      // A function devolve como o anúncio ficou; o erro já aparece no quadro dele
      if (err instanceof OlxError && err.listing !== undefined) {
        apply(err.listing);
        if (err.listing?.last_error === message) return;
      }
      setError(message);
    } finally {
      setBusy(null);
    }
  };

  // Ao abrir, pergunta à OLX como o anúncio está
  useEffect(() => {
    if (refreshed.current || !connected || !initial || initial.status === "removed") return;
    refreshed.current = true;
    void run("status", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const problems = useMemo(
    () => (phone === undefined ? [] : olxAdProblems(product, { phone }, product.photos.length)),
    [phone, product],
  );

  // Na OLX (no ar ou na fila dela): dá para atualizar e retirar. Recusado ou
  // não enviado nunca entrou no ar, então é anunciar de novo.
  const live = listing?.status === "sending" || listing?.status === "published";
  const canRemove = live;

  const remove = async () => {
    const ok = await confirm({
      title: "Retirar da OLX?",
      description: `"${product.name}" sai da OLX. O imóvel continua no Catálogo, e você pode anunciar de novo depois.`,
      confirmLabel: "Retirar",
      tone: "danger",
    });
    if (ok) await run("remove");
  };

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {canRemove && (
        <Button type="button" variant="ghost" size="sm" disabled={!!busy || !connected} onClick={() => void remove()}>
          {busy === "remove" ? "Retirando..." : "Retirar da OLX"}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        disabled={!!busy || !connected || phone === undefined || problems.length > 0 || listing?.status === "removing"}
        onClick={() => void run("publish")}
      >
        {busy === "publish" ? "Enviando..." : live ? "Atualizar anúncio" : "Anunciar na OLX"}
      </Button>
    </div>
  );

  return (
    <AgendaModal
      title="Anúncio na OLX"
      subtitle={product.name}
      onClose={onClose}
      footer={connected ? footer : undefined}
    >
      <div className="space-y-4 text-sm">
        {connected === null ? (
          <p className="text-slate-500">Carregando...</p>
        ) : !connected ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-700">
            <p className="font-medium">A conta da OLX ainda não está conectada.</p>
            {isAdmin ? (
              <p className="mt-1">
                Conecte em{" "}
                <Link to="/inbox/settings/integrations/meta" className="font-semibold text-blue-700 hover:underline">
                  Configurações &gt; Integrações
                </Link>
                .
              </p>
            ) : (
              <p className="mt-1">Peça a um administrador para conectar em Configurações &gt; Integrações.</p>
            )}
          </div>
        ) : (
          <>
            {listing ? (
              <div className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[listing.status]}`}>
                    {OLX_STATUS_LABEL[listing.status]}
                  </span>
                  {listing.url && listing.status === "published" && (
                    <a
                      href={listing.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                    >
                      Ver na OLX <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void run("status")}
                    disabled={!!busy}
                    className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 disabled:opacity-50"
                  >
                    <RefreshCwIcon className={`h-3.5 w-3.5 ${busy === "status" ? "animate-spin" : ""}`} aria-hidden />
                    Atualizar situação
                  </button>
                </div>
                {listing.status === "sending" && (
                  <p className="mt-2 text-slate-600">
                    A OLX recebeu o anúncio e confere antes de colocar no ar. Costuma levar alguns minutos.
                  </p>
                )}
                {listing.last_error && <p className="mt-2 text-red-700">{listing.last_error}</p>}
                {listing.last_sent_at && (
                  <p className="mt-2 text-xs text-slate-500">Último envio em {formatDate(listing.last_sent_at)}</p>
                )}
                {details?.bumps && listing.status === "published" && (
                  <p className="mt-3 flex items-start gap-2 border-t border-slate-100 pt-3 text-slate-700">
                    <TrendingUpIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    <span>
                      {details.bumps.lastAt || details.bumps.nextAt ? (
                        <>
                          {details.bumps.lastAt && <>Último destaque em {formatDay(details.bumps.lastAt)}.</>}
                          {details.bumps.lastAt && details.bumps.nextAt && " "}
                          {details.bumps.nextAt && <>Próximo destaque em {formatDay(details.bumps.nextAt)}.</>}
                        </>
                      ) : (
                        "Sem destaque aplicado na OLX."
                      )}
                    </span>
                  </p>
                )}
                {details?.interested && (
                  <p className="mt-3 flex items-start gap-2 border-t border-slate-100 pt-3 text-slate-700">
                    <MessageCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    <span>
                      {details.interested.total === 0 ? (
                        "Nenhum interessado pelo chat da OLX ainda."
                      ) : (
                        <>
                          <strong>{plural(details.interested.total, "interessado", "interessados")}</strong> pelo chat da
                          OLX
                          {details.interested.last30Days !== details.interested.total &&
                            ` (${details.interested.last30Days} nos últimos 30 dias)`}
                          .
                          {details.interested.lastAt && (
                            <span className="block text-xs text-slate-500">
                              Última mensagem em {formatDate(details.interested.lastAt)}
                            </span>
                          )}
                        </>
                      )}
                    </span>
                  </p>
                )}
              </div>
            ) : (
              <p className="text-slate-600">
                O anúncio usa o nome, o preço, a descrição, as fotos e os campos do imóvel. O telefone é o de Dados da
                empresa. Depois de enviar, a OLX confere antes de colocar no ar.
              </p>
            )}

            {problems.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                <p className="flex items-center gap-2 font-medium">
                  <AlertTriangleIcon className="h-4 w-4" aria-hidden />
                  Antes de anunciar, ajuste o cadastro:
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            )}

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-700" role="alert">
                {error}
              </p>
            )}

            {live && (
              <p className="text-xs text-slate-500">
                Mudou o cadastro? Use "Atualizar anúncio" para mandar os dados novos. Vendeu ou alugou? Retire da OLX.
              </p>
            )}
          </>
        )}
      </div>
    </AgendaModal>
  );
};
