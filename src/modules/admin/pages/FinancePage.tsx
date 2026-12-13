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
import { useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { CloseButton } from "../../../components/ui/CloseButton";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import {
  PAYMENT_METHOD_LABELS,
  type BillingCycle,
  type PaymentMethod,
} from "../../../constants/plans";
import { formatIsoDateBr } from "../../../lib/billingNotice";
import {
  documentIsValid,
  formatCompanyPhone,
  formatDocument,
} from "../../../lib/companyProfile";
import { maskMoneyInput, moneyInput, parseMoney } from "../../../lib/money";
import { adminSupabase } from "../lib/adminSupabaseClient";
import {
  BILLING_TYPE_LABELS,
  BILLING_TYPES,
  CHARGE_KIND_LABELS,
  CHARGE_STATUS_BADGE,
  CHARGE_STATUS_LABELS,
  CYCLE_LABELS,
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
  paymentKindLabel,
  paymentsCsv,
  suggestedDueDate,
  type BillingCharge,
  type AutoChargePending,
  type BillingChargesResult,
  type BillingCustomerDefaults,
  type BillingPayment,
  type BillingSettings,
  type BillingReport,
  type BillingType,
  type ChargeKind,
  type ChargeStatus,
  type FiscalSettings,
  type IntegrationStatus,
  type WebhookEvent,
} from "../lib/billing";
import {
  addPeriodsIso,
  formatMoney,
  todayIso,
  type PlatformSubscriptions,
} from "../lib/subscriptions";

type Section = "charges" | "payments" | "reports" | "settings";

const SECTIONS: { id: Section; label: string }[] = [
  { id: "charges", label: "Cobranças" },
  { id: "payments", label: "Pagamentos" },
  { id: "reports", label: "Relatórios" },
  { id: "settings", label: "Configurações" },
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
  // ?tab=payments (link de Assinantes) abre direto na aba
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab");
  const section: Section = SECTIONS.some((item) => item.id === tab)
    ? (tab as Section)
    : "charges";
  const setSection = (next: Section) =>
    setSearchParams(next === "charges" ? {} : { tab: next }, { replace: true });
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
            Mensalidades e implantação pelo Asaas (boleto, Pix e cartão), baixa
            e vencimento automáticos, pagamentos e relatórios.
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
      {section === "payments" && <PaymentsSection />}
      {section === "reports" && <ReportsSection />}
      {section === "settings" && (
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
          A chave do Asaas ainda não está nas functions. Veja a aba
          Configurações.
        </p>
      )}

      <AutoChargeNotice />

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
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
            {paymentKindLabel(charge.kind, charge.billing_cycle)}
          </span>
          {charge.automatic && (
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">
              automática
            </span>
          )}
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
            Estornada: o pagamento continua lançado. Exclua na aba Pagamentos
            se não deve valer.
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

// Valor já preenchido: o que vale para a empresa no ciclo, ou a implantação
const defaultAmount = (
  d: BillingCustomerDefaults,
  kind: ChargeKind,
  cycle: BillingCycle,
) =>
  kind === "implementation"
    ? d.implementation_fee
    : cycle === "annual"
      ? d.price_annual
      : d.price_monthly;

// Tipo (mensalidade ou implantação) e, na mensalidade, mensal ou anual
const KindCycleFields = ({
  kind,
  cycle,
  defaults,
  onChange,
}: {
  kind: ChargeKind;
  cycle: BillingCycle;
  defaults: BillingCustomerDefaults | null;
  onChange: (kind: ChargeKind, cycle: BillingCycle) => void;
}) => {
  const missing =
    defaults && defaultAmount(defaults, kind, cycle) === null
      ? kind === "implementation"
        ? "Sem valor de implantação definido: preencha em Configurações ou digite abaixo."
        : `Sem preço ${cycle === "annual" ? "anual" : "mensal"} para o plano ${defaults.plan_name ?? ""}: preencha em Configurações ou digite abaixo.`
      : null;

  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={labelClassName}>Tipo</span>
          <select
            value={kind}
            onChange={(e) => onChange(e.target.value as ChargeKind, cycle)}
            className={fieldClassName}
          >
            {CHARGE_KINDS.map((value) => (
              <option key={value} value={value}>
                {CHARGE_KIND_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        {kind === "subscription" && (
          <label className="block">
            <span className={labelClassName}>Plano</span>
            <select
              value={cycle}
              onChange={(e) => onChange(kind, e.target.value as BillingCycle)}
              className={fieldClassName}
            >
              {CYCLES.map((value) => (
                <option key={value} value={value}>
                  {CYCLE_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {missing && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {missing}
        </p>
      )}
    </div>
  );
};

const CHARGE_KINDS: ChargeKind[] = ["subscription", "implementation"];
const CYCLES: BillingCycle[] = ["monthly", "annual"];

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
  const [kind, setKind] = useState<ChargeKind>("subscription");
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState(today);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  // Tipo ou ciclo mudou: valor, vencimento e descrição acompanham
  function applyChoice(
    d: BillingCustomerDefaults,
    nextKind: ChargeKind,
    nextCycle: BillingCycle,
  ) {
    setKind(nextKind);
    setCycle(nextCycle);
    setAmount(moneyInput(defaultAmount(d, nextKind, nextCycle)));
    const due =
      nextKind === "implementation"
        ? suggestedDueDate(today, null)
        : suggestedDueDate(today, d.current_period_end);
    setDueDate(due);
    setDescription(
      chargeDescription(
        d.clinic_name,
        nextKind,
        nextCycle,
        d.current_period_end ?? due,
      ),
    );
  }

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
        applyChoice(d, "subscription", d.billing_cycle ?? "monthly");
      });
    return () => {
      active = false;
    };
    // applyChoice só usa "today", que já está aqui
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clinicId, today]);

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
          kind,
          billing_cycle: kind === "subscription" ? cycle : null,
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
      kind,
      billing_cycle: kind === "subscription" ? cycle : null,
      billing_type: billingType,
      status: "pending",
    } as BillingCharge);
  }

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

            <KindCycleFields
              kind={kind}
              cycle={cycle}
              defaults={defaults}
              onChange={(nextKind, nextCycle) =>
                applyChoice(defaults, nextKind, nextCycle)
              }
            />

            <div className="grid gap-3 sm:grid-cols-3">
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
                <span className={labelClassName}>Valor (R$)</span>
                <input
                  value={amount}
                  onChange={(e) => setAmount(maskMoneyInput(e.target.value))}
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
              {kind === "implementation"
                ? "Quando o pagamento cair, ele entra como implantação e não mexe no vencimento."
                : `Quando o pagamento cair, o vencimento avança 1 ${cycle === "annual" ? "ano" : "mês"} a partir do vencimento atual e a empresa continua liberada.`}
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

// --- Pagamentos --------------------------------------------------------------

type KindFilter = "all" | ChargeKind;

const PAYMENTS_KEY = "platform-billing-payments";

const PaymentsSection = () => {
  const today = todayIso();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [preset, setPreset] = useState<Preset>("this_month");
  const [range, setRange] = useState(() => monthRange(today));
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [search, setSearch] = useState("");
  const [registering, setRegistering] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  function choosePreset(next: Preset) {
    setPreset(next);
    if (next !== "custom") setRange(presetRange(next, today));
  }

  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const query = useQuery({
    queryKey: [PAYMENTS_KEY, range.from, range.to],
    queryFn: async () => {
      const { data, error } = await adminSupabase.rpc(
        "platform_billing_payments",
        { p_from: range.from, p_to: range.to },
      );
      if (error) throw error;
      return (data ?? []) as BillingPayment[];
    },
    enabled: validRange,
  });

  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return (query.data ?? []).filter(
      (p) =>
        (kindFilter === "all" || p.kind === kindFilter) &&
        (!term || p.clinic_name.toLocaleLowerCase("pt-BR").includes(term)),
    );
  }, [query.data, kindFilter, search]);
  const total = visible.reduce((sum, p) => sum + Number(p.amount), 0);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [PAYMENTS_KEY] });
    queryClient.invalidateQueries({ queryKey: ["platform-billing-report"] });
    queryClient.invalidateQueries({ queryKey: ["platform-subscriptions"] });
  };

  async function handleDelete(payment: BillingPayment) {
    const ok = await confirm({
      title: "Excluir pagamento?",
      description:
        payment.kind === "subscription"
          ? `${payment.clinic_name}, ${formatMoney(payment.amount)} pago em ${formatIsoDate(payment.paid_at)}. Se for o pagamento mais recente, o vencimento volta para ${formatIsoDate(payment.period_start)}.`
          : `${payment.clinic_name}, implantação de ${formatMoney(payment.amount)} paga em ${formatIsoDate(payment.paid_at)}.`,
      confirmLabel: "Excluir",
      cancelLabel: "Voltar",
      tone: "danger",
    });
    if (!ok) return;
    setDeletingId(payment.id);
    const { error } = await adminSupabase.rpc("platform_delete_payment", {
      p_payment_id: payment.id,
    });
    setDeletingId(null);
    if (error) {
      toast.error(rpcErrorMessage(error, "Não foi possível excluir."));
      return;
    }
    toast.success("Pagamento excluído.");
    refresh();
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
        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as KindFilter)}
          className={`${fieldClassName} w-auto`}
          aria-label="Tipo"
        >
          <option value="all">Todos os tipos</option>
          <option value="subscription">Mensalidades</option>
          <option value="implementation">Implantação</option>
        </select>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar empresa"
          className={`${fieldClassName} min-w-0 flex-1 sm:max-w-xs`}
        />
        <div className="ml-auto">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setRegistering(true)}
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-4 w-4" />
              Registrar pagamento
            </span>
          </Button>
        </div>
      </div>

      <p className="text-xs text-gray-500">
        Pagamentos pelo Asaas entram sozinhos. Registre aqui só o que foi pago
        por fora (Pix direto, transferência, dinheiro ou acerto combinado).
      </p>

      <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
        {query.isLoading ? (
          <p className="px-4 py-8 text-center text-sm text-gray-500">
            Carregando pagamentos...
          </p>
        ) : query.error ? (
          <p className="px-4 py-8 text-center text-sm text-rose-700">
            {rpcErrorMessage(
              query.error as { message?: string },
              "Não foi possível carregar os pagamentos.",
            )}
          </p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-100 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2 font-medium">Data</th>
                <th className="px-4 py-2 font-medium">Empresa</th>
                <th className="px-4 py-2 font-medium">Tipo</th>
                <th className="px-4 py-2 font-medium">Período pago</th>
                <th className="px-4 py-2 font-medium">Forma</th>
                <th className="px-4 py-2 font-medium">Origem</th>
                <th className="px-4 py-2 text-right font-medium">Valor</th>
                <th className="px-2 py-2" aria-label="Ações" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-gray-500">
                    Nenhum pagamento no período.
                  </td>
                </tr>
              ) : (
                visible.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-4 py-2 text-gray-700">
                      {formatIsoDate(p.paid_at)}
                    </td>
                    <td className="px-4 py-2 text-gray-900">
                      {p.clinic_name}
                      {p.notes && (
                        <span className="block text-xs text-gray-500">
                          {p.notes}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-gray-700">
                      {paymentKindLabel(p.kind, p.billing_cycle)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-gray-700">
                      {p.period_start && p.period_end
                        ? `${formatIsoDate(p.period_start)} a ${formatIsoDate(p.period_end)}`
                        : "–"}
                    </td>
                    <td className="px-4 py-2 text-gray-700">
                      {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                    </td>
                    <td className="px-4 py-2 text-gray-500">
                      {p.automatic ? "Asaas" : "Manual"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right font-medium text-gray-900">
                      {formatMoney(p.amount)}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <IconButton
                        label="Excluir pagamento"
                        onClick={() => handleDelete(p)}
                        disabled={deletingId === p.id}
                      >
                        <XCircle className="h-4 w-4 text-rose-600" />
                      </IconButton>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {visible.length > 0 && (
              <tfoot className="border-t border-gray-100 text-sm">
                <tr>
                  <td colSpan={6} className="px-4 py-2 text-gray-500">
                    {visible.length}{" "}
                    {visible.length === 1 ? "pagamento" : "pagamentos"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-semibold text-gray-900">
                    {formatMoney(total)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        )}
      </div>

      {registering && (
        <RegisterPaymentModal
          today={today}
          onClose={() => setRegistering(false)}
          onSaved={() => {
            setRegistering(false);
            refresh();
          }}
        />
      )}
    </section>
  );
};

const PAYMENT_METHODS = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];

const RegisterPaymentModal = ({
  today,
  onClose,
  onSaved,
}: {
  today: string;
  onClose: () => void;
  onSaved: () => void;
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
  const [kind, setKind] = useState<ChargeKind>("subscription");
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [paidAt, setPaidAt] = useState(today);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("pix");
  const [periodStart, setPeriodStart] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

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
        const nextCycle = d.billing_cycle ?? "monthly";
        setDefaults(d);
        setKind("subscription");
        setCycle(nextCycle);
        setAmount(moneyInput(defaultAmount(d, "subscription", nextCycle)));
        // Conta do vencimento atual (pagou atrasado não ganha dias)
        setPeriodStart(d.current_period_end ?? today);
      });
    return () => {
      active = false;
    };
  }, [clinicId, today]);

  function changeChoice(nextKind: ChargeKind, nextCycle: BillingCycle) {
    setKind(nextKind);
    setCycle(nextCycle);
    if (defaults) setAmount(moneyInput(defaultAmount(defaults, nextKind, nextCycle)));
  }

  const periodEnd =
    kind === "subscription" && periodStart
      ? addPeriodsIso(periodStart, cycle, 1)
      : null;
  const stillOverdue = periodEnd !== null && periodEnd < today;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!clinicId) {
      toast.error("Escolha a empresa.");
      return;
    }
    const value = parseMoney(amount);
    if (value === null || !(value >= 0)) {
      toast.error("Informe o valor pago.");
      return;
    }
    if (!paidAt || (kind === "subscription" && !periodStart)) {
      toast.error("Informe as datas.");
      return;
    }

    setSaving(true);
    const { error } = await adminSupabase.rpc("platform_register_payment", {
      p_clinic_id: clinicId,
      p_paid_at: paidAt,
      p_amount: value,
      p_method: method,
      p_periods: 1,
      p_notes: notes,
      p_period_start: kind === "subscription" ? periodStart : null,
      p_kind: kind,
      p_billing_cycle: kind === "subscription" ? cycle : null,
    });
    setSaving(false);
    if (error) {
      toast.error(
        rpcErrorMessage(error, "Não foi possível registrar o pagamento."),
      );
      return;
    }
    toast.success(
      kind === "subscription"
        ? `Pagamento registrado. ${defaults?.clinic_name ?? "A empresa"} vence agora em ${formatIsoDate(periodEnd)}.`
        : "Implantação registrada.",
    );
    onSaved();
  }

  return (
    <Modal
      title="Registrar pagamento"
      subtitle="Para o que foi pago por fora do Asaas."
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
            <KindCycleFields
              kind={kind}
              cycle={cycle}
              defaults={defaults}
              onChange={changeChoice}
            />

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className={labelClassName}>Data do pagamento</span>
                <input
                  type="date"
                  value={paidAt}
                  max={today}
                  onChange={(e) => setPaidAt(e.target.value)}
                  className={fieldClassName}
                  required
                />
              </label>
              <label className="block">
                <span className={labelClassName}>Valor (R$)</span>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(maskMoneyInput(e.target.value))}
                  placeholder="0,00"
                  className={fieldClassName}
                  required
                />
              </label>
              <label className="block">
                <span className={labelClassName}>Forma</span>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className={fieldClassName}
                >
                  {PAYMENT_METHODS.map((value) => (
                    <option key={value} value={value}>
                      {PAYMENT_METHOD_LABELS[value]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {kind === "subscription" && periodEnd && (
              <div
                className={[
                  "rounded-lg border px-3 py-2 text-sm",
                  stillOverdue
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800",
                ].join(" ")}
              >
                Paga de {formatIsoDate(periodStart)} a {formatIsoDate(periodEnd)}.
                Novo vencimento: <strong>{formatIsoDate(periodEnd)}</strong>, e a
                empresa continua liberada.
                {stillOverdue && " Ainda fica vencida depois deste pagamento."}
                {cycle === "annual" && defaults.billing_cycle !== "annual" &&
                  " A assinatura passa a ser anual."}
              </div>
            )}

            {kind === "subscription" && (
              <details className="text-sm">
                <summary className="cursor-pointer text-gray-600">
                  Contar o período de outra data
                </summary>
                <label className="mt-2 block">
                  <span className={labelClassName}>Período pago a partir de</span>
                  <input
                    type="date"
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    className={fieldClassName}
                  />
                  <span className="mt-1 block text-xs text-gray-500">
                    O normal é o vencimento atual, mesmo que tenha pago
                    atrasado. Mude só em acerto combinado (ex.: empresa que
                    ficou meses parada e recomeça hoje).
                  </span>
                </label>
              </details>
            )}

            <label className="block">
              <span className={labelClassName}>Observação</span>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={500}
                placeholder="Ex.: nº do comprovante, acerto combinado"
                className={fieldClassName}
              />
            </label>

            {kind === "subscription" && (
              <p className="text-xs text-gray-500">
                Se já havia cobrança do Asaas em aberto para este vencimento,
                cancele-a na aba Cobranças para o cliente não pagar duas vezes.
              </p>
            )}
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
            Registrar
          </Button>
        </div>
      </form>
    </Modal>
  );
};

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
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Recebido no período"
              value={formatMoney(report.received)}
              hint={`${report.received_count} ${report.received_count === 1 ? "pagamento" : "pagamentos"}${Number(report.fees) > 0 ? ` · taxas ${formatMoney(report.fees)}` : ""}`}
            />
            <StatCard
              label="Mensalidades"
              value={formatMoney(report.received_subscription)}
              hint="Recorrente (mensal e anual)"
            />
            <StatCard
              label="Implantação"
              value={formatMoney(report.received_implementation)}
              hint="Pago uma vez"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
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
                      <span
                        className="text-right font-medium text-gray-900"
                        title={`Mensalidades ${formatMoney(m.subscription)} · implantação ${formatMoney(m.implementation)}`}
                      >
                        {formatMoney(m.amount)}
                        {Number(m.implementation) > 0 && (
                          <span className="block text-xs font-normal text-gray-500">
                            implantação {formatMoney(m.implementation)}
                          </span>
                        )}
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

          <p className="text-xs text-gray-500">
            A lista de cada pagamento fica na aba Pagamentos. O CSV acima
            exporta os pagamentos do período.
          </p>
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
      <BillingSettingsCard />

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

const BILLING_SETTINGS_KEY = ["platform-billing-settings"];
const AUTO_PENDING_KEY = ["platform-billing-auto-pending"];

type PlanPriceInput = {
  code: string;
  name: string;
  monthly: string;
  annual: string;
};

// Preços dos planos, implantação e cobrança automática
const BillingSettingsCard = () => {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: BILLING_SETTINGS_KEY,
    queryFn: async () => {
      const { data, error } = await adminSupabase.rpc("platform_billing_settings");
      if (error) throw error;
      return data as BillingSettings;
    },
  });

  const [autoEnabled, setAutoEnabled] = useState(false);
  const [daysBefore, setDaysBefore] = useState("7");
  const [implementationFee, setImplementationFee] = useState("");
  const [plans, setPlans] = useState<PlanPriceInput[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const s = query.data;
    if (!s) return;
    setAutoEnabled(s.auto_charge_enabled);
    setDaysBefore(String(s.auto_charge_days_before));
    setImplementationFee(moneyInput(s.implementation_fee));
    setPlans(
      s.plans.map((p) => ({
        code: p.code,
        name: p.name,
        monthly: moneyInput(p.price_monthly),
        annual: moneyInput(p.price_annual),
      })),
    );
  }, [query.data]);

  function setPlanPrice(code: string, field: "monthly" | "annual", value: string) {
    setPlans((current) =>
      current.map((p) => (p.code === code ? { ...p, [field]: value } : p)),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const days = Number(daysBefore);
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      toast.error("A antecedência deve ficar entre 1 e 30 dias.");
      return;
    }
    const fee = implementationFee.trim() ? parseMoney(implementationFee) : null;
    if (implementationFee.trim() && (fee === null || fee < 0)) {
      toast.error("Valor da implantação inválido.");
      return;
    }
    const parsedPlans = [];
    for (const p of plans) {
      const monthly = p.monthly.trim() ? parseMoney(p.monthly) : null;
      const annual = p.annual.trim() ? parseMoney(p.annual) : null;
      if ((p.monthly.trim() && monthly === null) || (p.annual.trim() && annual === null)) {
        toast.error(`Preço inválido no plano ${p.name}.`);
        return;
      }
      parsedPlans.push({ code: p.code, price_monthly: monthly, price_annual: annual });
    }

    setSaving(true);
    const { error } = await adminSupabase.rpc("platform_billing_set_settings", {
      p_auto_charge_enabled: autoEnabled,
      p_auto_charge_days_before: days,
      p_implementation_fee: fee,
      p_plans: parsedPlans,
    });
    setSaving(false);
    if (error) {
      toast.error(rpcErrorMessage(error, "Não foi possível salvar."));
      return;
    }
    toast.success(
      autoEnabled
        ? `Salvo. As mensalidades saem sozinhas ${days} ${days === 1 ? "dia" : "dias"} antes do vencimento.`
        : "Salvo. Cobrança automática desligada.",
    );
    queryClient.invalidateQueries({ queryKey: BILLING_SETTINGS_KEY });
    queryClient.invalidateQueries({ queryKey: AUTO_PENDING_KEY });
    queryClient.invalidateQueries({ queryKey: ["platform-billing-report"] });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-xl bg-white p-4 text-sm shadow-sm ring-1 ring-gray-200"
    >
      <div>
        <h3 className="font-semibold text-gray-900">Preços e cobrança automática</h3>
        <p className="text-xs text-gray-500">
          Os valores já vêm preenchidos nas cobranças e nos pagamentos. Valor
          combinado com uma empresa fica na assinatura dela (Assinantes &gt;
          Editar) e vale no lugar do preço do plano.
        </p>
      </div>

      {query.isLoading ? (
        <p className="text-gray-500">Carregando...</p>
      ) : query.error ? (
        <p className="text-rose-700">
          {rpcErrorMessage(
            query.error as { message?: string },
            "Não foi possível carregar as configurações.",
          )}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="py-1 pr-3 font-medium">Plano</th>
                  <th className="py-1 pr-3 font-medium">Mensal (R$)</th>
                  <th className="py-1 font-medium">Anual (R$)</th>
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.code}>
                    <td className="py-1 pr-3 font-medium text-gray-900">{p.name}</td>
                    <td className="py-1 pr-3">
                      <input
                        value={p.monthly}
                        onChange={(e) => setPlanPrice(p.code, "monthly", maskMoneyInput(e.target.value))}
                        inputMode="decimal"
                        placeholder="0,00"
                        aria-label={`Preço mensal do ${p.name}`}
                        className={fieldClassName}
                      />
                    </td>
                    <td className="py-1">
                      <input
                        value={p.annual}
                        onChange={(e) => setPlanPrice(p.code, "annual", maskMoneyInput(e.target.value))}
                        inputMode="decimal"
                        placeholder="0,00"
                        aria-label={`Preço anual do ${p.name}`}
                        className={fieldClassName}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="block sm:w-48">
            <span className={labelClassName}>Implantação (R$)</span>
            <input
              value={implementationFee}
              onChange={(e) => setImplementationFee(maskMoneyInput(e.target.value))}
              inputMode="decimal"
              placeholder="0,00"
              className={fieldClassName}
            />
            <span className="text-xs text-gray-500">
              Valor padrão; dá para mudar em cada cobrança.
            </span>
          </label>

          <div className="space-y-2 rounded-lg border border-gray-200 p-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => setAutoEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              <span className="font-medium text-gray-900">
                Gerar as mensalidades sozinho
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-2 text-gray-700">
              <span>Gerar</span>
              <input
                type="number"
                min={1}
                max={30}
                value={daysBefore}
                onChange={(e) => setDaysBefore(e.target.value)}
                aria-label="Dias antes do vencimento"
                className={`${fieldClassName} w-20`}
              />
              <span>dias antes do vencimento.</span>
            </div>
            <p className="text-xs text-gray-500">
              Todo dia às 9h o sistema gera a cobrança de quem vai vencer, com
              o vencimento da assinatura e o link em que o cliente escolhe
              boleto, Pix ou cartão. O Asaas avisa por e-mail; quando pagar, o
              vencimento avança e a nota sai sozinha. Ficam de fora empresas em
              teste, canceladas ou suspensas manualmente.
            </p>
          </div>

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

// Cobranças: quem a cobrança automática não consegue cobrar
const AutoChargeNotice = () => {
  const query = useQuery({
    queryKey: AUTO_PENDING_KEY,
    queryFn: async () => {
      const { data, error } = await adminSupabase.rpc("platform_billing_auto_pending");
      if (error) throw error;
      return data as AutoChargePending;
    },
    staleTime: 60_000,
  });
  const data = query.data;
  if (!data) return null;

  if (!data.enabled) {
    return (
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
        A cobrança automática está desligada. Ligue em Configurações para as
        mensalidades saírem sozinhas.
      </p>
    );
  }
  if (data.missing.length === 0) {
    return (
      <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        Cobrança automática ligada: as mensalidades saem sozinhas{" "}
        {data.days_before} {data.days_before === 1 ? "dia" : "dias"} antes do
        vencimento.
      </p>
    );
  }
  return (
    <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
      <p className="font-medium">
        {data.missing.length === 1
          ? "1 empresa vai vencer e não pode ser cobrada sozinha:"
          : `${data.missing.length} empresas vão vencer e não podem ser cobradas sozinhas:`}
      </p>
      <ul className="mt-1 list-disc pl-5">
        {data.missing.map((item) => (
          <li key={item.clinic_id}>
            {item.clinic_name} (vence {formatIsoDate(item.period_start)}):{" "}
            {item.missing === "document"
              ? "falta CPF ou CNPJ válido em Dados da empresa"
              : "falta o preço do plano em Configurações"}
          </li>
        ))}
      </ul>
    </div>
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
