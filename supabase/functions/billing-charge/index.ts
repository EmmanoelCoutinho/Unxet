// deno-lint-ignore-file
// @ts-nocheck
/**
 * billing-charge — cobranças do Asaas pelo painel da Unxet (aba Financeiro).
 *
 * - Somente administradores da plataforma, com o código de duas etapas.
 * - action "create": gera a cobrança (implantação ou mensalidade mensal/anual)
 *   pelo createChargeForClinic, o mesmo da cobrança automática.
 * - action "cancel": apaga a cobrança em aberto no Asaas e marca cancelada.
 * - action "status": diz se a chave está configurada, o ambiente (sandbox ou
 *   produção), o saldo da conta e se ela tem os dados fiscais, para a aba
 *   Integração.
 * - action "issue_invoice": pede a NFS-e de uma cobrança paga (sem nota ou com
 *   nota que deu erro). A automática sai pelo asaas-webhook.
 * - action "cancel_invoice": pede o cancelamento da nota; a prefeitura
 *   confirma depois pelo webhook.
 *
 * Segredos: ASAAS_API_KEY (sandbox começa com $aact_hmlg_, produção com
 * $aact_prod_) e ASAAS_WEBHOOK_TOKEN (aqui só para dizer se está configurado).
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, hasMfaSession } from "../_shared/security.ts";
import { asaasErrorMessage, parseChargeInput } from "../_shared/asaas.ts";
import {
  createAsaasClient as asaasClient,
  createChargeForClinic,
  requestInvoiceForCharge,
  todayIsoSaoPaulo as todayIso
} from "../_shared/asaasApi.ts";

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
      const failed = (e) => ({ ok: false, status: 0, data: { errors: [{ description: String(e) }] } });
      const [balance, fiscal] = await Promise.all([
        asaas.call("GET", "/finance/balance").catch(failed),
        // 404: a conta ainda não tem os dados fiscais (Notas fiscais > Configurações)
        asaas.call("GET", "/fiscalInfo").catch(failed)
      ]);
      return json(200, {
        configured: true,
        environment: asaas.environment,
        webhook_configured: webhookConfigured,
        connected: balance.ok,
        balance: balance.ok ? Number(balance.data?.balance ?? 0) : null,
        error: balance.ok ? null : asaasErrorMessage(balance.data, `Asaas respondeu ${balance.status}`),
        fiscal_info_configured: fiscal.ok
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

      const result = await createChargeForClinic(admin, asaas, input, {
        createdBy: requester.id
      });
      if (!result.ok) {
        log("charge_failed", { clinicId: input.clinicId, status: result.status, error: result.error });
        return json(result.status, { error: result.error });
      }

      log("charge_created", {
        clinicId: input.clinicId,
        chargeId: result.charge.provider_charge_id,
        kind: input.kind,
        environment: asaas.environment
      });
      return json(200, { charge: result.charge, environment: asaas.environment });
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

    // Nota fiscal pedida pelo painel: cobrança paga sem nota, ou nota com erro
    if (action === "issue_invoice") {
      const chargeId = String(body?.charge_id ?? "").trim();
      if (!isUuid(chargeId)) return json(400, { error: "Cobrança inválida" });
      const result = await requestInvoiceForCharge(admin, asaas, chargeId, { manual: true });
      log("invoice_requested", { chargeId, ok: result.ok, message: result.message });
      if (!result.ok) return json(400, { error: result.message });
      return json(200, { ok: true });
    }

    if (action === "cancel_invoice") {
      const chargeId = String(body?.charge_id ?? "").trim();
      if (!isUuid(chargeId)) return json(400, { error: "Cobrança inválida" });

      const { data: invoice, error: invoiceErr } = await admin
        .from("billing_invoices")
        .select("id, provider_invoice_id, status, environment")
        .eq("charge_id", chargeId)
        .maybeSingle();
      if (invoiceErr) return json(500, { error: invoiceErr.message });
      if (!invoice?.provider_invoice_id) return json(404, { error: "Cobrança sem nota" });
      if (!["scheduled", "synchronized", "authorized", "cancellation_denied"].includes(invoice.status)) {
        return json(400, { error: "Esta nota não pode ser cancelada agora" });
      }
      if (invoice.environment !== asaas.environment) {
        return json(400, { error: "Nota de outro ambiente do Asaas (sandbox x produção)." });
      }

      const res = await asaas.call(
        "POST",
        `/invoices/${encodeURIComponent(invoice.provider_invoice_id)}/cancel`,
        {}
      );
      if (!res.ok) {
        return json(502, {
          error: asaasErrorMessage(res.data, "O Asaas não cancelou a nota.")
        });
      }
      // A prefeitura confirma depois (INVOICE_CANCELED ou INVOICE_CANCELLATION_DENIED)
      await admin.rpc("billing_invoice_event", {
        p_provider_invoice_id: invoice.provider_invoice_id,
        p_status: "processing_cancellation",
        p_status_description: null,
        p_number: null,
        p_pdf_url: null,
        p_xml_url: null
      });
      log("invoice_cancel_requested", { chargeId });
      return json(200, { ok: true });
    }

    return json(400, { error: "Ação inválida" });
  } catch (error) {
    log("unexpected_error", { error: error instanceof Error ? error.message : String(error) });
    return json(500, { error: error instanceof Error ? error.message : "Erro inesperado" });
  }
});
