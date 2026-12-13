import { describe, expect, it } from "vitest";
import {
  addBillingCycle,
  subscriptionChargeDescription,
  asaasBaseUrl,
  asaasEnvironment,
  asaasErrorMessage,
  buildInvoicePayload,
  interpretAsaasEvent,
  invoiceStatusFromAsaas,
  methodFromBillingType,
  parseChargeInput,
  tokensMatch,
} from "./asaas";

describe("nota fiscal", () => {
  it("traduz a situação da nota", () => {
    expect(invoiceStatusFromAsaas("AUTHORIZED")).toBe("authorized");
    expect(invoiceStatusFromAsaas("SYNCHRONIZED")).toBe("synchronized");
    expect(invoiceStatusFromAsaas("PROCESSING_CANCELLATION")).toBe("processing_cancellation");
    expect(invoiceStatusFromAsaas("CANCELLATION_DENIED")).toBe("cancellation_denied");
    expect(invoiceStatusFromAsaas("QUALQUER")).toBeNull();
    expect(invoiceStatusFromAsaas(undefined)).toBeNull();
  });

  it("nota autorizada traz número, PDF e XML", () => {
    expect(
      interpretAsaasEvent({
        id: "evt_inv_1",
        event: "INVOICE_AUTHORIZED",
        invoice: {
          id: "inv_1",
          status: "AUTHORIZED",
          payment: "pay_1",
          number: "123",
          pdfUrl: "https://x/nota.pdf",
          xmlUrl: "https://x/nota.xml",
          statusDescription: "",
        },
      }),
    ).toEqual({
      eventId: "evt_inv_1",
      event: "INVOICE_AUTHORIZED",
      chargeId: "pay_1",
      providerStatus: "AUTHORIZED",
      action: {
        kind: "invoice",
        invoiceId: "inv_1",
        status: "authorized",
        statusDescription: null,
        number: "123",
        pdfUrl: "https://x/nota.pdf",
        xmlUrl: "https://x/nota.xml",
      },
    });
  });

  it("erro na nota guarda o motivo", () => {
    const result = interpretAsaasEvent({
      id: "evt_inv_2",
      event: "INVOICE_ERROR",
      invoice: { id: "inv_2", status: "ERROR", statusDescription: "Código de serviço inválido" },
    });
    expect(result?.action).toMatchObject({
      kind: "invoice",
      status: "error",
      statusDescription: "Código de serviço inválido",
    });
  });

  it("aviso de nota sem id ou situação conhecida é ignorado", () => {
    expect(
      interpretAsaasEvent({ id: "e", event: "INVOICE_CREATED", invoice: { status: "SCHEDULED" } })
        ?.action,
    ).toEqual({ kind: "ignore", reason: "nota sem id ou situação" });
    expect(
      interpretAsaasEvent({ id: "e", event: "INVOICE_UPDATED", invoice: { id: "inv", status: "NOVA" } })
        ?.action,
    ).toEqual({ kind: "ignore", reason: "nota sem id ou situação" });
  });

  it("monta o pedido da nota ligada à cobrança, com o código do Portal Nacional", () => {
    const payload = buildInvoicePayload(
      {
        provider_charge_id: "pay_9",
        amount: 199.9,
        description: "Assinatura Unxet - Empresa X - 1 mês",
        settings: {
          municipal_service_code: "1.03",
          municipal_service_name: null,
          service_description: "Licença de uso do software Unxet (SaaS).",
          observations: "",
          iss: 0,
          retain_iss: false,
        },
      },
      "2026-12-13",
    );
    expect(payload).toEqual({
      payment: "pay_9",
      serviceDescription:
        "Licença de uso do software Unxet (SaaS).\nAssinatura Unxet - Empresa X - 1 mês",
      observations: "Pagamento recebido.",
      value: 199.9,
      deductions: 0,
      effectiveDate: "2026-12-13",
      municipalServiceCode: "1.03",
      municipalServiceName: "1.03",
      taxes: { retainIss: false, iss: 0, pis: 0, cofins: 0, csll: 0, inss: 0, ir: 0 },
    });
    expect(payload).not.toHaveProperty("municipalServiceId");
  });
});

const CLINIC = "0b6f1e7a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";

const validBody = {
  clinic_id: CLINIC,
  customer: {
    name: "Empresa Teste Ltda",
    document: "11.222.333/0001-81",
    email: "financeiro@exemplo.com",
    phone: "(91) 98000-0000",
  },
  amount: "199.9",
  due_date: "2026-12-20",
  billing_type: "UNDEFINED",
  kind: "subscription",
  billing_cycle: "monthly",
  description: "Unxet - plano Profissional",
};

describe("asaasEnvironment", () => {
  it("só a chave de produção vai para a produção", () => {
    expect(asaasEnvironment("$aact_prod_abc")).toBe("production");
    expect(asaasEnvironment("$aact_hmlg_abc")).toBe("sandbox");
    expect(asaasEnvironment("qualquer")).toBe("sandbox");
    expect(asaasBaseUrl("production")).toBe("https://api.asaas.com/v3");
    expect(asaasBaseUrl("sandbox")).toBe("https://api-sandbox.asaas.com/v3");
  });
});

describe("methodFromBillingType", () => {
  it("traduz para a lista do lançamento manual", () => {
    expect(methodFromBillingType("PIX")).toBe("pix");
    expect(methodFromBillingType("BOLETO")).toBe("boleto");
    expect(methodFromBillingType("CREDIT_CARD")).toBe("credit_card");
    expect(methodFromBillingType("DEBIT_CARD")).toBe("debit_card");
    expect(methodFromBillingType("TRANSFER")).toBe("bank_transfer");
    expect(methodFromBillingType("UNDEFINED")).toBe("other");
    expect(methodFromBillingType(undefined)).toBe("other");
  });
});

describe("interpretAsaasEvent", () => {
  const payment = {
    id: "pay_123",
    status: "RECEIVED",
    billingType: "PIX",
    value: 199.9,
    netValue: 198.91,
    paymentDate: "2026-12-14",
    clientPaymentDate: "2026-12-13",
  };

  it("pagamento recebido vira baixa com a data em que o cliente pagou", () => {
    expect(
      interpretAsaasEvent({ id: "evt_1", event: "PAYMENT_RECEIVED", payment }),
    ).toEqual({
      eventId: "evt_1",
      event: "PAYMENT_RECEIVED",
      chargeId: "pay_123",
      providerStatus: "RECEIVED",
      action: {
        kind: "paid",
        paidAt: "2026-12-13",
        amount: 199.9,
        netAmount: 198.91,
        method: "pix",
      },
    });
  });

  it("cartão confirmado também dá baixa", () => {
    const result = interpretAsaasEvent({
      id: "evt_2",
      event: "PAYMENT_CONFIRMED",
      payment: {
        ...payment,
        billingType: "CREDIT_CARD",
        clientPaymentDate: null,
        confirmedDate: "2026-12-12",
      },
    });
    expect(result?.action).toMatchObject({
      kind: "paid",
      paidAt: "2026-12-12",
      method: "credit_card",
    });
  });

  it("recebido em dinheiro fica como dinheiro", () => {
    const result = interpretAsaasEvent({
      id: "evt_3",
      event: "PAYMENT_RECEIVED_IN_CASH",
      payment,
    });
    expect(result?.action).toMatchObject({ kind: "paid", method: "cash" });
  });

  it("vencida, apagada, restaurada e estornada mudam a situação", () => {
    const status = (event: string) =>
      interpretAsaasEvent({ id: "e", event, payment })?.action;
    expect(status("PAYMENT_OVERDUE")).toEqual({ kind: "status", status: "overdue" });
    expect(status("PAYMENT_DELETED")).toEqual({ kind: "status", status: "canceled" });
    expect(status("PAYMENT_RESTORED")).toEqual({ kind: "status", status: "pending" });
    expect(status("PAYMENT_REFUNDED")).toEqual({ kind: "status", status: "refunded" });
  });

  it("outros eventos só ficam registrados", () => {
    expect(
      interpretAsaasEvent({ id: "e", event: "PAYMENT_CREATED", payment })?.action,
    ).toEqual({ kind: "ignore", reason: "PAYMENT_CREATED" });
    expect(
      interpretAsaasEvent({ id: "e", event: "TRANSFER_DONE" })?.action,
    ).toEqual({ kind: "ignore", reason: "sem cobrança" });
  });

  it("recusa aviso sem id ou sem evento", () => {
    expect(interpretAsaasEvent(null)).toBeNull();
    expect(interpretAsaasEvent({ event: "PAYMENT_RECEIVED" })).toBeNull();
    expect(interpretAsaasEvent({ id: "evt" })).toBeNull();
  });
});

describe("parseChargeInput", () => {
  const today = "2026-12-13";

  it("limpa os dados do painel", () => {
    const result = parseChargeInput(validBody, today);
    expect(result).toEqual({
      ok: true,
      value: {
        clinicId: CLINIC,
        name: "Empresa Teste Ltda",
        document: "11222333000181",
        email: "financeiro@exemplo.com",
        phone: "91980000000",
        amount: 199.9,
        dueDate: "2026-12-20",
        billingType: "UNDEFINED",
        kind: "subscription",
        billingCycle: "monthly",
        description: "Unxet - plano Profissional",
      },
    });
  });

  it("implantação não tem ciclo", () => {
    const result = parseChargeInput(
      { ...validBody, kind: "implementation", billing_cycle: "annual" },
      today,
    );
    expect(result.ok && result.value.kind).toBe("implementation");
    expect(result.ok && result.value.billingCycle).toBeNull();
  });

  it.each([
    [{ clinic_id: "x" }, "Empresa inválida"],
    [{ customer: { ...validBody.customer, name: " " } }, "Informe o nome para a cobrança"],
    [{ customer: { ...validBody.customer, document: "123" } }, "Informe o CPF ou CNPJ"],
    [{ customer: { ...validBody.customer, email: "sem-arroba" } }, "E-mail inválido"],
    [{ amount: "4.99" }, "O valor mínimo é R$ 5,00"],
    [{ amount: "abc" }, "O valor mínimo é R$ 5,00"],
    [{ due_date: "" }, "Informe o vencimento"],
    [{ due_date: "2026-12-12" }, "O vencimento não pode ser no passado"],
    [{ billing_type: "BITCOIN" }, "Forma de pagamento inválida"],
    [{ kind: "doacao" }, "Tipo de cobrança inválido"],
    [{ billing_cycle: "weekly" }, "Escolha mensal ou anual"],
    [{ billing_cycle: undefined }, "Escolha mensal ou anual"],
  ])("recusa %j", (patch, error) => {
    expect(parseChargeInput({ ...validBody, ...patch }, today)).toEqual({
      ok: false,
      error,
    });
  });

  it("e-mail e telefone são opcionais", () => {
    const result = parseChargeInput(
      { ...validBody, customer: { ...validBody.customer, email: "", phone: "" } },
      today,
    );
    expect(result.ok && result.value.email).toBeNull();
    expect(result.ok && result.value.phone).toBeNull();
  });

  it("vencimento hoje pode", () => {
    expect(parseChargeInput({ ...validBody, due_date: today }, today).ok).toBe(true);
  });
});

describe("asaasErrorMessage", () => {
  it("junta as descrições do Asaas", () => {
    expect(
      asaasErrorMessage(
        { errors: [{ code: "invalid_cpfCnpj", description: "CPF/CNPJ inválido." }] },
        "Falhou",
      ),
    ).toBe("CPF/CNPJ inválido.");
    expect(asaasErrorMessage({}, "Falhou")).toBe("Falhou");
    expect(asaasErrorMessage(null, "Falhou")).toBe("Falhou");
  });
});

describe("tokensMatch", () => {
  it("compara o token do webhook", () => {
    expect(tokensMatch("abc123", "abc123")).toBe(true);
    expect(tokensMatch("abc124", "abc123")).toBe(false);
    expect(tokensMatch("abc", "abc123")).toBe(false);
    expect(tokensMatch("", "")).toBe(false);
  });
});

describe("mensalidade automática", () => {
  it("avança como o banco: fim do mês não pula mês", () => {
    expect(addBillingCycle("2026-12-15", "monthly")).toBe("2027-01-15");
    expect(addBillingCycle("2027-01-31", "monthly")).toBe("2027-02-28");
    expect(addBillingCycle("2028-02-29", "annual")).toBe("2029-02-28");
    expect(addBillingCycle("2026-12-15", "annual")).toBe("2027-12-15");
  });

  it("descreve o período que a cobrança paga", () => {
    expect(subscriptionChargeDescription("Clínica X", "monthly", "2026-12-15")).toBe(
      "Unxet - mensalidade - Clínica X - 15/12/2026 a 15/01/2027",
    );
    expect(subscriptionChargeDescription("Clínica X", "annual", "2026-12-15")).toBe(
      "Unxet - anuidade - Clínica X - 15/12/2026 a 15/12/2027",
    );
  });
});
