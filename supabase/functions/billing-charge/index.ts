// deno-lint-ignore-file
// @ts-nocheck
/**
 * billing-charge — cobranças do Asaas pelo painel da Unxet (aba Financeiro).
 *
 * - Somente administradores da plataforma, com o código de duas etapas.
 * - action "create": grava os dados de cobrança da empresa, cria (ou
 *   atualiza) o cliente no Asaas e gera a cobrança. Se a cobrança sair no
 *   Asaas mas não gravar aqui, ela é apagada lá (não fica cobrança sem baixa).
 * - action "cancel": apaga a cobrança em aberto no Asaas e marca cancelada.
 * - action "status": diz se a chave está configurada, o ambiente (sandbox ou
 *   produção) e o saldo da conta, para a aba Integração.
 *
 * Segredos: ASAAS_API_KEY (sandbox começa com $aact_hmlg_, produção com
 * $aact_prod_) e ASAAS_WEBHOOK_TOKEN (aqui só para dizer se está configurado).
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, hasMfaSession } from "../_shared/security.ts";
import {
  asaasBaseUrl,
  asaasEnvironment,
  asaasErrorMessage,
  parseChargeInput
} from "../_shared/asaas.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

const log = (step: string, payload: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    fn: "billing-charge",
    step,
    ...payload
  }));

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// Hoje em America/Sao_Paulo (mesma régua do banco)
const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

const asaasClient = (apiKey: string) => {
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

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  try {
    const requester = await getAuthenticatedUser(req);
    if (!requester) return json(401, { error: "Unauthorized" });

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: platformAdmin, error: platformErr } = await admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", requester.id)
      .maybeSingle();
    if (platformErr) return json(500, { error: platformErr.message });
    if (!platformAdmin) {
      log("forbidden_not_platform_admin", { requesterId: requester.id });
      return json(403, { error: "Forbidden" });
    }
    if (!hasMfaSession(req)) {
      log("forbidden_mfa_required", { requesterId: requester.id });
      return json(403, { error: "mfa_required" });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");
    const apiKey = (Deno.env.get("ASAAS_API_KEY") ?? "").trim();

    if (action === "status") {
      const webhookConfigured = Boolean((Deno.env.get("ASAAS_WEBHOOK_TOKEN") ?? "").trim());
      if (!apiKey) {
        return json(200, { configured: false, webhook_configured: webhookConfigured });
      }
      const asaas = asaasClient(apiKey);
      const balance = await asaas.call("GET", "/finance/balance").catch((e) => ({
        ok: false, status: 0, data: { errors: [{ description: String(e) }] }
      }));
      return json(200, {
        configured: true,
        environment: asaas.environment,
        webhook_configured: webhookConfigured,
        connected: balance.ok,
        balance: balance.ok ? Number(balance.data?.balance ?? 0) : null,
        error: balance.ok ? null : asaasErrorMessage(balance.data, `Asaas respondeu ${balance.status}`)
      });
    }

    if (!apiKey) {
      return json(503, { error: "A chave do Asaas não está configurada (ASAAS_API_KEY)." });
    }
    const asaas = asaasClient(apiKey);

    if (action === "create") {
      const parsed = parseChargeInput(body, todayIso());
      if (!parsed.ok) return json(400, { error: parsed.error });
      const input = parsed.value;

      const { data: subscription, error: subErr } = await admin
        .from("clinic_subscriptions")
        .select("clinic_id")
        .eq("clinic_id", input.clinicId)
        .maybeSingle();
      if (subErr) return json(500, { error: subErr.message });
      if (!subscription) return json(404, { error: "Empresa sem assinatura" });

      const { data: existing, error: existingErr } = await admin
        .from("billing_customers")
        .select("provider_customer_id, environment")
        .eq("clinic_id", input.clinicId)
        .maybeSingle();
      if (existingErr) return json(500, { error: existingErr.message });

      // O id do cliente só vale no ambiente em que foi criado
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
        if (saveErr.code === "23514") return json(400, { error: "CPF ou CNPJ inválido" });
        return json(500, { error: saveErr.message });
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
        log("customer_failed", { clinicId: input.clinicId, status: customerRes.status });
        return json(502, {
          error: asaasErrorMessage(customerRes.data, "O Asaas recusou os dados do cliente.")
        });
      }
      if (!customerId) {
        customerId = String(customerRes.data?.id ?? "");
        const { error: idErr } = await admin
          .from("billing_customers")
          .update({ provider_customer_id: customerId })
          .eq("clinic_id", input.clinicId);
        if (idErr) return json(500, { error: idErr.message });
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
        log("payment_failed", { clinicId: input.clinicId, status: paymentRes.status });
        return json(502, {
          error: asaasErrorMessage(paymentRes.data, "O Asaas não gerou a cobrança.")
        });
      }
      const payment = paymentRes.data;

      const { data: charge, error: chargeErr } = await admin
        .from("billing_charges")
        .insert({
          clinic_id: input.clinicId,
          environment: asaas.environment,
          provider_charge_id: String(payment.id),
          billing_type: input.billingType,
          amount: input.amount,
          due_date: input.dueDate,
          description: input.description,
          periods: input.periods,
          provider_status: payment.status ?? null,
          invoice_url: payment.invoiceUrl ?? null,
          bank_slip_url: payment.bankSlipUrl ?? null,
          created_by: requester.id
        })
        .select("id, provider_charge_id, invoice_url, bank_slip_url, due_date, amount")
        .single();
      if (chargeErr) {
        log("charge_save_failed", { chargeId: payment.id, error: chargeErr.message });
        // Sem registro aqui o pagamento não teria baixa: desfaz lá
        await asaas.call("DELETE", `/payments/${encodeURIComponent(payment.id)}`).catch(() => null);
        return json(500, { error: "Não foi possível salvar a cobrança. Nada foi cobrado." });
      }

      log("charge_created", {
        clinicId: input.clinicId,
        chargeId: payment.id,
        environment: asaas.environment
      });
      return json(200, { charge, environment: asaas.environment });
    }

    if (action === "cancel") {
      const chargeId = String(body?.charge_id ?? "").trim();
      if (!isUuid(chargeId)) return json(400, { error: "Cobrança inválida" });

      const { data: charge, error: chargeErr } = await admin
        .from("billing_charges")
        .select("id, provider_charge_id, status, environment")
        .eq("id", chargeId)
        .maybeSingle();
      if (chargeErr) return json(500, { error: chargeErr.message });
      if (!charge) return json(404, { error: "Cobrança não encontrada" });
      if (!["pending", "overdue"].includes(charge.status)) {
        return json(400, { error: "Só cobrança em aberto pode ser cancelada" });
      }
      if (charge.environment !== asaas.environment) {
        return json(400, {
          error: "Esta cobrança é de outro ambiente do Asaas (sandbox x produção)."
        });
      }

      const del = await asaas.call(
        "DELETE",
        `/payments/${encodeURIComponent(charge.provider_charge_id)}`
      );
      // 404: já apagada lá; segue para marcar aqui
      if (!del.ok && del.status !== 404) {
        return json(502, {
          error: asaasErrorMessage(del.data, "O Asaas não cancelou a cobrança.")
        });
      }

      const { error: statusErr } = await admin.rpc("billing_set_status", {
        p_provider_charge_id: charge.provider_charge_id,
        p_status: "canceled",
        p_provider_status: "DELETED"
      });
      if (statusErr) return json(500, { error: statusErr.message });

      log("charge_canceled", { chargeId: charge.provider_charge_id });
      return json(200, { ok: true });
    }

    return json(400, { error: "Ação inválida" });
  } catch (error) {
    log("unexpected_error", { error: error instanceof Error ? error.message : String(error) });
    return json(500, { error: error instanceof Error ? error.message : "Erro inesperado" });
  }
});
