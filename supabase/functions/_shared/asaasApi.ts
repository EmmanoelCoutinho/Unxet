// deno-lint-ignore-file
// @ts-nocheck
/**
 * Chamadas à API do Asaas usadas pelas functions billing-charge e
 * asaas-webhook. As regras puras (sem rede) ficam em asaas.ts.
 */
import {
  asaasBaseUrl,
  asaasEnvironment,
  asaasErrorMessage,
  buildInvoicePayload,
  invoiceStatusFromAsaas
} from "./asaas.ts";

export const createAsaasClient = (apiKey: string) => {
  const environment = asaasEnvironment(apiKey);
  const base = asaasBaseUrl(environment);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        "access_token": apiKey,
        "Content-Type": "application/json",
        "User-Agent": "Unxet"
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000)
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  };
  return { environment, call };
};

// Hoje em America/Sao_Paulo (mesma régua do banco)
export const todayIsoSaoPaulo = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/**
 * Pede ao Asaas a NFS-e de uma cobrança paga. billing_invoice_claim garante
 * uma nota por cobrança; o resultado (ou o erro) fica em billing_invoices.
 * Nunca lança: devolve { ok, message } para quem chamou decidir o que mostrar.
 */
export const requestInvoiceForCharge = async (
  admin,
  asaas,
  chargeId: string,
  options: { manual?: boolean } = {}
): Promise<{ ok: boolean; message: string }> => {
  const { data: claim, error: claimErr } = await admin.rpc("billing_invoice_claim", {
    p_charge_id: chargeId,
    p_manual: Boolean(options.manual)
  });
  if (claimErr) return { ok: false, message: claimErr.message };
  if (!claim?.proceed) return { ok: false, message: String(claim?.reason ?? "Nota não pedida") };

  const saveResult = (fields: Record<string, unknown>) =>
    admin.rpc("billing_invoice_requested", {
      p_invoice_id: claim.invoice_id,
      p_provider_invoice_id: null,
      p_status_description: null,
      p_value: null,
      p_effective_date: null,
      ...fields
    });

  if (claim.environment !== asaas.environment) {
    const message = "Cobrança de outro ambiente do Asaas (sandbox x produção).";
    await saveResult({ p_status: "error", p_status_description: message });
    return { ok: false, message };
  }

  const today = todayIsoSaoPaulo();
  const payload = buildInvoicePayload(claim, today);
  const res = await asaas.call("POST", "/invoices", payload).catch((e) => ({
    ok: false,
    status: 0,
    data: { errors: [{ description: String(e) }] }
  }));

  if (!res.ok || !res.data?.id) {
    const message = asaasErrorMessage(res.data, `O Asaas recusou a nota (${res.status}).`);
    await saveResult({
      p_status: "error",
      p_status_description: message,
      p_value: payload.value,
      p_effective_date: today
    });
    return { ok: false, message };
  }

  const { error: saveErr } = await saveResult({
    p_provider_invoice_id: String(res.data.id),
    p_status: invoiceStatusFromAsaas(res.data.status) ?? "scheduled",
    p_status_description: res.data.statusDescription ?? null,
    p_value: payload.value,
    p_effective_date: today
  });
  if (saveErr) return { ok: false, message: saveErr.message };

  return { ok: true, message: "Nota pedida" };
};

const describeChargeError = (code?: string) =>
  code === "23505"
    ? "Já existe mensalidade em aberto ou paga para este vencimento."
    : "Não foi possível salvar a cobrança. Nada foi cobrado.";

/**
 * Gera uma cobrança no Asaas e grava em billing_charges. Usada pelo painel
 * (billing-charge, action "create") e pela cobrança automática
 * (billing-auto-charge).
 *
 * - Grava os dados de cobrança da empresa e cria (ou atualiza) o cliente no
 *   Asaas. O id do cliente só vale no ambiente em que foi criado.
 * - Mensalidade guarda o vencimento da assinatura que ela paga
 *   (period_start): o índice billing_charges_one_per_period impede duas
 *   mensalidades vivas para o mesmo vencimento.
 * - Se a cobrança sair no Asaas mas não gravar aqui, ela é apagada lá (não
 *   fica cobrança sem baixa).
 *
 * Nunca lança: devolve { ok, status, error } ou { ok, charge }.
 */
export async function createChargeForClinic(
  admin,
  asaas,
  input: {
    clinicId: string;
    name: string;
    document: string;
    email: string | null;
    phone: string | null;
    amount: number;
    dueDate: string;
    billingType: string;
    kind: "subscription" | "implementation";
    billingCycle: "monthly" | "annual" | null;
    description: string | null;
  },
  options: { createdBy?: string | null; automatic?: boolean; periodStart?: string | null } = {}
) {
  try {
    const { data: subscription, error: subErr } = await admin
      .from("clinic_subscriptions")
      .select("clinic_id, current_period_end")
      .eq("clinic_id", input.clinicId)
      .maybeSingle();
    if (subErr) return { ok: false, status: 500, error: subErr.message };
    if (!subscription) return { ok: false, status: 404, error: "Empresa sem assinatura" };

    const periodStart =
      input.kind === "subscription"
        ? options.periodStart ?? subscription.current_period_end ?? null
        : null;

    if (periodStart) {
      const { data: sameperiod, error: dupErr } = await admin
        .from("billing_charges")
        .select("id")
        .eq("clinic_id", input.clinicId)
        .eq("kind", "subscription")
        .eq("period_start", periodStart)
        .neq("status", "canceled")
        .limit(1);
      if (dupErr) return { ok: false, status: 500, error: dupErr.message };
      if (sameperiod?.length) {
        return { ok: false, status: 409, error: describeChargeError("23505") };
      }
    }

    const { data: existing, error: existingErr } = await admin
      .from("billing_customers")
      .select("provider_customer_id, environment")
      .eq("clinic_id", input.clinicId)
      .maybeSingle();
    if (existingErr) return { ok: false, status: 500, error: existingErr.message };

    let customerId =
      existing?.environment === asaas.environment ? existing?.provider_customer_id ?? null : null;

    const { error: saveErr } = await admin.from("billing_customers").upsert({
      clinic_id: input.clinicId,
      environment: asaas.environment,
      provider_customer_id: customerId,
      name: input.name,
      document: input.document,
      email: input.email,
      phone: input.phone,
      updated_at: new Date().toISOString()
    });
    if (saveErr) {
      // document_is_valid recusou o dígito verificador
      if (saveErr.code === "23514") return { ok: false, status: 400, error: "CPF ou CNPJ inválido" };
      return { ok: false, status: 500, error: saveErr.message };
    }

    const customerPayload = {
      name: input.name,
      cpfCnpj: input.document,
      email: input.email ?? undefined,
      mobilePhone: input.phone ?? undefined,
      externalReference: input.clinicId,
      // O Asaas avisa o cliente por e-mail (fatura, lembrete de vencimento)
      notificationDisabled: false
    };
    const customerRes = customerId
      ? await asaas.call("POST", `/customers/${encodeURIComponent(customerId)}`, customerPayload)
      : await asaas.call("POST", "/customers", customerPayload);
    if (!customerRes.ok) {
      return {
        ok: false,
        status: 502,
        error: asaasErrorMessage(customerRes.data, "O Asaas recusou os dados do cliente.")
      };
    }
    if (!customerId) {
      customerId = String(customerRes.data?.id ?? "");
      const { error: idErr } = await admin
        .from("billing_customers")
        .update({ provider_customer_id: customerId })
        .eq("clinic_id", input.clinicId);
      if (idErr) return { ok: false, status: 500, error: idErr.message };
    }

    const paymentRes = await asaas.call("POST", "/payments", {
      customer: customerId,
      billingType: input.billingType,
      value: input.amount,
      dueDate: input.dueDate,
      description: input.description ?? undefined,
      externalReference: input.clinicId
    });
    if (!paymentRes.ok || !paymentRes.data?.id) {
      return {
        ok: false,
        status: 502,
        error: asaasErrorMessage(paymentRes.data, "O Asaas não gerou a cobrança.")
      };
    }
    const payment = paymentRes.data;

    const { data: charge, error: chargeErr } = await admin
      .from("billing_charges")
      .insert({
        clinic_id: input.clinicId,
        environment: asaas.environment,
        provider_charge_id: String(payment.id),
        kind: input.kind,
        billing_cycle: input.kind === "subscription" ? input.billingCycle : null,
        period_start: periodStart,
        automatic: Boolean(options.automatic),
        billing_type: input.billingType,
        amount: input.amount,
        due_date: input.dueDate,
        description: input.description,
        periods: 1,
        provider_status: payment.status ?? null,
        invoice_url: payment.invoiceUrl ?? null,
        bank_slip_url: payment.bankSlipUrl ?? null,
        created_by: options.createdBy ?? null
      })
      .select("id, provider_charge_id, invoice_url, bank_slip_url, due_date, amount")
      .single();
    if (chargeErr) {
      // Sem registro aqui o pagamento não teria baixa: desfaz lá
      await asaas.call("DELETE", `/payments/${encodeURIComponent(payment.id)}`).catch(() => null);
      return {
        ok: false,
        status: chargeErr.code === "23505" ? 409 : 500,
        error: describeChargeError(chargeErr.code)
      };
    }

    return { ok: true, charge };
  } catch (error) {
    return { ok: false, status: 502, error: `Falha ao falar com o Asaas: ${String(error)}` };
  }
}
