import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, TargetIcon } from "lucide-react";
import { fetchAdReport } from "../api";
import type { AdReportRow } from "../types";
import { adChannelLabel, adLabel, adLink, conversionRate } from "../utils";
import { formatInt, formatPct } from "../../reports/format";
import { formatCurrency } from "../../scheduledMessages/utils/schedule";

type Props = {
  clinicId: string;
  start: string;
  end: string;
};

const pct = (won: number, leads: number) => {
  const rate = conversionRate(won, leads);
  return rate === null ? "-" : formatPct(rate * 100);
};

const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <article className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <p className="text-xs text-slate-500 sm:text-sm">{label}</p>
    <p className="mt-2 truncate text-2xl font-semibold text-slate-900" title={value}>
      {value}
    </p>
    {hint ? <p className="mt-1 text-xs text-slate-400">{hint}</p> : null}
  </article>
);

const AdName = ({ ad }: { ad: AdReportRow }) => {
  const link = adLink(ad.sourceUrl);
  return (
    <span className="flex max-w-[22rem] items-center gap-2">
      <TargetIcon className="h-3.5 w-3.5 flex-shrink-0 text-sky-600" aria-hidden />
      <span className="truncate" title={adLabel(ad)}>
        {adLabel(ad)}
      </span>
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-shrink-0 text-sky-700 hover:text-sky-900"
          aria-label="Ver anúncio"
        >
          <ExternalLinkIcon className="h-3.5 w-3.5" />
        </a>
      )}
    </span>
  );
};

/** Aba Anúncios dos Relatórios: leads e vendas por anúncio da Meta. */
export const AdsReportView: React.FC<Props> = ({ clinicId, start, end }) => {
  const report = useQuery({
    queryKey: ["ad-report", clinicId, start, end],
    queryFn: () => fetchAdReport(clinicId, new Date(start), new Date(end)),
  });

  if (report.isError) {
    return (
      <section className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
        <p className="font-medium">Erro ao carregar os anúncios</p>
        <p className="text-sm">{report.error instanceof Error ? report.error.message : "Tente novamente."}</p>
      </section>
    );
  }

  if (report.isLoading || !report.data) {
    return (
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
        ))}
      </div>
    );
  }

  const { totals, ads } = report.data;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Stat label="Leads de anúncios" value={formatInt(totals.leads)} hint="Clientes que chegaram por anúncio" />
        <Stat label="Negociações" value={formatInt(totals.deals)} hint="Cartões no funil" />
        <Stat label="Vendas ganhas" value={formatInt(totals.won)} />
        <Stat label="Conversão" value={pct(totals.won, totals.leads)} hint="Vendas ÷ leads" />
        <Stat label="Valor ganho" value={formatCurrency(totals.wonValue)} />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3">
          <h3 className="text-base font-semibold text-slate-800">Por anúncio</h3>
          <p className="text-xs text-slate-500">
            Leads pelo dia do clique no anúncio; negociações pelo dia em que o cartão foi criado. Os filtros de canal,
            departamento e atendente não se aplicam aqui.
          </p>
        </div>

        {ads.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
            <p className="font-medium text-slate-700">Nenhum cliente veio de anúncio no período.</p>
            <p className="mt-1">
              Quando alguém clicar em um anúncio da Meta que abre o WhatsApp, o Instagram ou o Messenger, a conversa
              aparece aqui com o nome do anúncio.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2 text-left font-medium">Anúncio</th>
                  <th className="whitespace-nowrap px-3 py-2 text-left font-medium">Canal</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Leads</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Negociações</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Ganhas</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Perdidas</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Conversão</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Valor ganho</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ads.map((ad) => (
                  <tr key={ad.key} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                      <AdName ad={ad} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                      {ad.channels.map(adChannelLabel).join(", ") || "-"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{formatInt(ad.leads)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{formatInt(ad.deals)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{formatInt(ad.won)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{formatInt(ad.lost)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{pct(ad.won, ad.leads)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium text-green-700">
                      {formatCurrency(ad.wonValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
