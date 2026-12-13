/**
 * Regras do Asaas usadas pelas functions billing-charge e asaas-webhook.
 * Só funções puras (sem Deno nem rede), para os testes rodarem no vitest.
 */

export type AsaasEnvironment = "sandbox" | "production";

export type BillingType = "UNDEFINED" | "BOLETO" | "PIX" | "CREDIT_CARD";

export const BILLING_TYPES: BillingType[] = [
  "UNDEFINED",
  "BOLETO",
  "PIX",
  "CREDIT_CARD",
];

// A chave de produção começa com $aact_prod_; a do sandbox, com $aact_hmlg_.
// Na dúvida fica no sandbox: nunca cobra de verdade por engano.
export const asaasEnvironment = (apiKey: string): AsaasEnvironment =>
  apiKey.trim().startsWith("$aact_prod_") ? "production" : "sandbox";

export const asaasBaseUrl = (environment: AsaasEnvironment) =>
  environment === "production"
    ? "https://api.asaas.com/v3"
    : "https://api-sandbox.asaas.com/v3";

export const onlyDigits = (value: unknown) =>
  String(value ?? "").replace(/\D/g, "");

// Forma de pagamento do Asaas -> a mesma lista do lançamento manual
export const methodFromBillingType = (billingType: unknown): string => {
  switch (String(billingType ?? "").toUpperCase()) {
    case "BOLETO":
      return "boleto";
    case "PIX":
      return "pix";
    case "CREDIT_CARD":
      return "credit_card";
    case "DEBIT_CARD":
      return "debit_card";
    case "TRANSFER":
      return "bank_transfer";
    default:
      return "other";
  }
};

const isoDate = (value: unknown): string | null => {
  const text = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
};

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export type AsaasEventAction =
  | {
      kind: "paid";
      paidAt: string | null;
      amount: number | null;
      netAmount: number | null;
      method: string;
    }
  | { kind: "status"; status: "pending" | "overdue" | "canceled" | "refunded" }
  | {
      kind: "invoice";
      invoiceId: string;
      status: InvoiceStatus;
      statusDescription: string | null;
      number: string | null;
      pdfUrl: string | null;
      xmlUrl: string | null;
    }
  | { kind: "ignore"; reason: string };

export type InvoiceStatus =
  | "scheduled"
  | "synchronized"
  | "authorized"
  | "error"
  | "processing_cancellation"
  | "canceled"
  | "cancellation_denied";

const INVOICE_STATUSES: InvoiceStatus[] = [
  "scheduled",
  "synchronized",
  "authorized",
  "error",
  "processing_cancellation",
  "canceled",
  "cancellation_denied",
];

// Situação da nota no Asaas (SCHEDULED, AUTHORIZED...) -> a nossa
export const invoiceStatusFromAsaas = (status: unknown): InvoiceStatus | null => {
  const value = String(status ?? "").toLowerCase() as InvoiceStatus;
  return INVOICE_STATUSES.includes(value) ? value : null;
};

const textOrNull = (value: unknown) => {
  const text = String(value ?? "").trim();
  return text ? text : null;
};

export type AsaasEvent = {
  eventId: string;
  event: string;
  chargeId: string | null;
  providerStatus: string | null;
  action: AsaasEventAction;
};

// Eventos de cobrança que mudam algo aqui. Os demais (PAYMENT_CREATED,
// PAYMENT_UPDATED, PAYMENT_CHECKOUT_VIEWED...) ficam só registrados.
export const interpretAsaasEvent = (body: unknown): AsaasEvent | null => {
  if (!body || typeof body !== "object") return null;
  const data = body as Record<string, unknown>;
  const event = String(data.event ?? "").trim();
  const eventId = String(data.id ?? "").trim();
  if (!event || !eventId) return null;

  const payment =
    data.payment && typeof data.payment === "object"
      ? (data.payment as Record<string, unknown>)
      : null;
  const chargeId = payment?.id ? String(payment.id) : null;
  const providerStatus = payment?.status ? String(payment.status) : null;

  // Nota fiscal: INVOICE_CREATED, INVOICE_AUTHORIZED, INVOICE_ERROR...
  if (event.startsWith("INVOICE_")) {
    const invoice =
      data.invoice && typeof data.invoice === "object"
        ? (data.invoice as Record<string, unknown>)
        : null;
    const invoiceBase = {
      eventId,
      event,
      chargeId: textOrNull(invoice?.payment),
      providerStatus: textOrNull(invoice?.status),
    };
    const invoiceId = textOrNull(invoice?.id);
    const status = invoiceStatusFromAsaas(invoice?.status);
    if (!invoice || !invoiceId || !status) {
      return { ...invoiceBase, action: { kind: "ignore", reason: "nota sem id ou situação" } };
    }
    return {
      ...invoiceBase,
      action: {
        kind: "invoice",
        invoiceId,
        status,
        statusDescription: textOrNull(invoice.statusDescription),
        number: textOrNull(invoice.number),
        pdfUrl: textOrNull(invoice.pdfUrl),
        xmlUrl: textOrNull(invoice.xmlUrl),
      },
    };
  }

  const base = { eventId, event, chargeId, providerStatus };

  if (!payment || !chargeId) {
    return { ...base, action: { kind: "ignore", reason: "sem cobrança" } };
  }

  switch (event) {
    // Cartão: CONFIRMED na aprovação, RECEIVED quando o dinheiro cai.
    // Boleto e Pix: só RECEIVED. A baixa acontece no primeiro que chegar.
    case "PAYMENT_CONFIRMED":
    case "PAYMENT_RECEIVED":
    case "PAYMENT_RECEIVED_IN_CASH": {
      const method =
        event === "PAYMENT_RECEIVED_IN_CASH"
          ? "cash"
          : methodFromBillingType(payment.billingType);
      return {
        ...base,
        action: {
          kind: "paid",
          // Data em que o cliente pagou; a de crédito na conta vem depois
          paidAt:
            isoDate(payment.clientPaymentDate) ??
            isoDate(payment.confirmedDate) ??
            isoDate(payment.paymentDate),
          amount: toNumber(payment.value),
          netAmount: toNumber(payment.netValue),
          method,
        },
      };
    }
    case "PAYMENT_OVERDUE":
      return { ...base, action: { kind: "status", status: "overdue" } };
    case "PAYMENT_DELETED":
      return { ...base, action: { kind: "status", status: "canceled" } };
    case "PAYMENT_RESTORED":
      return { ...base, action: { kind: "status", status: "pending" } };
    case "PAYMENT_REFUNDED":
      return { ...base, action: { kind: "status", status: "refunded" } };
    default:
      return { ...base, action: { kind: "ignore", reason: event } };
  }
};

export type ChargeInput = {
  clinicId: string;
  name: string;
  document: string;
  email: string | null;
  phone: string | null;
  amount: number;
  dueDate: string;
  billingType: BillingType;
  // Implantação paga uma vez; mensalidade avança o vencimento 1 mês ou 1 ano
  kind: ChargeKind;
  billingCycle: BillingCycle | null;
  description: string | null;
};

export type ChargeKind = "subscription" | "implementation";
export type BillingCycle = "monthly" | "annual";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// O Asaas não gera cobrança abaixo de R$ 5,00
export const MIN_CHARGE_AMOUNT = 5;

// Confere o pedido do painel antes de ir ao Asaas. Devolve a mensagem de erro
// (em português, aparece no painel) ou os dados limpos.
export const parseChargeInput = (
  body: unknown,
  today: string,
): { ok: true; value: ChargeInput } | { ok: false; error: string } => {
  const data = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  const customer = (
    data.customer && typeof data.customer === "object" ? data.customer : {}
  ) as Record<string, unknown>;

  const clinicId = String(data.clinic_id ?? "").trim();
  if (!UUID_RE.test(clinicId)) return { ok: false, error: "Empresa inválida" };

  const name = String(customer.name ?? "").trim();
  if (!name) return { ok: false, error: "Informe o nome para a cobrança" };
  if (name.length > 200) return { ok: false, error: "Nome muito longo" };

  const document = onlyDigits(customer.document);
  if (document.length !== 11 && document.length !== 14) {
    return { ok: false, error: "Informe o CPF ou CNPJ" };
  }

  const email = String(customer.email ?? "").trim() || null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { ok: false, error: "E-mail inválido" };
  }

  const phoneDigits = onlyDigits(customer.phone);
  const phone = phoneDigits.length >= 10 ? phoneDigits : null;

  const amount = Math.round(Number(data.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < MIN_CHARGE_AMOUNT) {
    return { ok: false, error: "O valor mínimo é R$ 5,00" };
  }
  if (amount > 1_000_000) return { ok: false, error: "Valor muito alto" };

  const dueDate = isoDate(data.due_date);
  if (!dueDate) return { ok: false, error: "Informe o vencimento" };
  if (dueDate < today) {
    return { ok: false, error: "O vencimento não pode ser no passado" };
  }

  const billingType = String(data.billing_type ?? "UNDEFINED") as BillingType;
  if (!BILLING_TYPES.includes(billingType)) {
    return { ok: false, error: "Forma de pagamento inválida" };
  }

  const kind = String(data.kind ?? "subscription") as ChargeKind;
  if (kind !== "subscription" && kind !== "implementation") {
    return { ok: false, error: "Tipo de cobrança inválido" };
  }

  let billingCycle: BillingCycle | null = null;
  if (kind === "subscription") {
    billingCycle = String(data.billing_cycle ?? "") as BillingCycle;
    if (billingCycle !== "monthly" && billingCycle !== "annual") {
      return { ok: false, error: "Escolha mensal ou anual" };
    }
  }

  const description =
    String(data.description ?? "").trim().slice(0, 500) || null;

  return {
    ok: true,
    value: {
      clinicId,
      name,
      document,
      email,
      phone,
      amount,
      dueDate,
      billingType,
      kind,
      billingCycle,
      description,
    },
  };
};

export type InvoiceClaim = {
  provider_charge_id: string;
  amount: number;
  description: string | null;
  settings: {
    municipal_service_code: string;
    municipal_service_name: string | null;
    service_description: string;
    observations: string;
    iss: number;
    retain_iss: boolean;
  };
};

// Pedido de NFS-e ligada à cobrança (POST /v3/invoices). No Portal Nacional
// (caminho do MEI) vai o código do serviço, nunca o municipalServiceId.
// PIS, COFINS, CSLL, INSS e IR vão zerados: no Simples/MEI não se destacam.
export const buildInvoicePayload = (claim: InvoiceClaim, today: string) => {
  const s = claim.settings;
  const serviceDescription = [s.service_description.trim(), claim.description?.trim()]
    .filter(Boolean)
    .join("\n");
  return {
    payment: claim.provider_charge_id,
    serviceDescription,
    observations: s.observations?.trim() || "Pagamento recebido.",
    value: Number(claim.amount),
    deductions: 0,
    effectiveDate: today,
    municipalServiceCode: s.municipal_service_code,
    municipalServiceName: s.municipal_service_name?.trim() || s.municipal_service_code,
    taxes: {
      retainIss: Boolean(s.retain_iss),
      iss: Number(s.iss ?? 0),
      pis: 0,
      cofins: 0,
      csll: 0,
      inss: 0,
      ir: 0,
    },
  };
};

// Mensagem de erro do Asaas ({ errors: [{ code, description }] })
export const asaasErrorMessage = (body: unknown, fallback: string) => {
  const errors = (body as { errors?: { description?: string }[] } | null)
    ?.errors;
  const text = Array.isArray(errors)
    ? errors
        .map((e) => e?.description)
        .filter(Boolean)
        .join(" ")
    : "";
  return text || fallback;
};

// Comparação em tempo constante do token do webhook
export const tokensMatch = (received: string, expected: string) => {
  if (!expected) return false;
  const a = new TextEncoder().encode(received);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) {
    diff |= (a[i] ?? 0) ^ b[i];
  }
  return diff === 0;
};

// Mesma conta do Postgres (date + interval '1 month'): 31/01 vira 28/02
export const addBillingCycle = (iso: string, cycle: BillingCycle): string => {
  const [y, m, d] = iso.split("-").map(Number);
  const months = cycle === "annual" ? 12 : 1;
  const total = m - 1 + months;
  const year = y + Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const brDate = (iso: string) => iso.split("-").reverse().join("/");

// Descrição da mensalidade na fatura: empresa e o período que ela paga
export const subscriptionChargeDescription = (
  clinicName: string,
  cycle: BillingCycle,
  periodStart: string,
): string =>
  `Unxet - ${cycle === "annual" ? "anuidade" : "mensalidade"} - ${clinicName} - ` +
  `${brDate(periodStart)} a ${brDate(addBillingCycle(periodStart, cycle))}`;
