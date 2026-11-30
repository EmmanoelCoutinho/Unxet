// deno-lint-ignore-file
// @ts-nocheck
/**
 * admin-implementation-account — conta de implantação de uma empresa, pelo
 * painel da Unxet. Somente administradores da plataforma podem chamar.
 *
 * action:
 * - create: cria a conta numa empresa que já existe e devolve a senha;
 * - reset_password: gera outra senha temporária;
 * - end: encerra (platform_end_implementation) e exclui a conta do Auth de
 *   forma lógica, o que libera o e-mail e preserva o histórico.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser } from "../_shared/security.ts";
import {
  broadcastSessionRevoked,
  createImplementationUser,
  generateTemporaryPassword
} from "../_shared/implementationAccount.ts";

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
    fn: "admin-implementation-account",
    step,
    ...payload
  }));

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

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

    const body = await req.json().catch(() => ({}));
    const action = body?.action?.toString();
    const clinicId = body?.clinic_id?.toString().trim() ?? "";
    if (!isUuid(clinicId)) return json(400, { error: "Empresa inválida" });

    const { data: current, error: currentErr } = await admin
      .from("clinic_users")
      .select("user_id, email")
      .eq("clinic_id", clinicId)
      .eq("is_implementation", true)
      .maybeSingle();
    if (currentErr) return json(500, { error: currentErr.message });

    if (action === "create") {
      const name = body?.name?.toString().trim();
      const email = body?.email?.toString().trim().toLowerCase();
      if (!name) return json(400, { error: "Informe o nome" });
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json(400, { error: "Informe um e-mail válido" });
      }
      if (current) {
        return json(409, { error: "A empresa já tem uma conta de implantação." });
      }
      const { data: clinic, error: clinicErr } = await admin
        .from("clinics")
        .select("id")
        .eq("id", clinicId)
        .maybeSingle();
      if (clinicErr) return json(500, { error: clinicErr.message });
      if (!clinic) return json(404, { error: "Empresa não encontrada" });

      // E-mail já cadastrado (nesta ou em outra empresa) o próprio Auth recusa
      const { userId, password, error: createErr } =
        await createImplementationUser(admin, name, email);
      if (createErr || !userId) {
        log("create_user_failed", { clinicId, error: createErr?.message });
        const taken = /already.*registered/i.test(createErr?.message ?? "");
        return json(taken ? 409 : 400, {
          error: taken
            ? `O e-mail ${email} já tem uma conta no sistema. Use outro para esta empresa.`
            : createErr?.message ?? "Não foi possível criar a conta"
        });
      }
      const { error: addErr } = await admin.rpc("platform_add_implementation", {
        p_clinic_id: clinicId,
        p_user_id: userId,
        p_name: name,
        p_email: email,
        p_created_by: requester.id
      });
      if (addErr) {
        log("add_failed", { clinicId, error: addErr.message });
        const { error: rollbackErr } = await admin.auth.admin.deleteUser(userId);
        if (rollbackErr) log("rollback_failed", { userId, error: rollbackErr.message });
        return json(500, { error: "Não foi possível criar a conta de implantação." });
      }
      log("created", { clinicId, userId, requesterId: requester.id });
      return json(200, { email, password });
    }

    if (!current) {
      return json(404, { error: "A empresa não tem conta de implantação." });
    }

    if (action === "reset_password") {
      const password = generateTemporaryPassword();
      const { error } = await admin.auth.admin.updateUserById(current.user_id, { password });
      if (error) {
        log("reset_failed", { clinicId, error: error.message });
        return json(500, { error: "Não foi possível gerar a senha." });
      }
      log("password_reset", { clinicId, userId: current.user_id, requesterId: requester.id });
      return json(200, { email: current.email, password });
    }

    if (action === "end") {
      const { data: userId, error: endErr } = await admin.rpc("platform_end_implementation", {
        p_clinic_id: clinicId,
        p_ended_by: requester.id
      });
      if (endErr) {
        log("end_failed", { clinicId, error: endErr.message });
        return json(409, { error: endErr.message });
      }

      const warnings: string[] = [];
      const { error: authErr } = await admin.auth.admin.deleteUser(userId, true);
      if (authErr) {
        // O acesso à empresa já saiu; só o e-mail continua preso
        log("auth_delete_failed", { userId, error: authErr.message });
        warnings.push("O acesso foi removido, mas a conta de login não foi excluída.");
      }
      await broadcastSessionRevoked(userId).catch((e) =>
        log("session_revoked_broadcast_failed", { error: String(e?.message ?? e) })
      );
      log("ended", { clinicId, userId, requesterId: requester.id });
      return json(200, { ok: true, warnings });
    }

    return json(400, { error: "Ação inválida" });
  } catch (error) {
    log("unexpected_error", { error: String(error?.message ?? error) });
    return json(500, { error: "Erro inesperado" });
  }
});
