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
 *   da assinatura anda) uma vez só por cobrança.
 * - Erro de banco responde 500 para o Asaas tentar de novo; o resto responde
 *   200 (aviso que não muda nada não pode travar a fila do Asaas).
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { interpretAsaasEvent, tokensMatch } from "../_shared/asaas.ts";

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

  await finish(String(rpc.data ?? "ok"));
  log("processed", { eventId: parsed.eventId, event: parsed.event, result: rpc.data });
  return json(200, { ok: true });
});
