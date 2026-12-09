import React, { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheetIcon, SmartphoneIcon, UploadIcon } from "lucide-react";
import { toast } from "react-toastify";
import { supabase } from "../../../lib/supabaseClient";
import { whatsappConnectionLabel } from "../../../lib/whatsappConnections";
import { useWhatsappConnections } from "../../../hooks/useWhatsappConnections";
import { FIELD_CLASS, LABEL_CLASS, LeadModal } from "../../leads/components/LeadModal";
import { formatPhone } from "../../scheduledMessages/utils/schedule";
import { contactQueryKeys } from "../hooks/useContacts";
import {
  type ColumnMapping,
  type ImportField,
  type ImportRowInput,
  type ImportTable,
  guessMapping,
  ImportFileError,
  parseImportFile,
  tableToRows,
} from "../utils/contactImportFile";

type Source = "file" | "whatsapp";

type PreviewStatus = "new" | "existing" | "duplicate" | "invalid";

type PreviewRow = {
  name: string | null;
  phone: string | null;
  email: string | null;
  raw_phone: string;
  status: PreviewStatus;
  existing_name?: string | null;
};

type Summary = Record<PreviewStatus | "total", number>;

type ImportResult = { created: number; updated: number; skipped: number; invalid: number };

const FIELD_LABELS: Record<ImportField, string> = {
  name: "Nome",
  phone: "Telefone (obrigatório)",
  email: "E-mail",
};

const STATUS_LABELS: Record<PreviewStatus, { label: string; className: string }> = {
  new: { label: "Novo", className: "bg-emerald-50 text-emerald-700" },
  existing: { label: "Já na Carteira", className: "bg-blue-50 text-blue-700" },
  duplicate: { label: "Repetido", className: "bg-slate-100 text-slate-600" },
  invalid: { label: "Telefone inválido", className: "bg-amber-50 text-amber-700" },
};

const PREVIEW_LIMIT = 300;

const PRIMARY_BUTTON =
  "shrink-0 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50";

const errorMessage = async (error: unknown, fallback: string) => {
  const response = (error as { context?: Response })?.context;
  const payload = await response?.json?.().catch(() => null);
  return (payload?.error as string | undefined) ?? fallback;
};

/**
 * Importar contatos para a Carteira: planilha (.csv/.xlsx), agenda do celular
 * (.vcf) ou, para quem tem WhatsApp por QR Code, os contatos do aparelho.
 * Mostra a prévia antes de gravar; quem já está na Carteira não é duplicado.
 */
export const ImportContactsModal: React.FC<{ clinicId: string; onClose: () => void }> = ({
  clinicId,
  onClose,
}) => {
  const queryClient = useQueryClient();
  const { connections } = useWhatsappConnections(clinicId);
  const qrNumbers = useMemo(
    () => connections.filter((c) => c.provider === "evolution" && !c.archived_at),
    [connections],
  );

  const [source, setSource] = useState<Source>("file");
  const [connectionId, setConnectionId] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [table, setTable] = useState<ImportTable | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({ name: null, phone: null, email: null });
  const [preview, setPreview] = useState<{ rows: PreviewRow[]; summary: Summary } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<"reading" | "checking" | "importing" | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedConnection = connectionId || qrNumbers[0]?.id || "";

  const resetPreview = () => {
    setPreview(null);
    setSelected(new Set());
  };

  const showPreview = (data: { rows: PreviewRow[]; summary: Summary }) => {
    setPreview(data);
    // Todos os novos já vêm marcados
    setSelected(new Set(data.rows.flatMap((row, i) => (row.status === "new" ? [i] : []))));
  };

  const check = async (rows: ImportRowInput[]) => {
    if (!rows.length) {
      toast.error("Nenhum contato encontrado no arquivo.");
      return;
    }
    setBusy("checking");
    const { data, error } = await supabase.functions.invoke("import-contacts", {
      body: { action: "preview", clinicId, rows },
    });
    setBusy(null);
    if (error) {
      toast.error(await errorMessage(error, "Não foi possível conferir os contatos."));
      return;
    }
    showPreview(data);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    resetPreview();
    setTable(null);
    setBusy("reading");
    let parsed;
    try {
      parsed = await parseImportFile(file);
    } catch (err) {
      setBusy(null);
      toast.error(err instanceof ImportFileError ? err.message : "Não foi possível ler o arquivo.");
      return;
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    setFileName(file.name);
    if (parsed.kind === "table") {
      setBusy(null);
      setTable(parsed.table);
      setMapping(guessMapping(parsed.table));
    } else {
      // Agenda (.vcf) já tem os campos: vai direto para a conferência
      await check(parsed.rows);
    }
  };

  const loadWhatsapp = async () => {
    if (!selectedConnection) return;
    resetPreview();
    setBusy("checking");
    const { data, error } = await supabase.functions.invoke("import-contacts", {
      body: { action: "whatsapp", clinicId, connectionId: selectedConnection },
    });
    setBusy(null);
    if (error) {
      toast.error(await errorMessage(error, "Não foi possível buscar os contatos do WhatsApp."));
      return;
    }
    if (!data?.rows?.length) {
      toast.info("O WhatsApp não devolveu nenhum contato com número.");
      return;
    }
    showPreview(data);
  };

  // O botão só desabilita no próximo render: dois cliques no mesmo instante
  // mandavam a importação duas vezes
  const importingRef = useRef(false);

  const runImport = async () => {
    if (!preview || importingRef.current) return;
    importingRef.current = true;
    // Quem já está na Carteira vai junto só para completar nome e e-mail
    const rows = preview.rows
      .filter((row, i) => (row.status === "new" && selected.has(i)) || row.status === "existing")
      .map((row) => ({ name: row.name ?? "", phone: row.phone ? `+${row.phone}` : "", email: row.email ?? "" }));
    setBusy("importing");
    const { data, error } = await supabase.functions.invoke("import-contacts", {
      body: { action: "import", clinicId, rows, source },
    });
    importingRef.current = false;
    setBusy(null);
    if (error) {
      toast.error(await errorMessage(error, "Não foi possível importar os contatos."));
      return;
    }
    void queryClient.invalidateQueries({ queryKey: contactQueryKeys.all });
    setResult(data as ImportResult);
  };

  const newIndexes = useMemo(
    () => preview?.rows.flatMap((row, i) => (row.status === "new" ? [i] : [])) ?? [],
    [preview],
  );
  const allSelected = newIndexes.length > 0 && newIndexes.every((i) => selected.has(i));
  const willCreate = newIndexes.filter((i) => selected.has(i)).length;

  const toggle = (index: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  if (result) {
    return (
      <LeadModal title="Importação concluída" onClose={onClose}>
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            <strong className="text-slate-900">{result.created}</strong>{" "}
            {result.created === 1 ? "cliente novo entrou" : "clientes novos entraram"} na Carteira.
          </p>
          {result.updated > 0 && (
            <p>
              {result.updated}{" "}
              {result.updated === 1 ? "cliente que já estava ganhou" : "clientes que já estavam ganharam"} nome ou
              e-mail.
            </p>
          )}
          {result.skipped > 0 && (
            <p>
              {result.skipped} {result.skipped === 1 ? "já estava" : "já estavam"} na Carteira e não mudaram.
            </p>
          )}
          <div className="flex justify-end pt-2">
            <button type="button" onClick={onClose} className={PRIMARY_BUTTON}>
              Concluir
            </button>
          </div>
        </div>
      </LeadModal>
    );
  }

  return (
    <LeadModal
      title="Importar contatos"
      subtitle="Traga sua base de clientes para a Carteira. Ninguém recebe mensagem."
      onClose={onClose}
      width="max-w-2xl"
    >
      <div className="space-y-5">
        {qrNumbers.length > 0 && (
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="De onde importar">
            {(
              [
                ["file", "Planilha ou agenda", FileSpreadsheetIcon],
                ["whatsapp", "WhatsApp (QR Code)", SmartphoneIcon],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={source === value}
                onClick={() => {
                  setSource(value);
                  resetPreview();
                }}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition ${
                  source === value
                    ? "border-blue-400 bg-blue-50 text-blue-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        )}

        {source === "file" ? (
          <div className="space-y-4">
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.vcf,.vcard,.txt,text/csv,text/vcard"
                className="hidden"
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full flex-col items-center gap-1 rounded-xl border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-600 transition hover:border-blue-400 hover:bg-blue-50 disabled:opacity-60"
              >
                <UploadIcon className="h-5 w-5 text-slate-400" />
                <span className="font-medium text-slate-800">
                  {busy === "reading" ? "Lendo o arquivo..." : (fileName ?? "Escolher arquivo")}
                </span>
                <span className="text-xs text-slate-500">
                  Planilha .xlsx ou .csv, ou a agenda do celular exportada em .vcf
                </span>
              </button>
              <p className="mt-2 text-xs text-slate-500">
                Na planilha, uma linha por cliente com nome, telefone com DDD e, se tiver, e-mail. Para exportar a
                agenda: no Android, Contatos &gt; Exportar; no iPhone, pelo iCloud (Contatos &gt; Exportar vCard).
              </p>
            </div>

            {table && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-800">
                  {table.rows.length} {table.rows.length === 1 ? "linha" : "linhas"}. Confira as colunas:
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  {(Object.keys(FIELD_LABELS) as ImportField[]).map((field) => (
                    <label key={field} className="block">
                      <span className={LABEL_CLASS}>{FIELD_LABELS[field]}</span>
                      <select
                        value={mapping[field] ?? ""}
                        onChange={(event) => {
                          resetPreview();
                          setMapping((m) => ({
                            ...m,
                            [field]: event.target.value === "" ? null : Number(event.target.value),
                          }));
                        }}
                        className={`${FIELD_CLASS} mt-1`}
                      >
                        <option value="">Não importar</option>
                        {table.headers.map((header, i) => (
                          <option key={i} value={i}>
                            {header}
                            {table.rows[0]?.[i] ? ` (ex.: ${table.rows[0][i].slice(0, 24)})` : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                {!preview && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={mapping.phone === null || busy !== null}
                      onClick={() => void check(tableToRows(table, mapping))}
                      className={PRIMARY_BUTTON}
                    >
                      {busy === "checking" ? "Conferindo..." : "Conferir contatos"}
                    </button>
                  </div>
                )}
              </div>
            )}
            {!table && busy === "checking" && <p className="text-sm text-slate-500">Conferindo contatos...</p>}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              Busca os contatos que o WhatsApp do aparelho conhece: os da agenda e quem já conversou com o número.
              Grupos e contatos sem número visível ficam de fora.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              {qrNumbers.length > 1 && (
                <label className="block flex-1">
                  <span className={LABEL_CLASS}>Número</span>
                  <select
                    value={selectedConnection}
                    onChange={(event) => {
                      setConnectionId(event.target.value);
                      resetPreview();
                    }}
                    className={`${FIELD_CLASS} mt-1`}
                  >
                    {qrNumbers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {whatsappConnectionLabel(c)}
                        {c.status !== "connected" ? " (desconectado)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                disabled={!selectedConnection || busy !== null}
                onClick={() => void loadWhatsapp()}
                className={PRIMARY_BUTTON}
              >
                {busy === "checking" ? "Buscando..." : preview ? "Buscar de novo" : "Buscar contatos"}
              </button>
            </div>
          </div>
        )}

        {preview && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 text-xs">
              {(["new", "existing", "duplicate", "invalid"] as PreviewStatus[])
                .filter((status) => preview.summary[status] > 0)
                .map((status) => (
                  <span
                    key={status}
                    className={`rounded-full px-2.5 py-1 font-medium ${STATUS_LABELS[status].className}`}
                  >
                    {STATUS_LABELS[status].label}: {preview.summary[status]}
                  </span>
                ))}
            </div>

            <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="Marcar todos os novos"
                        checked={allSelected}
                        disabled={!newIndexes.length}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(newIndexes))}
                      />
                    </th>
                    <th className="px-3 py-2 font-medium">Nome</th>
                    <th className="px-3 py-2 font-medium">Telefone</th>
                    <th className="hidden px-3 py-2 font-medium sm:table-cell">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, PREVIEW_LIMIT).map((row, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-3 py-2">
                        {row.status === "new" && (
                          <input
                            type="checkbox"
                            aria-label={`Importar ${row.name ?? row.raw_phone}`}
                            checked={selected.has(i)}
                            onChange={() => toggle(i)}
                          />
                        )}
                      </td>
                      <td className="max-w-[12rem] truncate px-3 py-2 text-slate-800">
                        {row.name ?? <span className="text-slate-400">Sem nome</span>}
                        {row.status === "existing" && row.existing_name && row.existing_name !== row.name && (
                          <span className="block truncate text-xs text-slate-500">
                            Na Carteira: {row.existing_name}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                        {row.phone ? formatPhone(row.phone) : row.raw_phone || "—"}
                      </td>
                      <td className="hidden px-3 py-2 sm:table-cell">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_LABELS[row.status].className}`}
                        >
                          {STATUS_LABELS[row.status].label}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.rows.length > PREVIEW_LIMIT && (
                <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
                  Mostrando {PREVIEW_LIMIT} de {preview.rows.length}. Os marcados que não aparecem aqui entram do
                  mesmo jeito.
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500">
                Quem já está na Carteira não é duplicado: só ganha nome ou e-mail se ainda não tiver.
              </p>
              <button
                type="button"
                disabled={busy !== null || (willCreate === 0 && preview.summary.existing === 0)}
                onClick={() => void runImport()}
                className={PRIMARY_BUTTON}
              >
                {busy === "importing"
                  ? "Importando..."
                  : `Importar ${willCreate} ${willCreate === 1 ? "contato" : "contatos"}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </LeadModal>
  );
};
