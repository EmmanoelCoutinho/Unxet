import type { BillingCycle, PaymentMethod } from "../../../constants/plans";
import { PAYMENT_METHOD_LABELS } from "../../../constants/plans";
import { formatIsoDateBr } from "../../../lib/billingNotice";
import { escapeCsvCell } from "../../reports/csv";
import { addPeriodsIso } from "./subscriptions";

// Aba Financeiro do painel: cobranças do Asaas e relatório

export type ChargeStatus = "pending" | "paid" | "overdue" | "canceled" | "refunded";
export type BillingType = "UNDEFINED" | "BOLETO" | "PIX" | "CREDIT_CARD";
export type AsaasEnvironment = "sandbox" | "production";
// Implantação paga uma vez; mensalidade (mensal ou anual) avança o vencimento
export type ChargeKind = "subscription" | "implementation";

export const CHARGE_KIND_LABELS: Record<ChargeKind, string> = {
  subscription: "Mensalidade",
  implementation: "Implantação",
};

export const CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: "Mensal",
  annual: "Anual",
};

// "Implantação", "Mensalidade" ou "Anuidade"
export const paymentKindLabel = (
  kind: ChargeKind,
  cycle: BillingCycle | null,
) =>
  kind === "implementation"
    ? "Implantação"
    : cycle === "annual"
      ? "Anuidade"
      : "Mensalidade";

export type BillingCharge = {
  id: string;
  clinic_id: string;
  clinic_name: string;
  environment: AsaasEnvironment;
  provider_charge_id: string;
  kind: ChargeKind;
  billing_cycle: BillingCycle | null;
  automatic: boolean;
  billing_type: BillingType;
  amount: number;
  net_amount: number | null;
  due_date: string;
  description: string | null;
  periods: number;
  status: ChargeStatus;
  provider_status: string | null;
  invoice_url: string | null;
  bank_slip_url: string | null;
  paid_at: string | null;
  payment_method: PaymentMethod | null;
  created_at: string;
  canceled_at: string | null;
  fiscal_invoice: FiscalInvoice | null;
};

export type FiscalInvoiceStatus =
  | "requesting"
  | "scheduled"
  | "synchronized"
  | "authorized"
  | "error"
  | "processing_cancellation"
  | "canceled"
  | "cancellation_denied";

export type FiscalInvoice = {
  id: string;
  status: FiscalInvoiceStatus;
  status_description: string | null;
  number: string | null;
  pdf_url: string | null;
  xml_url: string | null;
  updated_at: string;
};

export type FiscalSettings = {
  enabled: boolean;
  municipal_service_code: string | null;
  municipal_service_name: string | null;
  service_description: string;
  observations: string;
  iss: number;
  retain_iss: boolean;
  updated_at: string;
};

export const FISCAL_INVOICE_LABELS: Record<FiscalInvoiceStatus, string> = {
  requesting: "Nota sendo pedida",
  scheduled: "Nota agendada",
  synchronized: "Nota na prefeitura",
  authorized: "Nota emitida",
  error: "Erro na nota",
  processing_cancellation: "Cancelando nota",
  canceled: "Nota cancelada",
  cancellation_denied: "Cancelamento negado",
};

export const FISCAL_INVOICE_BADGE: Record<FiscalInvoiceStatus, string> = {
  requesting: "bg-slate-100 text-slate-600",
  scheduled: "bg-slate-100 text-slate-600",
  synchronized: "bg-sky-50 text-sky-700",
  authorized: "bg-emerald-50 text-emerald-700",
  error: "bg-rose-100 text-rose-800",
  processing_cancellation: "bg-amber-50 text-amber-800",
  canceled: "bg-slate-100 text-slate-500",
  cancellation_denied: "bg-amber-50 text-amber-800",
};

// Cobrança paga pode pedir nota se ainda não tem, ou se a anterior deu erro
// ou foi cancelada
export const canRequestInvoice = (charge: BillingCharge) =>
  charge.status === "paid" &&
  (!charge.fiscal_invoice ||
    ["error", "canceled"].includes(charge.fiscal_invoice.status));

export const canCancelInvoice = (charge: BillingCharge) =>
  Boolean(charge.fiscal_invoice) &&
  ["scheduled", "synchronized", "authorized", "cancellation_denied"].includes(
    charge.fiscal_invoice!.status,
  );

// Código do serviço no Portal Nacional: "1.03", "1.05"...
export const isServiceCode = (value: string) =>
  /^[0-9]{1,2}\.[0-9]{2}$/.test(value.trim());

export type BillingChargesResult = { today: string; charges: BillingCharge[] };

export type BillingCustomerDefaults = {
  clinic_id: string;
  clinic_name: string;
  name: string;
  document: string | null;
  email: string | null;
  phone: string | null;
  plan_name: string | null;
  price: number | null;
  // Preço que vale para a empresa em cada ciclo (combinado ou do plano)
  price_monthly: number | null;
  price_annual: number | null;
  implementation_fee: number | null;
  billing_cycle: BillingCycle | null;
  current_period_end: string | null;
};

export type ReportPayment = {
  id: string;
  clinic_id: string;
  clinic_name: string;
  kind: ChargeKind;
  paid_at: string;
  amount: number;
  net_amount: number | null;
  method: PaymentMethod;
  billing_cycle: BillingCycle | null;
  periods: number | null;
  // Implantação não cobre período
  period_start: string | null;
  period_end: string | null;
  automatic: boolean;
};

// Aba Pagamentos
export type BillingPayment = ReportPayment & {
  notes: string | null;
  created_at: string;
};

export type BillingPlanPrice = {
  code: string;
  name: string;
  price_monthly: number | null;
  price_annual: number | null;
};

export type BillingSettings = {
  auto_charge_enabled: boolean;
  auto_charge_days_before: number;
  implementation_fee: number | null;
  updated_at: string;
  plans: BillingPlanPrice[];
};

export type AutoChargePending = {
  enabled: boolean;
  days_before: number;
  missing: {
    clinic_id: string;
    clinic_name: string;
    period_start: string;
    missing: "document" | "price";
  }[];
};

export type BillingReport = {
  from: string;
  to: string;
  today: string;
  received: number;
  received_count: number;
  received_subscription: number;
  received_implementation: number;
  fees: number;
  open_amount: number;
  open_count: number;
  overdue_amount: number;
  overdue_count: number;
  mrr: number;
  paying_clinics: number;
  by_month: {
    month: string;
    amount: number;
    count: number;
    subscription: number;
    implementation: number;
  }[];
  by_method: { method: PaymentMethod; amount: number; count: number }[];
  payments: ReportPayment[];
};

export type IntegrationStatus = {
  configured: boolean;
  webhook_configured: boolean;
  environment?: AsaasEnvironment;
  connected?: boolean;
  balance?: number | null;
  error?: string | null;
  // Conta do Asaas com os dados fiscais preenchidos (precisa para emitir nota)
  fiscal_info_configured?: boolean;
};

export type WebhookEvent = {
  id: string;
  event: string;
  provider_charge_id: string | null;
  received_at: string;
  processed_at: string | null;
  result: string | null;
};

export const CHARGE_STATUS_LABELS: Record<ChargeStatus, string> = {
  pending: "Em aberto",
  paid: "Paga",
  overdue: "Vencida",
  canceled: "Cancelada",
  refunded: "Estornada",
};

export const CHARGE_STATUS_BADGE: Record<ChargeStatus, string> = {
  pending: "bg-sky-50 text-sky-700",
  paid: "bg-emerald-50 text-emerald-700",
  overdue: "bg-amber-50 text-amber-800",
  canceled: "bg-slate-100 text-slate-500",
  refunded: "bg-rose-100 text-rose-800",
};

export const BILLING_TYPE_LABELS: Record<BillingType, string> = {
  UNDEFINED: "Cliente escolhe",
  BOLETO: "Boleto",
  PIX: "Pix",
  CREDIT_CARD: "Cartão de crédito",
};

export const BILLING_TYPES = Object.keys(BILLING_TYPE_LABELS) as BillingType[];

export const ENVIRONMENT_LABELS: Record<AsaasEnvironment, string> = {
  sandbox: "Sandbox (teste)",
  production: "Produção",
};

// O Asaas não gera cobrança abaixo disso
export const MIN_CHARGE_AMOUNT = 5;

const addDaysIso = (iso: string, days: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
};

// Vencimento sugerido: o da assinatura, se ainda não passou; senão daqui a 3
// dias (tempo de o boleto compensar)
export const suggestedDueDate = (
  today: string,
  currentPeriodEnd: string | null,
) =>
  currentPeriodEnd && currentPeriodEnd >= today
    ? currentPeriodEnd
    : addDaysIso(today, 3);

// Texto que aparece na fatura do cliente (o mesmo da cobrança automática)
export const chargeDescription = (
  clinicName: string,
  kind: ChargeKind,
  cycle: BillingCycle,
  periodStart: string | null,
) => {
  if (kind === "implementation") return `Unxet - implantação - ${clinicName}`;
  const label = cycle === "annual" ? "anuidade" : "mensalidade";
  const range = periodStart
    ? ` - ${formatIsoDateBr(periodStart)} a ${formatIsoDateBr(addPeriodsIso(periodStart, cycle, 1))}`
    : "";
  return `Unxet - ${label} - ${clinicName}${range}`;
};

// Primeiro e último dia do mês, andando "offset" meses a partir de hoje
export const monthRange = (today: string, offset = 0) => {
  const [y, m] = today.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + offset, 1));
  const last = new Date(Date.UTC(y, m + offset, 0));
  return {
    from: first.toISOString().slice(0, 10),
    to: last.toISOString().slice(0, 10),
  };
};

const MONTHS = [
  "jan", "fev", "mar", "abr", "mai", "jun",
  "jul", "ago", "set", "out", "nov", "dez",
];

// "2026-12" -> "dez/2026"
export const formatMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]}/${y}`;
};

const decimal = (value: number | null | undefined) =>
  value === null || value === undefined
    ? ""
    : Number(value).toFixed(2).replace(".", ",");

// Planilha dos pagamentos do período (Excel em pt-BR: ponto e vírgula)
export const paymentsCsv = (payments: ReportPayment[]) => {
  const header = [
    "Data do pagamento",
    "Empresa",
    "Tipo",
    "Valor",
    "Valor líquido",
    "Taxa",
    "Forma",
    "Origem",
    "Período pago",
  ];
  const rows = payments.map((p) => [
    formatIsoDateBr(p.paid_at),
    p.clinic_name,
    paymentKindLabel(p.kind, p.billing_cycle),
    decimal(p.amount),
    decimal(p.net_amount),
    p.net_amount === null ? "" : decimal(Number(p.amount) - Number(p.net_amount)),
    PAYMENT_METHOD_LABELS[p.method] ?? p.method,
    p.automatic ? "Asaas" : "Manual",
    p.period_start && p.period_end
      ? `${formatIsoDateBr(p.period_start)} a ${formatIsoDateBr(p.period_end)}`
      : "",
  ]);
  const BOM = String.fromCharCode(0xfeff);
  return (
    BOM +
    [header, ...rows]
      .map((cells) => cells.map(escapeCsvCell).join(";"))
      .join("\r\n") +
    "\r\n"
  );
};
