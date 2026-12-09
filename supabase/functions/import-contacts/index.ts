// deno-lint-ignore-file
// @ts-nocheck
/**
 * import-contacts — importar contatos para a Carteira.
 *
 * Ações (POST { action, clinicId, ... }):
 *   preview   { rows: [{ name, phone, email }] }  -> linhas conferidas
 *   whatsapp  { connectionId }                     -> contatos do aparelho
 *             (WhatsApp por QR Code, via /chat/findContacts da Evolution),
 *             já conferidos como no preview
 *   import    { rows: [{ name, phone, email }], source: "file" | "whatsapp" }
 *
 * Conferir = normalizar o telefone, marcar repetidos no arquivo e quem já está
 * na Carteira (com e sem o 9). O import confere de novo aqui: não confia na
 * prévia do navegador. Quem já está na Carteira não é recriado; só ganha nome
 * e e-mail se ainda não tiver.
 *
 * Exige a permissão contacts.import (administrador sempre tem), migration
 * 20261228000000_contacts_import.
 */
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getAuthenticatedUser, hasClinicPermission } from "../_shared/security.ts";
import {
  markExistingRows,
  MAX_IMPORT_ROWS,
  normalizeImportRows,
  parseEvolutionContacts,
  phonesToLookup,
  summarizeRows,
} from "../_shared/contactImport.ts";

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

const UUID_RE = /^[0-9a-f-]{36}$/i;
const LOOKUP_CHUNK = 300;
const INSERT_CHUNK = 500;

const chunk = <T>(list: T[], size: number) => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

/** Linhas normalizadas + quem já está na Carteira. */
async function checkRows(admin, clinicId: string, input: unknown[]) {
  const rows = normalizeImportRows(input as any[]);
  const existing = [];
  for (const phones of chunk(phonesToLookup(rows), LOOKUP_CHUNK)) {
    const { data, error } = await admin
      .from("contacts")
      .select("id, phone, name, email")
      .eq("clinic_id", clinicId)
      .in("phone", phones);
    if (error) throw error;
    existing.push(...(data ?? []));
  }
  return { rows: markExistingRows(rows, existing), existing };
}

async function fetchEvolutionContacts(admin, clinicId: string, connectionId: string) {
  const { data: connection, error } = await admin
    .from("channel_connections")
    .select("id, clinic_id, session_name, evolution_api_url, evolution_api_key, connected_phone, archived_at")
    .eq("id", connectionId)
    .eq("clinic_id", clinicId)
    .eq("provider", "evolution")
    .maybeSingle();
  if (error || !connection || connection.archived_at) return { error: "Número de WhatsApp não encontrado.", status: 404 };

  const apiUrl = String(connection.evolution_api_url || Deno.env.get("EVOLUTION_API_URL") || "").replace(/\/$/, "");
  const apiKey = connection.evolution_api_key || Deno.env.get("EVOLUTION_API_KEY") || "";
  const instance = String(connection.session_name ?? "").trim();
  if (!apiUrl || !apiKey || !instance) return { error: "Este número não está configurado.", status: 409 };

  let resp: Response;
  try {
    resp = await fetch(`${apiUrl}/chat/findContacts/${encodeURIComponent(instance)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: apiKey },
      body: JSON.stringify({ where: {} }),
      signal: AbortSignal.timeout(30000)
    });
  } catch (err) {
    console.error("[IMPORT_CONTACTS_EVOLUTION_FETCH]", err instanceof Error ? err.message : String(err));
    return { error: "Não foi possível falar com o WhatsApp agora. Tente de novo.", status: 502 };
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    console.error("[IMPORT_CONTACTS_EVOLUTION_STATUS]", resp.status, text.slice(0, 300));
    return { error: "O WhatsApp não devolveu os contatos. Confira se o número está conectado.", status: 502 };
  }
  const list = await resp.json().catch(() => []);
  return { rows: parseEvolutionContacts(list, connection.connected_phone) };
}

async function importRows(admin, clinicId: string, input: unknown[], source: string) {
  const { rows, existing } = await checkRows(admin, clinicId, input);
  const confirmedAt = source === "file" ? new Date().toISOString() : null;
  const toInsert = rows.filter((row) => row.status === "new").map((row) => ({
    clinic_id: clinicId,
    phone: row.phone,
    // Igual aos outros cadastros (start-conversation, entrada do WhatsApp):
    // o índice único (clinic_id, meta_contact_id) barra o mesmo telefone
    // importado duas vezes ao mesmo tempo (clique duplo, duas abas)
    meta_contact_id: row.phone,
    name: row.name,
    email: row.email,
    // Nome digitado pela empresa vale como confirmado; o do WhatsApp pode ser
    // só o nome de perfil
    name_confirmed_at: row.name ? confirmedAt : null,
  }));

  let created = 0;
  for (const part of chunk(toInsert, INSERT_CHUNK)) {
    const { error } = await admin.from("contacts").insert(part);
    if (!error) {
      created += part.length;
      continue;
    }
    // Alguém criou o mesmo contato no meio do caminho: vai um por um
    if (error.code !== "23505") throw error;
    for (const row of part) {
      const { error: rowError } = await admin.from("contacts").insert(row);
      if (!rowError) created += 1;
      else if (rowError.code !== "23505") throw rowError;
    }
  }

  // Quem já estava na Carteira ganha só o que faltava (nome e e-mail)
  const existingById = new Map(existing.map((c) => [c.id, c]));
  let updated = 0;
  for (const row of rows) {
    if (row.status !== "existing" || !row.existing_contact_id) continue;
    const current = existingById.get(row.existing_contact_id);
    if (!current) continue;
    const patch: Record<string, unknown> = {};
    if (row.name && !String(current.name ?? "").trim()) {
      patch.name = row.name;
      if (confirmedAt) patch.name_confirmed_at = confirmedAt;
    }
    if (row.email && !current.email) patch.email = row.email;
    if (!Object.keys(patch).length) continue;
    const { error } = await admin.from("contacts").update(patch).eq("id", current.id).eq("clinic_id", clinicId);
    if (error) {
      console.error("[IMPORT_CONTACTS_UPDATE]", current.id, error.message);
      continue;
    }
    // Não preenche o mesmo contato duas vezes (linha repetida com outro formato)
    existingById.set(current.id, { ...current, ...patch });
    updated += 1;
  }

  const summary = summarizeRows(rows);
  return {
    created,
    updated,
    skipped: summary.total - summary.invalid - created - updated,
    invalid: summary.invalid,
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json(401, { error: "Unauthorized" });

    const body = await req.json().catch(() => ({}));
    const { action, clinicId } = body ?? {};
    if (typeof clinicId !== "string" || !UUID_RE.test(clinicId)) {
      return json(400, { error: "clinicId is required" });
    }

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    if (!(await hasClinicPermission(admin, user.id, clinicId, "contacts.import"))) {
      return json(403, { error: "Você não tem permissão para importar contatos." });
    }

    if (action === "whatsapp") {
      const connectionId = String(body?.connectionId ?? "");
      if (!UUID_RE.test(connectionId)) return json(400, { error: "connectionId is required" });
      const result = await fetchEvolutionContacts(admin, clinicId, connectionId);
      if (result.error) return json(result.status, { error: result.error });
      const { rows } = await checkRows(admin, clinicId, result.rows);
      return json(200, { rows, summary: summarizeRows(rows), truncated: result.rows.length > MAX_IMPORT_ROWS });
    }

    const input = Array.isArray(body?.rows) ? body.rows : null;
    if (!input) return json(400, { error: "rows is required" });
    if (input.length > MAX_IMPORT_ROWS) {
      return json(413, { error: `Envie no máximo ${MAX_IMPORT_ROWS} contatos por vez.` });
    }

    if (action === "preview") {
      const { rows } = await checkRows(admin, clinicId, input);
      return json(200, { rows, summary: summarizeRows(rows) });
    }

    if (action === "import") {
      const source = body?.source === "whatsapp" ? "whatsapp" : "file";
      const result = await importRows(admin, clinicId, input, source);
      console.log("[IMPORT_CONTACTS]", JSON.stringify({ clinicId, userId: user.id, source, ...result }));
      return json(200, result);
    }

    return json(400, { error: "Unknown action" });
  } catch (err) {
    console.error("[IMPORT_CONTACTS_ERROR]", err instanceof Error ? err.message : String(err));
    return json(500, { error: "Não foi possível importar os contatos agora." });
  }
});
