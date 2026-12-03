import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../ui/Button";
import { CloseButton } from "../ui/CloseButton";
import { useConfirm } from "../ui/ConfirmDialog";
import { useClinic } from "../../contexts/ClinicContext";
import {
  PIX_HOLDER_MAX,
  PIX_KEY_TYPES,
  buildPixMessage,
  formatPixKey,
  maskPixKeyInput,
  normalizePixKey,
  pixKeyTypeLabel,
  type PixKeyType,
} from "../../lib/pixKey";
import { createPixKey, deletePixKey, listPixKeys, type PixKey } from "../../services/pixKeys";

const inputClass =
  "w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[#0A84FF]";

const KEY_PLACEHOLDER: Record<PixKeyType, string> = {
  phone: "(11) 91234-5678",
  cpf: "000.000.000-00",
  cnpj: "00.000.000/0000-00",
  email: "financeiro@empresa.com.br",
  evp: "123e4567-e89b-12d3-a456-426614174000",
};

/**
 * Anexo "Pix": escolhe uma chave Pix da empresa e envia como mensagem. A
 * bolha reconhece o texto e mostra "Copiar chave Pix" (aqui e no WhatsApp o
 * cliente copia a linha da chave). Quem tem pix.manage cadastra e apaga.
 */
export const SharePixModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: (text: string) => void;
}> = ({ open, onClose, onConfirm }) => {
  const { clinicId, can } = useClinic();
  const canManage = can("pix.manage");
  const confirm = useConfirm();

  const [keys, setKeys] = useState<PixKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Cadastro de chave nova
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<PixKeyType>("phone");
  const [keyInput, setKeyInput] = useState("");
  const [holderName, setHolderName] = useState("");
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !clinicId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    listPixKeys(clinicId)
      .then((list) => {
        if (cancelled) return;
        setKeys(list);
        setSelectedId(list[0]?.id ?? null);
        // Sem chave cadastrada, quem pode cadastrar já cai no formulário
        setAdding(list.length === 0 && canManage);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Não foi possível carregar as chaves Pix.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, clinicId, canManage]);

  useEffect(() => {
    if (open) return;
    setAdding(false);
    setKeyInput("");
    setHolderName("");
    setTouched(false);
  }, [open]);

  const check = useMemo(() => normalizePixKey(type, keyInput), [type, keyInput]);
  const holderOk = holderName.trim().length > 0;
  const canSave = check.ok && holderOk && !saving;
  const selected = keys.find((item) => item.id === selectedId) ?? null;

  const saveKey = async () => {
    setTouched(true);
    if (!clinicId || !check.ok || !holderOk) return;
    if (keys.some((item) => item.type === type && item.key === check.key)) {
      toast.info("Essa chave Pix já está cadastrada.");
      return;
    }
    setSaving(true);
    try {
      const created = await createPixKey({ clinicId, type, key: check.key, holderName });
      setKeys((current) => [...current, created]);
      setSelectedId(created.id);
      setAdding(false);
      setKeyInput("");
      setHolderName("");
      setTouched(false);
      toast.success("Chave Pix cadastrada.");
    } catch {
      toast.error("Não foi possível cadastrar a chave Pix.");
    } finally {
      setSaving(false);
    }
  };

  const removeKey = async (item: PixKey) => {
    if (!clinicId) return;
    const ok = await confirm({
      title: "Apagar chave Pix?",
      description: `${pixKeyTypeLabel(item.type)}: ${formatPixKey(item.type, item.key)}. Ela deixa de aparecer para a equipe. As mensagens já enviadas continuam na conversa.`,
      confirmLabel: "Apagar",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deletePixKey({ clinicId, id: item.id });
      setKeys((current) => {
        const next = current.filter((k) => k.id !== item.id);
        if (selectedId === item.id) setSelectedId(next[0]?.id ?? null);
        return next;
      });
      toast.success("Chave Pix apagada.");
    } catch {
      toast.error("Não foi possível apagar a chave Pix.");
    }
  };

  const send = () => {
    if (!selected) return;
    onConfirm(buildPixMessage(selected));
  };

  if (!open) return null;

  const showForm = adding && canManage;
  const keyError = touched && !check.ok ? check.error : null;

  return createPortal(
    <div className="fixed inset-0 z-[9999]">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-pix-title"
        className="absolute left-1/2 top-1/2 flex max-h-[90dvh] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 p-5">
          <div>
            <h3 id="share-pix-title" className="text-base font-semibold text-gray-900">
              Enviar Pix
            </h3>
            <p className="mt-1 text-sm text-gray-500">
              O cliente recebe a chave Pix e o nome de quem recebe, pronta para copiar.
            </p>
          </div>
          <CloseButton onClick={onClose} />
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {loading ? (
            <p className="text-sm text-gray-500">Carregando as chaves Pix...</p>
          ) : loadError ? (
            <p className="text-sm text-red-600">{loadError}</p>
          ) : (
            <>
              {keys.length > 0 && (
                <ul className="space-y-2" role="radiogroup" aria-label="Chaves Pix da empresa">
                  {keys.map((item) => {
                    const active = item.id === selectedId;
                    return (
                      <li key={item.id}>
                        <div
                          className={`flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${
                            active ? "border-[#0A84FF] bg-[#0A84FF]/5" : "border-gray-200 hover:bg-gray-50"
                          }`}
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setSelectedId(item.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                active ? "border-[#0A84FF] bg-[#0A84FF] text-white" : "border-gray-300"
                              }`}
                              aria-hidden
                            >
                              {active && <CheckIcon className="h-3 w-3" />}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs text-gray-500">{pixKeyTypeLabel(item.type)}</span>
                              <span className="block truncate text-sm font-medium text-gray-900">
                                {formatPixKey(item.type, item.key)}
                              </span>
                              <span className="block truncate text-xs text-gray-500">{item.holderName}</span>
                            </span>
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => void removeKey(item)}
                              aria-label={`Apagar chave Pix ${formatPixKey(item.type, item.key)}`}
                              className="shrink-0 rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2Icon className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {keys.length === 0 && !canManage && (
                <p className="rounded-lg bg-gray-50 px-3 py-3 text-sm text-gray-600">
                  A empresa ainda não cadastrou uma chave Pix. Peça a um administrador para cadastrar.
                </p>
              )}

              {showForm ? (
                <div className="space-y-3 rounded-lg border border-gray-200 p-4">
                  <p className="text-sm font-medium text-gray-900">Nova chave Pix</p>
                  <div>
                    <label htmlFor="pix-key-type" className="mb-1 block text-sm font-medium text-gray-700">
                      Tipo
                    </label>
                    <select
                      id="pix-key-type"
                      value={type}
                      onChange={(event) => {
                        const nextType = event.target.value as PixKeyType;
                        setType(nextType);
                        setKeyInput((current) => maskPixKeyInput(nextType, current));
                        setTouched(false);
                      }}
                      className={inputClass}
                    >
                      {PIX_KEY_TYPES.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="pix-key-value" className="mb-1 block text-sm font-medium text-gray-700">
                      Chave Pix
                    </label>
                    <div className="flex items-stretch">
                      {type === "phone" && (
                        <span className="flex items-center rounded-l-lg border border-r-0 border-gray-200 bg-gray-50 px-3 text-sm text-gray-600">
                          +55
                        </span>
                      )}
                      <input
                        id="pix-key-value"
                        value={keyInput}
                        onChange={(event) => setKeyInput(maskPixKeyInput(type, event.target.value))}
                        onBlur={() => keyInput.trim() && setTouched(true)}
                        placeholder={KEY_PLACEHOLDER[type]}
                        inputMode={type === "cpf" || type === "cnpj" || type === "phone" ? "numeric" : type === "email" ? "email" : "text"}
                        autoComplete="off"
                        className={`${inputClass} ${type === "phone" ? "rounded-l-none" : ""}`}
                        aria-invalid={Boolean(keyError)}
                        aria-describedby="pix-key-help"
                        autoFocus
                      />
                    </div>
                    <p
                      id="pix-key-help"
                      className={`mt-1 text-xs ${keyError ? "text-red-600" : "text-gray-500"}`}
                      aria-live="polite"
                    >
                      {keyError ?? "Confira com atenção: é para essa chave que os clientes vão pagar."}
                    </p>
                  </div>

                  <div>
                    <label htmlFor="pix-holder-name" className="mb-1 block text-sm font-medium text-gray-700">
                      Nome completo na conta
                    </label>
                    <input
                      id="pix-holder-name"
                      value={holderName}
                      onChange={(event) => setHolderName(event.target.value)}
                      maxLength={PIX_HOLDER_MAX}
                      placeholder="Como aparece no banco"
                      className={inputClass}
                    />
                    <p className="mt-1 flex justify-between text-xs text-gray-500">
                      <span className={touched && !holderOk ? "text-red-600" : ""}>
                        {touched && !holderOk ? "Digite o nome que aparece no banco." : "O cliente confere esse nome antes de pagar."}
                      </span>
                      <span>
                        {holderName.length}/{PIX_HOLDER_MAX}
                      </span>
                    </p>
                  </div>

                  <div className="flex justify-end gap-2">
                    {keys.length > 0 && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
                        Cancelar
                      </Button>
                    )}
                    <Button type="button" size="sm" onClick={() => void saveKey()} disabled={!canSave} isLoading={saving}>
                      Salvar chave
                    </Button>
                  </div>
                </div>
              ) : (
                canManage && (
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0A84FF] hover:underline"
                  >
                    <PlusIcon className="h-4 w-4" aria-hidden />
                    Cadastrar outra chave Pix
                  </button>
                )
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-200 p-4">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" onClick={send} disabled={!selected || showForm}>
            Enviar
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
