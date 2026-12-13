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
