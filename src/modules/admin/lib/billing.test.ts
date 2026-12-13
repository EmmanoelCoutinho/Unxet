import { describe, expect, it } from "vitest";
import {
  canCancelInvoice,
  canRequestInvoice,
  isServiceCode,
  type BillingCharge,
  type FiscalInvoice,
  chargeDescription,
  paymentKindLabel,
  formatMonth,
  monthRange,
  paymentsCsv,
  suggestedDueDate,
  type ReportPayment,
} from "./billing";

describe("nota fiscal", () => {
  const charge = (
    status: BillingCharge["status"],
    invoice: FiscalInvoice["status"] | null,
  ) =>
    ({
      status,
      fiscal_invoice: invoice
        ? ({ id: "i", status: invoice } as FiscalInvoice)
        : null,
    }) as BillingCharge;

  it("pede nota só para cobrança paga sem nota, com erro ou cancelada", () => {
    expect(canRequestInvoice(charge("paid", null))).toBe(true);
    expect(canRequestInvoice(charge("paid", "error"))).toBe(true);
    expect(canRequestInvoice(charge("paid", "canceled"))).toBe(true);
    expect(canRequestInvoice(charge("paid", "authorized"))).toBe(false);
    expect(canRequestInvoice(charge("paid", "requesting"))).toBe(false);
    expect(canRequestInvoice(charge("pending", null))).toBe(false);
  });

  it("cancela nota agendada ou emitida", () => {
    expect(canCancelInvoice(charge("paid", "authorized"))).toBe(true);
    expect(canCancelInvoice(charge("paid", "scheduled"))).toBe(true);
    expect(canCancelInvoice(charge("paid", "error"))).toBe(false);
    expect(canCancelInvoice(charge("paid", null))).toBe(false);
  });

  it("código do serviço no formato do Portal Nacional", () => {
    expect(isServiceCode("1.03")).toBe(true);
    expect(isServiceCode(" 17.01 ")).toBe(true);
    expect(isServiceCode("103")).toBe(false);
    expect(isServiceCode("1.3")).toBe(false);
  });
});

describe("suggestedDueDate", () => {
  it("usa o vencimento da assinatura se ainda não passou", () => {
    expect(suggestedDueDate("2026-12-13", "2026-12-20")).toBe("2026-12-20");
    expect(suggestedDueDate("2026-12-13", "2026-12-13")).toBe("2026-12-13");
  });

  it("vencida ou sem vencimento: daqui a 3 dias", () => {
    expect(suggestedDueDate("2026-12-13", "2026-12-01")).toBe("2026-12-16");
    expect(suggestedDueDate("2026-12-30", null)).toBe("2027-01-02");
  });
});

describe("chargeDescription", () => {
  it("mensalidade e anuidade com o período que pagam", () => {
    expect(chargeDescription("Casa do Ferro", "subscription", "monthly", "2026-12-20")).toBe(
      "Unxet - mensalidade - Casa do Ferro - 20/12/2026 a 20/01/2027",
    );
    expect(chargeDescription("X", "subscription", "annual", "2026-12-20")).toBe(
      "Unxet - anuidade - X - 20/12/2026 a 20/12/2027",
    );
    expect(chargeDescription("X", "subscription", "monthly", null)).toBe(
      "Unxet - mensalidade - X",
    );
  });

  it("implantação não tem período", () => {
    expect(chargeDescription("X", "implementation", "annual", "2026-12-20")).toBe(
      "Unxet - implantação - X",
    );
  });
});

describe("paymentKindLabel", () => {
  it("separa implantação, mensalidade e anuidade", () => {
    expect(paymentKindLabel("implementation", null)).toBe("Implantação");
    expect(paymentKindLabel("subscription", "monthly")).toBe("Mensalidade");
    expect(paymentKindLabel("subscription", "annual")).toBe("Anuidade");
  });
});

describe("monthRange", () => {
  it("mês atual e anteriores", () => {
    expect(monthRange("2026-12-13")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2026-12-13", -10)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2026-01-05", -1)).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
});

describe("formatMonth", () => {
  it("mês curto", () => {
    expect(formatMonth("2026-12")).toBe("dez/2026");
    expect(formatMonth("2027-01")).toBe("jan/2027");
  });
});

describe("paymentsCsv", () => {
  const payment: ReportPayment = {
    id: "1",
    clinic_id: "c",
    clinic_name: "=Empresa; Teste",
    kind: "subscription",
    billing_cycle: "monthly",
    paid_at: "2026-12-13",
    amount: 199.9,
    net_amount: 198.91,
    method: "pix",
    periods: 1,
    period_start: "2026-12-20",
    period_end: "2027-01-20",
    automatic: true,
  };

  it("monta a planilha para o Excel em pt-BR", () => {
    const csv = paymentsCsv([
      payment,
      { ...payment, net_amount: null, automatic: false, method: "cash" },
      {
        ...payment,
        kind: "implementation",
        billing_cycle: null,
        period_start: null,
        period_end: null,
        automatic: false,
        net_amount: null,
      },
    ]);
    const BOM = String.fromCharCode(0xfeff);
    const lines = csv.slice(BOM.length).split("\r\n");
    expect(csv.startsWith(BOM)).toBe(true);
    expect(lines[0]).toBe(
      "Data do pagamento;Empresa;Tipo;Valor;Valor líquido;Taxa;Forma;Origem;Período pago",
    );
    expect(lines[1]).toBe(
      `13/12/2026;"'=Empresa; Teste";Mensalidade;199,90;198,91;0,99;Pix;Asaas;20/12/2026 a 20/01/2027`,
    );
    expect(lines[2]).toBe(
      `13/12/2026;"'=Empresa; Teste";Mensalidade;199,90;;;Dinheiro;Manual;20/12/2026 a 20/01/2027`,
    );
    expect(lines[3]).toBe(
      `13/12/2026;"'=Empresa; Teste";Implantação;199,90;;;Pix;Manual;`,
    );
  });
});
