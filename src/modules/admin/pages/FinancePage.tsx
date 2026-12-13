import React, { FormEvent, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Plus,
  Receipt,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { CloseButton } from "../../../components/ui/CloseButton";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { PAYMENT_METHOD_LABELS } from "../../../constants/plans";
import { formatIsoDateBr } from "../../../lib/billingNotice";
import {
  documentIsValid,
  formatCompanyPhone,
  formatDocument,
} from "../../../lib/companyProfile";
import { moneyInput, parseMoney } from "../../../lib/money";
import { adminSupabase } from "../lib/adminSupabaseClient";
import {
  BILLING_TYPE_LABELS,
  BILLING_TYPES,
  CHARGE_STATUS_BADGE,
  CHARGE_STATUS_LABELS,
  ENVIRONMENT_LABELS,
  FISCAL_INVOICE_BADGE,
  FISCAL_INVOICE_LABELS,
  MIN_CHARGE_AMOUNT,
  canCancelInvoice,
  canRequestInvoice,
  chargeDescription,
  isServiceCode,
  formatMonth,
  monthRange,
  paymentsCsv,
  suggestedDueDate,
  type BillingCharge,
  type BillingChargesResult,
  type BillingCustomerDefaults,
  type BillingReport,
  type BillingType,
  type ChargeStatus,
  type FiscalSettings,
  type IntegrationStatus,
  type WebhookEvent,
} from "../lib/billing";
import {
  formatMoney,
  todayIso,
  type PlatformSubscriptions,
} from "../lib/subscriptions";

type Section = "charges" | "reports" | "integration";

const SECTIONS: { id: Section; label: string }[] = [
  { id: "charges", label: "Cobranças" },
  { id: "reports", label: "Relatórios" },
  { id: "integration", label: "Integração" },
];

const fieldClassName =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[#0A84FF]";

const labelClassName = "mb-1 block text-sm font-medium text-gray-900";

const formatIsoDate = (value: string | null) =>
  value ? formatIsoDateBr(value) : "–";

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "–";

const periodUnit = (annual: boolean, count: number) =>
  annual ? (count === 1 ? "ano" : "anos") : count === 1 ? "mês" : "meses";

const rpcErrorMessage = (
  error: { message?: string; code?: string },
  fallback: string,
) =>
  error.code === "42501"
    ? "Sua conta não tem permissão para esta ação."
    : error.message || fallback;

// A function devolve { error } com a mensagem em português
const functionErrorMessage = async (error: any, fallback: string) => {
  if (error?.context instanceof Response) {
    const data = await error.context
      .clone()
      .json()
      .catch(() => null);
    if (data?.error === "mfa_required") {
      return "Entre de novo com o código de duas etapas.";
    }
    if (typeof data?.error === "string") return data.error as string;
  }
  return fallback;
};

const copyText = async (text: string, what: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copiado.`);
  } catch {
    toast.error("Não foi possível copiar.");
  }
};

const fetchCharges = async () => {
  const { data, error } = await adminSupabase.rpc("platform_billing_charges");
  if (error) throw error;
  return data as BillingChargesResult;
};

const fetchIntegration = async () => {
  const { data, error } = await adminSupabase.functions.invoke(
    "billing-charge",
    { body: { action: "status" } },
  );
  if (error) {
    throw new Error(
      await functionErrorMessage(error, "Não foi possível consultar o Asaas."),
    );
  }
  return data as IntegrationStatus;
};

const CHARGES_KEY = ["platform-billing-charges"];
const INTEGRATION_KEY = ["platform-billing-integration"];

export const FinancePage: React.FC = () => {
  const [section, setSection] = useState<Section>("charges");
  const integration = useQuery({
    queryKey: INTEGRATION_KEY,
    queryFn: fetchIntegration,
    staleTime: 60_000,
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Financeiro</h1>
          <p className="text-sm text-gray-500">
            Cobranças pelo Asaas (boleto, Pix e cartão), baixa automática e
            relatórios.
          </p>
        </div>
        <EnvironmentBadge status={integration.data} />
      </div>

      <div className="flex gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-gray-200 sm:w-fit">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            className={[
              "flex-1 rounded-lg px-4 py-1.5 text-sm font-medium sm:flex-none",
              section === item.id
                ? "bg-[#003366] text-white"
                : "text-gray-600 hover:bg-gray-100",
            ].join(" ")}
          >
            {item.label}
          </button>
        ))}
      </div>

      {section === "charges" && (
        <ChargesSection integration={integration.data} />
      )}
      {section === "reports" && <ReportsSection />}
      {section === "integration" && (
        <IntegrationSection
          status={integration.data}
          loading={integration.isFetching}
          error={integration.error as Error | null}
          onRefresh={() => integration.refetch()}
        />
      )}
    </div>
  );
};

const EnvironmentBadge = ({ status }: { status?: IntegrationStatus }) => {
  if (!status) return null;
  if (!status.configured) {
    return (
      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
        Asaas não configurado
      </span>
    );
  }
  return status.environment === "production" ? (
    <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
      Asaas: produção
    </span>
  ) : (
    <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
      Asaas: sandbox (cobranças de teste)
    </span>
  );
};

// --- Cobranças ---------------------------------------------------------------

type StatusFilter = "all" | "open" | ChargeStatus;

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "open", label: "Em aberto e vencidas" },
  { id: "all", label: "Todas" },
  { id: "overdue", label: "Vencidas" },
  { id: "paid", label: "Pagas" },
  { id: "canceled", label: "Canceladas" },
  { id: "refunded", label: "Estornadas" },
];

const ChargesSection = ({
  integration,
}: {
  integration?: IntegrationStatus;
}) => {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [filter, setFilter] = useState<StatusFilter>("open");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<BillingCharge | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [invoiceBusyId, setInvoiceBusyId] = useState<string | null>(null);

  const query = useQuery({ queryKey: CHARGES_KEY, queryFn: fetchCharges });
  const charges = useMemo(() => query.data?.charges ?? [], [query.data]);

  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return charges.filter((charge) => {
      if (filter === "open" && !["pending", "overdue"].includes(charge.status)) {
        return false;
      }
      if (filter !== "all" && filter !== "open" && charge.status !== filter) {
        return false;
      }
      return (
        !term || charge.clinic_name.toLocaleLowerCase("pt-BR").includes(term)
      );
    });
  }, [charges, filter, search]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: CHARGES_KEY });
    queryClient.invalidateQueries({ queryKey: ["platform-billing-report"] });
  };

  async function handleCancel(charge: BillingCharge) {
    const ok = await confirm({
      title: "Cancelar cobrança?",
      description: `${charge.clinic_name}, ${formatMoney(charge.amount)} com vencimento em ${formatIsoDate(charge.due_date)}. O link e o boleto deixam de valer.`,
      confirmLabel: "Cancelar cobrança",
      cancelLabel: "Voltar",
      tone: "danger",
    });
    if (!ok) return;
    setCancelingId(charge.id);
    const { error } = await adminSupabase.functions.invoke("billing-charge", {
      body: { action: "cancel", charge_id: charge.id },
    });
    setCancelingId(null);
    if (error) {
      toast.error(
        await functionErrorMessage(error, "Não foi possível cancelar."),
      );
      return;
    }
    toast.success("Cobrança cancelada.");
    refresh();
  }

  async function handleIssueInvoice(charge: BillingCharge) {
    setInvoiceBusyId(charge.id);
    const { error } = await adminSupabase.functions.invoke("billing-charge", {
      body: { action: "issue_invoice", charge_id: charge.id },
    });
    setInvoiceBusyId(null);
    refresh();
    if (error) {
      toast.error(
        await functionErrorMessage(error, "Não foi possível pedir a nota."),
      );
      return;
    }
    toast.success("Nota pedida. A prefeitura confirma em alguns minutos.");
  }

  async function handleCancelInvoice(charge: BillingCharge) {
    const ok = await confirm({
      title: "Cancelar nota fiscal?",
      description: `Nota ${charge.fiscal_invoice?.number ?? ""} de ${charge.clinic_name}. O pedido vai para a prefeitura, que pode negar o cancelamento. A cobrança continua paga.`,
      confirmLabel: "Cancelar nota",
      cancelLabel: "Voltar",
      tone: "danger",
    });
    if (!ok) return;
    setInvoiceBusyId(charge.id);
    const { error } = await adminSupabase.functions.invoke("billing-charge", {
      body: { action: "cancel_invoice", charge_id: charge.id },
    });
    setInvoiceBusyId(null);
    if (error) {
      toast.error(
        await functionErrorMessage(error, "Não foi possível cancelar a nota."),
      );
      return;
    }
    toast.success("Cancelamento pedido.");
    refresh();
  }

  const canCreate = integration?.configured !== false;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as StatusFilter)}
          className={`${fieldClassName} w-auto`}
          aria-label="Situação"
        >
          {STATUS_FILTERS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar empresa"
          className={`${fieldClassName} min-w-0 flex-1 sm:max-w-xs`}
        />
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => query.refetch()}
            aria-label="Atualizar"
            title="Atualizar"
          >
            <RefreshCw
              className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`}
            />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setCreating(true)}
            disabled={!canCreate}
            title={canCreate ? undefined : "Configure a chave do Asaas primeiro"}
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-4 w-4" />
              Nova cobrança
            </span>
          </Button>
        </div>
      </div>

      {!canCreate && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          A chave do Asaas ainda não está nas functions. Veja a aba Integração.
        </p>
      )}

      <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
        {query.isLoading ? (
          <p className="px-4 py-8 text-center text-sm text-gray-500">
            Carregando cobranças...
          </p>
        ) : query.error ? (
          <p className="px-4 py-8 text-center text-sm text-rose-700">
            {rpcErrorMessage(
              query.error as { message?: string },
              "Não foi possível carregar as cobranças.",
            )}
          </p>
        ) : visible.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-gray-500">
            {charges.length === 0
              ? "Nenhuma cobrança gerada ainda."
              : "Nenhuma cobrança com esse filtro."}
          </p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {visible.map((charge) => (
              <ChargeRow
                key={charge.id}
                charge={charge}
                canceling={cancelingId === charge.id}
                onCancel={() => handleCancel(charge)}
                invoiceBusy={invoiceBusyId === charge.id}
                onIssueInvoice={() => handleIssueInvoice(charge)}
                onCancelInvoice={() => handleCancelInvoice(charge)}
              />
            ))}
          </ul>
        )}
      </div>

      {creating && (
        <NewChargeModal
          today={query.data?.today ?? todayIso()}
          onClose={() => setCreating(false)}
          onCreated={(charge) => {
            setCreating(false);
            setCreated(charge);
            refresh();
          }}
        />
      )}
      {created && (
        <ChargeCreatedModal charge={created} onClose={() => setCreated(null)} />
      )}
    </section>
  );
};

const ChargeRow = ({
  charge,
  canceling,
  onCancel,
  invoiceBusy,
  onIssueInvoice,
  onCancelInvoice,
}: {
  charge: BillingCharge;
  canceling: boolean;
  onCancel: () => void;
  invoiceBusy: boolean;
  onIssueInvoice: () => void;
  onCancelInvoice: () => void;
}) => {
  const invoice = charge.fiscal_invoice;
  const open = charge.status === "pending" || charge.status === "overdue";
  const method =
    charge.status === "paid" && charge.payment_method
      ? PAYMENT_METHOD_LABELS[charge.payment_method]
      : BILLING_TYPE_LABELS[charge.billing_type];

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-medium text-gray-900">
            {charge.clinic_name}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${CHARGE_STATUS_BADGE[charge.status]}`}
          >
            {CHARGE_STATUS_LABELS[charge.status]}
          </span>
          {charge.environment === "sandbox" && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
              teste
            </span>
          )}
        </div>
        <p className="truncate text-xs text-gray-500">
          {charge.description || "Sem descrição"}
        </p>
        <p className="text-xs text-gray-500">
          {charge.status === "paid"
            ? `Paga em ${formatIsoDate(charge.paid_at)} · ${method}`
            : `Vence em ${formatIsoDate(charge.due_date)} · ${method}`}
          {charge.net_amount !== null &&
            ` · líquido ${formatMoney(charge.net_amount)}`}
        </p>
        {invoice && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${FISCAL_INVOICE_BADGE[invoice.status]}`}
            >
              {FISCAL_INVOICE_LABELS[invoice.status]}
              {invoice.number ? ` nº ${invoice.number}` : ""}
            </span>
            {invoice.pdf_url && (
              <a
                href={invoice.pdf_url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0A84FF] hover:underline"
              >
                PDF da nota
              </a>
            )}
            {invoice.status_description &&
              ["error", "cancellation_denied"].includes(invoice.status) && (
                <span className="text-rose-700">{invoice.status_description}</span>
              )}
          </div>
        )}
        {charge.status === "refunded" && (
          <p className="mt-1 flex items-center gap-1 text-xs text-rose-700">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
            Estornada: o pagamento continua lançado em Assinantes. Exclua lá se
            o período não deve valer.
          </p>
        )}
      </div>
      <div className="flex items-center gap-3 sm:justify-end">
        <span className="text-sm font-semibold text-gray-900">
          {formatMoney(charge.amount)}
        </span>
        <div className="flex gap-1">
          {charge.invoice_url && open && (
            <IconButton
              label="Copiar link de pagamento"
              onClick={() => copyText(charge.invoice_url!, "Link")}
            >
              <Copy className="h-4 w-4" />
            </IconButton>
          )}
          {charge.invoice_url && (
            <IconLink label="Abrir fatura" href={charge.invoice_url}>
              <ExternalLink className="h-4 w-4" />
            </IconLink>
          )}
          {charge.bank_slip_url && open && (
            <IconLink label="Abrir boleto (PDF)" href={charge.bank_slip_url}>
              <FileText className="h-4 w-4" />
            </IconLink>
          )}
          {open && (
            <IconButton
              label="Cancelar cobrança"
              onClick={onCancel}
              disabled={canceling}
            >
              <XCircle className="h-4 w-4" />
            </IconButton>
          )}
          {canRequestInvoice(charge) && (
            <IconButton
              label={invoice ? "Pedir a nota de novo" : "Emitir nota fiscal"}
              onClick={onIssueInvoice}
              disabled={invoiceBusy}
            >
              <Receipt className="h-4 w-4" />
            </IconButton>
          )}
          {canCancelInvoice(charge) && (
            <IconButton
              label="Cancelar nota fiscal"
              onClick={onCancelInvoice}
              disabled={invoiceBusy}
            >
              <XCircle className="h-4 w-4 text-rose-600" />
            </IconButton>
          )}
        </div>
      </div>
    </li>
  );
};

const IconButton = ({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={label}
    className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50"
  >
    {children}
  </button>
);

const IconLink = ({
  label,
  href,
  children,
}: {
  label: string;
  href: string;
  children: React.ReactNode;
}) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    aria-label={label}
    title={label}
    className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
  >
    {children}
  </a>
);

const Modal = ({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="alertdialog"]')) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 px-3 py-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-full w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-gray-900">
              {title}
            </h2>
            {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <div className="px-4 py-4 sm:px-6">{children}</div>
      </div>
    </div>
  );
};

const NewChargeModal = ({
  today,
  onClose,
  onCreated,
}: {
  today: string;
  onClose: () => void;
  onCreated: (charge: BillingCharge) => void;
}) => {
  const clinics = useQuery({
    queryKey: ["platform-subscriptions"],
    queryFn: async () => {
      const { data, error } = await adminSupabase.rpc("platform_subscriptions");
      if (error) throw error;
      return data as PlatformSubscriptions;
    },
  });
  const clinicOptions = useMemo(
    () =>
      [...(clinics.data?.clinics ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      ),
    [clinics.data],
  );

  const [clinicId, setClinicId] = useState("");
  const [defaults, setDefaults] = useState<BillingCustomerDefaults | null>(null);
  const [loadingDefaults, setLoadingDefaults] = useState(false);
  const [name, setName] = useState("");
  const [document, setDocument] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [billingType, setBillingType] = useState<BillingType>("UNDEFINED");
  const [periods, setPeriods] = useState(1);
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState(today);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  // Escolheu a empresa: preenche com o que já se sabe dela
  useEffect(() => {
    if (!clinicId) {
      setDefaults(null);
      return;
    }
    let active = true;
    setLoadingDefaults(true);
    adminSupabase
      .rpc("platform_billing_customer", { p_clinic_id: clinicId })
      .then(({ data, error }) => {
        if (!active) return;
        setLoadingDefaults(false);
        if (error) {
          toast.error(rpcErrorMessage(error, "Não foi possível ler a empresa."));
          return;
        }
        const d = data as BillingCustomerDefaults;
        setDefaults(d);
        setName(d.name ?? "");
        setDocument(d.document ? formatDocument(d.document) : "");
        setEmail(d.email ?? "");
        setPhone(d.phone ? formatCompanyPhone(d.phone) : "");
        setPeriods(1);
        setAmount(moneyInput(d.price));
        const due = suggestedDueDate(today, d.current_period_end);
        setDueDate(due);
        setDescription(
          chargeDescription(
            d.clinic_name,
            d.billing_cycle,
            1,
            d.current_period_end ?? due,
          ),
        );
      });
    return () => {
      active = false;
    };
  }, [clinicId, today]);

  function changePeriods(value: number) {
    const next = Math.min(Math.max(Math.trunc(value) || 1, 1), 36);
    setPeriods(next);
    if (!defaults) return;
    if (defaults.price !== null) setAmount(moneyInput(defaults.price * next));
    setDescription(
      chargeDescription(
        defaults.clinic_name,
        defaults.billing_cycle,
        next,
        defaults.current_period_end ?? dueDate,
      ),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!clinicId) {
      toast.error("Escolha a empresa.");
      return;
    }
    if (!documentIsValid(document)) {
      toast.error("CPF ou CNPJ inválido.");
      return;
    }
    const value = parseMoney(amount);
    if (value === null || !(value >= MIN_CHARGE_AMOUNT)) {
      toast.error("O valor mínimo é R$ 5,00.");
      return;
    }
    if (!dueDate || dueDate < today) {
      toast.error("O vencimento não pode ser no passado.");
      return;
    }

    setSaving(true);
    const { data, error } = await adminSupabase.functions.invoke(
      "billing-charge",
      {
        body: {
          action: "create",
          clinic_id: clinicId,
          customer: { name, document, email, phone },
          amount: value,
          due_date: dueDate,
          billing_type: billingType,
          periods,
          description,
        },
      },
    );
    setSaving(false);
    if (error) {
      toast.error(
        await functionErrorMessage(error, "Não foi possível gerar a cobrança."),
      );
      return;
    }
    toast.success("Cobrança gerada.");
    onCreated({
      ...(data?.charge ?? {}),
      clinic_id: clinicId,
      clinic_name: defaults?.clinic_name ?? "",
      billing_type: billingType,
      status: "pending",
    } as BillingCharge);
  }

  const annual = defaults?.billing_cycle === "annual";

  return (
    <Modal
      title="Nova cobrança"
      subtitle="O Asaas gera o link de pagamento e avisa o cliente por e-mail."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block">
          <span className={labelClassName}>Empresa</span>
          <select
            value={clinicId}
            onChange={(e) => setClinicId(e.target.value)}
            className={fieldClassName}
            required
          >
            <option value="">
              {clinics.isLoading ? "Carregando..." : "Escolha a empresa"}
            </option>
            {clinicOptions.map((clinic) => (
              <option key={clinic.id} value={clinic.id}>
                {clinic.name}
              </option>
            ))}
          </select>
        </label>

        {loadingDefaults && (
          <p className="text-sm text-gray-500">Carregando dados da empresa...</p>
        )}

        {defaults && !loadingDefaults && (
          <>
            <fieldset className="space-y-3 rounded-xl border border-gray-200 p-3">
              <legend className="px-1 text-xs font-medium uppercase tracking-wide text-gray-500">
                Quem paga
              </legend>
              <label className="block">
                <span className={labelClassName}>Nome ou razão social</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={200}
                  required
                  className={fieldClassName}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={labelClassName}>CPF ou CNPJ</span>
                  <input
                    value={document}
                    onChange={(e) => setDocument(formatDocument(e.target.value))}
                    inputMode="numeric"
                    required
                    className={fieldClassName}
                  />
                </label>
                <label className="block">
                  <span className={labelClassName}>Celular</span>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(formatCompanyPhone(e.target.value))}
                    inputMode="tel"
                    className={fieldClassName}
                  />
                </label>
              </div>
              <label className="block">
                <span className={labelClassName}>E-mail de cobrança</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Sem e-mail, o Asaas não avisa o cliente"
                  className={fieldClassName}
                />
              </label>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={labelClassName}>Forma de pagamento</span>
                <select
                  value={billingType}
                  onChange={(e) => setBillingType(e.target.value as BillingType)}
                  className={fieldClassName}
                >
                  {BILLING_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {BILLING_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className={labelClassName}>
                  Paga quantos {annual ? "anos" : "meses"}
                </span>
                <input
                  type="number"
                  min={1}
                  max={36}
                  value={periods}
                  onChange={(e) => changePeriods(Number(e.target.value))}
                  className={fieldClassName}
                />
              </label>
              <label className="block">
                <span className={labelClassName}>Valor (R$)</span>
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                  placeholder="0,00"
                  required
                  className={fieldClassName}
                />
              </label>
              <label className="block">
                <span className={labelClassName}>Vencimento</span>
                <input
                  type="date"
                  value={dueDate}
                  min={today}
                  onChange={(e) => setDueDate(e.target.value)}
                  required
                  className={fieldClassName}
                />
              </label>
            </div>

            <label className="block">
              <span className={labelClassName}>Descrição na fatura</span>
              <textarea
                spellCheck
                lang="pt-BR"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                maxLength={500}
                className={fieldClassName}
              />
            </label>

            <p className="text-xs text-gray-500">
              Quando o pagamento cair, a baixa é automática: o vencimento da
              assinatura avança {periods} {periodUnit(annual, periods)} e, se
              ela estiver suspensa por atraso, volta a funcionar.
            </p>
          </>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="secondary"
            isLoading={saving}
            disabled={!defaults || loadingDefaults}
          >
            Gerar cobrança
          </Button>
        </div>
      </form>
    </Modal>
  );
};

const ChargeCreatedModal = ({
  charge,
  onClose,
}: {
  charge: BillingCharge;
  onClose: () => void;
}) => (
  <Modal title="Cobrança gerada" subtitle={charge.clinic_name} onClose={onClose}>
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
        {formatMoney(charge.amount)} com vencimento em{" "}
        {formatIsoDate(charge.due_date)}.
      </div>
      {charge.invoice_url ? (
        <div>
          <span className={labelClassName}>Link de pagamento</span>
          <div className="flex gap-2">
            <input
              readOnly
              value={charge.invoice_url}
              onFocus={(e) => e.target.select()}
              className={fieldClassName}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => copyText(charge.invoice_url!, "Link")}
            >
              Copiar
            </Button>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Pode mandar pelo WhatsApp. Pela página o cliente paga com{" "}
            {charge.billing_type === "UNDEFINED"
              ? "boleto, Pix ou cartão"
              : BILLING_TYPE_LABELS[charge.billing_type].toLowerCase()}
            .
          </p>
        </div>
      ) : (
        <p className="text-sm text-gray-500">
          O Asaas não devolveu o link. Veja a cobrança no painel do Asaas.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {charge.bank_slip_url && (
          <a
            href={charge.bank_slip_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-gray-900 hover:bg-gray-200"
          >
            <FileText className="h-4 w-4" />
            Boleto (PDF)
          </a>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Concluir
        </Button>
      </div>
    </div>
  </Modal>
);

// --- Relatórios --------------------------------------------------------------

type Preset = "this_month" | "last_month" | "last_3" | "last_12" | "custom";

const PRESETS: { id: Preset; label: string }[] = [
  { id: "this_month", label: "Este mês" },
  { id: "last_month", label: "Mês passado" },
  { id: "last_3", label: "Últimos 3 meses" },
  { id: "last_12", label: "Últimos 12 meses" },
  { id: "custom", label: "Escolher datas" },
];

const presetRange = (preset: Preset, today: string) => {
  switch (preset) {
    case "last_month":
      return monthRange(today, -1);
    case "last_3":
      return { from: monthRange(today, -2).from, to: monthRange(today).to };
    case "last_12":
      return { from: monthRange(today, -11).from, to: monthRange(today).to };
    default:
      return monthRange(today);
  }
};

const ReportsSection = () => {
  const today = todayIso();
  const [preset, setPreset] = useState<Preset>("this_month");
  const [range, setRange] = useState(() => monthRange(today));

  function choosePreset(next: Preset) {
    setPreset(next);
    if (next !== "custom") setRange(presetRange(next, today));
  }

  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const query = useQuery({
    queryKey: ["platform-billing-report", range.from, range.to],
    queryFn: async () => {
      const { data, error } = await adminSupabase.rpc("platform_billing_report", {
        p_from: range.from,
        p_to: range.to,
      });
      if (error) throw error;
      return data as BillingReport;
    },
    enabled: validRange,
  });
  const report = query.data;
  const maxMonth = Math.max(
    ...(report?.by_month ?? []).map((m) => Number(m.amount)),
    0,
  );

  function exportCsv() {
    if (!report) return;
    const blob = new Blob([paymentsCsv(report.payments)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `unxet-recebimentos-${range.from}-a-${range.to}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={preset}
          onChange={(e) => choosePreset(e.target.value as Preset)}
          className={`${fieldClassName} w-auto`}
          aria-label="Período"
        >
          {PRESETS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        {preset === "custom" && (
          <>
            <input
              type="date"
              value={range.from}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
              className={`${fieldClassName} w-auto`}
              aria-label="De"
            />
            <input
              type="date"
              value={range.to}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
              className={`${fieldClassName} w-auto`}
              aria-label="Até"
            />
          </>
        )}
        <span className="text-sm text-gray-500">
          {validRange
            ? `${formatIsoDate(range.from)} a ${formatIsoDate(range.to)}`
            : "Período inválido"}
        </span>
        <div className="ml-auto">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={exportCsv}
            disabled={!report || report.payments.length === 0}
          >
            <span className="inline-flex items-center gap-1.5">
              <Download className="h-4 w-4" />
              Exportar CSV
            </span>
          </Button>
        </div>
      </div>

      {query.isLoading ? (
        <p className="py-8 text-center text-sm text-gray-500">
          Carregando relatório...
        </p>
      ) : query.error ? (
        <p className="py-8 text-center text-sm text-rose-700">
          {rpcErrorMessage(
            query.error as { message?: string },
            "Não foi possível carregar o relatório.",
          )}
        </p>
      ) : report ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Recebido no período"
              value={formatMoney(report.received)}
              hint={`${report.received_count} ${report.received_count === 1 ? "pagamento" : "pagamentos"}${Number(report.fees) > 0 ? ` · taxas ${formatMoney(report.fees)}` : ""}`}
            />
            <StatCard
              label="Receita mensal recorrente"
              value={formatMoney(report.mrr)}
              hint={`${report.paying_clinics} ${report.paying_clinics === 1 ? "empresa pagante" : "empresas pagantes"} hoje`}
            />
            <StatCard
              label="A receber"
              value={formatMoney(report.open_amount)}
              hint={`${report.open_count} ${report.open_count === 1 ? "cobrança" : "cobranças"} em aberto`}
            />
            <StatCard
              label="Vencidas"
              value={formatMoney(report.overdue_amount)}
              hint={`${report.overdue_count} ${report.overdue_count === 1 ? "cobrança" : "cobranças"}`}
              tone={report.overdue_count > 0 ? "warning" : undefined}
            />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-200">
              <h3 className="mb-3 text-sm font-semibold text-gray-900">
                Recebido por mês
              </h3>
              {report.by_month.length === 0 ? (
                <p className="text-sm text-gray-500">Nada recebido no período.</p>
              ) : (
                <ul className="space-y-2">
                  {report.by_month.map((m) => (
                    <li
                      key={m.month}
                      className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 text-sm"
                    >
                      <span className="text-gray-500">{formatMonth(m.month)}</span>
                      <span className="h-2 rounded-full bg-gray-100">
                        <span
                          className="block h-2 rounded-full bg-[#0A84FF]"
                          style={{
                            width: `${maxMonth > 0 ? (Number(m.amount) / maxMonth) * 100 : 0}%`,
                          }}
                        />
                      </span>
                      <span className="font-medium text-gray-900">
                        {formatMoney(m.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-200">
              <h3 className="mb-3 text-sm font-semibold text-gray-900">
                Por forma de pagamento
              </h3>
              {report.by_method.length === 0 ? (
                <p className="text-sm text-gray-500">Nada recebido no período.</p>
              ) : (
                <ul className="divide-y divide-gray-100 text-sm">
                  {report.by_method.map((m) => (
                    <li key={m.method} className="flex justify-between py-1.5">
                      <span className="text-gray-700">
                        {PAYMENT_METHOD_LABELS[m.method] ?? m.method}
                        <span className="text-gray-400"> · {m.count}</span>
                      </span>
                      <span className="font-medium text-gray-900">
                        {formatMoney(m.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-100 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Data</th>
                  <th className="px-4 py-2 font-medium">Empresa</th>
                  <th className="px-4 py-2 font-medium">Forma</th>
                  <th className="px-4 py-2 font-medium">Origem</th>
                  <th className="px-4 py-2 text-right font-medium">Valor</th>
                  <th className="px-4 py-2 text-right font-medium">Líquido</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {report.payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-gray-500">
                      Nenhum pagamento no período.
                    </td>
                  </tr>
                ) : (
                  report.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap px-4 py-2 text-gray-700">
                        {formatIsoDate(p.paid_at)}
                      </td>
                      <td className="px-4 py-2 text-gray-900">{p.clinic_name}</td>
                      <td className="px-4 py-2 text-gray-700">
                        {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                      </td>
                      <td className="px-4 py-2 text-gray-500">
                        {p.automatic ? "Asaas" : "Manual"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-medium text-gray-900">
                        {formatMoney(p.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right text-gray-700">
                        {p.net_amount === null ? "–" : formatMoney(p.net_amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
};

const StatCard = ({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "warning";
}) => (
  <div
    className={`rounded-xl p-4 shadow-sm ring-1 ${tone === "warning" ? "bg-amber-50 ring-amber-200" : "bg-white ring-gray-200"}`}
  >
    <p className="text-xs font-medium text-gray-500">{label}</p>
    <p className="mt-1 text-xl font-semibold text-gray-900">{value}</p>
    <p className="mt-0.5 text-xs text-gray-500">{hint}</p>
  </div>
);

// --- Integração --------------------------------------------------------------

const WEBHOOK_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/asaas-webhook`;

const IntegrationSection = ({
  status,
  loading,
  error,
  onRefresh,
}: {
  status?: IntegrationStatus;
  loading: boolean;
  error: Error | null;
  onRefresh: () => void;
}) => {
  const events = useQuery({
    queryKey: ["platform-billing-webhook-events"],
    queryFn: async () => {
      const { data, error: rpcError } = await adminSupabase.rpc(
        "platform_billing_webhook_events",
        { p_limit: 20 },
      );
      if (rpcError) throw rpcError;
      return (data ?? []) as WebhookEvent[];
    },
  });

  return (
    <section className="space-y-4">
      <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-gray-200">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900">Conta do Asaas</h3>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onRefresh();
              events.refetch();
            }}
            aria-label="Atualizar"
            title="Atualizar"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
        {error ? (
          <p className="text-sm text-rose-700">{error.message}</p>
        ) : !status ? (
          <p className="text-sm text-gray-500">Consultando...</p>
        ) : (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <StatusItem
              ok={status.configured}
              label="Chave da API"
              value={status.configured ? "Configurada" : "Falta ASAAS_API_KEY"}
            />
            {status.configured && (
              <StatusItem
                ok={Boolean(status.connected)}
                label="Conexão"
                value={
                  status.connected
                    ? `${ENVIRONMENT_LABELS[status.environment ?? "sandbox"]} · saldo ${formatMoney(status.balance ?? 0)}`
                    : status.error || "O Asaas recusou a chave"
                }
              />
            )}
            {status.configured && status.connected && (
              <StatusItem
                ok={Boolean(status.fiscal_info_configured)}
                label="Dados fiscais no Asaas"
                value={
                  status.fiscal_info_configured
                    ? "Preenchidos"
                    : "Faltam (Notas fiscais > Configurações, no Asaas)"
                }
              />
            )}
            <StatusItem
              ok={status.webhook_configured}
              label="Token do webhook"
              value={
                status.webhook_configured
                  ? "Configurado"
                  : "Falta ASAAS_WEBHOOK_TOKEN"
              }
            />
          </dl>
        )}
      </div>

      <FiscalSettingsCard />

      <div className="space-y-3 rounded-xl bg-white p-4 text-sm shadow-sm ring-1 ring-gray-200">
        <h3 className="font-semibold text-gray-900">Como ligar</h3>
        <ol className="list-decimal space-y-2 pl-5 text-gray-700">
          <li>
            No Asaas, em Integrações, gere a chave da API. Nos segredos das
            functions do Supabase, salve como <code>ASAAS_API_KEY</code>. A
            chave do sandbox gera cobranças de teste; a de produção, cobranças
            de verdade.
          </li>
          <li>
            Invente um token longo e salve como{" "}
            <code>ASAAS_WEBHOOK_TOKEN</code> nos mesmos segredos.
          </li>
          <li>
            No Asaas, em Integrações &gt; Webhooks, crie um webhook com esta
            URL, o mesmo token e os eventos de cobrança e de nota fiscal:
            <div className="mt-2 flex gap-2">
              <input
                readOnly
                value={WEBHOOK_URL}
                onFocus={(e) => e.target.select()}
                className={fieldClassName}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => copyText(WEBHOOK_URL, "URL")}
              >
                Copiar
              </Button>
            </div>
          </li>
        </ol>
      </div>

      <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
        <h3 className="px-4 pt-4 text-sm font-semibold text-gray-900">
          Últimos avisos recebidos
        </h3>
        {events.isLoading ? (
          <p className="px-4 py-6 text-sm text-gray-500">Carregando...</p>
        ) : (events.data ?? []).length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500">
            Nenhum aviso do Asaas ainda.
          </p>
        ) : (
          <table className="mt-2 w-full text-left text-sm">
            <thead className="border-b border-gray-100 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2 font-medium">Recebido</th>
                <th className="px-4 py-2 font-medium">Evento</th>
                <th className="px-4 py-2 font-medium">Cobrança</th>
                <th className="px-4 py-2 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(events.data ?? []).map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-4 py-2 text-gray-700">
                    {formatDateTime(e.received_at)}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-700">
                    {e.event}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-500">
                    {e.provider_charge_id ?? "–"}
                  </td>
                  <td
                    className={`px-4 py-2 ${e.result?.startsWith("error") || !e.processed_at ? "text-rose-700" : "text-gray-700"}`}
                  >
                    {e.result ?? "Pendente"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};

const FISCAL_KEY = ["platform-billing-fiscal-settings"];

const FiscalSettingsCard = () => {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: FISCAL_KEY,
    queryFn: async () => {
      const { data, error } = await adminSupabase.rpc(
        "platform_billing_fiscal_settings",
      );
      if (error) throw error;
      return data as FiscalSettings;
    },
  });

  const [enabled, setEnabled] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [observations, setObservations] = useState("");
  const [iss, setIss] = useState("0");
  const [retainIss, setRetainIss] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const s = query.data;
    if (!s) return;
    setEnabled(s.enabled);
    setCode(s.municipal_service_code ?? "");
    setName(s.municipal_service_name ?? "");
    setDescription(s.service_description);
    setObservations(s.observations);
    setIss(String(s.iss ?? 0).replace(".", ","));
    setRetainIss(s.retain_iss);
  }, [query.data]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (code.trim() && !isServiceCode(code)) {
      toast.error("Código do serviço no formato 1.03.");
      return;
    }
    if (enabled && !code.trim()) {
      toast.error("Informe o código do serviço para ligar a emissão.");
      return;
    }
    const issValue = Number(iss.replace(",", "."));
    if (!Number.isFinite(issValue) || issValue < 0 || issValue > 100) {
      toast.error("Alíquota do ISS entre 0 e 100.");
      return;
    }
    setSaving(true);
    const { error } = await adminSupabase.rpc(
      "platform_billing_set_fiscal_settings",
      {
        p_enabled: enabled,
        p_municipal_service_code: code.trim(),
        p_municipal_service_name: name,
        p_service_description: description,
        p_observations: observations,
        p_iss: issValue,
        p_retain_iss: retainIss,
      },
    );
    setSaving(false);
    if (error) {
      toast.error(rpcErrorMessage(error, "Não foi possível salvar."));
      return;
    }
    toast.success(
      enabled
        ? "Salvo. A nota sai sozinha quando o pagamento cair."
        : "Salvo. Emissão automática desligada.",
    );
    queryClient.invalidateQueries({ queryKey: FISCAL_KEY });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-xl bg-white p-4 text-sm shadow-sm ring-1 ring-gray-200"
    >
      <div>
        <h3 className="font-semibold text-gray-900">Nota fiscal (NFS-e)</h3>
        <p className="text-xs text-gray-500">
          O Asaas emite pelo Portal Nacional e manda a nota por e-mail ao
          cliente. Custa R$ 0,49 por nota, descontado do saldo do Asaas.
        </p>
      </div>
      {query.isLoading ? (
        <p className="text-gray-500">Carregando...</p>
      ) : query.error ? (
        <p className="text-rose-700">
          {rpcErrorMessage(
            query.error as { message?: string },
            "Não foi possível carregar a configuração.",
          )}
        </p>
      ) : (
        <>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300"
            />
            <span className="font-medium text-gray-900">
              Emitir a nota sozinho quando o pagamento cair
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
            <label className="block">
              <span className={labelClassName}>Código do serviço</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="1.03"
                className={fieldClassName}
              />
            </label>
            <label className="block">
              <span className={labelClassName}>Nome do serviço (opcional)</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={250}
                placeholder="Como aparece na lista do Portal Nacional"
                className={fieldClassName}
              />
            </label>
          </div>
          <p className="text-xs text-gray-500">
            Confirme com o contador o código do Portal Nacional para licença de
            software (SaaS).
          </p>
          <label className="block">
            <span className={labelClassName}>Descrição do serviço na nota</span>
            <textarea
              spellCheck
              lang="pt-BR"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              maxLength={2000}
              required
              className={fieldClassName}
            />
            <span className="text-xs text-gray-500">
              A descrição da cobrança (empresa e período) entra logo abaixo.
            </span>
          </label>
          <label className="block">
            <span className={labelClassName}>Observações (opcional)</span>
            <textarea
              spellCheck
              lang="pt-BR"
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              rows={2}
              maxLength={2000}
              className={fieldClassName}
            />
          </label>
          <div className="flex flex-wrap items-end gap-4">
            <label className="block w-32">
              <span className={labelClassName}>ISS (%)</span>
              <input
                value={iss}
                onChange={(e) => setIss(e.target.value)}
                inputMode="decimal"
                className={fieldClassName}
              />
            </label>
            <label className="flex items-center gap-2 pb-2">
              <input
                type="checkbox"
                checked={retainIss}
                onChange={(e) => setRetainIss(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              <span className="text-gray-700">ISS retido pelo cliente</span>
            </label>
          </div>
          <p className="text-xs text-gray-500">
            MEI recolhe o ISS no DAS: em geral fica 0% e sem retenção. PIS,
            COFINS, CSLL, INSS e IR vão zerados.
          </p>
          <div className="flex justify-end">
            <Button type="submit" variant="secondary" size="sm" isLoading={saving}>
              Salvar
            </Button>
          </div>
        </>
      )}
    </form>
  );
};

const StatusItem = ({
  ok,
  label,
  value,
}: {
  ok: boolean;
  label: string;
  value: string;
}) => (
  <div className="flex items-start gap-2">
    {ok ? (
      <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-600" />
    ) : (
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
    )}
    <div>
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="text-gray-900">{value}</dd>
    </div>
  </div>
);
