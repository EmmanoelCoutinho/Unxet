// deno-lint-ignore-file
// @ts-nocheck
/**
 * billing-auto-charge — gera sozinha a mensalidade de quem vai vencer.
 *
 * Chamada uma vez por dia pelo pg_cron (migration
 * 20261231300000_billing_autonomous), só quando a cobrança automática está
 * ligada no Financeiro e há empresa para cobrar; autenticada pelo header
 * x-internal-secret (INTERNAL_BOT_SECRET).
 *
 * billing_auto_charge_candidates diz quem cobrar: assinatura ativa, em atraso
 * ou suspensa por atraso, vencendo nos próximos N dias, sem mensalidade
 * gerada para este vencimento. A cobrança sai com o vencimento da assinatura
 * (ou hoje, se já venceu), o preço que vale para a empresa e o link em que o
 * cliente escolhe boleto, Pix ou cartão. O próprio Asaas avisa o cliente por
 * e-mail; o pagamento dá baixa pelo asaas-webhook.
 *
 * Empresa sem CPF/CNPJ ou sem preço fica de fora e aparece no painel.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { timingSafeEqual } from "../_shared/security.ts";
import { onlyDigits, subscriptionChargeDescription } from "../_shared/asaas.ts";
import { createAsaasClient, createChargeForClinic } from "../_shared/asaasApi.ts";

const MAX_PER_RUN = 50;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });

const log = (step: string, payload: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    fn: "billing-auto-charge",
    step,
    ...payload
  }));

serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const secret = Deno.env.get("INTERNAL_BOT_SECRET") ?? "";
  const provided = req.headers.get("x-internal-secret") ?? "";
  if (!secret || !timingSafeEqual(provided, secret)) {
    return json(401, { error: "Unauthorized" });
  }

  const apiKey = (Deno.env.get("ASAAS_API_KEY") ?? "").trim();
  if (!apiKey) {
    log("skipped_no_api_key");
    return json(200, { skipped: "ASAAS_API_KEY não configurada" });
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const { data: settings, error: settingsErr } = await admin
    .from("billing_settings")
    .select("auto_charge_enabled")
    .eq("id", true)
    .maybeSingle();
  if (settingsErr) return json(500, { error: settingsErr.message });
  if (!settings?.auto_charge_enabled) {
    return json(200, { skipped: "cobrança automática desligada" });
  }

  const { data: candidates, error } = await admin.rpc("billing_auto_charge_candidates", {
    p_limit: MAX_PER_RUN
  });
  if (error) {
    log("candidates_failed", { error: error.message });
    return json(500, { error: error.message });
  }

  const asaas = createAsaasClient(apiKey);
  const summary = { created: 0, failed: 0, skipped: 0 };

  for (const candidate of candidates ?? []) {
    if (candidate.missing) {
      summary.skipped += 1;
      continue;
    }
    const customer = candidate.customer ?? {};
    const phoneDigits = onlyDigits(customer.phone);
    const result = await createChargeForClinic(
      admin,
      asaas,
      {
        clinicId: candidate.clinic_id,
        name: String(customer.name ?? candidate.clinic_name).slice(0, 200),
        document: onlyDigits(customer.document),
        email: customer.email || null,
        phone: phoneDigits.length >= 10 ? phoneDigits : null,
        amount: Math.round(Number(candidate.amount) * 100) / 100,
        dueDate: candidate.due_date,
        billingType: "UNDEFINED",
        kind: "subscription",
        billingCycle: candidate.billing_cycle,
        description: subscriptionChargeDescription(
          candidate.clinic_name,
          candidate.billing_cycle,
          candidate.period_start
        )
      },
      { automatic: true, periodStart: candidate.period_start }
    );

    if (result.ok) {
      summary.created += 1;
      log("charge_created", {
        clinicId: candidate.clinic_id,
        chargeId: result.charge.provider_charge_id,
        dueDate: candidate.due_date
      });
    } else {
      summary.failed += 1;
      log("charge_failed", {
        clinicId: candidate.clinic_id,
        status: result.status,
        error: result.error
      });
    }
  }

  log("done", summary);
  return json(200, summary);
});
