// deno-lint-ignore-file
// @ts-nocheck
/**
 * asaas-webhook — avisos de cobrança do Asaas (pagamento, atraso, estorno).
 *
 * - Sem login (verify_jwt = false): quem prova que é o Asaas é o header
 *   asaas-access-token, igual ao segredo ASAAS_WEBHOOK_TOKEN (o mesmo token
 *   cadastrado no webhook, no painel do Asaas).
 * - Todo aviso fica em billing_webhook_events. O id do evento é único: aviso
 *   repetido que já foi tratado só responde 200.
 * - Pagamento confirmado: billing_mark_paid lança o pagamento (o vencimento
 *   da assinatura anda) uma vez só por cobrança. Com a emissão automática
 *   ligada, pede em seguida a NFS-e da cobrança (precisa de ASAAS_API_KEY).
 * - Avisos INVOICE_*: atualizam a situação da nota (número, PDF, XML, erro).
 * - Erro de banco responde 500 para o Asaas tentar de novo; o resto responde
 *   200 (aviso que não muda nada não pode travar a fila do Asaas).
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { interpretAsaasEvent, tokensMatch } from "../_shared/asaas.ts";
import { createAsaasClient, requestInvoiceForCharge } from "../_shared/asaasApi.ts";

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });

const log = (step: string, payload: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    fn: "asaas-webhook",
    step,
    ...payload
  }));

serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const expected = (Deno.env.get("ASAAS_WEBHOOK_TOKEN") ?? "").trim();
  if (!expected) {
    log("token_not_configured");
    return json(503, { error: "Webhook não configurado" });
  }
  const received = (req.headers.get("asaas-access-token") ?? "").trim();
  if (!tokensMatch(received, expected)) {
    log("invalid_token");
    return json(401, { error: "Unauthorized" });
  }

  const body = await req.json().catch(() => null);
  const parsed = interpretAsaasEvent(body);
  if (!parsed) {
    log("invalid_payload");
    return json(400, { error: "Aviso inválido" });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  // Registra o aviso; se já existe, só segue se ainda não foi tratado
  const { error: insertErr } = await admin.from("billing_webhook_events").upsert(
    {
      provider: "asaas",
      event_id: parsed.eventId,
      event: parsed.event,
      provider_charge_id: parsed.chargeId,
      payload: body
    },
    { onConflict: "provider,event_id", ignoreDuplicates: true }
  );
  if (insertErr) {
    log("event_save_failed", { eventId: parsed.eventId, error: insertErr.message });
    return json(500, { error: "Falha ao registrar" });
  }

  const { data: stored, error: storedErr } = await admin
    .from("billing_webhook_events")
    .select("id, processed_at")
    .eq("provider", "asaas")
    .eq("event_id", parsed.eventId)
    .single();
  if (storedErr) return json(500, { error: "Falha ao registrar" });
  if (stored.processed_at) {
    return json(200, { ok: true, duplicate: true });
  }

  const finish = async (result: string) => {
    await admin
      .from("billing_webhook_events")
      .update({ processed_at: new Date().toISOString(), result })
      .eq("id", stored.id);
  };

  const action = parsed.action;
  if (action.kind === "ignore") {
    await finish(`ignored: ${action.reason}`);
    return json(200, { ok: true });
  }

  if (action.kind === "invoice") {
    const invoiceRpc = await admin.rpc("billing_invoice_event", {
      p_provider_invoice_id: action.invoiceId,
      p_status: action.status,
      p_status_description: action.statusDescription,
      p_number: action.number,
      p_pdf_url: action.pdfUrl,
      p_xml_url: action.xmlUrl
    });
    if (invoiceRpc.error) {
      log("invoice_event_failed", { eventId: parsed.eventId, error: invoiceRpc.error.message });
      await admin
        .from("billing_webhook_events")
        .update({ result: `error: ${invoiceRpc.error.message}` })
        .eq("id", stored.id);
      return json(500, { error: "Falha ao processar" });
    }
    await finish(String(invoiceRpc.data ?? "ok"));
    return json(200, { ok: true });
  }

  const rpc =
    action.kind === "paid"
      ? await admin.rpc("billing_mark_paid", {
          p_provider_charge_id: parsed.chargeId,
          p_paid_at: action.paidAt,
          p_amount: action.amount,
          p_net_amount: action.netAmount,
          p_method: action.method,
          p_provider_status: parsed.providerStatus
        })
      : await admin.rpc("billing_set_status", {
          p_provider_charge_id: parsed.chargeId,
          p_status: action.status,
          p_provider_status: parsed.providerStatus
        });

  if (rpc.error) {
    log("process_failed", { eventId: parsed.eventId, error: rpc.error.message });
    // Fica sem processed_at: a nova tentativa do Asaas trata de novo
    await admin
      .from("billing_webhook_events")
      .update({ result: `error: ${rpc.error.message}` })
      .eq("id", stored.id);
    return json(500, { error: "Falha ao processar" });
  }

  let result = String(rpc.data ?? "ok");

  // Pagamento novo: pede a NFS-e (se a emissão automática estiver ligada).
  // Falha aqui não volta 500: o pagamento já foi lançado, e o erro fica na
  // nota para o painel pedir de novo.
  if (result === "paid") {
    const apiKey = (Deno.env.get("ASAAS_API_KEY") ?? "").trim();
    const { data: charge } = await admin
      .from("billing_charges")
      .select("id")
      .eq("provider", "asaas")
      .eq("provider_charge_id", parsed.chargeId)
      .maybeSingle();
    if (apiKey && charge?.id) {
      const invoice = await requestInvoiceForCharge(admin, createAsaasClient(apiKey), charge.id);
      result = `paid; nota: ${invoice.message}`;
      log("invoice_after_payment", { chargeId: charge.id, ok: invoice.ok, message: invoice.message });
    }
  }

  await finish(result);
  log("processed", { eventId: parsed.eventId, event: parsed.event, result });
  return json(200, { ok: true });
});
